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
- **`src/core/`**: `types.ts`, `drawingWizard.ts`, `globalSettings.ts`, `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts`, `nestingEngine.ts`, `dxfExporter.ts`, `pdfExporter.ts`, `fileNaming.ts`, `vMaterial.ts`, `txtFontVector.ts`.
- **`src/core/components/`**: `RightParamDrawer.tsx`, `EdgeHoleEditorModal.tsx`, `Cad2DViewport.tsx`, `Cnc2DViewport.tsx`, `Punch2DViewport.tsx`, `RectFlange3DMesh.tsx`, `Viewport3DFrame.tsx`, `NestingViewport.tsx`, `DxfPreviewModal.tsx`, `PdfPreviewModal.tsx`, `GlobalSettingsModal.tsx`, `SmartContextMenu.tsx`, `HoleSpecEditor.tsx`, `ErrorBoundary.tsx`.
- **`src/flanges/`**: `registry.ts` + 8 module (`bich-v-vuong`, `bich-v8`, `bich-v-tuy-chon`, `bich-u-vuong`, `vanh-v-tron`, `tai-treo-v`, `tai-treo-u`, `tai-treo-tuy-chon`).
- **`src/batch/`**: `BatchDock.tsx`, `BatchTableViewport.tsx`, `excelFileImporter.ts`, `excelPasteParser.ts`.
- **`src/App.tsx`**: Composition root duy nhất; **`scripts/check-hooks.mjs`**: Kiểm tra tĩnh Rules-of-Hooks (chạy tự động trước mọi build).

## 3. Rào chắn bất biến (Quy chuẩn xưởng — Không tự ý thay đổi)
1. **Không trừ chấn:** Khổ phôi trải phẳng Bích V = `A + B`; Bích U = `A + B + G`.
2. **Công thức `L_CAD`, `W_CAD`:** Quay Trong = `L - 3`, `W - 3`; Quay Ngoài + Ống thường = `L + 5 + 2*B`; Quay Ngoài + EI-30..120 = `L - 3 + 2*B` (`EI-120` bắt buộc `V40x40`, tim lỗ `8 mm` từ mép ngoài).
3. **Bù trừ độ dày `t` & mép ống 3D:** V Quay Trong (2 thanh phủ chữ nhật, 2 thanh lọt lòng ngàm `B - t`); V Quay Ngoài (2 thanh phủ vát `45°` cánh ôm, 2 thanh lọt lòng chữ nhật); Bích U mặc định Hở 4 góc / tùy chọn **Kín 4 góc ngoài** (Cạnh lọt lòng giữ phôi chữ nhật phẳng `K_in × (A+B+G)`; Cạnh phủ thêm 2 tai gờ bẻ `G × B` ở 2 đầu mút ngoài cùng vùng Cánh lỗ `B` kèm góc cắt vuông `G × G`, 2 đường chấn dọc dài `B` & vết Khấu Chấn V `1.0 × 2.0 mm` trên mép ngang trên, gập 90° trên 3D); 3D lật mép `+8 mm` cho V ngoài ống thường (`V30/V40/V50`), còn lại `+0 mm`.
4. **Triết lý "Vẽ là phải chọn":** Không có bản nháp hay giá trị mặc định ngầm. Thứ tự bước bắt buộc:
   - **Bích chữ nhật:** `... → Kích thước → Gia Công → Đột Lỗ → Loại lỗ đột`.
   - **Vành V tròn:** `... → Kích thước → Chia mảnh Lego → Đột Lỗ → Loại lỗ đột`.
   - **Tai Treo:** Giữ nguyên (`... → Kích thước → Đột Lỗ → Loại lỗ đột` / `Lỗ đinh tán cánh ôm`).
   - **2 mốc trạng thái:** `isWizardReadyToPreview` (`isReadyToPreview`) dựng hình 2D/Phôi 2D/3D tức thì ngay khi xong `Gia Công` / `Chia mảnh Lego` (đủ khung, Khấu Chấn, chia module, đinh tán Ø4; tạm chưa có lỗ bulong) và cập nhật live từng thao tác ở `Đột Lỗ` / `Loại lỗ đột` / Modal; `isWizardReadyToSave` (`isReadyToSave`) chỉ mở khóa `Lưu vẽ hàng loạt` & xuất PDF/DXF mục đang vẽ khi đã chọn xong `Đột Lỗ` (+ `Loại lỗ đột` nếu đột).
5. **Chuẩn DXF Bodor Thinker 3.0 (`AC1021`):**
   - `$INSUNITS = 4` (mm), tỷ lệ 1:1, trục Y hướng lên.
   - Ép màu **Vàng ACI 2 (`62 = 2`)** trên cả `LAYER CUT` lẫn từng entity thuộc `CUT` (DXF đơn, batch, Nesting sheet & `.ZIP`); chặn tuyệt đối ACI 4 (Cyan), tự migrate `localStorage` cũ `cut === 4 → 2`; layer `DIM` màu White (`7`, chỉ tạo khi `includeDim = true`).
   - **100% lỗ tròn** (bulong tròn, đinh tán Ø4, Vành V tròn, Tai Treo, kể cả sau xoay Nesting) xuất đúng **1 entity `CIRCLE`**; **100% lỗ Oval** xuất **1 `LWPOLYLINE` kín 4 đỉnh** (`bulge = 1`).
6. **PDF Đột & PDF Trải tấm:** 100% Đen-Trắng `#000000/#FFFFFF`, nhúng Logo EUS B&W offline, làm tròn đối xứng `.5` mặc định (tắt được); chuỗi **DIM lỗ động** (`buildRectHoleDimPlan`) khớp Cạnh phủ / Cạnh lọt lòng và tự hiện thêm DIM cạnh Dưới/Phải khi 2 cạnh đối diện khác nhau.

## 4. Trạng thái các Đợt (Đã hoàn thiện trên `main` & Production)
- **Mốc v2.2 Production (nền tảng):** Giao diện 2 cột, 10 sản phẩm (gồm `Tai Treo tùy chọn` Dáng V/U), `Vật Liệu V`, `Chỉ có lỗ góc`, chuỗi DIM lỗ động `buildRectHoleDimPlan`, Trải tấm hướng Dưới→Lên + Xoay `0°/90°/Thông minh`, PDF Đột/Trải tấm B&W + `ErrorBoundary` + `check-hooks`.
- **Mốc v2.3 Production (đã phát hành `main` & trang chính):**
  1. **Sửa 2 lỗi DXF Bodor (TDD):** Khóa cứng màu Vàng `ACI 2` (chặn tuyệt đối `ACI 4`, tự migrate `localStorage`) và chuẩn hóa 100% lỗ tròn → `CIRCLE`, lỗ Oval → `LWPOLYLINE` kín 4 đỉnh (kể cả Nesting xoay).
  2. **Chia lỗ "Từ tâm ra biên" (`center-out`):** Đặt 1 lỗ tại tâm cạnh `K_CAD / 2`, rải đối xứng `±P, ±2P...` theo mốc khớp DIM động (`outer` = tâm lỗ góc, `inner` = mép đầu thanh `wingB`); tự bỏ cặp ngoài nếu `< Min`, chèn cặp lỗ chốt cách mốc biên `Math.round((Min + Max) / 2)` nếu `> Max` và cách lỗ kề `>= Min`, ngược lại báo lỗi đỏ gọn.
  3. **Modal 2 cột "Sửa lỗ từng cạnh / Tự do" (`EdgeHoleEditorModal.tsx` — thay thế hoàn toàn kế hoạch V Tyren Ống/Cút):** Phóng to gần full-screen (`98vw × 96vh`, cột bản vẽ trái rộng ~65–70%+ có Zoom lăn chuột/`+`/`-`/`Fit` & Pan 1:1 mượt, cột phải cố định `390px` cuộn độc lập); mở từ nút gọn cuối `Lỗ tùy chọn` hoặc chuột phải trên `Cad2DViewport`; chọn cặp hoặc từng cạnh với 3 chế độ (`Theo quy luật chung` | `Quy luật riêng` | `Tự do hoàn toàn`), lưu `customEdgeHoles?` (mặc định `undefined`), đồng bộ 100% 2D / Phôi 2D / 3D / PDF Đột / DXF / Nesting.
  4. **Đổi thứ tự bước `Gia Công` / `Chia mảnh Lego` trước `Đột Lỗ` & tách 2 mốc `isReadyToPreview` / `isReadyToSave`:** Dựng hình xem trước tức thì sau `Gia Công`, cập nhật live khi cấu hình lỗ, chỉ mở khóa Lưu & Xuất PDF/DXF khi chọn xong `Đột Lỗ`.
  5. **Sửa Bích U "Kín 4 góc ngoài" (TDD):** Bỏ 2 đuôi `G` trên Cạnh lọt lòng (trở về phôi chữ nhật phẳng `K_in × (A+B+G)`); chuyển thành 2 tai gờ bẻ `G × B` ở 2 đầu mút ngoài cùng vùng Cánh lỗ `B` của Cạnh phủ kèm 2 đường chấn dọc dài `B`, vết Khấu Chấn V `1.0 × 2.0 mm` trên mép ngang trên (liền 1 đường bao kín `CUT` ACI 2) và gập 90° đồng bộ trên 3D / Phôi 2D / DXF / PDF / Nesting; giữ nguyên 100% chế độ Hở 4 góc ngoài.
- **Kết quả kiểm chứng (`/eus-verify`):**
  - `npm run check:hooks`: 0 vi phạm (74 file `src/`).
  - `npx tsc --noEmit`: 0 lỗi.
  - `npm test`: **18 file test / 85 test PASS 100%** (gồm `tests/bichU.test.ts` 4 test TDD Bích U, `dxfBodorFixes.test.ts`, `centerOutHoles.test.ts`, `customEdgeHoles.test.ts`, `wizardStepOrderAndPreview.test.ts`).
  - `npm run build`: Thành công sạch lỗi.

## 5. Mục tiêu Đợt tiếp theo
1. **`Cài đặt → Từ khóa Vẽ nhanh`:** Nhập 1 đoạn chữ mô tả nhanh để tự dựng Bích V.
2. **`Cài đặt → Lịch sử vẽ (Google Sheet)`:** Lưu và mở lại lịch sử LSX trên Google Sheet riêng.
3. **Xếp tấm tự do (Free-form Nesting):** Kéo thả, xoay tay và tối ưu phôi tự do trên tấm tôn.
