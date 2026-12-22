# SYNC_FOR_GEMINI.md — Trạng thái & Đồng bộ Dự án Auto Bích V by VietEUSHP (EUS-BichV)

## 1. Tổng quan & Kiến trúc 3 lớp
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Trang chính (Production):** `https://eusteel.github.io/EUS-BichV/` (nhánh `main` → deploy root `gh-pages` với `--base=/EUS-BichV/`)
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/` (thư mục `preview/` trên `gh-pages`, luôn giữ nguyên khi deploy trang chính)
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Công nghệ:** React + TypeScript + Vite + TailwindCSS + Three.js (`3D`) + `@tarikjabiri/dxf` (`AC1021`) + `jsPDF` (nhúng offline Roboto Unicode + Logo EUS B&W) + Vitest.
- **Luật import một chiều nghiêm ngặt (khóa bằng unit test):**
  - `src/core/*` KHÔNG import từ `src/flanges/*` hay `src/batch/*`.
  - `src/flanges/*` & `src/batch/*` CHỈ import từ `src/core/*`.
  - `src/App.tsx` là composition root duy nhất.

## 2. Bản đồ file lõi
- **`src/core/`**: `types.ts`, `drawingWizard.ts`, `globalSettings.ts`, `historyStorage.ts`, `templateStorage.ts`, `batchOperations.ts`, `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts`, `nestingEngine.ts`, `dxfExporter.ts`, `pdfExporter.ts`, `fileNaming.ts`, `vMaterial.ts`, `txtFontVector.ts`.
- **`src/core/components/`**: `RightParamDrawer.tsx`, `EdgeHoleEditorModal.tsx`, `HistoryModal.tsx`, `SaveHistoryDialog.tsx`, `TemplatesModal.tsx` (gồm `SaveTemplateDialog`), `Cad2DViewport.tsx`, `Cnc2DViewport.tsx`, `Punch2DViewport.tsx`, `RectFlange3DMesh.tsx`, `Viewport3DFrame.tsx`, `NestingViewport.tsx`, `DxfPreviewModal.tsx`, `PdfPreviewModal.tsx`, `GlobalSettingsModal.tsx`, `SmartContextMenu.tsx`, `HoleSpecEditor.tsx`, `ErrorBoundary.tsx`.
- **`src/flanges/`**: `registry.ts` + 8 module (`bich-v-vuong`, `bich-v8`, `bich-v-tuy-chon`, `bich-u-vuong`, `vanh-v-tron`, `tai-treo-v`, `tai-treo-u`, `tai-treo-tuy-chon`).
- **`src/batch/`**: `BatchDock.tsx`, `BatchTableViewport.tsx`, `BatchRowSpecModal.tsx`, `BatchBulkEditModal.tsx`, `excelFileImporter.ts`, `excelPasteParser.ts`.
- **`src/App.tsx`**: Composition root duy nhất; **`scripts/check-hooks.mjs`**: Kiểm tra tĩnh Rules-of-Hooks (chạy tự động trước mọi build).

## 3. Rào chắn bất biến (Quy chuẩn xưởng — Không tự ý thay đổi)
1. **Không trừ chấn:** Khổ phôi trải phẳng Bích V = `A + B`; Bích U = `A + B + G`.
2. **Công thức `L_CAD`, `W_CAD`:** Quay Trong = `L - 3`, `W - 3`; Quay Ngoài + Ống thường = `L + 5 + 2*B`; Quay Ngoài + EI-30..120 = `L - 3 + 2*B` (`EI-120` bắt buộc `V40x40` tim `8 mm` hoặc `V50x50` tim `10 mm` từ mép ngoài).
3. **Bù trừ độ dày `t` & mép ống 3D:** V Quay Trong (2 thanh phủ chữ nhật, 2 thanh lọt lòng ngàm `B - t`); V Quay Ngoài (2 thanh phủ vát `45°` cánh ôm, 2 thanh lọt lòng chữ nhật); Bích U mặc định Hở 4 góc / tùy chọn **Kín 4 góc ngoài** (Cạnh lọt lòng giữ phôi chữ nhật phẳng `K_in × (A+B+G)`; Cạnh phủ thêm 2 tai gờ bẻ `G × B` ở 2 đầu mút ngoài cùng vùng Cánh lỗ `B` kèm góc cắt vuông `G × G`, 2 đường chấn dọc dài `B` & vết Khấu Chấn V `1.0 × 2.0 mm` trên mép ngang trên, gập 90° trên 3D); 3D lật mép `+8 mm` cho V ngoài ống thường (`V30/V40/V50`), còn lại `+0 mm`.
4. **Triết lý "Vẽ là phải chọn":** Không có bản nháp hay giá trị mặc định ngầm. Thứ tự bước bắt buộc:
   - **Bích chữ nhật:** `... → Kích thước → Gia Công → Đột Lỗ → Loại lỗ đột`.
   - **Vành V tròn:** `... → Kích thước → Chia mảnh Lego → Đột Lỗ → Loại lỗ đột`.
   - **Tai Treo:** Giữ nguyên (`... → Kích thước → Đột Lỗ → Loại lỗ đột` / `Lỗ đinh tán cánh ôm`).
   - **2 mốc trạng thái:** `isWizardReadyToPreview` dựng hình xem trước tức thì khi xong `Gia Công` / `Chia mảnh Lego`; `isWizardReadyToSave` chỉ mở khóa `Lưu vẽ hàng loạt`, `Lưu làm mẫu` & xuất PDF/DXF khi chọn xong `Đột Lỗ` (+ `Loại lỗ đột`).
5. **Chuẩn DXF Bodor Thinker 3.0 (`AC1021`) & Tiền tố tên file 4 mã:**
   - `$INSUNITS = 4` (mm), tỷ lệ 1:1, trục Y hướng lên; ép màu **Vàng ACI 2 (`62 = 2`)** trên `LAYER CUT` & từng entity `CUT` (chặn tuyệt đối ACI 4); layer `DIM` màu White (`7`, chỉ tạo khi `includeDim = true`).
   - **100% lỗ tròn & biên Vành V tròn 1 mảnh** xuất đúng **entity `CIRCLE`** (ACI 2); **100% lỗ Oval** xuất **1 `LWPOLYLINE` kín 4 đỉnh** (`bulge = 1`).
   - Tiền tố tên file đồng bộ PDF Đột/Trải tấm & DXF đơn/batch/Nesting `.ZIP` dùng đúng 4 mã `V`, `U`, `TT`, `V_tron` (đa họ ghép theo thứ tự cố định, VD `V-U`, `U-TT`).
6. **PDF Đột, PDF Trải tấm & Làm tròn DIM (`roundDim`):** 100% Đen-Trắng `#000000/#FFFFFF`, nhúng Logo EUS B&W offline; công tắc `roundDim` đồng bộ làm tròn đối xứng `.5` giữa 2D, Phôi 2D, Modal sửa lỗ, PDF và layer `DIM` DXF (tọa độ cắt `CUT` luôn giữ số thực chính xác); chuỗi **DIM lỗ động** (`buildRectHoleDimPlan`) & **DIM chia module** (`buildModuleDimSpans`) khớp Cạnh phủ / Cạnh lọt lòng.
7. **Kho Offline & Ngôn ngữ phổ thông:** Giao diện 100% từ phổ thông (`File Vẽ`, `File Mẫu`, `Thư mục lưu trên máy tính`, `Bộ nhớ trình duyệt`; không lộ `JSON`/`schemaVersion`/`IndexedDB`).
   - **Lịch sử vẽ:** tách 2 thư mục con `BanVe\<LSX>.json` (Bản vẽ) và `TraiTam\<LSX>-Nesting.json` (Trải tấm), kho trình duyệt tách khóa `drawing::` / `nesting::` không ghi đè nhau, đọc tương thích ngược file cũ ở thư mục gốc.
   - **Mẫu hay dùng:** lưu 100% quy cách kỹ thuật trong `MauHayDung\` (tự fallback Bộ nhớ trình duyệt), **không lưu cứng** `L×W`, `D_in`, `bcd`, `SL`, `Số mục`, `LSX`.

## 4. Trạng thái các Đợt (Đã hoàn thiện trên `main` & Production)
- **Mốc v2.2 – v2.5 Production (nền tảng):** 10 sản phẩm (gồm `Tai Treo tùy chọn` Dáng V/U), `Vật Liệu V`, `Chỉ có lỗ góc`, DXF Bodor (`ACI 2` + `CIRCLE`), chia lỗ `Từ tâm ra biên`, Modal `Sửa lỗ từng cạnh / Tự do`, Bích U `Kín 4 góc ngoài` + Khấu Chấn V, Trải tấm + PDF B&W, tiền tố 4 mã, `+ Nhánh`, `Sửa hàng loạt`, bố cục 3 cột, Lịch sử vẽ tách `BanVe\` & `TraiTam\`, `Mẫu hay dùng`.
- **Mốc v2.6 Production (Rà soát toàn diện & vá TDD A1–A8 + B1–B5):**
  1. **Hình học lõi, chia lỗ & đồng bộ 2D/3D/DIM (`rectFlangeBase.ts`, `holeDistribution.ts`, `thicknessGeometry.ts`, `RectFlange3DMesh.tsx`, `Cad2DViewport.tsx`, `Punch2DViewport.tsx`, `pdfExporter.ts`):**
     - `buildModuleDimSpans`: sửa mốc gióng DIM chia module khi chia trên trục lọt lòng (`inner`), đồng bộ 100% 2D / Phôi 2D / PDF Đột.
     - Clamp an toàn `holeEdgeOffset` trong biên cánh `B` & nâng `HOLE_EDGE_OUT_OF_WING` lên `error`; chống trùng lỗ góc `Từ tâm ra biên` khi `edgeMin = 0`; cảnh báo `edgeMax < edgeMin` cho `Theo yêu cầu`; chuẩn hóa & cảnh báo Oval khi `ovalWidth > ovalLength`.
     - `customEdgeHoles` tôn trọng `holes.enabled = false`; `resolveRect3DSyncOverrides` đồng bộ 100% 3D theo `computed`/`GlobalSettings`; gỡ hardcode `dim.label` và đồng bộ `roundDim` cho 4 kích thước tổng trên 2D/Punch/DXF DIM (tọa độ `CUT` bất biến).
  2. **DXF Bodor, Nesting Co-Edge, Vành V tròn & Tai Treo (`geometry2d.ts`, `dxfExporter.ts`, `nestingEngine.ts`, `vanh-v-tron`, `tai-treo-*`):**
     - `packFixedOrientation`: thêm kiểm tra va chạm `canPlaceWithoutCollision` cho cả `bottom-to-top` và `left-to-right` khi bật `Co-Edge`; `deduplicateCoEdgeContours` bỏ lệch `quantizeKey` (0 khe hở tại Khấu Chấn V) và giữ nguyên `LWPOLYLINE` kín cho thanh đứng độc lập.
     - Vành V tròn 1 mảnh xuất `outerCircle` & `innerCircle` bằng `CIRCLE` ACI 2; lọc lỗ nửa khoảng `[0, delta)`; ưu tiên `meta.lsx ?? lsx`.
     - Tai Treo U/Tùy chọn: clamp Khấu Chấn V khi `L2` nhỏ, chuẩn hóa nhãn `'Mục Số:'` và DIM đinh tán dự phòng khớp tâm lỗ thực.
  3. **Sửa hàng loạt & đồng bộ Wizard (`batchOperations.ts`, `BatchBulkEditModal.tsx`, `drawingWizard.ts`, `App.tsx`):**
     - Mặc định `enUWings = false` tránh ghi đè nhầm cánh U3/U5; tự reset `holeEdgeOffset` khi thu nhỏ cánh `B`; xóa/đồng bộ `customEdgeHoles`; chặn xung đột `rectHoleDistribution` + `cornerHolesOnly`; trả `conflictWarnings` (gồm cảnh báo `EI-120` sai quy cách cánh) lên thông báo UI; đồng bộ `productChoice` (`v3/v4/v5`) trong Wizard.
- **Kết quả kiểm chứng (`/eus-verify`):**
  - `npm run check:hooks`: 0 vi phạm (**82 file `src/`**).
  - `npx tsc --noEmit`: 0 lỗi.
  - `npm test`: **23 file test / 131 test PASS 100%** (gồm bộ TDD mới `tests/auditFixesTdd.test.ts` — 24 test khóa A1–A8 & B1–B5).
  - `npm run build`: Thành công sạch lỗi.

## 5. Mục tiêu Đợt tiếp theo
1. **`Cài đặt → Từ khóa Vẽ nhanh`:** Nhập 1 đoạn chữ mô tả nhanh để tự dựng Bích V.
2. **`Cài đặt → Lịch sử vẽ (Google Sheet)`:** Đồng bộ metadata LSX đã lưu lên Google Sheet riêng.
3. **Xếp tấm tự do (Free-form Nesting):** Kéo thả, xoay tay và tối ưu phôi tự do trên tấm tôn.
