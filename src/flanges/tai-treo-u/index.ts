import type { FlangeModule, TaiTreoUParams } from '../../core/types';
import { computeTaiTreoU, createDefaultTaiTreoUParams } from './calculator';
import { TaiTreoUParamForm } from './ParamForm';
import { TaiTreoUScene3D } from './Scene3D';

export const taiTreoUModule: FlangeModule<TaiTreoUParams> = {
  id: 'tai-treo-u',
  category: 'accessory',
  name: 'Tai treo U (TAITREOU)',
  shortName: 'Tai treo U',
  description: 'Tai treo ống gió chữ U chấn 2 góc 90° (20 đỉnh, bo R5, vát 5×5, 2 dấu chấn V)',
  phase: 1,
  createDefaultParams: createDefaultTaiTreoUParams,
  compute: computeTaiTreoU,
  ParamForm: TaiTreoUParamForm,
  Scene3D: TaiTreoUScene3D,
};

export { computeTaiTreoU, createDefaultTaiTreoUParams };
