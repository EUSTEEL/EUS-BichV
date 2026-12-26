import { describe, expect, it } from 'vitest';
import { createEmptyInitialBatch } from '../src/App';
import { parseExcelPaste } from '../src/batch/excelPasteParser';
import {
  arrangeSingleItemParts,
  buildLayoutDxfPreviewData,
  buildNestingDxfPreviewSheets,
  DEFAULT_DXF_COLORS,
  exportNestingSheetToDxf,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { createDefaultRectBoltConfig } from '../src/core/holeDistribution';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { exportNestingPdfArrayBuffer, exportPdfToArrayBuffer } from '../src/core/pdfExporter';
import type { BichVParams } from '../src/core/types';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { computeBichVTuyChon } from '../src/flanges/bich-v-tuy-chon/calculator';

function parseDxfSections(dxf: string): Array<{ type: string; layer: string; color?: string; pairs: Array<[string, string]> }> {
  const lines = dxf.replace(/\r\n/g, '\n').split('\n');
  const entities: Array<{ type: string; layer: string; color?: string; pairs: Array<[string, string]> }> = [];
  let inEntities = false;
  let current: { type: string; layer: string; color?: string; pairs: Array<[string, string]> } | null = null;

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '2' && val === 'ENTITIES') {
      inEntities = true;
      continue;
    }
    if (inEntities && code === '0' && val === 'ENDSEC') {
      if (current) entities.push(current);
      break;
    }
    if (!inEntities) continue;
    if (code === '0') {
      if (current) entities.push(current);
      current = { type: val, layer: '', pairs: [] };
    } else if (current) {
      current.pairs.push([code, val]);
      if (code === '8') current.layer = val;
      if (code === '62') current.color = val;
    }
  }
  return entities;
}

describe('Nâng cấp EUS-BichV v2.1', () => {
  it('1. Khởi tạo trắng hoàn toàn (0 mục trong Bảng LSX)', () => {
    const init = createEmptyInitialBatch();
    expect(init).toEqual([]);
    expect(init).toHaveLength(0);
  });

  it('2. V Theo yêu cầu: mặc định null buộc nhập tay (báo lỗi nếu thiếu), đủ Bước/Min/Max mới chia lỗ', () => {
    const cfg = createDefaultRectBoltConfig();
    expect(cfg.customStep).toBeNull();
    expect(cfg.edgeMin).toBeNull();
    expect(cfg.edgeMax).toBeNull();

    const pMissing = createDefaultBichVParams();
    pMissing.holes.mode = 'custom';
    pMissing.holes.customStep = null;
    pMissing.holes.edgeMin = null;
    pMissing.holes.edgeMax = null;

    const rMissing = computeBichV(pMissing, { itemNo: '1' });
    expect(rMissing.messages.some((m) => m.message.includes('Theo yêu cầu'))).toBe(true);

    const pValid: BichVParams = {
      ...pMissing,
      holes: {
        ...pMissing.holes,
        customStep: 150,
        edgeMin: 40,
        edgeMax: 100,
      },
    };
    const rValid = computeBichV(pValid, { itemNo: '1' });
    expect(rValid.messages.filter((m) => m.severity === 'error')).toHaveLength(0);
    expect(rValid.punchDrawing.kind).toBe('rect');
    if (rValid.punchDrawing.kind === 'rect') {
      expect(rValid.punchDrawing.topSteps.length).toBeGreaterThan(1);
    }
  });

  it('3. Quy tắc Tự động Cạnh phủ (Ưu tiên 1 theo chiều không chia, Ưu tiên 2 L>2000 & W>500 -> Ngắn phủ)', () => {
    // Ưu tiên 1a: Chia chiều L (count=2), không chia W -> W (cạnh ngắn) tự động phủ
    const pSplitL = createDefaultBichVParams();
    pSplitL.L = 1000;
    pSplitL.W = 400;
    pSplitL.outerBarMode = 'auto';
    pSplitL.moduleSplit = { count: 2, customLengths: [] };
    const rSplitL = computeBichV(pSplitL, { itemNo: '1' });
    expect(rSplitL.punchDrawing.kind === 'rect' && rSplitL.punchDrawing.outerBarAxis).toBe('W');
    expect(rSplitL.cncParts.filter((p) => p.id.startsWith('inner-'))).toHaveLength(4); // L split 2 × 2 bars
    expect(rSplitL.cncParts.filter((p) => p.id.startsWith('outer-'))).toHaveLength(2); // W covers uncut

    // Ưu tiên 1b: V Tự Chọn chia chiều W (countW=2), không chia L -> L tự động phủ
    const pSplitW = createDefaultBichVParams();
    pSplitW.L = 2500;
    pSplitW.W = 800;
    pSplitW.outerBarMode = 'auto';
    pSplitW.moduleSplit = { count: 1, customLengths: [], countW: 2, customLengthsW: [] };
    const rSplitW = computeBichVTuyChon(pSplitW, { itemNo: '2' });
    expect(rSplitW.punchDrawing.kind === 'rect' && rSplitW.punchDrawing.outerBarAxis).toBe('L');
    expect(rSplitW.cncParts.filter((p) => p.id.startsWith('inner-'))).toHaveLength(4); // W split 2 × 2 bars
    if (rSplitW.punchDrawing.kind === 'rect') {
      expect(rSplitW.punchDrawing.moduleCutYs?.length).toBe(1);
    }

    // Ưu tiên 2a: Nguyên thanh L=2500 > 2000 & W=600 > 500 -> W (Ngắn phủ)
    const pBig = createDefaultBichVParams();
    pBig.L = 2500;
    pBig.W = 600;
    pBig.outerBarMode = 'auto';
    const rBig = computeBichV(pBig, { itemNo: '3' });
    expect(rBig.punchDrawing.kind === 'rect' && rBig.punchDrawing.outerBarAxis).toBe('W');

    // Ưu tiên 2b: L=2500 > 2000 nhưng W=400 <= 500 -> L (Dài phủ)
    const pNarrow = createDefaultBichVParams();
    pNarrow.L = 2500;
    pNarrow.W = 400;
    pNarrow.outerBarMode = 'auto';
    const rNarrow = computeBichV(pNarrow, { itemNo: '4' });
    expect(rNarrow.punchDrawing.kind === 'rect' && rNarrow.punchDrawing.outerBarAxis).toBe('L');

    // Ưu tiên 2c: Ngưỡng tùy chỉnh trong Cài đặt chung
    const customSettings = createDefaultGlobalSettings();
    customSettings.geometry.autoShortOuterLongThreshold = 1500;
    customSettings.geometry.autoShortOuterShortThreshold = 350;
    const pThreshold = createDefaultBichVParams();
    pThreshold.L = 1800;
    pThreshold.W = 400;
    const rThreshold = computeBichV(pThreshold, { itemNo: '5', settings: customSettings });
    expect(rThreshold.punchDrawing.kind === 'rect' && rThreshold.punchDrawing.outerBarAxis).toBe('W');

    // Ép thủ công: 'long' vượt qua Ưu tiên 2
    const pForceLong: BichVParams = { ...pBig, outerBarMode: 'long' };
    const rForceLong = computeBichV(pForceLong, { itemNo: '6' });
    expect(rForceLong.punchDrawing.kind === 'rect' && rForceLong.punchDrawing.outerBarAxis).toBe('L');
  });

  it('4. Bodor Thinker 3.0 DXF: Lớp 0 & toàn bộ entity cắt mặc định màu Vàng ACI 2 (62=2) + DXF Preview data', () => {
    expect(DEFAULT_DXF_COLORS).toEqual({ cut: 2, mark: 1, sheet: 8 });
    const vRes = computeBichV(createDefaultBichVParams(), { itemNo: '1' });

    const singleDxf = exportSingleItemToDxf(vRes, { includeDim: true, includeMark: false });
    // Layer table có lớp 0 kèm group 62 = 2 và không có lớp CUT
    expect(singleDxf).toMatch(/AcDbLayerTableRecord[\r\n]+\s*2[\r\n]+0[\s\S]*?62[\r\n]+\s*2[\r\n]/);
    expect(singleDxf).not.toMatch(/\r?\n2\r?\nCUT\r?\n/);

    const cutEntities = parseDxfSections(singleDxf).filter((e) => e.layer === '0');
    expect(cutEntities.length).toBeGreaterThan(8);
    for (const ent of cutEntities) {
      expect(ent.color).toBe('2');
    }

    // Override màu cắt = 3 (Xanh lá ACI 3) trên lớp 0
    const customDxf = exportSingleItemToDxf(vRes, {
      includeDim: false,
      includeMark: false,
      colors: { cut: 3, mark: 1, sheet: 8 },
    });
    const customCuts = parseDxfSections(customDxf).filter((e) => e.layer === '0');
    expect(customCuts.every((e) => e.color === '3')).toBe(true);

    // DxfPreviewData cho layout
    const layoutPreview = buildLayoutDxfPreviewData(
      arrangeSingleItemParts(vRes),
      'p1',
      'Mục 1',
      'V-0712.dxf',
      { includeDim: true, includeMark: false },
    );
    expect(layoutPreview.cutContours.length).toBe(4);
    expect(layoutPreview.cutHoles.length).toBeGreaterThan(8);
  });

  it('5. Trải tấm hướng Dưới → Lên (bottom-to-top) xếp cột hợp lệ & xuất DXF/PDF Đen-Trắng', () => {
    const p1 = createDefaultBichVParams();
    p1.L = 800;
    p1.W = 400;
    const res1 = computeBichV(p1, { itemNo: '10', forceMark: true });

    const nestingBtt = computeNestingLayout(
      [
        {
          id: 'it-10',
          lsx: '10020',
          itemNo: '10',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 3,
          computed: res1,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        packDirection: 'bottom-to-top',
        laserMarkEnabled: true,
      },
    );

    expect(nestingBtt.config.packDirection).toBe('bottom-to-top');
    expect(nestingBtt.sheets.length).toBeGreaterThanOrEqual(1);
    const sh0 = nestingBtt.sheets[0];
    expect(sh0.placements.length).toBeGreaterThan(0);

    // Kiểm tra các phôi nằm gọn trong lề tấm tôn và không đè nhau
    for (const pl of sh0.placements) {
      expect(pl.x).toBeGreaterThanOrEqual(DEFAULT_NESTING_CONFIG.margin - 1e-6);
      expect(pl.y).toBeGreaterThanOrEqual(DEFAULT_NESTING_CONFIG.margin - 1e-6);
      expect(pl.x + pl.placedWidth).toBeLessThanOrEqual(
        DEFAULT_NESTING_CONFIG.sheetLength - DEFAULT_NESTING_CONFIG.margin + 1e-6,
      );
      expect(pl.y + pl.placedHeight).toBeLessThanOrEqual(
        DEFAULT_NESTING_CONFIG.sheetWidth - DEFAULT_NESTING_CONFIG.margin + 1e-6,
      );
    }

    // Kiểm tra DXF Trải tấm dùng đúng màu ACI 2 trên lớp 0 & xem trước DXF sheet
    const { dxfText } = exportNestingSheetToDxf(sh0, true);
    const sheetCutEnts = parseDxfSections(dxfText).filter((e) => e.layer === '0');
    expect(sheetCutEnts.length).toBeGreaterThan(0);
    expect(sheetCutEnts.every((e) => e.color === '2')).toBe(true);

    const nestPreviewSheets = buildNestingDxfPreviewSheets('10020', nestingBtt);
    expect(nestPreviewSheets).toHaveLength(nestingBtt.sheets.length);

    // Kiểm tra xuất PDF Đột & PDF Trải tấm (hợp lệ %PDF-)
    const punchPdf = exportPdfToArrayBuffer(
      '10020',
      [{ lsx: '10020', meta: { lsx: '10020', itemNo: '10', quantity: 3 }, result: res1 }],
      { roundSymmetricInteger: true, itemsPerPage: 1 },
    );
    expect(new TextDecoder('latin1').decode(new Uint8Array(punchPdf).slice(0, 8))).toContain('%PDF-');

    const nestPdf = exportNestingPdfArrayBuffer('10020', nestingBtt);
    expect(new TextDecoder('latin1').decode(new Uint8Array(nestPdf).slice(0, 8))).toContain('%PDF-');
  });

  it('6. Parse Excel 17 cột (v2.1) đọc đủ Lỗ ĐB, Cạnh phủ, Chia mảnh (L/W), Theo yêu cầu & Ghi chú', () => {
    const tsv = [
      'LSX\tMục\tLoại\tL / D / L1\tW / Vành / W\tQuy cách\tt\tHệ ống\tQuay\tSL\tLỗ\tChia lỗ\tLỗ ĐB\tCạnh phủ\tLiên kết\tChia mảnh\tGhi chú',
      '2026\t1\tV Tự Chọn\t3000\t800\tV35x45\t2\tThường\tNgoài\t2\tOval D8 (10x14)\tYC 150/40-100\tLỗ góc riêng, Bỏ 4 góc\tNgắn phủ\tTán đinh\tL:2 W:2\tHàng mẫu v2.1',
      '2026\t2\tV Chuẩn\t1000\t500\tV40x40\t2\tThường\tNgoài\t1\tOval D8 (10x14)\tTiêu chuẩn\t1 lỗ giữa\tDài phủ\tHàn\tNguyên\tTest giữa',
    ].join('\n');

    const parsed = parseExcelPaste(tsv);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.items).toHaveLength(2);

    const p0 = parsed.items[0].params as BichVParams;
    expect(parsed.items[0].flangeType).toBe('bich-v-tuy-chon');
    expect(p0.holes.mode).toBe('custom');
    expect(p0.holes.customStep).toBe(150);
    expect(p0.holes.edgeMin).toBe(40);
    expect(p0.holes.edgeMax).toBe(100);
    expect(p0.holes.skipCornerHoles).toBe(true);
    expect(p0.holes.independentCornerHoles).toBe(true);
    expect(p0.outerBarMode).toBe('short');
    expect(p0.rivet.mode).toBe('rivet');
    expect(p0.moduleSplit?.count).toBe(2);
    expect(p0.moduleSplit?.countW).toBe(2);
    expect(parsed.items[0].meta.note).toBe('Hàng mẫu v2.1');

    const p1 = parsed.items[1].params as BichVParams;
    expect(p1.holes.mode).toBe('center-one');
    expect(p1.outerBarMode).toBe('long');
  });
});
