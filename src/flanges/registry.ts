import type {
  AnyFlangeParams,
  FlangeModule,
  Phase1FlangeId,
  PlannedFlangeSlot,
} from '../core/types';
import { bichUVuongModule } from './bich-u-vuong';
import { bichVTuyChonModule } from './bich-v-tuy-chon';
import { bichVVuongModule } from './bich-v-vuong';
import { bichV8Module } from './bich-v8';
import { taiTreoUModule } from './tai-treo-u';
import { taiTreoVModule } from './tai-treo-v';
import { vanhVTronModule } from './vanh-v-tron';

/** Nhóm 1 — Hệ Bích (5 loại) */
export const FLANGE_CATEGORY_MODULES: FlangeModule<AnyFlangeParams>[] = [
  bichVVuongModule as FlangeModule<AnyFlangeParams>,
  bichV8Module as FlangeModule<AnyFlangeParams>,
  bichUVuongModule as FlangeModule<AnyFlangeParams>,
  vanhVTronModule as FlangeModule<AnyFlangeParams>,
  bichVTuyChonModule as FlangeModule<AnyFlangeParams>,
];

/** Nhóm 2 — Vật tư phụ (2 loại) */
export const ACCESSORY_CATEGORY_MODULES: FlangeModule<AnyFlangeParams>[] = [
  taiTreoVModule as FlangeModule<AnyFlangeParams>,
  taiTreoUModule as FlangeModule<AnyFlangeParams>,
];

/** Toàn bộ 7 phân hệ hiện hoạt đã đăng ký */
export const PHASE1_FLANGE_MODULES: FlangeModule<AnyFlangeParams>[] = [
  ...FLANGE_CATEGORY_MODULES,
  ...ACCESSORY_CATEGORY_MODULES,
];

/** Map tra cứu nhanh theo ID phân hệ */
export const FLANGE_MODULE_MAP: Record<Phase1FlangeId, FlangeModule<AnyFlangeParams>> = {
  'bich-v-vuong': bichVVuongModule as FlangeModule<AnyFlangeParams>,
  'bich-v8': bichV8Module as FlangeModule<AnyFlangeParams>,
  'bich-u-vuong': bichUVuongModule as FlangeModule<AnyFlangeParams>,
  'vanh-v-tron': vanhVTronModule as FlangeModule<AnyFlangeParams>,
  'bich-v-tuy-chon': bichVTuyChonModule as FlangeModule<AnyFlangeParams>,
  'tai-treo-v': taiTreoVModule as FlangeModule<AnyFlangeParams>,
  'tai-treo-u': taiTreoUModule as FlangeModule<AnyFlangeParams>,
};

/** Giao diện mở rộng chừa sẵn cho Đợt 2 */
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
  return FLANGE_MODULE_MAP[id] ?? FLANGE_MODULE_MAP['bich-v-vuong'];
}
