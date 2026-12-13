import type { FlangeItemMeta, VMaterial } from './types';

/** Danh sách lựa chọn `Vật Liệu V` hiển thị trên giao diện (theo thứ tự nút bấm). */
export const V_MATERIAL_OPTIONS: ReadonlyArray<{ id: VMaterial; label: string }> = [
  { id: 'default', label: 'Mặc định' },
  { id: 'electro', label: 'Mạ Điện Phân' },
  { id: 'hot-dip', label: 'Mạ Nhúng Nóng' },
];

/** Nhãn hiển thị của `Vật Liệu V` (dùng cho giao diện & Bảng Vẽ Hàng Loạt). */
export function formatVMaterialLabel(v: VMaterial | null | undefined): string {
  if (v === 'electro') return 'Mạ Điện Phân';
  if (v === 'hot-dip') return 'Mạ Nhúng Nóng';
  return 'Mặc định';
}

/**
 * Dòng `Vật liệu V:` in lên PDF Đột.
 * Trả về `null` với `Mặc định` (hoặc khi chưa thiết lập) → KHÔNG in dòng nào.
 */
export function getVMaterialPdfValue(meta: Pick<FlangeItemMeta, 'vMaterial'> | null | undefined): string | null {
  const v = meta?.vMaterial;
  if (v === 'electro' || v === 'hot-dip') return formatVMaterialLabel(v);
  return null;
}

/** Nhãn dòng thông số trên PDF Đột. */
export const V_MATERIAL_PDF_LABEL = 'Vật liệu V:';
