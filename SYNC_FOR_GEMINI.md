# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án EUS-BichV by VietEUSHP

## Tổng quan
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/`
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Trạng thái hiện tại:** Bản nâng cấp **v2.1** (Khởi tạo trắng LSX + Quy trình L→R + Lỗ đặc biệt & Cạnh phủ tự động + Chia mảnh 2 chiều L/W + Đa khung 1/2/4 + DxfPreviewModal Vàng ACI 2 Bodor Thinker + PDF 100% Đen-Trắng + Trải tấm lọc LSX/t & Dưới→Lên) đang được triển khai trên `/preview/` (nhánh `gh-pages`), chưa push `main`.

## Bản đồ Kiến trúc 3 lớp (Import một chiều: `flanges` & `batch` chỉ import từ `core`)
1. **`src/core/`**:
   - `types.ts` — Hợp đồng dữ liệu 7 sản phẩm (`bich-v-vuong`, `bich-v8`, `bich-u-vuong`, `vanh-v-tron`, `bich-v-tuy-chon`, `tai-treo-v`, `tai-treo-u`), `OuterBarMode` (`auto | long | short`), `NestingPackDirection` (`left-to-right | bottom-to-top`), `MultiViewCount` (`1 | 2 | 4`), `DxfLayerColors`, `RibbonPopoverId`, `ContextTargetKind` (`hole | body | canvas | nesting`), `ModuleSplitConfig` hỗ trợ `countW` & `customLengthsW`, nullable `customStep/edgeMin/edgeMax`. Không có trường `material`.
   - `globalSettings.ts` — Kho **Cài đặt chung** (`EUS_BICHV_GLOBAL_SETTINGS_V2`), ngưỡng tự động `autoShortOuterLongThreshold` (`2000`) & `autoShortOuterShortThreshold` (`500`), `nestingPackDirection`, `dxfColors` (`{ cut: 2, mark: 1, sheet: 8 }`).
   - `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts` — `resolveEffectiveOuterBarAxis` (Ưu tiên 1 chiều không chia, Ưu tiên 2 theo ngưỡng cài đặt), validate `Theo yêu cầu` khi thiếu Bước/Min/Max, chia mảnh chiều W cho `bich-v-tuy-chon`.
   - `nestingEngine.ts` — Gom nhóm duy nhất theo `t`, hỗ trợ cả `left-to-right` và `bottom-to-top`, nhãn chống trùng đa LSX, công tắc `laserMarkEnabled` mặc định TẮT.
   - `dxfExporter.ts` & `pdfExporter.ts` — DXF `AC1021` gán màu `ACI 2` Vàng Ô 1 Big Graph cho layer & entity `CUT` (tùy biến qua `dxfColors`), cung cấp `buildLayoutDxfPreviewData` & `buildNestingDxfPreviewSheets`; PDF Đột & PDF Trải tấm **100% Đen-Trắng `#000000`/`#FFFFFF`**, lỗ 1:1 mm (`0.22 mm`), khớp nối 4 góc & nét cắt chia W.
   - `components/`:
     - `Cad2DViewport.tsx` — Model Space `#1E242B`, fix gốc lỗi double-click bằng lazy pointer capture (`>= 4px`), lỗ tỷ lệ 1:1 mm, hỗ trợ `compactTile` & `multiViewSlot`, đúp chuột sửa Dim cả Bích vuông / Vành tròn / Tai treo.
     - `Cnc2DViewport.tsx` — Fix double-click, checkbox `Layer MARK` điều khiển trực tiếp `mark.enabled` & DXF `MARK`, bỏ chữ `Bao tổng`.
     - `TopParamRibbon.tsx` — Hàng công cụ thứ 2 dồn sát L→R, 2 nút chia lỗ + Auto Popover `customHole`, 5 Popover (`holes`, `specialHoles`, `outerBar`, `spec`, `fab`), nút `+ Thêm vào Bảng LSX` / `Lưu thay đổi` + `+ Thêm mục mới`.
     - `SmartContextMenu.tsx` — 4 chế độ (`hole | body | canvas | nesting`), chỉnh `Cạnh phủ`, chia W, chia 1/2/4 khung, mở preview PDF/DXF.
     - `DxfPreviewModal.tsx` & `PdfPreviewModal.tsx` — Bắt buộc xem trước cho mọi luồng xuất DXF và PDF (`punch` & `nesting` Đen-Trắng).
     - `NestingViewport.tsx` — Chọn phạm vi `1 mục hiện tại` | `Hàng loạt (Bảng LSX)` với bộ lọc checkbox `LSX`/`t`, nút hướng xếp `Trái → Phải` | `Dưới → Lên`, fix pointer capture & menu chuột phải `'nesting'`.
     - `GlobalSettingsModal.tsx`, `Viewport3DFrame.tsx`, `RectFlange3DMesh.tsx`, `Punch2DViewport.tsx` (kèm `NestingSheetBwSvg`), `HoleSpecEditor.tsx` (`quickSmallRoundSizes` `[4, 5, 6]`), `NumericDraftInput.tsx` (`autoFocus`, `onCancel`).
2. **`src/flanges/`**:
   - `registry.ts` — Nhóm 1 (`V Chuẩn`, `V8`, `Bích U`, `Vành Tròn`, `V Tự Chọn`) & Nhóm 2 (`Tai V`, `Tai U`).
3. **`src/batch/`**:
   - `BatchDock.tsx` — Chip `Bản nháp`, trạng thái `0 mục trong LSX`, cho phép xóa mục cuối.
   - `BatchTableViewport.tsx` — Lưới **17 cột** gọn, chỉnh trực tiếp `Chia lỗ`, popover `Lỗ ĐB`, `Cạnh phủ`, `Chia mảnh L/W`, `Ghi chú`, empty-state `0 mục`.
   - `excelTemplateExporter.ts` & `excelPasteParser.ts` — Chuẩn **17 cột** (tương thích ngược 15 cột & 9 cột).
4. **`src/App.tsx`**: Export `createEmptyInitialBatch()`, quản lý Bản nháp + Bảng LSX, Header căn giữa `CAD | Phôi 2D | 3D`, đa khung `1 / 2 / 4`, bắt buộc qua `PdfPreviewModal` & `DxfPreviewModal`.

## Lộ trình Đợt 2
- **`bich-v-tyren-ong`:** Bích V gia cường tyren ngoài cho ống gió thẳng.
- **`bich-v-tyren-cut`:** Bích V gia cường tyren ngoài cho cút chuyển hướng.
