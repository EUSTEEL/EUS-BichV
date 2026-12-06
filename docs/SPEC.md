# Đặc tả Kỹ thuật EUS-BichV (SPEC v1.2 — Đợt 1 Nâng cấp)

Tài liệu đặc tả đầy đủ hình học, chia module, dấu chấn V, khắc số 1 nét `txt.shx`, Trải tấm (Nesting) Kiểu B, xuất file CNC/PDF và mô phỏng 3D cho phần mềm **EUS-BichV** (xưởng **EUSTEEL Hải Phòng**).

---

## 1. Thông số đầu vào & mặc định khởi động
| Tham số | Ký hiệu | Giá trị mặc định / Preset | Ghi chú |
|---|---|---|---|
| Số lệnh sản xuất | `lsx` | Cho phép để trống | Gom chung đầu sidebar cùng Mục số, Số lượng & Vật liệu; trống sẽ ẩn dòng trên PDF & không dư dấu `-` ở tên file |
| Mục số | `itemNo` | Cho phép để trống | Ẩn dòng trên PDF nếu để trống; dùng cho nội dung khắc `MARK` (nếu trống tự dùng STT `1, 2, 3...`) |
| Số lượng | `quantity` | `1` | Tự động nhân bản số phôi khi Trải tấm (Nesting) |
| Vật liệu & Độ dày tôn | `material`, `t` | `Tôn mạ kẽm`, `2 mm` (`1.5 / 2 / 3 / 4 / 5 mm` + tự do) | Dùng bù trừ lắp ghép, dựng 3D & gom nhóm tách biệt khi Trải tấm |
| Quy cách cánh | `A × B` | `V30×30`, `V40×40`, `V50×50`, `V80×30` (`A=30, B=80`) + tự do | `A`: cánh ôm ống, `B`: cánh đột lỗ |
| Mặc định mở app | — | Bích V vuông, Ống thường, `V40×40` dày `2 mm`, `Quay Ngoài`, lỗ `Oval 10×14` | Thứ tự nút: `Quay Ngoài \| Quay Trong`, `Oval \| Tròn` |

---

## 2. Quy chuẩn 3 nhóm Hình học Bích V vuông & Bích U vuông (Đồng bộ 3D / 2D CNC / DXF)

Khổ phôi trải phẳng lấy đúng tổng danh nghĩa: $A + B$ (Bích V) và $A + B + G$ (Bích U). Mặc định **2 thanh Dài phủ bì (`P = L_CAD`) – 2 thanh Ngắn lọt lòng (`Q = W_CAD`)**, hỗ trợ đảo chiều.

### Nhóm 1: Bích V Ống thường — Quay Ngoài (`outward-wrap`, trừ `V80×30`)
- Cánh ôm `A` lồng ngoài miệng ống, mép miệng ống 3D bẻ lật `+8 mm` (với `V30×30`, `V40×40`, `V50×50`).
- Lòng trong: $L_{\text{in}} = L + 5$, $W_{\text{in}} = W + 5$.
- Phủ bì: $L_{\text{CAD}} = L + 5 + 2B$, $W_{\text{CAD}} = W + 5 + 2B$.
- **2 thanh phủ bì:** Cánh lỗ `B` chạy hết `P`, giữ nguyên 4 lỗ góc; cánh ôm `A` **vát chéo $45^\circ$ nửa bề rộng cánh ôm** ($\text{chamfer} = \min(A/2, B)$ mỗi chiều) ở 2 góc ngoài phía đối diện hàng lỗ (VD: `V40` vát `20×20 mm`, `V30` vát `15×15 mm`, `V50` vát `25×25 mm`).
- **2 thanh lọt lòng:** Hình chữ nhật phẳng $Q_{\text{in}} \times (A + B)$.

### Nhóm 2: `V80×30` (`A=30, B=80`), `Bích V EI` (`EI-30/45/60/120` Quay Ngoài) và `Bích U` (`outward-insert` — cánh ôm nhét trong lòng ống)
- Cánh ôm `A` nhét vào **trong lòng ống**, cánh lỗ `B` quay ra ngoài; mép miệng ống 3D để thẳng `+0 mm`.
- Riêng `Bích V Quay Ngoài + EI-120`: bắt buộc `V40×40` (cảnh báo lỗi đỏ nếu khác), tim lỗ mặc định `8 mm` từ mép ngoài (`32 mm` từ lòng trong).
- Lòng trong bích (= phủ bì phần cánh ôm nhét trong ống): $L_{\text{in}} = L - 3$, $W_{\text{in}} = W - 3$.
- Phủ bì mặt bích lỗ: $L_{\text{CAD}} = L_{\text{in}} + 2B$, $W_{\text{CAD}} = W_{\text{in}} + 2B$.
- **Quy chuẩn v1.2 — Dồn toàn bộ trừ độ dày $2t$ sang tấm phủ bì đã có khấu sẵn (tuyệt đối KHÔNG cắt bậc nhỏ $t$ trên tấm vuông):**
  - **2 thanh lọt lòng (cạnh W):** Giữ nguyên là **hình chữ nhật vuông trơn** $W_{\text{in}} \times (A + B)$ (hoặc $W_{\text{in}} \times (A + B + G)$ với Bích U Hở 4 góc).
  - **2 thanh phủ bì (cạnh L):** Cánh lỗ `B` chạy hết $P = L_{\text{CAD}}$; cánh ôm `A` **khấu vuông mỗi đầu dài $B + t$**, nên chiều dài cánh ôm còn $L_{\text{in}} - 2t$ (VD `V80×30`, `L=1000`, `W=500`, `t=5`: thanh ngắn vuông trơn `497`, thanh dài `1157` khấu mỗi đầu `85 × 30`, cánh ôm còn `987`, ghép 2 thanh ngắn dày `5 mm` vào đúng `987 + 10 = 997 mm`).
- **Riêng Bích U (thêm gờ bẻ ngoài `G`, mặc định `10 mm`, quay cùng chiều cánh ôm `A`):**
  - **Mặc định `Hở 4 góc`:** Gờ `G` trên 2 thanh phủ bì chạy suốt 100% $L_{\text{CAD}}$; 2 thanh lọt lòng là hình chữ nhật vuông trơn $W_{\text{in}} \times (A + B + G)$.
  - **Tùy chọn `Kín 4 góc`:** Kéo dài tai gờ `G` của 2 thanh lọt lòng thành $W_{\text{CAD}} - 2t$ (khe thoát độ dày `t` tại $y = G - t$), cánh lỗ `B` & cánh ôm `A` vẫn giữ thẳng $W_{\text{in}}$ (không cắt bậc nhỏ $t$).

### Nhóm 3: Bích V Quay Trong (`inward`)
- Phủ bì mỗi chiều giảm `3 mm`: $L_{\text{CAD}} = L - 3$, $W_{\text{CAD}} = W - 3$; mép miệng ống 3D thẳng `+0 mm`.
- **2 thanh phủ bì:** Hình chữ nhật phẳng $P \times (A + B)$.
- **2 thanh lọt lòng:** Giữ trừ $2t$ trên tấm vốn đã có bậc ngàm vuông: cánh ôm dài $Q - 2t$, cánh lỗ dài $Q - 2B$, ngàm vuông mỗi đầu rộng $B - t$.

---

## 3. Dấu chấn V (`1.0 × 2.0 mm`), Chia Module chiều L & Khắc số 1 nét `txt.shx` (Layer `MARK`)
- **Dấu chấn chữ V (`bendNotch`):** Mặc định **BẬT** (`rộng = 1.0 mm`, `sâu = 2.0 mm`, chỉnh tay được). Tự động khoét liền mũi V nhọn hướng vào trong phôi trên đường biên kín `LWPOLYLINE` layer `CUT` tại mọi điểm đường chấn chạm cạnh đứng thẳng (tự bỏ qua vị trí góc bậc khấu vuông đã tự định vị sẵn đường chấn). Áp dụng cho Bích V, Bích U (cả 2 đường chấn `G-B` và `B-A`) và các mép cắt chia module.
- **Chia Module theo chiều dài L (`moduleSplit`):** CHỈ chia dọc theo chiều `L` (2 thanh cạnh `W` giữ nguyên thanh). Hỗ trợ chọn nhanh `Nguyên thanh (1)` / `Chia 2` / `Chia 3` / `Chia 4+` hoặc nhập chiều dài từng đoạn (tự cân bằng đoạn cuối).
  - Đoạn đầu giữ khấu/vát bên trái, đoạn giữa cắt phẳng 2 đầu, đoạn cuối giữ khấu/vát bên phải.
  - **Luật bỏ lỗ sát vết cắt:** Tính lỗ liên tục theo tổng `L_CAD`, sau đó tự động loại bỏ mọi lỗ bulong và lỗ đinh tán có mép lỗ cách đường cắt chia module $< 5\text{ mm}$ và cập nhật lại số lỗ trên 3D, 2D CNC, DXF và PDF (kèm đường nét đứt cam + kích thước từng đoạn trên PDF).
- **Khắc số 1 nét font `txt.shx` (`MARK`):**
  - Dựng hoàn toàn bằng `LWPOLYLINE` hở (tuyệt đối KHÔNG dùng DXF `TEXT`), hỗ trợ chữ số `0–9`, `-`, `.`, `/`, chữ in hoa `A–Z`.
  - Chế độ `Tự động` (mặc định tự bật khi chia module hoặc Trải tấm nhiều mục) / `Luôn bật` / `Tắt`; cỡ chữ tự động `6 / 8 / 10 mm` theo bề rộng cánh ôm `A` (chỉnh tay `5–10 mm`).
  - Đặt trên cánh ôm `A`, cách mép trái phần cánh ôm thực tế `25 mm`, căn giữa theo bề rộng cánh ôm, tự dịch né nếu cách mép lỗ đinh tán $< 5\text{ mm}$. Nội dung: `<Mục>` (VD `33`) hoặc `<Mục>-<Đoạn>` (VD `33-1`, `33-2`).

---

## 4. Trải tấm (Nesting) & Xuất DXF Kiểu B (`.ZIP` 1 tấm / 1 file DXF)
- Tab chính thứ 4 **`Trải tấm (Nesting)`** gom toàn bộ mục trong LSX (nhân bản theo `Số lượng`), **gom nhóm tách biệt chặt chẽ theo `(Vật liệu, Độ dày t)`**.
- **Khổ tôn xưởng:** Preset `1250 × 3200` (mặc định), `830 × 3200`, `1200 × 6000` + nhập tự do `Rộng × Dài`; `Lề` (`3 mm`), `Khe hở` (`3 mm`).
- **`Co-Edge (0 mm)`:** Xếp sát `0 mm` cho các thanh thẳng Bích V/U và tự động tách + khử trùng mọi đoạn biên thẳng trùng nhau trong DXF (đầu cắt laser chỉ chạy 1 lần duy nhất).
- **`Xoay thông minh`:** Mặc định xếp thẳng `0°`; tùy chọn bật `0° / 90°` để tận dụng dải trống cuối tấm tôn.
- **Vành V tròn chia mảnh (`Arc Nesting`):** Lồng các mảnh cung tròn song song sát nhau theo bước dọc thực tế thay vì hộp bao chữ nhật.
- **Phát hiện vượt khổ tôn:** Hiện cảnh báo đỏ + nút 1-click **"Tự chia chiều L theo khổ tôn (Chia k đoạn)"** tự cập nhật `moduleSplit` và xếp lại ngay.
- **Xuất Kiểu B (CHỈ Kiểu B — 1 file DXF riêng cho mỗi tấm tôn):**
  - Gói `.ZIP`: `V<LSX>-Nesting-<DDMM>.zip` chứa các file `V<LSX>_<t>mm_Tam<n>_<DDMM>.dxf`.
  - Mỗi file DXF có đúng 3 layer chuẩn máy Bodor Thinker 3.0: `SHEET` (khung khổ tôn, KHÔNG nằm trong `CUT`), `CUT` (biên phôi + dấu chấn V + lỗ `bulge = 1`, đã khử trùng Co-Edge nếu bật), `MARK` (1 nét `txt.shx`).
  - Hỗ trợ tải lẻ từng tấm DXF và xuất `V<LSX>-Nesting-<DDMM>.pdf` (A4 ngang, sơ đồ từng tấm + bảng thống kê chi tiết).

---

## 5. Tương tác 3D & Bản vẽ
- **Menu chuột phải / đúp chuột trái 4 nhóm trên 3D:** (1) Lỗ đột, (2) Bích & Chia mảnh, (3) Gia công (Hàn/Tán, Dấu chấn V, MARK), (4) Hiển thị & Xuất nhanh (Miệng ống 3D, Tách mảnh `0/50/100%`, Reset camera, chuyển tab, xuất DXF/PDF, nhân bản mục).
- **2D CNC:** Dim phân tầng chống đè chữ + đầy đủ Dim vùng khấu vuông (`B+t` / `B-t` × `A` / `B`) & vát `A/2 × A/2`, biên trái co giãn động chống cắt nhãn, hiển thị trực quan layer `MARK`.
- **PDF A4 ngang:** Nhúng font `Roboto` Unicode offline; `1 mục/trang` & `2 mục/trang`; hiển thị đường nét đứt cam & kích thước các đoạn khi chia module chiều L.

---

## 6. Lộ trình Đợt 2
1. Phân hệ `bich-v-tyren-ong` (Bích V gia cường tyren ngoài cho ống gió thẳng).
2. Phân hệ `bich-v-tyren-cut` (Bích V gia cường tyren ngoài cho cút chuyển hướng).
