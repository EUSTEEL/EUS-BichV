import { describe, expect, it } from 'vitest';
import { formatPdfStepDim } from '../src/core/holeDistribution';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';

describe('Bích V vuông — Hình học, độ dày tôn t, chia lỗ & EI-120', () => {
  it('Case 1: 1000x500, V40x40x2mm, Ống thường, Quay trong (Tiêu chuẩn)', () => {
    const params = createDefaultBichVParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.thickness = 2;
    params.ductType = 'normal';
    params.orientation = 'inward';
    params.holes.mode = 'standard';

    const res = computeBichV(params);
    const m = res.summary.metrics;

    // Phủ bì giảm 3mm mỗi chiều -> 997 x 497
    expect(m.L_CAD).toBe(997);
    expect(m.W_CAD).toBe(497);
    expect(m.L_in).toBe(917);
    expect(m.W_in).toBe(417);

    // Không trừ chấn: phôi rộng đúng A + B = 80 mm
    expect(m.blankHeight).toBe(80);

    // Bù trừ độ dày tôn t = 2: cánh ôm thanh lọt lòng = W_CAD - 2*t = 493 mm, ngàm vuông = B - t = 38 mm
    expect(m.innerBarWingALength).toBe(493);
    expect(m.innerBarBoltLength).toBe(417);
    expect(m.inwardNotchWidth).toBe(38);

    // Kiểm tra phôi thanh phủ bì (997x80) và thanh lọt lòng (493x80)
    expect(res.cncParts).toHaveLength(4);
    expect(res.cncParts[0].width).toBe(997);
    expect(res.cncParts[0].height).toBe(80);
    expect(res.cncParts[2].width).toBe(493);
    expect(res.cncParts[2].height).toBe(80);

    // Bước lỗ chuẩn (< 150 mm):
    // Cạnh L: span = 997 - 40 = 957 -> N = 7 -> step = 957/7 ≈ 136.714 -> PDF làm tròn 137
    // Cạnh W: span = 497 - 40 = 457 -> N = 4 -> step = 457/4 = 114.25 -> PDF làm tròn 114
    expect(res.punchDrawing.kind).toBe('rect');
    if (res.punchDrawing.kind === 'rect') {
      expect(res.punchDrawing.topSteps).toHaveLength(7);
      expect(res.punchDrawing.topSteps[0]).toBeCloseTo(957 / 7, 5);
      expect(formatPdfStepDim(res.punchDrawing.topSteps[0], true)).toBe('137');

      expect(res.punchDrawing.leftSteps).toHaveLength(4);
      expect(res.punchDrawing.leftSteps[0]).toBeCloseTo(457 / 4, 5);
      expect(formatPdfStepDim(res.punchDrawing.leftSteps[0], true)).toBe('114');
    }

    // Mép miệng ống 3D Quay Trong phải để thẳng +0 mm
    expect(res.summary.ductLipMm).toBe(0);
    expect(res.messages.filter((msg) => msg.severity === 'error')).toHaveLength(0);
  });

  it('Case 2: 1000x500, V40x40x2mm, Ống thường, Quay ngoài (Custom bước 100, mép 50-120)', () => {
    const params = createDefaultBichVParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.thickness = 2;
    params.ductType = 'normal';
    params.orientation = 'outward';
    params.holes.mode = 'custom';
    params.holes.customStep = 100;
    params.holes.edgeMin = 50;
    params.holes.edgeMax = 120;

    const res = computeBichV(params);
    const m = res.summary.metrics;

    // Lòng trong tăng 5mm -> L_in = 1005, W_in = 505; Phủ bì = 1085 x 585
    expect(m.L_in).toBe(1005);
    expect(m.W_in).toBe(505);
    expect(m.L_CAD).toBe(1085);
    expect(m.W_CAD).toBe(585);

    // Thanh phủ bì dài 1085 với góc vát 45° ở 2 đầu cánh ôm (6 đỉnh)
    const outerBar = res.cncParts[0];
    expect(outerBar.width).toBe(1085);
    expect(outerBar.contours[0].vertices).toHaveLength(6);
    // Kiểm tra đỉnh vát 45° tại hai đầu: (1085, 40) -> (1045, 80) và (40, 80) -> (0, 40)
    const verts = outerBar.contours[0].vertices;
    expect(verts).toContainEqual({ x: 1085, y: 40 });
    expect(verts).toContainEqual({ x: 1045, y: 80 });
    expect(verts).toContainEqual({ x: 40, y: 80 });
    expect(verts).toContainEqual({ x: 0, y: 40 });

    // Thanh lọt lòng chữ nhật dài W_in = 505
    expect(res.cncParts[2].width).toBe(505);
    expect(res.cncParts[2].contours[0].vertices).toHaveLength(4);

    // PA 1: khoảng đầu đối xứng CNC = 72.5 mm ở cả 2 đầu; hiển thị PDF làm tròn = 72 mm
    expect(res.punchDrawing.kind).toBe('rect');
    if (res.punchDrawing.kind === 'rect') {
      const topSteps = res.punchDrawing.topSteps;
      expect(topSteps[0]).toBeCloseTo(72.5, 6);
      expect(topSteps[topSteps.length - 1]).toBeCloseTo(72.5, 6);
      expect(topSteps[1]).toBeCloseTo(100, 6);
      expect(formatPdfStepDim(topSteps[0], true)).toBe('72');
      expect(formatPdfStepDim(topSteps[0], false)).toBe('72.5');

      const leftSteps = res.punchDrawing.leftSteps;
      expect(leftSteps[0]).toBeCloseTo(72.5, 6);
      expect(leftSteps[leftSteps.length - 1]).toBeCloseTo(72.5, 6);
      expect(formatPdfStepDim(leftSteps[0], true)).toBe('72');
    }

    // Mép miệng ống 3D: Bích V ngoài + Ống thường V40x40 -> bẻ lật +8 mm
    expect(res.summary.ductLipMm).toBe(8);
  });

  it('Case 3: EI-120 Quay ngoài bắt buộc V40x40 và tim lỗ mặc định 8 mm', () => {
    // Chọn đúng V40x40
    const okParams = createDefaultBichVParams();
    okParams.ductType = 'EI-120';
    okParams.orientation = 'outward';
    okParams.wingA = 40;
    okParams.wingB = 40;

    const okRes = computeBichV(okParams);
    expect(okRes.summary.metrics.L_in).toBe(997); // giảm 3 mm
    expect(okRes.summary.metrics.L_CAD).toBe(1077); // 997 + 80
    expect(okRes.summary.metrics.holeEdgeOffset).toBe(8); // 8 mm từ mép ngoài (= 32 mm từ lòng trong)
    expect(okRes.summary.ductLipMm).toBe(0); // EI để thẳng +0 mm
    expect(okRes.messages.some((m) => m.code === 'EI120_REQUIRES_V40')).toBe(false);

    // Chọn sai quy cách V50x50 -> phải báo lỗi kỹ thuật nổi bật
    const badParams = { ...okParams, wingA: 50, wingB: 50 };
    const badRes = computeBichV(badParams);
    const eiError = badRes.messages.find((m) => m.code === 'EI120_REQUIRES_V40');
    expect(eiError).toBeDefined();
    expect(eiError?.severity).toBe('error');
  });

  it('V80x30 không trừ chấn (phôi 110mm), mép ống +0mm, tách riêng lỗ góc & lỗ thân, và liên kết tán đinh D6 <= 100mm', () => {
    const params = createDefaultBichVParams();
    params.wingA = 80;
    params.wingB = 30;
    params.orientation = 'outward';
    params.ductType = 'normal';
    params.holes.cornerHole = { ...params.holes.cornerHole, shape: 'round', diameter: 10 };
    params.holes.bodyHole = { ...params.holes.bodyHole, shape: 'round', diameter: 4 };
    params.rivet = { mode: 'rivet', diameter: 6, maxStep: 100 };

    const res = computeBichV(params);
    expect(res.summary.metrics.blankHeight).toBe(110); // 80 + 30
    expect(res.summary.ductLipMm).toBe(0); // V80x30 để thẳng +0 mm
    expect(res.summary.totalRivetHoles).toBeGreaterThan(0);

    // Kiểm tra lỗ tán đinh trên thanh phủ bì né hoàn toàn vùng vát [0..30] và [L_CAD-30..L_CAD]
    const outerBar = res.cncParts[0];
    const rivetHoles = outerBar.holes.filter((h) => h.kind === 'hole-rivet');
    expect(rivetHoles.length).toBeGreaterThanOrEqual(2);
    const rivetXs = rivetHoles.map((h) => (h.vertices[0].x + h.vertices[1].x) / 2);
    for (const rx of rivetXs) {
      expect(rx).toBeGreaterThan(30);
      expect(rx).toBeLessThan(outerBar.width - 30);
    }
    for (let i = 0; i < rivetXs.length - 1; i++) {
      expect(rivetXs[i + 1] - rivetXs[i]).toBeLessThanOrEqual(100 + 1e-6);
    }

    // Kiểm tra lỗ góc D10 (bán kính 5) và lỗ thân D4 (bán kính 2) tách biệt
    const cornerHoles = outerBar.holes.filter((h) => h.kind === 'hole-corner');
    const bodyHoles = outerBar.holes.filter((h) => h.kind === 'hole-body');
    expect(cornerHoles).toHaveLength(2);
    expect(Math.abs(cornerHoles[0].vertices[1].x - cornerHoles[0].vertices[0].x)).toBeCloseTo(10, 4);
    expect(Math.abs(bodyHoles[0].vertices[1].x - bodyHoles[0].vertices[0].x)).toBeCloseTo(4, 4);
  });
});
