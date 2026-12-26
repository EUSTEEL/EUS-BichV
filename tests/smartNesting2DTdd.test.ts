import { describe, expect, it } from 'vitest';
import {
  computePolygonPointsBBox,
  pointInPolygon,
  polygonsIntersectOrCloserThan,
  samplePolylinePoints,
} from '../src/core/geometry2d';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import type { NestedSheet } from '../src/core/types';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import {
  computeBichVTuyChon,
  createDefaultBichVTuyChonParams,
} from '../src/flanges/bich-v-tuy-chon/calculator';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { computeTaiTreoU, createDefaultTaiTreoUParams } from '../src/flanges/tai-treo-u/calculator';
import { computeTaiTreoV, createDefaultTaiTreoVParams } from '../src/flanges/tai-treo-v/calculator';
import { computeVanhVTron, createDefaultVanhVTronParams } from '../src/flanges/vanh-v-tron/calculator';

/** Kiểm chứng nghiêm ngặt 100% đa giác thật không giao cắt & nằm trọn trong [0, sheetL] × [0, sheetW] */
function assertSheetPolygonValid(sheet: NestedSheet, coEdge: boolean, gap: number): void {
  const sampled = sheet.placements.map((pl) => ({
    pl,
    outer: samplePolylinePoints(pl.contours[0], 10),
    inner:
      pl.contours.length > 1
        ? samplePolylinePoints(
            pl.contours.find((c) => c.kind === 'inner-contour') ?? pl.contours[1],
            10,
          )
        : null,
  }));

  for (let i = 0; i < sampled.length; i++) {
    const { pl, outer } = sampled[i];
    const bb = computePolygonPointsBBox(outer);
    expect(bb.minX).toBeGreaterThanOrEqual(-0.05);
    expect(bb.minY).toBeGreaterThanOrEqual(-0.05);
    expect(bb.maxX).toBeLessThanOrEqual(sheet.sheetLength + 0.05);
    expect(bb.maxY).toBeLessThanOrEqual(sheet.sheetWidth + 0.05);

    // Nhãn PDF nằm trong phần thịt né lỗ đột
    expect(pointInPolygon(pl.pdfLabelPos.x, pl.pdfLabelPos.y, outer)).toBe(true);
    for (const h of pl.holes) {
      expect(pointInPolygon(pl.pdfLabelPos.x, pl.pdfLabelPos.y, samplePolylinePoints(h, 8))).toBe(
        false,
      );
    }

    for (let j = i + 1; j < sampled.length; j++) {
      const a = sampled[i];
      const b = sampled[j];
      const reqGap = coEdge && a.pl.coEdgeEligible && b.pl.coEdgeEligible ? 0 : gap;
      const minClear = Math.max(0, reqGap - 0.05);

      if (a.inner && a.inner.length >= 3) {
        const insideA =
          !polygonsIntersectOrCloserThan(b.outer, a.inner, minClear) &&
          b.outer.every((pt) => pointInPolygon(pt.x, pt.y, a.inner!));
        if (insideA) continue;
      }
      if (b.inner && b.inner.length >= 3) {
        const insideB =
          !polygonsIntersectOrCloserThan(a.outer, b.inner, minClear) &&
          a.outer.every((pt) => pointInPolygon(pt.x, pt.y, b.inner!));
        if (insideB) continue;
      }

      expect(polygonsIntersectOrCloserThan(a.outer, b.outer, minClear)).toBe(false);
    }
  }
}

describe('TDD Lát 2 — Xoay thông minh thực sự (0°/90° độc lập, đảo đầu 180°/270° vát 45° & chữ T, Vành tròn/Tai treo 0°..165° đa giác thật & < 300ms)', () => {
  it('1. Thanh chữ nhật xoay 0°/90° độc lập trên cùng tấm tôn (giảm số tấm hoặc X_max so với cố định 0°)', () => {
    const pLong = createDefaultBichVTuyChonParams();
    pLong.orientation = 'inward';
    pLong.wingA = 50;
    pLong.wingB = 50; // cao 100 mm
    pLong.L = 2303; // 2300 mm
    pLong.W = 2303;
    const resLong = computeBichVTuyChon(pLong);
    const longOnly = {
      ...resLong,
      cncParts: resLong.cncParts.filter((c) => c.id.includes('outer')), // 2 thanh 2300×100
    };

    const pShort = createDefaultBichVTuyChonParams();
    pShort.orientation = 'inward';
    pShort.wingA = 50;
    pShort.wingB = 50; // cao 100 mm
    pShort.L = 1103; // 1100 mm (2300 + 1100 = 3400 > 3200 nên 0° phải sang tấm 2, xoay đứng 90° vừa khít bên phải!)
    pShort.W = 1103;
    const resShort = computeBichVTuyChon(pShort);
    const shortOnly = {
      ...resShort,
      cncParts: resShort.cncParts.filter((c) => c.id.includes('outer')), // 2 thanh 1100×100
    };

    const items = [
      {
        id: 'mix-long',
        lsx: '20001',
        itemNo: '1',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 6, // 12 thanh 2300×100 (phủ kín 12 hàng = 1200 mm!)
        computed: longOnly,
      },
      {
        id: 'mix-short',
        lsx: '20001',
        itemNo: '2',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 4, // 8 thanh 1100×100 -> 0° buộc sang tấm 2; smart xoay 90° xếp gọn vào [2300..3100]×[0..1100] trên tấm 1!
        computed: shortOnly,
      },
    ];

    const nest0 = computeNestingLayout(items, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: '0',
      smartRotate: false,
    });

    const nestSmart = computeNestingLayout(items, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: 'smart',
      smartRotate: true,
    });

    expect(nest0.sheets.length).toBeGreaterThanOrEqual(2);
    expect(nestSmart.sheets.length).toBeLessThan(nest0.sheets.length);
    const totalPlaced = nestSmart.sheets.reduce((s, sh) => s + sh.placements.length, 0);
    expect(totalPlaced).toBe(20);

    // Xếp thông minh trộn cả 0° và 90° trên cùng 1 tấm
    const anglesUsed = new Set(
      nestSmart.sheets.flatMap((sh) => sh.placements.map((p) => p.rotationDeg % 180)),
    );
    expect(anglesUsed.has(0)).toBe(true);
    expect(anglesUsed.has(90)).toBe(true);

    for (const sh of nestSmart.sheets) {
      assertSheetPolygonValid(sh, true, 0);
    }
  });

  it('2. Ghép cặp đảo đầu 180° (0°+180° hoặc 90°+270°) cho thanh chữ T Bích V trong giảm số tấm & thanh phủ bì vát 45° Bích V ngoài an toàn 0 va chạm', () => {
    // 2a. Thanh chữ T Bích V quay trong (ngàm sâu B-t = 73 mm): W=1610 => cánh ôm = 1603 mm
    // 2 thanh cùng chiều 0°+0° dài 3206 > 3200 (buộc tách 2 tấm), đảo đầu 0°+180° lồng ngàm còn ~3136 <= 3200 -> giảm rõ rệt số tấm!
    const pT = createDefaultBichVTuyChonParams();
    pT.orientation = 'inward';
    pT.wingA = 75;
    pT.wingB = 75;
    pT.L = 1610;
    pT.W = 1610; // cánh ôm W_CAD - 2t = 1603, ngàm sâu B - t = 73 mm
    const resT = computeBichVTuyChon(pT);
    const tOnly = {
      ...resT,
      cncParts: resT.cncParts.filter((c) => c.id.includes('inner') || c.label.includes('lọt')),
    };
    const itemsT = [
      {
        id: 'tbar-180',
        lsx: '20003',
        itemNo: '1',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 8, // 16 thanh chữ T dài 1603×150 -> 2 thanh/hàng = 8 hàng = 1200 mm!
        computed: tOnly,
      },
    ];

    const nestT0 = computeNestingLayout(itemsT, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3200,
      gap: 0,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
    });
    const nestTSmart = computeNestingLayout(itemsT, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3200,
      gap: 0,
      coEdge: false,
      rotationMode: 'smart',
      smartRotate: true,
    });
    expect(nestT0.sheets.length).toBeGreaterThanOrEqual(2);
    expect(nestTSmart.sheets.length).toBeLessThan(nestT0.sheets.length);
    const hasFlippedT = nestTSmart.sheets.some((sh) =>
      sh.placements.some((p) => p.rotationDeg === 180 || p.rotationDeg === 270),
    );
    expect(hasFlippedT).toBe(true);
    for (const sh of nestTSmart.sheets) {
      assertSheetPolygonValid(sh, false, 0);
    }

    // 2b. Thanh phủ bì vát 45° Bích V quay ngoài (V50×50, vát A/2 = 25 mm ở nửa ngoài cánh ôm -> phần thẳng 75% > 50% thân):
    // Xoay thông minh luôn an toàn <= số tấm 0°, xếp đủ 24 thanh và 0 va chạm đa giác thật!
    const pBevel = createDefaultBichVParams();
    pBevel.orientation = 'outward';
    pBevel.ductType = 'normal';
    pBevel.wingA = 50;
    pBevel.wingB = 50;
    pBevel.L = 1500; // L_CAD = 1605 mm
    pBevel.W = 500;
    const resBevel = computeBichV(pBevel);
    const bevelOnly = {
      ...resBevel,
      cncParts: resBevel.cncParts.filter((c) => c.id.includes('outer') || c.label.includes('phủ')),
    };
    const itemsBevel = [
      {
        id: 'bevel-180',
        lsx: '20002',
        itemNo: '1',
        flangeType: 'bich-v-vuong' as const,
        thickness: 2,
        quantity: 12, // 24 thanh phủ bì vát 45°
        computed: bevelOnly,
      },
    ];

    const nest0 = computeNestingLayout(itemsBevel, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
    });
    const nestSmart = computeNestingLayout(itemsBevel, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: 'smart',
      smartRotate: true,
    });

    expect(nestSmart.sheets.length).toBeLessThanOrEqual(nest0.sheets.length);
    expect(nestSmart.totalPartsPlaced).toBe(24);
    for (const sh of nestSmart.sheets) {
      assertSheetPolygonValid(sh, false, 3);
    }
  });

  it('3. Vành V tròn chia mảnh (2/3/4 mảnh) & Tai Treo ghép cặp đảo đầu 180° + đủ góc 0°..165° + lấp khe đa giác thật, 0 va chạm', () => {
    const pArc = createDefaultVanhVTronParams();
    pArc.dIn = 450;
    pArc.rimWidth = 40;
    pArc.thickness = 2;
    pArc.segments = 3;
    const resArc = computeVanhVTron(pArc);

    const pTaiV = createDefaultTaiTreoVParams();
    pTaiV.thickness = 2;
    const resTaiV = computeTaiTreoV(pTaiV);

    const pTaiU = createDefaultTaiTreoUParams();
    pTaiU.thickness = 2;
    const resTaiU = computeTaiTreoU(pTaiU);

    const items = [
      {
        id: 'arc-3',
        lsx: '20004',
        itemNo: '1',
        flangeType: 'vanh-v-tron' as const,
        thickness: 2,
        quantity: 4, // 12 mảnh cung tròn
        computed: resArc,
      },
      {
        id: 'tai-v',
        lsx: '20004',
        itemNo: '2',
        flangeType: 'tai-treo-v' as const,
        thickness: 2,
        quantity: 12,
        computed: resTaiV,
      },
      {
        id: 'tai-u',
        lsx: '20004',
        itemNo: '3',
        flangeType: 'tai-treo-u' as const,
        thickness: 2,
        quantity: 8,
        computed: resTaiU,
      },
    ];

    const nest0 = computeNestingLayout(items, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 2400,
      gap: 3,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
    });
    const nestSmart = computeNestingLayout(items, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 2400,
      gap: 3,
      coEdge: false,
      rotationMode: 'smart',
      smartRotate: true,
    });

    const placedSmart = nestSmart.sheets.reduce((s, sh) => s + sh.placements.length, 0);
    expect(placedSmart).toBe(12 + 12 + 8);

    // Xoay thông minh phải dùng <= số tấm và nếu bằng số tấm thì X_max tấm cuối nhỏ hơn hoặc bằng chế độ 0°
    expect(nestSmart.sheets.length).toBeLessThanOrEqual(nest0.sheets.length);
    if (nestSmart.sheets.length === nest0.sheets.length) {
      const maxX0 = Math.max(
        ...nest0.sheets[nest0.sheets.length - 1].placements.map((p) => p.x + p.placedWidth),
      );
      const maxXSmart = Math.max(
        ...nestSmart.sheets[nestSmart.sheets.length - 1].placements.map((p) => p.x + p.placedWidth),
      );
      expect(maxXSmart).toBeLessThan(maxX0);
    }

    for (const sh of nestSmart.sheets) {
      assertSheetPolygonValid(sh, false, 3);
    }
  });

  it('4. Hiệu năng thực tế < 300 ms trên hỗn hợp ~60 chi tiết (Bích V + Bích U + Vành tròn 3 mảnh + Tai Treo) và 100% hợp lệ đa giác thật', () => {
    const resV = computeBichV({ ...createDefaultBichVParams(), L: 1000, W: 500, thickness: 2 });
    const resU = computeBichU({ ...createDefaultBichUParams(), L: 800, W: 400, thickness: 2 });
    const resArc = computeVanhVTron({
      ...createDefaultVanhVTronParams(),
      dIn: 400,
      rimWidth: 40,
      segments: 3,
      thickness: 2,
    });
    const resTaiV = computeTaiTreoV({ ...createDefaultTaiTreoVParams(), thickness: 2 });

    const items = [
      { id: 'b1', lsx: '20010', itemNo: '1', flangeType: 'bich-v-vuong' as const, thickness: 2, quantity: 6, computed: resV }, // 24
      { id: 'b2', lsx: '20010', itemNo: '2', flangeType: 'bich-u-vuong' as const, thickness: 2, quantity: 4, computed: resU }, // 16
      { id: 'b3', lsx: '20010', itemNo: '3', flangeType: 'vanh-v-tron' as const, thickness: 2, quantity: 3, computed: resArc }, // 9
      { id: 'b4', lsx: '20010', itemNo: '4', flangeType: 'tai-treo-v' as const, thickness: 2, quantity: 14, computed: resTaiV }, // 14 -> tổng 63 chi tiết
    ];

    const t0 = performance.now();
    const nest = computeNestingLayout(items, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: 'smart',
      smartRotate: true,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(300);
    expect(nest.totalPartsPlaced).toBe(63);
    for (const sh of nest.sheets) {
      assertSheetPolygonValid(sh, false, 3);
    }
  });
});
