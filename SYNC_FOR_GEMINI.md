# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án Auto Bích V by VietEUSHP (EUS-BichV)

## Tổng quan
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Trang chính (Production):** `https://eusteel.github.io/EUS-BichV/`
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/`
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Trạng thái hiện tại:** **Phiên bản v2.2 (Production)** đã hoàn thiện, gộp lên `main` và phát hành trang chính (vẫn giữ nguyên thư mục `/preview/` trên nhánh `gh-pages`).

## Điểm nhấn nghiệp vụ & giao diện bản v2.2
1. **Header & Thương hiệu:** Logo EUS (màu gốc, nền trắng bo gọn) + **`Auto Bích V by VietEUSHP`** (đồng bộ `<title>` trang); 1 dòng Header gọn (`Bản Vẽ | Phôi 2D | 3D` · `Vẽ Hàng Loạt (N)` · `Trải tấm` · `PDF` · `DXF` · `Cài đặt`), font chữ thanh thoát (`400 / 500–600`).
2. **Bố cục 2 cột & Triết lý "Vẽ là phải chọn":**
   - Cột thông số cố định **bên trái** (`~340px`, thu gọn/mở rộng dạng Drawer); vùng `Bản Vẽ | Phôi 2D | 3D` chiếm trọn **bên phải** với nền lưới CAD luôn bật.
   - Bỏ hoàn toàn `Bản nháp` / `Lưu nháp` và giá trị vẽ mặc định; chỉ giữ 1 nút đáy **`Lưu vẽ hàng loạt`** (đổi thành **`Cập nhật mục`** khi mở sửa) + ô `Ghi chú thêm` đồng bộ 2 chiều với bảng.
   - Góc trên cột trái có 2 nút **`Vẽ lại`** (reset mục hiện tại, không ảnh hưởng `Vẽ Hàng Loạt`) và **`Ngẫu nhiên`**.
   - **Trình chọn tuần tự bắt buộc** (mỗi bước chọn xong thu gọn thành 1 dòng `Tên mục : Giá trị`, chưa đủ bước thì chưa dựng hình & khóa nút lưu):
     - `Sản phẩm` (tách riêng `V3` · `V4` · `V5` · `V8` · `Bích V tùy chọn` · `Bích U` · `Vành V tròn`, nhóm `Tai Treo` gồm `Tai V` · `Tai U` · **`Tai Treo tùy chọn`**; tạm ẩn `V Tyren Ống` & `V Tyren Cút`).
     - `Độ Dày` (`1.5 / 2 / 3 / 4 / 5 mm`, đã bỏ `2.5mm`).
     - **`Vật Liệu V`** (bắt buộc chọn ngay sau `Độ Dày` với nhóm Bích V & Vành V tròn: `Mặc định` | `Mạ Điện Phân` | `Mạ Nhúng Nóng`; `Mặc định` không in lên PDF, 2 loại mạ in rõ trên PDF Đột).
     - `Chiều quay`, `Hệ bích`, `Kích thước`.
     - `Đột Lỗ` (`Đột Lỗ | Không Đột`) → mở **`Loại lỗ đột`** gồm 3 kiểu **`Tiêu chuẩn EUS` (`10×14 mm`) | `Oval` (nhập tay Rộng×Dài) | `Tròn` (nhập tay `D`)**, kiểu chia lỗ (`Tiêu chuẩn | Theo yêu cầu`), và **gộp trực tiếp `Lỗ tùy chọn`** (`Bỏ 4 lỗ góc`, `Lỗ góc khác lỗ còn lại` kèm preset `Ø4/Ø5/Ø6`, `Lỗ chính giữa`, **`Chỉ có lỗ góc`** — loại trừ lẫn nhau với 3 chế độ kia, ẩn bước chia lỗ thân, chỉ đột 4 lỗ góc trên 2 thanh Cạnh phủ, giữ nguyên đinh tán Ø4, đồng bộ 2D/3D/DXF/PDF Đột & Vẽ Hàng Loạt) vào ngay trong bước `Loại lỗ đột`.
     - **`Gia Công`** (bắt buộc chọn `Hàn` hoặc `Tán đinh (Ø4)`; hỗ trợ `Không chia` / `2–4 đoạn` cả `Chia đều` & `Chia không đều` 2 chiều `L/W`; bật/tắt **`Khấu Chấn`** `1×2 mm`).
   - Mục nâng cao giữ mặc định hợp lệ: `Cạnh phủ` (`Tự động`), `Vị trí tim lỗ` (`Mặc định | Lỗ cách mép`).
3. **Sản phẩm mới `Tai Treo tùy chọn` (`src/flanges/tai-treo-tuy-chon/`):** Chọn dáng nền `Dáng V` hoặc `Dáng U`, bổ sung lỗ đinh tán trên cánh ôm (`D5/D6/D7` hoặc tự do, số lượng `>= 2`, khoảng cách mép trái/phải theo `W` đối xứng hoặc riêng lẻ, mốc đo từ đầu cánh hoặc đường chấn), dựng đủ 2D / Phôi 2D / 3D / PDF / DXF `ACI 2` (không Khắc Số Mục).
4. **Thao tác Viewport & Đa khung:**
   - Pan kéo thả mượt **1:1 theo con trỏ** ở mọi mức zoom (`Cad2DViewport`, `Cnc2DViewport`, `NestingViewport`, `DxfPreviewModal`), giữ lazy pointer capture `>= 4px` cho double-click sửa Dim; 3D bật `screenSpacePanning` + `panSpeed` nhanh.
   - Chế độ **`Xem 1 Mục | Xem Nhiều Mục`**: cuộn trang mượt mặc định, click chọn ô (viền nổi + `Đang chọn · Cuộn để Zoom`) mới bật Zoom/Pan ô đó, click ngoài hoặc `Esc` để nhả.
5. **`Vẽ Hàng Loạt` (`src/batch/BatchTableViewport.tsx`):** Chỉ giữ nút **`Nhập Excel`**, nâng cấp `+ Thêm dòng` thành menu 10 sản phẩm, thêm cột checkbox chọn dòng + **`Xóa mục đã chọn (N)`** & **`Xóa hết`** (có xác nhận), đồng bộ 100% tên cột (`Độ Dày`, `Vật Liệu V`, `Gia Công`, `Ghi chú`, ...).
6. **PDF Đột & PDF Trải tấm (`pdfExporter.ts`, `PdfPreviewModal.tsx`, `Punch2DViewport.tsx`):**
   - **100% Đen-Trắng `#000000/#FFFFFF`**, nhúng **Logo EUS B&W offline** (`src/assets/eus-logo.png` + `src/assets/eusLogoData.ts`), xem trước **cuộn dọc liên tục** không che đầu trang.
   - **PDF Đột:** Bỏ khung kẻ dọc chia đôi cố định, tự chọn bố cục max-scale (bên phải hoặc bên dưới khối chữ góc trên trái), ghi rõ `Lỗ oval 10x14`, `Gia Công:`, `Vật liệu V:` (nếu khác Mặc định), `Ghi chú:` (nếu có); chế độ `Chỉ có lỗ góc` in `Cạnh phủ: 2 lỗ.../thanh`, `Cạnh lọt lòng: 0 lỗ`, `Ghi chú lỗ: (Chỉ có lỗ góc)` (không in bước chia lỗ thân); chuỗi **DIM lỗ động theo Cạnh phủ / Cạnh lọt lòng** (`buildRectHoleDimPlan`) đồng bộ 100% giữa Bản Vẽ 2D và PDF Đột (Cạnh phủ gióng mép ngoài → tâm lỗ góc 2 đầu lệch gọn ra ngoài khi nằm ngang; Cạnh lọt lòng chỉ gióng từ 2 mép đầu thanh lọt lòng tới lỗ thân).
   - **PDF Trải tấm:** Nhấn nổi bật lớn & đậm nhất 3 thông số đứng máy (**`ĐỘ DÀY`** · **`KHỔ`** · **`FILE` khớp 100% tên `.dxf` xuất ra** qua `buildNestingSheetDxfFilename`), phóng lớn tối đa tấm tôn, số mục tự căn vùng trống an toàn + halo trắng không đè lỗ/viền, chân trang đồng bộ `Độ Dày`.
7. **Trải tấm (`nestingEngine.ts`, `NestingViewport.tsx`) & DXF (`dxfExporter.ts`, `DxfPreviewModal.tsx`):**
   - Thanh trên 1 dòng cấu hình tấm tôn (`Lề Tấm`, `Cắt Trùng Đường`, hướng xếp, 2 nhóm xoay `0° / 90° / 0°/90°` & `Xoay thông minh`, công tắc `Khắc Số Mục` mặc định TẮT); chuyển toàn bộ chọn mục (`1 mục / Hàng loạt`, lọc `LSX / Độ Dày`, nút xuất `.ZIP / DXF / PDF`) sang **cột dọc cố định bên phải**.
   - DXF `AC1021` chuẩn Bodor Thinker 3.0 (`CUT` màu Vàng `ACI 2`, mọi xuất DXF/PDF bắt buộc qua Modal xem trước).
8. **An toàn Runtime & Kiểm thử tự động:**
   - `src/core/components/ErrorBoundary.tsx` bọc toàn App, `PdfPreviewModal`, `DxfPreviewModal` và `Viewport3DFrame`.
   - `scripts/check-hooks.mjs` (`npm run check:hooks`) kiểm tra tĩnh AST ngăn lỗi vi phạm React Rules-of-Hooks (`#310`), tự chạy trước mọi lệnh `build` / `build:preview`.
   - Bộ test Vitest gồm **14 file test / 69 test** (có smoke test 10 sản phẩm ở `tests/v22Round4Smoke.test.ts`, kiểm thử `Chỉ có lỗ góc` ở `tests/cornerHolesOnly.test.ts` và kiểm thử chuỗi DIM động ở `tests/rectHoleDimPlan.test.ts`).

## Bản đồ Kiến trúc 3 lớp (Import một chiều: `flanges` & `batch` chỉ import từ `core`)
- **`src/core/`**: `types.ts`, `drawingWizard.ts`, `globalSettings.ts`, `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts`, `nestingEngine.ts`, `dxfExporter.ts`, `pdfExporter.ts`, `fileNaming.ts`, `vMaterial.ts`, `components/*` (`RightParamDrawer.tsx`, `ErrorBoundary.tsx`, `Cad2DViewport.tsx`, `Cnc2DViewport.tsx`, `NestingViewport.tsx`, `Punch2DViewport.tsx`, `DxfPreviewModal.tsx`, `PdfPreviewModal.tsx`, `GlobalSettingsModal.tsx`, `SmartContextMenu.tsx`, `Viewport3DFrame.tsx`, `HoleSpecEditor.tsx`, ...).
- **`src/flanges/`**: `registry.ts` + 8 module (`bich-v-vuong`, `bich-v8`, `bich-v-tuy-chon`, `bich-u-vuong`, `vanh-v-tron`, `tai-treo-v`, `tai-treo-u`, `tai-treo-tuy-chon`).
- **`src/batch/`**: `BatchDock.tsx`, `BatchTableViewport.tsx`, `excelFileImporter.ts`, `excelPasteParser.ts`.
- **`src/App.tsx`**: Composition root duy nhất.

## Lộ trình chặng kế tiếp (sau v2.2)
1. **`Cài đặt → Từ khóa Vẽ nhanh`:** Nhập 1 đoạn chữ mô tả nhanh để tự dựng Bích V.
2. **`Cài đặt → Lịch sử vẽ (Google Sheet)`:** Lưu và mở lại lịch sử LSX trên Google Sheet riêng.
3. **Lượt B — Xếp tấm tự do (Free-form Nesting):** Kéo thả, xoay tay và tối ưu phôi tự do trên tấm tôn.
4. **Đợt 2 (sản phẩm bổ sung):** `bich-v-tyren-ong` và `bich-v-tyren-cut`.
