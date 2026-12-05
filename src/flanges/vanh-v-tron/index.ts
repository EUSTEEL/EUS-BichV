import type { FlangeModule, VanhVTronParams } from '../../core/types';
import { computeVanhVTron, createDefaultVanhVTronParams } from './calculator';
import { VanhVTronParamForm } from './ParamForm';
import { VanhVTronScene3D } from './Scene3D';

export const vanhVTronModule: FlangeModule<VanhVTronParams> = {
  id: 'vanh-v-tron',
  name: 'Vành V tròn đột lỗ',
  shortName: 'Vành V tròn',
  description: 'Vành phẳng mặt bích tròn nguyên vành hoặc chia 2/3/4 mảnh khớp nối Lego',
  phase: 1,
  createDefaultParams: createDefaultVanhVTronParams,
  compute: computeVanhVTron,
  ParamForm: VanhVTronParamForm,
  Scene3D: VanhVTronScene3D,
};

export { computeVanhVTron, createDefaultVanhVTronParams };
