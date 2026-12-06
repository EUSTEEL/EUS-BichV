import type { BichVParams, FlangeModule } from '../../core/types';
import { computeBichVTuyChon, createDefaultBichVTuyChonParams } from './calculator';
import { BichVTuyChonParamForm } from './ParamForm';
import { BichVTuyChonScene3D } from './Scene3D';

export const bichVTuyChonModule: FlangeModule<BichVParams> = {
  id: 'bich-v-tuy-chon',
  category: 'flange',
  name: 'Bích V Tùy chọn (A × B)',
  shortName: 'V Tùy chọn',
  description: 'Tùy biến tự do 2 cánh A × B, độ dày tôn, bù trừ & tim lỗ trên nền hình học V',
  phase: 1,
  createDefaultParams: createDefaultBichVTuyChonParams,
  compute: computeBichVTuyChon,
  ParamForm: BichVTuyChonParamForm,
  Scene3D: BichVTuyChonScene3D,
};

export { computeBichVTuyChon, createDefaultBichVTuyChonParams };
