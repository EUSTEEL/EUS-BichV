import type {
  AnyFlangeParams,
  FlangeModule,
  Phase1FlangeId,
  PlannedFlangeSlot,
} from '../core/types';
import { bichUVuongModule } from './bich-u-vuong';
import { bichVVuongModule } from './bich-v-vuong';
import { vanhVTronModule } from './vanh-v-tron';

/** Danh sách các phân hệ Đợt 1 đã đăng ký và hoạt động */
export const PHASE1_FLANGE_MODULES: FlangeModule<AnyFlangeParams>[] = [
  bichVVuongModule as FlangeModule<AnyFlangeParams>,
  bichUVuongModule as FlangeModule<AnyFlangeParams>,
  vanhVTronModule as FlangeModule<AnyFlangeParams>,
];

/** Map tra cứu nhanh theo ID phân hệ */
export const FLANGE_MODULE_MAP: Record<Phase1FlangeId, FlangeModule<AnyFlangeParams>> = {
  'bich-v-vuong': bichVVuongModule as FlangeModule<AnyFlangeParams>,
  'bich-u-vuong': bichUVuongModule as FlangeModule<AnyFlangeParams>,
  'vanh-v-tron': vanhVTronModule as FlangeModule<AnyFlangeParams>,
};

/** Giao diện mở rộng chừa sẵn cho Đợt 2 (cắm thêm module mà không cần sửa core hay batch) */
export const PHASE2_PLANNED_SLOTS: PlannedFlangeSlot[] = [
  {
    id: 'bich-v-tyren-ong',
    name: 'Bích V tyren ống',
    shortName: 'V Tyren Ống',
    description: 'Phân hệ Đợt 2 — Bích V gia cường tyren cho ống gió thẳng',
    phase: 2,
  },
  {
    id: 'bich-v-tyren-cut',
    name: 'Bích V tyren cút',
    shortName: 'V Tyren Cút',
    description: 'Phân hệ Đợt 2 — Bích V gia cường tyren cho cút chuyển hướng',
    phase: 2,
  },
];

export function getFlangeModule(id: Phase1FlangeId): FlangeModule<AnyFlangeParams> {
  return FLANGE_MODULE_MAP[id];
}
