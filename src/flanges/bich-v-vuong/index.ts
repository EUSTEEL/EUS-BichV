import type { BichVParams, FlangeModule } from '../../core/types';
import { computeBichV, createDefaultBichVParams } from './calculator';
import { BichVParamForm } from './ParamForm';
import { BichVScene3D } from './Scene3D';

export const bichVVuongModule: FlangeModule<BichVParams> = {
  id: 'bich-v-vuong',
  name: 'Bích V vuông',
  shortName: 'Bích V vuông',
  description: 'Bích thép góc V 4 thanh (Quay Trong / Quay Ngoài, Ống Thường & EI)',
  phase: 1,
  createDefaultParams: createDefaultBichVParams,
  compute: computeBichV,
  ParamForm: BichVParamForm,
  Scene3D: BichVScene3D,
};

export { computeBichV, createDefaultBichVParams };
