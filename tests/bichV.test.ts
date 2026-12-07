import { describe, expect, it } from 'vitest';
import { formatPdfStepDim } from '../src/core/holeDistribution';
import { WING_PRESETS } from '../src/core/thicknessGeometry';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';

describe('Bích V vuông — Mặc định, 3 nhóm hình học, vát A/2, V80×30, EI & công tắc tắt lỗ', () => {
  it('Mặc định khởi động: Bích V vuông, Ống thường, V40×40 dày 2mm, Quay Ngoài, lỗ Oval 10×14', () => {
    const def = createDefaultBichVParams();
    expect(def.ductType).toBe('normal');
    expect(def.orientation).toBe('outward');
    expect(def.wingA).toBe(40);
    expect(def.wingB).toBe(40);
    expect(def.thickness).toBe(2);
    expect(def.holes.enabled).toBe(true);
    expect(def.holes.independentCornerHoles).toBe(false);
    expect(def.holes.bodyHole.shape).toBe('oval');
    expect(def.holes.bodyHole.ovalWidth).toBe(10);
    expect(def.holes.bodyHole.ovalLength).toBe(14);
  });

  it('Case 1: 1000×500, V40×40×2mm, Ống thường, Quay Trong (Tiêu chuẩn)', () => {
    const params = createDefaultBichVParams();
    params.L = 1000;
    params.W = 500;
    params.orientation = 'inward';
    params.holes.mode = 'standard';

    const res = computeBichV(params);
    const m = res.summary.metrics;

    expect(m.geometryMode).toBe('inward');
    expect(m.L_CAD).toBe(997);
    expect(m.W_CAD).toBe(497);
    expect(m.L_in).toBe(917);
    expect(m.W_in).toBe(417);
    expect(m.blankHeight).toBe(80);
    expect(m.innerBarWingALength).toBe(493); // 497 - 2*2
    expect(m.innerBarBoltLength).toBe(417);
    expect(m.inwardNotchWidth).toBe(38); // 40 - 2
    expect(res.summary.ductLipMm).toBe(0);

    if (res.punchDrawing.kind === 'rect') {
      expect(res.punchDrawing.topSteps).toHaveLength(7);
      expect(formatPdfStepDim(res.punchDrawing.topSteps[0], true)).toBe('137');
      expect(res.punchDrawing.leftSteps).toHaveLength(4);
      expect(formatPdfStepDim(res.punchDrawing.leftSteps[0], true)).toBe('114');
    }
  });

  it('Case 2: Bích V Ống thường Quay Ngoài — vát đúng nửa cánh ôm (A/2 × A/2) & PA1 72.5 / 72', () => {
    for (const [A, B, expectedChamfer] of [
      [30, 30, 15],
      [40, 40, 20],
      [50, 50, 25],
    ] as const) {
      const p = createDefaultBichVParams();
      p.L = 1000;
      p.W = 500;
      p.wingA = A;
      p.wingB = B;
      p.ductType = 'normal';
      p.orientation = 'outward';

      const r = computeBichV(p);
      expect(r.summary.metrics.geometryMode).toBe('outward-wrap');
      expect(r.summary.metrics.outwardWrapChamfer).toBe(expectedChamfer);
      expect(r.summary.ductLipMm).toBe(8);

      const outerVerts = r.cncParts[0].contours[0].vertices;
      const P = r.summary.metrics.L_CAD as number;
      const H = A + B;
      // Chỉ vát nửa cánh ôm A/2 tại 2 góc ngoài cánh ôm (0, H) và (P, H)
      expect(outerVerts).toContainEqual({ x: P, y: H - expectedChamfer });
      expect(outerVerts).toContainEqual({ x: P - expectedChamfer, y: H });
      expect(outerVerts).toContainEqual({ x: expectedChamfer, y: H });
      expect(outerVerts).toContainEqual({ x: 0, y: H - expectedChamfer });
    }

    // Kiểm tra Custom bước 100, mép 50-120 trên V40×40 Quay Ngoài thường
    const customParams = createDefaultBichVParams();
    customParams.L = 1000;
    customParams.W = 500;
    customParams.holes.mode = 'custom';
    customParams.holes.customStep = 100;
    customParams.holes.edgeMin = 50;
    customParams.holes.edgeMax = 120;

    const res = computeBichV(customParams);
    expect(res.summary.metrics.L_CAD).toBe(1085);
    expect(res.summary.metrics.W_CAD).toBe(585);
    expect(res.cncParts[2].width).toBe(505);
    // Thanh lọt lòng vuông trơn 505×80 + 2 dấu chấn V mặc định (mỗi bên 3 đỉnh) = 10 đỉnh
    expect(res.cncParts[2].contours[0].vertices).toHaveLength(10);
    // Khi tắt dấu chấn V -> đúng 4 đỉnh chữ nhật trơn
    const resNoNotch = computeBichV({
      ...customParams,
      bendNotch: { enabled: false, width: 1, depth: 2 },
    });
    expect(resNoNotch.cncParts[2].contours[0].vertices).toHaveLength(4);

    if (res.punchDrawing.kind === 'rect') {
      expect(res.punchDrawing.topSteps[0]).toBeCloseTo(72.5, 6);
      expect(res.punchDrawing.topSteps[res.punchDrawing.topSteps.length - 1]).toBeCloseTo(72.5, 6);
      expect(formatPdfStepDim(res.punchDrawing.topSteps[0], true)).toBe('72');
      expect(formatPdfStepDim(res.punchDrawing.topSteps[0], false)).toBe('72.5');
    }
  });

  it('Case 3: V80×30 (A=30, B=80) — dồn trừ 2*t sang thanh phủ bì (khấu B+t), giữ nguyên thanh lọt lòng vuông trơn W_in', () => {
    const preset8030 = WING_PRESETS.find((w) => w.id === 'V80x30');
    expect(preset8030?.wingA).toBe(30);
    expect(preset8030?.wingB).toBe(80);

    const params = createDefaultBichVParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 30;
    params.wingB = 80;
    params.thickness = 5;
    params.orientation = 'outward';

    const res = computeBichV(params);
    const m = res.summary.metrics;

    expect(m.geometryMode).toBe('outward-insert');
    expect(m.outwardWrapChamfer).toBe(0);
    expect(m.blankHeight).toBe(110); // 30 + 80
    expect(m.L_in).toBe(997); // L - 3
    expect(m.W_in).toBe(497); // W - 3
    expect(m.L_CAD).toBe(1157); // 997 + 2*80
    expect(m.W_CAD).toBe(657); // 497 + 2*80
    // Dồn toàn bộ 2*t sang thanh phủ bì: khấu mỗi đầu B + t = 85 -> cánh ôm còn 997 - 10 = 987
    expect(m.outerInsertNotchLength).toBe(85);
    expect(m.outerBarWingALength).toBe(987);
    // Thanh lọt lòng là tấm vuông trơn W_in = 497 (không cắt bậc nhỏ t!)
    expect(m.innerBarWingALength).toBe(497);
    expect(res.summary.ductLipMm).toBe(0);

    // Thanh phủ bì khấu vuông mỗi đầu 85 × 30 (góc bậc khấu đã tự định vị đường chấn nên KHÔNG khoét thêm dấu V ở y=80 -> đúng 8 đỉnh)
    const outerVerts = res.cncParts[0].contours[0].vertices;
    expect(outerVerts).toHaveLength(8);
    expect(outerVerts).toContainEqual({ x: 1157, y: 80 });
    expect(outerVerts).toContainEqual({ x: 1072, y: 80 }); // 1157 - 85
    expect(outerVerts).toContainEqual({ x: 1072, y: 110 });
    expect(outerVerts).toContainEqual({ x: 85, y: 110 });
    expect(outerVerts).toContainEqual({ x: 85, y: 80 });

    // Thanh lọt lòng vuông trơn 497 × 110 có 2 dấu chấn V 1×2mm tại y=80 ở 2 mép đứng (4 + 6 = 10 đỉnh)
    const innerVerts = res.cncParts[2].contours[0].vertices;
    expect(innerVerts).toHaveLength(10);
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 110 });
    expect(innerVerts).toContainEqual({ x: 0, y: 110 });
    // Mũi V nhọn hướng vào trong phôi tại y = 80 (rộng 1 mm, sâu 2 mm)
    expect(innerVerts).toContainEqual({ x: 495, y: 80 });
    expect(innerVerts).toContainEqual({ x: 2, y: 80 });
  });

  it('Case 4: Bích V EI Quay Ngoài (EI-60 & EI-120) — mở rộng EI-120 cho cả V4 (8mm) và V5 (10mm), khóa/cảnh báo ở V3', () => {
    const ei120 = createDefaultBichVParams();
    ei120.ductType = 'EI-120';
    ei120.orientation = 'outward';
    ei120.wingA = 40;
    ei120.wingB = 40;
    ei120.thickness = 2;

    const okV4 = computeBichV(ei120);
    expect(okV4.summary.metrics.geometryMode).toBe('outward-insert');
    expect(okV4.summary.metrics.L_in).toBe(997);
    expect(okV4.summary.metrics.L_CAD).toBe(1077);
    expect(okV4.summary.metrics.outerInsertNotchLength).toBe(42); // 40 + 2
    expect(okV4.summary.metrics.outerBarWingALength).toBe(993); // 997 - 2*2
    expect(okV4.summary.metrics.innerBarWingALength).toBe(497); // tấm vuông trơn W_in
    expect(okV4.summary.metrics.holeEdgeOffset).toBe(8); // 32 mm từ lòng trong
    expect(okV4.summary.ductLipMm).toBe(0);
    expect(okV4.messages.some((m) => m.code === 'EI120_REQUIRES_V4_OR_V5')).toBe(false);

    // v1.3: V5 (50×50) hợp lệ cho EI-120 Quay Ngoài với tim lỗ mặc định 10 mm từ mép ngoài (40 mm từ lòng trong)
    const okV5 = computeBichV({ ...ei120, wingA: 50, wingB: 50 });
    expect(okV5.summary.metrics.holeEdgeOffset).toBe(10);
    expect(okV5.messages.some((m) => m.code === 'EI120_REQUIRES_V4_OR_V5')).toBe(false);

    // V3 (30×30) cho EI-120 -> báo lỗi đỏ
    const badV3 = computeBichV({ ...ei120, wingA: 30, wingB: 30 });
    const err = badV3.messages.find((m) => m.code === 'EI120_REQUIRES_V4_OR_V5');
    expect(err?.severity).toBe('error');
  });

  it('Case 5: Công tắc tắt lỗ đột loại bỏ hoàn toàn lỗ trên 3D/CNC/DXF/PDF và ẩn LSX/Mục khi để trống', () => {
    const params = createDefaultBichVParams();
    params.holes.enabled = false;

    const res = computeBichV(params);
    expect(res.summary.totalBoltHoles).toBe(0);
    expect(res.cncParts.every((p) => p.holes.length === 0)).toBe(true);
    if (res.punchDrawing.kind === 'rect') {
      expect(res.punchDrawing.holesEnabled).toBe(false);
      expect(res.punchDrawing.holes).toHaveLength(0);
    }

    // Kiểm tra infoLines khi để trống LSX & Mục số
    const lines = res.infoLines('', { itemNo: '', quantity: 3 });
    expect(lines.some((l) => l.label === 'LSX:')).toBe(false);
    expect(lines.some((l) => l.label === 'Mục Số:')).toBe(false);
    expect(lines.some((l) => l.label === 'Lỗ:' && l.value === 'Không đột lỗ')).toBe(true);
    expect(lines.some((l) => l.label === 'Chia lỗ:')).toBe(false);
    expect(lines.some((l) => l.label === 'Gia công:' && l.value === 'Hàn')).toBe(true);
  });

  it('Case 6: Tách riêng lỗ góc & lỗ thân khi bật independentCornerHoles và liên kết tán đinh D6 <= 100mm', () => {
    const params = createDefaultBichVParams();
    params.holes.independentCornerHoles = true;
    params.holes.cornerHole = { ...params.holes.cornerHole, shape: 'round', diameter: 10 };
    params.holes.bodyHole = { ...params.holes.bodyHole, shape: 'round', diameter: 4 };
    params.rivet = { mode: 'rivet', diameter: 6, maxStep: 100 };

    const res = computeBichV(params);
    const outerBar = res.cncParts[0];
    const cornerHoles = outerBar.holes.filter((h) => h.kind === 'hole-corner');
    const bodyHoles = outerBar.holes.filter((h) => h.kind === 'hole-body');
    const rivetHoles = outerBar.holes.filter((h) => h.kind === 'hole-rivet');

    expect(cornerHoles).toHaveLength(2);
    expect(Math.abs(cornerHoles[0].vertices[1].x - cornerHoles[0].vertices[0].x)).toBeCloseTo(10, 4);
    expect(Math.abs(bodyHoles[0].vertices[1].x - bodyHoles[0].vertices[0].x)).toBeCloseTo(4, 4);
    expect(rivetHoles.length).toBeGreaterThanOrEqual(2);
    const rXs = rivetHoles.map((h) => (h.vertices[0].x + h.vertices[1].x) / 2);
    for (let i = 0; i < rXs.length - 1; i++) {
      expect(rXs[i + 1] - rXs[i]).toBeLessThanOrEqual(100 + 1e-6);
    }
  });
});
