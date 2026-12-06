import type { FlangeModule, VanhVTronParams } from '../../core/types';
import { computeVanhVTron, createDefaultVanhVTronParams } from './calculator';
import { VanhVTronParamForm } from './ParamForm';
import { VanhVTronScene3D } from './Scene3D';

export const vanhVTronModule: FlangeModule<VanhVTronParams> = {
  id: 'vanh-v-tron',
  category: 'flange',
  name: 'Vành V tròn đột lỗ',
  shortName: 'Vành tròn',
  description: 'Vành phẳng tròn nguyên vòng hoặc chia 2/3/4 mảnh khớp nối Lego hình thang loe',
  phase: 1,
  createDefaultParams: createDefaultVanhVTronParams,
  compute: computeVanhVTron,
  ParamForm: VanhVTronParamForm,
  Scene3D: VanhVTronScene3D,
};

export { computeVanhVTron, createDefaultVanhVTronParams };
