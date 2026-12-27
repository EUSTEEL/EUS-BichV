# EUS-BichV

Web App CAD độc lập thiết kế **Bích V vuông**, **Bích U vuông** và **Vành V tròn đột lỗ (khớp nối Lego)** cho xưởng cơ khí & ống gió **EUSTEEL Hải Phòng**.

## Tính năng chính (Đợt 1)
- **Bích V vuông:** Quay Trong (ngàm vuông bù độ dày tôn `t`: `W_CAD - 2*t`, ngàm `B - t`) & Quay Ngoài (vát chéo 45° phần thừa cánh ôm giữ nguyên 4 lỗ góc), Ống Thường / EI-30 / EI-45 / EI-60 / EI-120 (cảnh báo bắt buộc `V40x40`, tim lỗ `8 mm`).
- **Bích U vuông:** Kế thừa Bích V + gờ bẻ ngoài `G`, chế độ **Hở 4 góc ngoài** (mặc định, khấu bỏ đúng `B` mỗi đầu thanh phủ bì) và **Kín 4 góc ngoài**.
- **Vành V tròn đột lỗ:** Vành phẳng đồng bộ `D_in ↔ W_rim ↔ D_out`, `BCD`, chia `1 / 2 / 3 / 4` mảnh khớp nối Lego (`rộng = sâu = W_rim / 3`, khe hở cắt laser `0.2 mm`), tự xoay góc mối nối né lỗ bulong và ưu tiên nhân bản `×N` mảnh giống nhau.
- **Lỗ bulong & liên kết:** Chế độ `V Tiêu chuẩn (< 150 mm)` và `V Theo yêu cầu (Custom)`, PA 1 đối xứng tuyệt đối `.5` trên 3D/DXF và làm tròn nguyên đối xứng trên PDF (`72 – 72`), tách riêng 4 lỗ góc & lỗ thân (Tròn / Oval), liên kết `Hàn` / `Tán đinh` (`D6`, bước `≤ 100 mm`).
- **Xuất file sản xuất:**
  - `.DXF` chuẩn `AC1021` (`$INSUNITS = 4`, 1:1 mm, 2 layer `CUT` chỉ `LWPOLYLINE` `bulge = 1` & `DIM` chỉ `DIMENSION` gốc AutoCAD).
  - `.PDF` A4 khổ ngang vector thuần, nhúng sẵn font tiếng Việt Unicode (`Roboto`), mật độ `1 mục / trang` hoặc `2 mục / trang`.
  - Quản lý **Batch LSX**: thêm/sửa/nhân bản/xóa, dán hàng loạt từ Excel / Google Sheets, xuất lẻ (`V<LSX>-<Muc>-<DDMM>`) hoặc xuất gộp cả LSX (`V<LSX>-<DDMM>`).

## Kiến trúc & Lệnh phát triển
Xem chi tiết tại [`AGENTS.md`](./AGENTS.md), [`docs/SPEC.md`](./docs/SPEC.md) và [`SYNC_FOR_GEMINI_BICHV.md`](./SYNC_FOR_GEMINI_BICHV.md).

```bash
npm install
npm test             # Chạy unit test Vitest
npm run build        # Build production
npm run build:preview # Build bản preview (--base=/EUS-BichV/preview/)
```
