# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án EUS-BichV by VietEUSHP

## Tổng quan
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/`
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Trạng thái hiện tại:** Bản nâng cấp **v1.3** đã triển khai đầy đủ trên `/preview/` (nhánh `gh-pages`), chưa push `main` chờ người phụ trách duyệt.

## Bản đồ Kiến trúc 3 lớp (Import một chiều: `flanges` & `batch` chỉ import từ `core`)
1. **`src/core/`**:
   - `types.ts` — Hợp đồng dữ liệu cho đủ 7 sản phẩm (`bich-v-vuong`, `bich-v8`, `bich-u-vuong`, `vanh-v-tron`, `bich-v-tuy-chon`, `tai-treo-v`, `tai-treo-u`), `HoleMode` (`standard | custom | center-one`), `ViewportTab` (`3d | cnc2d | punch2d | nesting | table`), `FlangeItemMeta.lsx`, `FlatPart2D.noLaserMark / pdfLabel / pdfLabelPos`, `NestingSheetConfig.laserMarkEnabled`.
   - `thicknessGeometry.ts` — 3 nhóm hình học Bích V/U, mở rộng `EI-120` cho cả `V4 (8 mm)` & `V5 (10 mm)` (chỉ báo lỗi `EI120_REQUIRES_V4_OR_V5` ở `V3`), và `resolveModuleSplitPlan` (chia đều `L_in/k`, chia lệch phân bổ nửa bù `+2.5 / -1.5 mm` vào 2 khung C, giữ nguyên đoạn giữa).
   - `holeDistribution.ts` — Bảng lỗ Oval thống nhất (`D8 = 10×14`, `D10 = 11×15`, `D12 = 13×17`), `DEFAULT_ACCESSORY_OVAL_HOLE`, chế độ `center-one` (`1 lỗ giữa mỗi cạnh`), `formatHoleBoltTag`, `areHoleSpecsEqual`.
   - `rectFlangeBase.ts` — Dùng chung cho 4 bích chữ nhật (`V Chuẩn`, `V8`, `Bích U`, `V Tùy chọn`), sửa góc xoay 4 lỗ góc theo `swapOuterBars`, hỗ trợ chia module chiều L trên cả `swapOuterBars = true` & `false`, vị trí `pdfLabelPos` an toàn trên cánh ôm `A`, khối thông tin PDF đếm lỗ theo Cách B.
   - `nestingEngine.ts` — Công tắc `laserMarkEnabled: false` mặc định (độc lập PDF), `resolveNestingTagMap` chống trùng đa LSX (`016-1`, `018-1`), xếp lưới cho vật tư phụ `accessory-rect` (`Tai treo V/U`, không bao giờ khắc `MARK`), Co-Edge `0 mm`, Arc Nesting.
   - `dxfExporter.ts` — Xuất DXF `AC1021` (`$INSUNITS = 4`, layer `CUT / DIM / MARK`, Nesting Kiểu B `SHEET / CUT / MARK` đóng `.ZIP`), hỗ trợ bố trí `Tai treo V/U`.
   - `pdfExporter.ts` — Xuất PDF A4 ngang (`Roboto` Unicode offline): `paginatePdfEntries` tự ngắt trang theo `LSX` ở chế độ `2 mục/trang`, `drawAccessoryInSlot` cho Tai treo V/U, và `drawNestingSheetPage` v1.3 (bỏ `SƠ ĐỒ TRẢI TẤM`, xóa bảng chi tiết dưới, phóng to tối đa tấm tôn + in đậm số mục `pdfLabel` an toàn độc lập `MARK`).
   - `components/` — `ContextMenuOverlay` (dùng chung 3D + 2D CNC + PDF), `RectFlangeParamFields` (2 tầng 80/20), `RectFlange3DMesh` (hệ tọa độ chuẩn L=X/W=Y, lắp ghép module 3D cụm khung C + tự ẩn ống khi chia L), `HoleSpecEditor` (đã bỏ dropdown Hướng rãnh), `Viewport3DFrame`, `Cnc2DViewport`, `Punch2DViewport`, `NestingViewport` (có công tắc `Khắc MARK (DXF)` nổi bật).
2. **`src/flanges/`**:
   - `registry.ts` — Tách 2 nhóm `FLANGE_CATEGORY_MODULES` (5 loại) & `ACCESSORY_CATEGORY_MODULES` (2 loại).
   - Nhóm 1 (Hệ Bích): `bich-v-vuong/`, `bich-v8/`, `bich-u-vuong/`, `vanh-v-tron/`, `bich-v-tuy-chon/`.
   - Nhóm 2 (Vật tư phụ): `tai-treo-v/` (14 đỉnh Lisp `TAITREOV`, 3D chữ L 90°), `tai-treo-u/` (20 đỉnh Lisp `TAITREOU`, 3D chữ U 2 nếp 90°).
3. **`src/batch/`**:
   - `BatchTableViewport.tsx` — Tab thứ 5 `Bảng LSX` đa LSX, 7 sản phẩm, Bulk Edit hàng loạt, nhảy về 3D (`Sửa`).
   - `excelTemplateExporter.ts` — Xuất file Excel mẫu `EUS-BichV-Mau-LSX.xlsx` (SheetJS `xlsx`, 2 sheet).
   - `BatchDock.tsx`, `ExcelPasteModal.tsx`, `excelPasteParser.ts` (hỗ trợ đa LSX & đủ 7 sản phẩm).

## Lộ trình Đợt 2
- **`bich-v-tyren-ong`:** Bích V gia cường tyren ngoài cho ống gió thẳng.
- **`bich-v-tyren-cut`:** Bích V gia cường tyren ngoài cho cút chuyển hướng.
