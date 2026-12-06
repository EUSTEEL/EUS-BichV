import type { BichVParams, FlangeModule } from '../../core/types';
import { computeBichV8, createDefaultBichV8Params } from './calculator';
import { BichV8ParamForm } from './ParamForm';
import { BichV8Scene3D } from './Scene3D';

export const bichV8Module: FlangeModule<BichVParams> = {
  id: 'bich-v8',
  category: 'flange',
  name: 'Bích V8 (V80×30)',
  shortName: 'V8 (80×30)',
  description: 'Bích V80×30 cố định cánh ôm 30 × cánh lỗ 80, nhét trong lòng ống',
  phase: 1,
  createDefaultParams: createDefaultBichV8Params,
  compute: computeBichV8,
  ParamForm: BichV8ParamForm,
  Scene3D: BichV8Scene3D,
};

export { computeBichV8, createDefaultBichV8Params };
