import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  buildExcelTemplateArrayBuffer,
  EXCEL_TEMPLATE_HEADERS,
} from '../src/batch/excelTemplateExporter';
import { exportNestingSheetToDxf, exportSingleItemToDxf } from '../src/core/dxfExporter';
import { OVAL_PRESETS } from '../src/core/holeDistribution';
import {
  computeNestingLayout,
  DEFAULT_NESTING_CONFIG,
  resolveNestingTagMap,
} from '../src/core/nestingEngine';
import {
  exportNestingPdfArrayBuffer,
  exportPdfToArrayBuffer,
  paginatePdfEntries,
} from '../src/core/pdfExporter';
import { computeBichVTuyChon, createDefaultBichVTuyChonParams } from '../src/flanges/bich-v-tuy-chon/calculator';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { computeBichV8, createDefaultBichV8Params } from '../src/flanges/bich-v8/calculator';
import {
  ACCESSORY_CATEGORY_MODULES,
  FLANGE_CATEGORY_MODULES,
  PHASE1_FLANGE_MODULES,
} from '../src/flanges/registry';
import { computeTaiTreoU, createDefaultTaiTreoUParams } from '../src/flanges/tai-treo-u/calculator';
import { computeTaiTreoV, createDefaultTaiTreoVParams } from '../src/flanges/tai-treo-v/calculator';

function parseDxfEntities(
  dxfText: string,
): Array<{ type: string; layer: string; pairs: Array<[string, string]> }> {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length - 1) {
    if (lines[i].trim() === '2' && lines[i + 1].trim() === 'ENTITIES') {
      i += 2;
      break;
    }
    i += 2;
  }
  const entities: Array<{ type: string; layer: string; pairs: Array<[string, string]> }> = [];
  let current: { type: string; layer: string; pairs: Array<[string, string]> } | null = null;
  while (i < lines.length - 1) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    i += 2;
    if (code === '0') {
      if (current) entities.push(current);
      if (val === 'ENDSEC') break;
      current = { type: val, layer: '', pairs: [] };
    } else if (current) {
      current.pairs.push([code, val]);
      if (code === '8' && current.layer === '') current.layer = val;
    }
  }
  return entities;
}

describe('Nâng cấp v1.3 — 7 sản phẩm, EI-120 V4/V5, Oval chuẩn, 1 lỗ giữa, Chia module L, Tai treo V/U, Đa LSX & Excel mẫu', () => {
  it('1. Phân tách 7 sản phẩm (5 Hệ Bích + 2 Vật tư phụ), V8 cố định 80×30, V Tùy chọn & EI-120 V4/V5', () => {
    expect(FLANGE_CATEGORY_MODULES).toHaveLength(5);
    expect(ACCESSORY_CATEGORY_MODULES).toHaveLength(3);
    expect(PHASE1_FLANGE_MODULES).toHaveLength(8);

    // V8 cố định cánh ôm A = 30, cánh lỗ B = 80
    const v8Res = computeBichV8(createDefaultBichV8Params());
    expect(v8Res.summary.metrics.geometryMode).toBe('outward-insert');
    expect(v8Res.summary.metrics.blankHeight).toBe(110);

    // V Tùy chọn tự do A × B
    const vc = createDefaultBichVTuyChonParams();
    vc.wingA = 35;
    vc.wingB = 45;
    const vcRes = computeBichVTuyChon(vc);
    expect(vcRes.summary.metrics.blankHeight).toBe(80);

    // EI-120 Quay Ngoài: V4 = 8mm (32mm từ lòng), V5 = 10mm (40mm từ lòng), V3 báo lỗi đỏ
    const base = createDefaultBichVParams();
    base.ductType = 'EI-120';
    base.orientation = 'outward';

    const rV4 = computeBichV({ ...base, wingA: 40, wingB: 40 });
    expect(rV4.summary.metrics.holeEdgeOffset).toBe(8);
    expect(rV4.messages.some((m) => m.code === 'EI120_REQUIRES_V4_OR_V5')).toBe(false);

    const rV5 = computeBichV({ ...base, wingA: 50, wingB: 50 });
    expect(rV5.summary.metrics.holeEdgeOffset).toBe(10);
    expect(rV5.messages.some((m) => m.code === 'EI120_REQUIRES_V4_OR_V5')).toBe(false);

    const rV3 = computeBichV({ ...base, wingA: 30, wingB: 30 });
    expect(rV3.messages.some((m) => m.code === 'EI120_REQUIRES_V4_OR_V5')).toBe(true);
  });

  it('2. Bảng lỗ Oval thống nhất (10×14, 11×15, 13×17) & sửa góc xoay 4 lỗ góc khi hoán đổi phủ bì/lọt lòng', () => {
    expect(OVAL_PRESETS.map((p) => `${p.ovalWidth}x${p.ovalLength}`)).toEqual([
      '10x14',
      '11x15',
      '13x17',
    ]);

    const pNormal = createDefaultBichVParams();
    pNormal.swapOuterBars = false;
    const rNormal = computeBichV(pNormal);

    const pSwap = createDefaultBichVParams();
    pSwap.swapOuterBars = true;
    const rSwap = computeBichV(pSwap);

    expect(rNormal.punchDrawing.kind).toBe('rect');
    expect(rSwap.punchDrawing.kind).toBe('rect');
    if (rNormal.punchDrawing.kind === 'rect' && rSwap.punchDrawing.kind === 'rect') {
      const normalCorners = rNormal.punchDrawing.holes.filter((h) => h.role === 'corner');
      const swapCorners = rSwap.punchDrawing.holes.filter((h) => h.role === 'corner');
      expect(normalCorners).toHaveLength(4);
      expect(swapCorners).toHaveLength(4);
      // L phủ bì -> 4 lỗ góc nằm trên thanh ngang L (0 rad)
      for (const h of normalCorners) {
        expect(h.rotationRad).toBeCloseTo(0, 6);
      }
      // W phủ bì (swapOuterBars = true) -> 4 lỗ góc xoay 90° nằm dọc thanh đứng W (PI/2 rad)
      for (const h of swapCorners) {
        expect(h.rotationRad).toBeCloseTo(Math.PI / 2, 6);
      }
    }
  });

  it('3. Chế độ "1 lỗ chính giữa mỗi cạnh" (center-one) & PDF Đột đếm lỗ theo Cách B (từng thanh + cỡ bulong)', () => {
    const p = createDefaultBichVParams();
    p.L = 1000;
    p.W = 500;
    p.holes.mode = 'center-one';
    p.holes.skipCornerHoles = false;

    const res = computeBichV(p);
    // 4 lỗ góc + 2 lỗ thân cạnh L + 2 lỗ thân cạnh W = 8 lỗ tổng cộng
    expect(res.summary.totalBoltHoles).toBe(8);
    if (res.punchDrawing.kind === 'rect') {
      // Cạnh L: 2 góc + 1 giữa = 3 lỗ -> 2 bước bằng nhau
      expect(res.punchDrawing.topHoleXs).toHaveLength(3);
      expect(res.punchDrawing.topSteps[0]).toBeCloseTo(res.punchDrawing.topSteps[1], 6);
      // Cạnh W: 2 góc + 1 giữa = 3 lỗ -> 2 bước bằng nhau
      expect(res.punchDrawing.leftHoleYs).toHaveLength(3);
      expect(res.punchDrawing.leftSteps[0]).toBeCloseTo(res.punchDrawing.leftSteps[1], 6);
    }

    // Cách B trên khối thông tin PDF: ghi rõ số lỗ từng thanh + cỡ bulong
    const lines = res.infoLines('10016', { itemNo: '33', quantity: 1 });
    expect(lines.some((l) => l.label === 'Thanh dài:' && l.value.includes('3 lỗ oval 10x14'))).toBe(
      true,
    );
    expect(lines.some((l) => l.label === 'Thanh ngắn:' && l.value.includes('1 lỗ oval 10x14'))).toBe(
      true,
    );
    expect(lines.some((l) => l.label === 'Chia lỗ:' && l.value === '1 lỗ giữa mỗi cạnh')).toBe(
      true,
    );

    // Khi tách riêng lỗ góc khác lỗ thân -> Thanh dài tách rõ "+ 2 lỗ góc ..."
    const pDiff = createDefaultBichVParams();
    pDiff.holes.mode = 'center-one';
    pDiff.holes.independentCornerHoles = true;
    pDiff.holes.cornerHole = { ...pDiff.holes.cornerHole, shape: 'round', diameter: 10 };
    const rDiff = computeBichV(pDiff);
    const linesDiff = rDiff.infoLines('10016', { itemNo: '33', quantity: 1 });
    expect(
      linesDiff.some(
        (l) =>
          l.label === 'Thanh dài:' &&
          l.value.includes('1 lỗ oval 10x14') &&
          l.value.includes('+ 2 lỗ góc Ø10'),
      ),
    ).toBe(true);
  });

  it('4. Chia module chiều L: chia đều L_in/k, chia lệch phân bổ nửa bù (+2.5 / -1.5) vào 2 khung C, đúng cả 2 chế độ swapOuterBars', () => {
    // a) L=4500, Ống thường Quay Ngoài (+5 mm -> L_in = 4505), swapOuterBars = true (L là thanh lọt lòng)
    const pEq = createDefaultBichVParams();
    pEq.L = 4500;
    pEq.W = 600;
    pEq.swapOuterBars = true;
    pEq.moduleSplit = { count: 2, customLengths: [] };
    const rEq = computeBichV(pEq, { itemNo: '10' });
    expect(rEq.cncParts).toHaveLength(6); // 2 phủ bì W + 4 đoạn lọt lòng L
    const innerSegsEq = rEq.cncParts.filter((c) => c.id.startsWith('inner-'));
    expect(innerSegsEq).toHaveLength(4);
    expect(innerSegsEq[0].width).toBeCloseTo(2252.5, 4);
    expect(innerSegsEq[1].width).toBeCloseTo(2252.5, 4);

    // b) Chia lệch 2500 + 2000 trên Ống thường (+5 mm -> +2.5 mỗi đầu khung C): 2502.5 & 2002.5
    const pUnevenNormal = {
      ...pEq,
      moduleSplit: { count: 2, customLengths: [2500, 2000] },
    };
    const rUN = computeBichV(pUnevenNormal, { itemNo: '10' });
    const segsUN = rUN.cncParts.filter((c) => c.id.startsWith('inner-'));
    expect(segsUN[0].width).toBeCloseTo(2502.5, 4);
    expect(segsUN[1].width).toBeCloseTo(2002.5, 4);

    // c) Chia lệch 2500 + 2000 trên Ống EI-60 (-3 mm -> -1.5 mỗi đầu khung C): 2498.5 & 1998.5
    const pUnevenEI = {
      ...pEq,
      ductType: 'EI-60' as const,
      moduleSplit: { count: 2, customLengths: [2500, 2000] },
    };
    const rUEI = computeBichV(pUnevenEI, { itemNo: '11' });
    const segsUEI = rUEI.cncParts.filter((c) => c.id.startsWith('inner-'));
    expect(segsUEI[0].width).toBeCloseTo(2498.5, 4);
    expect(segsUEI[1].width).toBeCloseTo(1998.5, 4);

    // d) Chia 3 đoạn 1500 + 1500 + 1500 trên Ống thường (+5): 2 đầu +2.5 = 1502.5, đoạn giữa giữ nguyên 1500
    const pSplit3 = {
      ...pEq,
      moduleSplit: { count: 3, customLengths: [1500, 1500, 1500] },
    };
    const rS3 = computeBichV(pSplit3, { itemNo: '12' });
    const segsS3 = rS3.cncParts.filter((c) => c.id.startsWith('inner-'));
    expect(segsS3).toHaveLength(6); // 3 đoạn × 2 thanh L
    expect(segsS3[0].width).toBeCloseTo(1502.5, 4);
    expect(segsS3[1].width).toBeCloseTo(1500, 4);
    expect(segsS3[2].width).toBeCloseTo(1502.5, 4);

    // e) Kiểm tra khi ép cạnh L phủ (outerBarMode = 'long', swapOuterBars = false): đoạn 1 & đoạn 2 cộng thêm +B mỗi đầu ngoài -> 2252.5 + 40 = 2292.5
    const pOuterL = { ...pEq, outerBarMode: 'long' as const, swapOuterBars: false };
    const rOuterL = computeBichV(pOuterL, { itemNo: '13' });
    const outerSegs = rOuterL.cncParts.filter((c) => c.id.startsWith('outer-'));
    expect(outerSegs).toHaveLength(4);
    expect(outerSegs[0].width).toBeCloseTo(2292.5, 4);
    expect(outerSegs[1].width).toBeCloseTo(2292.5, 4);
  });

  it('5. Tai treo V (14 đỉnh Lisp TAITREOV) & Tai treo U (20 đỉnh Lisp TAITREOU): R5 bulge, vát 5×5, dấu V 1×2, Oval 11×15 & KHÔNG BAO GIỜ khắc MARK', () => {
    const tvParams = createDefaultTaiTreoVParams();
    expect(tvParams.L1).toBe(45);
    expect(tvParams.L2).toBe(45);
    expect(tvParams.W).toBe(40);
    expect(tvParams.holeSpec.ovalWidth).toBe(11);
    expect(tvParams.holeSpec.ovalLength).toBe(15);

    const tvRes = computeTaiTreoV(tvParams, { itemNo: '36', forceMark: true });
    expect(tvRes.cncParts).toHaveLength(1);
    const tvPart = tvRes.cncParts[0];
    expect(tvPart.contours[0].vertices).toHaveLength(14);
    expect(tvPart.noLaserMark).toBe(true);
    expect(tvPart.marks ?? []).toHaveLength(0);
    // Kiểm tra 2 cung bo R5 với bulge = +0.414213562373095 (tan(22.5°))
    const bulgeVertsV = tvPart.contours[0].vertices.filter(
      (v) => v.bulge !== undefined && Math.abs(v.bulge - 0.414213562373095) < 1e-6,
    );
    expect(bulgeVertsV).toHaveLength(2);
    // Kiểm tra 2 mũi Khấu Chấn tại y = L2 = 45 (sâu 2 mm vào phôi)
    expect(tvPart.contours[0].vertices).toContainEqual({ x: 38, y: 45 });
    expect(tvPart.contours[0].vertices).toContainEqual({ x: 2, y: 45 });
    // Kiểm tra vát 5×5 dưới đáy
    expect(tvPart.contours[0].vertices).toContainEqual({ x: 5, y: 0 });
    expect(tvPart.contours[0].vertices).toContainEqual({ x: 35, y: 0 });

    // Tai treo U: đúng 20 đỉnh khép kín, 2 đường chấn (y = 45 & y = 85), KHÔNG khắc MARK
    const tuParams = createDefaultTaiTreoUParams();
    const tuRes = computeTaiTreoU(tuParams, { itemNo: '37', forceMark: true });
    const tuPart = tuRes.cncParts[0];
    expect(tuPart.contours[0].vertices).toHaveLength(20);
    expect(tuPart.noLaserMark).toBe(true);
    expect(tuPart.marks ?? []).toHaveLength(0);
    expect(tuPart.contours[0].vertices).toContainEqual({ x: 38, y: 45 });
    expect(tuPart.contours[0].vertices).toContainEqual({ x: 38, y: 85 });

    // Xuất DXF AC1021 của Tai treo V & U phải sạch 0 MARK, 1 biên LWPOLYLINE + 4 entity (2 LINE + 2 ARC) cho lỗ Oval
    const tvDxf = exportSingleItemToDxf(tvRes, { includeDim: true, includeMark: true });
    const tvEnts = parseDxfEntities(tvDxf);
    const tvCut = tvEnts.filter((e) => e.layer === '0');
    expect(tvEnts.filter((e) => e.layer === 'MARK')).toHaveLength(0);
    expect(tvCut).toHaveLength(5);
    expect(tvCut.filter((e) => e.type === 'LWPOLYLINE')).toHaveLength(1);
    expect(tvCut.filter((e) => e.type === 'LINE')).toHaveLength(2);
    expect(tvCut.filter((e) => e.type === 'ARC')).toHaveLength(2);

    // Xếp Tai treo V/U chung tấm tôn t = 2 mm cùng Bích V và BẬT laserMarkEnabled = true:
    // Bích V có nét MARK, nhưng Tai treo V/U TUYỆT ĐỐI 0 nét MARK!
    const vRes = computeBichV(createDefaultBichVParams(), { itemNo: '1', forceMark: true });
    const nesting = computeNestingLayout(
      [
        {
          id: 'fl1',
          lsx: '10016',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          computed: vRes,
        },
        {
          id: 'tv1',
          lsx: '10016',
          itemNo: '36',
          flangeType: 'tai-treo-v',
          thickness: 2,
          quantity: 4,
          computed: tvRes,
        },
        {
          id: 'tu1',
          lsx: '10016',
          itemNo: '37',
          flangeType: 'tai-treo-u',
          thickness: 2,
          quantity: 2,
          computed: tuRes,
        },
      ],
      { ...DEFAULT_NESTING_CONFIG, laserMarkEnabled: true },
    );

    expect(nesting.sheets).toHaveLength(1); // cùng độ dày t=2mm xếp chung 1 tấm!
    const sheet = nesting.sheets[0];
    const taiPlacements = sheet.placements.filter(
      (p) => p.flangeType === 'tai-treo-v' || p.flangeType === 'tai-treo-u',
    );
    expect(taiPlacements).toHaveLength(6);
    for (const tp of taiPlacements) {
      expect(tp.marks).toHaveLength(0);
      expect(tp.markText).toBeUndefined();
      // Nhãn PDF vẫn hiển thị đầy đủ để công nhân nhặt phôi!
      expect(tp.pdfLabel.length).toBeGreaterThan(0);
    }
  });

  it('6. Đa LSX (ngắt trang PDF 2 mục/trang, nhãn chống trùng Trải tấm), MARK DXF mặc định TẮT độc lập PDF & Excel mẫu .xlsx', () => {
    const vRes = computeBichV(createDefaultBichVParams(), { itemNo: '1', forceMark: false });

    // a) PDF 2 mục/trang tự ngắt sang trang A4 mới khi đổi số LSX (không ghép 10016 chung tờ với 10018)
    const entries = [
      { lsx: '10016', meta: { lsx: '10016', itemNo: '1', quantity: 1 }, result: vRes },
      { lsx: '10016', meta: { lsx: '10016', itemNo: '2', quantity: 1 }, result: vRes },
      { lsx: '10016', meta: { lsx: '10016', itemNo: '3', quantity: 1 }, result: vRes },
      { lsx: '10018', meta: { lsx: '10018', itemNo: '1', quantity: 1 }, result: vRes },
      { lsx: '10018', meta: { lsx: '10018', itemNo: '2', quantity: 1 }, result: vRes },
    ];
    const pages = paginatePdfEntries(entries, 2);
    // Trang 1: [10016/1, 10016/2], Trang 2: [10016/3] (ngắt trước 10018!), Trang 3: [10018/1, 10018/2]
    expect(pages).toHaveLength(3);
    expect(pages[0]).toHaveLength(2);
    expect(pages[1]).toHaveLength(1);
    expect(pages[1][0].lsx).toBe('10016');
    expect(pages[2]).toHaveLength(2);
    expect(pages[2][0].lsx).toBe('10018');

    const multiLsxPdf = exportPdfToArrayBuffer('10016', entries, {
      roundSymmetricInteger: true,
      itemsPerPage: 2,
    });
    expect(new TextDecoder('latin1').decode(new Uint8Array(multiLsxPdf).slice(0, 8))).toContain(
      '%PDF-',
    );

    // b) Chống trùng số mục giữa nhiều LSX trên Trải tấm: 10016 mục 1 -> '016-1', 10018 mục 1 -> '018-1'
    const tagMap = resolveNestingTagMap([
      { id: 'a', lsx: '10016', itemNo: '1' },
      { id: 'b', lsx: '10018', itemNo: '1' },
      { id: 'c', lsx: '10016', itemNo: '2' },
    ]);
    expect(tagMap.get('a')).toBe('016-1');
    expect(tagMap.get('b')).toBe('018-1');
    expect(tagMap.get('c')).toBe('2');

    // c) Công tắc MARK DXF mặc định TẮT -> DXF Trải tấm có 0 entity MARK, nhưng PDF Trải tấm vẫn in pdfLabel đầy đủ!
    expect(DEFAULT_NESTING_CONFIG.laserMarkEnabled).toBe(false);
    const vWithMarkPrepared = computeBichV(createDefaultBichVParams(), {
      itemNo: '1',
      markTagOverride: '016-1',
      forceMark: true,
    });
    const nestOff = computeNestingLayout(
      [
        {
          id: 'a',
          lsx: '10016',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          computed: vWithMarkPrepared,
        },
      ],
      DEFAULT_NESTING_CONFIG, // laserMarkEnabled = false
    );
    const dxfOff = exportNestingSheetToDxf(nestOff.sheets[0], false).dxfText;
    expect(parseDxfEntities(dxfOff).filter((e) => e.layer === 'MARK')).toHaveLength(0);
    expect(nestOff.sheets[0].placements.every((p) => p.pdfLabel === '016-1')).toBe(true);
    const nestPdfBuf = exportNestingPdfArrayBuffer('10016', nestOff);
    expect(new TextDecoder('latin1').decode(new Uint8Array(nestPdfBuf).slice(0, 8))).toContain(
      '%PDF-',
    );

    // d) File Excel mẫu (.xlsx) đọc lại hợp lệ bằng SheetJS và có đủ 2 sheet + 15 cột tiêu đề (v2.0)
    const xlsxBuf = buildExcelTemplateArrayBuffer();
    const wb = XLSX.read(xlsxBuf, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Danh sach LSX', 'Huong dan']);
    const rows = XLSX.utils.sheet_to_json<Array<string | number>>(wb.Sheets['Danh sach LSX'], {
      header: 1,
    });
    expect(rows[0]).toEqual([...EXCEL_TEMPLATE_HEADERS]);
    expect(rows.length).toBeGreaterThanOrEqual(8);
  });
});
