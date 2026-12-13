import { createDefaultRectBoltConfig } from '../../core/holeDistribution';
import { computeRectangularFlange } from '../../core/rectFlangeBase';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
} from '../../core/thicknessGeometry';
import type { BichVParams, ComputeContext, ComputedFlangeResult } from '../../core/types';

/** Mặc định khi mở app: Bích V vuông, Ống thường, V40×40 dày 2 mm, Quay Ngoài, lỗ Oval 10×14 */
export function createDefaultBichVParams(): BichVParams {
  return {
    L: 1000,
    W: 500,
    wingA: 40,
    wingB: 40,
    thickness: 2,
    ductType: 'normal',
    orientation: 'outward',
    customOffset: null,
    holeEdgeOffset: null,
    outerBarMode: 'auto',
    swapOuterBars: false,
    holes: createDefaultRectBoltConfig(),
    rivet: {
      mode: 'weld',
      diameter: 4,
      maxStep: 100,
    },
    bendNotch: { ...DEFAULT_BEND_NOTCH },
    mark: { ...DEFAULT_MARK_CONFIG },
    moduleSplit: { ...DEFAULT_MODULE_SPLIT },
  };
}

export function computeBichV(params: BichVParams, ctx?: ComputeContext): ComputedFlangeResult {
  return computeRectangularFlange('bich-v-vuong', params, ctx);
}
