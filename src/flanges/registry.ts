import type { AnyFlangeParams, FlangeModule, Phase1FlangeId } from '../core/types';
import { bichUVuongModule } from './bich-u-vuong';
import { bichVTuyChonModule } from './bich-v-tuy-chon';
import { bichVVuongModule } from './bich-v-vuong';
import { bichV8Module } from './bich-v8';
import { taiTreoTuyChonModule } from './tai-treo-tuy-chon';
import { taiTreoUModule } from './tai-treo-u';
import { taiTreoVModule } from './tai-treo-v';
import { thanhVUModule } from './thanh-v-u';
import { vanhVTronModule } from './vanh-v-tron';

/** Nhóm 1 — Hệ Bích & Thanh rời (6 phân hệ, trong đó bich-v-vuong tách thành V3 / V4 / V5 trên UI) */
export const FLANGE_CATEGORY_MODULES: FlangeModule<AnyFlangeParams>[] = [
  bichVVuongModule as FlangeModule<AnyFlangeParams>,
  bichV8Module as FlangeModule<AnyFlangeParams>,
  bichUVuongModule as FlangeModule<AnyFlangeParams>,
  vanhVTronModule as FlangeModule<AnyFlangeParams>,
  bichVTuyChonModule as FlangeModule<AnyFlangeParams>,
  thanhVUModule as FlangeModule<AnyFlangeParams>,
];

/** Nhóm 2 — Tai Treo (3 loại: Tai V, Tai U, Tai Treo tùy chọn) */
export const ACCESSORY_CATEGORY_MODULES: FlangeModule<AnyFlangeParams>[] = [
  taiTreoVModule as FlangeModule<AnyFlangeParams>,
  taiTreoUModule as FlangeModule<AnyFlangeParams>,
  taiTreoTuyChonModule as FlangeModule<AnyFlangeParams>,
];

/** Toàn bộ 9 phân hệ hiện hoạt đã đăng ký */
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
  'thanh-v-u': thanhVUModule as FlangeModule<AnyFlangeParams>,
  'tai-treo-v': taiTreoVModule as FlangeModule<AnyFlangeParams>,
  'tai-treo-u': taiTreoUModule as FlangeModule<AnyFlangeParams>,
  'tai-treo-tuy-chon': taiTreoTuyChonModule as FlangeModule<AnyFlangeParams>,
};

export function getFlangeModule(id: Phase1FlangeId): FlangeModule<AnyFlangeParams> {
  return FLANGE_MODULE_MAP[id] ?? FLANGE_MODULE_MAP['bich-v-vuong'];
}
