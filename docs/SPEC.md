# Đặc tả Kỹ thuật EUS-BichV by VietEUSHP (SPEC v2.0)

Tài liệu đặc tả đầy đủ 7 phân hệ sản phẩm (2 nhóm: Hệ Bích + Tai treo V/U), giao diện **AutoCAD Model Space toàn màn hình v2.0**, hình học chuẩn xưởng, chia module chiều L, dấu chấn V, khắc số 1 nét `txt.shx`, Trải tấm (Nesting) gom duy nhất theo độ dày `t`, Bảng LSX & Excel mẫu `.xlsx` (15 cột), xuất DXF CNC / PDF A4, Cài đặt chung hệ thống và mô phỏng 3D cho **EUS-BichV by VietEUSHP** (xưởng **EUSTEEL Hải Phòng**).

---

## 1. Danh mục 7 sản phẩm (2 nhóm điều hướng) & Bỏ hoàn toàn "Vật liệu"

### Nhóm 1 — Hệ Bích (5 loại)
1. **`V Chuẩn`** (`bich-v-vuong`, mặc định khi mở app):
   - Chỉ gồm 3 quy cách chuẩn: **`V3`** (`30×30`), **`V4`** (`40×40`, mặc định), **`V5`** (`50×50`).
   - Hệ ống: `Thường / EI-30 / EI-45 / EI-60 / EI-120` (`EI-120` Quay Ngoài hỗ trợ cả `V4` và `V5`; khóa/báo lỗi đỏ ở `V3`).
   - Tim lỗ mặc định `EI-120` Quay Ngoài: **`V4` = `8 mm`** từ mép ngoài (`32 mm` từ lòng trong); **`V5` = `10 mm`** từ mép ngoài (`40 mm` từ lòng trong).
2. **`V8`** (`bich-v8`):
   - Cố định cánh ôm `A = 30 mm`, cánh lỗ `B = 80 mm`, mặc định cánh ôm nhét trong lòng ống (`outward-insert`), ẩn các nút `Thường / EI-30..120`.
3. **`Bích U`** (`bich-u-vuong`):
   - Cánh ôm nhét trong lòng ống (`outward-insert`), gờ bẻ ngoài `G = 10 mm` tùy chỉnh, mặc định `Hở 4 góc` / tùy chọn `Kín 4 góc`, ẩn `EI-30..120`.
4. **`Vành Tròn`** (`vanh-v-tron`):
   - Vành phẳng nguyên vành (`1 mảnh`) hoặc chia `2 / 3 / 4 mảnh` khớp nối Lego hình thang loe (`0.80w → 1.20w`, khe `0.2 mm`), tự xoay góc né lỗ bulong.
5. **`V Tự Chọn`** (`bich-v-tuy-chon`):
   - Cho phép nhập tự do `A × B`, độ dày `t`, hệ số bù trừ, tim lỗ dựa trên 2 chiều quay (`Ngoài / Trong`) và hệ ống (`Thường / EI`).

### Nhóm 2 — Tai treo V / U (2 loại)
6. **`Tai V`** (`tai-treo-v`, hình học Lisp `TAITREOV`):
   - Phôi phẳng 2D **14 đỉnh khép kín CCW**: 2 góc đỉnh bo cung `R5`, 2 góc đáy vát `5×5`, 2 dấu chấn chữ V (`1×2 mm`) tại `y = L2`, lỗ mặc định `Oval D10 (11×15)` nằm ngang theo `W`. Mô phỏng 3D chấn gập 90° chữ `L`.
   - Tuyệt đối không khắc laser `MARK` (`noLaserMark: true`), chỉ in nhãn nhặt phôi trên PDF Trải tấm.
7. **`Tai U`** (`tai-treo-u`, hình học Lisp `TAITREOU`):
   - Phôi phẳng 2D **20 đỉnh khép kín CCW**: đỉnh bo `R5`, đáy vát `5×5`, 4 dấu chấn chữ V tại `y = L3` & `y = L3 + L2`. Mô phỏng 3D chữ `U` (`⊂`). `noLaserMark: true`.

### Gom nhóm Trải tấm & Đơn hàng (Không còn khái niệm Vật liệu)
- Gỡ bỏ hoàn toàn trường `material` khỏi giao diện, `Bảng LSX`, Excel mẫu `.xlsx` (còn 15 cột), `PDF Đột`, `PDF Trải tấm` và `nestingEngine.ts`.
- Bộ **Trải tấm (Nesting)** gom các chi tiết **duy nhất theo Độ dày tôn (`t`)**.

---

## 2. Giao diện AutoCAD Toàn màn hình & Thanh công cụ ngang 2 hàng (UI/UX v2.0)

- **Bỏ Sidebar trái cố định:** Vùng vẽ trung tâm chiếm trọn màn hình. Mặc định khi mở app là chế độ **`CAD`** (`Cad2DViewport`):
  - Nền AutoCAD Model Space `#1E242B`, lưới mảnh bật/tắt góc dưới, khung bích sắc nét, lỗ đột thực tế + đường tim lỗ + Dim đầy đủ + bảng đếm lỗ **Cách B** thu gọn ở góc dưới trái.
  - **Đúp chuột lên Dim tổng** (`L`, `W`, `Ø trong`, `Rộng vành`, `L1`, `W tai`) ngay trên bản vẽ CAD mở ô nhập số trực tiếp tại chỗ (`InlineDimEditor`). Đúp chuột lên lỗ / thân mở nhanh Popover tương ứng; đúp chuột nền trống để `Fit`.
- **Hàng 1 (Thanh điều hướng chính L → R):**
  - Trái: Logo `EUS-BichV` + Nhóm 1 (`V Chuẩn · V8 · Bích U · Vành Tròn · V Tự Chọn`) | Nhóm 2 (`Tai V · Tai U`).
  - Phải: `Bảng LSX (n)` | `Trải tấm` | Segmented `CAD | Phôi 2D | 3D` | **`PDF`** (mở `PdfPreviewModal` trắng A4 ngang kèm nút tải trực tiếp `Tải PDF mục này` & `Tải PDF cả LSX`) | Split **`DXF`** (tải ngay DXF mục đang chọn + menu `▾` xuất DXF cả LSX) | **`⚙ Cài đặt`**.
- **Hàng 2 (`TopParamRibbon`):**
  - Chảy thẳng theo chiều đọc của thợ: `LSX | Mục | SL` → Kích thước chính (`NumericDraftInput`) → Chọn 1 chạm `Ngoài | Trong` + `Thường | EI-30..120` → Chọn 1 chạm `Tiêu chuẩn | Theo yêu cầu | 1 lỗ giữa` → **3 Popover tóm tắt sống**:
    1. **`Lỗ & Cách xếp lỗ`** (bật/tắt đột, bảng Oval/Tròn theo Cài đặt chung, tim lỗ, lỗ góc tách riêng).
    2. **`Quy cách V & Độ dày t`** (`V3/V4/V5`, `t`, `A×B`, `G`, `Hở/Kín 4 góc`, `D ngoài/BCD/chia mảnh Lego`, hoặc `R/C/kcDinh` của Tai treo).
    3. **`Gia công & Chia mảnh`** (Hàn/Tán đinh D6, `Swap Dài↔Ngắn phủ bì`, dấu chấn V `1×2 mm`, chia module `L` 2–4 đoạn, khắc chữ `MARK`).
- **Đáy màn hình (`BatchDock`):** Dải tab mục ~34px phong cách AutoCAD Layout Tabs kèm nút `+ Thêm mục` (chọn nhanh 7 loại) và `Dán Excel`.
- **Menu chuột phải thông minh (`SmartContextMenu`):** Tự nhận diện đối tượng click trên cả **CAD**, **Phôi 2D**, và **3D**: `'hole'` (bật/tắt đột, cỡ lỗ nhanh, chia lỗ), `'body'` (đổi Ngoài/Trong, quy cách, độ dày, Hàn↔Tán, chia L/mảnh Lego), `'canvas'` (`Fit`, chuyển góc nhìn CAD/Phôi 2D/3D, mở PDF, xuất DXF, nhân bản mục, mở Cài đặt chung).

---

## 3. Cài đặt chung toàn App (`GlobalSettings` & `GlobalSettingsModal`)
- Lưu tự động vào `localStorage` (`EUS_BICHV_GLOBAL_SETTINGS_V2`), hỗ trợ **Khôi phục mặc định xưởng**, **Xuất JSON** (`EUS-BichV-Settings.json`) và **Nhập JSON**.
- Gồm 4 nhóm thiết lập truyền trực tiếp vào `ComputeContext.settings` & khởi tạo mục mới:
  1. **Mặc định khởi động:** sản phẩm, `V3/V4/V5`, dày `t`, chiều quay, hệ ống, Hàn/Tán, cấu hình lỗ mặc định.
  2. **Bảng quy chuẩn Lỗ đột động:** chỉnh được kích thước Oval (`D8/D10/D12`) & Tròn (`Ø`), bước tối đa tiêu chuẩn (`150 mm`), bước/mép theo yêu cầu, D đinh tán & bước tán.
  3. **Hình học & Gia công:** bù lắp ghép Ngoài Thường (`+5`) & Trong/EI (`-3`), tim lỗ EI-120 (`V4 = 8`, `V5 = 10`), `G` Bích U, dấu chấn V, hệ số & khe hở mộng Lego, kích thước mặc định Tai V & Tai U.
  4. **Trải tấm, MARK & PDF:** quản lý danh sách khổ tôn thư viện xưởng, lề/hở/Co-Edge/xoay 90°, mặc định `MARK`, `1/2 mục/trang PDF`, `Ngắt trang khi đổi LSX`, `Làm tròn bước lỗ đối xứng`.

---

## 4. Quy chuẩn Hình học bất biến, Chia Module chiều L, DXF & PDF
- Không trừ chấn (`A + B` cho Bích V, `A + B + G` cho Bích U); dồn trừ `2t` sang cánh ôm thanh phủ bì nhóm `outward-insert`.
- DXF `AC1021` (`$INSUNITS = 4`), `CUT` (`LWPOLYLINE` khép kín + lỗ `bulge = 1`), `DIM` (`DIMENSION` gốc AutoCAD), `MARK` (nét đơn `txt.shx`, mặc định TẮT ở Trải tấm).
- PDF Đột A4 ngang nhúng `Roboto` Unicode offline, đếm lỗ Cách B và tùy chọn ngắt trang khi đổi số `LSX`.

---

## 5. Lộ trình Đợt 2
1. `bich-v-tyren-ong` — Bích V gia cường tyren ngoài cho ống gió thẳng.
2. `bich-v-tyren-cut` — Bích V gia cường tyren ngoài cho cút chuyển hướng.
