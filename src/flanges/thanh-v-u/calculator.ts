import {
  computeStandaloneBar,
  createDefaultThanhVUParams,
} from '../../core/standaloneBarBase';
import type { ComputeContext, ComputedFlangeResult, ThanhVUParams } from '../../core/types';

export { createDefaultThanhVUParams };

export function computeThanhVU(
  params: ThanhVUParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  return computeStandaloneBar(params, ctx);
}
