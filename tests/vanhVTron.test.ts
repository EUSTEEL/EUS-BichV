import { describe, expect, it } from 'vitest';
import {
  computeDovetailDimensions,
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

describe('Vành V tròn đột lỗ — Mộng Lego hình thang loe (dovetail), ĐK vòng lỗ & công tắc tắt lỗ', () => {
  it('Mộng Lego hình thang loe (dovetail): cổ hẹp hơn đầu mộng (0.80w → 1.20w) & ngàm âm khóa chặt với khe 0.2 mm', () => {
    const dt = computeDovetailDimensions(15, 15, 0.2);
    // Cổ dương = 0.80 * 15 = 12 mm; Đầu dương = 1.20 * 15 = 18 mm
    expect(dt.maleHalfNeck * 2).toBeCloseTo(12, 4);
    expect(dt.maleHalfTip * 2).toBeCloseTo(18, 4);
    expect(dt.maleHalfTip).toBeGreaterThan(dt.maleHalfNeck);
    // Cổ ngàm âm rộng hơn cổ dương nhưng VẪN HẸP HƠN đầu mộng dương -> khóa cơ khí chống bung!
    expect(dt.femaleHalfNeck).toBeGreaterThan(dt.maleHalfNeck);
    expect(dt.femaleHalfNeck).toBeLessThan(dt.maleHalfTip);
    expect(dt.femaleDepth).toBeCloseTo(15.2, 4);
  });

  it('Chia 2, 3, 4 mảnh khớp Lego hình thang loe (W_rim/3, khe 0.2 mm) luôn né lỗ an toàn & nhân bản ×N', () => {
    for (const segs of [2, 3, 4] as const) {
      const params = createDefaultVanhVTronParams();
      params.dIn = 600;
      params.rimWidth = 45;
      params.thickness = 3;
      params.segments = segs;
      params.holeCount = 12;
      params.legoTabWidth = null;
      params.legoTabDepth = null;
      params.legoClearance = 0.2;

      const res = computeVanhVTron(params);
      const m = res.summary.metrics;

      expect(res.cncParts).toHaveLength(segs);
      expect(m.tabWidth).toBeCloseTo(15, 3);
      expect(m.tabDepth).toBeCloseTo(15, 3);
      expect(m.maleNeckWidth).toBeCloseTo(12, 3);
      expect(m.maleTipWidth).toBeCloseTo(18, 3);
      expect(m.clearance).toBe(0.2);
      expect(m.allSegmentsIdentical).toBe(true);
      expect(Number(m.minHoleClearanceMm)).toBeGreaterThan(10);

      for (const part of res.cncParts) {
        expect(part.holes).toHaveLength(12 / segs);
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

  it('Nhãn tiếng Việt gọn gàng: dùng ĐK vòng lỗ (không BCD), bỏ dòng Mộng Lego trên PDF & hỗ trợ tắt lỗ đột', () => {
    const params = createDefaultVanhVTronParams();
    params.dIn = 500;
    params.rimWidth = 40;
    params.segments = 3;
    params.holeCount = 12;

    const res = computeVanhVTron(params);
    const lines = res.infoLines('10016', { itemNo: '35', quantity: 2 });
    const allText = lines.map((l) => `${l.label} ${l.value}`).join(' | ');

    expect(allText).toContain('ĐK vòng lỗ: Ø540');
    expect(allText).toContain('Chia 3 mảnh giống nhau');
    expect(allText).not.toContain('BCD');
    expect(allText).not.toContain('Mộng Lego');

    // Tắt lỗ đột -> 0 lỗ trên mọi mảnh & PDF báo "Không đột lỗ"
    const noHoleRes = computeVanhVTron({ ...params, holesEnabled: false });
    expect(noHoleRes.summary.totalBoltHoles).toBe(0);
    expect(noHoleRes.cncParts.every((p) => p.holes.length === 0)).toBe(true);
    const noHoleLines = noHoleRes.infoLines('10016', { itemNo: '35', quantity: 2 });
    expect(noHoleLines.some((l) => l.label === 'Lỗ:' && l.value === 'Không đột lỗ')).toBe(true);
  });

  it('Số lỗ không chia hết cho số mảnh: vẫn né lỗ và gợi ý số lỗ chia hết gần nhất', () => {
    const params = createDefaultVanhVTronParams();
    params.dIn = 500;
    params.rimWidth = 40;
    params.segments = 3;
    params.holeCount = 10;

    const res = computeVanhVTron(params);
    expect(res.summary.metrics.allSegmentsIdentical).toBe(false);
    expect(Number(res.summary.metrics.minHoleClearanceMm)).toBeGreaterThan(5);
    const hint = res.messages.find((msg) => msg.code === 'HOLES_NOT_DIVISIBLE');
    expect(hint?.message).toContain('9 hoặc 12');
    expect(res.cncParts.reduce((s, p) => s + p.holes.length, 0)).toBe(10);
  });
});
