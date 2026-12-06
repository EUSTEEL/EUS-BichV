# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án EUS-BichV

## Tổng quan
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/`
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Trạng thái hiện tại:** Đợt 1 bản hoàn thiện v1.1 trên `/preview/` (nhánh `gh-pages`), chưa push `main` chờ duyệt cuối.

## Bản đồ Kiến trúc 3 lớp (Import một chiều: `flanges` & `batch` chỉ import từ `core`)
1. **`src/core/`**:
   - `types.ts` — Hợp đồng dữ liệu, `RectGeometryMode`, công tắc `holes.enabled` / `independentCornerHoles`, `ContextMenuItem`.
   - `thicknessGeometry.ts` — 3 nhóm hình học (`inward`, `outward-wrap`, `outward-insert`), `V80×30` (`A=30, B=80`), kiểm tra EI-120, mép ống 3D (`+8/+0 mm`).
   - `holeDistribution.ts` — Chia lỗ Tiêu chuẩn / Custom, xử lý `.5` CNC vs làm tròn PDF, mặc định `Oval 10×14`, lỗ đinh tán.
   - `rectFlangeBase.ts` — Dựng 4 thanh phôi 2D CNC (vát `A/2` V thường, khấu vuông `B` & thụt `t` cho `EI / V80×30 / Bích U`, gờ `G` chạy suốt thanh phủ bì Bích U) & bản vẽ đột 2D.
   - `dxfExporter.ts` — Xuất DXF `AC1021` (`$INSUNITS = 4`, đúng 2 layer `CUT` & `DIM`).
   - `pdfExporter.ts` — Xuất PDF A4 ngang (`Roboto` Unicode offline, `1 mục / trang` & `2 mục / trang`, phóng to `LSX`, ẩn dòng trống, dọn sạch chữ thừa).
   - `fileNaming.ts` — Chuẩn hóa `V<LSX>-<Muc>-<DDMM>` & `V<LSX>-<DDMM>`, xử lý sạch khi trống `LSX` hoặc `Mục số`.
   - `components/` — `NumericDraftInput`, `NumberInput`, `ThicknessPicker`, `HoleSpecEditor`, `RectFlangeParamFields`, `RectFlange3DMesh`, `Viewport3DFrame` (menu chuột phải & đúp chuột trái trên 3D), `Cnc2DViewport` (tách nhãn không chồng Dim), `Punch2DViewport` (xem trước trực tiếp 1 mục/trang & 2 mục/trang).
2. **`src/flanges/`**:
   - `registry.ts`, `bich-v-vuong/`, `bich-u-vuong/`, `vanh-v-tron/` (mộng Lego hình thang loe `0.80w → 1.20w`, khe `0.2 mm`, đổi toàn bộ `BCD` → `ĐK vòng lỗ`).
3. **`src/batch/`**:
   - `BatchDock.tsx`, `ExcelPasteModal.tsx`, `excelPasteParser.ts`.

## Lộ trình Đợt tiếp theo (Đợt 2)
- **`bich-v-tyren-ong`:** Bích V gia cường tyren ngoài cho ống gió thẳng.
- **`bich-v-tyren-cut`:** Bích V gia cường tyren ngoài cho cút chuyển hướng.
- **Trải phôi xếp tấm theo khổ tôn chọn sẵn để xuất PDF:** Cho phép chọn khổ tôn xưởng (`1200×2400`, `1250×2500`, `1500×3000`, `1500×6000` hoặc nhập tự do), tự động xếp gọn các thanh/mảnh cả LSX lên từng tấm tôn, thống kê số tấm & tỷ lệ sử dụng tôn, xuất bản vẽ PDF xếp tấm trực tiếp cho tổ cắt.
