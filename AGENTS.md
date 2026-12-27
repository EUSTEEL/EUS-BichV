# AGENTS.md — Quy chuẩn Dự án Web App EUSTEEL

## Phần A — Quy tắc chung EUS Web App (Bắt buộc mọi dự án)

### 1. Giao tiếp & Phạm vi sửa code
- Luôn trao đổi, lập kế hoạch và báo cáo ngắn gọn bằng tiếng Việt.
- Chỉ sửa đúng các file và phạm vi đã chốt trong kế hoạch; không tự ý refactor, đổi tên file hay đổi giao diện ngoài phạm vi yêu cầu.
- Trước khi thay đổi logic lõi hoặc đụng từ 3 file trở lên, phải chốt phương án ngắn gọn trước khi sửa.

### 2. Kiến trúc 3 lớp bắt buộc
- Tách sạch 3 lớp: **Lõi tính toán/xử lý thuần** (`core/` — không phụ thuộc DOM/React để chạy unit test độc lập), **Lớp dịch vụ/đồng bộ** (`services/` — Google Sheets, Drive, Zalo, import/export file), và **Lớp giao diện** (`components/` hoặc `ui/`).
- Không trộn công thức kỹ thuật, quy tắc tính sản lượng hoặc bộ phân tích file (.CNC, DXF, Excel, PDF) vào trong component giao diện.

### 3. An toàn nghiệp vụ xưởng & dữ liệu
- **Chọn tường minh:** Không tự ý điền giá trị mặc định cho các tham số sản xuất quan trọng (loại bích, chiều quay, vật liệu, nhà máy, phân quyền) nếu người dùng chưa chọn, tránh bấm nhầm gây sai phôi hoặc sai số liệu.
- **Khóa sai số bằng test:** Mọi thay đổi ở lớp lõi bắt buộc có unit test hoặc đối chiếu file mẫu thật trước khi chỉnh giao diện.
- **Bảo mật:** Tuyệt đối không ghi cứng mật khẩu, API key, URL webhook nhạy cảm hoặc commit file `.env` lên GitHub.

### 4. Kỷ luật Remote Workbench & Kiểm chứng
- Trước khi báo hoàn thành bất kỳ đợt nào, bắt buộc chạy test tự động và `npm run build` sạch lỗi (ưu tiên chạy `/eus-verify`).
- Tối đa 2 vòng tự sửa nếu gặp lỗi build/test; nếu vẫn fail thì dừng lại báo nguyên nhân gốc, không tự đoán mò sửa tiếp.
- Khi cần xem trước giao diện trên Remote Workbench, khởi chạy dev/static server trực tiếp từ phiên chat để hiện thẻ Live Preview.
- Không tự ý chạy `git push --force` hoặc xóa lịch sử nhánh chính.

### 5. Quản trị ngữ cảnh & Đóng phiên
- Sau khi hoàn thành một đợt tính năng hoặc sửa lỗi lớn, nhắc người dùng chạy `/eus-sync` để cập nhật file đồng bộ.
- Chủ động cảnh báo người dùng mở phiên chat mới (và gợi ý chạy `/eus-handoff`) khi hội thoại kéo dài nhiều lượt hoặc khi chuyển sang module độc lập khác.

---

## Phần B — Đặc thù riêng của dự án này

- **Tên dự án & Nhóm:** **EUS-BichV** — thuộc họ *Kỹ thuật CAD/CNC* (Web App CAD độc lập phục vụ xưởng **EUSTEEL Hải Phòng**, thiết kế và xuất phôi cắt CNC `.DXF` `AC1021` + bản vẽ đột xưởng `.PDF` A4 ngang + mô phỏng 3D thời gian thực).
- **File đồng bộ:** `SYNC_FOR_GEMINI_BICHV.md`
- **Bản đồ file lõi:**
  - `src/core/rectFlangeBase.ts` — Lõi dựng hình học bích chữ nhật (Bích V, Bích U, bù trừ độ dày `t`).
  - `src/core/thicknessGeometry.ts` & `src/core/holeDistribution.ts` — Hình học theo độ dày tôn `t` và thuật toán chia lỗ đối xứng.
  - `src/core/dxfExporter.ts` & `src/core/pdfExporter.ts` — Xuất phôi cắt CNC `.DXF` (`AC1021`) và bản vẽ đột xưởng `.PDF` A4 ngang.
  - `src/core/nestingEngine.ts` — Thuật toán xếp phôi cắt tấm (nesting).
  - `src/flanges/registry.ts` — Đăng ký các phân hệ sản phẩm cắm-rút.
  - `src/App.tsx` — Composition root duy nhất kết nối `core` + `flanges/registry` + `batch`.

### 1. Mục đích dự án & Phạm vi sản phẩm
**EUS-BichV** là Web App CAD độc lập phục vụ xưởng **EUSTEEL Hải Phòng**, thiết kế và xuất phôi cắt CNC (`.DXF` `AC1021`) + bản vẽ đột xưởng (`.PDF` A4 ngang) + mô phỏng 3D thời gian thực cho:
- **Đợt 1 (đang triển khai):**
  1. `bich-v-vuong` — Bích V vuông (Quay Trong / Quay Ngoài, Ống Thường / EI-30..120).
  2. `bich-u-vuong` — Bích U vuông (kế thừa Bích V + gờ bẻ ngoài `G`, Hở 4 góc mặc định / Kín 4 góc tùy chọn).
  3. `vanh-v-tron` — Vành V tròn đột lỗ mặt phẳng (nguyên vành 1 mảnh hoặc chia 2/3/4 mảnh khớp nối Lego).
- **Đợt 2 (chừa sẵn slot trong `src/flanges/registry.ts`):**
  4. `bich-v-tyren-ong` — Bích V tyren ống.
  5. `bich-v-tyren-cut` — Bích V tyren cút.

### 2. Kiến trúc 3 lớp cắm-rút (Import một chiều nghiêm ngặt)
```
src/
├── core/        # Lõi dùng chung: types, hình học theo độ dày t, chia lỗ, DXF, PDF, UI base
├── flanges/     # Các phân hệ sản phẩm (chỉ import từ ../core) + registry.ts
├── batch/       # Quản lý LSX nhiều mục, dán từ Excel/Sheets, xuất gộp (chỉ import từ ../core)
├── assets/      # Font Unicode tiếng Việt (Roboto-Regular.ttf, Roboto-Bold.ttf) nhúng offline
└── App.tsx      # Composition root duy nhất kết nối core + flanges/registry + batch
```

#### Luật Import Bắt Buộc
- `src/core/*` **KHÔNG** được import từ `src/flanges/*` hoặc `src/batch/*`.
- `src/flanges/<module>/*` **CHỈ** được import từ `src/core/*` và các file nội bộ cùng phân hệ; **KHÔNG** import từ `src/batch/*` hay phân hệ khác.
- `src/batch/*` **CHỈ** được import từ `src/core/*`; nhận cấu hình/module thông qua props/callback từ `App.tsx`.
- Luật này được kiểm chứng tự động trong bộ unit test `tests/`.

### 3. Rào chắn nghiệp vụ bất biến (Quy chuẩn hình học — Không tự ý thay đổi)
1. **KHÔNG trừ chấn (bỏ K-factor / bend deduction):**
   - Khổ phôi trải phẳng Bích V = đúng `A + B`.
   - Khổ phôi trải phẳng Bích U = đúng `A + B + G`.
2. **Công thức kích thước lắp ghép (`L_CAD`, `W_CAD`) từ ống (`L`, `W`):**
   - `Quay Trong` (Ống thường & EI): `L_CAD = L - 3`, `W_CAD = W - 3`.
   - `Quay Ngoài + Ống thường`: `L_CAD = L + 5 + 2*B`, `W_CAD = W + 5 + 2*B`.
   - `Quay Ngoài + EI-30 / EI-45 / EI-60 / EI-120`: `L_CAD = L - 3 + 2*B`, `W_CAD = W - 3 + 2*B`.
   - `Quay Ngoài + EI-120`: bắt buộc `V40x40` (tim lỗ mặc định `8 mm` từ mép ngoài / `32 mm` từ lòng trong) hoặc `V50x50` (tim lỗ mặc định `10 mm` từ mép ngoài / `40 mm` từ lòng trong); cảnh báo lỗi đỏ nổi bật nếu khác V4/V5.
3. **Bù trừ độ dày tôn `t` khi ghép 4 thanh:**
   - **V Quay Trong:** 2 thanh phủ bì chữ nhật `L_CAD × (A + B)`; 2 thanh lọt lòng cánh ôm `W_CAD - 2*t`, cánh lỗ `W_CAD - 2*B`, ngàm vuông mỗi đầu rộng `B - t`.
   - **V Quay Ngoài:** 2 thanh phủ bì dài `L_CAD`, cánh ôm vát chéo `45°` phần thừa ở 2 đầu phía đối diện hàng lỗ (giữ nguyên 4 lỗ góc); 2 thanh lọt lòng chữ nhật dài `W_in = W_CAD - 2*B`.
   - **Bích U:** mặc định Hở 4 góc ngoài (gờ `G` trên 2 thanh phủ bì khấu bỏ mỗi đầu đúng `B`); tùy chọn Kín 4 góc ngoài (gờ `G` phủ kín vuông góc với khe thoát độ dày `t`).
4. **Chia lỗ & xử lý số lẻ 1 mm (PA 1):**
   - **3D & `.DXF`:** luôn đối xứng tâm tuyệt đối (VD `72.5 - 72.5 mm`).
   - **`.PDF`:** mặc định bật "Làm tròn số nguyên đối xứng" (`72.5 → 72 - 72`, giữ nguyên tổng); có công tắc tắt hiện số thực `.5`.
   - Tách riêng cấu hình 4 lỗ góc và lỗ thân; hỗ trợ lỗ Tròn & Oval; hỗ trợ liên kết `Hàn` / `Tán đinh` (D6 mặc định, bước `<= 100 mm`, né vùng vát/ngàm).
5. **Vành V tròn & Khớp Lego:**
   - Chỉ vẽ vành phẳng; chia `1 / 2 / 3 / 4` mảnh.
   - Mộng Lego mặc định `rộng = W_rim / 3`, `sâu = W_rim / 3`, khe hở cắt laser mặc định `0.2 mm`.
   - Thuật toán tự xoay góc mối nối né lỗ bulong và ưu tiên các mảnh giống hệt nhau (`× N`).
6. **Xuất `.DXF` (`AC1021` — chuẩn AutoCAD 2021 & Bodor Thinker 3.0):**
   - Dùng `@tarikjabiri/dxf`, `$INSUNITS = 4` (mm), `$CLAYER = CUT`, tỷ lệ 1:1, trục Y hướng lên.
   - **Tuyệt đối giữ nguyên mã nhóm `390`** trong bảng `LAYER` (bắt buộc để mở sạch trên AutoCAD 2021); **không** chèn mã TrueColor `420` hay `$CECOLOR` thừa; mọi entity & layer `CUT` dùng màu Vàng `62 = 2` (ACI 2, chặn tuyệt đối ACI 4).
   - **Không ghi khung bao tấm tôn (`SHEET`)** vào `.DXF` (chỉ hiển thị trên UI Trải tấm & PDF). Các layer hợp lệ: `CUT`, `MARK` (1 nét `LWPOLYLINE` hở, chỉ tạo khi bật khắc số), `DIM` (chỉ `DIMENSION` gốc AutoCAD, không vẽ Dim giả bằng `LINE + TEXT`).
   - Hình học lỗ trên `CUT`: 100% lỗ tròn & biên Vành V tròn 1 mảnh xuất `CIRCLE`; 100% lỗ Oval xuất liên tiếp 4 entity `LINE → ARC → LINE → ARC` CCW nối khít `< 1e-6 mm` (tuyệt đối không xuất `LWPOLYLINE` cho lỗ).
7. **Quy chuẩn mép miệng ống 3D (`EUSTEEL DUCT3D`):**
   - `Bích V ngoài + Ống thường (V30/V40/V50)` bẻ lật mép `+8 mm`.
   - `Bích V ngoài + EI / V80x30`, `Bích V trong`, `Bích U`: để thẳng `+0 mm`.
8. **Quy chuẩn Trải tấm, Chu trình cắt & Tôn thừa / Tôn cuộn:**
   - Cho phép xếp khít `Lề Tấm = 0 mm, Khe = 0 mm` (không trừ kerf). Lõi tự chạy đa hướng & đa chiến lược (không bày nút chọn hướng thủ công hay UI `Xem thứ tự cắt`), chọn 1 phương án tốt nhất theo thứ tự: ít tấm nhất → dồn chặt Dưới-Trái để mảng tôn thừa Trên-Phải vuông vắn nhất (ưu tiên cạnh ngắn lớn nhất).
   - Chu trình cắt trong `.DXF`: tuần tự từng cột `Trái → Phải`; trong mỗi cột cắt trọn bộ lỗ từng thanh (`Dưới → Lên`, zíc-zắc `Trái ↔ Phải`) → đường chia ngang & bậc chữ T trong phạm vi cột đó (không kéo ngang xuyên nhiều cột) → kéo dứt đường đứng trục Y chốt cột (nối liền Khấu Chấn V `1×2 mm`).
   - Tôn thừa & tôn cuộn: mọi mảng tôn thừa bậc trên dừng đúng tại `X_end` (không kéo lố sang `sheetLength`); không sinh nét cắt cho khe hẹp `< 100 mm` hoặc dưới ngưỡng `100 × 500 mm`; không cắt đè 4 mép ngoài; giữ mảng cuối tấm vuông liền khối; với khổ tôn cuộn (`>= 6000 mm`) luôn sinh 1 đường cắt đứng trục Y (`Y: 0 → sheetWidth`) tại `X_end` ở bước cuối cùng trong DXF.

### 4. Lệnh kiểm chứng chuẩn & Quy trình Preview / Phát hành
```bash
npm test              # Chạy toàn bộ unit test Vitest
npm run build         # Kiểm tra TypeScript + đóng gói production (base="/")
npm run build:preview # Build Preview với --base=/EUS-BichV/preview/
```
- **Preview:** Đẩy `/preview/` **luôn đi kèm `git push origin main`** (`main` = bản Preview mới nhất để mở phiên chat mới không bao giờ lệch code); kiểm tra `dist/index.html` có `/EUS-BichV/preview/assets/` rồi đẩy `dist/` từ `build:preview` **chỉ vào thư mục `preview/` trên nhánh `gh-pages`** → xem tại `https://eusteel.github.io/EUS-BichV/preview/`.
- **Phát hành trang chính:** Bắt buộc build với `npm run check:hooks && npx tsc -b && npx vite build --base=/EUS-BichV/` (**KHÔNG** đẩy `npm run build` trần lên `gh-pages`), kiểm tra `dist/index.html` có `/EUS-BichV/assets/` và không chứa `(src|href)="/assets/`, đẩy vào gốc `gh-pages` (giữ nguyên `.nojekyll` và `preview/`), và xác minh lại `origin/gh-pages:index.html` sau khi push.
- **KHÔNG ghi đè gốc `gh-pages` (trang chính)** khi chưa có lệnh phát hành từ người phụ trách.
