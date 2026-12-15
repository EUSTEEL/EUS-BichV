import { describe, expect, it } from 'vitest';
import { createParamsFromProductPreset } from '../src/core/drawingWizard';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { exportPdfToBlob } from '../src/core/pdfExporter';
import {
  buildRectHoleDimPlan,
  computeRectangularFlange,
  type AxisHoleDimChain,
} from '../src/core/rectFlangeBase';
import type { BichUParams, BichVParams, RectPunchDrawing } from '../src/core/types';

function sumChainValues(chain: AxisHoleDimChain): number {
  const start = chain.startEdge?.value ?? 0;
  const end = chain.endEdge?.value ?? 0;
  const mid = chain.steps.reduce((acc, s) => acc + s.value, 0);
  return Number((start + mid + end).toFixed(2));
}

describe('Chuỗi DIM lỗ động theo Cạnh phủ / Cạnh lọt lòng (2D & PDF Đột)', () => {
  const settings = createDefaultGlobalSettings();

  it('1. Cạnh dài phủ (L phủ, W lọt lòng): L gióng từ mép ngoài 0 -> tâm lỗ góc; W gióng từ mép đầu thanh lọt lòng (wingB) bỏ hoàn toàn lỗ góc', () => {
    const v4 = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4.L = 1000;
    v4.W = 500;
    v4.outerBarMode = 'long';

    const res = computeRectangularFlange('bich-v-vuong', v4, { lsx: '20001', itemNo: '1', settings });
    const pd = res.punchDrawing as RectPunchDrawing;
    const plan = buildRectHoleDimPlan(pd);

    expect(plan.outerAxis).toBe('L');
    // Trục ngang L là Cạnh phủ
    expect(plan.top.role).toBe('outer');
    expect(plan.top.hasDims).toBe(true);
    expect(plan.top.startEdge?.from).toBe(0);
    expect(plan.top.startEdge?.fromAnchor).toBe('outer-edge');
    expect(plan.top.startEdge?.value).toBe(pd.holeEdgeOffset);
    expect(plan.top.endEdge?.to).toBe(pd.outerW);
    expect(plan.top.endEdge?.toAnchor).toBe('outer-edge');
    expect(plan.top.endEdge?.value).toBe(pd.holeEdgeOffset);
    expect(plan.top.steps.length).toBeGreaterThan(0);
    expect(sumChainValues(plan.top)).toBeCloseTo(pd.outerW, 1);

    // Trục đứng W là Cạnh lọt lòng: KHÔNG chứa lỗ góc (20 / 565), gióng từ wingB = 40
    expect(plan.left.role).toBe('inner');
    expect(plan.left.hasDims).toBe(true);
    expect(plan.left.holePositions.every((y) => y > pd.wingB && y < pd.outerH - pd.wingB)).toBe(true);
    expect(plan.left.startEdge?.from).toBe(pd.wingB);
    expect(plan.left.startEdge?.fromAnchor).toBe('inner-seam');
    expect(plan.left.endEdge?.to).toBe(pd.outerH - pd.wingB);
    expect(plan.left.endEdge?.toAnchor).toBe('inner-seam');
    expect(sumChainValues(plan.left)).toBeCloseTo(pd.innerH, 1);
  });

  it('2. Cạnh ngắn phủ (W phủ, L lọt lòng): W gióng từ mép ngoài 0 -> tâm lỗ góc; L gióng từ mép đầu thanh lọt lòng (wingB)', () => {
    const v4 = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4.L = 1000;
    v4.W = 500;
    v4.outerBarMode = 'short';
    v4.swapOuterBars = true;

    const res = computeRectangularFlange('bich-v-vuong', v4, { lsx: '20002', itemNo: '2', settings });
    const pd = res.punchDrawing as RectPunchDrawing;
    const plan = buildRectHoleDimPlan(pd);

    expect(plan.outerAxis).toBe('W');
    // Trục đứng W là Cạnh phủ
    expect(plan.left.role).toBe('outer');
    expect(plan.left.startEdge?.from).toBe(0);
    expect(plan.left.startEdge?.fromAnchor).toBe('outer-edge');
    expect(plan.left.startEdge?.value).toBe(pd.holeEdgeOffset);
    expect(plan.left.endEdge?.to).toBe(pd.outerH);
    expect(plan.left.endEdge?.value).toBe(pd.holeEdgeOffset);
    expect(sumChainValues(plan.left)).toBeCloseTo(pd.outerH, 1);

    // Trục ngang L là Cạnh lọt lòng
    expect(plan.top.role).toBe('inner');
    expect(plan.top.holePositions.every((x) => x > pd.wingB && x < pd.outerW - pd.wingB)).toBe(true);
    expect(plan.top.startEdge?.from).toBe(pd.wingB);
    expect(plan.top.startEdge?.fromAnchor).toBe('inner-seam');
    expect(plan.top.endEdge?.to).toBe(pd.outerW - pd.wingB);
    expect(plan.top.endEdge?.toAnchor).toBe('inner-seam');
    expect(sumChainValues(plan.top)).toBeCloseTo(pd.innerW, 1);
  });

  it('3. Chế độ Chỉ có lỗ góc: ẩn hoàn toàn dãy DIM lỗ của Cạnh lọt lòng; Cạnh phủ chỉ hiện 2 DIM mép -> lỗ góc', () => {
    // 3a. Cạnh dài phủ
    const v4Long = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4Long.outerBarMode = 'long';
    v4Long.holes.cornerHolesOnly = true;
    const pdLong = computeRectangularFlange('bich-v-vuong', v4Long, { settings })
      .punchDrawing as RectPunchDrawing;
    const planLong = buildRectHoleDimPlan(pdLong);

    expect(planLong.top.role).toBe('outer');
    expect(planLong.top.hasDims).toBe(true);
    expect(planLong.top.startEdge?.value).toBe(pdLong.holeEdgeOffset);
    expect(planLong.top.endEdge?.value).toBe(pdLong.holeEdgeOffset);
    expect(planLong.top.steps).toEqual([]);
    expect(planLong.left.role).toBe('inner');
    expect(planLong.left.hasDims).toBe(false);
    expect(planLong.left.holePositions).toEqual([]);

    // 3b. Cạnh ngắn phủ
    const v4Short = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4Short.outerBarMode = 'short';
    v4Short.swapOuterBars = true;
    v4Short.holes.cornerHolesOnly = true;
    const pdShort = computeRectangularFlange('bich-v-vuong', v4Short, { settings })
      .punchDrawing as RectPunchDrawing;
    const planShort = buildRectHoleDimPlan(pdShort);

    expect(planShort.left.role).toBe('outer');
    expect(planShort.left.hasDims).toBe(true);
    expect(planShort.left.startEdge?.value).toBe(pdShort.holeEdgeOffset);
    expect(planShort.left.endEdge?.value).toBe(pdShort.holeEdgeOffset);
    expect(planShort.left.steps).toEqual([]);
    expect(planShort.top.role).toBe('inner');
    expect(planShort.top.hasDims).toBe(false);
  });

  it('4. Chế độ Bỏ 4 lỗ góc & Lỗ chính giữa: Cạnh phủ gióng từ mép ngoài -> lỗ đầu; Cạnh lọt lòng hiện 2 đoạn đối xứng từ 2 mép đầu thanh', () => {
    // 4a. Bỏ 4 lỗ góc
    const v4Skip = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4Skip.outerBarMode = 'long';
    v4Skip.holes.skipCornerHoles = true;
    const pdSkip = computeRectangularFlange('bich-v-vuong', v4Skip, { settings })
      .punchDrawing as RectPunchDrawing;
    const planSkip = buildRectHoleDimPlan(pdSkip);

    expect(planSkip.top.startEdge?.from).toBe(0);
    expect(planSkip.top.startEdge?.fromAnchor).toBe('outer-edge');
    expect(planSkip.top.startEdge!.value).toBeGreaterThan(pdSkip.wingB);
    expect(sumChainValues(planSkip.top)).toBeCloseTo(pdSkip.outerW, 1);
    expect(planSkip.left.startEdge?.from).toBe(pdSkip.wingB);
    expect(planSkip.left.startEdge?.fromAnchor).toBe('inner-seam');
    expect(sumChainValues(planSkip.left)).toBeCloseTo(pdSkip.innerH, 1);

    // 4b. Lỗ chính giữa (1 lỗ tâm mỗi cạnh)
    const v4Center = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4Center.outerBarMode = 'long';
    v4Center.holes.mode = 'center-one';
    const pdCenter = computeRectangularFlange('bich-v-vuong', v4Center, { settings })
      .punchDrawing as RectPunchDrawing;
    const planCenter = buildRectHoleDimPlan(pdCenter);

    expect(planCenter.left.role).toBe('inner');
    expect(planCenter.left.holePositions).toHaveLength(1);
    expect(planCenter.left.steps).toEqual([]);
    expect(planCenter.left.startEdge?.from).toBe(pdCenter.wingB);
    expect(planCenter.left.endEdge?.to).toBe(pdCenter.outerH - pdCenter.wingB);
    expect(planCenter.left.startEdge?.value).toBeCloseTo(planCenter.left.endEdge!.value, 2);
    expect(sumChainValues(planCenter.left)).toBeCloseTo(pdCenter.innerH, 1);
  });

  it('5. Đồng bộ mọi biến thể (Quay trong, V8, Bích U) và xuất PDF Đột không lỗi', () => {
    const v4Inward = createParamsFromProductPreset('v4', settings).params as BichVParams;
    v4Inward.orientation = 'inward';
    v4Inward.outerBarMode = 'long';

    const v8 = createParamsFromProductPreset('bich-v8', settings).params as BichVParams;
    const bichU = createParamsFromProductPreset('bich-u-vuong', settings).params as BichUParams;
    bichU.outerBarMode = 'short';
    bichU.swapOuterBars = true;

    const r1 = computeRectangularFlange('bich-v-vuong', v4Inward, { lsx: '20005', itemNo: '1', settings });
    const r2 = computeRectangularFlange('bich-v8', v8, { lsx: '20005', itemNo: '2', settings });
    const r3 = computeRectangularFlange('bich-u-vuong', bichU, { lsx: '20005', itemNo: '3', settings });

    for (const r of [r1, r2, r3]) {
      const pd = r.punchDrawing as RectPunchDrawing;
      const plan = buildRectHoleDimPlan(pd);
      if (plan.outerAxis === 'L') {
        expect(sumChainValues(plan.top)).toBeCloseTo(pd.outerW, 1);
        expect(sumChainValues(plan.left)).toBeCloseTo(pd.innerH, 1);
      } else {
        expect(sumChainValues(plan.left)).toBeCloseTo(pd.outerH, 1);
        expect(sumChainValues(plan.top)).toBeCloseTo(pd.innerW, 1);
      }
    }

    const pdf = exportPdfToBlob(
      '20005',
      [
        { lsx: '20005', meta: { lsx: '20005', itemNo: '1', quantity: 1 }, result: r1 },
        { lsx: '20005', meta: { lsx: '20005', itemNo: '2', quantity: 1 }, result: r2 },
        { lsx: '20005', meta: { lsx: '20005', itemNo: '3', quantity: 1 }, result: r3 },
      ],
      { itemsPerPage: 2, roundSymmetricInteger: true },
    );
    expect(pdf.size).toBeGreaterThan(2000);
  });
});
