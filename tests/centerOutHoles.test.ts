import { describe, expect, it } from 'vitest';
import {
  applyParamsPatchToWizard,
  createBlankWizardState,
  createParamsFromProductPreset,
  formatStepSummaryValue,
  isStepCompleted,
} from '../src/core/drawingWizard';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import {
  computeEdgeHoleDistribution,
  DEFAULT_OVAL_HOLE,
} from '../src/core/holeDistribution';
import { buildRectHoleDimPlan, computeRectangularFlange } from '../src/core/rectFlangeBase';
import type { BichVParams, RectBoltHoleConfig, RectPunchDrawing } from '../src/core/types';

function makeCenterOutConfig(
  customStep: number | null,
  edgeMin: number | null,
  edgeMax: number | null,
  extra?: Partial<RectBoltHoleConfig>,
): RectBoltHoleConfig {
  return {
    enabled: true,
    mode: 'center-out',
    customStep,
    edgeMin,
    edgeMax,
    skipCornerHoles: false,
    independentCornerHoles: false,
    cornerHole: { ...DEFAULT_OVAL_HOLE },
    bodyHole: { ...DEFAULT_OVAL_HOLE },
    ...extra,
  };
}

describe('Chia lỗ Từ tâm ra biên (center-out)', () => {
  const settings = createDefaultGlobalSettings();

  it('1. Cạnh phủ (mốc = tâm lỗ góc): đặt 1 lỗ tại tâm K/2 và rải đối xứng ±P khi khoảng dư nằm trong [Min, Max]', () => {
    // K_CAD = 500, wingB = 40, holeEdgeOffset = 20 -> anchorLeft = 20, anchorRight = 480
    // Tâm = 250; P = 100 -> ±100 -> 150, 250, 350; ±200 -> 50, 450 -> rem = 50 - 20 = 30
    // Với Min = 25, Max = 60 -> giữ cả 5 lỗ thân: [50, 150, 250, 350, 450] + 2 lỗ góc [20, 480]
    const dist = computeEdgeHoleDistribution({
      K_CAD: 500,
      wingB: 40,
      holeEdgeOffset: 20,
      config: makeCenterOutConfig(100, 25, 60),
      axisLabel: 'L',
      barRole: 'outer',
    });
    expect(dist.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(dist.allPositions).toEqual([20, 50, 150, 250, 350, 450, 480]);
    expect(dist.steps).toEqual([30, 100, 100, 100, 100, 30]);
  });

  it('2. Khoảng dư < Min: bỏ cặp ngoài cùng để khoảng biên nằm trong [Min, Max]', () => {
    // K_CAD = 500, anchorLeft = 20, anchorRight = 480, tâm = 250, P = 100
    // kMax = 2 -> 50 & 450 (rem = 30 < Min=50) -> bỏ cặp ±200 -> còn [150, 250, 350], rem = 130
    // Với Min = 50, Max = 140 -> 130 hợp lệ
    const dist = computeEdgeHoleDistribution({
      K_CAD: 500,
      wingB: 40,
      holeEdgeOffset: 20,
      config: makeCenterOutConfig(100, 50, 140),
      axisLabel: 'L',
      barRole: 'outer',
    });
    expect(dist.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(dist.allPositions).toEqual([20, 150, 250, 350, 480]);
    expect(dist.steps).toEqual([130, 100, 100, 130]);
  });

  it('3. Khoảng dư > Max: tự chèn cặp lỗ chốt cách mốc biên Math.round((Min+Max)/2) khi vẫn cách lỗ liền kề >= Min', () => {
    // K_CAD = 500, anchorLeft = 20, anchorRight = 480, tâm = 250, P = 100
    // Min = 40, Max = 80 -> pinOffset = round((40+80)/2) = 60
    // kMax = 2 -> rem = 30 < 40 -> bỏ cặp ±200 -> còn [150, 250, 350], rem = 130 > 80
    // Chèn cặp chốt tại 20 + 60 = 80 và 480 - 60 = 420; cách lỗ liền kề (150 - 80 = 70 >= 40) -> hợp lệ!
    const dist = computeEdgeHoleDistribution({
      K_CAD: 500,
      wingB: 40,
      holeEdgeOffset: 20,
      config: makeCenterOutConfig(100, 40, 80),
      axisLabel: 'L',
      barRole: 'outer',
    });
    expect(dist.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(dist.allPositions).toEqual([20, 80, 150, 250, 350, 420, 480]);
    expect(dist.steps).toEqual([60, 70, 100, 100, 70, 60]);
  });

  it('4. Khi chèn cặp lỗ chốt vẫn vi phạm < Min tới lỗ liền kề -> báo lỗi đỏ gọn', () => {
    // K_CAD = 500, anchor = 20..480, tâm = 250, P = 120
    // kMax = 1 -> 130, 250, 370; rem = 110
    // Với Min = 60, Max = 90 -> rem = 110 > 90; pinOffset = round((60+90)/2) = 75 -> pin = 95
    // Khoảng cách từ pin (95) tới lỗ liền kề (130) = 35 < Min (60) -> báo lỗi đỏ!
    const dist = computeEdgeHoleDistribution({
      K_CAD: 500,
      wingB: 40,
      holeEdgeOffset: 20,
      config: makeCenterOutConfig(120, 60, 90),
      axisLabel: 'L',
      barRole: 'outer',
    });
    const errs = dist.warnings.filter((w) => w.severity === 'error');
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0].message).toContain('lỗ chốt');
    expect(errs[0].message).toContain('Min 60');
  });

  it('5. Cạnh lọt lòng (barRole="inner"): mốc đo là mép đầu thanh (wingB..K-wingB) khớp DIM động', () => {
    // Bích V40x40 Quay Ngoài, L = 500, W = 300 (L_CAD = 585, W_CAD = 385, W_in = 305)
    // Cạnh lọt lòng: K_CAD = 385, wingB = 40 -> anchorLeft = 40, anchorRight = 345, tâm = 192.5
    // P = 100, Min = 30, Max = 80 -> ±100 -> 92.5, 192.5, 292.5; rem = 92.5 - 40 = 52.5 (nằm trong [30, 80])
    const params = createParamsFromProductPreset('v4', settings).params as BichVParams;
    params.L = 500;
    params.W = 300;
    params.outerBarMode = 'long';
    params.holes = makeCenterOutConfig(100, 30, 80);

    const res = computeRectangularFlange('bich-v-vuong', params, {
      lsx: '30001',
      itemNo: '1',
      settings,
    });
    expect(res.messages.filter((m) => m.severity === 'error')).toEqual([]);

    const drawing = res.punchDrawing as RectPunchDrawing;
    const plan = buildRectHoleDimPlan(drawing);
    // Cạnh trái (lọt lòng): startEdge = 52.5, steps = [100, 100], endEdge = 52.5
    expect(plan.left.startEdge?.value).toBeCloseTo(52.5, 2);
    expect(plan.left.steps.map((s) => s.value)).toEqual([100, 100]);
    expect(plan.left.endEdge?.value).toBeCloseTo(52.5, 2);
  });

  it('6. Wizard validation & summary cho chế độ Từ tâm ra biên', () => {
    const ws = createBlankWizardState(settings);
    ws.productChoice = 'v4';
    ws.holesChoice = 'punch';
    ws.holeTypeChoice = 'eus';
    ws.holeSpecChosen = true;
    ws.holeShapeChoice = 'oval';
    ws.holeDistChoice = 'center-out';
    ws.holes = makeCenterOutConfig(null, 30, 80);

    // Chưa nhập đủ P -> chưa hoàn thành bước holeType
    expect(isStepCompleted(ws, 'holeType')).toBe(false);

    // Nhập đủ P, Min, Max hợp lệ -> hoàn thành
    ws.holes = makeCenterOutConfig(120, 40, 80);
    expect(isStepCompleted(ws, 'holeType')).toBe(true);
    expect(formatStepSummaryValue(ws, 'holeType')).toContain('Từ tâm');

    // Đồng bộ ngược qua applyParamsPatchToWizard
    const fullParams = createParamsFromProductPreset('v4', settings).params as BichVParams;
    fullParams.holes = makeCenterOutConfig(150, 40, 90);
    const patched = applyParamsPatchToWizard(ws, fullParams);
    expect(patched.holeDistChoice).toBe('center-out');
    expect(patched.holes.mode).toBe('center-out');
  });
});
