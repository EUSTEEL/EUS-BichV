import { describe, expect, it } from 'vitest';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

describe('Vành V tròn đột lỗ — Khớp nối Lego 1/2/3/4 mảnh & né lỗ bulong', () => {
  it('Nguyên vành 1 mảnh: đồng bộ D_in/W_rim/D_out/BCD và gợi ý bước cung < 150 mm', () => {
    const params = createDefaultVanhVTronParams();
    params.dIn = 500;
    params.rimWidth = 40;
    params.bcd = null;
    params.holeCount = null;
    params.segments = 1;

    const res = computeVanhVTron(params);
    const m = res.summary.metrics;

    expect(m.dOut).toBe(580);
    expect(m.bcd).toBe(540);
    expect(Number(m.arcPitchMm)).toBeLessThan(150);
    expect(res.cncParts).toHaveLength(1);
    expect(res.cncParts[0].contours).toHaveLength(2); // Vòng ngoài + vòng trong
    expect(res.cncParts[0].holes).toHaveLength(Number(m.holeCount));
  });

  it('Chia 2, 3, 4 mảnh khớp Lego (mộng W_rim/3, khe hở 0.2 mm) luôn né lỗ bulong an toàn', () => {
    for (const segs of [2, 3, 4] as const) {
      const params = createDefaultVanhVTronParams();
      params.dIn = 600;
      params.rimWidth = 45;
      params.thickness = 3;
      params.segments = segs;
      params.holeCount = 12; // Chia hết cho cả 2, 3, 4
      params.legoTabWidth = null;
      params.legoTabDepth = null;
      params.legoClearance = 0.2;

      const res = computeVanhVTron(params);
      const m = res.summary.metrics;

      expect(res.cncParts).toHaveLength(segs);
      expect(m.tabWidth).toBeCloseTo(15, 3); // 45 / 3 = 15
      expect(m.tabDepth).toBeCloseTo(15, 3);
      expect(m.clearance).toBe(0.2);
      expect(m.allSegmentsIdentical).toBe(true);
      // Đảm bảo khoảng hở thực từ mép lỗ gần nhất tới biên khớp Lego luôn dương lớn (> 10 mm)
      expect(Number(m.minHoleClearanceMm)).toBeGreaterThan(10);

      // Mỗi mảnh có đúng 12 / segs lỗ (nhân bản ×N giống hệt nhau)
      for (const part of res.cncParts) {
        expect(part.holes).toHaveLength(12 / segs);
        // Biên mảnh Lego 12 đỉnh khép kín chứa 2 cung tròn có bulge ngược dấu
        const contour = part.contours[0];
        expect(contour.closed).toBe(true);
        expect(contour.vertices).toHaveLength(12);
        const bulges = contour.vertices
          .map((v) => v.bulge ?? 0)
          .filter((b) => Math.abs(b) > 1e-6);
        expect(bulges).toHaveLength(2);
        expect(bulges[0]).toBeCloseTo(-bulges[1], 6);
      }
    }
  });

  it('Số lỗ không chia hết cho số mảnh: vẫn né lỗ bulong và hiển thị ghi chú gợi ý số lỗ chia hết', () => {
    const params = createDefaultVanhVTronParams();
    params.dIn = 500;
    params.rimWidth = 40;
    params.segments = 3;
    params.holeCount = 10; // Không chia hết cho 3

    const res = computeVanhVTron(params);
    expect(res.summary.metrics.allSegmentsIdentical).toBe(false);
    expect(Number(res.summary.metrics.minHoleClearanceMm)).toBeGreaterThan(5);
    const hint = res.messages.find((msg) => msg.code === 'HOLES_NOT_DIVISIBLE');
    expect(hint).toBeDefined();
    expect(hint?.message).toContain('9 hoặc 12');
    // Tổng số lỗ trên 3 mảnh vẫn đủ 10 lỗ
    const totalPlaced = res.cncParts.reduce((sum, p) => sum + p.holes.length, 0);
    expect(totalPlaced).toBe(10);
  });
});
