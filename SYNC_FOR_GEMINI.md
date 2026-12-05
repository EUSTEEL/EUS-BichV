# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án EUS-BichV

## Tổng quan
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/`
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Phạm vi Đợt 1:** Bích V vuông (`bich-v-vuong`), Bích U vuông (`bich-u-vuong`), Vành V tròn đột lỗ + khớp Lego (`vanh-v-tron`), quản lý Batch LSX (dán Excel/Sheets, xuất lẻ/gộp DXF `AC1021` & PDF A4 ngang).

## Bản đồ Kiến trúc 3 lớp
1. **`src/core/`** (không phụ thuộc `flanges`/`batch`):
   - `types.ts` — Hợp đồng dữ liệu dùng chung và giao diện `FlangeModule` (đã định nghĩa sẵn slot Đợt 2: `bich-v-tyren-ong`, `bich-v-tyren-cut`).
   - `thicknessGeometry.ts` — Tính `L_CAD / W_CAD`, kiểm tra EI-120, quy ước mép miệng ống 3D (`+8 mm` / `+0 mm`).
   - `holeDistribution.ts` — Chia lỗ Tiêu chuẩn (`< 150 mm`), Theo yêu cầu (`step`, `edgeMin`, `edgeMax`), xử lý PA 1 (`72.5` CNC vs `72` PDF), lỗ góc/thân độc lập, đinh tán cánh ôm.
   - `geometry2d.ts` — Dựng biên `LWPOLYLINE` (chữ nhật, vát 45°, ngàm vuông `B-t`, gờ U hở/kín 4 góc, lỗ tròn/oval `bulge = 1`, cung tròn vành Lego `bulge = tan(Δθ/4)`).
   - `rectFlangeBase.ts` — Lõi dựng 4 thanh 2D CNC & khung 2D PDF dùng chung cho họ bích chữ nhật (V & U).
   - `dxfExporter.ts` — Xuất DXF `AC1021` bằng `@tarikjabiri/dxf`, `$INSUNITS = 4`, đúng 2 layer `CUT` & `DIM`.
   - `pdfExporter.ts` — Xuất PDF A4 ngang bằng `jsPDF` nhúng font Roboto Unicode offline (`1 mục/trang` & `2 mục/trang`).
   - `fileNaming.ts` — Chuẩn hóa tên file `V<LSX>-<Muc>-<DDMM>` và `V<LSX>-<DDMM>`.
2. **`src/flanges/`** (chỉ import từ `../core`):
   - `registry.ts` — Đăng ký phân hệ Đợt 1 & khai báo kế hoạch Đợt 2.
   - `bich-v-vuong/`, `bich-u-vuong/`, `vanh-v-tron/` — Mỗi phân hệ gồm `calculator.ts`, `Scene3D.tsx`, `ParamForm.tsx`, `index.ts`.
3. **`src/batch/`** (chỉ import từ `../core`):
   - Quản lý danh sách nhiều mục trong cùng 1 LSX, dán hàng loạt từ Excel/Google Sheets, chuyển mục xem ngay 3D/2D/PDF, xuất lẻ hoặc xuất gộp cả LSX.

## Quy trình Preview & Phát hành
1. Chạy `npm test` và `npm run build` đạt 0 lỗi.
2. Build bản thử nghiệm: `npm run build:preview` (`vite build --base=/EUS-BichV/preview/`).
3. Đẩy thư mục đầu ra **chỉ vào đường dẫn `preview/` trên nhánh `gh-pages`** (giữ nguyên trang chính nếu có, **không push lên `main`** cho tới khi được duyệt).
4. Sau khi người dùng duyệt bản preview: mới tiến hành push `main` và deploy bản chính thức lên root `gh-pages`.

## Kế hoạch Đợt 2 (đã chừa sẵn interface)
- `bich-v-tyren-ong`: Bích V gia cường tyren cho ống thẳng.
- `bich-v-tyren-cut`: Bích V gia cường tyren cho cút.
Chỉ cần thêm thư mục phân hệ mới trong `src/flanges/` và đăng ký tại `src/flanges/registry.ts` — không cần sửa lõi `src/core/` hay `src/batch/`.
