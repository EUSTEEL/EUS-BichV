import { describe, expect, it } from 'vitest';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';

describe('Bích U vuông — Dồn trừ 2*t sang thanh phủ bì (khấu B+t), giữ thanh lọt lòng vuông trơn & dấu chấn V', () => {
  it('Bích U mặc định Hở 4 góc: thanh phủ bì gờ G suốt L_CAD & khấu cánh ôm B+t; thanh lọt lòng vuông trơn W_in × (A+B+G) có dấu chấn V', () => {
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
    // Dồn 2*t sang thanh phủ bì: khấu mỗi đầu B + t = 42 -> cánh ôm còn 997 - 4 = 993
    expect(m.outerInsertNotchLength).toBe(42);
    expect(m.outerBarWingALength).toBe(993);
    // Thanh lọt lòng giữ nguyên tấm vuông trơn W_in = 497 (không cắt bậc nhỏ t!)
    expect(m.innerBarWingALength).toBe(497);
    expect(res.summary.ductLipMm).toBe(0);

    // Thanh phủ bì (cạnh L):
    // - Gờ G tại y=0 chạy THẲNG SUỐT 0..1077, có dấu chấn V tại y=10 (2 bên = +6 đỉnh -> 8+6=14 đỉnh)
    // - Cánh ôm A (y=50..90) khấu vuông bỏ mỗi đầu đúng B+t=42 -> x ∈ [42, 1035]
    const outerVerts = res.cncParts[0].contours[0].vertices;
    expect(outerVerts).toHaveLength(14);
    expect(outerVerts).toContainEqual({ x: 0, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1075, y: 10 }); // mũi V sâu 2 mm tại đường chấn gờ G
    expect(outerVerts).toContainEqual({ x: 2, y: 10 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 50 }); // G + B = 50
    expect(outerVerts).toContainEqual({ x: 1035, y: 50 }); // 1077 - 42
    expect(outerVerts).toContainEqual({ x: 1035, y: 90 });
    expect(outerVerts).toContainEqual({ x: 42, y: 90 });
    expect(outerVerts).toContainEqual({ x: 42, y: 50 });
    expect(outerVerts).toContainEqual({ x: 0, y: 50 });

    // Thanh lọt lòng (cạnh W): tấm vuông trơn 497 × 90 + 4 mũi V tại 2 đường chấn (y=10 & y=50) -> 4 + 12 = 16 đỉnh
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(497);
    expect(innerBar.height).toBe(90);
    const innerVerts = innerBar.contours[0].vertices;
    expect(innerVerts).toHaveLength(16);
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 90 });
    expect(innerVerts).toContainEqual({ x: 0, y: 90 });
    expect(innerVerts).toContainEqual({ x: 495, y: 10 });
    expect(innerVerts).toContainEqual({ x: 495, y: 50 });

    // Khi tắt dấu chấn V -> thanh lọt lòng đúng 4 đỉnh chữ nhật hoàn hảo
    const noNotchRes = computeBichU({
      ...params,
      bendNotch: { enabled: false, width: 1, depth: 2 },
    });
    expect(noNotchRes.cncParts[2].contours[0].vertices).toHaveLength(4);

    // Kiểm tra khối thông tin PDF: bỏ dòng Góc U (mặc định hở 4 góc) và bỏ dòng Hệ ống thừa
    const lines = res.infoLines('10016', { itemNo: '34', quantity: 2 });
    expect(lines.some((l) => l.label === 'Góc U:')).toBe(false);
    expect(lines.some((l) => l.label === 'Hệ ống:')).toBe(false);
  });

  it('Bích U chế độ Kín 4 góc: thanh lọt lòng kéo dài gờ G thành W_CAD - 2*t, cánh ôm & cánh lỗ vẫn giữ thẳng W_in (không bậc t)', () => {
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

    // Thanh lọt lòng: gờ G dài W_CAD - 2*t = 577 - 4 = 573; tai mỗi đầu B - t = 38 (cao G-t = 10);
    // cánh lỗ B & cánh ôm A đều thẳng bằng W_in = 497 (x ∈ [38, 535]);
    // 8 đỉnh cơ bản + 2 dấu chấn V tại G-B (y = 12) + 2 dấu chấn V tại B-A (y = 52) = 20 đỉnh
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(573);
    expect(innerBar.height).toBe(92);
    const innerVerts = innerBar.contours[0].vertices;
    expect(innerVerts).toHaveLength(20);
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 573, y: 0 });
    expect(innerVerts).toContainEqual({ x: 573, y: 10 }); // G - t = 10
    expect(innerVerts).toContainEqual({ x: 535, y: 92 }); // ear + W_in = 38 + 497 = 535 (KHÔNG bậc t)
    expect(innerVerts).toContainEqual({ x: 38, y: 92 });
    expect(innerVerts).toContainEqual({ x: 533, y: 12 }); // mũi V tại đường chấn G-B
    expect(innerVerts).toContainEqual({ x: 40, y: 12 });
    expect(innerVerts).toContainEqual({ x: 533, y: 52 }); // mũi V tại đường chấn B-A
    expect(innerVerts).toContainEqual({ x: 40, y: 52 });

    // PDF hiện gọn "Góc U: Kín 4 góc"
    const lines = res.infoLines('10016', { itemNo: '34', quantity: 2 });
    expect(lines.some((l) => l.label === 'Góc U:' && l.value === 'Kín 4 góc')).toBe(true);
  });
});
