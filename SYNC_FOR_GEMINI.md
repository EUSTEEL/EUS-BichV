# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án EUS-BichV

## Tổng quan
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/`
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Trạng thái hiện tại:** Đợt 1 bản nâng cấp **v1.2** triển khai thử nghiệm trên `/preview/` (nhánh `gh-pages`), chưa push `main` chờ người phụ trách duyệt.

## Bản đồ Kiến trúc 3 lớp (Import một chiều: `flanges` & `batch` chỉ import từ `core`)
1. **`src/core/`**:
   - `types.ts` — Hợp đồng dữ liệu đầy đủ gồm `BendNotchConfig`, `MarkConfig`, `ModuleSplitConfig`, `ComputeContext`, `ContextMenuGroup`, `NestingSheetConfig`, `NestedSheet`, `NestingResult`.
   - `thicknessGeometry.ts` — 3 nhóm hình học (`inward`, `outward-wrap`, `outward-insert`) với quy chuẩn v1.2 dồn trừ `2*t` sang thanh phủ bì khấu `B+t` (giữ nguyên thanh lọt lòng vuông trơn), hàm `resolveModuleSegmentLengths`, kiểm tra EI-120, mép ống 3D (`+8/+0 mm`).
   - `geometry2d.ts` — `applyVBendNotches` (dấu chấn V `1×2 mm` nối liền biên kín `CUT`, bỏ qua góc khấu vuông), `deduplicateCoEdgeContours` (khử trùng cạnh chung Co-Edge cho laser), `rotatePolylineCCW90`, lỗ `LWPOLYLINE` (`bulge = 1`).
   - `txtFontVector.ts` — Bộ font 1 nét chuẩn AutoCAD `txt.shx` (`0–9`, `-`, `.`, `/`, `A–Z`) xuất `LWPOLYLINE` hở vào layer `MARK` (0 DXF `TEXT`) + `computeSafeMarkXOnWingA` né lỗ tán `< 5 mm`.
   - `holeDistribution.ts` — Chia lỗ Tiêu chuẩn / Custom, xử lý `.5` CNC vs làm tròn PDF, mặc định `Oval 10×14`, lỗ đinh tán.
   - `rectFlangeBase.ts` — Dựng phôi Bích V/U (dồn `2*t`, dấu chấn V, chia module chiều L tự bỏ lỗ `< 5 mm`, khắc `MARK`, Dim phân tầng góc khấu/vát chống đè chữ) & bản vẽ đột 2D kèm đường chia module.
   - `nestingEngine.ts` — Bộ Trải tấm (Nesting) gom theo `(Vật liệu, Độ dày t)`, nhân bản theo SL, phát hiện vượt khổ tôn + gợi ý số đoạn chia `k`, Co-Edge `0 mm`, Xoay thông minh `0°/90°`, và lồng cung song song `computeArcStackPitchY` (`Arc Nesting`) cho vành tròn.
   - `dxfExporter.ts` — Xuất DXF `AC1021` (`$INSUNITS = 4`, layer `CUT` / `DIM` / `MARK`) + xuất Nesting Kiểu B `exportNestingSheetToDxf` (layer `SHEET` / `CUT` Co-Edge / `MARK`) & đóng gói `exportNestingToZip` (`jszip`).
   - `pdfExporter.ts` — Xuất PDF A4 ngang (`Roboto` Unicode offline, `1 mục/trang` & `2 mục/trang`, đường chia module cam) + `exportNestingPdfBlob` (sơ đồ trải tấm & bảng thống kê).
   - `fileNaming.ts` — Chuẩn hóa tên file lẻ, gộp LSX, `V<LSX>_<t>mm_Tam<n>_<DDMM>.dxf` và `V<LSX>-Nesting-<DDMM>.zip/.pdf`.
   - `components/` — `NumericDraftInput`, `NumberInput`, `ThicknessPicker`, `HoleSpecEditor`, `RectFlangeParamFields` (mục chia module chiều L, dấu chấn V, MARK), `RectFlange3DMesh` (đồng bộ dồn `2*t` & tách mảnh module), `Viewport3DFrame` (menu chuột phải / đúp chuột 4 nhóm + Reset camera), `Cnc2DViewport` (layer `MARK`, biên trái động chống cắt nhãn, Dim chống đè), `Punch2DViewport` (hiển thị đường chia module), `NestingViewport` (tab chính thứ 4 Trải tấm).
2. **`src/flanges/`**:
   - `registry.ts`, `bich-v-vuong/`, `bich-u-vuong/`, `vanh-v-tron/` (mộng Lego hình thang loe `0.80w → 1.20w`, khe `0.2 mm`, hỗ trợ `MARK` & `Arc Nesting`).
3. **`src/batch/`**:
   - `BatchDock.tsx`, `ExcelPasteModal.tsx`, `excelPasteParser.ts`.

## Lộ trình Đợt 2
- **`bich-v-tyren-ong`:** Bích V gia cường tyren ngoài cho ống gió thẳng.
- **`bich-v-tyren-cut`:** Bích V gia cường tyren ngoài cho cút chuyển hướng.
