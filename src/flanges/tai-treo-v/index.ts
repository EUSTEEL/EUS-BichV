import type { FlangeModule, TaiTreoVParams } from '../../core/types';
import { computeTaiTreoV, createDefaultTaiTreoVParams } from './calculator';
import { TaiTreoVParamForm } from './ParamForm';
import { TaiTreoVScene3D } from './Scene3D';

export const taiTreoVModule: FlangeModule<TaiTreoVParams> = {
  id: 'tai-treo-v',
  category: 'accessory',
  name: 'Tai treo V (TAITREOV)',
  shortName: 'Tai treo V',
  description: 'Tai treo ống gió chữ L chấn 1 góc 90° (14 đỉnh, bo R5, vát 5×5, dấu chấn V)',
  phase: 1,
  createDefaultParams: createDefaultTaiTreoVParams,
  compute: computeTaiTreoV,
  ParamForm: TaiTreoVParamForm,
  Scene3D: TaiTreoVScene3D,
};

export { computeTaiTreoV, createDefaultTaiTreoVParams };
