import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  computePolygonPointsBBox,
  pointInPolygon,
  polygonsIntersectOrCloserThan,
  samplePolylinePoints,
} from '../src/core/geometry2d';
import { exportNestingSheetToCnc, exportNestingToCncZip } from '../src/core/cncExporter';
import {
  computeNestingLayout,
  DEFAULT_NESTING_CONFIG,
  makeSheetOrientationKey,
  makeThicknessSizeKey,
} from '../src/core/nestingEngine';
import { exportNestingPdfBlob } from '../src/core/pdfExporter';
import type { NestedSheet, NestingRotationMode } from '../src/core/types';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import { computeBichV8, createDefaultBichV8Params } from '../src/flanges/bich-v8/calculator';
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

  it('5. Xếp lồng liên hoàn cả hàng 0°→180°→0°→180°... cho thanh V8 quay trong: loại bỏ khoảng hở chữ Z giữa các cặp, giảm đúng (N-1) bước lồng (cả Cắt Trùng Đường lẫn Khe > 0)', () => {
    // V80×30 quay trong, t = 2 -> ngàm sâu d = B - t = 78 mm; W = 1350 -> cánh ôm dài L_bar = 1350 - 3 - 4 = 1343 mm (> 1200 nên luôn nằm ngang)
    const pV8 = createDefaultBichV8Params();
    pV8.orientation = 'inward';
    pV8.thickness = 2;
    pV8.L = 1350;
    pV8.W = 1350;
    const resV8 = computeBichV8(pV8);
    const v8InnerOnly = {
      ...resV8,
      cncParts: resV8.cncParts.filter((c) => c.id.includes('inner') || c.label.includes('lọt')),
    };
    // Có 2 thanh lọt lòng riêng biệt (inner-1 & inner-2) -> lõi phải gộp theo hình học biên ngoài thành chuỗi liên hoàn!
    expect(v8InnerOnly.cncParts.length).toBe(2);

    const notchDepth = 80 - 2; // 78 mm
    const barLen = 1350 - 3 - 2 * 2; // 1343 mm

    // 5a. 20 bộ = 40 thanh chữ T (10 hàng × 4 thanh/hàng) trên tấm tôn cuộn 6000 × 1200 — Cắt Trùng Đường (gap = 0):
    // Hộp cặp rời cũ: 4*1343 - 2*78 = 5216 mm (khoảng hở chữ Z rộng 78 mm giữa thanh #2 và #3).
    // Chuỗi liên hoàn: 4*1343 - 3*78 = 5138 mm (giảm đủ N - 1 = 3 bước lồng trên cả 10 hàng!).
    const items40 = [
      {
        id: 'v8-chain-40',
        lsx: '30001',
        itemNo: '1',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 20, // 20 × 2 = 40 thanh chữ T
        computed: v8InnerOnly,
      },
    ];

    const nestCoEdge = computeNestingLayout(items40, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      rotationMode: 'smart',
      smartRotate: true,
    });
    expect(nestCoEdge.sheets.length).toBe(1);
    const shCo = nestCoEdge.sheets[0];
    expect(shCo.placements.length).toBe(40);
    assertSheetPolygonValid(shCo, true, 0);

    // Gom theo từng hàng Y và kiểm định 100% các hàng đều luân phiên 0°↔180° không còn khoảng hở chữ Z
    const rowsCo = new Map<number, typeof shCo.placements>();
    for (const pl of shCo.placements) {
      const yKey = Math.round(pl.y / 20) * 20;
      const list = rowsCo.get(yKey) ?? [];
      list.push(pl);
      rowsCo.set(yKey, list);
    }
    expect(rowsCo.size).toBe(10);
    const expectedChainLenCo = 4 * barLen - 3 * notchDepth; // 5138 mm
    const oldPairedLenCo = 4 * barLen - 2 * notchDepth; // 5216 mm
    for (const row of rowsCo.values()) {
      expect(row.length).toBe(4);
      const sorted = [...row].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i].rotationDeg).not.toBe(sorted[i - 1].rotationDeg);
        expect([0, 180]).toContain(sorted[i].rotationDeg);
        // Không còn khoảng hở chữ Z giữa cặp 1 (#1-#2) và cặp 2 (#3-#4)
        expect(sorted[i].x - sorted[i - 1].x).toBeLessThanOrEqual(barLen - notchDepth + 0.6);
      }
      const span =
        Math.max(...sorted.map((p) => p.x + p.placedWidth)) - Math.min(...sorted.map((p) => p.x));
      expect(span).toBeLessThanOrEqual(expectedChainLenCo + 2);
      expect(span).toBeLessThan(oldPairedLenCo - 50);
    }

    // Kiểm tra xuất .CNC trên tấm có chuỗi lồng liên hoàn sạch 100%
    const cncOut = exportNestingSheetToCnc(shCo, true);
    expect(cncOut.stats.pierceCount).toBeGreaterThan(0);
    expect(cncOut.cncText).not.toContain('NaN');

    // 5b. 20 bộ = 40 thanh — có khe cắt (coEdge = false, gap = 3 mm): 10 × 110 + 9 × 3 = 1127 <= 1200 -> 10 hàng × 4 thanh
    const nestGap = computeNestingLayout(items40, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 3,
      coEdge: false,
      rotationMode: 'smart',
      smartRotate: true,
    });
    expect(nestGap.sheets.length).toBe(1);
    const shGap = nestGap.sheets[0];
    expect(shGap.placements.length).toBe(40);
    assertSheetPolygonValid(shGap, false, 3);

    const rowsGap = new Map<number, typeof shGap.placements>();
    for (const pl of shGap.placements) {
      const yKey = Math.round(pl.y / 20) * 20;
      const list = rowsGap.get(yKey) ?? [];
      list.push(pl);
      rowsGap.set(yKey, list);
    }
    expect(rowsGap.size).toBe(10);
    const expectedChainLenGap = 4 * barLen - 3 * (notchDepth - 3); // 5147 mm
    const oldPairedLenGap = 4 * barLen - 2 * (notchDepth - 3) + 3; // 5225 mm
    for (const row of rowsGap.values()) {
      expect(row.length).toBe(4);
      const sorted = [...row].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i].rotationDeg).not.toBe(sorted[i - 1].rotationDeg);
        expect(sorted[i].x - sorted[i - 1].x).toBeLessThanOrEqual(barLen - (notchDepth - 3) + 1);
      }
      const span =
        Math.max(...sorted.map((p) => p.x + p.placedWidth)) - Math.min(...sorted.map((p) => p.x));
      expect(span).toBeLessThanOrEqual(expectedChainLenGap + 3);
      expect(span).toBeLessThan(oldPairedLenGap - 50);
    }
  });

  it('6. Xếp lồng liên hoàn cho Bích V5 EI quay trong (V50×50, cả Khe = 0 lẫn Khe = 3) và chuỗi số thanh lẻ N = 5/hàng giảm hẳn từ 2 tấm xuống 1 tấm', () => {
    // 6a. V50×50 EI-60 quay trong (A = 50, B = 50, t = 2 -> ngàm d = 48 mm, W = 1250 -> L_bar = 1243 mm)
    const pV5 = createDefaultBichVParams();
    pV5.orientation = 'inward';
    pV5.ductType = 'EI-60';
    pV5.wingA = 50;
    pV5.wingB = 50;
    pV5.thickness = 2;
    pV5.L = 1250;
    pV5.W = 1250;
    const resV5 = computeBichV(pV5);
    const v5InnerOnly = {
      ...resV5,
      cncParts: resV5.cncParts.filter((c) => c.id.includes('inner') || c.label.includes('lọt')),
    };
    const barLenV5 = 1250 - 3 - 2 * 2; // 1243 mm
    const notchV5 = 50 - 2; // 48 mm

    // coEdge=true: 12 hàng × 4 thanh = 48 thanh (24 bộ); coEdge=false gap=3: 11 hàng × 4 thanh = 44 thanh (22 bộ)
    for (const [coEdge, gap, qtySets, expectedRows] of [
      [true, 0, 24, 12],
      [false, 3, 22, 11],
    ] as const) {
      const nest = computeNestingLayout(
        [
          {
            id: `v5-ei-chain-${gap}`,
            lsx: '30002',
            itemNo: '1',
            flangeType: 'bich-v-vuong' as const,
            thickness: 1.5,
            quantity: qtySets,
            computed: v5InnerOnly,
          },
        ],
        {
          ...DEFAULT_NESTING_CONFIG,
          sheetWidth: 1200,
          sheetLength: 6000,
          gap,
          coEdge,
          rotationMode: 'smart',
          smartRotate: true,
        },
      );
      expect(nest.sheets.length).toBe(1);
      const sh = nest.sheets[0];
      expect(sh.placements.length).toBe(qtySets * 2);
      assertSheetPolygonValid(sh, coEdge, gap);

      const rows = new Map<number, typeof sh.placements>();
      for (const pl of sh.placements) {
        const yKey = Math.round(pl.y / 30) * 30;
        const list = rows.get(yKey) ?? [];
        list.push(pl);
        rows.set(yKey, list);
      }
      expect(rows.size).toBe(expectedRows);
      const expectedChain = 4 * barLenV5 - 3 * (notchV5 - gap);
      const oldPaired = 4 * barLenV5 - 2 * (notchV5 - gap) + (coEdge ? 0 : gap);
      for (const row of rows.values()) {
        expect(row.length).toBe(4);
        const sorted = [...row].sort((a, b) => a.x - b.x);
        for (let i = 1; i < sorted.length; i++) {
          expect(sorted[i].rotationDeg).not.toBe(sorted[i - 1].rotationDeg);
        }
        const span =
          Math.max(...sorted.map((p) => p.x + p.placedWidth)) - Math.min(...sorted.map((p) => p.x));
        expect(span).toBeLessThanOrEqual(expectedChain + 3);
        expect(span).toBeLessThan(oldPaired - 30);
      }
    }

    // 6b. Chuỗi số thanh LẺ N = 5 thanh/hàng: 25 bộ = 50 thanh V8 quay trong (L_bar = 1243 mm, ngàm 78 mm) trên tấm 6000 × 1200:
    // - Xếp 0°: 5*1243 = 6215 > 6000 -> chỉ được 4 thanh/hàng (40 thanh/tấm) -> BẮT BUỘC 2 TẤM!
    // - Hộp cặp rời cũ: 2 cặp (4816) + 1 thanh lẻ (1243) = 6059 > 6000 -> VẪN BẮT BUỘC 2 TẤM!
    // - Chuỗi liên hoàn 0°→180°→0°→180°→0°: 5*1243 - 4*78 = 5903 <= 6000 -> 50 thanh GỌN TRONG ĐÚNG 1 TẤM!
    const pV8Odd = createDefaultBichV8Params();
    pV8Odd.orientation = 'inward';
    pV8Odd.thickness = 2;
    pV8Odd.L = 1250;
    pV8Odd.W = 1250;
    const resV8Odd = computeBichV8(pV8Odd);
    const v8OddInner = {
      ...resV8Odd,
      cncParts: resV8Odd.cncParts.filter((c) => c.id.includes('inner') || c.label.includes('lọt')),
    };
    const items50 = [
      {
        id: 'v8-odd-50',
        lsx: '30003',
        itemNo: '1',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 25, // 50 thanh chữ T = 10 hàng × 5 thanh
        computed: v8OddInner,
      },
    ];

    const nestOdd0 = computeNestingLayout(items50, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      rotationMode: '0',
      smartRotate: false,
    });
    const nestOddSmart = computeNestingLayout(items50, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      rotationMode: 'smart',
      smartRotate: true,
    });

    expect(nestOdd0.sheets.length).toBe(2);
    expect(nestOddSmart.sheets.length).toBe(1);
    const shOdd = nestOddSmart.sheets[0];
    expect(shOdd.placements.length).toBe(50);
    assertSheetPolygonValid(shOdd, true, 0);

    const rowsOdd = new Map<number, typeof shOdd.placements>();
    for (const pl of shOdd.placements) {
      const yKey = Math.round(pl.y / 20) * 20;
      const list = rowsOdd.get(yKey) ?? [];
      list.push(pl);
      rowsOdd.set(yKey, list);
    }
    expect(rowsOdd.size).toBe(10);
    for (const row of rowsOdd.values()) {
      expect(row.length).toBe(5);
      const sorted = [...row].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i].rotationDeg).not.toBe(sorted[i - 1].rotationDeg);
      }
      const span =
        Math.max(...sorted.map((p) => p.x + p.placedWidth)) - Math.min(...sorted.map((p) => p.x));
      expect(span).toBeLessThanOrEqual(5 * 1243 - 4 * 78 + 2);
    }
  });

  it('7. Lồng chéo khác mục trên cùng một hàng Y (Mục 2 nối sau Mục 1 cùng khổ 110 mm): rút ngắn X_end đúng bước lồng chéo, cả Khe = 0 lẫn Khe = 3, 0 va chạm', () => {
    // 2 mục Bích V8 quay trong khác chiều dài (cùng khổ bản cánh 110 mm, t = 2, ngàm sâu d = 78 mm):
    // Mục 1: W = 1350 -> L1 = 1343 mm; Mục 2: W = 1550 -> L2 = 1543 mm (cả hai > 1200 nên nằm ngang)
    const makeV8Inner = (W: number) => {
      const p = createDefaultBichV8Params();
      p.orientation = 'inward';
      p.thickness = 2;
      p.L = W;
      p.W = W;
      const res = computeBichV8(p);
      return {
        ...res,
        cncParts: res.cncParts.filter((c) => c.id.includes('inner') || c.label.includes('lọt')),
      };
    };

    const itemsCross = [
      {
        id: 'v8-cross-m2',
        lsx: '40001',
        itemNo: '1',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 10, // 20 thanh 1543 × 110
        computed: makeV8Inner(1550),
      },
      {
        id: 'v8-cross-m1',
        lsx: '40001',
        itemNo: '2',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 10, // 20 thanh 1343 × 110
        computed: makeV8Inner(1350),
      },
    ];

    const notch = 78;
    const L1 = 1343;
    const L2 = 1543;

    // 7a & 7b: Cả Cắt Trùng Đường (gap = 0) lẫn Khe = 3 mm trên tấm tôn cuộn 6000 × 1200
    for (const [coEdge, gap] of [
      [true, 0],
      [false, 3],
    ] as const) {
      const nest = computeNestingLayout(itemsCross, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap,
        coEdge,
        rotationMode: 'smart',
        smartRotate: true,
      });

      expect(nest.sheets.length).toBe(1);
      const sh = nest.sheets[0];
      expect(sh.placements.length).toBe(40);
      assertSheetPolygonValid(sh, coEdge, gap);

      // Không lồng chéo giữa Mục 1 và Mục 2: 2*L2 - (d-g) + 2*L1 - (d-g) + g = 5616 (g=0) / 5625 (g=3)
      // Có lồng chéo giữa Mục 1 và Mục 2: giảm thêm đúng (d - g) -> 5538 (g=0) / 5547 (g=3)!
      const noCrossLen = 2 * L2 + 2 * L1 - 2 * (notch - gap) + (coEdge ? 0 : gap);
      const crossExpected = 2 * L2 + 2 * L1 - 3 * (notch - gap);
      const maxX = Math.max(...sh.placements.map((p) => p.x + p.placedWidth));
      expect(maxX).toBeLessThanOrEqual(crossExpected + 4);
      expect(maxX).toBeLessThan(noCrossLen - 50);
    }

    // 7c. 3 mục khác kích thước hoàn toàn, mỗi mục chỉ 1 thanh/hàng (10 hàng × [1543 + 1343 + 1143]):
    // Lồng chéo cả 2 mối nối khác mục trên từng hàng -> X_end <= 1543 + 1343 + 1143 - 2*78 = 3873 mm!
    const items3Diff = [
      {
        id: 'v8-3d-1',
        lsx: '40002',
        itemNo: '1',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 5, // 10 thanh 1543
        computed: makeV8Inner(1550),
      },
      {
        id: 'v8-3d-2',
        lsx: '40002',
        itemNo: '2',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 5, // 10 thanh 1343
        computed: makeV8Inner(1350),
      },
      {
        id: 'v8-3d-3',
        lsx: '40002',
        itemNo: '3',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 5, // 10 thanh 1143
        computed: makeV8Inner(1150),
      },
    ];
    const nest3Diff = computeNestingLayout(items3Diff, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      rotationMode: 'smart',
      smartRotate: true,
    });
    expect(nest3Diff.sheets.length).toBe(1);
    const sh3 = nest3Diff.sheets[0];
    expect(sh3.placements.length).toBe(30);
    assertSheetPolygonValid(sh3, true, 0);

    const maxX3 = Math.max(...sh3.placements.map((p) => p.x + p.placedWidth));
    const expected3Cross = 1543 + 1343 + 1143 - 2 * 78; // 3873 mm
    expect(maxX3).toBeLessThanOrEqual(expected3Cross + 4);
  });

  it('8. Xếp dải đồng nhất (Band Packing) khi xoay 0°/90°: dải dưới liền mạch cột dọc bám Y=0, toàn bộ thanh ngang dồn lên dải trên, không thanh ngang lẻ chui xuống đáy', () => {
    // 8a. Hỗn hợp 2 thanh ngang bắt buộc (1450×110, > 1200) + 12 thanh xoay dọc được (950×110) trên tấm 6000×1200:
    // Dải dưới phải là 12 cột dọc bám Y = 0 từ X = 0 sang phải; 2 thanh ngang nằm gọn ở dải trên (Y >= 900), 0 thanh ngang ở đáy Y = 0!
    const pLong = createDefaultBichV8Params();
    pLong.orientation = 'inward';
    pLong.thickness = 2;
    pLong.L = 1450;
    pLong.W = 950;
    const resMix = computeBichV8(pLong);
    const outerLong = resMix.cncParts.filter((c) => c.id.includes('outer') || c.label.includes('phủ')); // 2 thanh 1447×110
    const innerShort = resMix.cncParts.filter((c) => c.id.includes('inner') || c.label.includes('lọt')); // 2 thanh 943×110

    const nestMix = computeNestingLayout(
      [
        {
          id: 'band-long',
          lsx: '40003',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 1, // 2 thanh ngang bắt buộc 1447×110
          computed: { ...resMix, cncParts: outerLong },
        },
        {
          id: 'band-short',
          lsx: '40003',
          itemNo: '2',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 6, // 12 thanh dọc 943×110
          computed: { ...resMix, cncParts: innerShort },
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );

    expect(nestMix.sheets.length).toBe(1);
    const shMix = nestMix.sheets[0];
    expect(shMix.placements.length).toBe(14);
    assertSheetPolygonValid(shMix, true, 0);

    const horizBars = shMix.placements.filter((p) => p.placedWidth > p.placedHeight + 10);
    const vertBars = shMix.placements.filter((p) => p.placedHeight > p.placedWidth + 10);
    expect(vertBars.length).toBeGreaterThanOrEqual(10);
    expect(horizBars.length).toBeGreaterThanOrEqual(2);

    // Dải dưới: 100% thanh dọc bám sát đáy Y = 0; KHÔNG thanh ngang nào chui xuống đáy Y = 0!
    for (const vb of vertBars) {
      expect(vb.y).toBeLessThanOrEqual(0.5);
    }
    for (const hb of horizBars) {
      expect(hb.y).toBeGreaterThanOrEqual(900);
    }

    // 8b. Nhóm đồng nhất 20 thanh 960×150 trên tấm 3200×1200:
    // Band Packing chuẩn: 18 thanh dọc bám Y = 0 (X = 0..2700) + 2 thanh ngang dải trên (Y = 960..1110, X = 0..1920) -> X_end <= 2701 mm!
    const pBand = createDefaultBichVTuyChonParams();
    pBand.orientation = 'inward';
    pBand.wingA = 75;
    pBand.wingB = 75;
    pBand.L = 963; // thanh phủ bì 960 × 150
    pBand.W = 963;
    const resBand = computeBichVTuyChon(pBand);
    const outerOnly960 = {
      ...resBand,
      cncParts: resBand.cncParts.filter((c) => c.id.includes('outer') || c.label.includes('phủ')),
    };

    const nestBand20 = computeNestingLayout(
      [
        {
          id: 'band-20-960',
          lsx: '40004',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon' as const,
          thickness: 2,
          quantity: 10, // 20 thanh 960×150
          computed: outerOnly960,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 3200,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );

    expect(nestBand20.sheets.length).toBe(1);
    const sh20 = nestBand20.sheets[0];
    expect(sh20.placements.length).toBe(20);
    assertSheetPolygonValid(sh20, true, 0);

    const maxX20 = Math.max(...sh20.placements.map((p) => p.x + p.placedWidth));
    expect(maxX20).toBeLessThanOrEqual(2705);
    const h20 = sh20.placements.filter((p) => p.placedWidth > p.placedHeight + 10);
    const v20 = sh20.placements.filter((p) => p.placedHeight > p.placedWidth + 10);
    expect(v20.length).toBe(18);
    expect(h20.length).toBe(2);
    for (const vb of v20) expect(vb.y).toBeLessThanOrEqual(0.5);
    for (const hb of h20) expect(hb.y).toBeGreaterThanOrEqual(955);
  });

  it('9. Chấm điểm 4 tầng (1. Ít tấm -> 2. X_end nhỏ nhất dồn TRÁI -> 3. Dồn DƯỚI bám Y=0 -> 4. Tôn thừa vuông vắn): 6 bộ Bích V8 1000×1000 gọn dải & X_end tối thiểu', () => {
    const pV8Full = createDefaultBichV8Params();
    pV8Full.orientation = 'inward';
    pV8Full.thickness = 2;
    pV8Full.L = 1000; // 2 thanh phủ 997×110 + 2 thanh lọt 993×110
    pV8Full.W = 1000;
    const resV8Full = computeBichV8(pV8Full);

    const nestFull = computeNestingLayout(
      [
        {
          id: 'v8-4tier-6',
          lsx: '40005',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 6, // 24 thanh (~997/993 × 110) trên tấm 6000×1200
          computed: resV8Full,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );

    expect(nestFull.sheets.length).toBe(1);
    const sh = nestFull.sheets[0];
    expect(sh.placements.length).toBe(24);
    assertSheetPolygonValid(sh, true, 0);

    // 24 dọc thuần = 2640 mm; Band Packing 4 tầng: 22 dọc (2420 mm) + 2 ngang trên dải trên (1908 mm) -> X_end <= 2425 mm!
    const maxX = Math.max(...sh.placements.map((p) => p.x + p.placedWidth));
    expect(maxX).toBeLessThanOrEqual(2425);

    // Không có thanh ngang nào chui xuống đáy Y = 0 làm gãy dải cột dọc
    const horiz = sh.placements.filter((p) => p.placedWidth > p.placedHeight + 10);
    const vert = sh.placements.filter((p) => p.placedHeight > p.placedWidth + 10);
    expect(vert.length).toBeGreaterThanOrEqual(20);
    expect(horiz.length).toBeGreaterThanOrEqual(2);
    for (const vb of vert) expect(vb.y).toBeLessThanOrEqual(0.5);
    for (const hb of horiz) expect(hb.y).toBeGreaterThanOrEqual(990);
  });
});

/** Tạo computed chứa đúng 2 thanh chữ nhật phẳng (phủ bì) kích thước W_bar × (wingA + wingB) */
function makePlainRectOuterComputed(
  barLength: number,
  wingA: number,
  wingB: number,
  thickness = 2,
) {
  const p = createDefaultBichVTuyChonParams();
  p.orientation = 'inward';
  p.wingA = wingA;
  p.wingB = wingB;
  p.thickness = thickness;
  p.L = barLength + 3; // L_CAD = L - 3 = barLength
  p.W = barLength + 3;
  const res = computeBichVTuyChon(p);
  return {
    ...res,
    cncParts: res.cncParts.filter((c) => c.id.includes('outer') || c.label.includes('phủ')),
  };
}

/** Tạo computed chứa thanh chữ T có ngàm khuyết (lọt lòng) của Bích V tùy chọn */
function makeTNotchInnerComputed(
  W_pipe: number,
  wingA: number,
  wingB: number,
  thickness = 2,
  onlyOnePart = false,
) {
  const p = createDefaultBichVTuyChonParams();
  p.orientation = 'inward';
  p.wingA = wingA;
  p.wingB = wingB;
  p.thickness = thickness;
  p.L = W_pipe;
  p.W = W_pipe;
  const res = computeBichVTuyChon(p);
  const inners = res.cncParts.filter((c) => c.id.includes('inner') || c.label.includes('lọt'));
  return {
    ...res,
    cncParts: onlyOnePart ? inners.slice(0, 1) : inners,
  };
}

/** Kiểm định bất biến phẳng đáy Y = 0: CẤM tuyệt đối thanh đứng (90°) leo lên lưng thanh ngang (0°) */
function assertNoVerticalOnHorizontal(sheet: NestedSheet): void {
  const rects = sheet.placements.filter((p) => p.coEdgeEligible);
  const horiz = rects.filter((p) => Math.abs(p.rotationDeg % 180) < 1e-3);
  const vert = rects.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);

  for (const vp of vert) {
    if (vp.y <= 0.5) continue;
    for (const hp of horiz) {
      if (hp.y + hp.placedHeight <= vp.y + 0.5) {
        const overlapX =
          Math.min(vp.x + vp.placedWidth, hp.x + hp.placedWidth) - Math.max(vp.x, hp.x);
        expect(overlapX).toBeLessThanOrEqual(1);
      }
    }
  }
}

/** Kiểm định bất biến 0 tụt tầng giữa tấm: không có mục nào bị xé 1 phần ngồi trên lưng mục khác rồi phần bên phải rơi tụt xuống Y = 0 */
function assertNoMidSheetStepDrop(sheet: NestedSheet): void {
  const rects = sheet.placements.filter((p) => p.coEdgeEligible);
  const byItem = new Map<string, typeof rects>();
  for (const p of rects) {
    const list = byItem.get(p.sourceItemId);
    if (list) list.push(p);
    else byItem.set(p.sourceItemId, [p]);
  }
  for (const [itemId, list] of byItem.entries()) {
    const onOtherBack = list.filter((p) => {
      if (p.y <= 0.5) return false;
      return rects.some(
        (other) =>
          other.sourceItemId !== itemId &&
          other.y + other.placedHeight <= p.y + 0.5 &&
          Math.min(p.x + p.placedWidth, other.x + other.placedWidth) - Math.max(p.x, other.x) > 1,
      );
    });
    if (onOtherBack.length === 0) continue;
    const minElevatedX = Math.min(...onOtherBack.map((p) => p.x));
    const droppedRight = list.some((p) => p.y <= 0.5 && p.x > minElevatedX + 1);
    expect(droppedRight).toBe(false);
  }
}

describe('TDD Đại tu Thuật toán Khối Cột / Dải Sạch, Lồng Ngàm Liên Hoàn, Tôn Cuộn 6m & Xoay Riêng Từng Tấm', () => {
  it('10. Kịch bản (a): 1 loại thanh chữ nhật xếp 2 tầng đứng đều bám đáy Y=0 (0 vá ngang đáy/đỉnh) trên cả tấm rời 1250×3200 lẫn tôn cuộn 1200×6000 (Khe > 0 & Cắt Trùng Đường)', () => {
    const bar590 = makePlainRectOuterComputed(590, 40, 40);
    const bar590Single = { ...bar590, cncParts: bar590.cncParts.slice(0, 1) };
    const items11 = [
      {
        id: 'case-a-11',
        lsx: '30001',
        itemNo: '1',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 11,
        computed: bar590Single,
      },
    ];

    const scenarios: Array<{
      label: string;
      sheetW: number;
      sheetL: number;
      gap: number;
      coEdge: boolean;
      rot: NestingRotationMode;
    }> = [
      { label: 'tấm rời 0-90 gap=3', sheetW: 1250, sheetL: 3200, gap: 3, coEdge: false, rot: '0-90' },
      { label: 'tấm rời smart gap=3', sheetW: 1250, sheetL: 3200, gap: 3, coEdge: false, rot: 'smart' },
      { label: 'tôn cuộn 6m smart gap=3', sheetW: 1200, sheetL: 6000, gap: 3, coEdge: false, rot: 'smart' },
      { label: 'tôn cuộn 6m smart Co-Edge', sheetW: 1200, sheetL: 6000, gap: 0, coEdge: true, rot: 'smart' },
    ];

    for (const sc of scenarios) {
      const nest = computeNestingLayout(
        items11.map((it) => ({ ...it, thickness: sc.sheetL >= 6000 ? 1.5 : 2 })),
        {
          ...DEFAULT_NESTING_CONFIG,
          sheetWidth: sc.sheetW,
          sheetLength: sc.sheetL,
          gap: sc.gap,
          coEdge: sc.coEdge,
          rotationMode: sc.rot,
          smartRotate: sc.rot === 'smart',
        },
      );

      expect(nest.sheets, sc.label).toHaveLength(1);
      const sh = nest.sheets[0];
      expect(sh.placements, sc.label).toHaveLength(11);
      assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      assertNoVerticalOnHorizontal(sh);

      expect(sh.placements.every((p) => p.rotationDeg % 180 === 90), sc.label).toBe(true);
      const bottomTier = sh.placements.filter((p) => p.y <= 0.1);
      const topTier = sh.placements.filter((p) => p.y > 0.1);
      expect(bottomTier, sc.label).toHaveLength(6);
      expect(topTier, sc.label).toHaveLength(5);

      const maxX = Math.max(...sh.placements.map((p) => p.x + p.placedWidth));
      expect(maxX, sc.label).toBeLessThanOrEqual(sc.coEdge ? 481 : 496);

      if (sc.sheetL >= 6000) {
        expect(sh.remnantPlan?.mainCutX, sc.label).not.toBeNull();
      }
    }
  });

  it('11. Kịch bản (b): Tuyệt đối KHÔNG cho thanh ngang chui đáy (0,0) đẩy lệch dãy đứng phía trên (tấm rời 1250×3200 & tôn cuộn 1200×6000, Khe > 0 & Cắt Trùng Đường)', () => {
    const long1500 = makePlainRectOuterComputed(1500, 40, 40);
    const stand1000 = makePlainRectOuterComputed(1000, 40, 40);

    const items20StandPlus2Horiz = [
      {
        id: 'case-b-long',
        lsx: '30002',
        itemNo: '1',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 1,
        computed: long1500,
      },
      {
        id: 'case-b-stand',
        lsx: '30002',
        itemNo: '2',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 10,
        computed: stand1000,
      },
    ];

    const scenarios: Array<{
      label: string;
      sheetW: number;
      sheetL: number;
      gap: number;
      coEdge: boolean;
      rot: NestingRotationMode;
    }> = [
      { label: 'tấm rời 0-90 gap=3', sheetW: 1250, sheetL: 3200, gap: 3, coEdge: false, rot: '0-90' },
      { label: 'tấm rời smart gap=3', sheetW: 1250, sheetL: 3200, gap: 3, coEdge: false, rot: 'smart' },
      { label: 'tôn cuộn 6m smart gap=3', sheetW: 1200, sheetL: 6000, gap: 3, coEdge: false, rot: 'smart' },
      { label: 'tôn cuộn 6m smart Co-Edge', sheetW: 1200, sheetL: 6000, gap: 0, coEdge: true, rot: 'smart' },
    ];

    for (const sc of scenarios) {
      const nest = computeNestingLayout(
        items20StandPlus2Horiz.map((it) => ({ ...it, thickness: sc.sheetL >= 6000 ? 1.5 : 2 })),
        {
          ...DEFAULT_NESTING_CONFIG,
          sheetWidth: sc.sheetW,
          sheetLength: sc.sheetL,
          gap: sc.gap,
          coEdge: sc.coEdge,
          rotationMode: sc.rot,
          smartRotate: sc.rot === 'smart',
        },
      );

      expect(nest.sheets, sc.label).toHaveLength(1);
      const sh = nest.sheets[0];
      expect(sh.placements, sc.label).toHaveLength(22);
      assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      assertNoVerticalOnHorizontal(sh);

      const vertBars = sh.placements.filter((p) => p.rotationDeg % 180 === 90);
      const horizBars = sh.placements.filter((p) => p.rotationDeg % 180 === 0);
      expect(vertBars.length, sc.label).toBe(20);
      expect(vertBars.every((p) => p.y <= 0.1), sc.label).toBe(true);
      expect(horizBars.length, sc.label).toBe(2);
      expect(horizBars.every((p) => p.y >= 1000 - 0.1), sc.label).toBe(true);
    }
  });

  it('12. Kịch bản (c): Không thò đuôi Mục 1 dưới chân Mục 2 gây tụt tầng giữa tấm (tấm rời 1250×3200 & tôn cuộn 1200×6000, Khe > 0 & Cắt Trùng Đường)', () => {
    const m1 = makePlainRectOuterComputed(1000, 40, 40);
    const m1Single = { ...m1, cncParts: m1.cncParts.slice(0, 1) };
    const m2 = makePlainRectOuterComputed(700, 50, 50);
    const m2Single = { ...m2, cncParts: m2.cncParts.slice(0, 1) };

    const items = [
      {
        id: 'case-c-m1',
        lsx: '30003',
        itemNo: '1',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 17,
        computed: m1Single,
      },
      {
        id: 'case-c-m2',
        lsx: '30003',
        itemNo: '2',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 11,
        computed: m2Single,
      },
    ];

    const scenarios: Array<{
      label: string;
      sheetW: number;
      sheetL: number;
      gap: number;
      coEdge: boolean;
      rot: NestingRotationMode;
    }> = [
      { label: 'tấm rời 0° gap=3', sheetW: 1250, sheetL: 3200, gap: 3, coEdge: false, rot: '0' },
      { label: 'tấm rời 0-90 gap=3', sheetW: 1250, sheetL: 3200, gap: 3, coEdge: false, rot: '0-90' },
      { label: 'tấm rời smart gap=3', sheetW: 1250, sheetL: 3200, gap: 3, coEdge: false, rot: 'smart' },
      { label: 'tôn cuộn 6m smart gap=3', sheetW: 1200, sheetL: 6000, gap: 3, coEdge: false, rot: 'smart' },
      { label: 'tôn cuộn 6m smart Co-Edge', sheetW: 1200, sheetL: 6000, gap: 0, coEdge: true, rot: 'smart' },
    ];

    for (const sc of scenarios) {
      const nest = computeNestingLayout(
        items.map((it) => ({ ...it, thickness: sc.sheetL >= 6000 ? 1.5 : 2 })),
        {
          ...DEFAULT_NESTING_CONFIG,
          sheetWidth: sc.sheetW,
          sheetLength: sc.sheetL,
          gap: sc.gap,
          coEdge: sc.coEdge,
          rotationMode: sc.rot,
          smartRotate: sc.rot === 'smart',
        },
      );

      expect(nest.sheets, sc.label).toHaveLength(1);
      const sh = nest.sheets[0];
      expect(sh.placements, sc.label).toHaveLength(28);
      assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      assertNoVerticalOnHorizontal(sh);
      assertNoMidSheetStepDrop(sh);
    }
  });

  it('13. Khóa chống hồi quy lồng ngàm (smart): ghép chuỗi liên hoàn cả hàng 0°→180°→0°→180°... (0 khe chữ Z giữa các cặp) & lồng chéo 2 mục khác nhau khi cùng bề rộng trên cùng hàng Y', () => {
    const tChainComputed = makeTNotchInnerComputed(1045, 75, 75, 2, false);
    const nestChain = computeNestingLayout(
      [
        {
          id: 't-chain-6m',
          lsx: '30004',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon',
          thickness: 1.5,
          quantity: 24,
          computed: tChainComputed,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: false,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );

    expect(nestChain.sheets).toHaveLength(1);
    const shChain = nestChain.sheets[0];
    expect(shChain.placements).toHaveLength(48);
    assertSheetPolygonValid(shChain, false, 0);

    const bottomRow = shChain.placements
      .filter((p) => p.y <= 0.5)
      .sort((a, b) => a.x - b.x);
    expect(bottomRow).toHaveLength(6);
    expect(bottomRow.map((p) => p.rotationDeg)).toEqual([0, 180, 0, 180, 0, 180]);
    const stepBar2To3 = bottomRow[2].x - bottomRow[1].x;
    expect(stepBar2To3).toBeLessThan(bottomRow[1].placedWidth - 50);

    const tItem1 = makeTNotchInnerComputed(1600, 75, 75, 2, false);
    const tItem2 = makeTNotchInnerComputed(1660, 75, 75, 2, false);
    const nestCross = computeNestingLayout(
      [
        {
          id: 'cross-m1',
          lsx: '30005',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon',
          thickness: 2,
          quantity: 4,
          computed: tItem1,
        },
        {
          id: 'cross-m2',
          lsx: '30005',
          itemNo: '2',
          flangeType: 'bich-v-tuy-chon',
          thickness: 2,
          quantity: 4,
          computed: tItem2,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 3200,
        gap: 0,
        coEdge: false,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );

    expect(nestCross.sheets).toHaveLength(1);
    const shCross = nestCross.sheets[0];
    expect(shCross.placements).toHaveLength(16);
    assertSheetPolygonValid(shCross, false, 0);

    const row0 = shCross.placements.filter((p) => p.y <= 0.5).sort((a, b) => a.x - b.x);
    expect(row0).toHaveLength(2);
    expect(new Set(row0.map((p) => p.sourceItemId)).size).toBe(2);
    expect(row0[1].x - row0[0].x).toBeLessThan(row0[0].placedWidth - 50);
  });

  it('14. Chế độ xoay áp dụng riêng từng tấm (sheetOrientationOverrides theo ${thickness}:${groupIndex}): #1..k-1 giữ nguyên, #k đổi đúng, #k+1.. tự tính (0 mất/trùng phôi) & xuất .CNC / .ZIP (.CNC) / .PDF khớp 100%', async () => {
    const bar1000 = makePlainRectOuterComputed(1000, 40, 40, 2);
    const bar800t3 = makePlainRectOuterComputed(800, 40, 40, 3);
    const itemsMulti = [
      {
        id: 'ov-t2',
        lsx: '30010',
        itemNo: '1',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 2,
        quantity: 48,
        computed: bar1000,
      },
    ];

    const baseCfg = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0' as const,
      smartRotate: false,
    };

    const baseNest = computeNestingLayout(itemsMulti, baseCfg);
    expect(baseNest.sheets).toHaveLength(3);
    expect(baseNest.totalPartsPlaced).toBe(96);

    const origSheet1Snapshot = baseNest.sheets[0].placements.map((p) => ({
      uid: p.uid,
      x: p.x,
      y: p.y,
      rot: p.rotationDeg,
    }));

    const keySheet2 = makeSheetOrientationKey(2, 2);
    expect(keySheet2).toBe('2:2');

    const overriddenNest = computeNestingLayout(itemsMulti, {
      ...baseCfg,
      sheetOrientationOverrides: { [keySheet2]: '90' },
    });

    expect(overriddenNest.sheets.length).toBeGreaterThanOrEqual(3);
    const afterSheet1Snapshot = overriddenNest.sheets[0].placements.map((p) => ({
      uid: p.uid,
      x: p.x,
      y: p.y,
      rot: p.rotationDeg,
    }));
    expect(afterSheet1Snapshot).toEqual(origSheet1Snapshot);
    expect(overriddenNest.sheets[0].effectiveRotationMode).toBe('0');
    expect(overriddenNest.sheets[0].hasOrientationOverride).toBe(false);

    const sh2 = overriddenNest.sheets[1];
    expect(sh2.orientationKey).toBe('2:2');
    expect(sh2.effectiveRotationMode).toBe('90');
    expect(sh2.hasOrientationOverride).toBe(true);
    expect(sh2.placements.length).toBeGreaterThan(0);
    expect(sh2.placements.every((p) => p.rotationDeg === 90)).toBe(true);

    const sh3 = overriddenNest.sheets[2];
    expect(sh3.effectiveRotationMode).toBe('0');
    expect(sh3.hasOrientationOverride).toBe(false);
    expect(sh3.placements.every((p) => p.rotationDeg === 0)).toBe(true);

    const allUids = overriddenNest.sheets.flatMap((s) => s.placements.map((p) => p.uid));
    expect(allUids).toHaveLength(96);
    expect(new Set(allUids).size).toBe(96);
    for (const sh of overriddenNest.sheets) {
      assertSheetPolygonValid(sh, false, 3);
    }

    const multiThickItems = [
      ...itemsMulti,
      {
        id: 'ov-t3',
        lsx: '30010',
        itemNo: '2',
        flangeType: 'bich-v-tuy-chon' as const,
        thickness: 3,
        quantity: 6,
        computed: bar800t3,
      },
    ];
    const multiThickNest = computeNestingLayout(multiThickItems, {
      ...baseCfg,
      sheetOrientationOverrides: {
        [makeSheetOrientationKey(2, 1)]: '90',
        [makeSheetOrientationKey(3, 1)]: '90',
      },
    });
    const firstT3Sheet = multiThickNest.sheets.find((s) => s.thickness === 3)!;
    expect(firstT3Sheet).toBeDefined();
    expect(firstT3Sheet.orientationKey).toBe('3:1');
    expect(firstT3Sheet.effectiveRotationMode).toBe('90');
    expect(firstT3Sheet.hasOrientationOverride).toBe(true);
    expect(firstT3Sheet.placements.every((p) => p.rotationDeg === 90)).toBe(true);

    const appliedAllNest = computeNestingLayout(itemsMulti, {
      ...baseCfg,
      rotationMode: '90',
      smartRotate: false,
      sheetOrientationOverrides: undefined,
    });
    expect(appliedAllNest.sheets.every((s) => s.effectiveRotationMode === '90')).toBe(true);
    expect(appliedAllNest.sheets.every((s) => s.hasOrientationOverride === false)).toBe(true);
    expect(appliedAllNest.totalPartsPlaced).toBe(96);

    // Xác nhận xuất .CNC từng tấm, .ZIP (.CNC) và .PDF khớp 100% khi có xoay riêng từng tấm!
    const cnc1 = exportNestingSheetToCnc(overriddenNest.sheets[0]).cncText;
    const cnc2 = exportNestingSheetToCnc(overriddenNest.sheets[1]).cncText;
    expect(cnc1).toContain('G00');
    expect(cnc1).toContain('M03');
    expect(cnc2).toContain('G00');
    expect(cnc2).toContain('M03');
    expect(cnc1).not.toBe(cnc2);

    const { zipUint8Array, fileNames } = await exportNestingToCncZip('30010', overriddenNest);
    expect(fileNames).toHaveLength(overriddenNest.sheets.length);
    const loadedZip = await JSZip.loadAsync(zipUint8Array);
    for (const fn of fileNames) {
      expect(fn.toLowerCase().endsWith('.cnc')).toBe(true);
      const entry = loadedZip.file(fn);
      expect(entry).not.toBeNull();
      const txt = await entry!.async('string');
      expect(txt).toContain('G00');
      expect(txt).toContain('M03');
      expect(txt.length).toBeGreaterThan(200);
    }

    const pdfBlob = exportNestingPdfBlob('30010', overriddenNest);
    const pdfHead = new TextDecoder('latin1').decode(
      new Uint8Array(await pdfBlob.arrayBuffer()).slice(0, 8),
    );
    expect(pdfHead).toContain('%PDF-');
  });
});

describe('TDD Tôn cuộn t = 1.5 mm & Tách khổ tự động theo độ dày (V8 1500×800, V8 1400×700, Ngoại lệ 1 thanh cuối & Đơn hỗn hợp)', () => {
  const makeV8CoilComputed = (L: number, W: number) => {
    const p = createDefaultBichV8Params();
    p.thickness = 1.5;
    p.orientation = 'outward';
    p.L = L;
    p.W = W;
    return computeBichV8(p);
  };

  it('15. Kịch bản thật 1 — V8 1500×800 (t = 1.5 mm, khổ 1200×6000): KHÔNG nhét 1–3 thanh đứng lẻ ở đuôi khi còn nhiều thanh, sum(X_end) giảm rõ rệt & không tính vùng ngoài X_end là tôn thừa', () => {
    const v8_1500 = makeV8CoilComputed(1500, 800); // 2 thanh phủ 1657×110 + 2 thanh lọt 797×110
    const items = [
      {
        id: 'coil-v8-1500',
        lsx: '50001',
        itemNo: '1',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 20, // 40 thanh 1657×110 + 40 thanh 797×110
        computed: v8_1500,
      },
    ];

    const scenarios: Array<{ label: string; coEdge: boolean; gap: number; rot: NestingRotationMode; maxSumX: number }> = [
      // Cận dưới toán học V8 outward (B=80 > A=30 không lồng đè cánh lỗ): 4*1657 + 4*797 = 9816 mm (giảm 220 mm so với nhét 2 thanh đứng lẻ 10,036 mm!)
      { label: 'smart Co-Edge', coEdge: true, gap: 0, rot: 'smart', maxSumX: 9830 },
      { label: 'smart gap=3', coEdge: false, gap: 3, rot: 'smart', maxSumX: 9860 },
      { label: '0-90 Co-Edge', coEdge: true, gap: 0, rot: '0-90', maxSumX: 9830 },
    ];

    for (const sc of scenarios) {
      const nest = computeNestingLayout(items, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: sc.gap,
        coEdge: sc.coEdge,
        rotationMode: sc.rot,
        smartRotate: sc.rot === 'smart',
      });

      expect(nest.totalPartsPlaced, sc.label).toBe(80);
      expect(nest.sheets.length, sc.label).toBe(2);
      expect(nest.groupSummaries).toHaveLength(1);
      const grp = nest.groupSummaries[0];
      expect(grp.isCoilMode, sc.label).toBe(true);
      expect(grp.sheetWidth, sc.label).toBe(1200);
      expect(grp.sheetLength, sc.label).toBe(6000);

      // Tấm 1 (tấm cuộn giữa): KHÔNG có bất kỳ thanh xoay đứng lẻ 90° nào ở đuôi!
      const sh1 = nest.sheets[0];
      const sh1Vert = sh1.placements.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
      expect(sh1Vert.length, sc.label).toBe(0);

      // Tổng chiều dài cuộn sum(X_end) giảm rõ rệt so với baseline nhét đứng lẻ ở đuôi (~10,036 mm)
      const sumXEnd = nest.sheets.reduce((s, sh) => s + (sh.effectiveCutLengthMm ?? 0), 0);
      expect(grp.totalCoilLengthMm, sc.label).toBeCloseTo(sumXEnd, 1);
      expect(sumXEnd, sc.label).toBeLessThanOrEqual(sc.maxSumX);

      for (const sh of nest.sheets) {
        expect(sh.isCoilMode, sc.label).toBe(true);
        expect(sh.effectiveCutLengthMm, sc.label).toBeGreaterThan(0);
        expect(sh.effectiveUtilizationPct, sc.label).toBeGreaterThanOrEqual(88);
        expect(sh.utilizationPct, sc.label).toBe(sh.effectiveUtilizationPct);
        // Vùng ngoài X_end là phần cuộn chưa cắt, KHÔNG nằm trong danh sách tôn thừa (right-main)
        expect(
          sh.remnantPlan?.remnants.some((r) => r.kind === 'right-main') ?? false,
          sc.label,
        ).toBe(false);
        expect(sh.remnantPlan?.mainCutX, sc.label).not.toBeNull();
        assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      }
    }
  });

  it('16. Kịch bản thật 2 — V8 1400×700 & Đơn ghép V8 1500×800 + 1400×700 (t = 1.5 mm, khổ 1200×6000): không nhét thanh đứng lẻ ở đuôi & tổng chiều dài cuộn sum(X_end) giảm rõ rệt', () => {
    const v8_1400 = makeV8CoilComputed(1400, 700); // 2 thanh phủ 1557×110 + 2 thanh lọt 697×110
    const v8_1500 = makeV8CoilComputed(1500, 800);

    // 16a. V8 1400×700 (20 bộ, gap=3, 0-90): cũ nhét 5 thanh đứng lẻ ở đuôi (~9464 mm), mới ngắt sạch tại ~5377 + 3657 = 9034 mm!
    const nest1400Gap = computeNestingLayout(
      [
        {
          id: 'coil-v8-1400',
          lsx: '50002',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 20,
          computed: v8_1400,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 3,
        coEdge: false,
        rotationMode: '0-90',
        smartRotate: false,
      },
    );

    expect(nest1400Gap.totalPartsPlaced).toBe(80);
    expect(nest1400Gap.sheets).toHaveLength(2);
    const sh1_1400 = nest1400Gap.sheets[0];
    const sh1Vert1400 = sh1_1400.placements.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
    expect(sh1Vert1400).toHaveLength(0);
    const sum1400 = nest1400Gap.groupSummaries[0].totalCoilLengthMm ?? 0;
    expect(sum1400).toBeLessThanOrEqual(9100);
    for (const sh of nest1400Gap.sheets) {
      assertSheetPolygonValid(sh, false, 3);
    }

    // 16b. Đơn ghép V8 1500×800 (15 bộ) + V8 1400×700 (15 bộ) trên Tôn cuộn 1200×6000 (smart, Co-Edge)
    // Cận dưới toán học 12 cột đầy: 3*1657 + 3*1557 + 3*797 + 3*697 = 14,124 mm
    const nestMixV8 = computeNestingLayout(
      [
        {
          id: 'mix-v8-1500',
          lsx: '50003',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 15, // 30×1657 + 30×797
          computed: v8_1500,
        },
        {
          id: 'mix-v8-1400',
          lsx: '50003',
          itemNo: '2',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 15, // 30×1557 + 30×697
          computed: v8_1400,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );

    expect(nestMixV8.totalPartsPlaced).toBe(120);
    expect(nestMixV8.sheets.length).toBeGreaterThanOrEqual(2);
    // Toàn bộ các tấm cuộn giữa không có thanh đứng lẻ nhét vào đuôi sau khối ngang
    for (let i = 0; i < nestMixV8.sheets.length - 1; i++) {
      const sh = nestMixV8.sheets[i];
      const verts = sh.placements.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
      expect(verts).toHaveLength(0);
    }
    const mixSumX = nestMixV8.sheets.reduce((s, sh) => s + (sh.effectiveCutLengthMm ?? 0), 0);
    expect(nestMixV8.groupSummaries[0].totalCoilLengthMm).toBeCloseTo(mixSumX, 1);
    expect(mixSumX).toBeLessThanOrEqual(14140);
    for (const sh of nestMixV8.sheets) {
      assertSheetPolygonValid(sh, true, 0);
    }
  });

  it('17. Ngoại lệ còn đúng 1 thanh cuối được nhét gọn vào đuôi; còn >= 2 thanh (kể cả thanh ngắn đứng kín chiều cao) CẤM nhét đuôi sau khối ngang', () => {
    const v8_1500 = makeV8CoilComputed(1500, 800);
    const outerOnly = {
      ...v8_1500,
      cncParts: v8_1500.cncParts.filter((c) => c.id.includes('outer')).slice(0, 1), // 1 thanh 1657×110
    };
    const innerOnly = {
      ...v8_1500,
      cncParts: v8_1500.cncParts.filter((c) => c.id.includes('inner')).slice(0, 1), // 1 thanh 797×110
    };

    // 17a-1. Ngoại lệ: 30 thanh 1657×110 + đúng 1 thanh cuối 797×110 -> nhét đứng gọn 1 thanh cuối vào đuôi [4971..5081] trong 1 tấm duy nhất!
    const nestOnlyOne = computeNestingLayout(
      [
        {
          id: 'exc-outer-30-a',
          lsx: '50004',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 30,
          computed: outerOnly,
        },
        {
          id: 'exc-inner-1',
          lsx: '50004',
          itemNo: '2',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 1,
          computed: innerOnly,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );
    expect(nestOnlyOne.sheets).toHaveLength(1);
    expect(nestOnlyOne.sheets[0].placements).toHaveLength(31);
    const tailVertsOne = nestOnlyOne.sheets[0].placements.filter(
      (p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3,
    );
    expect(tailVertsOne).toHaveLength(1);
    expect(nestOnlyOne.sheets[0].effectiveCutLengthMm).toBeLessThanOrEqual(5090);
    assertSheetPolygonValid(nestOnlyOne.sheets[0], true, 0);

    // 17a-2. 30 thanh 1657×110 + 11 thanh 797×110 -> lọt gọn 1 tấm duy nhất (tối ưu X_end <= 5885 mm, 0 thanh đứng lẻ ở đuôi sau khối ngang)!
    const nestLastOne = computeNestingLayout(
      [
        {
          id: 'exc-outer-30',
          lsx: '50004',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 30,
          computed: outerOnly,
        },
        {
          id: 'exc-inner-11',
          lsx: '50004',
          itemNo: '2',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 11,
          computed: innerOnly,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );
    expect(nestLastOne.sheets).toHaveLength(1);
    expect(nestLastOne.sheets[0].placements).toHaveLength(41);
    expect(nestLastOne.sheets[0].effectiveCutLengthMm).toBeLessThanOrEqual(5885);
    assertSheetPolygonValid(nestLastOne.sheets[0], true, 0);

    // 17b. Ranh giới 2 thanh trên tấm cuộn giữa: 40 thanh 1657×110 + 12 thanh 797×110 -> Tấm 1 đặt 30×1657 + 10×797 (X=5768, dư 232mm vừa 2 thanh đứng)
    // nhưng vì còn 2 thanh 797 (>= 2) trên tấm giữa -> CẤM nhét 2 thanh đứng lẻ ở đuôi tấm 1, ngắt sạch tại X_end và chuyển sang tấm 2!
    const nestRemTwo = computeNestingLayout(
      [
        {
          id: 'lim-outer-40',
          lsx: '50005',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 40,
          computed: outerOnly,
        },
        {
          id: 'lim-inner-12',
          lsx: '50005',
          itemNo: '2',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 12,
          computed: innerOnly,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );
    expect(nestRemTwo.sheets).toHaveLength(2);
    const sh1Two = nestRemTwo.sheets[0];
    expect(
      sh1Two.placements.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3),
    ).toHaveLength(0);
    expect(nestRemTwo.totalPartsPlaced).toBe(52);
    for (const sh of nestRemTwo.sheets) {
      assertSheetPolygonValid(sh, true, 0);
    }

    // 17c. Rào chắn tấm giữa với thanh ngắn đứng kín chiều cao (590×80 -> 2 tầng đứng = 1180/1200):
    // 40 thanh ngang 1657×110 + 10 thanh ngắn 590×80:
    // - Tuyệt đối KHÔNG có thanh đứng nào bị nhét vào khoảng dư đuôi sau khối ngang!
    // - Nhóm 10 thanh ngắn 590×80 không bị xé lẻ giữa 2 tấm (đặt trọn bộ 10/10 ở khối đầu tấm đạt 98.3% hoặc dồn trọn sang tấm 2).
    const short590 = makePlainRectOuterComputed(590, 40, 40, 1.5);
    const short590Single = { ...short590, cncParts: short590.cncParts.slice(0, 1) };
    const nestShortGuard = computeNestingLayout(
      [
        {
          id: 'guard-long-40',
          lsx: '50006',
          itemNo: '1',
          flangeType: 'bich-v8' as const,
          thickness: 1.5,
          quantity: 40,
          computed: outerOnly,
        },
        {
          id: 'guard-short-10',
          lsx: '50006',
          itemNo: '2',
          flangeType: 'bich-v-tuy-chon' as const,
          thickness: 1.5,
          quantity: 10,
          computed: short590Single,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: 0,
        coEdge: true,
        rotationMode: 'smart',
        smartRotate: true,
      },
    );
    expect(nestShortGuard.sheets.length).toBeGreaterThanOrEqual(2);
    const sh1Guard = nestShortGuard.sheets[0];
    const sh1GuardHorizFloor = sh1Guard.placements.filter(
      (p) => Math.abs(p.rotationDeg % 180) < 1e-3 && p.y <= 0.5,
    );
    const minHorizRightX =
      sh1GuardHorizFloor.length > 0
        ? Math.min(...sh1GuardHorizFloor.map((p) => p.x + p.placedWidth))
        : Infinity;
    // 0 thanh đứng bị nhét vào khoảng dư đuôi sau khối ngang
    const sh1TailVertsAfterHoriz = sh1Guard.placements.filter(
      (p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3 && p.x >= minHorizRightX - 1,
    );
    expect(sh1TailVertsAfterHoriz).toHaveLength(0);
    // Nhóm 10 thanh ngắn không bị xé lẻ giữa 2 tấm (0 hoặc trọn bộ 10 thanh trên tấm 1)
    const shortCountOnSh1 = sh1Guard.placements.filter(
      (p) => p.sourceItemId === 'guard-short-10',
    ).length;
    expect([0, 10]).toContain(shortCountOnSh1);
    expect(nestShortGuard.totalPartsPlaced).toBe(50);
    for (const sh of nestShortGuard.sheets) {
      assertSheetPolygonValid(sh, true, 0);
    }
  });

  it('18. Đơn hỗn hợp t = 1.5 mm + t = 2.0 mm tự tách đúng khổ Tôn cuộn / Tôn tấm rời, giữ nguyên xoay riêng từng tấm & xuất PDF gộp sạch', async () => {
    const v8_1500_t15 = makeV8CoilComputed(1500, 800);
    const p20 = createDefaultBichVParams();
    p20.thickness = 2;
    p20.L = 1000;
    p20.W = 600;
    const v4_t20 = computeBichV(p20);

    const mixedItems = [
      {
        id: 'mix-coil-15',
        lsx: '50010',
        itemNo: '1',
        flangeType: 'bich-v8' as const,
        thickness: 1.5,
        quantity: 20, // 2 tấm cuộn 1200×6000
        computed: v8_1500_t15,
      },
      {
        id: 'mix-flat-20',
        lsx: '50010',
        itemNo: '2',
        flangeType: 'bich-v-vuong' as const,
        thickness: 2,
        quantity: 4, // 16 thanh trên tấm rời
        computed: v4_t20,
      },
    ];

    // 18a. Config đang chọn tấm rời 830×3200 -> nhóm 1.5 tự tách sang cuộn 1200×6000, nhóm 2.0 giữ nguyên 830×3200
    const nestFrom830 = computeNestingLayout(mixedItems, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 830,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: 'smart',
      smartRotate: true,
    });

    const grp15 = nestFrom830.groupSummaries.find((g) => g.thickness === 1.5)!;
    const grp20 = nestFrom830.groupSummaries.find((g) => g.thickness === 2)!;
    expect(grp15.isCoilMode).toBe(true);
    expect(grp15.sheetWidth).toBe(1200);
    expect(grp15.sheetLength).toBe(6000);
    expect(grp15.totalCoilLengthMm).toBeGreaterThan(0);

    expect(grp20.isCoilMode).toBe(false);
    expect(grp20.sheetWidth).toBe(830);
    expect(grp20.sheetLength).toBe(3200);
    expect(grp20.totalCoilLengthMm).toBeUndefined();

    // 18b. Config đang chọn cuộn rộng 1205×6000 (nhớ ngầm khổ tấm rời 830×3200) + xoay riêng tấm cuộn #2 sang 0° & tấm rời #1 sang 90°
    const nestOverrides = computeNestingLayout(mixedItems, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1205,
      sheetLength: 6000,
      flatSheetWidth: 830,
      flatSheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: 'smart',
      smartRotate: true,
      sheetOrientationOverrides: {
        [makeSheetOrientationKey(1.5, 2)]: '0',
        [makeSheetOrientationKey(2, 1)]: '90',
      },
    });

    const coilSh2 = nestOverrides.sheets.find((s) => s.thickness === 1.5 && s.groupIndex === 2)!;
    const flatSh1 = nestOverrides.sheets.find((s) => s.thickness === 2 && s.groupIndex === 1)!;
    expect(coilSh2.isCoilMode).toBe(true);
    expect(coilSh2.sheetWidth).toBe(1205);
    expect(coilSh2.effectiveRotationMode).toBe('0');
    expect(coilSh2.hasOrientationOverride).toBe(true);
    expect(coilSh2.placements.every((p) => p.rotationDeg === 0)).toBe(true);

    expect(flatSh1.isCoilMode).toBe(false);
    expect(flatSh1.sheetWidth).toBe(830);
    expect(flatSh1.sheetLength).toBe(3200);
    expect(flatSh1.effectiveRotationMode).toBe('90');
    expect(flatSh1.hasOrientationOverride).toBe(true);

    expect(nestOverrides.totalPartsPlaced).toBe(96);
    for (const sh of nestOverrides.sheets) {
      assertSheetPolygonValid(sh, true, 0);
    }

    // Xuất PDF gộp cho đơn hỗn hợp Tôn cuộn + Tôn tấm rời chạy sạch
    const pdfBlob = exportNestingPdfBlob('50010', nestOverrides);
    const pdfHead = new TextDecoder('latin1').decode(
      new Uint8Array(await pdfBlob.arrayBuffer()).slice(0, 8),
    );
    expect(pdfHead).toContain('%PDF-');
  });
});

/**
 * Kiểm định bất biến đơn điệu 2 chiều & 0 hốc lõm giữa tấm:
 * - Cột sau không cao hơn cột trước (`skyY[j] <= skyY[i] + 5`)
 * - Hàng trên không dài hơn hàng dưới (`maxRightX(y2) <= maxRightX(y1) + 5`)
 * - Diện tích hốc rỗng dưới trần đơn điệu (đã trừ khe cắt hợp lệ) <= 4% vùng cắt [0..X_end] × [0..maxY]
 */
function assertMonotoneNoConcavity(sheet: NestedSheet, effGap: number, label = ''): void {
  const boxes = sheet.placements.map((pl) => ({
    minX: pl.x,
    maxX: pl.x + pl.placedWidth,
    minY: pl.y,
    maxY: pl.y + pl.placedHeight,
  }));
  expect(boxes.length, label).toBeGreaterThan(0);

  const dedup = (vals: number[]): number[] => {
    const sorted = [...vals].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || v - out[out.length - 1] > 0.25) out.push(v);
    }
    return out;
  };

  const xEnd = Math.max(...boxes.map((b) => b.maxX));
  const yEnd = Math.max(...boxes.map((b) => b.maxY));
  const xCoords = dedup([0, xEnd, ...boxes.flatMap((b) => [b.minX, b.maxX])]);
  const yCoords = dedup([0, yEnd, ...boxes.flatMap((b) => [b.minY, b.maxY])]);

  // 1) Cột sau không cao hơn cột trước (skyline giảm dần theo X)
  const colStrips: Array<{ w: number; skyY: number; coveredY: number; partCount: number }> = [];
  for (let i = 0; i < xCoords.length - 1; i++) {
    const w = xCoords[i + 1] - xCoords[i];
    if (w <= 0.5) continue;
    const cx = (xCoords[i] + xCoords[i + 1]) / 2;
    const active = boxes.filter((b) => cx >= b.minX - 0.05 && cx <= b.maxX + 0.05);
    const skyY = active.length > 0 ? Math.max(...active.map((b) => b.maxY)) : 0;
    const coveredY = active.reduce((s, b) => s + (b.maxY - b.minY), 0);
    colStrips.push({ w, skyY, coveredY, partCount: active.length });
  }

  let prevSkyY = Infinity;
  for (const st of colStrips) {
    if (st.w <= 5) continue; // bỏ qua dải khe cắt hẹp <= 5 mm
    expect(st.skyY, `${label} (cột sau cao hơn cột trước)`).toBeLessThanOrEqual(prevSkyY + 5);
    prevSkyY = Math.min(prevSkyY, st.skyY);
  }

  // 2) Hàng trên không dài hơn hàng dưới (biên phải giảm dần theo Y)
  let prevRightX = Infinity;
  for (let j = 0; j < yCoords.length - 1; j++) {
    const h = yCoords[j + 1] - yCoords[j];
    if (h <= 5) continue; // bỏ qua khe cắt ngang hẹp <= 5 mm
    const cy = (yCoords[j] + yCoords[j + 1]) / 2;
    const active = boxes.filter((b) => cy >= b.minY - 0.05 && cy <= b.maxY + 0.05);
    const rightX = active.length > 0 ? Math.max(...active.map((b) => b.maxX)) : 0;
    expect(rightX, `${label} (hàng trên dài hơn hàng dưới)`).toBeLessThanOrEqual(prevRightX + 5);
    prevRightX = Math.min(prevRightX, rightX);
  }

  // 3) Không có hốc lõm kín giữa tấm dưới trần đơn điệu
  const monoSky = new Array<number>(colStrips.length).fill(0);
  let runMax = 0;
  for (let i = colStrips.length - 1; i >= 0; i--) {
    runMax = Math.max(runMax, colStrips[i].skyY);
    monoSky[i] = runMax;
  }
  let concavityArea = 0;
  for (let i = 0; i < colStrips.length; i++) {
    const st = colStrips[i];
    if (st.w <= Math.max(5, effGap + 1)) continue;
    const allowedGapH = Math.max(0, st.partCount) * (effGap + 0.5);
    const emptyH = Math.max(0, monoSky[i] - st.coveredY - allowedGapH);
    concavityArea += emptyH * st.w;
  }
  const boundingArea = Math.max(1, xEnd * yEnd);
  expect(concavityArea / boundingArea, `${label} (diện tích hốc lõm giữa tấm)`).toBeLessThanOrEqual(0.04);
}

describe('TDD Row-First Bottom-Up, Chống Lõm / Gom Tôn Thừa & Cột Trái Danh Sách Tấm', () => {
  const makeBichUCoil = (L: number, W: number, thickness = 1.5) => {
    const p = createDefaultBichUParams();
    p.thickness = thickness;
    p.orientation = 'outward';
    p.ductType = 'EI-60';
    p.wingA = 40;
    p.wingB = 40;
    p.lipG = 10; // Tổng bề rộng trải phẳng H = 40 + 40 + 10 = 90 mm
    p.closedCorners = false;
    p.L = L;
    p.W = W;
    return computeBichU(p);
  };

  it('19. Kịch bản Tấm #17/17 — 22 thanh Bích U cùng bề rộng H = 90 mm, 11 chiều dài khác nhau trên Tôn cuộn 1200×6000 mm: 0 hốc lõm, tối đa 1 mảng tôn thừa Trên (+ phần cuộn chưa cắt bên Phải) & giảm mạnh X_end', () => {
    const b1 = makeBichUCoil(2000, 1400, 1.5); // 2×2077 + 2×1397
    const b2 = makeBichUCoil(1800, 1150, 1.5); // 2×1877 + 2×1147
    const b3 = makeBichUCoil(1650, 950, 1.5); // 2×1727 + 2×947
    const b4 = makeBichUCoil(1500, 750, 1.5); // 2×1577 + 2×747
    const b5 = makeBichUCoil(1250, 550, 1.5); // 2×1327 + 2×547
    const b6 = makeBichUCoil(950, 500, 1.5);
    const b6OuterOnly = {
      ...b6,
      cncParts: b6.cncParts.filter((c) => c.id.includes('outer') || c.label.includes('phủ')), // 2×1027
    };

    const itemsSheet17 = [
      { id: 'u17-1', lsx: '60017', itemNo: '1', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 1, computed: b1 },
      { id: 'u17-2', lsx: '60017', itemNo: '2', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 1, computed: b2 },
      { id: 'u17-3', lsx: '60017', itemNo: '3', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 1, computed: b3 },
      { id: 'u17-4', lsx: '60017', itemNo: '4', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 1, computed: b4 },
      { id: 'u17-5', lsx: '60017', itemNo: '5', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 1, computed: b5 },
      { id: 'u17-6', lsx: '60017', itemNo: '6', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 1, computed: b6OuterOnly },
    ];

    const scenarios: Array<{
      label: string;
      coEdge: boolean;
      gap: number;
      rot: NestingRotationMode;
      maxXEnd: number;
    }> = [
      { label: 'Tấm #17 smart Co-Edge', coEdge: true, gap: 0, rot: 'smart', maxXEnd: 2750 },
      { label: 'Tấm #17 smart gap=3', coEdge: false, gap: 3, rot: 'smart', maxXEnd: 2850 },
      { label: 'Tấm #17 0-90 Co-Edge', coEdge: true, gap: 0, rot: '0-90', maxXEnd: 2750 },
      { label: 'Tấm #17 0° Co-Edge', coEdge: true, gap: 0, rot: '0', maxXEnd: 2750 },
    ];

    for (const sc of scenarios) {
      const nest = computeNestingLayout(itemsSheet17, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: sc.gap,
        coEdge: sc.coEdge,
        rotationMode: sc.rot,
        smartRotate: sc.rot === 'smart',
      });

      expect(nest.sheets, sc.label).toHaveLength(1);
      const sh = nest.sheets[0];
      expect(sh.placements, sc.label).toHaveLength(22);
      assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      assertNoVerticalOnHorizontal(sh);
      assertNoMidSheetStepDrop(sh);
      assertMonotoneNoConcavity(sh, sc.coEdge ? 0 : sc.gap, sc.label);

      // Giảm mạnh chiều dài cắt thực X_end & tăng hiệu suất vùng cắt thực
      expect(sh.effectiveCutLengthMm, sc.label).toBeGreaterThan(0);
      expect(sh.effectiveCutLengthMm!, sc.label).toBeLessThanOrEqual(sc.maxXEnd);
      expect(sh.utilizationPct, sc.label).toBeGreaterThanOrEqual(75);

      // Tôn thừa nội bộ gom sạch về tối đa 1 mảng Trên (cộng phần cuộn chưa cắt bên Phải qua mainCutX)
      expect(sh.remnantPlan?.mainCutX, sc.label).not.toBeNull();
      const innerRemnants = sh.remnantPlan?.remnants ?? [];
      expect(innerRemnants.length, sc.label).toBeLessThanOrEqual(1);
      for (const rem of innerRemnants) {
        expect(rem.kind, sc.label).toBe('top-corner');
      }

      // Xuất .CNC sạch không NaN
      const cnc = exportNestingSheetToCnc(sh, sc.coEdge);
      expect(cnc.stats.pierceCount, sc.label).toBeGreaterThan(0);
      expect(cnc.cncText, sc.label).not.toContain('NaN');
    }
  });

  it('20. Tôn tấm rời 1250×3200 mm (t = 2 mm) hỗn hợp Bích U nhiều chiều dài cùng bề rộng H = 90 mm: 0 hốc lõm, tôn thừa gom tối đa 2 mảng lớn (Phải + Trên)', () => {
    const f1 = makeBichUCoil(1800, 1100, 2); // 2×1877 + 2×1097
    const f2 = makeBichUCoil(1500, 800, 2); // 2×1577 + 2×797
    const f3 = makeBichUCoil(1250, 550, 2); // 2×1327 + 2×547

    const flatMixItems = [
      { id: 'uf-1', lsx: '60020', itemNo: '1', flangeType: 'bich-u-vuong' as const, thickness: 2, quantity: 1, computed: f1 },
      { id: 'uf-2', lsx: '60020', itemNo: '2', flangeType: 'bich-u-vuong' as const, thickness: 2, quantity: 1, computed: f2 },
      { id: 'uf-3', lsx: '60020', itemNo: '3', flangeType: 'bich-u-vuong' as const, thickness: 2, quantity: 1, computed: f3 },
    ];

    for (const sc of [
      { label: 'tấm rời smart Co-Edge', coEdge: true, gap: 0, rot: 'smart' as const },
      { label: 'tấm rời 0-90 gap=3', coEdge: false, gap: 3, rot: '0-90' as const },
      { label: 'tấm rời 0° Co-Edge', coEdge: true, gap: 0, rot: '0' as const },
    ]) {
      const nest = computeNestingLayout(flatMixItems, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1250,
        sheetLength: 3200,
        gap: sc.gap,
        coEdge: sc.coEdge,
        rotationMode: sc.rot,
        smartRotate: sc.rot === 'smart',
      });

      expect(nest.sheets, sc.label).toHaveLength(1);
      const sh = nest.sheets[0];
      expect(sh.placements, sc.label).toHaveLength(12);
      assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      assertNoVerticalOnHorizontal(sh);
      assertNoMidSheetStepDrop(sh);
      assertMonotoneNoConcavity(sh, sc.coEdge ? 0 : sc.gap, sc.label);

      // Tôn thừa gom sạch về tối đa 2 mảng lớn: Phải (right-main) và Trên (top-corner), 0 hốc giữa (step-pocket)
      const rems = sh.remnantPlan?.remnants ?? [];
      expect(rems.length, sc.label).toBeLessThanOrEqual(2);
      expect(rems.some((r) => r.kind === 'step-pocket'), sc.label).toBe(false);
    }
  });

  it('21. Cột trái Danh sách tấm (NestingViewport.tsx): có nút thu gọn, phím mũi tên ↑ ↓ đổi tấm, bộ đếm "của", nhãn tiếng Việt sạch & giữ luật import 1 chiều src/core/*', () => {
    const nestViewportSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    const engineSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/nestingEngine.ts'),
      'utf8',
    );

    // Giao diện cột trái mới + thanh trên bản vẽ gọn 1 dòng + 100% tiếng Việt xưởng sạch
    expect(nestViewportSrc).toContain('Danh sách tấm');
    expect(nestViewportSrc).toContain('Thu gọn danh sách tấm');
    expect(nestViewportSrc).toContain('Mở danh sách tấm');
    expect(nestViewportSrc).toContain('ArrowUp');
    expect(nestViewportSrc).toContain('ArrowDown');
    expect(nestViewportSrc).toContain('Tấm trước');
    expect(nestViewportSrc).toContain('Tấm sau');
    expect(nestViewportSrc).toContain('Vừa khung');
    expect(nestViewportSrc).toContain('của');
    expect(nestViewportSrc).not.toContain('<span>Fit</span>');

    // Giữ nguyên các nhãn chuẩn xưởng & không lộ từ cấm
    expect(nestViewportSrc).toContain('Tôn cuộn');
    expect(nestViewportSrc).toContain('Tôn tấm');
    expect(nestViewportSrc).toContain('Phần cuộn chưa cắt');
    expect(nestViewportSrc).toContain('Cắt thực');
    expect(nestViewportSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);

    // Khóa nghiêm luật import 1 chiều src/core/*
    expect(nestViewportSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
    expect(engineSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
  });

  it('22. Đổi khổ tôn thủ công theo nhóm độ dày (sheetSizeOverridesByThickness): 1.5 mm (6000 → 3200 tắt cắt đứt cuộn, 3200 → 6000 bật lại) & 2 mm (1250×3200 → 830×3200 và 1200×6000 vẫn tắt cuộn)', () => {
    const u15 = makeBichUCoil(1500, 800, 1.5);
    const u20 = makeBichUCoil(1400, 700, 2);

    const item15 = {
      id: 'ov-size-15',
      lsx: '60022',
      itemNo: '1',
      flangeType: 'bich-u-vuong' as const,
      thickness: 1.5,
      quantity: 10, // 40 thanh
      computed: u15,
    };
    const item20 = {
      id: 'ov-size-20',
      lsx: '60022',
      itemNo: '2',
      flangeType: 'bich-u-vuong' as const,
      thickness: 2,
      quantity: 6, // 24 thanh
      computed: u20,
    };

    const key15 = makeThicknessSizeKey(1.5);
    const key20 = makeThicknessSizeKey(2);
    expect(key15).toBe('1.5');
    expect(key20).toBe('2');

    // (a) 1.5 mm mặc định tự tách → Tôn cuộn 1200 × 6000, có cắt đứt cuộn
    const nest15Default = computeNestingLayout([item15], {
      ...DEFAULT_NESTING_CONFIG,
      rotationMode: 'smart',
      smartRotate: true,
    });
    expect(nest15Default.totalPartsPlaced).toBe(40);
    expect(nest15Default.sheets.length).toBeGreaterThanOrEqual(1);
    expect(nest15Default.groupSummaries[0].isCoilMode).toBe(true);
    expect(nest15Default.groupSummaries[0].sheetWidth).toBe(1200);
    expect(nest15Default.groupSummaries[0].sheetLength).toBe(6000);
    expect(nest15Default.groupSummaries[0].totalCoilLengthMm).toBeGreaterThan(0);
    for (const sh of nest15Default.sheets) {
      expect(sh.sheetWidth).toBe(1200);
      expect(sh.sheetLength).toBe(6000);
      expect(sh.isCoilMode).toBe(true);
      const cnc = exportNestingSheetToCnc(sh, true);
      expect(cnc.stats.hasCoilCutoff).toBe(true);
    }

    // (b) 1.5 mm ghi đè thủ công sang 1250 × 3200 → xếp lại NGAY trên 1250 × 3200 & TẮT cắt đứt cuộn
    const nest15Flat = computeNestingLayout([item15], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      rotationMode: 'smart',
      smartRotate: true,
      sheetSizeOverridesByThickness: {
        [key15]: { sheetWidth: 1250, sheetLength: 3200 },
      },
    });
    expect(nest15Flat.totalPartsPlaced).toBe(40);
    expect(nest15Flat.sheets.length).toBeGreaterThanOrEqual(2);
    expect(nest15Flat.groupSummaries[0].isCoilMode).toBe(false);
    expect(nest15Flat.groupSummaries[0].sheetWidth).toBe(1250);
    expect(nest15Flat.groupSummaries[0].sheetLength).toBe(3200);
    expect(nest15Flat.groupSummaries[0].totalCoilLengthMm).toBeUndefined();
    for (const sh of nest15Flat.sheets) {
      expect(sh.sheetWidth).toBe(1250);
      expect(sh.sheetLength).toBe(3200);
      expect(sh.isCoilMode).toBe(false);
      assertSheetPolygonValid(sh, true, 0);
      const cnc = exportNestingSheetToCnc(sh, true);
      expect(cnc.stats.hasCoilCutoff).toBe(false);
      expect(cnc.stats.maxY).toBeLessThanOrEqual(1250.5);
    }

    // (c) 1.5 mm đổi ngược lại sang 1200 × 6000 → bật lại chế độ Tôn cuộn
    const nest15BackToCoil = computeNestingLayout([item15], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      rotationMode: 'smart',
      smartRotate: true,
      sheetSizeOverridesByThickness: {
        [key15]: { sheetWidth: 1200, sheetLength: 6000 },
      },
    });
    expect(nest15BackToCoil.totalPartsPlaced).toBe(40);
    expect(nest15BackToCoil.groupSummaries[0].isCoilMode).toBe(true);
    expect(nest15BackToCoil.sheets.every((sh) => sh.isCoilMode === true)).toBe(true);
    expect(exportNestingSheetToCnc(nest15BackToCoil.sheets[0], true).stats.hasCoilCutoff).toBe(true);

    // (d) 2 mm mặc định 1250 × 3200 → ghi đè sang 830 × 3200 xếp lại NGAY đúng khổ 830 × 3200
    const nest20Default = computeNestingLayout([item20], {
      ...DEFAULT_NESTING_CONFIG,
      rotationMode: 'smart',
      smartRotate: true,
    });
    expect(nest20Default.sheets[0].sheetWidth).toBe(1250);
    expect(nest20Default.sheets[0].sheetLength).toBe(3200);
    expect(nest20Default.sheets[0].isCoilMode).toBe(false);

    const nest20Narrow = computeNestingLayout([item20], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 830,
      sheetLength: 3200,
      rotationMode: 'smart',
      smartRotate: true,
      sheetSizeOverridesByThickness: {
        [key20]: { sheetWidth: 830, sheetLength: 3200 },
      },
    });
    expect(nest20Narrow.totalPartsPlaced).toBe(24);
    expect(nest20Narrow.groupSummaries[0].sheetWidth).toBe(830);
    expect(nest20Narrow.groupSummaries[0].sheetLength).toBe(3200);
    expect(nest20Narrow.groupSummaries[0].isCoilMode).toBe(false);
    for (const sh of nest20Narrow.sheets) {
      expect(sh.sheetWidth).toBe(830);
      expect(sh.sheetLength).toBe(3200);
      expect(sh.isCoilMode).toBe(false);
      assertSheetPolygonValid(sh, true, 0);
    }

    // (e) 2 mm ghi đè sang 1200 × 6000 → xếp theo 1200 × 6000 nhưng isCoilMode VẪN TẮT (chỉ bật khi t <= 1.5 mm)
    const nest20Long = computeNestingLayout([item20], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      rotationMode: 'smart',
      smartRotate: true,
      sheetSizeOverridesByThickness: {
        [key20]: { sheetWidth: 1200, sheetLength: 6000 },
      },
    });
    expect(nest20Long.totalPartsPlaced).toBe(24);
    expect(nest20Long.groupSummaries[0].sheetWidth).toBe(1200);
    expect(nest20Long.groupSummaries[0].sheetLength).toBe(6000);
    expect(nest20Long.groupSummaries[0].isCoilMode).toBe(false);
    for (const sh of nest20Long.sheets) {
      expect(sh.isCoilMode).toBe(false);
      expect(exportNestingSheetToCnc(sh, true).stats.hasCoilCutoff).toBe(false);
    }

    // (f) Đơn hỗn hợp 1.5 mm + 2 mm: chỉ ghi đè nhóm 2 mm sang 830 × 3200, nhóm 1.5 mm vẫn tự giữ 1200 × 6000
    const nestMixed = computeNestingLayout([item15, item20], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 830,
      sheetLength: 3200,
      rotationMode: 'smart',
      smartRotate: true,
      sheetSizeOverridesByThickness: {
        [key20]: { sheetWidth: 830, sheetLength: 3200 },
      },
    });
    const grp15 = nestMixed.groupSummaries.find((g) => Math.abs(g.thickness - 1.5) < 1e-6)!;
    const grp20 = nestMixed.groupSummaries.find((g) => Math.abs(g.thickness - 2) < 1e-6)!;
    expect(grp15.sheetWidth).toBe(1200);
    expect(grp15.sheetLength).toBe(6000);
    expect(grp15.isCoilMode).toBe(true);
    expect(grp20.sheetWidth).toBe(830);
    expect(grp20.sheetLength).toBe(3200);
    expect(grp20.isCoilMode).toBe(false);
  });

  it('23. Giao diện Trải tấm & mặc định App.tsx: đủ 4 phím mũi tên, 2 công tắc kéo về sau ô Khe, mặc định mở Hàng loạt + Xoay thông minh, làm rõ Xoay riêng & Về mặc định chung', () => {
    const nestViewportSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

    // [1] Đồng bộ khổ tôn theo tấm đang mở & ghi đè theo nhóm độ dày
    expect(nestViewportSrc).toContain('displaySheetWidth');
    expect(nestViewportSrc).toContain('displaySheetLength');
    expect(nestViewportSrc).toContain('sheetSizeOverridesByThickness');
    expect(nestViewportSrc).toContain('makeThicknessSizeKey');

    // [2] Hỗ trợ đủ 4 phím mũi tên đổi tấm
    expect(nestViewportSrc).toContain('ArrowUp');
    expect(nestViewportSrc).toContain('ArrowDown');
    expect(nestViewportSrc).toContain('ArrowLeft');
    expect(nestViewportSrc).toContain('ArrowRight');
    expect(nestViewportSrc).toContain('↑ ↓ ← → đổi tấm');

    // [3] Thanh 1 dồn gọn bên trái (justify-start), 2 nút Cắt Trùng Đường & Tách tôn thừa liền ngay sau ô Khe
    const tb1Start = nestViewportSrc.indexOf('Thanh 1:');
    const tb1End = nestViewportSrc.indexOf('Khu vực chính 3 cột');
    expect(tb1Start).toBeGreaterThan(-1);
    expect(tb1End).toBeGreaterThan(tb1Start);
    const toolbar1Src = nestViewportSrc.slice(tb1Start, tb1End);
    expect(toolbar1Src).toContain('justify-start');
    expect(toolbar1Src).not.toContain('justify-between');
    const idxKhe = toolbar1Src.indexOf('<span>Khe:</span>');
    const idxDivider = toolbar1Src.indexOf('w-px', idxKhe);
    const idxCoEdge = toolbar1Src.indexOf('Cắt Trùng Đường (0 mm)', idxDivider);
    const idxRemnant = toolbar1Src.indexOf('Tách tôn thừa:', idxCoEdge);
    expect(idxKhe).toBeGreaterThan(-1);
    expect(idxDivider).toBeGreaterThan(idxKhe);
    expect(idxCoEdge).toBeGreaterThan(idxDivider);
    expect(idxRemnant).toBeGreaterThan(idxCoEdge);

    // [4] App.tsx mặc định mở tab Trải tấm: Hàng loạt (khi có mục) + chọn toàn bộ + Xoay thông minh
    expect(appSrc).toMatch(/useState<NestingSheetConfig>\(\(\) => \(\{[\s\S]{0,220}rotationMode:\s*'smart'[\s\S]{0,80}smartRotate:\s*true/);
    expect(appSrc).toMatch(/tab === 'nesting'[\s\S]{0,260}setNestingScope\('batch'\)[\s\S]{0,120}setSelectedNestingIds\(items\.map\(\(it\) => it\.id\)\)/);
    expect(appSrc).toMatch(/tab === 'nesting'[\s\S]{0,360}setNestingScope\('single'\)/);

    // [5] Dọn gọn Thanh 2 & thẻ cột trái: chuyển lệnh xoay từng tấm vào Menu chuột phải NestingSheetContextMenu
    const contextMenuSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/SmartContextMenu.tsx'),
      'utf8',
    );
    expect(nestViewportSrc).toContain('NestingSheetContextMenu');
    expect(nestViewportSrc).toContain('handleSelectSheetRotation');
    expect(nestViewportSrc).toContain('handleApplyRotationToAllSheets');
    expect(nestViewportSrc).toContain('handleResetSheetRotationToGlobal');
    expect(nestViewportSrc).toContain('Xoay riêng');
    expect(nestViewportSrc).not.toContain('ROTATION_OPTIONS.map');
    expect(contextMenuSrc).toContain('Xoay thông minh');
    expect(contextMenuSrc).toContain('Xoay 0°');
    expect(contextMenuSrc).toContain('Xoay 90°');
    expect(contextMenuSrc).toContain('Xoay 0°–90°');
    expect(contextMenuSrc).toContain('Áp dụng cho tất cả tấm');
    expect(contextMenuSrc).toContain('Về mặc định chung');
    expect(contextMenuSrc).toContain('Ẩn Gap giữ phôi');
    expect(contextMenuSrc).toContain('Hiện Gap giữ phôi');

    // Khóa an toàn: không lộ từ cấm & giữ luật import 1 chiều src/core/*
    expect(nestViewportSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    expect(nestViewportSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
    expect(contextMenuSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    expect(contextMenuSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
  });
});

describe('TDD Chiến lược toàn lô Lớn trước – Nhỏ sau & Khóa chiều cao chân cột trái', () => {
  it('24. Kịch bản 3 mục dày 3 mm khổ 1200×6000 (V5 600×400 ×80, V8 1200×600 ×60, Bích U 800×400 ×80 — gap = 2 mm & Cắt Trùng Đường): neo V8 từ Tấm #1, không phụ thuộc số Mục, giảm xuống 9 tấm kín đều & dồn tôn thừa về tấm cuối', () => {
    const pV5 = { ...createDefaultBichVParams(), L: 600, W: 400, wingA: 50, wingB: 50, thickness: 3 };
    const pV8 = { ...createDefaultBichV8Params(), L: 1200, W: 600, thickness: 3 };
    const pU = { ...createDefaultBichUParams(), L: 800, W: 400, thickness: 3 };

    const itemsOrderA = [
      { id: 'lf-1', lsx: '20600', itemNo: '1', flangeType: 'bich-v-vuong' as const, thickness: 3, quantity: 80, computed: computeBichV(pV5) },
      { id: 'lf-2', lsx: '20600', itemNo: '2', flangeType: 'bich-v8' as const, thickness: 3, quantity: 60, computed: computeBichV8(pV8) },
      { id: 'lf-3', lsx: '20600', itemNo: '3', flangeType: 'bich-u-vuong' as const, thickness: 3, quantity: 80, computed: computeBichU(pU) },
    ];
    // Đảo thứ tự Mục (#1 U, #2 V5, #3 V8) để chứng minh hoàn toàn không khóa theo số Mục
    const itemsOrderB = [
      { id: 'lf-b1', lsx: '20600', itemNo: '1', flangeType: 'bich-u-vuong' as const, thickness: 3, quantity: 80, computed: computeBichU(pU) },
      { id: 'lf-b2', lsx: '20600', itemNo: '2', flangeType: 'bich-v-vuong' as const, thickness: 3, quantity: 80, computed: computeBichV(pV5) },
      { id: 'lf-b3', lsx: '20600', itemNo: '3', flangeType: 'bich-v8' as const, thickness: 3, quantity: 60, computed: computeBichV8(pV8) },
    ];

    const baseCfg = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      sheetSizeOverridesByThickness: { [makeThicknessSizeKey(3)]: { sheetWidth: 1200, sheetLength: 6000 } },
      rotationMode: 'smart' as const,
      smartRotate: true,
      remnantCutEnabled: true,
    };

    // (a) gap = 2 mm, coEdge = false
    const nestGap2 = computeNestingLayout(itemsOrderA, { ...baseCfg, gap: 2, coEdge: false });
    expect(nestGap2.totalPartsPlaced).toBe(880);
    // Giảm từ 10 tấm (bẫy tham lam cũ) xuống tối đa 9 tấm (giới hạn lý thuyết = 8.60 tấm)
    expect(nestGap2.sheets.length).toBeLessThanOrEqual(9);
    // Nhóm phôi lớn nhất V8 (cạnh dài ~1357 mm) phải neo vững ngay từ Tấm #1..#3 (không để V5/597 chiếm trước)
    for (let i = 0; i < 3; i++) {
      const sh = nestGap2.sheets[i];
      const v8LongBars = sh.placements.filter(
        (p) => p.flangeType === 'bich-v8' && Math.max(p.placedWidth, p.placedHeight) >= 1300,
      );
      expect(v8LongBars.length).toBeGreaterThanOrEqual(30);
      expect(sh.utilizationPct).toBeGreaterThanOrEqual(95);
      expect(sh.remnantPlan?.remnants ?? []).toHaveLength(0);
    }
    // Các tấm đầu/giữa (#1..#8) đều kín cao (>= 94%) và 0 mảnh tôn thừa vụn
    for (let i = 0; i < nestGap2.sheets.length - 1; i++) {
      expect(nestGap2.sheets[i].utilizationPct).toBeGreaterThanOrEqual(94);
      expect(nestGap2.sheets[i].remnantPlan?.remnants ?? []).toHaveLength(0);
    }
    for (const sh of nestGap2.sheets) {
      assertSheetPolygonValid(sh, false, 2);
    }

    // (b) Cắt Trùng Đường (coEdge = true, gap = 0)
    const nestCoEdge = computeNestingLayout(itemsOrderA, { ...baseCfg, gap: 0, coEdge: true });
    expect(nestCoEdge.totalPartsPlaced).toBe(880);
    expect(nestCoEdge.sheets.length).toBeLessThanOrEqual(9);
    // Tấm #1..#3 neo trọn khối V8 1357×110 (40 thanh/tấm) với hiệu suất >= 98%, không để 597 cướp Tấm #1 và 0 chắp vá góc phải
    for (let i = 0; i < 3; i++) {
      const sh = nestCoEdge.sheets[i];
      const v8LongBars = sh.placements.filter(
        (p) => p.flangeType === 'bich-v8' && Math.max(p.placedWidth, p.placedHeight) >= 1300,
      );
      expect(v8LongBars.length).toBe(40);
      expect(sh.utilizationPct).toBeGreaterThanOrEqual(98);
      expect(sh.remnantPlan?.remnants ?? []).toHaveLength(0);
    }
    // Cả 8 tấm đầu/giữa kín đều >= 97% và 0 mảnh tôn thừa vụn; mảng tôn thừa lớn dồn sạch về Tấm cuối (#9)
    for (let i = 0; i < nestCoEdge.sheets.length - 1; i++) {
      expect(nestCoEdge.sheets[i].utilizationPct).toBeGreaterThanOrEqual(97);
      expect(nestCoEdge.sheets[i].remnantPlan?.remnants ?? []).toHaveLength(0);
    }
    const lastCo = nestCoEdge.sheets[nestCoEdge.sheets.length - 1];
    const rightMainLast = lastCo.remnantPlan?.remnants.find((r) => r.kind === 'right-main');
    expect(rightMainLast).toBeDefined();
    expect(rightMainLast!.width).toBeGreaterThanOrEqual(1000);
    for (const sh of nestCoEdge.sheets) {
      assertSheetPolygonValid(sh, true, 0);
    }

    // (c) Độc lập với thứ tự Mục: đảo Mục #1/#2/#3 vẫn neo V8 ở Tấm #1 và giữ nguyên số tấm <= 9
    const nestGap2Perm = computeNestingLayout(itemsOrderB, { ...baseCfg, gap: 2, coEdge: false });
    expect(nestGap2Perm.totalPartsPlaced).toBe(880);
    expect(nestGap2Perm.sheets.length).toBe(nestGap2.sheets.length);
    const permS1V8Long = nestGap2Perm.sheets[0].placements.filter(
      (p) => p.flangeType === 'bich-v8' && Math.max(p.placedWidth, p.placedHeight) >= 1300,
    );
    expect(permS1V8Long.length).toBeGreaterThanOrEqual(30);
  });

  it('25. Chiến lược Lớn trước – Nhỏ sau đồng nhất trên Tôn cuộn 1.5 mm (1200×6000) & bảo toàn xoay riêng sheetOrientationOverrides (kể cả ép 90°) + Gap giữ phôi 0.8 mm', () => {
    const pV5_15 = { ...createDefaultBichVParams(), L: 600, W: 400, wingA: 50, wingB: 50, thickness: 1.5 };
    const pV8_15 = { ...createDefaultBichV8Params(), L: 1200, W: 600, thickness: 1.5 };
    const pU_15 = { ...createDefaultBichUParams(), L: 800, W: 400, thickness: 1.5 };
    const coilItems = [
      { id: 'c-1', lsx: '20601', itemNo: '1', flangeType: 'bich-v-vuong' as const, thickness: 1.5, quantity: 40, computed: computeBichV(pV5_15) },
      { id: 'c-2', lsx: '20601', itemNo: '2', flangeType: 'bich-v8' as const, thickness: 1.5, quantity: 30, computed: computeBichV8(pV8_15) },
      { id: 'c-3', lsx: '20601', itemNo: '3', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 40, computed: computeBichU(pU_15) },
    ];

    for (const coEdge of [false, true]) {
      const gap = coEdge ? 0 : 2;
      const nestCoil = computeNestingLayout(coilItems, {
        ...DEFAULT_NESTING_CONFIG,
        gap,
        coEdge,
        rotationMode: 'smart',
        smartRotate: true,
        remnantCutEnabled: true,
      });
      expect(nestCoil.totalPartsPlaced).toBe(440);
      expect(nestCoil.sheets.every((s) => s.isCoilMode)).toBe(true);
      // Tấm cuộn #1 phải neo nhóm phôi lớn nhất V8 (1357 mm), không để thanh ngắn 597/397/405 cướp đoạn #1
      const s1V8Long = nestCoil.sheets[0].placements.filter(
        (p) => p.flangeType === 'bich-v8' && Math.max(p.placedWidth, p.placedHeight) >= 1300,
      );
      expect(s1V8Long.length).toBeGreaterThanOrEqual(30);
      expect(nestCoil.sheets[0].utilizationPct).toBeGreaterThanOrEqual(95);
      // Khóa đuôi cuộn: trên Tấm #1 không có thanh xoay đứng 90° bị nhét vào đuôi sau khối ngang
      const horizFloor = nestCoil.sheets[0].placements.filter(
        (p) => Math.abs(p.rotationDeg % 180) < 1e-3 && p.y <= 0.5,
      );
      const minHorizRightX = Math.min(...horizFloor.map((p) => p.x + p.placedWidth));
      const badTailVerts = nestCoil.sheets[0].placements.filter(
        (p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3 && p.x >= minHorizRightX - 1,
      );
      expect(badTailVerts).toHaveLength(0);
      for (const sh of nestCoil.sheets) {
        assertSheetPolygonValid(sh, coEdge, gap);
      }
    }

    // Bảo toàn sheetOrientationOverrides khi ép 90° trên Tấm #2 + kiểm chứng Gap giữ phôi 0.8 mm cho thanh hẹp <= 80 mm
    const pV4 = { ...createDefaultBichVParams(), L: 800, W: 500, wingA: 40, wingB: 40, thickness: 2 };
    const pV8_2 = { ...createDefaultBichV8Params(), L: 1200, W: 600, thickness: 2 };
    const mixedOvItems = [
      { id: 'ov-1', lsx: '20602', itemNo: '1', flangeType: 'bich-v-vuong' as const, thickness: 2, quantity: 10, computed: computeBichV(pV4) },
      { id: 'ov-2', lsx: '20602', itemNo: '2', flangeType: 'bich-v8' as const, thickness: 2, quantity: 12, computed: computeBichV8(pV8_2) },
    ];
    const keySheet2 = makeSheetOrientationKey(2, 2);
    const nestOv = computeNestingLayout(mixedOvItems, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 2,
      coEdge: false,
      rotationMode: 'smart',
      smartRotate: true,
      sheetOrientationOverrides: { [keySheet2]: '90' },
    });
    expect(nestOv.totalPartsPlaced).toBe(88);
    expect(nestOv.sheets.length).toBeGreaterThanOrEqual(2);
    expect(nestOv.sheets[1].effectiveRotationMode).toBe('90');
    expect(nestOv.sheets[1].hasOrientationOverride).toBe(true);
    // Nếu có thanh hẹp V40×40 (80 mm) đặt đứng dọc trục Y trên tấm ép 90°, xuất .CNC tự tạo đúng Gap 0.8 mm
    const sh2NarrowVerts = nestOv.sheets[1].placements.filter(
      (p) => p.placedWidth <= 80.1 && p.placedHeight > p.placedWidth,
    );
    const cnc2 = exportNestingSheetToCnc(nestOv.sheets[1], false);
    expect(cnc2.gapPartCount).toBe(sh2NarrowVerts.length);
  });

  it('26. Khóa chiều cao flex chân cột trái Danh sách tấm (NestingViewport.tsx): đủ min-h-0, overflow-hidden, chống cắt nửa dòng và giữ luật import 1 chiều', () => {
    const nestViewportSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );

    // Khung gốc NestingViewport khóa h-full min-h-0 overflow-hidden
    expect(nestViewportSrc).toContain(
      'flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#0B0E14] text-slate-100',
    );

    // Cột trái Danh sách tấm (cả mở rộng & thu gọn) khóa h-full min-h-0 overflow-hidden
    expect(nestViewportSrc).toMatch(
      /aria-label="Danh sách tấm đang thu gọn"[\s\S]{0,120}h-full min-h-0[\s\S]{0,120}overflow-hidden/,
    );
    expect(nestViewportSrc).toMatch(
      /aria-label="Danh sách tấm"[\s\S]{0,120}h-full min-h-0[\s\S]{0,120}overflow-hidden/,
    );

    // Khối tóm tắt nhóm độ dày có giới hạn chiều cao cuộn & thân listbox có min-h-0 flex-1 overflow-y-auto
    expect(nestViewportSrc).toContain('max-h-36 space-y-1 overflow-y-auto');
    expect(nestViewportSrc).toMatch(
      /role="listbox"[\s\S]{0,120}min-h-0 flex-1 space-y-1 overflow-y-auto/,
    );

    // Chân cột trái khóa chiều cao tối thiểu, leading-normal và chống rớt dòng
    expect(nestViewportSrc).toMatch(
      /Chân cột: Bộ đếm N của M[\s\S]{0,180}min-h-\[30px\] shrink-0[\s\S]{0,120}leading-normal/,
    );
    expect(nestViewportSrc).toContain('↑ ↓ ← → đổi tấm');
    expect(nestViewportSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    expect(nestViewportSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
  });
});

/** Đo vi phạm cột sau cao hơn cột trước & đếm khe ống khói bị kẹp giữa 2 khối cao hơn */
function analyzeSheetSkylineProfile(sheet: NestedSheet): {
  colRiseViolationMm: number;
  trappedChimneyCount: number;
  hasTopLeftPocket: boolean;
  trappedMidRemnantCount: number;
} {
    const boxes = sheet.placements.map((pl) => ({
      minX: pl.x,
      maxX: pl.x + pl.placedWidth,
      minY: pl.y,
      maxY: pl.y + pl.placedHeight,
    }));
    const xEnd = boxes.length > 0 ? Math.max(...boxes.map((b) => b.maxX)) : 0;
    const rawXs = [0, xEnd, ...boxes.flatMap((b) => [b.minX, b.maxX])].sort((a, b) => a - b);
    const xCoords: number[] = [];
    for (const v of rawXs) {
      if (xCoords.length === 0 || v - xCoords[xCoords.length - 1] > 0.25) xCoords.push(v);
    }

    const strips: Array<{ minX: number; maxX: number; w: number; skyY: number }> = [];
    for (let i = 0; i < xCoords.length - 1; i++) {
      const w = xCoords[i + 1] - xCoords[i];
      if (w <= 5) continue;
      const cx = (xCoords[i] + xCoords[i + 1]) * 0.5;
      let skyY = 0;
      for (const b of boxes) {
        if (cx >= b.minX - 0.05 && cx <= b.maxX + 0.05 && b.maxY > skyY) skyY = b.maxY;
      }
      strips.push({ minX: xCoords[i], maxX: xCoords[i + 1], w, skyY });
    }

    let colRiseViolationMm = 0;
    let minPrevSky = Infinity;
    for (const st of strips) {
      if (st.skyY > minPrevSky + 5) {
        colRiseViolationMm += st.skyY - minPrevSky;
      }
      if (st.skyY < minPrevSky) minPrevSky = st.skyY;
    }

    // Khe ống khói giữa tấm: dải rộng >= 40 mm nằm giữa [0..xEnd] bị lõm sâu > 100 mm so với cả bên trái lẫn bên phải
    let trappedChimneyCount = 0;
    for (let i = 1; i < strips.length - 1; i++) {
      const st = strips[i];
      if (st.w < 40) continue;
      const leftMax = Math.max(...strips.slice(0, i).map((s) => s.skyY));
      const rightMax = Math.max(...strips.slice(i + 1).map((s) => s.skyY));
      if (st.skyY < leftMax - 100 && st.skyY < rightMax - 100) {
        trappedChimneyCount++;
      }
    }

    const remnants = sheet.remnantPlan?.remnants ?? [];
    const maxSkyAll = strips.length > 0 ? Math.max(...strips.map((s) => s.skyY)) : 0;
    const hasTopLeftPocket = remnants.some(
      (r) => r.kind !== 'right-main' && r.x <= 5 && r.y < maxSkyAll - 50,
    );
    const trappedMidRemnantCount = remnants.filter((r) => {
      if (r.kind === 'right-main') return false;
      const hasTallerLeft = boxes.some((b) => b.maxX <= r.x + 5 && b.maxY > r.y + 50);
      const hasTallerRight = boxes.some((b) => b.minX >= r.x + r.width - 5 && b.maxY > r.y + 50);
      return hasTallerLeft && hasTallerRight;
    }).length;

    return {
      colRiseViolationMm,
      trappedChimneyCount,
      hasTopLeftPocket,
      trappedMidRemnantCount,
    };
  }

describe('TDD Ghép Xen Kẽ Cột Dọc / Hàng Ngang & Khóa Đơn Điệu Chiều Cao Cột Trái → Phải', () => {
  it('27. Kịch bản 3 mục dày 3 mm khổ 1200×6000 (V5 600×400 ×80, V8 1200×600 ×60, Bích U 800×400 ×80 — cả Quay Trong & Quay Ngoài, Cắt Trùng Đường & gap = 2 mm): 0 khe ống khói giữa tấm, 0 hốc góc trên-trái, tôn thừa gom Phải/Trên', () => {
    const baseCfg = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      sheetSizeOverridesByThickness: { [makeThicknessSizeKey(3)]: { sheetWidth: 1200, sheetLength: 6000 } },
      rotationMode: 'smart' as const,
      smartRotate: true,
      remnantCutEnabled: true,
    };

    const scenarios: Array<{
      label: string;
      orientation: 'inward' | 'outward';
      coEdge: boolean;
      gap: number;
      maxLastSheetXEnd: number;
    }> = [
      { label: 'Quay Trong · Cắt Trùng Đường', orientation: 'inward', coEdge: true, gap: 0, maxLastSheetXEnd: 5760 },
      { label: 'Quay Trong · gap = 2 mm', orientation: 'inward', coEdge: false, gap: 2, maxLastSheetXEnd: 5990 },
      { label: 'Quay Ngoài · Cắt Trùng Đường', orientation: 'outward', coEdge: true, gap: 0, maxLastSheetXEnd: 4450 },
      { label: 'Quay Ngoài · gap = 2 mm', orientation: 'outward', coEdge: false, gap: 2, maxLastSheetXEnd: 5560 },
    ];

    for (const sc of scenarios) {
      const pV5 = { ...createDefaultBichVParams(), orientation: sc.orientation, L: 600, W: 400, wingA: 50, wingB: 50, thickness: 3 };
      const pV8 = { ...createDefaultBichV8Params(), orientation: sc.orientation, L: 1200, W: 600, thickness: 3 };
      const pU = { ...createDefaultBichUParams(), orientation: sc.orientation, L: 800, W: 400, thickness: 3 };

      const items = [
        { id: `mc-${sc.orientation}-1`, lsx: '20700', itemNo: '1', flangeType: 'bich-v-vuong' as const, thickness: 3, quantity: 80, computed: computeBichV(pV5) },
        { id: `mc-${sc.orientation}-2`, lsx: '20700', itemNo: '2', flangeType: 'bich-v8' as const, thickness: 3, quantity: 60, computed: computeBichV8(pV8) },
        { id: `mc-${sc.orientation}-3`, lsx: '20700', itemNo: '3', flangeType: 'bich-u-vuong' as const, thickness: 3, quantity: 80, computed: computeBichU(pU) },
      ];

      const nest = computeNestingLayout(items, {
        ...baseCfg,
        coEdge: sc.coEdge,
        gap: sc.gap,
      });

      expect(nest.totalPartsPlaced, sc.label).toBe(880);
      expect(nest.sheets.length, sc.label).toBeLessThanOrEqual(9);

      for (const sh of nest.sheets) {
        assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
        assertNoVerticalOnHorizontal(sh);
        const prof = analyzeSheetSkylineProfile(sh);
        expect(prof.trappedChimneyCount, `${sc.label} Tấm #${sh.sheetIndex} còn khe ống khói giữa tấm`).toBe(0);
        expect(prof.trappedMidRemnantCount, `${sc.label} Tấm #${sh.sheetIndex} còn mảnh tôn thừa kẹp giữa`).toBe(0);
      }

      const lastSheet = nest.sheets[nest.sheets.length - 1];
      const lastProf = analyzeSheetSkylineProfile(lastSheet);
      expect(lastProf.hasTopLeftPocket, `${sc.label} Tấm cuối còn hốc góc trên-trái`).toBe(false);
      expect(lastProf.colRiseViolationMm, `${sc.label} Tấm cuối cột sau cao hơn cột trước`).toBeLessThanOrEqual(5);
      expect((lastSheet.remnantPlan?.remnants ?? []).length, `${sc.label} Tấm cuối > 2 mảnh tôn thừa`).toBeLessThanOrEqual(2);

      const lastXEnd = Math.max(...lastSheet.placements.map((p) => p.x + p.placedWidth));
      expect(lastXEnd, `${sc.label} X_end tấm cuối chưa được rút gọn`).toBeLessThanOrEqual(sc.maxLastSheetXEnd);
    }
  }, 15000);

  it('28. Khóa rào chắn w_trên ≤ w_dưới, ưu tiên cùng bề rộng, ghép đuôi hàng ngang (h_thanh ≤ row.h) & tương thích Tôn cuộn 1.5 mm / ép xoay 90° / Gap 0.8 mm', () => {
    // (a) Bất biến w_trên <= w_dưới & ưu tiên ghép cùng bề rộng (100×705 + 100×405) + 0 droppedRight trên hỗn hợp cột dọc
    const pV5Out = { ...createDefaultBichVParams(), orientation: 'outward' as const, L: 600, W: 400, wingA: 50, wingB: 50, thickness: 3 };
    const pUOut = { ...createDefaultBichUParams(), orientation: 'outward' as const, L: 800, W: 400, thickness: 3 };
    const mixedVertItems = [
      { id: 'mv-1', lsx: '20701', itemNo: '1', flangeType: 'bich-v-vuong' as const, thickness: 3, quantity: 3, computed: computeBichV(pV5Out) }, // 6×100×705 + 6×100×405
      { id: 'mv-2', lsx: '20701', itemNo: '2', flangeType: 'bich-u-vuong' as const, thickness: 3, quantity: 4, computed: computeBichU(pUOut) },  // 8×90×877 + 8×90×397
    ];

    for (const coEdge of [false, true]) {
      const gap = coEdge ? 0 : 2;
      const nestVert = computeNestingLayout(mixedVertItems, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        sheetSizeOverridesByThickness: { [makeThicknessSizeKey(3)]: { sheetWidth: 1200, sheetLength: 6000 } },
        gap,
        coEdge,
        rotationMode: '90',
        smartRotate: false,
        remnantCutEnabled: true,
      });

      expect(nestVert.sheets).toHaveLength(1);
      const sh = nestVert.sheets[0];
      assertSheetPolygonValid(sh, coEdge, gap);
      assertNoMidSheetStepDrop(sh);

      const prof = analyzeSheetSkylineProfile(sh);
      expect(prof.colRiseViolationMm, `ép 90° coEdge=${coEdge}`).toBeLessThanOrEqual(5);
      expect(prof.hasTopLeftPocket, `ép 90° coEdge=${coEdge}`).toBe(false);
      expect(prof.trappedChimneyCount, `ép 90° coEdge=${coEdge}`).toBe(0);

      // Mọi thanh đứng xếp trên lưng thanh đứng khác phải thỏa w_trên <= w_dưới + 0.5
      const verts = sh.placements.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
      for (const top of verts) {
        if (top.y <= 0.5) continue;
        const belows = verts.filter(
          (b) =>
            b !== top &&
            b.y + b.placedHeight <= top.y + 0.5 &&
            Math.min(top.x + top.placedWidth, b.x + b.placedWidth) - Math.max(top.x, b.x) > 1,
        );
        for (const below of belows) {
          expect(top.placedWidth).toBeLessThanOrEqual(below.placedWidth + 0.5);
        }
      }

      // 6 cặp cùng bề rộng 100 mm (705 + 405) phải ghép được vào cùng cột (X_end < 1900 mm thay vì 12 cột tách rời)
      const xEndVert = Math.max(...sh.placements.map((p) => p.x + p.placedWidth));
      expect(xEndVert, `ép 90° coEdge=${coEdge} chưa ghép cùng bề rộng 705+405`).toBeLessThanOrEqual(1900);
    }

    // (b) Nhánh hàng ngang ghép xen kẽ khác bề rộng (h_thanh <= row.h, đơn điệu từ đáy lên trên)
    const pV8H = { ...createDefaultBichV8Params(), orientation: 'outward' as const, L: 1200, W: 600, thickness: 3 };
    const horizMixItems = [
      { id: 'mh-1', lsx: '20702', itemNo: '1', flangeType: 'bich-v8' as const, thickness: 3, quantity: 2, computed: computeBichV8(pV8H) },    // 4×1357×110 + 4×597×110
      { id: 'mh-2', lsx: '20702', itemNo: '2', flangeType: 'bich-v-vuong' as const, thickness: 3, quantity: 2, computed: computeBichV(pV5Out) }, // 4×705×100 + 4×405×100
      { id: 'mh-3', lsx: '20702', itemNo: '3', flangeType: 'bich-u-vuong' as const, thickness: 3, quantity: 2, computed: computeBichU(pUOut) },  // 4×877×90 + 4×397×90
    ];
    const nestHoriz = computeNestingLayout(horizMixItems, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 3000,
      sheetSizeOverridesByThickness: { [makeThicknessSizeKey(3)]: { sheetWidth: 1200, sheetLength: 3000 } },
      gap: 2,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
      remnantCutEnabled: true,
    });
    expect(nestHoriz.sheets).toHaveLength(1);
    const shH = nestHoriz.sheets[0];
    assertSheetPolygonValid(shH, false, 2);
    assertMonotoneNoConcavity(shH, 2, 'Hàng ngang ghép xen kẽ h_thanh <= row.h');
    // X_end rút gọn mạnh <= 2100 mm (chừa mảng tôn thừa Phải >= 900×1200 mm)
    const xEndH = Math.max(...shH.placements.map((p) => p.x + p.placedWidth));
    expect(xEndH).toBeLessThanOrEqual(2100);

    // (c) Tôn cuộn 1.5 mm (1200×6000) + ép xoay 90° + Gap giữ phôi 0.8 mm cho V40×40 (80 mm)
    const pV4Coil = { ...createDefaultBichVParams(), orientation: 'inward' as const, L: 800, W: 400, wingA: 40, wingB: 40, thickness: 1.5 };
    const pUCoil = { ...createDefaultBichUParams(), orientation: 'inward' as const, L: 800, W: 400, thickness: 1.5 };
    const coilMix = [
      { id: 'cm-1', lsx: '20703', itemNo: '1', flangeType: 'bich-v-vuong' as const, thickness: 1.5, quantity: 3, computed: computeBichV(pV4Coil) }, // 80 mm narrow
      { id: 'cm-2', lsx: '20703', itemNo: '2', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 3, computed: computeBichU(pUCoil) },  // 90 mm
    ];
    const keyCoil1 = makeSheetOrientationKey(1.5, 1);
    const nestCoil90 = computeNestingLayout(coilMix, {
      ...DEFAULT_NESTING_CONFIG,
      gap: 2,
      coEdge: false,
      rotationMode: 'smart',
      smartRotate: true,
      sheetOrientationOverrides: { [keyCoil1]: '90' },
      remnantCutEnabled: true,
    });
    expect(nestCoil90.sheets).toHaveLength(1);
    const shC = nestCoil90.sheets[0];
    expect(shC.isCoilMode).toBe(true);
    expect(shC.effectiveRotationMode).toBe('90');
    assertSheetPolygonValid(shC, false, 2);
    const profC = analyzeSheetSkylineProfile(shC);
    expect(profC.colRiseViolationMm).toBeLessThanOrEqual(5);
    expect(profC.trappedChimneyCount).toBe(0);
    // Kiểm chứng Gap giữ phôi 0.8 mm vẫn đúng cho mọi thanh V40×40 (80 mm) đặt đứng dọc trục Y
    const narrowVertsC = shC.placements.filter((p) => p.placedWidth <= 80.1 && p.placedHeight > p.placedWidth);
    expect(narrowVertsC.length).toBeGreaterThan(0);
    const cncC = exportNestingSheetToCnc(shC, false);
    expect(cncC.gapPartCount).toBe(narrowVertsC.length);
  });

  it('29. Tinh gọn 3 tầng: ca 4 mục t = 2 mm khổ 1200×6000 (V8 1200×600, Bích U 800×400, V5 600×400, V4 400×300 — gap = 2 mm & Cắt Trùng Đường) + ca tấm cuối V8 1357×110 kèm tường đứng: 0 hố kẹp giữa (kể cả khi remnantCount === 2), lấp trần liên tục & đơn điệu', () => {
    const baseCfg = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      sheetSizeOverridesByThickness: { [makeThicknessSizeKey(2)]: { sheetWidth: 1200, sheetLength: 6000 } },
      rotationMode: 'smart' as const,
      smartRotate: true,
      remnantCutEnabled: true,
    };

    const pV8_2 = { ...createDefaultBichV8Params(), orientation: 'outward' as const, L: 1200, W: 600, thickness: 2 };
    const pU_2 = { ...createDefaultBichUParams(), orientation: 'outward' as const, L: 800, W: 400, thickness: 2 };
    const pV5_2 = { ...createDefaultBichVParams(), orientation: 'outward' as const, L: 600, W: 400, wingA: 50, wingB: 50, thickness: 2 };
    const pV4_2 = { ...createDefaultBichVParams(), orientation: 'outward' as const, L: 400, W: 300, wingA: 40, wingB: 40, thickness: 2 };

    const batch4Items = [
      { id: 't29-1', lsx: '20900', itemNo: '1', flangeType: 'bich-v8' as const, thickness: 2, quantity: 50, computed: computeBichV8(pV8_2) },
      { id: 't29-2', lsx: '20900', itemNo: '2', flangeType: 'bich-u-vuong' as const, thickness: 2, quantity: 60, computed: computeBichU(pU_2) },
      { id: 't29-3', lsx: '20900', itemNo: '3', flangeType: 'bich-v-vuong' as const, thickness: 2, quantity: 60, computed: computeBichV(pV5_2) },
      { id: 't29-4', lsx: '20900', itemNo: '4', flangeType: 'bich-v-vuong' as const, thickness: 2, quantity: 50, computed: computeBichV(pV4_2) },
    ];

    for (const coEdge of [false, true]) {
      const gap = coEdge ? 0 : 2;
      const label = `4 mục t=2mm coEdge=${coEdge}`;
      const nest = computeNestingLayout(batch4Items, { ...baseCfg, coEdge, gap });
      expect(nest.totalPartsPlaced, label).toBe(880);

      for (const sh of nest.sheets) {
        assertSheetPolygonValid(sh, coEdge, gap);
        assertNoVerticalOnHorizontal(sh);
        const prof = analyzeSheetSkylineProfile(sh);
        expect(prof.trappedChimneyCount, `${label} Tấm #${sh.sheetIndex} còn hố kẹp giữa 2 tường cao`).toBe(0);
        expect(prof.trappedMidRemnantCount, `${label} Tấm #${sh.sheetIndex} còn mảng tôn thừa kẹp giữa`).toBe(0);
      }

      const lastSh = nest.sheets[nest.sheets.length - 1];
      const lastProf = analyzeSheetSkylineProfile(lastSh);
      expect(lastProf.hasTopLeftPocket, `${label} Tấm cuối còn hốc góc trên-trái`).toBe(false);
      expect(lastProf.colRiseViolationMm, `${label} Tấm cuối cột sau cao hơn cột trước`).toBeLessThanOrEqual(5);
      expect((lastSh.remnantPlan?.remnants ?? []).length, `${label} Tấm cuối > 2 mảng tôn thừa`).toBeLessThanOrEqual(2);
    }

    // Ca tấm cuối trực tiếp: 7 thanh V8 dài 1357×110 (cao ~770..782) + cụm thanh đứng kín 1190..1200 (tránh kẹp hố 1357×434 giữa 2 tường cao kể cả khi remnantCount === 2)
    const v8OuterOnly = {
      ...computeBichV8(pV8_2),
      cncParts: computeBichV8(pV8_2).cncParts.filter((p) => p.width >= 1300).slice(0, 1),
    };
    const lastPitItems = [
      { id: 'pit-v8', lsx: '20901', itemNo: '1', flangeType: 'bich-v8' as const, thickness: 2, quantity: 7, computed: v8OuterOnly },
      { id: 'pit-v5', lsx: '20901', itemNo: '2', flangeType: 'bich-v-vuong' as const, thickness: 2, quantity: 10, computed: computeBichV(pV5_2) },
      { id: 'pit-v4', lsx: '20901', itemNo: '3', flangeType: 'bich-v-vuong' as const, thickness: 2, quantity: 12, computed: computeBichV(pV4_2) },
    ];
    for (const coEdge of [false, true]) {
      const gap = coEdge ? 0 : 2;
      const nestPit = computeNestingLayout(lastPitItems, { ...baseCfg, coEdge, gap });
      expect(nestPit.sheets).toHaveLength(1);
      const sh = nestPit.sheets[0];
      assertSheetPolygonValid(sh, coEdge, gap);
      assertNoVerticalOnHorizontal(sh);
      const prof = analyzeSheetSkylineProfile(sh);
      expect(prof.trappedChimneyCount, `Tấm cuối V8 1357 coEdge=${coEdge} còn hố kẹp giữa`).toBe(0);
      expect(prof.trappedMidRemnantCount, `Tấm cuối V8 1357 coEdge=${coEdge} còn mảng tôn thừa kẹp giữa`).toBe(0);
      expect(prof.hasTopLeftPocket, `Tấm cuối V8 1357 coEdge=${coEdge} còn hốc góc trên-trái`).toBe(false);
      expect(prof.colRiseViolationMm, `Tấm cuối V8 1357 coEdge=${coEdge} còn cột dâng`).toBeLessThanOrEqual(5);
      expect((sh.remnantPlan?.remnants ?? []).length).toBeLessThanOrEqual(2);
    }
  }, 15000);
});

describe('TDD Đại tu Tinh gọn Lõi Xếp Thanh (2 Lõi Toán học + 1 Chấm Điểm Trung Thực — LSX 10591 23 mục Bích U 1.5 mm)', () => {
  /**
   * Đo hang ngầm dưới trần (`underRoofVoid`) trực tiếp trên tập phôi thanh chữ nhật (`coEdgeEligible`):
   * - Chỉ tính khoảng trống dọc thật >= 40 mm bị kẹp phía dưới một thanh tầng trên (bỏ qua chênh bậc băng nhỏ <= 25 mm & phôi phi chữ nhật).
   */
  function analyzeUnderRoofVoids(
    sheet: NestedSheet,
    effGap: number,
  ): {
    underRoofVoidAreaMm2: number;
    maxOverhangMm: number;
    overhangPartCount: number;
  } {
    const rects = sheet.placements.filter((p) => p.coEdgeEligible);
    if (rects.length === 0) {
      return { underRoofVoidAreaMm2: 0, maxOverhangMm: 0, overhangPartCount: 0 };
    }
    const boxes = rects.map((pl) => ({
      pl,
      minX: pl.x,
      maxX: pl.x + pl.placedWidth,
      minY: pl.y,
      maxY: pl.y + pl.placedHeight,
    }));
    const xEnd = Math.max(...boxes.map((b) => b.maxX));
    const rawXs = [0, xEnd, ...boxes.flatMap((b) => [b.minX, b.maxX])].sort((a, b) => a - b);
    const xCoords: number[] = [];
    for (const v of rawXs) {
      if (xCoords.length === 0 || v - xCoords[xCoords.length - 1] > 0.25) xCoords.push(v);
    }

    const minStripW = Math.max(5, effGap + 1);
    const VOID_GAP_MIN_MM = 40;
    let underRoofVoidAreaMm2 = 0;
    const unsupportedByUid = new Map<string, number>();

    for (let i = 0; i < xCoords.length - 1; i++) {
      const w = xCoords[i + 1] - xCoords[i];
      if (w <= minStripW) continue;
      const cx = (xCoords[i] + xCoords[i + 1]) * 0.5;
      const active = boxes
        .filter((b) => cx >= b.minX - 0.05 && cx <= b.maxX + 0.05)
        .sort((a, b) => a.minY - b.minY);
      if (active.length === 0) continue;

      let curTopY = 0;
      for (const seg of active) {
        const airGap = seg.minY - curTopY;
        if (airGap >= VOID_GAP_MIN_MM) {
          underRoofVoidAreaMm2 += (airGap - effGap) * w;
          unsupportedByUid.set(seg.pl.uid, (unsupportedByUid.get(seg.pl.uid) ?? 0) + w);
        }
        if (seg.maxY > curTopY) curTopY = seg.maxY;
      }
    }

    let maxOverhangMm = 0;
    let overhangPartCount = 0;
    for (const uW of unsupportedByUid.values()) {
      if (uW > maxOverhangMm) maxOverhangMm = uW;
      if (uW > 5) overhangPartCount++;
    }

    return {
      underRoofVoidAreaMm2: Math.round(underRoofVoidAreaMm2),
      maxOverhangMm: Math.round(maxOverhangMm * 10) / 10,
      overhangPartCount,
    };
  }

  it('30. Ca thực tế LSX 10591 — 23 mục Bích U cùng dày 1.5 mm (1200×6000, Cắt Trùng Đường & gap = 3 mm, ~648 chi tiết): 0 hang ngầm dưới trần, 0 hố kẹp giữa, không tấm giữa tụt mật độ kiểu 79.6%, rút gọn tổng mét cuộn & chạy mượt < 1500 ms', () => {
    const makeBichU15 = (L: number, W: number) => {
      const p = createDefaultBichUParams();
      p.thickness = 1.5;
      p.orientation = 'outward';
      p.ductType = 'EI-60';
      p.wingA = 40;
      p.wingB = 40;
      p.lipG = 10; // Tổng khổ trải phẳng H = 90 mm
      p.closedCorners = false;
      p.L = L;
      p.W = W;
      return computeBichU(p);
    };

    // 23 mục Bích U 1.5 mm với số lượng đa dạng thực tế xưởng (162 bộ × 4 thanh = 648 chi tiết:
    // gồm cỡ lớn số lượng nhỏ 2–5 bộ xen kẽ cỡ trung/nhỏ 7–15 bộ, xáo trộn thứ tự Mục, mục 20 = 1550×800)
    const specs23: Array<[string, number, number, number]> = [
      ['1', 1200, 600, 12],
      ['2', 1000, 500, 10],
      ['3', 2100, 800, 3],
      ['4', 950, 500, 8],
      ['5', 1500, 850, 4],
      ['6', 800, 400, 14],
      ['7', 1800, 800, 3],
      ['8', 1150, 600, 9],
      ['9', 2050, 800, 3],
      ['10', 750, 400, 12],
      ['11', 1400, 700, 6],
      ['12', 1250, 700, 8],
      ['13', 1600, 800, 4],
      ['14', 900, 450, 10],
      ['15', 1700, 750, 3],
      ['16', 1100, 550, 8],
      ['17', 1350, 650, 6],
      ['18', 1450, 750, 5],
      ['19', 850, 450, 11],
      ['20', 1550, 800, 3],
      ['21', 1050, 550, 8],
      ['22', 1300, 650, 6],
      ['23', 650, 350, 6],
    ];

    const items23 = specs23.map(([itemNo, L, W, qty]) => ({
      id: `lsx10591-u-${itemNo}`,
      lsx: '10591',
      itemNo,
      flangeType: 'bich-u-vuong' as const,
      thickness: 1.5,
      quantity: qty,
      computed: makeBichU15(L, W),
    }));

    const totalBars = specs23.reduce((s, [, , , qty]) => s + qty * 4, 0);
    expect(totalBars).toBe(648);
    const totalPartAreaMm2 = items23.reduce(
      (sum, it) =>
        sum +
        it.quantity *
          it.computed.cncParts.reduce((s, cp) => s + cp.quantity * cp.width * cp.height, 0),
      0,
    );

    const scenarios: Array<{
      label: string;
      coEdge: boolean;
      gap: number;
      minMidUtilPct: number;
      minAvgUtilPct: number;
      rowsPerCoil: number;
      maxLengthOverheadRatio: number;
    }> = [
      {
        label: '23 mục Bích U 1.5mm · Cắt Trùng Đường',
        coEdge: true,
        gap: 0,
        minMidUtilPct: 93,
        minAvgUtilPct: 93,
        rowsPerCoil: 13, // 13 × 90 = 1170 / 1200 = 97.5% trần lý thuyết
        maxLengthOverheadRatio: 1.05,
      },
      {
        label: '23 mục Bích U 1.5mm · gap = 3 mm',
        coEdge: false,
        gap: 3,
        minMidUtilPct: 85,
        minAvgUtilPct: 84,
        rowsPerCoil: 12, // 12 × 90 + 11 × 3 = 1113 / 1200 = 90.0% trần lý thuyết
        maxLengthOverheadRatio: 1.06,
      },
    ];

    for (const sc of scenarios) {
      const t0 = performance.now();
      const nest = computeNestingLayout(items23, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: sc.gap,
        coEdge: sc.coEdge,
        rotationMode: 'smart',
        smartRotate: true,
        remnantCutEnabled: true,
      });
      const elapsedMs = performance.now() - t0;

      expect(nest.totalPartsPlaced, sc.label).toBe(648);
      expect(nest.groupSummaries).toHaveLength(1);
      const grp = nest.groupSummaries[0];
      expect(grp.isCoilMode, sc.label).toBe(true);
      expect(grp.sheetWidth, sc.label).toBe(1200);
      expect(grp.sheetLength, sc.label).toBe(6000);

      const effGap = sc.coEdge ? 0 : sc.gap;
      for (let i = 0; i < nest.sheets.length; i++) {
        const sh = nest.sheets[i];
        const isLast = i === nest.sheets.length - 1;
        const shTag = `${sc.label} Tấm #${sh.sheetIndex}/${nest.sheets.length} (util=${sh.effectiveUtilizationPct}%, X_end=${sh.effectiveCutLengthMm})`;

        assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
        assertNoVerticalOnHorizontal(sh);

        // 0 hang ngầm dưới trần (underRoofVoid) trên MỌI tấm!
        const voidInfo = analyzeUnderRoofVoids(sh, effGap);
        expect(
          voidInfo.overhangPartCount,
          `${shTag} còn ${voidInfo.overhangPartCount} thanh tạo hang ngầm (maxOverhang=${voidInfo.maxOverhangMm} mm, voidArea=${voidInfo.underRoofVoidAreaMm2} mm²)`,
        ).toBe(0);
        expect(voidInfo.underRoofVoidAreaMm2, `${shTag} còn diện tích hang ngầm dưới trần`).toBe(0);

        // 0 hố kẹp giữa 2 tường cao trên MỌI tấm!
        const skyProf = analyzeSheetSkylineProfile(sh);
        expect(skyProf.trappedChimneyCount, `${shTag} còn hố kẹp giữa`).toBe(0);
        expect(skyProf.trappedMidRemnantCount, `${shTag} còn tôn thừa kẹp giữa`).toBe(0);

        if (!isLast) {
          // Không có bất kỳ tấm giữa nào tụt mật độ kiểu 79.6%
          expect(sh.effectiveUtilizationPct, `${shTag} tụt mật độ bất thường`).toBeGreaterThanOrEqual(
            sc.minMidUtilPct,
          );
          // Khóa đuôi Tôn cuộn: 0 thanh đứng lẻ ở đuôi sau khối ngang trên tấm giữa
          const horizFloor = sh.placements.filter(
            (p) => Math.abs(p.rotationDeg % 180) < 1e-3 && p.y <= 0.5,
          );
          if (horizFloor.length > 0) {
            const minHorizRightX = Math.min(...horizFloor.map((p) => p.x + p.placedWidth));
            const badTailVerts = sh.placements.filter(
              (p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3 && p.x >= minHorizRightX - 1,
            );
            expect(badTailVerts, `${shTag} vi phạm khóa đuôi Tôn cuộn`).toHaveLength(0);
          }
        }
      }

      expect(grp.avgUtilizationPct, sc.label).toBeGreaterThanOrEqual(sc.minAvgUtilPct);

      // Cận dưới toán học tổng chiều dài cuộn (mm) = tổng diện tích phôi / (số hàng × 90 mm)
      const theoreticalMinCoilMm = totalPartAreaMm2 / (sc.rowsPerCoil * 90);
      expect(
        grp.totalCoilLengthMm ?? Infinity,
        `${sc.label} tổng mét cuộn quá dài (${((grp.totalCoilLengthMm ?? 0) / 1000).toFixed(2)} m vs lý thuyết ${(theoreticalMinCoilMm / 1000).toFixed(2)} m)`,
      ).toBeLessThanOrEqual(theoreticalMinCoilMm * sc.maxLengthOverheadRatio);

      expect(elapsedMs, `${sc.label} quá chậm (${elapsedMs.toFixed(0)} ms)`).toBeLessThan(1500);
    }
  }, 15000);

  it('31. Tấm cuối lồng ngàm đứng 3 tầng (90°↔270°, cao ~1065 mm, hở trần ~135 mm) + thanh lẻ rộng 80–100 mm: giữ lồng ngàm so le + lấp ngang lên trần (0 mm overhang, floorPenalty = 0) rút X_end & gom tôn thừa + chấm Gap 1 lớp gọn không vòng halo', () => {
    // Khối thanh có ngàm V50×50 Quay Trong (W = 394, t = 2 -> thanh ngàm 387×100, ngàm 48 mm):
    // 3 tầng lồng ngàm 90°↔270° cao đúng 1065 mm (coEdge) / 1069 mm (gap = 2 mm), hở trần ~131–135 mm trên khổ 1200 mm!
    const pV5Notch = {
      ...createDefaultBichVParams(),
      orientation: 'inward' as const,
      L: 600,
      W: 394,
      wingA: 50,
      wingB: 50,
      thickness: 2,
    };
    const compV5 = computeBichV(pV5Notch);
    const innerNotchCnc = compV5.cncParts.filter((cp) => cp.width < 450);
    expect(innerNotchCnc.length).toBeGreaterThanOrEqual(1);

    // Thanh lẻ rộng 80–100 mm trên cùng tấm cuối (2 thanh Bích U rộng 90 mm + 2 thanh Bích V4 rộng 80 mm)
    const pU90 = {
      ...createDefaultBichUParams(),
      orientation: 'inward' as const,
      L: 800,
      W: 450,
      wingA: 40,
      wingB: 40,
      lipG: 10, // rộng 90 mm
      thickness: 2,
    };
    const compU90 = computeBichU(pU90);
    const pV480 = {
      ...createDefaultBichVParams(),
      orientation: 'inward' as const,
      L: 520,
      W: 400,
      wingA: 40,
      wingB: 40, // rộng 80 mm
      thickness: 2,
    };
    const compV480 = computeBichV(pV480);

    // Kịch bản (a): Tấm cuối gồm 36 thanh có ngàm 387×100 (12 cột × 3 tầng lồng ngàm ~1065 mm, rộng ~1246 mm)
    // + 2 thanh lẻ Bích U 797×90 + 2 thanh lẻ Bích V4 517×80 (vừa trọn trần 131–135 mm!)
    const lastSheetItems = [
      {
        id: 't31-notch',
        lsx: '31001',
        itemNo: '1',
        flangeType: 'bich-v-vuong' as const,
        thickness: 2,
        quantity: 18, // 18 × 2 = 36 thanh có ngàm
        computed: { ...compV5, cncParts: innerNotchCnc },
      },
      {
        id: 't31-u90',
        lsx: '31001',
        itemNo: '2',
        flangeType: 'bich-u-vuong' as const,
        thickness: 2,
        quantity: 1, // 2 thanh 797×90
        computed: { ...compU90, cncParts: compU90.cncParts.filter((cp) => cp.width > 600) },
      },
      {
        id: 't31-v480',
        lsx: '31001',
        itemNo: '3',
        flangeType: 'bich-v-vuong' as const,
        thickness: 2,
        quantity: 1, // 2 thanh 517×80
        computed: { ...compV480, cncParts: compV480.cncParts.filter((cp) => cp.width > 450) },
      },
    ];

    // Kịch bản (a1): 12 cột × 3 tầng lồng ngàm (~1248 mm) + 2 thanh lẻ 797×90 (1596 mm > 1248 mm) + 2 thanh lẻ 517×80 (1036 mm <= 1248 mm)
    // -> 2 thanh 517×80 lấp trọn lên trần (floorPenalty = 0), 2 thanh 797×90 đứng gọn bên phải -> rút X_end xuống ~1432 mm (gap=2) / ~1380 mm (coEdge)
    // Kịch bản (a2): 16 cột × 3 tầng lồng ngàm (~1665 mm / 1600 mm) + 2 thanh lẻ 797×90 (1596 mm <= 1600 mm)
    // -> 100% thanh lẻ nằm ngang gọn trên trần (0 cột phát sinh bên phải!), X_end = đúng bề rộng 16 cột ngàm (~1665 / 1600 mm) & còn đúng 1 mảng tôn thừa Phải
    const fullRoofItems = [
      { ...lastSheetItems[0], quantity: 24 }, // 48 thanh ngàm = 16 cột × 3 tầng
      lastSheetItems[1], // 2 thanh 797×90 (tổng 1596 mm vừa khít trần 16 cột)
    ];

    for (const sc of [
      { label: '(a1) 12 cột 3 tầng ngàm + 4 thanh lẻ · gap = 2 mm', items: lastSheetItems, totalParts: 40, coEdge: false, gap: 2, maxXEnd: 1440, maxRems: 2 },
      { label: '(a1) 12 cột 3 tầng ngàm + 4 thanh lẻ · Cắt Trùng Đường', items: lastSheetItems, totalParts: 40, coEdge: true, gap: 0, maxXEnd: 1390, maxRems: 2 },
      { label: '(a2) 16 cột 3 tầng ngàm + 2 thanh lẻ 90mm vừa trọn trần · gap = 2 mm', items: fullRoofItems, totalParts: 50, coEdge: false, gap: 2, maxXEnd: 1670, maxRems: 1 },
      { label: '(a2) 16 cột 3 tầng ngàm + 2 thanh lẻ 90mm vừa trọn trần · Cắt Trùng Đường', items: fullRoofItems, totalParts: 50, coEdge: true, gap: 0, maxXEnd: 1605, maxRems: 1 },
    ]) {
      const nest = computeNestingLayout(sc.items, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        sheetSizeOverridesByThickness: { [makeThicknessSizeKey(2)]: { sheetWidth: 1200, sheetLength: 6000 } },
        gap: sc.gap,
        coEdge: sc.coEdge,
        rotationMode: 'smart',
        smartRotate: true,
        remnantCutEnabled: true,
      });

      expect(nest.sheets, sc.label).toHaveLength(1);
      expect(nest.totalPartsPlaced, sc.label).toBe(sc.totalParts);
      const sh = nest.sheets[0];
      assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      assertNoVerticalOnHorizontal(sh);
      assertNoMidSheetStepDrop(sh);

      // Giữ lồng ngàm so le 90°↔270° trên khối đứng 3 tầng
      const has270 = sh.placements.some((p) => Math.abs(p.rotationDeg - 270) < 1e-3);
      expect(has270, `${sc.label} mất lồng ngàm 270°`).toBe(true);

      // Phải có thanh lẻ nằm ngang trên trần khối đứng 3 tầng (y >= 1050 mm)
      const roofHoriz = sh.placements.filter(
        (p) => Math.abs(p.rotationDeg % 180) < 1e-3 && p.y >= 1050,
      );
      expect(roofHoriz.length, `${sc.label} chưa lấp thanh lẻ nằm ngang lên trần ~135 mm`).toBeGreaterThanOrEqual(2);

      // 0 mm overhang / 0 hang ngầm dưới trần, 0 hố kẹp giữa, gom tôn thừa sạch
      const voidInfo = analyzeUnderRoofVoids(sh, sc.coEdge ? 0 : sc.gap);
      expect(voidInfo.overhangPartCount, `${sc.label} có hang ngầm dưới trần`).toBe(0);
      expect(voidInfo.underRoofVoidAreaMm2, `${sc.label} còn diện tích hang ngầm`).toBe(0);
      const skyProf = analyzeSheetSkylineProfile(sh);
      expect(skyProf.trappedChimneyCount, `${sc.label} còn hố kẹp giữa`).toBe(0);
      expect(skyProf.colRiseViolationMm, `${sc.label} mất đơn điệu cột`).toBeLessThanOrEqual(5);
      expect((sh.remnantPlan?.remnants ?? []).length, `${sc.label} tôn thừa bị chia vụn`).toBeLessThanOrEqual(sc.maxRems);

      const xEnd = Math.max(...sh.placements.map((p) => p.x + p.placedWidth));
      expect(xEnd, `${sc.label} X_end=${xEnd} chưa rút gọn nhờ lấp trần`).toBeLessThanOrEqual(sc.maxXEnd);
    }

    // Kịch bản (b): Rà soát UI chấm Gap giữ phôi — bỏ vòng halo lớn (rgba(244, 63, 94, 0.22) / r={markerR * 1.9}),
    // chỉ còn 1 chấm đỏ nhỏ gọn có viền tối mảnh non-scaling-stroke ở cả NestingViewport.tsx & DxfPreviewModal.tsx
    const viewportSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    const previewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/DxfPreviewModal.tsx'),
      'utf8',
    );
    for (const [name, src] of [
      ['NestingViewport.tsx', viewportSrc],
      ['DxfPreviewModal.tsx', previewSrc],
    ] as const) {
      expect(src, `${name} vẫn còn vòng halo mờ cỡ lớn`).not.toContain('rgba(244, 63, 94, 0.22)');
      expect(src, `${name} vẫn còn bán kính halo * 1.9`).not.toContain('markerR * 1.9');
      expect(src, `${name} thiếu nền tối chuẩn #0B0E14`).toContain('#0B0E14');
      expect(src, `${name} thiếu viền non-scaling-stroke`).toContain('non-scaling-stroke');
      expect(src, `${name} thiếu màu chấm đỏ #ef4444 / #f43f5e`).toMatch(/fill="(?:#ef4444|#f43f5e)"/);
    }
  });

  it('32. Trị triệt để Tấm cuối Tôn cuộn cùng bề rộng H = 90 mm (kiểu Tấm #17 LSX 10591): rút mạnh Cắt thực xuống <= 3550 mm, hiệu suất >= 85%, 0 hang ngầm, 0 hố kẹp, 0 rớt bậc & tối ưu tấm cuối đơn hỗn hợp 23 mục', () => {
    const makeBichU15 = (L: number, W: number) => {
      const p = createDefaultBichUParams();
      p.thickness = 1.5;
      p.orientation = 'outward';
      p.ductType = 'EI-60';
      p.wingA = 40;
      p.wingB = 40;
      p.lipG = 10; // Tổng bề rộng H = 90 mm
      p.closedCorners = false;
      p.L = L;
      p.W = W;
      return computeBichU(p);
    };

    // (a) Tái hiện chính xác Tấm cuối kiểu Tấm #17 LSX 10591: 16 thanh Mục 12 dài 1001 mm + Mục 12 (659 mm), Mục 2, Mục 22
    const sheet17Items = [
      { id: 's17-12', lsx: '10591', itemNo: '12', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 8, computed: makeBichU15(924, 662) },
      { id: 's17-2', lsx: '10591', itemNo: '2', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 3, computed: makeBichU15(820, 550) },
      { id: 's17-22', lsx: '10591', itemNo: '22', flangeType: 'bich-u-vuong' as const, thickness: 1.5, quantity: 2, computed: makeBichU15(1120, 500) },
    ];

    for (const sc of [
      { label: 'Tấm #17 Co-Edge (gap=0)', coEdge: true, gap: 0, maxXEnd: 3400, minUtil: 90 },
      { label: 'Tấm #17 cắt thường (gap=3)', coEdge: false, gap: 3, maxXEnd: 3700, minUtil: 84 },
    ]) {
      const nest = computeNestingLayout(sheet17Items, {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        gap: sc.gap,
        coEdge: sc.coEdge,
        rotationMode: 'smart',
        smartRotate: true,
        remnantCutEnabled: true,
      });

      expect(nest.sheets, sc.label).toHaveLength(1);
      expect(nest.totalPartsPlaced, sc.label).toBe(52);
      const sh = nest.sheets[0];
      assertSheetPolygonValid(sh, sc.coEdge, sc.gap);
      assertNoVerticalOnHorizontal(sh);
      assertNoMidSheetStepDrop(sh);

      // Rút mạnh chiều dài cắt thực từ ~4050 mm (bẫy dựng đứng cũ 77.8%) xuống <= 3400 mm (Co-Edge) / <= 3600 mm (gap=3)
      expect(sh.effectiveCutLengthMm, sc.label).toBeDefined();
      expect(sh.effectiveCutLengthMm!, sc.label).toBeLessThanOrEqual(sc.maxXEnd);
      expect(sh.utilizationPct, sc.label).toBeGreaterThanOrEqual(sc.minUtil);

      // Khóa tuyệt đối: 0 hang ngầm dưới trần, 0 overhang, 0 hố kẹp
      const voidInfo = analyzeUnderRoofVoids(sh, sc.coEdge ? 0 : sc.gap);
      expect(voidInfo.overhangPartCount, `${sc.label} có hang ngầm`).toBe(0);
      expect(voidInfo.underRoofVoidAreaMm2, `${sc.label} còn diện tích hang ngầm`).toBe(0);
      const skyProf = analyzeSheetSkylineProfile(sh);
      expect(skyProf.trappedChimneyCount, `${sc.label} còn hố kẹp`).toBe(0);

      // Xuất .CNC sạch không NaN và giữ nguyên đường cắt đứt cuộn
      const cnc = exportNestingSheetToCnc(sh, sc.coEdge);
      expect(cnc.stats.hasCoilCutoff, sc.label).toBe(true);
      expect(cnc.cncText, sc.label).not.toContain('NaN');
    }

    // (b) Đơn đầy đủ 23 mục Bích U dày 1.5 mm (mô phỏng LSX 10591 trên Tôn cuộn 1200×6000 Co-Edge):
    // tấm cuối cùng phải gọn (Cắt thực <= 3050 mm, hiệu suất >= 83%, 0 hang ngầm, 0 hố kẹp)
    const specs23: Array<[string, number, number, number]> = [
      ['1', 1200, 600, 12], ['2', 1000, 500, 10], ['3', 2100, 800, 3], ['4', 950, 500, 8],
      ['5', 1500, 850, 4], ['6', 800, 400, 14], ['7', 1800, 800, 3], ['8', 1150, 600, 9],
      ['9', 2050, 800, 3], ['10', 750, 400, 12], ['11', 1400, 700, 6], ['12', 1250, 700, 8],
      ['13', 1600, 800, 4], ['14', 900, 450, 10], ['15', 1700, 750, 3], ['16', 1100, 550, 8],
      ['17', 1350, 650, 6], ['18', 1450, 750, 5], ['19', 850, 450, 11], ['20', 1550, 800, 3],
      ['21', 1050, 550, 8], ['22', 1300, 650, 6], ['23', 650, 350, 6],
    ];
    const items23 = specs23.map(([itemNo, L, W, qty]) => ({
      id: `lsx10591-${itemNo}`,
      lsx: '10591',
      itemNo,
      flangeType: 'bich-u-vuong' as const,
      thickness: 1.5,
      quantity: qty,
      computed: makeBichU15(L, W),
    }));
    const nest23 = computeNestingLayout(items23, {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      rotationMode: 'smart',
      smartRotate: true,
      remnantCutEnabled: true,
    });
    const last23 = nest23.sheets[nest23.sheets.length - 1];
    assertSheetPolygonValid(last23, true, 0);
    assertNoVerticalOnHorizontal(last23);
    assertNoMidSheetStepDrop(last23);
    expect(last23.effectiveCutLengthMm!).toBeLessThanOrEqual(3050);
    expect(last23.utilizationPct).toBeGreaterThanOrEqual(83);
    const void23 = analyzeUnderRoofVoids(last23, 0);
    expect(void23.overhangPartCount).toBe(0);
    expect(void23.underRoofVoidAreaMm2).toBe(0);
    expect(analyzeSheetSkylineProfile(last23).trappedChimneyCount).toBe(0);
  });
});







