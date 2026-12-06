import type { BichVParams, FlangeModule } from '../../core/types';
import { computeBichV, createDefaultBichVParams } from './calculator';
import { BichVParamForm } from './ParamForm';
import { BichVScene3D } from './Scene3D';

export const bichVVuongModule: FlangeModule<BichVParams> = {
  id: 'bich-v-vuong',
  category: 'flange',
  name: 'Bích V Chuẩn (V3 / V4 / V5)',
  shortName: 'V Chuẩn',
  description: 'Bích V tiêu chuẩn V3 (30×30), V4 (40×40), V5 (50×50) — Thường & EI-30..120',
  phase: 1,
  createDefaultParams: createDefaultBichVParams,
  compute: computeBichV,
  ParamForm: BichVParamForm,
  Scene3D: BichVScene3D,
};

export { computeBichV, createDefaultBichVParams };
