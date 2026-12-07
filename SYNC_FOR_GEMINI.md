# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án EUS-BichV by VietEUSHP

## Tổng quan
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/`
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Trạng thái hiện tại:** Bản tái cấu trúc giao diện **v2.0 (AutoCAD Model Space + Thanh công cụ 2 hàng L→R + Bỏ Vật liệu + Cài đặt chung toàn App)** đang được triển khai trên `/preview/` (nhánh `gh-pages`), chưa push `main` chờ người phụ trách duyệt.

## Bản đồ Kiến trúc 3 lớp (Import một chiều: `flanges` & `batch` chỉ import từ `core`)
1. **`src/core/`**:
   - `types.ts` — Hợp đồng dữ liệu 7 sản phẩm (`bich-v-vuong`, `bich-v8`, `bich-u-vuong`, `vanh-v-tron`, `bich-v-tuy-chon`, `tai-treo-v`, `tai-treo-u`), `ViewportTab` (`cad | cnc2d | 3d | nesting | table`), `ContextTargetKind` (`hole | body | canvas`), `RibbonPopoverId`, `GlobalSettings`, `PdfExportOptions.breakPageOnLsxChange`, đã loại bỏ hoàn toàn `material`.
   - `globalSettings.ts` — Kho **Cài đặt chung toàn App** (`localStorage`: `EUS_BICHV_GLOBAL_SETTINGS_V2`), xuất/nhập JSON, bảng lỗ Oval/Tròn động (`getDynamicOvalPresets`, `getDynamicRoundPresets`), tạo tham số khởi tạo theo cài đặt (`buildDefaultParamsWithSettings`, `createNestingConfigFromSettings`).
   - `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts` — Nhận `ctx.settings` (bù lắp ghép, tim lỗ EI-120 V4/V5, bước lỗ tối đa tiêu chuẩn, dấu chấn V, `G` Bích U, đinh tán), dùng chung cho 4 bích chữ nhật.
   - `nestingEngine.ts` — Gom nhóm Trải tấm **duy nhất theo độ dày tôn (`t`)**, nhãn chống trùng đa LSX (`016-1`, `018-1`), công tắc `laserMarkEnabled` mặc định TẮT, `noLaserMark: true` cho Tai treo V/U.
   - `dxfExporter.ts` & `pdfExporter.ts` — DXF `AC1021` (`SHEET / CUT / DIM / MARK`), `paginatePdfEntries(..., breakOnLsxChange)` & `exportPdfToBlob`.
   - `components/`:
     - `Cad2DViewport.tsx` — Không gian **CAD 2D AutoCAD Model Space** (`#1E242B`) mặc định toàn màn hình, lưới bật/tắt, bảng đếm lỗ Cách B ở góc dưới trái, chỉnh trực tiếp Dim bằng đúp chuột (`InlineDimEditor`), nhận diện chuột phải theo đối tượng.
     - `TopParamRibbon.tsx` — Hàng công cụ thứ 2 L→R kèm 3 Popover sống (`Lỗ & Cách xếp lỗ`, `Quy cách V & Độ dày t`, `Gia công & Chia mảnh`).
     - `SmartContextMenu.tsx` — Menu chuột phải thông minh 3 chế độ (`hole | body | canvas`) dùng chung cho **CAD**, **Phôi 2D CNC**, và **3D** (qua raycast mesh/hitbox lỗ bulong).
     - `PdfPreviewModal.tsx` — Modal xem trước bản vẽ đột PDF trên tờ giấy trắng A4 ngang, hỗ trợ 1/2 mục/trang, ngắt trang khi đổi LSX, và nút tải PDF trực tiếp.
     - `GlobalSettingsModal.tsx` — Cửa sổ 4 tab cấu hình toàn App (Mặc định khởi động, Bảng quy chuẩn Lỗ đột, Hình học & Gia công, Trải tấm/MARK/PDF) với `NumericDraftInput`.
     - `Cnc2DViewport.tsx`, `Viewport3DFrame.tsx`, `RectFlange3DMesh.tsx` (kèm hitbox lỗ 3D), `NestingViewport.tsx`, `Punch2DViewport.tsx` (export `PreviewSlotCard`), `HoleSpecEditor.tsx`, `NumericDraftInput.tsx`.
2. **`src/flanges/`**:
   - `registry.ts` — Nhóm 1 (`V Chuẩn`, `V8`, `Bích U`, `Vành Tròn`, `V Tự Chọn`) & Nhóm 2 (`Tai V`, `Tai U`).
   - Từng phân hệ hỗ trợ `ctx.settings` trong `calculator.ts` và hitbox lỗ `'hole'` / thân `'body'` trong `Scene3D.tsx`.
3. **`src/batch/`**:
   - `BatchDock.tsx` — Dải tab mỏng `34px` dưới đáy màn hình kiểu AutoCAD Layout Tabs (`+ Thêm mục` 7 loại + `Dán Excel`).
   - `BatchTableViewport.tsx` — Bảng LSX đa dòng hỗ trợ bảng lỗ động từ `globalSettings`, Bulk Edit, nhảy về `CAD` khi bấm `Sửa`.
   - `excelTemplateExporter.ts` & `excelPasteParser.ts` — Chuẩn **15 cột** (đã bỏ cột Vật liệu, vẫn tương thích bỏ qua nhẹ nhàng nếu dán bảng cũ).
4. **`src/App.tsx`**: Composition root UI/UX v2.0 nối 2 hàng thanh công cụ ngang, Viewport toàn màn hình mặc định `CAD`, `BatchDock`, `PdfPreviewModal`, và `GlobalSettingsModal`.

## Lộ trình Đợt 2
- **`bich-v-tyren-ong`:** Bích V gia cường tyren ngoài cho ống gió thẳng.
- **`bich-v-tyren-cut`:** Bích V gia cường tyren ngoài cho cút chuyển hướng.
