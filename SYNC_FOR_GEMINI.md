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
- **`src/core/`**: `types.ts`, `drawingWizard.ts`, `globalSettings.ts`, `historyStorage.ts`, `templateStorage.ts`, `batchOperations.ts`, `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts`, `geometry2d.ts`, `nestingEngine.ts`, `cncExporter.ts`, `dxfExporter.ts`, `pdfExporter.ts`, `fileNaming.ts`, `vMaterial.ts`, `txtFontVector.ts`.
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
5. **Xuất `.CNC` Trải tấm & `.DXF` (`AC1021`) chuẩn Bodor Thinker 3.0:**
   - **Trải tấm xuất `.CNC` (và `.ZIP` chứa `.CNC`)** qua `src/core/cncExporter.ts`: tọa độ 1 thập phân (không `-0.0`), `N00..`, `CRLF`, lọc `G00` trùng, kết thúc `T20 → T02 → M03`, cấm đục mồi ngoài `[0..sheetWidth]`, lỗ tròn/Oval cắt kín bằng cung `G02/G03` (`chord < 2*R`), chu trình cắt cuốn chiếu theo cột `Trái → Phải`, tôn cuộn `>= 6000 mm` khổ `1200/1205` khóa cắt đứt `X_end` đi đúng `Y: 0.0 → 1202.0` (`sheetWidth + 2.0` cho khổ cuộn khác).
   - **Tên file Trải tấm đơn giản:** `<LSX>_#1.cnc`, `<LSX>_#2.cnc`... (đánh số liên tục qua nhiều độ dày, đồng bộ 1:1 với tiêu đề PDF Trải tấm và nút tải `.DXF` phụ kiểm tra CAD `<LSX>_#1.dxf`; nếu trống LSX dùng `BanVe_#1.cnc`). Bản vẽ đơn/batch giữ tiền tố 4 mã `V`, `U`, `TT`, `V_tron`.
   - **`.DXF` `AC1021`:** `$INSUNITS = 4` (mm), tỷ lệ 1:1, trục Y hướng lên, giữ mã `390` trong `LAYER`, không mã `420`/`$CECOLOR`, màu Vàng ACI 2 (`62 = 2`, chặn ACI 4), không xuất `SHEET`, đã gỡ hoàn toàn `Khắc Số Mục` (`MARK`) khỏi UI & file xuất Trải tấm (giữ nguyên số mục in trên PDF). Lỗ tròn xuất `CIRCLE`; lỗ Oval xuất 4 entity `LINE → ARC → LINE → ARC` CCW nối khít.
6. **Trải tấm Khối cột / Dải sạch, `Xoay thông minh`, Xoay riêng từng tấm & Chuẩn 4 tầng (`nestingEngine.ts`):**
   - Kiến trúc **Khối cột / Dải sạch** (đã loại bỏ nhánh vá lưới hỗn loạn ở đầu tấm): khóa cứng đáy `Y = 0` phẳng (dải thanh đứng `90°` luôn bám đáy `Y = 0`, dải ngang luôn đặt trên đỉnh; không thò đuôi lấn đáy giữa các mục khác khổ).
   - Chấm điểm từ điển 4 tầng: `(1)` ít tấm / ít tôn thừa nhất → `(2)` dồn chặt TRÁI để `X_end` nhỏ nhất → `(3)` dồn chặt DƯỚI bám `Y = 0` không gãy dải đáy → `(4)` mảng tôn thừa vuông vắn nhất (cạnh ngắn lớn nhất, ít mảnh vụn).
   - Ghép chuỗi lồng liên hoàn `0° → 180° → 0° → ...` cả hàng (cả `Khe = 0` lẫn `Khe > 0` với stagger ±) + lồng chéo khác mục cùng khổ `H` + Xếp dải đồng nhất (Band Packing `0°/90°` cột dọc bám đáy `Y = 0`, thanh ngang dồn dải trên), 100% kiểm định đa giác thật (`polygonsIntersectOrCloserThan` + `validateWorkingSheets`), `< 300 ms`.
   - **Xoay riêng từng tấm (`sheetOrientationOverrides`):** khóa theo `${thickness}:${groupIndex}`, xếp tuần tự từng tấm trên rổ phôi còn lại để khi đổi `Tấm #k` thì `#1..k-1` giữ nguyên, `#k` đổi đúng chế độ (`0° / 90° / 0°/90° / Xoay thông minh`) và `#k+1..` tự tính phần còn lại (0 mất/trùng phôi); UI `NestingViewport` hiển thị badge chế độ riêng + nút `Áp dụng tất cả`.
7. **PDF Đột/Trải tấm, DIM Modal & Ngôn ngữ phổ thông:**
   - PDF 100% Đen-Trắng `#000000/#FFFFFF`, nhúng Logo EUS B&W offline; `roundDim` đồng bộ làm tròn `.5` giữa 2D, Phôi 2D, Modal sửa lỗ, PDF và `DIM` DXF.
   - Modal `Sửa lỗ từng cạnh / Tự do` vẽ đủ 100% chuỗi bước lỗ liên tục kèm đường gióng + tự so le chữ khi sát nhau + cột `BƯỚC ΔX` gọn tối đa 2 số thập phân.
   - Header chỉ hiện `PDF` / `DXF` trên tab Bản Vẽ đơn (`Bản Vẽ`, `Phôi 2D`, `3D`), ẩn ở `Vẽ Hàng Loạt` và `Trải tấm`; menu chuột phải Trải tấm không còn hướng xếp thủ công; 100% tiếng Việt phổ thông (không lộ `SeYoung`, `G00`, `API`, `JSON`, `IndexedDB`).

## 4. Trạng thái các Đợt (Đã hoàn thiện trên `main` & Production)
- **Mốc v2.2 – v2.6 Production (nền tảng):** 10 sản phẩm, `Vật Liệu V`, `Chỉ có lỗ góc`, DXF Bodor, chia lỗ `Từ tâm ra biên`, Modal `Sửa lỗ từng cạnh / Tự do`, Bích U `Kín 4 góc ngoài` + Khấu Chấn V, Trải tấm + PDF B&W, tiền tố 4 mã, `+ Nhánh`, `Sửa hàng loạt`, Lịch sử vẽ tách `BanVe\` & `TraiTam\`, `Mẫu hay dùng`, và bản vá toàn diện A1–A8 + B1–B5.
- **Mốc v2.7 Production:** DXF Layer 0 ACI 2 + bọc BLOCK `EUS_COEDGE_SHEET` khi Cắt Trùng Đường, tôn thừa Kiểu B dừng đúng `X_end`, cắt đứt tôn cuộn `>= 6000 mm`, và Xoay thông minh đa giác thật.
- **Mốc v2.8 Production:** Chuyển Trải tấm sang `.CNC` / `.ZIP (.CNC)` chuẩn Bodor (`cncExporter.ts`, cắt đứt tôn cuộn 6m `Y: 0.0 → 1202.0`), đơn giản tên file `<LSX>_#n.cnc`, gỡ `Khắc Số Mục` (`MARK`), nâng cấp DIM Modal & ẩn nút xuất header ở `Vẽ Hàng Loạt` / `Trải tấm`.
- **Mốc v2.9 Production (mới nhất):**
  1. **Đại tu lõi xếp tấm Khối cột / Dải sạch (`nestingEngine.ts`, `types.ts`):** Loại bỏ nhánh vá lưới hỗn loạn ở đầu tấm; diệt tận gốc 3 lỗi thực tế (2 tầng đứng đều, cấm thanh ngang chui đáy đẩy lệch dãy đứng, cấm thò đuôi tụt tầng giữa tấm) trên cả tấm rời `1250×3200` lẫn tôn cuộn `1200×6000` (`Khe > 0` & `Cắt Trùng Đường`); giữ trọn chuỗi lồng liên hoàn `0° → 180° → ...` & lồng chéo khác mục cùng bề rộng + Band Packing 4 tầng.
  2. **Xoay riêng từng tấm (`types.ts`, `nestingEngine.ts`, `NestingViewport.tsx`, `App.tsx`):** Lưu `sheetOrientationOverrides` theo `${thickness}:${groupIndex}`, xếp tuần tự trên rổ phôi còn lại (đổi `#k` không ảnh hưởng `#1..k-1`, `#k+1..` tự tính, 0 mất/trùng phôi), hiển thị nhãn riêng từng tấm + nút `Áp dụng tất cả`, đồng bộ 100% xuất `.CNC` / `.ZIP (.CNC)` & `.PDF`.
- **Kết quả kiểm chứng (`/eus-verify`):**
  - `npm run check:hooks`: 0 vi phạm (**83 file `src/`**).
  - `npx tsc --noEmit`: 0 lỗi.
  - `npm test`: **26 file test / 160 test PASS 100%** (gồm `tests/stage1CncAndDimTdd.test.ts` & 14 test TDD `tests/smartNesting2DTdd.test.ts`).
  - `npm run build`: Thành công sạch lỗi.

## 5. Mục tiêu Đợt tiếp theo
1. **`Cài đặt → Từ khóa Vẽ nhanh`:** Nhập 1 đoạn chữ mô tả nhanh để tự dựng Bích V.
2. **`Cài đặt → Lịch sử vẽ (Google Sheet)`:** Đồng bộ metadata LSX đã lưu lên Google Sheet riêng.
3. **Xếp tấm tự do (Free-form Nesting):** Kéo thả, xoay tay và tối ưu phôi tự do trên tấm tôn.
