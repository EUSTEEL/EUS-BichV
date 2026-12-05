# Đặc tả Kỹ thuật EUS-BichV (SPEC v1.0 — Đợt 1)

Tài liệu đặc tả đầy đủ hình học, chia lỗ, xuất file CNC/PDF và mô phỏng 3D cho phần mềm **EUS-BichV** (xưởng **EUSTEEL Hải Phòng**).

---

## 1. Thông số đầu vào dùng chung
| Tham số | Ký hiệu | Giá trị mặc định / Preset | Ghi chú |
|---|---|---|---|
| Số lệnh sản xuất | `lsx` | `10016` | Dùng cho tên file & khung tên PDF |
| Mục số | `itemNo` | `33` | Dùng cho tên file & khung tên PDF |
| Số lượng | `quantity` | `1` | Số bộ bích |
| Độ dày tôn | `t` | `2 mm` (`1.5 / 2 / 3 / 4 / 5 mm` + tự do) | Dùng bù trừ lắp ghép & dựng 3D |
| Quy cách cánh | `A x B` | `V30x30`, `V40x40`, `V50x50`, `V80x30` + tự do | `A`: cánh ôm ống, `B`: cánh đột lỗ |
| Loại ống | `ductType` | `Ống thường`, `EI-30`, `EI-45`, `EI-60`, `EI-120` | Quyết định bù trừ & cảnh báo EI-120 |
| Chiều quay | `orientation` | `Quay Trong`, `Quay Ngoài` | Bích nằm trong ống hay ngoài ống |

---

## 2. Công thức hình học Bích V vuông & Bích U vuông

### 2.1 Khổ phôi trải phẳng (KHÔNG trừ chấn)
- Bích V vuông: $W_{\text{phôi}} = A + B$
- Bích U vuông: $W_{\text{phôi}} = A + B + G$ (với $G$ mặc định `10 mm`, quay cùng chiều cánh ôm `A` về phía thân ống)

### 2.2 Kích thước lắp ghép `L_CAD`, `W_CAD` từ ống (`L`, `W`)
Ký hiệu $\delta$ là hệ số bù trừ (có thể sửa tay):
- **Quay Trong (Ống thường & mọi cấp EI):**
  - Mặc định $\delta = -3\text{ mm}$
  - $L_{\text{CAD}} = L + \delta = L - 3$, $W_{\text{CAD}} = W + \delta = W - 3$
  - Lọt lòng mặt bích: $L_{\text{in}} = L_{\text{CAD}} - 2B$, $W_{\text{in}} = W_{\text{CAD}} - 2B$
- **Quay Ngoài + Ống thường:**
  - Mặc định $\delta = +5\text{ mm}$ (lòng trong tăng `5 mm`)
  - $L_{\text{in}} = L + 5$, $W_{\text{in}} = W + 5$
  - $L_{\text{CAD}} = L + 5 + 2B$, $W_{\text{CAD}} = W + 5 + 2B$
- **Quay Ngoài + EI-30 / EI-45 / EI-60:**
  - Mặc định $\delta = -3\text{ mm}$ (lòng trong giảm `3 mm`)
  - $L_{\text{in}} = L - 3$, $W_{\text{in}} = W - 3$
  - $L_{\text{CAD}} = L - 3 + 2B$, $W_{\text{CAD}} = W - 3 + 2B$
- **Quay Ngoài + EI-120:**
  - Bắt buộc `V40x40` (nếu $A \ne 40$ hoặc $B \ne 40$ hiển thị cảnh báo lỗi kỹ thuật nổi bật).
  - Mặc định $\delta = -3\text{ mm}$.
  - Tim lỗ mặc định: $d_{\text{lỗ}} = 8\text{ mm}$ tính từ mép ngoài (`32 mm` từ lòng trong), vẫn cho phép sửa tay.
- **Các trường hợp khác:**
  - Tim lỗ mặc định: $d_{\text{lỗ}} = \lfloor B / 2 \rfloor$ tính từ mép ngoài cánh đột lỗ `B`, cho phép sửa tay.

### 2.3 Ghép 4 thanh & Bù trừ độ dày tôn `t`
Mặc định **2 thanh Dài phủ bì (`P = L_CAD`) – 2 thanh Ngắn lọt lòng (`Q = W_CAD`)**. Khi bật đảo chiều: `P = W_CAD`, `Q = L_CAD`.

#### A. Bích V Quay Trong
- **2 thanh phủ bì:** hình chữ nhật $P \times (A + B)$, chứa 4 lỗ góc ở khoảng cách $d_{\text{lỗ}}$ từ hai đầu.
- **2 thanh lọt lòng:**
  - Cánh ôm `A` chui lọt vào mặt trong cánh ôm thanh phủ bì → dài $Q - 2t$.
  - Cánh đột lỗ `B` nằm lọt giữa 2 cánh lỗ thanh phủ bì → dài $Q_{\text{in}} = Q - 2B$.
  - Tạo 2 **ngàm vuông** ở 2 đầu cánh lỗ, mỗi ngàm rộng $B - t$ và sâu $B$.

#### B. Bích V Quay Ngoài
- **2 thanh phủ bì:**
  - Cánh đột lỗ `B`: dài $P$, giữ nguyên vẹn 4 lỗ góc.
  - Cánh ôm `A`: vát chéo $45^\circ$ phần thừa 2 đầu phía đối diện hàng lỗ. Với $c = \min(A, B)$, đường vát đi từ mép ngoài đường chấn $(0, B)$ vào $(c, B + c)$ và thẳng ra biên cánh ôm $(B, B + A)$ nếu $A > B$.
- **2 thanh lọt lòng:** hình chữ nhật phẳng $Q_{\text{in}} \times (A + B)$ với $Q_{\text{in}} = Q - 2B$, tỳ vào lưng cánh ôm thanh phủ bì.

#### C. Bích U vuông
- Phôi phẳng rộng $G + B + A$ (trục Y: `0..G` là gờ ngoài `G`, `G..G+B` là cánh lỗ `B`, `G+B..G+B+A` là cánh ôm `A`).
- **Hở 4 góc ngoài (Mặc định):** Trên 2 thanh phủ bì, gờ bẻ `G` khấu bỏ mỗi đầu một đoạn đúng bằng $B$ (phần còn lại $x \in [B, P - B]$). Trên 2 thanh lọt lòng, gờ `G` chạy suốt chiều dài $Q_{\text{in}}$. Kết quả 4 góc ngoài hở thoáng dễ chấn và lùa tấm thạch cao.
- **Kín 4 góc ngoài (Tùy chọn):** Trên 2 thanh phủ bì, gờ `G` chạy hết chiều dài $P$; trên 2 thanh lọt lòng (Quay Ngoài), gờ `G` nối dài thêm $B - t$ mỗi đầu (có rãnh thoát độ dày $t$ tại $y = G - t$) để ôm kín vuông góc phía sau cánh lỗ thanh phủ bì với tổng phủ bì chính xác $Q$.

---

## 3. Thuật toán chia lỗ bulong, lỗ góc & đinh tán

### 3.1 Chế độ V Tiêu chuẩn (`standard`)
- Tính trên khoảng cách giữa 2 tim lỗ góc: $\text{span} = K_{\text{CAD}} - 2 d_{\text{lỗ}}$.
- Số khoảng chia: $N = \max(1, \lceil \text{span} / 150 \rceil)$ → bước lỗ luôn $< 150\text{ mm}$ (trừ khi đúng bội số 150, đảm bảo $\le 150\text{ mm}$; với `span = 957`, $N = 7$, bước $= 136.71\text{ mm}$).
- Tọa độ các lỗ: $x_i = d_{\text{lỗ}} + i \cdot \frac{\text{span}}{N}$ ($i = 0 \dots N$).

### 3.2 Chế độ V Theo yêu cầu (`custom`)
- Đầu vào: `step` (bước lỗ), `edgeMin` (KC lỗ mép Min), `edgeMax` (KC lỗ mép Max).
- Tính trên khoảng lọt lòng $K_{\text{in}} = K_{\text{CAD}} - 2B$:
  - Nếu $K_{\text{in}} < 2 \cdot \text{edgeMin}$ → không đột lỗ thân.
  - Ngược lại:
    - $n = \lfloor (K_{\text{in}} - 2 \cdot \text{edgeMin}) / \text{step} \rfloor$
    - $\text{edgeFromInner} = (K_{\text{in}} - n \cdot \text{step}) / 2$
    - Tọa độ lỗ thân: $x_i = B + \text{edgeFromInner} + i \cdot \text{step}$ ($i = 0 \dots n$).
    - Khoảng cách từ tim lỗ góc đến lỗ thân đầu tiên: $e_{\text{corner}} = B + \text{edgeFromInner} - d_{\text{lỗ}}$.
    - Cảnh báo vàng nếu $\text{edgeFromInner} > \text{edgeMax}$.

### 3.3 Xử lý số lẻ 1 mm (PA 1)
- **3D & `.DXF`:** Giữ nguyên tọa độ thực đối xứng tâm tuyệt đối (VD: `72.5 – 72.5 mm`).
- **`.PDF`:** Mặc định bật **Làm tròn số nguyên đối xứng** (VD `72.5 → 72 – 72`, `136.71 → 137`, giữ nguyên kích thước tổng); tắt công tắc sẽ hiển thị `.5`.

### 3.4 Tách riêng 4 lỗ góc, lỗ thân & lỗ đinh tán
- 4 lỗ góc: bật mặc định, có công tắc `Bỏ lỗ góc`, chọn độc lập hình dạng (Tròn/Oval) và kích thước với lỗ thân.
- Lỗ tròn mặc định: `D12`. Lỗ Oval preset: `D8 (10x14)`, `D10 (12x16)`, `D12 (14x18)` + tự do.
- Liên kết đuôi bích `Hàn` / `Tán đinh`: khi chọn `Tán đinh`, đột 1 hàng lỗ tròn tâm giữa cánh ôm `A`, đường kính mặc định `D6`, bước $\le 100\text{ mm}$ chia đều và tự né vùng vát 45° / ngàm vuông 2 đầu.

---

## 4. Vành V tròn đột lỗ & Khớp nối Lego
- Đường kính trong $D_{\text{in}}$, bề rộng vành $W_{\text{rim}}$, đường kính ngoài $D_{\text{out}} = D_{\text{in}} + 2 W_{\text{rim}}$ (đồng bộ 2 chiều).
- Đường kính vòng chia lỗ $BCD$ mặc định $= (D_{\text{in}} + D_{\text{out}}) / 2$, cho sửa tự do.
- Gợi ý số lỗ theo bước $< 150\text{ mm}$ trên chu vi $\pi \cdot BCD$: $H_{\text{gợi ý}} = \max(4, \lceil \pi \cdot BCD / 150 \rceil)$.
- Chia `1 / 2 / 3 / 4` mảnh:
  - Mỗi mảnh ($S \ge 2$) có 1 đầu mộng chữ nhật lồi (dương) rộng $w_m = W_{\text{rim}} / 3$, sâu $d_m = W_{\text{rim}} / 3$ và 1 đầu ngàm chữ nhật lõm (âm) rộng $w_m + 2c$, sâu $d_m + c$ với khe hở laser $c = 0.2\text{ mm}$ mặc định.
  - Tự tối ưu góc xoay mối nối $\psi_0$ để cực đại hóa khoảng cách tối thiểu từ biên lỗ bulong gần nhất tới biên mộng/ngàm Lego.
  - Khi $H \bmod S = 0$: toàn bộ $S$ mảnh giống hệt nhau (nhân bản $\times S$). Khi không chia hết: hiển thị gợi ý số lỗ chia hết gần nhất.

---

## 5. Chuẩn xuất file `.DXF`, `.PDF` & Đặt tên
- **DXF (`AC1021`):** `$INSUNITS = 4` (mm), tỷ lệ 1:1, Y hướng lên, 2 layer duy nhất `CUT` (`LWPOLYLINE` khép kín, lỗ dùng cung 180° `bulge = 1`) và `DIM` (chỉ `DIMENSION` gốc AutoCAD, bật/tắt được).
- **PDF (A4 ngang, vector thuần):** Nhúng sẵn `Roboto-Regular.ttf` & `Roboto-Bold.ttf` trong `src/assets/fonts/`. Mật độ `1 mục / trang` hoặc `2 mục / trang`.
- **Tên file:**
  - Xuất lẻ 1 mục: `V<soLSX>-<soMuc>-<DDMM>.dxf` / `.pdf`
  - Xuất gộp cả LSX: `V<soLSX>-<DDMM>.dxf` / `.pdf`
