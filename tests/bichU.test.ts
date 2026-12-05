import { describe, expect, it } from 'vitest';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';

describe('Bích U vuông — Gờ bẻ ngoài G, Hở 4 góc mặc định vs Kín 4 góc ngoài', () => {
  it('Bích U mặc định Hở 4 góc ngoài: phôi rộng A+B+G (không trừ chấn) và khấu gờ G đúng bằng B mỗi đầu thanh phủ bì', () => {
    const params = createDefaultBichUParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 10;
    params.thickness = 2;
    params.ductType = 'EI-60';
    params.orientation = 'outward';
    params.closedCorners = false;

    const res = computeBichU(params);
    const m = res.summary.metrics;

    // Không trừ chấn: A + B + G = 40 + 40 + 10 = 90 mm
    expect(m.blankHeight).toBe(90);
    expect(m.L_in).toBe(997); // EI-60 giảm 3 mm
    expect(m.L_CAD).toBe(1077);
    expect(m.W_in).toBe(497);
    expect(m.W_CAD).toBe(577);

    // Mép miệng ống Bích U luôn thẳng +0 mm
    expect(res.summary.ductLipMm).toBe(0);

    // Thanh phủ bì: gờ ngoài G (y = 0..10) bị khấu bỏ đúng B = 40 mm ở cả 2 đầu
    const outerVerts = res.cncParts[0].contours[0].vertices;
    expect(outerVerts).toContainEqual({ x: 0, y: 10 });
    expect(outerVerts).toContainEqual({ x: 40, y: 10 });
    expect(outerVerts).toContainEqual({ x: 40, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1037, y: 0 }); // 1077 - 40
    expect(outerVerts).toContainEqual({ x: 1037, y: 10 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 10 });

    // Thanh lọt lòng ở chế độ Hở 4 góc: chữ nhật phẳng W_in x (A+B+G) = 497 x 90
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(497);
    expect(innerBar.height).toBe(90);
    expect(innerBar.contours[0].vertices).toHaveLength(4);
  });

  it('Bích U chế độ Kín 4 góc ngoài: gờ G chạy suốt thanh phủ bì và nối tai ôm kín trên thanh lọt lòng (Q - 2*t)', () => {
    const params = createDefaultBichUParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 12;
    params.thickness = 2;
    params.ductType = 'EI-60';
    params.orientation = 'outward';
    params.closedCorners = true;

    const res = computeBichU(params);
    expect(res.summary.metrics.blankHeight).toBe(92);

    // Thanh phủ bì: gờ G chạy suốt từ x=0 đến x=1077 tại y=0 (không khấu góc)
    const outerVerts = res.cncParts[0].contours[0].vertices;
    expect(outerVerts).toContainEqual({ x: 0, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 0 });

    // Thanh lọt lòng: gờ G mở rộng hai đầu thành W_CAD - 2*t = 577 - 4 = 573 mm, rãnh thoát dày t tại y = G - t = 10
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(573);
    expect(innerBar.height).toBe(92);
    const innerVerts = innerBar.contours[0].vertices;
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 573, y: 0 });
    expect(innerVerts).toContainEqual({ x: 573, y: 10 }); // G - t = 12 - 2
    expect(innerVerts).toContainEqual({ x: 38, y: 92 }); // ear = B - t = 38
    expect(innerVerts).toContainEqual({ x: 535, y: 92 }); // 38 + 497 = 535
  });
});
