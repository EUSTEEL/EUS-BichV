import { describe, expect, it } from 'vitest';
import {
  buildItemFromWizardState,
  createBlankWizardState,
  createParamsFromProductPreset,
  formatStepSummaryValue,
  isStepCompleted,
  isWizardReady,
} from '../src/core/drawingWizard';
import { exportSingleItemToDxf } from '../src/core/dxfExporter';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { computeEdgeHoleDistribution } from '../src/core/holeDistribution';
import { exportPdfToBlob } from '../src/core/pdfExporter';
import { computeRectangularFlange } from '../src/core/rectFlangeBase';
import type { BichUParams, BichVParams, RectPunchDrawing } from '../src/core/types';

describe('Chế độ "Chỉ có lỗ góc" (cornerHolesOnly)', () => {
  const settings = createDefaultGlobalSettings();

  it('1. Giữ đúng 4 lỗ góc (2 lỗ/thanh Cạnh phủ, 0 lỗ Cạnh lọt lòng), giữ tim lỗ Thường/EI-120/tùy chọn và chiều xoay Oval theo Cạnh phủ', () => {
    // 1a. Bích V4 Quay Ngoài Thường (L=1000 phủ bì)
    const v4 = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4.holes.cornerHolesOnly = true;
    const resV4 = computeRectangularFlange('bich-v-vuong', v4, { lsx: '10100', itemNo: '1', settings });
    const pdV4 = resV4.punchDrawing as RectPunchDrawing;

    expect(resV4.summary.totalBoltHoles).toBe(4);
    expect(pdV4.cornerHolesOnly).toBe(true);
    expect(pdV4.holes).toHaveLength(4);
    expect(pdV4.holes.every((h) => h.role === 'corner')).toBe(true);
    expect(pdV4.holes.every((h) => Math.abs(h.rotationRad) < 1e-6)).toBe(true); // L phủ bì -> 0 rad
    expect(pdV4.topSteps).toEqual([]);
    expect(pdV4.leftSteps).toEqual([]);

    const outerBars = resV4.cncParts.filter((p) => p.id.startsWith('outer-'));
    const innerBars = resV4.cncParts.filter((p) => p.id.startsWith('inner-'));
    expect(outerBars).toHaveLength(2);
    expect(innerBars).toHaveLength(2);
    for (const ob of outerBars) {
      expect(ob.holes.filter((h) => h.kind === 'hole-corner')).toHaveLength(2);
      expect(ob.holes.filter((h) => h.kind === 'hole-body')).toHaveLength(0);
    }
    for (const ib of innerBars) {
      expect(ib.holes.filter((h) => h.kind === 'hole-corner' || h.kind === 'hole-body')).toHaveLength(0);
    }

    // 1b. Đảo Cạnh ngắn phủ (W phủ bì) -> Oval góc xoay Math.PI / 2
    const v4ShortOuter: BichVParams = {
      ...v4,
      outerBarMode: 'short',
      swapOuterBars: true,
    };
    const resShort = computeRectangularFlange('bich-v-vuong', v4ShortOuter, { settings });
    const pdShort = resShort.punchDrawing as RectPunchDrawing;
    expect(resShort.summary.totalBoltHoles).toBe(4);
    expect(pdShort.outerBarAxis).toBe('W');
    expect(pdShort.holes.every((h) => Math.abs(h.rotationRad - Math.PI / 2) < 1e-6)).toBe(true);

    // 1c. EI-120 giữ tim lỗ mặc định 8mm + Lỗ cách mép tùy chọn (15mm) + Bích U
    const v4Ei120: BichVParams = { ...v4, ductType: 'EI-120' };
    const resEi120 = computeRectangularFlange('bich-v-vuong', v4Ei120, { settings });
    expect(resEi120.summary.totalBoltHoles).toBe(4);
    expect((resEi120.punchDrawing as RectPunchDrawing).holeEdgeOffset).toBe(8);

    const v4CustomEdge: BichVParams = { ...v4, holeEdgeOffset: 15 };
    const resCustomEdge = computeRectangularFlange('bich-v-vuong', v4CustomEdge, { settings });
    expect(resCustomEdge.summary.totalBoltHoles).toBe(4);
    expect((resCustomEdge.punchDrawing as RectPunchDrawing).holeEdgeOffset).toBe(15);

    const bichU = createParamsFromProductPreset('bich-u-vuong', settings).params as BichUParams;
    bichU.holes.cornerHolesOnly = true;
    const resU = computeRectangularFlange('bich-u-vuong', bichU, { settings });
    expect(resU.summary.totalBoltHoles).toBe(4);
  });

  it('2. Khi Chia module: chỉ 2 đoạn ngoài cùng của Cạnh phủ giữ lỗ góc, và vẫn bỏ lỗ nếu đường cắt cách mép lỗ < 5 mm', () => {
    const v4Split = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4Split.L = 2400;
    v4Split.W = 800;
    v4Split.outerBarMode = 'long';
    v4Split.moduleSplit = { count: 3, customLengths: [] };
    v4Split.holes.cornerHolesOnly = true;

    const resSplit = computeRectangularFlange('bich-v-vuong', v4Split, { settings });
    expect(resSplit.summary.totalBoltHoles).toBe(4);

    // 2 thanh Cạnh phủ × 3 đoạn = 6 mảnh; chỉ đoạn 1 và đoạn 3 có 1 lỗ góc, đoạn 2 (giữa) = 0 lỗ
    const seg1 = resSplit.cncParts.filter((p) => p.id.startsWith('outer-') && p.id.endsWith('-seg-1'));
    const seg2 = resSplit.cncParts.filter((p) => p.id.startsWith('outer-') && p.id.endsWith('-seg-2'));
    const seg3 = resSplit.cncParts.filter((p) => p.id.startsWith('outer-') && p.id.endsWith('-seg-3'));
    expect(seg1).toHaveLength(2);
    expect(seg2).toHaveLength(2);
    expect(seg3).toHaveLength(2);
    for (const s of seg1) expect(s.holes.filter((h) => h.kind === 'hole-corner')).toHaveLength(1);
    for (const s of seg2) expect(s.holes.filter((h) => h.kind === 'hole-corner')).toHaveLength(0);
    for (const s of seg3) expect(s.holes.filter((h) => h.kind === 'hole-corner')).toHaveLength(1);

    // Kiểm tra bỏ lỗ góc khi vết cắt rơi sát mép lỗ (< 5 mm)
    // inward: wingB=40, customLengths=[40] -> innerLengths[0]=20 -> cutX = 40 + 20 = 60 mm.
    // Đặt holeEdgeOffset=36, lỗ Oval dài 40mm (halfX=20) -> |36 - 60| - 20 = 4 mm < 5 mm -> bỏ 2 lỗ góc trái!
    const v4NearCut = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4NearCut.L = 1000;
    v4NearCut.W = 500;
    v4NearCut.orientation = 'inward';
    v4NearCut.outerBarMode = 'long';
    v4NearCut.holeEdgeOffset = 36;
    v4NearCut.moduleSplit = { count: 2, customLengths: [40] };
    v4NearCut.holes.cornerHolesOnly = true;
    v4NearCut.holes.bodyHole = {
      shape: 'oval',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 40,
      ovalOrientation: 'along',
    };
    v4NearCut.holes.cornerHole = { ...v4NearCut.holes.bodyHole };

    const resNear = computeRectangularFlange('bich-v-vuong', v4NearCut, { settings });
    expect(resNear.summary.totalBoltHoles).toBe(2); // 2 lỗ góc trái bị bỏ, giữ 2 lỗ góc phải
    expect(resNear.messages.some((m) => m.code === 'MODULE_HOLES_DROPPED')).toBe(true);
  });

  it('3. Giữ nguyên toàn bộ lỗ đinh tán Ø4 khi chọn Gia Công -> Tán đinh (Ø4)', () => {
    const base = createParamsFromProductPreset('v4', settings).params as BichVParams;
    base.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };

    const resNormal = computeRectangularFlange('bich-v-vuong', base, { settings });
    const cornerOnlyParams: BichVParams = {
      ...base,
      holes: { ...base.holes, cornerHolesOnly: true },
    };
    const resCornerOnly = computeRectangularFlange('bich-v-vuong', cornerOnlyParams, { settings });

    expect(resNormal.summary.totalRivetHoles).toBeGreaterThan(0);
    expect(resCornerOnly.summary.totalRivetHoles).toBe(resNormal.summary.totalRivetHoles);
    expect(resCornerOnly.summary.totalBoltHoles).toBe(4);

    // Đảm bảo cả thanh Cạnh lọt lòng vẫn có đầy đủ lỗ đinh tán Ø4 dù 0 lỗ bulong
    const innerRivets = resCornerOnly.cncParts
      .filter((p) => p.id.startsWith('inner-'))
      .reduce((acc, p) => acc + p.holes.filter((h) => h.kind === 'hole-rivet').length, 0);
    expect(innerRivets).toBeGreaterThan(0);
  });

  it('4. PDF Đột (infoLines & export) và DXF AC1021 đồng bộ đúng 4 lỗ góc, không in bước chia lỗ thân', () => {
    const v4 = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4.holes.cornerHolesOnly = true;
    const res = computeRectangularFlange('bich-v-vuong', v4, { lsx: '10101', itemNo: '7', settings });

    const lines = res.infoLines('10101', { lsx: '10101', itemNo: '7', quantity: 2 });
    const outerLine = lines.find((l) => l.label === 'Cạnh phủ:');
    const innerLine = lines.find((l) => l.label === 'Cạnh lọt lòng:');
    const noteLine = lines.find((l) => l.label === 'Ghi chú lỗ:');

    expect(outerLine?.value).toContain('2 lỗ');
    expect(outerLine?.value).toContain('/thanh');
    expect(innerLine?.value).toBe('0 lỗ');
    expect(noteLine?.value).toBe('(Chỉ có lỗ góc)');
    expect(lines.some((l) => l.label === 'Chia lỗ:')).toBe(false);

    const pdfBlob = exportPdfToBlob(
      '10101',
      [{ lsx: '10101', meta: { lsx: '10101', itemNo: '7', quantity: 2 }, result: res }],
      { itemsPerPage: 1, roundSymmetricInteger: true },
    );
    expect(pdfBlob.size).toBeGreaterThan(1000);

    const dxf = exportSingleItemToDxf(res, {
      includeDim: true,
      includeMark: false,
      colors: settings.output.dxfColors,
    });
    expect(dxf).toContain('AC1021');
    expect(dxf.includes('NaN')).toBe(false);
  });

  it('5. Wizard không kẹt bước chia lỗ khi bật Chỉ có lỗ góc, hiện dòng thu gọn kèm "· Chỉ có lỗ góc" và loại trừ 3 chế độ còn lại', () => {
    const st = createBlankWizardState(settings, '10200');
    st.productChoice = 'v4';
    st.wingA = 40;
    st.wingB = 40;
    st.thickness = 2;
    st.vMaterial = 'default';
    st.orientation = 'outward';
    st.ductType = 'normal';
    st.L = 1000;
    st.W = 500;
    st.holesChoice = 'punch';
    st.holeTypeChoice = 'eus';
    st.holeShapeChoice = 'oval';
    st.holeSpecChosen = true;
    // Cố tình để holeDistChoice = null (chưa chọn Tiêu chuẩn / Theo yêu cầu)
    st.holeDistChoice = null;
    expect(isStepCompleted(st, 'holeType')).toBe(false);

    // Bật Chỉ có lỗ góc -> bước Loại lỗ đột hoàn tất ngay lập tức
    st.holes.cornerHolesOnly = true;
    // Giả lập trạng thái từng bật 3 chế độ kia để kiểm tra buildItemFromWizardState loại trừ triệt để
    st.holes.skipCornerHoles = true;
    st.holes.independentCornerHoles = true;
    st.holes.mode = 'center-one';

    expect(isStepCompleted(st, 'holeType')).toBe(true);
    expect(formatStepSummaryValue(st, 'holeType')).toContain('· Chỉ có lỗ góc');

    st.fabricationChoice = 'weld';
    expect(isWizardReady(st)).toBe(true);

    const built = buildItemFromWizardState(st, settings);
    expect(built).not.toBeNull();
    const bp = built!.params as BichVParams;
    expect(bp.holes.cornerHolesOnly).toBe(true);
    expect(bp.holes.skipCornerHoles).toBe(false);
    expect(bp.holes.independentCornerHoles).toBe(false);
    expect(bp.holes.mode).toBe('standard');
  });

  it('6. Tương thích ngược tuyệt đối: dữ liệu cũ không khai báo cornerHolesOnly cho kết quả y hệt bản v2.2', () => {
    const legacy = createParamsFromProductPreset('v4', settings).params as BichVParams;
    delete legacy.holes.cornerHolesOnly;

    const explicitFalse: BichVParams = {
      ...legacy,
      holes: { ...legacy.holes, cornerHolesOnly: false },
    };

    const distLegacy = computeEdgeHoleDistribution({
      K_CAD: 1085,
      wingB: 40,
      holeEdgeOffset: 20,
      config: legacy.holes,
      axisLabel: 'L',
    });
    const distFalse = computeEdgeHoleDistribution({
      K_CAD: 1085,
      wingB: 40,
      holeEdgeOffset: 20,
      config: explicitFalse.holes,
      axisLabel: 'L',
    });

    expect(distLegacy).toEqual(distFalse);
    expect(distLegacy.bodyPositions.length).toBeGreaterThan(0);
  });
});
