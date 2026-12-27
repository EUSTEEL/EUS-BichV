import type { FlangeModule, ThanhVUParams } from '../../core/types';
import { computeThanhVU, createDefaultThanhVUParams } from './calculator';
import { ThanhVUParamForm } from './ParamForm';
import { ThanhVUScene3D } from './Scene3D';

export const thanhVUModule: FlangeModule<ThanhVUParams> = {
  id: 'thanh-v-u',
  category: 'flange',
  name: 'Thanh V / Thanh U rời',
  shortName: 'Thanh V/U',
  description:
    'Thanh V / Thanh U rời cắt theo chiều dài phôi thật L (0 bù lắp ghép), hỗ trợ vát đầu, khấu tự do & đột lỗ',
  phase: 1,
  createDefaultParams: () => createDefaultThanhVUParams('v'),
  compute: computeThanhVU,
  ParamForm: ThanhVUParamForm,
  Scene3D: ThanhVUScene3D,
};

export { computeThanhVU, createDefaultThanhVUParams };
