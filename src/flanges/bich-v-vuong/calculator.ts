import { createDefaultRectBoltConfig } from '../../core/holeDistribution';
import { computeRectangularFlange } from '../../core/rectFlangeBase';
import type { BichVParams, ComputedFlangeResult } from '../../core/types';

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
