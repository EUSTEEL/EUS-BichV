# Đặc tả Kỹ thuật EUS-BichV by VietEUSHP (SPEC v2.1)

Tài liệu đặc tả đầy đủ 7 phân hệ sản phẩm (2 nhóm: Hệ Bích + Tai treo V/U), giao diện **AutoCAD Model Space toàn màn hình v2.1**, quy tắc **Cạnh phủ** tự động, chia module **2 chiều L & W** (trên V Tự Chọn), hiển thị đồng bộ **1 / 2 / 4 khung nhìn**, chuẩn **DXF Bodor Thinker 3.0 Vàng ACI 2**, **PDF A4 Đen-Trắng 100%** (`#000000` / `#FFFFFF`), xem trước bắt buộc trước mọi lần xuất, Bảng LSX & Excel mẫu `.xlsx` (**17 cột**) cho **EUS-BichV by VietEUSHP** (xưởng **EUSTEEL Hải Phòng**).

---

## 1. Danh mục 7 sản phẩm (2 nhóm điều hướng) & Không còn "Vật liệu"

### Nhóm 1 — Hệ Bích (5 loại)
1. **`V Chuẩn`** (`bich-v-vuong`, mặc định): **`V3`** (`30×30`), **`V4`** (`40×40`), **`V5`** (`50×50`); hệ ống `Thường / EI-30..EI-120` (`EI-120` Quay Ngoài hỗ trợ cả `V4` và `V5`; tim lỗ mép ngoài `V4 = 8 mm`, `V5 = 10 mm`).
2. **`V8`** (`bich-v8`): cố định `A = 30 mm`, `B = 80 mm`, cánh ôm nhét trong lòng ống (`outward-insert`).
3. **`Bích U`** (`bich-u-vuong`): cánh ôm nhét trong lòng ống, gờ bẻ ngoài `G = 10 mm` tùy chỉnh, `Hở 4 góc` mặc định / `Kín 4 góc` tùy chọn.
4. **`Vành Tròn`** (`vanh-v-tron`): chia `1 / 2 / 3 / 4 mảnh` khớp nối Lego hình thang loe (`0.80w → 1.20w`, khe `0.2 mm`), tự xoay góc né lỗ bulong.
5. **`V Tự Chọn`** (`bich-v-tuy-chon`): tự do `A × B`, dày `t`, hệ số bù, tim lỗ; **hỗ trợ chia mảnh đồng thời chiều L và chiều W**.

### Nhóm 2 — Tai treo V / U (2 loại)
6. **`Tai V`** (`tai-treo-v`): 14 đỉnh CCW (`R5`, vát `5×5`, dấu V `1×2`, Oval `D10 11×15`), tuyệt đối không khắc laser `MARK`.
7. **`Tai U`** (`tai-treo-u`): 20 đỉnh CCW chữ U, `noLaserMark: true`.

---

## 2. Quy chuẩn UI/UX v2.1 (AutoCAD Model Space + Quy trình Trái → Phải)

- **Khởi tạo trắng hoàn toàn:** Lần mở đầu tiên `Bảng LSX` có `0` mục (`createEmptyInitialBatch()`). Thanh công cụ hàng 2 điền trực tiếp trên **Bản nháp**, cuối hàng có nút **`+ Thêm vào Bảng LSX`** (hoặc `Lưu thay đổi` + `+ Thêm mục mới`).
- **Hàng 1:** Logo + 2 nhóm sản phẩm (trái) · Cụm **`CAD | Phôi 2D | 3D`** cỡ lớn (chính giữa) · **`Bảng LSX (n)` · `Trải tấm` · `PDF` · `DXF` · `Cài đặt`** (phải).
- **Hàng 2 (`TopParamRibbon`, dồn sát L → R):**
  - `LSX / Mục / SL` → Kích thước chính → `Ngoài | Trong` + `Thường..EI-120` → Chỉ 2 nút chia lỗ (`Tiêu chuẩn | Theo yêu cầu` — bấm `Theo yêu cầu` tự bung Popover nhập `Bước lỗ / Mép Min / Mép Max` không gán mặc định) → Popover **`Lỗ đột`** → Popover **`Lỗ đặc biệt`** (`Bỏ 4 lỗ góc`, `Lỗ góc khác lỗ còn lại` kèm gợi ý nhanh `[Ø4][Ø5][Ø6]`, `Lỗ chính giữa`) → Popover **`Cạnh phủ`** (`Tự động | Cạnh dài phủ | Cạnh ngắn phủ`) → Popover **`Quy cách & t`** → Popover **`Gia công & Chia mảnh`** → `+ Thêm vào Bảng LSX`.
- **Hiển thị 1:1 & Đa khung `[ 1 ] [ 2 ] [ 4 ]`:**
  - Lỗ đột trên `CAD` và `PDF Đột` vẽ đúng tỷ lệ `1:1 mm` so với bản V (nét `1.5px` trên CAD, `0.22 mm` trên PDF).
  - Xử lý triệt để lỗi đúp chuột sửa Dim trên SVG (chỉ gọi `setPointerCapture` khi rê quá `>= 4 px`); hỗ trợ đúp chuột sửa Dim cả Vành tròn & Tai treo.
  - Chuyển đổi `[ 1 ] [ 2 ] [ 4 ]` khung nhìn đồng bộ trên cả 3 chế độ `CAD | Phôi 2D | 3D`.
  - Bật/tắt **`Layer MARK`** trong `Phôi 2D` điều khiển trực tiếp hiển thị & xuất DXF chữ 1 nét `txt.shx`.

---

## 3. Quy tắc Tự động Cạnh phủ & Chia module 2 chiều
- Đặt tên thống nhất: **`Cạnh phủ`** & **`Cạnh lọt lòng`**.
- Chế độ **`Tự động` (`auto`):**
  1. **Ưu tiên 1:** Khi chỉ chia mảnh 1 chiều (`L` hoặc `W`), chiều **không chia** tự động làm **Cạnh phủ**, chiều chia làm **Cạnh lọt lòng**.
  2. **Ưu tiên 2:** Khi chưa chia (hoặc chia cả 2 chiều), nếu chiều dài `> 2000 mm` VÀ chiều ngắn `> 500 mm` (ngưỡng chỉnh trong Cài đặt chung) thì **Cạnh ngắn phủ**; ngược lại **Cạnh dài phủ**.

---

## 4. Chuẩn Xuất File DXF (Bodor Thinker 3.0) & PDF Đen-Trắng 100%
- **BẮT BUỘC XEM TRƯỚC:** Mọi lệnh xuất `PDF` (Đột / Cả DS / Trải tấm) và `DXF` (Đơn / Cả DS / Tấm / `.ZIP`) đều mở `PdfPreviewModal` hoặc `DxfPreviewModal` để kiểm tra trực quan trước khi tải file.
- **DXF `AC1021` Bodor Thinker 3.0:** Layer `CUT` và mọi thực thể `LWPOLYLINE` trên layer `CUT` mặc định xuất **Màu Vàng ACI 2 (`62 = 2`)** tương ứng **Ô 1 Big Graph** trên máy Bodor (`MARK` mặc định ACI 1 Đỏ, `SHEET` mặc định ACI 8 Xám — tùy chỉnh trong Cài đặt chung).
- **PDF Đột & PDF Trải tấm (A4 ngang):** **Đen-Trắng thuần túy 100%** (`#000000` trên nền `#FFFFFF`), đường viền chính `0.45 mm`, đường lỗ `0.22 mm`, tim lỗ và Dim rõ nét không in màu.
- **Trải tấm (`Nesting`):**
  - Phạm vi **`1 mục hiện tại`** | **`Hàng loạt (Bảng LSX)`** kèm thanh lọc checkbox theo `LSX` & `Độ dày t`.
  - Hai hướng xếp: **`Trái → Phải`** (hàng ngang) và **`Dưới → Lên`** (cột đứng giữ phôi thừa bên phải).

---

## 5. Bảng LSX & Excel 17 Cột
17 cột gọn chuẩn hóa đồng bộ giữa lưới web (`BatchTableViewport`), `excelTemplateExporter.ts` và `excelPasteParser.ts` (vẫn tương thích ngược bảng 15 cột & 9 cột):
`LSX | Mục | Loại | L / D / L1 | W / Vành / W | Quy cách | t | Hệ ống | Quay | SL | Lỗ | Chia lỗ | Lỗ ĐB | Cạnh phủ | Liên kết | Chia mảnh | Ghi chú`.

---

## 6. Lộ trình Đợt 2
1. `bich-v-tyren-ong` — Bích V gia cường tyren ngoài cho ống gió thẳng.
2. `bich-v-tyren-cut` — Bích V gia cường tyren ngoài cho cút chuyển hướng.
