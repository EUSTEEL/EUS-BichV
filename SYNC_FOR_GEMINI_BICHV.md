# SYNC_FOR_GEMINI_BICHV.md — Trạng thái & Đồng bộ Dự án Auto Bích V by VietEUSHP (EUS-BichV)

## 1. Tổng quan & Kiến trúc 3 lớp
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Trang chính (Production):** `https://eusteel.github.io/EUS-BichV/` (phát hành từ `main` → build bắt buộc `--base=/EUS-BichV/` + kiểm tra `dist/index.html` → deploy gốc `gh-pages`, giữ nguyên `.nojekyll` & `preview/`)
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/` (luôn đi kèm `git push origin main` + build `--base=/EUS-BichV/preview/` → cập nhật `preview/` trên `gh-pages`; xem skill `eus-bichv-gh-pages-deploy`)
- **Skills dự án (`.agents/skills/`):** `react-best-practices`, `systematic-debugging`, `ui-ux-pro-max`, `pdf`; kèm các skill quy trình EUS (`/eus-verify`, `/eus-sync`, `/eus-handoff`, `eus-bichv-gh-pages-deploy`, `eus-apply-rule`).
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Công nghệ:** React + TypeScript + Vite + TailwindCSS + Three.js (`3D`) + `@tarikjabiri/dxf` (`AC1021`) + `jsPDF` (nhúng offline Roboto Unicode + Logo EUS B&W) + Vitest.
- **Luật import một chiều nghiêm ngặt (khóa bằng unit test):**
  - `src/core/*` KHÔNG import từ `src/flanges/*` hay `src/batch/*`.
  - `src/flanges/*` & `src/batch/*` CHỈ import từ `src/core/*`.
  - `src/App.tsx` là composition root duy nhất.

## 2. Bản đồ file lõi
- **`src/core/`**: `types.ts`, `drawingWizard.ts`, `globalSettings.ts`, `historyStorage.ts`, `templateStorage.ts`, `batchOperations.ts`, `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts`, `standaloneBarBase.ts`, `geometry2d.ts`, `nestingEngine.ts` (đại tu tinh gọn `4.883` dòng), `nestingEditor.ts` (Chỉnh sửa 2D + Khay tạm thuần TS), `cncExporter.ts` (xuất `.CNC` + tự động Gap giữ phôi `0.8 mm` + `computeSheetGapSummary`), `dxfExporter.ts`, `pdfExporter.ts`, `fileNaming.ts`, `vMaterial.ts`, `txtFontVector.ts`.
- **`src/core/components/`**: `RightParamDrawer.tsx`, `EdgeHoleEditorModal.tsx`, `HistoryModal.tsx`, `SaveHistoryDialog.tsx`, `TemplatesModal.tsx` (gồm `SaveTemplateDialog`), `Cad2DViewport.tsx`, `Cnc2DViewport.tsx`, `Punch2DViewport.tsx`, `RectFlange3DMesh.tsx`, `Viewport3DFrame.tsx`, `NestingViewport.tsx`, `DxfPreviewModal.tsx`, `PdfPreviewModal.tsx`, `GlobalSettingsModal.tsx`, `SmartContextMenu.tsx`, `HoleSpecEditor.tsx`, `ErrorBoundary.tsx`.
- **`src/flanges/`**: `registry.ts` + 9 module (`bich-v-vuong`, `bich-v8`, `bich-v-tuy-chon`, `bich-u-vuong`, `thanh-v-u`, `vanh-v-tron`, `tai-treo-v`, `tai-treo-u`, `tai-treo-tuy-chon`).
- **`src/batch/`**: `BatchDock.tsx`, `BatchTableViewport.tsx`, `BatchRowSpecModal.tsx`, `BatchBulkEditModal.tsx`, `excelFileImporter.ts`, `excelPasteParser.ts`.
- **`src/App.tsx`**: Composition root duy nhất; **`scripts/check-hooks.mjs`**: Kiểm tra tĩnh Rules-of-Hooks (89 file `src/`, 0 vi phạm).

## 3. Rào chắn bất biến (Quy chuẩn xưởng — Không tự ý thay đổi)
1. **Không trừ chấn:** Khổ phôi trải phẳng Bích V / Thanh V = `A + B`; Bích U / Thanh U = `A + B + G`.
2. **Công thức `L_CAD`, `W_CAD`:** Quay Trong = `L - 3`, `W - 3`; Quay Ngoài + Ống thường = `L + 5 + 2*B`; Quay Ngoài + EI-30..120 = `L - 3 + 2*B` (`EI-120` bắt buộc `V40x40` tim `8 mm` hoặc `V50x50` tim `10 mm` từ mép ngoài). Riêng **`Thanh V / Thanh U rời`** dùng chiều dài phôi cắt thật `L` (0 bù trừ lắp ghép), `Theo yêu cầu` chia trực tiếp trên `[0..L]` (không trừ `2*B`), hiện `Vật Liệu V` cho Thanh V & ẩn cho Thanh U, bỏ hoàn toàn `MARK` (`noLaserMark: true`).
3. **Bù trừ độ dày `t` & mép ống 3D:** V Quay Trong (2 thanh phủ chữ nhật, 2 thanh lọt lòng ngàm `B - t`); V Quay Ngoài (2 thanh phủ vát `45°` cánh ôm, 2 thanh lọt lòng chữ nhật); Bích U mặc định Hở 4 góc / tùy chọn **Kín 4 góc ngoài** (Cạnh lọt lòng giữ phôi chữ nhật phẳng `K_in × (A+B+G)`; Cạnh phủ thêm 2 tai gờ bẻ `G × B` ở 2 đầu mút ngoài cùng vùng Cánh lỗ `B` kèm góc cắt vuông `G × G`, 2 đường chấn dọc dài `B` & vết Khấu Chấn V `1.0 × 2.0 mm` trên mép ngang trên, gập 90° trên 3D); 3D lật mép `+8 mm` cho V ngoài ống thường (`V30/V40/V50`), còn lại `+0 mm`.
4. **Triết lý "Vẽ là phải chọn":** Không có bản nháp hay giá trị mặc định ngầm. Thứ tự bước bắt buộc:
   - **Bích chữ nhật & Thanh V / Thanh U rời:** `... → Kích thước → Gia Công → Đột Lỗ → Loại lỗ đột`.
   - **Vành V tròn:** `... → Kích thước → Chia mảnh Lego → Đột Lỗ → Loại lỗ đột`.
   - **Tai Treo:** `... → Kích thước → Đột Lỗ → Loại lỗ đột` / `Lỗ đinh tán cánh ôm`.
   - **2 mốc trạng thái:** `isWizardReadyToPreview` dựng hình xem trước khi xong `Gia Công` / `Chia mảnh Lego`; `isWizardReadyToSave` chỉ mở khóa lưu/xuất khi chọn xong `Đột Lỗ` (+ `Loại lỗ đột`).
5. **Xuất `.CNC` Trải tấm, Tự động Gap giữ phôi `0.8 mm` & `.DXF` (`AC1021`) chuẩn Bodor Thinker 3.0:**
   - **Trải tấm xuất `.CNC` (và `.ZIP` chứa `.CNC`)** qua `src/core/cncExporter.ts`: tọa độ 1 thập phân (không `-0.0`), `N00..`, `CRLF`, lọc `G00` trùng, kết thúc `T20 → T02 → M03`, cấm đục mồi ngoài `[0..sheetWidth]`, lỗ tròn/Oval cắt kín bằng cung `G02/G03` (`chord < 2*R`), chu trình cắt cuốn chiếu theo cột `Trái → Phải`. Tôn cuộn (`isCoilMode`: `t ≤ 1.5 mm` & dài `≥ 6000 mm`) cắt đứt `X_end` đi `Y: 0.0 → 1202.0` cho khổ `1200/1205` (`sheetWidth + 2.0` cho khổ cuộn khác); `t > 1.5 mm` là Tôn tấm rời & KHÔNG cắt đứt kiểu cuộn. Thanh V/U vát/khấu đặt `coEdgeBlocked: true` để cắt biên khép kín độc lập.
   - **Tự động Gap giữ phôi `0.8 mm` (`[GAP-1..3]` & `computeSheetGapSummary`):** Tự động chừa mối giữ `0.8 mm` cho thanh hẹp (`≤ 80 mm`) đặt đứng dọc trục Y (an toàn cả khi bật `Cắt Trùng Đường`, không thanh kế bên cắt đứt mối Gap, 0 đoạn thừa `< 0.2 mm`); hiển thị trực quan bằng **1 chấm đỏ nhỏ gọn** (`#ef4444`, viền tối `#0B0E14` mảnh `non-scaling-stroke`, bỏ vòng halo lớn) đồng bộ giữa `NestingViewport.tsx` & `DxfPreviewModal.tsx`.
   - **Tên file Trải tấm đơn giản:** `<LSX>_#1.cnc`, `<LSX>_#2.cnc`... (đánh số liên tục qua nhiều độ dày, đồng bộ PDF Trải tấm & `.DXF` phụ kiểm tra CAD; trống LSX dùng `BanVe_#1.cnc`). Bản vẽ đơn/batch dùng 6 mã tiền tố cố định `V → U → ThanhV → ThanhU → TT → V_tron`.
   - **`.DXF` `AC1021`:** `$INSUNITS = 4` (mm), tỷ lệ 1:1, trục Y hướng lên, giữ mã `390` trong `LAYER`, không mã `420`/`$CECOLOR`, màu Vàng ACI 2 (`62 = 2`, chặn ACI 4), không xuất `SHEET`, đã gỡ hoàn toàn `MARK` khỏi Trải tấm. Lỗ tròn xuất `CIRCLE`; lỗ Oval xuất 4 entity `LINE → ARC → LINE → ARC` CCW nối khít.
6. **Trải tấm 2 Lõi Toán học + 1 Bộ Chấm điểm Trung thực Bắc cầu (`src/core/nestingEngine.ts` — `4.883` dòng):**
   - **Tách khổ theo độ dày & ghi đè thủ công (`resolveGroupSheetSpec`, `sheetSizeOverridesByThickness`):** Mặc định `t ≤ 1.5 mm` → Tôn cuộn (`1200×6000 mm`), `t > 1.5 mm` → Tôn tấm rời (`1250×3200`/`830×3200`); `isCoilMode` chỉ bật khi `t ≤ 1.5 mm` VÀ dài `≥ 6000 mm`.
   - **Lõi 1 (1D BFD Strip Packing):** Lõi 1A Ngang (`0°` & chuỗi lồng ngàm `0°↔180°`, lấp đuôi `h_thanh ≤ row.h + 0.5`, Biểu đồ Young đơn điệu 2 chiều) và Lõi 1B Đứng (`90°` & chuỗi lồng ngàm `90°↔270°`, khóa cứng `w_trên ≤ w_dưới`, kết hợp `appendVertNotchRoofCandidates` giữ lồng ngàm 3 tầng `90°↔270°` + `fillGravityRoofStrip` lấp thanh lẻ rộng `80–100 mm` lên trần `0 mm` overhang & `floorPenalty = 0`).
   - **Lõi 2 (2D Hỗn hợp Có Trọng Lực — `0°/90°` + Lớn trước – Nhỏ sau):** Dùng chung `fillGravityRoofStrip` (`0 mm` overhang trên mọi tấm giữa & lấp trần đa thanh) + `orderSuperBlocksMonotone` (Đứng/cao Trái → Ngang/thấp Phải, đẩy khối đuôi thấp `> 100 mm` sang Phải khử hố kẹp giữa); giữ ngoại lệ biên có kiểm soát duy nhất cho tấm đơn `mustHoriz` trên đỉnh đứng (`≤ min(150 mm, 15% L)` & `≥ 85%` đỡ).
   - **1 Bộ Đo & 1 Hàm Chấm điểm Trung thực Bắc cầu duy nhất (`measureSheetGeometryMetrics`, `compareUnifiedSheetScores`, `packBestSheet`):** Dùng chung 100% Tấm rời & Tôn cuộn; đo thật cả `trappedPit` lẫn `underRoofVoid` (chỉ tính thanh chữ nhật `coEdgeEligible` và khe dọc thật `≥ 40 mm` để không báo oan Lõi 1A / Vành tròn / Tai Treo); 100% lượng tử hóa số nguyên (0 `Math.abs` trong comparator); khóa sàn mật độ `utilTierRank` (`bestCleanUtil - 0.035`) TRƯỚC `anchorRank` (chặn tuyệt đối tấm `79.6%` thắng tấm phẳng `97–99%`); giữ khóa đuôi Tôn cuộn (cấm đứng lẻ khi còn `≥ 2` thanh, chỉ ngoại lệ đúng `1` thanh cuối).
   - **Xoay riêng từng tấm & Chỉnh sửa 2D + Khay tạm (`sheetOrientationOverrides`, `manualSheetLayouts`):** Hoạt động đồng nhất Tôn cuộn & Tôn tấm rời; tự rơi an toàn về xếp tự động nếu đổi khe cắt/quy cách.
7. **PDF Đột/Trải tấm, DIM Modal & Ngôn ngữ phổ thông:**
   - PDF 100% Đen-Trắng `#000000/#FFFFFF`, nhúng Logo EUS B&W offline; `roundDim` đồng bộ làm tròn `.5`; Header chỉ hiện `PDF`/`DXF` trên tab Bản Vẽ đơn; 100% tiếng Việt phổ thông sạch (không lộ `SeYoung`, `G00`, `API`, `JSON`, `IndexedDB`).

## 4. Trạng thái các Đợt
- **Mốc v2.2 – v2.12 Production (nền tảng):** 10 sản phẩm (`Thanh V/U rời`, `Vật Liệu V`, `Kín 4 góc ngoài` Bích U + Khấu Chấn V), xuất `.CNC`/`.ZIP`/`.DXF`/`.PDF`, cột trái `Danh sách tấm`, đổi khổ theo độ dày, xoay riêng từng tấm.
- **Mốc v2.13 Production (mới nhất — đã phát hành Trang chính & đồng bộ Preview `0ae55e2`, `main` `f53d90c`):**
  1. **Tự động Gap giữ phôi `0.8 mm` & Chỉnh sửa 2D + Khay tạm liên tấm (`6adaee7`, `a60026b`):** Khóa `[GAP-1..3]` cả trên `Cắt Trùng Đường` & cắt đứt cuộn `Y: 0 → 1202.0`; thêm `src/core/nestingEditor.ts` và chế độ Chỉnh sửa 2D trực quan.
  2. **Đại tu tinh gọn tận gốc `src/core/nestingEngine.ts` (`ad08682`):** Cắt giảm từ `8.257` dòng → **`4.883` dòng** (-40,9%), xóa 5 lớp vá chồng chéo, thay bằng 2 lõi toán học + 1 bộ chấm điểm trung thực bắc cầu; thêm **`Test 30`** tái hiện ca thực tế LSX 10591 (**23 mục Bích U `1.5 mm`, 648 chi tiết**, `0` hang ngầm, `0` hố kẹp, không tấm tụt `79.6%`, rút tổng mét cuộn).
  3. **2 điểm chốt cuối & Rà soát hồi quy toàn hệ thống (`f53d90c`):** Thêm `appendVertNotchRoofCandidates` + **`Test 31`** (giữ lồng ngàm đứng 3 tầng `90°↔270°` cao `~1065 mm` + `fillGravityRoofStrip` lấp thanh lẻ `80–100 mm` lên trần `0 mm` overhang & `floorPenalty = 0`); bỏ vòng halo lớn trên chấm `Gap giữ phôi` ở cả `NestingViewport.tsx` & `DxfPreviewModal.tsx` (1 chấm đỏ gọn `#ef4444`, viền `#0B0E14` mảnh `non-scaling-stroke`).
- **Kết quả kiểm chứng (`/eus-verify`) & Rà soát hồi quy:**
  - `npm run check:hooks`: PASS — **89 file `src/`**, 0 vi phạm.
  - `npx tsc --noEmit`: PASS — 0 lỗi; luật import 1 chiều `src/core/*`: 0 vi phạm.
  - `npm test`: **28 file test / 199 test PASS 100%** (gồm `Test 1–31`, `gapAndManualEditorTdd`, `thanhVU`, `stage1CncAndDimTdd`, `bodorDxfAndCutOrderTdd`, `vanhVTron`, `Test #4 < 300 ms`, `Test 30 < 1500 ms`/kịch bản).
  - `npm run build` + build Production (`--base=/EUS-BichV/`) + build Preview (`--base=/EUS-BichV/preview/`): PASS sạch lỗi; đã xác minh `origin/gh-pages:index.html` & `origin/gh-pages:preview/index.html`.

## 5. Mục tiêu Đợt tiếp theo
1. **`Cài đặt → Từ khóa Vẽ nhanh`:** Nhập 1 đoạn chữ mô tả nhanh để tự dựng Bích V.
2. **`Cài đặt → Lịch sử vẽ (Google Sheet)`:** Đồng bộ metadata LSX đã lưu lên Google Sheet riêng.
3. **Đợt 2 sản phẩm mới:** Triển khai `bich-v-tyren-ong` & `bich-v-tyren-cut` theo slot sẵn trong `src/flanges/registry.ts`.
