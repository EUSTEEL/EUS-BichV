import { describe, expect, it } from 'vitest';
import { createParamsFromProductPreset } from '../src/core/drawingWizard';
import {
  exportNestingSheetToDxf,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { DEFAULT_OVAL_HOLE, DEFAULT_ROUND_HOLE } from '../src/core/holeDistribution';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { exportPdfToBlob } from '../src/core/pdfExporter';
import { buildRectHoleDimPlan, computeRectangularFlange } from '../src/core/rectFlangeBase';
import type { BichVParams, RectPunchDrawing } from '../src/core/types';

describe('Sửa lỗ từng cạnh / Tự do (customEdgeHoles)', () => {
  const settings = createDefaultGlobalSettings();

  function makeBaseV4Params(): BichVParams {
    const p = createParamsFromProductPreset('v4', settings).params as BichVParams;
    p.L = 600;
    p.W = 400;
    p.outerBarMode = 'long';
    return p;
  }

  it('1. Khi customEdgeHoles là undefined hoặc toàn bộ mode = inherit -> bất biến 100% so với đơn chuẩn', () => {
    const baseParams = makeBaseV4Params();
    const inheritParams: BichVParams = {
      ...baseParams,
      holes: {
        ...baseParams.holes,
        customEdgeHoles: {
          top: { mode: 'inherit' },
          bottom: { mode: 'inherit' },
          left: { mode: 'inherit' },
          right: { mode: 'inherit' },
        },
      },
    };

    const baseRes = computeRectangularFlange('bich-v-vuong', baseParams, {
      lsx: '31001',
      itemNo: '1',
      settings,
    });
    const inheritRes = computeRectangularFlange('bich-v-vuong', inheritParams, {
      lsx: '31001',
      itemNo: '1',
      settings,
    });

    const baseDrawing = baseRes.punchDrawing as RectPunchDrawing;
    const inheritDrawing = inheritRes.punchDrawing as RectPunchDrawing;

    expect(inheritDrawing.holes).toEqual(baseDrawing.holes);
    expect(inheritDrawing.hasCustomEdgeHoles).toBeFalsy();
    expect(inheritRes.cncParts.length).toBe(baseRes.cncParts.length);

    const plan = buildRectHoleDimPlan(inheritDrawing);
    expect(plan.hasAsymmetricTopBottom).toBe(false);
    expect(plan.hasAsymmetricLeftRight).toBe(false);
    expect(plan.bottom).toBeNull();
    expect(plan.right).toBeNull();
  });

  it('2. Chế độ rule riêng cho cạnh Dưới và Tự do hoàn toàn cho cạnh Phải -> 4 thanh độc lập, DIM 4 cạnh, PDF & DXF ACI 2 / CIRCLE', () => {
    const params = makeBaseV4Params();
    params.holes = {
      ...params.holes,
      enabled: true,
      mode: 'standard',
      customEdgeHoles: {
        // Cạnh Dưới: đổi quy luật riêng sang Từ tâm ra biên P=150, lỗ Tròn Ø12, tim Y = 22
        bottom: {
          mode: 'rule',
          rule: {
            enabled: true,
            mode: 'center-out',
            customStep: 150,
            edgeMin: 40,
            edgeMax: 120,
            skipCornerHoles: false,
            independentCornerHoles: false,
            cornerHole: { ...DEFAULT_ROUND_HOLE, diameter: 12 },
            bodyHole: { ...DEFAULT_ROUND_HOLE, diameter: 12 },
            holeEdgeOffset: 22,
          },
        },
        // Cạnh Phải (lọt lòng): tự do 2 lỗ bất đối xứng gồm 1 lỗ Tròn Ø10 và 1 lỗ Oval 9x15
        right: {
          mode: 'free',
          freeHoles: [
            {
              id: 'r1',
              pos: 120,
              role: 'body',
              spec: { ...DEFAULT_ROUND_HOLE, diameter: 10 },
              edgeOffsetY: 18,
            },
            {
              id: 'r2',
              pos: 310,
              role: 'body',
              spec: { ...DEFAULT_OVAL_HOLE, ovalWidth: 9, ovalLength: 15 },
              edgeOffsetY: 24,
            },
          ],
        },
      },
    };

    const res = computeRectangularFlange('bich-v-vuong', params, {
      lsx: '31002',
      itemNo: '1',
      settings,
    });
    expect(res.messages.filter((m) => m.severity === 'error')).toEqual([]);

    const drawing = res.punchDrawing as RectPunchDrawing;
    expect(drawing.hasCustomEdgeHoles).toBe(true);

    // 4 thanh CNC độc lập vì Trên ≠ Dưới và Trái ≠ Phải
    expect(res.cncParts.length).toBe(4);
    expect(res.cncParts.every((p) => p.quantity === 1)).toBe(true);

    // DIM động tự hiện thêm cạnh Dưới & cạnh Phải
    const plan = buildRectHoleDimPlan(drawing);
    expect(plan.hasAsymmetricTopBottom).toBe(true);
    expect(plan.hasAsymmetricLeftRight).toBe(true);
    expect(plan.bottom).toBeDefined();
    expect(plan.right).toBeDefined();
    expect(plan.right!.startEdge?.value).toBeCloseTo(120 - drawing.wingB, 2);
    expect(plan.right!.steps.map((s) => s.value)).toEqual([190]);
    expect(plan.right!.endEdge?.value).toBeCloseTo(drawing.outerH - drawing.wingB - 310, 2);

    // Kiểm tra tọa độ tim lỗ Y riêng trên cạnh Phải
    const rightHoles = drawing.holes.filter((h) => h.edge === 'right');
    expect(rightHoles.length).toBe(2);
    expect(rightHoles[0].cx).toBeCloseTo(drawing.outerW - 18, 4);
    expect(rightHoles[1].cx).toBeCloseTo(drawing.outerW - 24, 4);

    // Kiểm tra PDF Đột xuất thành công (100% Đen-Trắng không lỗi)
    const pdfBlob = exportPdfToBlob(
      '31002',
      [{ lsx: '31002', meta: { lsx: '31002', itemNo: '1', quantity: 1 }, result: res }],
      { itemsPerPage: 2, roundSymmetricInteger: true },
    );
    expect(pdfBlob.size).toBeGreaterThan(2000);

    // Kiểm tra DXF đơn: không có ACI 4 (Cyan), lỗ tròn xuất CIRCLE, lỗ oval xuất LWPOLYLINE
    const dxfStr = exportSingleItemToDxf(res, { includeDim: false });
    expect(dxfStr).not.toMatch(/\n\s*62\n\s*4\n/);
    expect(dxfStr).toContain('\nCIRCLE\n');
    expect(dxfStr).toContain('\nLWPOLYLINE\n');

    // Kiểm tra Trải tấm Nesting + DXF tấm
    const nesting = computeNestingLayout(
      [
        {
          id: 'custom-edge-1',
          lsx: '31002',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          computed: res,
        },
      ],
      DEFAULT_NESTING_CONFIG,
    );
    expect(nesting.sheets.length).toBeGreaterThan(0);
    expect(nesting.sheets[0].placements.length).toBe(4);
    const { dxfText: sheetDxf } = exportNestingSheetToDxf(nesting.sheets[0], false);
    expect(sheetDxf).not.toMatch(/\n\s*62\n\s*4\n/);
    expect(sheetDxf).toContain('\nCIRCLE\n');
  });
});
