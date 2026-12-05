import { createDefaultRectBoltConfig } from '../../core/holeDistribution';
import { computeRectangularFlange } from '../../core/rectFlangeBase';
import type { BichUParams, ComputedFlangeResult } from '../../core/types';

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
    swapOuterBars: false,
    holes: createDefaultRectBoltConfig(),
    rivet: {
      mode: 'weld',
      diameter: 6,
      maxStep: 100,
    },
  };
}

export function computeBichU(params: BichUParams): ComputedFlangeResult {
  return computeRectangularFlange('bich-u-vuong', params);
}
