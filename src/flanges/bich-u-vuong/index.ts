import type { BichUParams, FlangeModule } from '../../core/types';
import { computeBichU, createDefaultBichUParams } from './calculator';
import { BichUParamForm } from './ParamForm';
import { BichUScene3D } from './Scene3D';

export const bichUVuongModule: FlangeModule<BichUParams> = {
  id: 'bich-u-vuong',
  category: 'flange',
  name: 'Bích U vuông',
  shortName: 'Bích U',
  description: 'Bích U có gờ bẻ ngoài G (Hở 4 góc mặc định / Kín 4 góc tùy chọn)',
  phase: 1,
  createDefaultParams: createDefaultBichUParams,
  compute: computeBichU,
  ParamForm: BichUParamForm,
  Scene3D: BichUScene3D,
};

export { computeBichU, createDefaultBichUParams };
