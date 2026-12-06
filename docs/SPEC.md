# Đặc tả Kỹ thuật EUS-BichV (SPEC v1.1 — Đợt 1)

Tài liệu đặc tả đầy đủ hình học, chia lỗ, xuất file CNC/PDF và mô phỏng 3D cho phần mềm **EUS-BichV** (xưởng **EUSTEEL Hải Phòng**).

---

## 1. Thông số đầu vào & mặc định khởi động
| Tham số | Ký hiệu | Giá trị mặc định / Preset | Ghi chú |
|---|---|---|---|
| Số lệnh sản xuất | `lsx` | Cho phép để trống | Gom chung đầu sidebar cùng Mục số & Số lượng; trống sẽ ẩn dòng trên PDF & không dư dấu `-` ở tên file |
| Mục số | `itemNo` | Cho phép để trống | Ẩn dòng trên PDF nếu để trống |
| Số lượng | `quantity` | `1` | Nhập tự do qua `NumericDraftInput` |
| Độ dày tôn | `t` | `2 mm` (`1.5 / 2 / 3 / 4 / 5 mm` + tự do) | Dùng bù trừ lắp ghép & dựng 3D |
| Quy cách cánh | `A x B` | `V30×30`, `V40×40`, `V50×50`, `V80×30` (`A=30, B=80`) + tự do | `A`: cánh ôm ống, `B`: cánh đột lỗ |
| Mặc định mở app | — | Bích V vuông, Ống thường, `V40×40` dày `2 mm`, `Quay Ngoài`, lỗ `Oval 10×14` | Thứ tự nút: `Quay Ngoài \| Quay Trong`, `Oval \| Tròn` |

---

## 2. Quy chuẩn 3 nhóm Hình học Bích V vuông & Bích U vuông (Đồng bộ 3D / 2D CNC / DXF)

Khổ phôi trải phẳng lấy đúng tổng danh nghĩa: $A + B$ (Bích V) và $A + B + G$ (Bích U). Mặc định **2 thanh Dài phủ bì (`P = L_CAD`) – 2 thanh Ngắn lọt lòng (`Q = W_CAD`)**, hỗ trợ đảo chiều.

### Nhóm 1: Bích V Ống thường — Quay Ngoài (`outward-wrap`, trừ `V80×30`)
- Cánh ôm `A` lồng ngoài miệng ống, mép miệng ống 3D bẻ lật `+8 mm` (với `V30×30`, `V40×40`, `V50×50`).
- Lòng trong: $L_{\text{in}} = L + 5$, $W_{\text{in}} = W + 5$.
- Phủ bì: $L_{\text{CAD}} = L + 5 + 2B$, $W_{\text{CAD}} = W + 5 + 2B$.
- **2 thanh phủ bì:** Cánh lỗ `B` chạy hết `P`, giữ nguyên 4 lỗ góc; cánh ôm `A` chỉ **vát chéo $45^\circ$ nửa bề rộng cánh ôm** ($\text{chamfer} = \min(A/2, B)$ mỗi chiều) ở 2 góc ngoài phía đối diện hàng lỗ (VD: `V40` vát `20×20 mm`, `V30` vát `15×15 mm`, `V50` vát `25×25 mm`).
- **2 thanh lọt lòng:** Hình chữ nhật phẳng $Q_{\text{in}} \times (A + B)$.

### Nhóm 2: `V80×30` (`A=30, B=80`), `Bích V EI` (mọi cấp `EI-30/45/60/120` Quay Ngoài) và `Bích U` (`outward-insert` — cánh ôm nhét trong lòng ống)
- Cánh ôm `A` nhét vào **trong lòng ống**, cánh lỗ `B` quay ra ngoài; mép miệng ống 3D để thẳng `+0 mm`.
- Bỏ nút chọn phân loại ống thừa trên **Bích U** và khi chọn **`V80×30`**.
- Riêng `Bích V Quay Ngoài + EI-120`: bắt buộc `V40×40` (cảnh báo lỗi đỏ nếu khác), tim lỗ mặc định `8 mm` từ mép ngoài (`32 mm` từ lòng trong).
- Lòng trong bích (= phủ bì phần cánh ôm nhét trong ống): $L_{\text{in}} = L - 3$, $W_{\text{in}} = W - 3$.
- Phủ bì mặt bích lỗ: $L_{\text{CAD}} = L_{\text{in}} + 2B$, $W_{\text{CAD}} = W_{\text{in}} + 2B$.
- **Tuyệt đối KHÔNG vát góc $45^\circ$:**
  - **2 thanh phủ bì (cạnh L):** Cánh lỗ `B` dài hết `P`; cánh ôm `A` **khấu vuông bỏ mỗi đầu bằng `B`** nên cánh ôm dài đúng $P_{\text{in}} = L_{\text{in}}$.
  - **2 thanh lọt lòng (cạnh W):** Cánh lỗ `B` dài $Q_{\text{in}} = W_{\text{in}}$; cánh ôm `A` **ngắn đi $2t$** (thụt mỗi đầu `t`, dài $W_{\text{in}} - 2t$) để chui lọt khít vào mặt trong cánh ôm 2 thanh phủ bì.
- **Riêng Bích U (thêm gờ bẻ ngoài `G`, mặc định `10 mm`, quay cùng chiều cánh ôm `A`):**
  - **Mặc định `Hở 4 góc`:**
    - Trên **2 thanh phủ bì (cạnh L)**: gờ `G` **chạy thẳng suốt 100% chiều dài `L_CAD`, KHÔNG khấu bỏ 2 đầu**.
    - Trên **2 thanh lọt lòng (cạnh W)**: gờ `G` chạy đúng chiều dài `W_in`.
    - Khi ghép 3D: cạnh dài `L_CAD` có gờ kín liên tục; cạnh ngắn `W_CAD` có gờ `W_in` ở giữa và **chỉ hở 1 chiều duy nhất ở 2 đầu cạnh ngắn** (mỗi đầu hở đúng `B`).
  - **Tùy chọn `Kín 4 góc`:** Giữ thanh phủ bì nguyên như trên; kéo dài gờ `G` của 2 thanh lọt lòng ra 2 đầu thành $W_{\text{CAD}} - 2t$ (có khe thoát độ dày `t` tại $y = G - t$) để ôm kín mặt trong gờ `G` thanh phủ bì.

### Nhóm 3: Bích V Quay Trong (`inward`)
- Phủ bì mỗi chiều giảm `3 mm`: $L_{\text{CAD}} = L - 3$, $W_{\text{CAD}} = W - 3$; mép miệng ống 3D thẳng `+0 mm`.
- **2 thanh phủ bì:** Chữ nhật phẳng $P \times (A + B)$.
- **2 thanh lọt lòng:** Cánh ôm dài $Q - 2t$, cánh lỗ dài $Q - 2B$, tạo 2 ngàm vuông mỗi đầu rộng $B - t$.

---

## 3. Lỗ đột & Liên kết
- **Công tắc Bật / Tắt lỗ đột cỡ lớn:** Khi tắt sẽ loại bỏ toàn bộ lỗ trên 3D, 2D CNC, DXF và PDF (`Không đột lỗ`).
- **Đổi đồng loạt mặc định:** Khi bật lỗ đột, hiển thị 1 cụm cấu hình chung (mặc định `Oval 10×14`). Checkbox phụ `Tách riêng 4 lỗ góc độc lập với lỗ thân` (mặc định TẮT) chỉ mở 2 khối riêng khi cần.
- **Chia lỗ Tiêu chuẩn (`< 150 mm`) & Theo yêu cầu (`Custom`):** 3D/DXF luôn đối xứng tâm tuyệt đối (VD `72.5 – 72.5`); PDF mặc định làm tròn đối xứng (`72 – 72`, bật/tắt được).
- **Liên kết đuôi:** `Hàn` hoặc `Tán đinh` (`D6`, bước $\le 100\text{ mm}$, né vùng vát/ngàm/khấu).

---

## 4. Vành V tròn đột lỗ & Mộng Lego hình thang loe (Dovetail)
- Đồng bộ 2 chiều `ĐK trong` ↔ `Rộng vành` ↔ `ĐK ngoài`, `Đường kính vòng lỗ` (mặc định giữa vành), công tắc Bật/Tắt lỗ đột, chia `1 / 2 / 3 / 4` mảnh.
- **Mộng Lego hình thang loe (dovetail):**
  - Rộng trung bình $w_{\text{avg}} = W_{\text{rim}} / 3$, sâu $d = W_{\text{rim}} / 3$ (cho chỉnh tay).
  - Đầu dương: cổ mộng tại đường chia mảnh $= 0.80 \cdot w_{\text{avg}}$, loe đều ra đầu mộng $= 1.20 \cdot w_{\text{avg}}$.
  - Ngàm âm: hình thang loe vào trong khớp ngược với đầu dương, mở rộng vuông góc đều khe cắt laser $c = 0.2\text{ mm}$ để khóa chặt chống bung.
- Tự tối ưu góc mối nối né toàn bộ lỗ đột và ưu tiên các mảnh giống nhau (`×N`).

---

## 5. Xuất `.DXF` (`AC1021`), `.PDF` A4 ngang & Tương tác 3D
- **3D:** Hỗ trợ chuột phải & đúp chuột trái trực tiếp mở menu thao tác nhanh (bật/tắt lỗ, đổi kiểu lỗ, đổi chiều quay, bật/tắt miệng ống, Hàn/Tán đinh).
- **DXF (`AC1021`):** `$INSUNITS = 4`, đúng 2 layer `CUT` (`LWPOLYLINE` khép kín, lỗ `bulge = 1`) và `DIM` (`DIMENSION` gốc AutoCAD).
- **PDF A4 ngang:** Nhúng font `Roboto` Unicode offline; bố cục `1 mục / trang A4` và `2 mục / trang A4` (chia đôi bằng nét đứt mảnh); phóng to in đậm số `LSX`, ẩn dòng nếu trống, bỏ các dòng thừa.

---

## 6. Lộ trình Đợt tiếp theo (Đợt 2)
1. Phân hệ `bich-v-tyren-ong` (Bích V tyren ngoài cho ống thẳng) và `bich-v-tyren-cut` (Bích V tyren ngoài cho cút).
2. **Trải phôi xếp tấm (Sheet Nesting) theo khổ tôn chọn sẵn** (VD `1200×2400`, `1250×2500`, `1500×3000`, `1500×6000`) để xuất bản vẽ **PDF cắt tấm & thống kê hao hụt tôn** trực tiếp cho xưởng.
