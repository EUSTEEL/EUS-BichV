import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  buildNestingCncPreviewSheets,
  exportNestingSheetToCnc,
  exportNestingToCncZip,
  formatCncCoord,
  resolveCoilCutoffYHigh,
} from '../src/core/cncExporter';
import {
  computeFullEdgeDimLayout,
  formatEditorStepValue,
} from '../src/core/components/EdgeHoleEditorModal';
import { exportNestingSheetToDxf } from '../src/core/dxfExporter';
import {
  buildNestingSheetCncFilename,
  buildNestingSheetDxfFilename,
} from '../src/core/fileNaming';
import {
  buildAnchoredCoEdgeCutChains,
  createRectPolyline,
  applyVBendNotches,
} from '../src/core/geometry2d';
import {
  createDefaultGlobalSettings,
  createNestingConfigFromSettings,
  normalizeGlobalSettings,
} from '../src/core/globalSettings';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { buildRectHoleDimPlan } from '../src/core/rectFlangeBase';
import type { RectPunchDrawing } from '../src/core/types';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { computeVanhVTron, createDefaultVanhVTronParams } from '../src/flanges/vanh-v-tron/calculator';

interface ParsedCncLine {
  lineNo: number;
  rawLineNo: string;
  cmd: string;
  x?: number;
  y?: number;
  z?: number;
  r?: number;
  raw: string;
}

function parseCncLines(cncText: string): ParsedCncLine[] {
  const rawLines = cncText.split('\r\n').filter((l) => l.length > 0);
  return rawLines.map((raw) => {
    const m = raw.match(/^N(\d+)\s+([GMT]\d{2})(.*)$/);
    expect(m, `Dòng CNC không đúng cú pháp: ${raw}`).not.toBeNull();
    const rest = m![3] ?? '';
    const grab = (k: string): number | undefined => {
      const pm = rest.match(new RegExp(`\\b${k}(-?\\d+\\.\\d)`));
      return pm ? Number(pm[1]) : undefined;
    };
    return {
      lineNo: Number(m![1]),
      rawLineNo: `N${m![1]}`,
      cmd: m![2],
      x: grab('X'),
      y: grab('Y'),
      z: grab('Z'),
      r: grab('R'),
      raw,
    };
  });
}

function parseDxfLayerNames(dxfText: string): string[] {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const names: string[] = [];
  let inLayerTable = false;
  let inLayerRecord = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && val === 'TABLE') {
      inLayerTable = false;
      inLayerRecord = false;
    } else if (code === '2' && val === 'LAYER') {
      inLayerTable = true;
    } else if (code === '0' && val === 'ENDTAB') {
      inLayerTable = false;
      inLayerRecord = false;
    } else if (inLayerTable && code === '0' && val === 'LAYER') {
      inLayerRecord = true;
    } else if (inLayerTable && inLayerRecord && code === '2') {
      names.push(val);
      inLayerRecord = false;
    }
  }
  return names;
}

describe('Chặng 1 TDD — Xuất .CNC tôn cuộn Bodor, Gỡ MARK, Tên file đơn giản, Ẩn Header & Nâng cấp DIM', () => {
  it('[CNC-1] Cú pháp .CNC chuẩn: N00.., CRLF, 1 thập phân không -0.0, 0 G00 trùng, kết thúc T02→M03 (không G00 X0.0 Y0.0 Z0.0), cấm đục mồi ngoài [0..maxY]', () => {
    expect(formatCncCoord(-0)).toBe('0.0');
    expect(formatCncCoord(-0.04)).toBe('0.0');
    expect(formatCncCoord(1202)).toBe('1202.0');
    expect(formatCncCoord(136.34)).toBe('136.3');

    const p = createDefaultBichVParams();
    p.L = 800;
    p.W = 500;
    p.thickness = 1.5;
    p.holes.enabled = true;
    p.holes.bodyHole.shape = 'oval';
    p.holes.cornerHole.shape = 'round';
    p.holes.independentCornerHoles = true;
    const computed = computeBichV(p);

    const nesting = computeNestingLayout(
      [
        {
          id: 'cnc-1',
          lsx: '10500',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 1.5,
          quantity: 2,
          computed,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        remnantCutEnabled: true,
        laserMarkEnabled: false,
      },
    );

    expect(nesting.sheets.length).toBeGreaterThan(0);
    const sheet = nesting.sheets[0];
    const exported = exportNestingSheetToCnc(sheet, true);

    // 1. Chuẩn CRLF 100%, không có \n trần
    expect(exported.cncText.endsWith('\r\n')).toBe(true);
    expect(exported.cncText.replace(/\r\n/g, '')).not.toContain('\n');

    // 2. Không chứa -0.0, NaN, Infinity
    expect(exported.cncText).not.toContain('-0.0');
    expect(exported.cncText).not.toContain('NaN');
    expect(exported.cncText).not.toContain('Infinity');

    // 3. Không có G00 X0.0 Y0.0 Z0.0 trước M03
    expect(exported.cncText).not.toMatch(/G00 X0\.0 Y0\.0 Z0\.0\r\nN\d+ M03/);

    const parsed = parseCncLines(exported.cncText);
    expect(parsed.length).toBe(exported.stats.lineCount);

    // 4. Đánh số dòng liên tục N00, N01, ...
    parsed.forEach((ln, idx) => {
      expect(ln.lineNo).toBe(idx);
      if (idx < 10) expect(ln.rawLineNo).toBe(`N0${idx}`);
    });

    // 5. Kết thúc đúng T20 → T02 → M03
    expect(parsed[parsed.length - 3].cmd).toBe('T20');
    expect(parsed[parsed.length - 2].cmd).toBe('T02');
    expect(parsed[parsed.length - 1].cmd).toBe('M03');

    // 6. 0 cặp G00 trùng tọa độ liên tiếp
    for (let i = 1; i < parsed.length; i++) {
      if (parsed[i].cmd === 'G00' && parsed[i - 1].cmd === 'G00') {
        expect(parsed[i].x === parsed[i - 1].x && parsed[i].y === parsed[i - 1].y).toBe(false);
      }
    }

    // 7. Cấm tuyệt đối mọi điểm đục mồi (G00 ngay trước T01) nằm ngoài [0..sheetWidth]
    let pierceCount = 0;
    for (let i = 0; i < parsed.length - 1; i++) {
      if (parsed[i].cmd === 'G00' && parsed[i + 1].cmd === 'T01') {
        pierceCount++;
        expect(parsed[i].y!).toBeGreaterThanOrEqual(0);
        expect(parsed[i].y!).toBeLessThanOrEqual(sheet.sheetWidth);
      }
    }
    expect(pierceCount).toBe(exported.stats.pierceCount);
    expect(pierceCount).toBeGreaterThan(0);
  });

  it('[CNC-2] Lỗ tròn, lỗ Oval & Vành V tròn cắt kín bằng cung G02/G03 và 100% cung thỏa chord < 2 * R sau làm tròn 1 thập phân', () => {
    const vParams = createDefaultBichVParams();
    vParams.L = 700;
    vParams.W = 450;
    vParams.holes.independentCornerHoles = true;
    vParams.holes.cornerHole = {
      shape: 'round',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 14,
      ovalOrientation: 'along',
    };
    vParams.holes.bodyHole = {
      shape: 'oval',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 14,
      ovalOrientation: 'along',
    };
    const vComputed = computeBichV(vParams);

    const rParams = createDefaultVanhVTronParams();
    rParams.dIn = 400;
    rParams.segments = 2;
    rParams.thickness = 2;
    const rComputed = computeVanhVTron(rParams);

    const nesting = computeNestingLayout(
      [
        {
          id: 'v-arc',
          lsx: '10501',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          computed: vComputed,
        },
        {
          id: 'r-arc',
          lsx: '10501',
          itemNo: '2',
          flangeType: 'vanh-v-tron',
          thickness: 2,
          quantity: 1,
          computed: rComputed,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1250,
        sheetLength: 3200,
        gap: 3,
        coEdge: false,
      },
    );

    let totalArcLines = 0;
    let totalRoundContours = 0;
    let totalOvalContours = 0;

    for (const sh of nesting.sheets) {
      const exported = exportNestingSheetToCnc(sh, false);
      const parsed = parseCncLines(exported.cncText);

      // Kiểm định toàn bộ cung G02/G03 sau khi format 1 chữ số thập phân: chord < 2 * R
      let curX = 0;
      let curY = 0;
      for (const ln of parsed) {
        if (ln.cmd === 'G00' || ln.cmd === 'G01') {
          if (ln.x !== undefined) curX = ln.x;
          if (ln.y !== undefined) curY = ln.y;
        } else if (ln.cmd === 'G02' || ln.cmd === 'G03') {
          totalArcLines++;
          const nx = ln.x!;
          const ny = ln.y!;
          const r = ln.r!;
          const chord = Math.hypot(nx - curX, ny - curY);
          expect(r).toBeGreaterThan(0);
          expect(chord).toBeLessThan(2 * r);
          curX = nx;
          curY = ny;
        }
      }

      for (const c of exported.contours) {
        if (c.stage !== 'hole') continue;
        const arcCnt = c.segments.filter((s) => s.type === 'G02' || s.type === 'G03').length;
        const lineCnt = c.segments.filter((s) => s.type === 'G01').length;
        if (lineCnt === 0 && arcCnt === 4) {
          totalRoundContours++;
          expect(c.startPoint).toEqual(c.endPoint);
        } else if (lineCnt === 2 && arcCnt === 4) {
          totalOvalContours++;
          expect(c.startPoint).toEqual(c.endPoint);
        }
      }
    }

    expect(totalArcLines).toBeGreaterThan(20);
    expect(totalRoundContours).toBeGreaterThan(0);
    expect(totalOvalContours).toBeGreaterThan(0);
  });

  it('[CNC-3] Cắt đứt cuối tấm 6m khóa chiều Y: 0.0 → 1202.0 (khổ 1200/1205), sheetWidth+2.0 cho khổ cuộn khác, tấm rời giữ sheetWidth & gom mượt Khấu Chấn V đối đỉnh', () => {
    // 3a. Quy tắc resolveCoilCutoffYHigh
    expect(resolveCoilCutoffYHigh(1200)).toBe(1202);
    expect(resolveCoilCutoffYHigh(1205)).toBe(1202);
    expect(resolveCoilCutoffYHigh(1250)).toBe(1252);

    // 3b. Tấm tôn cuộn 1200 × 6000 mm -> đường cắt cuối cùng Y: 0.0 → 1202.0
    const p = createDefaultBichVParams();
    p.L = 900;
    p.W = 600;
    p.thickness = 2;
    const computed = computeBichV(p);

    const nestCoil1200 = computeNestingLayout(
      [
        {
          id: 'coil-1200',
          lsx: '10502',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 1.5,
          quantity: 3,
          computed,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        remnantCutEnabled: true,
      },
    );

    const coilSheet = nestCoil1200.sheets[0];
    const coilExport = exportNestingSheetToCnc(coilSheet, true);
    const lastContour = coilExport.contours[coilExport.contours.length - 1];
    expect(coilExport.stats.hasCoilCutoff).toBe(true);
    expect(lastContour.startPoint.y).toBe(0);
    expect(lastContour.endPoint.y).toBe(1202);

    // Các contour trước bước cắt đứt cuối (các cột giữa tấm & tôn thừa) không được vượt quá 1200.0
    for (let i = 0; i < coilExport.contours.length - 1; i++) {
      const c = coilExport.contours[i];
      expect(c.startPoint.y).toBeLessThanOrEqual(1200);
      expect(c.endPoint.y).toBeLessThanOrEqual(1200);
    }

    // 3c. Tấm cắt rời 1250 × 3200 mm -> KHÔNG cắt lố quá 1250.0
    const nestFlat = computeNestingLayout(
      [
        {
          id: 'flat-3200',
          lsx: '10503',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 2,
          computed,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1250,
        sheetLength: 3200,
        gap: 0,
        coEdge: true,
        remnantCutEnabled: true,
      },
    );
    const flatExport = exportNestingSheetToCnc(nestFlat.sheets[0], true);
    expect(flatExport.stats.hasCoilCutoff).toBe(false);
    expect(flatExport.stats.maxY).toBeLessThanOrEqual(1250);

    // 3d. Ranh giới 2 cột có 2 vết Khấu Chấn V đối đỉnh: trục đứng chính liền 1 chuỗi + mũi V đối diện cắt gọn 3 điểm (0 sót, 0 cắt đúp)
    const notchCfg = { enabled: true, width: 1, depth: 2 };
    const leftBar = applyVBendNotches(createRectPolyline(0, 0, 500, 80), [40], notchCfg);
    const rightBar = applyVBendNotches(createRectPolyline(500, 0, 500, 80), [40], notchCfg);
    const anchored = buildAnchoredCoEdgeCutChains([leftBar, rightBar], []);
    const boundaryChains = anchored.columns[0]?.releaseChains ?? [];
    // Trục đứng chính đi suốt 0 -> 80 qua mũi V cột trái (1 chuỗi >= 5 đỉnh) + 1 chuỗi mũi V đối diện 3 đỉnh ở x=500 -> tip 502
    const mainSpanChain = boundaryChains.find(
      (poly) =>
        Math.abs(poly.vertices[0].y - 0) < 0.1 &&
        Math.abs(poly.vertices[poly.vertices.length - 1].y - 80) < 0.1,
    );
    const oppNotchChain = boundaryChains.find(
      (poly) =>
        poly.vertices.length === 3 &&
        poly.vertices.some((v) => Math.abs(v.x - 502) < 0.1 && Math.abs(v.y - 40) < 0.1),
    );
    expect(mainSpanChain).toBeDefined();
    expect(mainSpanChain!.vertices.some((v) => Math.abs(v.x - 498) < 0.1)).toBe(true);
    expect(oppNotchChain).toBeDefined();

    // 3e. Trải tấm DXF phụ cũng KHÔNG còn tạo layer MARK (bảng LAYER chỉ duy nhất lớp '0')
    const { dxfText } = exportNestingSheetToDxf(coilSheet, true);
    expect(parseDxfLayerNames(dxfText)).toEqual(['0']);
  });

  it('[CNC-4] Tên file Trải tấm đơn giản <LSX>_#n.cnc/.dxf (BanVe_#n nếu trống), đa độ dày đánh số liên tục trong .ZIP .CNC & đồng bộ preview', async () => {
    expect(buildNestingSheetCncFilename('10016', 1)).toBe('10016_#1.cnc');
    expect(buildNestingSheetCncFilename('10016', 2)).toBe('10016_#2.cnc');
    expect(buildNestingSheetCncFilename('', 1)).toBe('BanVe_#1.cnc');
    expect(buildNestingSheetDxfFilename('10016', 2, 3)).toBe('10016_#3.dxf');
    expect(buildNestingSheetDxfFilename('', 2, 1)).toBe('BanVe_#1.dxf');

    const p2 = createDefaultBichVParams();
    p2.thickness = 2;
    const p3 = createDefaultBichVParams();
    p3.thickness = 3;

    const multiThkNesting = computeNestingLayout(
      [
        {
          id: 'thk-2',
          lsx: '10888',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          computed: computeBichV(p2),
        },
        {
          id: 'thk-3',
          lsx: '10888',
          itemNo: '2',
          flangeType: 'bich-v-vuong',
          thickness: 3,
          quantity: 1,
          computed: computeBichV(p3),
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1250,
        sheetLength: 3200,
      },
    );

    expect(multiThkNesting.sheets.length).toBeGreaterThanOrEqual(2);
    const { zipUint8Array, fileNames } = await exportNestingToCncZip('10888', multiThkNesting);
    expect(fileNames).toEqual(
      multiThkNesting.sheets.map((_, idx) => `10888_#${idx + 1}.cnc`),
    );

    const zip = await JSZip.loadAsync(zipUint8Array);
    const entries = Object.keys(zip.files);
    expect(entries).toEqual(fileNames);
    for (const fn of entries) {
      expect(fn.endsWith('.cnc')).toBe(true);
      const txt = await zip.file(fn)!.async('string');
      expect(txt.trim().endsWith('M03')).toBe(true);
    }

    const previewSheets = buildNestingCncPreviewSheets('10888', multiThkNesting);
    expect(previewSheets[0].exportFormat).toBe('cnc');
    expect(previewSheets[0].filename).toBe('10888_#1.cnc');
    expect(previewSheets[0].dxfFallbackFilename).toBe('10888_#1.dxf');
    expect(previewSheets[0].cncStats?.pierceCount).toBeGreaterThan(0);
    expect(previewSheets[0].cncStats?.totalCutLengthMm).toBeGreaterThan(0);

    // Tương thích ngược GlobalSettings cũ có markDefaultEnabled = true -> đọc không lỗi nhưng Nesting luôn tắt laserMarkEnabled
    const legacy = normalizeGlobalSettings({
      ...createDefaultGlobalSettings(),
      output: { ...createDefaultGlobalSettings().output, markDefaultEnabled: true },
    });
    expect(createNestingConfigFromSettings(legacy).laserMarkEnabled).toBe(false);
  });

  it('[UI-2] Ẩn nút PDF/DXF trên header ở cả tab Vẽ Hàng Loạt & Trải tấm, gỡ Khắc Số Mục và hướng xếp thủ công khỏi UI, giữ 100% tiếng Việt phổ thông', () => {
    const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

    const appSrc = readSrc('src/App.tsx');
    const nestSrc = readSrc('src/core/components/NestingViewport.tsx');
    const previewSrc = readSrc('src/core/components/DxfPreviewModal.tsx');
    const settingsSrc = readSrc('src/core/components/GlobalSettingsModal.tsx');
    const ctxSrc = readSrc('src/core/components/SmartContextMenu.tsx');
    const edgeModalSrc = readSrc('src/core/components/EdgeHoleEditorModal.tsx');

    // Header chỉ hiện nút PDF & DXF ở các tab xem Bản Vẽ đơn (showDrawingWorkspace), ẩn ở cả Vẽ Hàng Loạt ('table') lẫn Trải tấm ('nesting')
    const headerMatch = appSrc.match(/<header[\s\S]*?<\/header>/);
    expect(headerMatch).not.toBeNull();
    const headerBlock = headerMatch![0];
    expect(headerBlock).toContain('{showDrawingWorkspace && (');
    expect(headerBlock).toContain('handleHeaderPdfClick');
    expect(headerBlock).toContain('handleHeaderDxfClick');
    expect(headerBlock).not.toContain("viewportTab !== 'nesting'");

    // Gỡ hoàn toàn công tắc Khắc Số Mục khỏi NestingViewport, DxfPreviewModal, GlobalSettingsModal
    expect(nestSrc).not.toContain('Khắc Số Mục');
    expect(previewSrc).not.toContain('Khắc Số Mục');
    expect(settingsSrc).not.toContain('Khắc Số Mục');

    // Menu chuột phải Trải tấm đổi nhãn sang .CNC và KHÔNG còn tùy chọn hướng xếp thủ công
    expect(ctxSrc).toContain('Xem trước .CNC tấm đang xem');
    expect(ctxSrc).not.toContain('Hướng xếp tôn');
    expect(ctxSrc).not.toContain('Trái → Phải');
    expect(ctxSrc).not.toContain('Dưới → Lên');
    expect(ctxSrc).not.toContain('Trên → Dưới');
    expect(ctxSrc).not.toContain('packDirection');

    // Không lộ SeYoung / G00 / API / JSON trong text hiển thị UI
    for (const src of [nestSrc, previewSrc, edgeModalSrc, ctxSrc]) {
      expect(src).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    }
    expect(nestSrc).not.toContain('Xem thứ tự cắt');
    expect(nestSrc).not.toContain('showCutOrder');
    expect(nestSrc).not.toContain('Lề Tấm');
    expect(previewSrc).not.toContain('Xem thứ tự cắt');
    expect(previewSrc).not.toContain('showCutOrder');
  });

  it('[DIM-3] EdgeHoleEditorModal: đủ 100% bước lỗ không cắt khuyết, tự so le chữ khi sát nhau & làm gọn cột Bước ΔX', () => {
    expect(formatEditorStepValue(136.333333, 2)).toBe(136.33);
    expect(formatEditorStepValue(72.5, 2)).toBe(72.5);
    expect(formatEditorStepValue(150.000001, 2)).toBe(150);
    expect(formatEditorStepValue(-0, 2)).toBe(0);

    const p = createDefaultBichVParams();
    p.L = 2400;
    p.W = 1200;
    p.holes.enabled = true;
    const computed = computeBichV(p);
    const drawing = computed.punchDrawing as RectPunchDrawing;
    const dimPlan = buildRectHoleDimPlan(drawing);

    // Chuỗi ngang: xuất đủ 100% (startEdge + tất cả steps + endEdge), không cắt khuyết giữa
    const horizLayout = computeFullEdgeDimLayout({
      chain: dimPlan.top,
      mapCoord: (v) => 100 + v * 0.25,
      orientation: 'horiz',
      roundDim: true,
    });
    const expectedHorizCount =
      (dimPlan.top.startEdge ? 1 : 0) + dimPlan.top.steps.length + (dimPlan.top.endEdge ? 1 : 0);
    expect(horizLayout.items.length).toBe(expectedHorizCount);
    expect(dimPlan.top.steps.length).toBeGreaterThanOrEqual(12);
    expect(horizLayout.ticksPx.length).toBe(dimPlan.top.holePositions.length + 2);

    // Khi bước lỗ sát nhau (scale nhỏ), tự so le sang staggerLevel > 0 để tránh chồng chữ
    const denseHoriz = computeFullEdgeDimLayout({
      chain: dimPlan.top,
      mapCoord: (v) => 100 + v * 0.08,
      orientation: 'horiz',
      roundDim: true,
    });
    expect(denseHoriz.items.length).toBe(expectedHorizCount);
    expect(denseHoriz.items.some((it) => it.staggerLevel > 0)).toBe(true);

    // Chuỗi dọc: xuất đủ 100% và tự so le khi sát nhau
    const vertLayout = computeFullEdgeDimLayout({
      chain: dimPlan.left,
      mapCoord: (v) => 80 + v * 0.12,
      orientation: 'vert',
      roundDim: true,
    });
    const expectedVertCount =
      (dimPlan.left.startEdge ? 1 : 0) + dimPlan.left.steps.length + (dimPlan.left.endEdge ? 1 : 0);
    expect(vertLayout.items.length).toBe(expectedVertCount);
    expect(vertLayout.ticksPx.length).toBe(dimPlan.left.holePositions.length + 2);
    expect(vertLayout.items.some((it) => it.staggerLevel > 0)).toBe(true);

    // Đảm bảo đã bỏ selectVisibleStepIndices trong EdgeHoleEditorModal.tsx
    const edgeModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/EdgeHoleEditorModal.tsx'),
      'utf8',
    );
    expect(edgeModalSrc).not.toContain('selectVisibleStepIndices');
  });

  it('[CNC-5] Đơn hỗn hợp t = 1.5 mm + t = 2.0 mm: nhóm 1.5mm tự tách Tôn cuộn 1200×6000 & cắt đứt X_end (Y: 0.0 → sheetWidth+2.0), nhóm 2.0mm luôn Tôn tấm rời & KHÔNG cắt đứt cuộn, UI đồng bộ tiếng Việt', () => {
    const p15 = createDefaultBichVParams();
    p15.L = 900;
    p15.W = 600;
    p15.thickness = 1.5;

    const p20 = createDefaultBichVParams();
    p20.L = 900;
    p20.W = 600;
    p20.thickness = 2;

    const mixedItems = [
      {
        id: 'mix-15',
        lsx: '10990',
        itemNo: '1',
        flangeType: 'bich-v-vuong' as const,
        thickness: 1.5,
        quantity: 3,
        computed: computeBichV(p15),
      },
      {
        id: 'mix-20',
        lsx: '10990',
        itemNo: '2',
        flangeType: 'bich-v-vuong' as const,
        thickness: 2,
        quantity: 2,
        computed: computeBichV(p20),
      },
    ];

    // Khi đang chọn khổ tấm rời 830×3200: t=1.5 tự sang Tôn cuộn 1200×6000; t=2.0 giữ nguyên 830×3200
    const nestFromFlat = computeNestingLayout(mixedItems, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 830,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      remnantCutEnabled: true,
    });

    const coilSheets = nestFromFlat.sheets.filter((s) => s.thickness === 1.5);
    const flatSheets = nestFromFlat.sheets.filter((s) => s.thickness === 2);
    expect(coilSheets.length).toBeGreaterThanOrEqual(1);
    expect(flatSheets.length).toBeGreaterThanOrEqual(1);

    for (const sh of coilSheets) {
      expect(sh.isCoilMode).toBe(true);
      expect(sh.sheetWidth).toBe(1200);
      expect(sh.sheetLength).toBe(6000);
      expect(sh.effectiveCutLengthMm).toBeGreaterThan(0);
      const cnc = exportNestingSheetToCnc(sh, true);
      expect(cnc.stats.hasCoilCutoff).toBe(true);
      const last = cnc.contours[cnc.contours.length - 1];
      expect(last.startPoint.y).toBe(0);
      expect(last.endPoint.y).toBe(1202);
    }

    for (const sh of flatSheets) {
      expect(sh.isCoilMode).toBe(false);
      expect(sh.sheetWidth).toBe(830);
      expect(sh.sheetLength).toBe(3200);
      const cnc = exportNestingSheetToCnc(sh, true);
      expect(cnc.stats.hasCoilCutoff).toBe(false);
      expect(cnc.stats.maxY).toBeLessThanOrEqual(830);
    }

    // Khi cài khổ cuộn rộng 1250×6000: t=1.5 dùng cuộn 1250×6000 cắt đứt Y: 0.0 → 1252.0; t=2.0 tự về tấm rời 1250×3200 & KHÔNG cắt đứt cuộn
    const nestFromCoilWide = computeNestingLayout(mixedItems, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      remnantCutEnabled: true,
    });
    const wideCoilSheet = nestFromCoilWide.sheets.find((s) => s.thickness === 1.5)!;
    const autoFlatSheet = nestFromCoilWide.sheets.find((s) => s.thickness === 2)!;
    expect(wideCoilSheet.isCoilMode).toBe(true);
    expect(wideCoilSheet.sheetWidth).toBe(1250);
    expect(wideCoilSheet.sheetLength).toBe(6000);
    const wideCoilCnc = exportNestingSheetToCnc(wideCoilSheet, true);
    expect(wideCoilCnc.stats.hasCoilCutoff).toBe(true);
    expect(wideCoilCnc.contours[wideCoilCnc.contours.length - 1].endPoint.y).toBe(1252);

    expect(autoFlatSheet.isCoilMode).toBe(false);
    expect(autoFlatSheet.sheetWidth).toBe(1250);
    expect(autoFlatSheet.sheetLength).toBe(3200);
    const autoFlatCnc = exportNestingSheetToCnc(autoFlatSheet, true);
    expect(autoFlatCnc.stats.hasCoilCutoff).toBe(false);
    expect(autoFlatCnc.stats.maxY).toBeLessThanOrEqual(1250);

    // Kiểm tra NestingViewport hiển thị Tôn cuộn vs Tôn tấm rõ ràng và giữ 100% tiếng Việt phổ thông
    const nestSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    expect(nestSrc).toContain('Tôn cuộn');
    expect(nestSrc).toContain('Tôn tấm');
    expect(nestSrc).toContain('Phần cuộn chưa cắt');
    expect(nestSrc).toContain('Cắt thực');
  });
});
