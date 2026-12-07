import { createDefaultRectBoltConfig } from '../../core/holeDistribution';
import { computeRectangularFlange } from '../../core/rectFlangeBase';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
} from '../../core/thicknessGeometry';
import type { BichVParams, ComputeContext, ComputedFlangeResult } from '../../core/types';

/** Mặc định V8 (V80×30): cố định cánh ôm A = 30, cánh lỗ B = 80, cánh ôm nhét trong lòng ống */
export function createDefaultBichV8Params(): BichVParams {
  return {
    L: 1000,
    W: 500,
    wingA: 30,
    wingB: 80,
    thickness: 3,
    ductType: 'normal',
    orientation: 'outward',
    customOffset: null,
    holeEdgeOffset: null,
    outerBarMode: 'auto',
    swapOuterBars: false,
    holes: createDefaultRectBoltConfig(),
    rivet: {
      mode: 'weld',
      diameter: 6,
      maxStep: 100,
    },
    bendNotch: { ...DEFAULT_BEND_NOTCH },
    mark: { ...DEFAULT_MARK_CONFIG },
    moduleSplit: { ...DEFAULT_MODULE_SPLIT },
  };
}

export function computeBichV8(params: BichVParams, ctx?: ComputeContext): ComputedFlangeResult {
  return computeRectangularFlange(
    'bich-v8',
    { ...params, wingA: 30, wingB: 80, ductType: 'normal' },
    ctx,
  );
}
