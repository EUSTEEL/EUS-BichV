import type { FlangeModule, TaiTreoTuyChonParams } from '../../core/types';
import { computeTaiTreoTuyChon, createDefaultTaiTreoTuyChonParams } from './calculator';
import { TaiTreoTuyChonParamForm } from './ParamForm';
import { TaiTreoTuyChonScene3D } from './Scene3D';

export const taiTreoTuyChonModule: FlangeModule<TaiTreoTuyChonParams> = {
  id: 'tai-treo-tuy-chon',
  category: 'accessory',
  name: 'Tai Treo tùy chọn',
  shortName: 'Tai Treo TC',
  description:
    'Tai treo ống gió tùy chọn dáng V hoặc dáng U, tùy chỉnh hàng lỗ đinh tán trên cánh ôm thân ống',
  phase: 1,
  createDefaultParams: () => createDefaultTaiTreoTuyChonParams('v'),
  compute: computeTaiTreoTuyChon,
  ParamForm: TaiTreoTuyChonParamForm,
  Scene3D: TaiTreoTuyChonScene3D,
};

export { computeTaiTreoTuyChon, createDefaultTaiTreoTuyChonParams };
