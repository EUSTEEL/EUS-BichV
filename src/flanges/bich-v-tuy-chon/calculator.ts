import { createDefaultRectBoltConfig } from '../../core/holeDistribution';
import { computeRectangularFlange } from '../../core/rectFlangeBase';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
} from '../../core/thicknessGeometry';
import type { BichVParams, ComputeContext, ComputedFlangeResult } from '../../core/types';

/** Bích V Tùy chọn: tự do tùy biến cánh A × B, độ dày t, bù trừ & tim lỗ dựa trên hình học V có sẵn */
export function createDefaultBichVTuyChonParams(): BichVParams {
  return {
    L: 1000,
    W: 500,
    wingA: 40,
    wingB: 45,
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
      diameter: 6,
      maxStep: 100,
    },
    bendNotch: { ...DEFAULT_BEND_NOTCH },
    mark: { ...DEFAULT_MARK_CONFIG },
    moduleSplit: { ...DEFAULT_MODULE_SPLIT, countW: 1, customLengthsW: [] },
  };
}

export function computeBichVTuyChon(
  params: BichVParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  return computeRectangularFlange('bich-v-tuy-chon', params, ctx);
}
