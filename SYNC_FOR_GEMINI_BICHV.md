# SYNC_FOR_GEMINI_BICHV.md — Trạng thái & Đồng bộ Dự án Auto Bích V by VietEUSHP (EUS-BichV)

## 1. Tổng quan & Kiến trúc 3 lớp
- **Repository:** `https://github.com/EUSTEEL/EUS-BichV`
- **Trang chính (Production):** `https://eusteel.github.io/EUS-BichV/` (chỉ phát hành khi có lệnh → build bắt buộc `--base=/EUS-BichV/` + kiểm tra `dist/index.html` → deploy gốc `gh-pages`, giữ nguyên `.nojekyll` & `preview/`)
- **Preview URL:** `https://eusteel.github.io/EUS-BichV/preview/` (luôn đi kèm `git push origin main` + build `--base=/EUS-BichV/preview/` → chỉ cập nhật `preview/` trên `gh-pages`; xem skill `eus-bichv-gh-pages-deploy`)
- **Skills dự án (`.agents/skills/`):** `react-best-practices` (tối ưu React/rendering/bundle), `systematic-debugging` (gỡ lỗi có hệ thống theo nguyên nhân gốc), `ui-ux-pro-max` (thiết kế & kiểm chuẩn UI/UX), `pdf` (xử lý/kiểm tra PDF); kèm các skill quy trình EUS (`/eus-verify`, `/eus-sync`, `/eus-handoff`, `eus-bichv-gh-pages-deploy`, `eus-apply-rule`).
- **Đơn vị sử dụng:** Xưởng cơ khí & ống gió EUSTEEL Hải Phòng.
- **Công nghệ:** React + TypeScript + Vite + TailwindCSS + Three.js (`3D`) + `@tarikjabiri/dxf` (`AC1021`) + `jsPDF` (nhúng offline Roboto Unicode + Logo EUS B&W) + Vitest.
- **Luật import một chiều nghiêm ngặt (khóa bằng unit test):**
  - `src/core/*` KHÔNG import từ `src/flanges/*` hay `src/batch/*`.
  - `src/flanges/*` & `src/batch/*` CHỈ import từ `src/core/*`.
  - `src/App.tsx` là composition root duy nhất.

## 2. Bản đồ file lõi
- **`src/core/`**: `types.ts`, `drawingWizard.ts`, `globalSettings.ts`, `historyStorage.ts`, `templateStorage.ts`, `batchOperations.ts`, `thicknessGeometry.ts`, `holeDistribution.ts`, `rectFlangeBase.ts`, `standaloneBarBase.ts`, `geometry2d.ts`, `nestingEngine.ts`, `cncExporter.ts`, `dxfExporter.ts`, `pdfExporter.ts`, `fileNaming.ts`, `vMaterial.ts`, `txtFontVector.ts`.
- **`src/core/components/`**: `RightParamDrawer.tsx`, `EdgeHoleEditorModal.tsx`, `HistoryModal.tsx`, `SaveHistoryDialog.tsx`, `TemplatesModal.tsx` (gồm `SaveTemplateDialog`), `Cad2DViewport.tsx`, `Cnc2DViewport.tsx`, `Punch2DViewport.tsx`, `RectFlange3DMesh.tsx`, `Viewport3DFrame.tsx`, `NestingViewport.tsx`, `DxfPreviewModal.tsx`, `PdfPreviewModal.tsx`, `GlobalSettingsModal.tsx`, `SmartContextMenu.tsx`, `HoleSpecEditor.tsx`, `ErrorBoundary.tsx`.
- **`src/flanges/`**: `registry.ts` + 9 module (`bich-v-vuong`, `bich-v8`, `bich-v-tuy-chon`, `bich-u-vuong`, `thanh-v-u`, `vanh-v-tron`, `tai-treo-v`, `tai-treo-u`, `tai-treo-tuy-chon`).
- **`src/batch/`**: `BatchDock.tsx`, `BatchTableViewport.tsx`, `BatchRowSpecModal.tsx`, `BatchBulkEditModal.tsx`, `excelFileImporter.ts`, `excelPasteParser.ts`.
- **`src/App.tsx`**: Composition root duy nhất; **`scripts/check-hooks.mjs`**: Kiểm tra tĩnh Rules-of-Hooks; **`.agents/skills/`**: `react-best-practices/`, `systematic-debugging/`, `ui-ux-pro-max/`, `pdf/`.

## 3. Rào chắn bất biến (Quy chuẩn xưởng — Không tự ý thay đổi)
1. **Không trừ chấn:** Khổ phôi trải phẳng Bích V / Thanh V = `A + B`; Bích U / Thanh U = `A + B + G`.
2. **Công thức `L_CAD`, `W_CAD`:** Quay Trong = `L - 3`, `W - 3`; Quay Ngoài + Ống thường = `L + 5 + 2*B`; Quay Ngoài + EI-30..120 = `L - 3 + 2*B` (`EI-120` bắt buộc `V40x40` tim `8 mm` hoặc `V50x50` tim `10 mm` từ mép ngoài). Riêng **`Thanh V / Thanh U rời`** dùng chiều dài phôi cắt thật `L` (0 bù trừ lắp ghép), `Theo yêu cầu` chia trực tiếp trên `[0..L]` (không trừ `2*B`), hiện `Vật Liệu V` cho Thanh V & ẩn cho Thanh U, bỏ hoàn toàn `MARK` (`noLaserMark: true`).
3. **Bù trừ độ dày `t` & mép ống 3D:** V Quay Trong (2 thanh phủ chữ nhật, 2 thanh lọt lòng ngàm `B - t`); V Quay Ngoài (2 thanh phủ vát `45°` cánh ôm, 2 thanh lọt lòng chữ nhật); Bích U mặc định Hở 4 góc / tùy chọn **Kín 4 góc ngoài** (Cạnh lọt lòng giữ phôi chữ nhật phẳng `K_in × (A+B+G)`; Cạnh phủ thêm 2 tai gờ bẻ `G × B` ở 2 đầu mút ngoài cùng vùng Cánh lỗ `B` kèm góc cắt vuông `G × G`, 2 đường chấn dọc dài `B` & vết Khấu Chấn V `1.0 × 2.0 mm` trên mép ngang trên, gập 90° trên 3D); 3D lật mép `+8 mm` cho V ngoài ống thường (`V30/V40/V50`), còn lại `+0 mm`.
4. **Triết lý "Vẽ là phải chọn":** Không có bản nháp hay giá trị mặc định ngầm. Thứ tự bước bắt buộc:
   - **Bích chữ nhật & Thanh V / Thanh U rời:** `... → Kích thước → Gia Công → Đột Lỗ → Loại lỗ đột`.
   - **Vành V tròn:** `... → Kích thước → Chia mảnh Lego → Đột Lỗ → Loại lỗ đột`.
   - **Tai Treo:** Giữ nguyên (`... → Kích thước → Đột Lỗ → Loại lỗ đột` / `Lỗ đinh tán cánh ôm`).
   - **2 mốc trạng thái:** `isWizardReadyToPreview` dựng hình xem trước tức thì khi xong `Gia Công` / `Chia mảnh Lego`; `isWizardReadyToSave` chỉ mở khóa `Lưu vẽ hàng loạt`, `Lưu làm mẫu` & xuất PDF/DXF khi chọn xong `Đột Lỗ` (+ `Loại lỗ đột`).
5. **Xuất `.CNC` Trải tấm & `.DXF` (`AC1021`) chuẩn Bodor Thinker 3.0:**
   - **Trải tấm xuất `.CNC` (và `.ZIP` chứa `.CNC`)** qua `src/core/cncExporter.ts`: tọa độ 1 thập phân (không `-0.0`), `N00..`, `CRLF`, lọc `G00` trùng, kết thúc `T20 → T02 → M03`, cấm đục mồi ngoài `[0..sheetWidth]`, lỗ tròn/Oval cắt kín bằng cung `G02/G03` (`chord < 2*R`), chu trình cắt cuốn chiếu theo cột `Trái → Phải`. Nhận diện Tôn cuộn qua `isCoilNestingSheet` (`isCoilMode` / `t ≤ 1.5 mm`): cắt đứt `X_end` đi `Y: 0.0 → 1202.0` cho khổ `1200/1205` (`sheetWidth + 2.0` cho khổ cuộn khác); nhóm `t > 1.5 mm` luôn là Tôn tấm rời & KHÔNG cắt đứt kiểu cuộn. Thanh V/U có vát đầu hoặc khấu tự do đặt `coEdgeBlocked: true` để xuất biên khép kín độc lập an toàn.
   - **Tên file Trải tấm đơn giản:** `<LSX>_#1.cnc`, `<LSX>_#2.cnc`... (đánh số liên tục qua nhiều độ dày, đồng bộ 1:1 với tiêu đề PDF Trải tấm và nút tải `.DXF` phụ kiểm tra CAD `<LSX>_#1.dxf`; nếu trống LSX dùng `BanVe_#1.cnc`). Bản vẽ đơn/batch dùng 6 mã tiền tố theo thứ tự cố định `V → U → ThanhV → ThanhU → TT → V_tron`.
   - **`.DXF` `AC1021`:** `$INSUNITS = 4` (mm), tỷ lệ 1:1, trục Y hướng lên, giữ mã `390` trong `LAYER`, không mã `420`/`$CECOLOR`, màu Vàng ACI 2 (`62 = 2`, chặn ACI 4), không xuất `SHEET`, đã gỡ hoàn toàn `Khắc Số Mục` (`MARK`) khỏi UI & file xuất Trải tấm (giữ nguyên số mục in trên PDF). Lỗ tròn xuất `CIRCLE`; lỗ Oval xuất 4 entity `LINE → ARC → LINE → ARC` CCW nối khít.
6. **Trải tấm Tách khổ theo độ dày, Tôn cuộn `1.5 mm`, Khối cột / Dải sạch & Xoay riêng (`nestingEngine.ts`):**
   - **Tự động tách khổ theo độ dày & ghi đè thủ công (`resolveGroupSheetSpec`, `sheetSizeOverridesByThickness`):** Mặc định tự tách `t ≤ 1.5 mm` → **Tôn cuộn** (`1200×6000 mm`) và `t > 1.5 mm` → **Tôn tấm rời** (`1250×3200` / `830×3200`). Khi người dùng bấm preset hoặc nhập tay `Khổ`, lưu vào `sheetSizeOverridesByThickness[makeThicknessSizeKey(t)]` để xếp lại ngay cho nhóm độ dày đang xem; `isCoilMode` chỉ bật khi `t ≤ 1.5 mm` VÀ chiều dài thực tế `≥ 6000 mm`.
   - **Lõi Tôn cuộn (`buildCoilSheetCandidates` + `packBestCoilSheet`):** Tối ưu tổng chiều dài cuộn `sum(X_end)` và mật độ thực vùng cắt `usedArea / (X_end × sheetWidth)`; ngắt sạch tại `X_end` dồn phần dư về tấm sau; CẤM nhét thanh xoay đứng lẻ vào khoảng dư đuôi `[X_end .. 6000]` sau khối ngang khi loại thanh còn `>= 2` thanh (chỉ cho phép ngoại lệ còn duy nhất `1` thanh cuối cùng). Vùng ngoài `X_end` là `Phần cuộn chưa cắt`, không tính là tôn thừa (`right-main` bị lọc khỏi `remnants`, giữ nguyên `mainCutX` & đường cắt đứt `main-y`).
   - **Row-First Bottom-Up & Chống lõm / Gom tôn thừa (áp dụng cả Tôn cuộn & Tôn tấm rời):** Giữ kiến trúc **Khối cột / Dải sạch** (khóa đáy `Y = 0` phẳng, chuỗi lồng ngàm liên hoàn `0°↔180°` + lồng chéo khác mục + Band Packing `0°/90°`, kiểm định đa giác thật 100%) kết hợp bộ ứng viên **Row-First Bottom-Up** và ràng buộc đơn điệu (`topWidth` hàng trên ≤ hàng dưới, cột sau ≤ cột trước) + phạt biên dạng lõm & số mảnh tôn thừa (`remnantCount`), gom sạch tôn thừa về tối đa 2 mảng lớn (**Phải** và **Trên**; tối đa 1 mảng Trên + phần cuộn chưa cắt trên Tôn cuộn).
   - **Xoay riêng từng tấm (`sheetOrientationOverrides`):** Hoạt động đồng nhất trên cả Tôn cuộn và Tôn tấm rời theo khóa `${thickness}:${groupIndex}` (`#1..k-1` giữ nguyên, `#k` đổi đúng, `#k+1..` tự tính).
7. **PDF Đột/Trải tấm, DIM Modal & Ngôn ngữ phổ thông:**
   - PDF 100% Đen-Trắng `#000000/#FFFFFF`, nhúng Logo EUS B&W offline; `roundDim` đồng bộ làm tròn `.5` giữa 2D, Phôi 2D, Modal sửa lỗ, PDF và `DIM` DXF. UI & PDF Trải tấm hiển thị rõ `Tôn cuộn` vs `Tôn tấm` kèm khổ từng nhóm, chiều dài cắt thực `X_end`, hiệu suất `0..X_end` và tổng chiều dài cuộn (m).
   - Modal `Sửa lỗ từng cạnh / Tự do` vẽ đủ 100% chuỗi bước lỗ liên tục kèm đường gióng + tự so le chữ khi sát nhau + cột `BƯỚC ΔX` gọn tối đa 2 số thập phân (hỗ trợ cả chế độ 1 thanh cho `Thanh V / Thanh U rời`).
   - Header chỉ hiện `PDF` / `DXF` trên tab Bản Vẽ đơn (`Bản Vẽ`, `Phôi 2D`, `3D`), ẩn ở `Vẽ Hàng Loạt` và `Trải tấm`; menu chuột phải Trải tấm không còn hướng xếp thủ công; 100% tiếng Việt phổ thông (không lộ `SeYoung`, `G00`, `API`, `JSON`, `IndexedDB`).

## 4. Trạng thái các Đợt
- **Mốc v2.2 – v2.11 Production (đang chạy trên trang chính):** 10 sản phẩm (gồm `Thanh V / Thanh U rời`), `Vật Liệu V`, `Chỉ có lỗ góc`, chia lỗ `Từ tâm ra biên`, Modal `Sửa lỗ từng cạnh / Tự do`, Bích U `Kín 4 góc ngoài` + Khấu Chấn V, Trải tấm `.CNC` / `.ZIP (.CNC)` + PDF B&W, Tách khổ tự động Tôn cuộn `1.5 mm` (`1200×6000` + cắt đứt `X_end`) vs Tôn tấm rời (`1250×3200`/`830×3200`), Khối cột / Dải sạch & Xoay riêng từng tấm.
- **Đợt v2.12 Preview Online (mới nhất — đã đẩy `main` `dc22d9a` & `/preview/` `0a4b83d`, chờ duyệt phát hành trang chính):**
  1. **UX/UI Workbench CAD/CNC (`d0b434b`):** Gọn Header 44px và tinh gọn Modal sửa lỗ.
  2. **Cột trái `Danh sách tấm` & Row-First chống lõm (`f7d7209`):** Bỏ tab cuộn ngang, dựng cột trái `232px` (thu gọn `40px`, tổng hợp theo nhóm độ dày, thẻ dọc gọn, bộ đếm `N của M`); bổ sung chiến lược Row-First Bottom-Up + ràng buộc đơn điệu chống hốc lõm & gom tôn thừa.
  3. **6 điểm hoàn thiện Trải tấm (`dc22d9a`):** Đổi khổ tôn ngay theo nhóm độ dày (`sheetSizeOverridesByThickness`, đồng bộ preset & 2 ô `Khổ`, `isCoilMode` chỉ bật khi `t ≤ 1.5 mm` & dài `≥ 6000 mm`); hỗ trợ đủ 4 phím mũi tên (`↑ ↓ ← →`) đổi tấm; kéo `Cắt Trùng Đường (0 mm)` & `Tách tôn thừa` về sát sau ô `Khe`; mặc định mở tab `Trải tấm` chọn `Hàng loạt` + tích hết mục + `Xoay thông minh`; làm rõ trạng thái xoay riêng (viền hổ phách `Đang xoay riêng Tấm #N` + nút `Về mặc định chung` + badge `Xoay riêng` ở cột trái).
- **Kết quả kiểm chứng (`/eus-verify`):**
  - `npm run check:hooks`: 0 vi phạm (**88 file `src/`**).
  - `npx tsc --noEmit`: 0 lỗi.
  - `npm test`: **27 file test / 182 test PASS 100%** (gồm đủ Test 1–23 TDD Trải tấm).
  - `npm run build` & `npm run build:preview`: Thành công sạch lỗi; Preview live tại `https://eusteel.github.io/EUS-BichV/preview/`.

## 5. Mục tiêu Đợt tiếp theo
1. Kiểm duyệt bản Preview Online `v2.12` → phát hành trang chính (`https://eusteel.github.io/EUS-BichV/`) khi có lệnh.
2. **`Cài đặt → Từ khóa Vẽ nhanh`:** Nhập 1 đoạn chữ mô tả nhanh để tự dựng Bích V.
3. **`Cài đặt → Lịch sử vẽ (Google Sheet)` & Xếp tấm tự do (Free-form Nesting):** Đồng bộ metadata LSX lên Google Sheet và hỗ trợ kéo thả/xoay tay phôi tự do.
