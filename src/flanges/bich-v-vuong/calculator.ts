import { createDefaultRectBoltConfig } from '../../core/holeDistribution';
import { computeRectangularFlange } from '../../core/rectFlangeBase';
import type { BichVParams, ComputedFlangeResult } from '../../core/types';

export function createDefaultBichVParams(): BichVParams {
  return {
    L: 1000,
    W: 500,
    wingA: 40,
    wingB: 40,
    thickness: 2,
    ductType: 'normal',
    orientation: 'inward',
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

export function computeBichV(params: BichVParams): ComputedFlangeResult {
  return computeRectangularFlange('bich-v-vuong', params);
}
