# Đặc tả Kỹ thuật EUS-BichV by VietEUSHP (SPEC v1.3)

Tài liệu đặc tả đầy đủ 7 phân hệ sản phẩm (2 nhóm: Hệ Bích + Vật tư phụ), hình học chuẩn xưởng, chia module chiều L, dấu chấn V, khắc số 1 nét `txt.shx`, Trải tấm (Nesting) đa LSX, Bảng LSX & xuất Excel mẫu `.xlsx`, xuất DXF CNC / PDF A4 và mô phỏng 3D cho phần mềm **EUS-BichV by VietEUSHP** (xưởng **EUSTEEL Hải Phòng**).

---

## 1. Danh mục 7 sản phẩm (2 nhóm điều hướng) & Mặc định khởi động

### Nhóm 1 — Hệ Bích (5 loại)
1. **`V Chuẩn (V3 / V4 / V5)`** (`bich-v-vuong`, mặc định khi mở app):
   - Chỉ gồm 3 quy cách chuẩn: **`V3`** (`30×30`), **`V4`** (`40×40`, mặc định), **`V5`** (`50×50`).
   - Hệ ống: `Thường / EI-30 / EI-45 / EI-60 / EI-120`.
   - **Mở rộng `EI-120` Quay Ngoài cho cả `V4` và `V5`** (chỉ báo lỗi đỏ `EI120_REQUIRES_V4_OR_V5` khi chọn `V3` hoặc quy cách khác). Tim lỗ mặc định khi `EI-120` Quay Ngoài: **`V4` = `8 mm`** từ mép ngoài (`32 mm` từ lòng trong); **`V5` = `10 mm`** từ mép ngoài (`40 mm` từ lòng trong).
   - Mặc định mở app: `V4 (40×40)` dày `2 mm`, Ống thường, `Quay Ngoài`, lỗ `Oval D8 (10×14)`.
2. **`V8 (V80×30)`** (`bich-v8`):
   - Cố định cánh ôm `A = 30 mm`, cánh lỗ `B = 80 mm`, mặc định cánh ôm nhét trong lòng ống (`outward-insert`), ẩn các nút chọn `Thường / EI-30..120`.
3. **`Bích U`** (`bich-u-vuong`):
   - Cánh ôm nhét trong lòng ống (`outward-insert`), gờ bẻ ngoài `G = 10 mm` tùy chỉnh, mặc định `Hở 4 góc` / tùy chọn `Kín 4 góc`, ẩn `EI-30..120`.
4. **`Vành tròn`** (`vanh-v-tron`):
   - Vành phẳng nguyên vành (`1 mảnh`) hoặc chia `2 / 3 / 4 mảnh` khớp nối Lego hình thang loe (`0.80w → 1.20w`, khe `0.2 mm`), tự xoay góc né lỗ bulong.
5. **`V Tùy chọn`** (`bich-v-tuy-chon`):
   - Cho phép nhập tự do `A × B`, độ dày `t`, hệ số bù trừ, tim lỗ dựa trên đúng 2 chiều quay (`Quay Ngoài / Quay Trong`) và hệ ống (`Thường / EI`).

### Nhóm 2 — Vật tư phụ (2 loại — đầy đủ 3D + 2D CNC + DXF + PDF + Nesting)
6. **`Tai treo V`** (`tai-treo-v`, đúng hình học Lisp `TAITREOV`):
   - Thông số: phần lỗ `L1 = 45`, đuôi hàn `L2 = 45`, rộng tai `W = 40`, dày `t = 2 mm` (`1.5–5 mm`), tâm lỗ cách đỉnh `kcDinh = L1 / 2` (tự do chỉnh), lỗ mặc định `Oval D10 (11×15)` nằm ngang theo `W`.
   - Phôi phẳng 2D đúng **14 đỉnh khép kín CCW**: 2 góc đỉnh bo cung `R5` (`bulge = +0.414213562373095`), 2 góc đáy đuôi hàn vát `5×5`, 2 dấu chấn chữ V (`1×2 mm`) tại `y = L2`. Mô phỏng 3D chấn gập 90° dạng chữ `L`.
   - Tham gia Trải tấm chung theo cùng `(Vật liệu, Độ dày t)` và **tuyệt đối KHÔNG khắc laser `MARK`** (`noLaserMark: true`).
7. **`Tai treo U`** (`tai-treo-u`, đúng hình học Lisp `TAITREOU`):
   - Thông số: phần lỗ `L1 = 45`, cổ giữa `L2 = 40` (tối thiểu `2 mm`), đuôi hàn `L3 = 45`, rộng tai `W = 40`, dày `t = 2 mm`, lỗ mặc định `Oval D10 (11×15)`.
   - Phôi phẳng 2D đúng **20 đỉnh khép kín CCW**: `R5` đỉnh, vát `5×5` đáy, 4 dấu chấn chữ V tại 2 đường chấn `y = L3` và `y = L3 + L2`. Mô phỏng 3D chấn 2 nếp 90° dạng chữ `U` (`⊂`).
   - Tham gia Trải tấm chung theo độ dày `t` và **tuyệt đối KHÔNG khắc laser `MARK`** (`noLaserMark: true`).

---

## 2. Bảng lỗ Oval chuẩn, Xoay 4 lỗ góc & Chế độ `1 lỗ chính giữa mỗi cạnh`
- **Bảng lỗ Oval thống nhất trên toàn app (Sidebar, 3D/2D Context Menu, Bảng LSX, Excel mẫu):**
  - **`Oval D8 = 10 × 14 mm`** (mặc định Hệ Bích)
  - **`Oval D10 = 11 × 15 mm`** (mặc định Tai treo V/U)
  - **`Oval D12 = 13 × 17 mm`**
- **Bỏ hoàn toàn dropdown `Hướng rãnh`:** lỗ Oval luôn chạy dọc theo chiều dài thanh trên Bích V/U và ngang theo chiều rộng `W` trên Tai treo.
- **Sửa đồng bộ góc xoay 4 lỗ góc khi hoán đổi `Dài phủ bì ↔ Ngắn phủ bì` (`swapOuterBars`):** trên 3D, 2D CNC, DXF và PDF, 4 lỗ góc luôn xoay đúng theo phương thanh phủ bì (`0°` khi L phủ bì, `90°` khi W phủ bì).
- **Chế độ chia lỗ thứ 3 — `1 lỗ chính giữa mỗi cạnh` (`center-one`):** giữ nguyên 4 lỗ góc mặc định và đặt đúng 1 lỗ chính giữa từng cạnh L & W (cho 2 bước chia đối xứng tuyệt đối).

---

## 3. Quy chuẩn Hình học 3 nhóm Bích V/U & Chia Module chiều L
- **Không trừ chấn (bỏ K-factor):** khổ trải phẳng = `A + B` (Bích V) và `A + B + G` (Bích U).
- **Dồn trừ độ dày $2t$ sang tấm đã có khấu sẵn:**
  - `outward-insert` (`V8`, `V EI Quay Ngoài`, `Bích U`): thanh lọt lòng là hình chữ nhật vuông trơn `W_in × H`; thanh phủ bì khấu vuông mỗi đầu `B + t` (cánh ôm còn `L_in - 2t`).
  - `outward-wrap` (`V Chuẩn Ống thường Quay Ngoài`): thanh phủ bì vát $45^\circ$ nửa cánh ôm (`A/2 × A/2`); thanh lọt lòng vuông trơn `W_in × (A + B)`; mép miệng ống 3D bẻ lật `+8 mm`.
  - `inward` (`Quay Trong`): thanh phủ bì vuông trơn `L_CAD`; thanh lọt lòng giữ ngàm vuông `B - t` (cánh ôm `W_CAD - 2t`).
- **Chia Module chiều L (`moduleSplit`):**
  - Khi bật chia từ `1 → ≥2`: tự động đặt **`swapOuterBars = true`** (chiều L là thanh lọt lòng = đúng `L_in` để khớp 2 khung chữ C ở 2 đầu + các thanh thẳng ở giữa). Đồng thời xử lý chính xác cả khi người dùng chủ động chuyển lại `swapOuterBars = false`.
  - **Chia đều:** $L_{\text{in}} / k$ (VD `L = 4500`, Thường `+5` → `4505 / 2 = 2252.5 + 2252.5`).
  - **Chia lệch theo kích thước đoạn ống danh nghĩa** (tổng = `L`, VD `2500 + 2000`): phân bổ đều nửa phần bù (`+2.5 mm` cho ống thường, `-1.5 mm` cho EI) vào **2 khung C ở 2 đầu**, các đoạn thẳng ở giữa giữ nguyên kích thước ống danh nghĩa (`2500 + 2000` Thường → `2502.5 + 2002.5`; EI → `2498.5 + 1998.5`; `1500 + 1500 + 1500` Thường → `1502.5 + 1500 + 1502.5`).
  - **3D & Tách mảnh:** hiển thị đúng cụm 2 khung chữ C (chia 2) hoặc 2 khung chữ C + 2 thanh giữa (chia 3), tự động ẩn ống gió 3D khi bật chia module.
  - **Luật bỏ lỗ sát vết cắt:** tự loại bỏ mọi lỗ bulong/đinh tán có mép lỗ cách đường cắt `< 5 mm`.

---

## 4. Giao diện 2 tầng (80/20), Context Menu 3D/2D/PDF & Tab `Bảng LSX` đa LSX
- **Sidebar 2 tầng:**
  - *Tầng 1 (luôn mở):* `LSX | Mục | SL` + Vật liệu + nút **"Lưu mặc định LSX"**, kích thước + `Quay Ngoài/Trong` + `Thường/EI`, preset cánh + `t`, nút lớn `Bật/Tắt lỗ đột` + 4 pill chọn nhanh (`Oval D8 | D10 | D12 | Tròn Ø12`).
  - *Tầng 2 (thu gọn mặc định, có tóm tắt sống):* (1) *Tùy chỉnh lỗ & Liên kết*, (2) *Chia module L & Gia công*.
- **Menu chuột phải / đúp chuột 4 nhóm dùng chung** trên cả 3 màn hình: `Mô phỏng 3D`, `Phôi 2D CNC`, và `Bản vẽ PDF A4`.
- **Tab thứ 5 `Bảng LSX`:**
  - Hỗ trợ nhập và quản lý **nhiều số LSX khác nhau** cùng lúc trên lưới bảng Excel với dropdown & ô số cho đủ 7 sản phẩm (tự làm mờ ô không áp dụng).
  - **Thanh Bulk Edit** khi tick chọn nhiều dòng (`Gán LSX`, `Dày t`, `Chiều quay`, `Lỗ đột`, `Liên kết`, `Vật liệu`).
  - Nút **`Sửa`** nhảy thẳng về 3D của mục đó; nút **`Xuất Excel mẫu (.xlsx)`** xuất file 2 sheet (`Danh sach LSX` + `Huong dan`) bằng SheetJS (`xlsx`), tương thích dán ngược 100% vào `Dán Excel/Sheets`.

---

## 5. PDF Đột (Cách B & Đa LSX) và Tách biệt DXF `MARK` vs PDF Trải tấm
- **PDF Đột xưởng (A4 ngang):**
  - Đếm lỗ theo **Cách B** cho từng thanh kèm cỡ bulong: VD `Thanh dài: 10 lỗ oval Ø8`, `Thanh ngắn: 4 lỗ oval Ø8` (hoặc `8 lỗ oval Ø8 + 2 lỗ góc Ø10` khi lỗ góc khác lỗ thân); thêm dòng `Chia lỗ: 1 lỗ giữa mỗi cạnh` khi ở chế độ `center-one`.
  - Chế độ **`2 mục / trang A4`**: tự động ngắt sang trang A4 mới bất cứ khi nào đổi số `LSX` (không trộn 2 LSX khác nhau trên cùng 1 tờ A4).
- **Trải tấm (Nesting) — DXF `MARK` độc lập hoàn toàn với PDF:**
  - Công tắc **`Khắc MARK (DXF)`** đặt nổi bật trên thanh công cụ Trải tấm, **mặc định TẮT (`laserMarkEnabled: false`)**; tự đánh dấu phân biệt khi 2 LSX trùng số mục (VD `016-1`, `018-1`), và **không bao giờ khắc `MARK` lên Tai treo V/U**.
  - **PDF Trải tấm (`V<LSX>-Nesting-<DDMM>.pdf`):** tiêu đề gọn `Tấm #n/N` (bỏ chữ `SƠ ĐỒ TRẢI TẤM`), **xóa hoàn toàn bảng `Chi tiết phôi trên tấm` thừa ở đáy trang** để phóng to tối đa bản vẽ tấm tôn, luôn in **số mục in đậm to rõ** tại vùng an toàn không đè lỗ (`cánh ôm A` trên thanh thẳng, thân vành an toàn trên cung tròn, đuôi hàn trên Tai treo) bất kể công tắc `MARK` DXF đang tắt hay bật.

---

## 6. Lộ trình Đợt 2
1. `bich-v-tyren-ong` — Bích V gia cường tyren ngoài cho ống gió thẳng.
2. `bich-v-tyren-cut` — Bích V gia cường tyren ngoài cho cút chuyển hướng.
