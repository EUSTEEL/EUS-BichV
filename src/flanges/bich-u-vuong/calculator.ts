import { createDefaultRectBoltConfig } from '../../core/holeDistribution';
import { computeRectangularFlange } from '../../core/rectFlangeBase';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
} from '../../core/thicknessGeometry';
import type { BichUParams, ComputeContext, ComputedFlangeResult } from '../../core/types';

export function createDefaultBichUParams(): BichUParams {
  return {
    L: 1000,
    W: 500,
    wingA: 40,
    wingB: 40,
    lipG: 10,
    closedCorners: false, // Hở 4 góc ngoài mặc định
    thickness: 2,
    ductType: 'EI-60',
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

export function computeBichU(params: BichUParams, ctx?: ComputeContext): ComputedFlangeResult {
  return computeRectangularFlange('bich-u-vuong', params, ctx);
}
