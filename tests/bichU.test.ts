import { describe, expect, it } from 'vitest';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';

describe('Bích U vuông — Cánh ôm nhét trong ống, gờ G chạy suốt thanh phủ bì (Hở 4 góc chỉ hở 1 cạnh ngắn vs Kín 4 góc)', () => {
  it('Bích U mặc định Hở 4 góc: gờ G thanh phủ bì chạy suốt 100% L_CAD, cánh ôm A khấu vuông bỏ B, thanh lọt lòng gờ G = W_in & cánh ôm = W_in - 2t', () => {
    const params = createDefaultBichUParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 10;
    params.thickness = 2;
    params.orientation = 'outward';
    params.closedCorners = false;

    const res = computeBichU(params);
    const m = res.summary.metrics;

    expect(m.geometryMode).toBe('outward-insert');
    expect(m.blankHeight).toBe(90); // 40 + 40 + 10
    expect(m.L_in).toBe(997); // L - 3
    expect(m.W_in).toBe(497); // W - 3
    expect(m.L_CAD).toBe(1077); // 997 + 80
    expect(m.W_CAD).toBe(577); // 497 + 80
    expect(m.outerBarWingALength).toBe(997);
    expect(m.innerBarWingALength).toBe(493); // 497 - 4
    expect(res.summary.ductLipMm).toBe(0);

    // Thanh phủ bì (cạnh L):
    // - Gờ G tại y=0 chạy THẲNG SUỐT 0..1077 (KHÔNG khấu bỏ 2 đầu!)
    // - Cánh ôm A (y=50..90) khấu vuông bỏ mỗi đầu đúng B=40 -> x ∈ [40, 1037]
    const outerVerts = res.cncParts[0].contours[0].vertices;
    expect(outerVerts).toHaveLength(8);
    expect(outerVerts).toContainEqual({ x: 0, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 50 }); // G + B = 50
    expect(outerVerts).toContainEqual({ x: 1037, y: 50 }); // 1077 - 40
    expect(outerVerts).toContainEqual({ x: 1037, y: 90 });
    expect(outerVerts).toContainEqual({ x: 40, y: 90 });
    expect(outerVerts).toContainEqual({ x: 40, y: 50 });
    expect(outerVerts).toContainEqual({ x: 0, y: 50 });

    // Thanh lọt lòng (cạnh W):
    // - Gờ G & cánh lỗ B dài đúng W_in = 497 (chỉ hở 2 đầu cạnh ngắn mỗi đầu B=40)
    // - Cánh ôm A thụt vào t=2 mỗi đầu -> dài 493 (x ∈ [2, 495])
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(497);
    expect(innerBar.height).toBe(90);
    const innerVerts = innerBar.contours[0].vertices;
    expect(innerVerts).toHaveLength(8);
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 0 });
    expect(innerVerts).toContainEqual({ x: 495, y: 50 });
    expect(innerVerts).toContainEqual({ x: 495, y: 90 });
    expect(innerVerts).toContainEqual({ x: 2, y: 90 });
    expect(innerVerts).toContainEqual({ x: 2, y: 50 });

    // Kiểm tra khối thông tin PDF: bỏ dòng Góc U (mặc định hở 4 góc) và bỏ dòng Hệ ống thừa
    const lines = res.infoLines('10016', { itemNo: '34', quantity: 2 });
    expect(lines.some((l) => l.label === 'Góc U:')).toBe(false);
    expect(lines.some((l) => l.label === 'Hệ ống:')).toBe(false);
  });

  it('Bích U chế độ Kín 4 góc: thanh phủ bì giữ nguyên gờ G suốt L_CAD, thanh lọt lòng kéo dài gờ G thành W_CAD - 2*t và cánh ôm vẫn W_in - 2*t', () => {
    const params = createDefaultBichUParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 12;
    params.thickness = 2;
    params.orientation = 'outward';
    params.closedCorners = true;

    const res = computeBichU(params);
    expect(res.summary.metrics.blankHeight).toBe(92);

    // Thanh phủ bì vẫn chạy suốt gờ G 0..1077
    const outerVerts = res.cncParts[0].contours[0].vertices;
    expect(outerVerts).toContainEqual({ x: 0, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 0 });

    // Thanh lọt lòng: gờ G dài W_CAD - 2*t = 577 - 4 = 573; tai mỗi đầu B - t = 38;
    // cánh lỗ B dài 497 (x ∈ [38, 535]); cánh ôm A thụt thêm t=2 mỗi đầu (x ∈ [40, 533], dài 493)
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(573);
    expect(innerBar.height).toBe(92);
    const innerVerts = innerBar.contours[0].vertices;
    expect(innerVerts).toHaveLength(12);
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 573, y: 0 });
    expect(innerVerts).toContainEqual({ x: 573, y: 10 }); // G - t = 10
    expect(innerVerts).toContainEqual({ x: 535, y: 52 }); // ear + W_in = 38 + 497 = 535
    expect(innerVerts).toContainEqual({ x: 533, y: 92 }); // thụt t=2 -> 533
    expect(innerVerts).toContainEqual({ x: 40, y: 92 }); // 38 + 2 = 40

    // PDF hiện gọn "Góc U: Kín 4 góc"
    const lines = res.infoLines('10016', { itemNo: '34', quantity: 2 });
    expect(lines.some((l) => l.label === 'Góc U:' && l.value === 'Kín 4 góc')).toBe(true);
  });
});
