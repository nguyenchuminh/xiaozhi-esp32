# Board mở rộng rev2: file để vẽ PCB và đặt in

Thư mục này chứa đầu vào để vẽ PCB rev2 trong EasyEDA Pro và đặt JLCPCB in,
lắp linh kiện. Mọi file sinh từ cùng danh sách linh kiện với sơ đồ
`../so-do-mach-rev2.html`:

```sh
python -I sim/tools/schematic_rev2.py sim/guide/so-do-mach-rev2.html
python -I sim/tools/fab_rev2.py sim/guide/rev2-fab
```

Đây **chưa phải Gerber**. Muốn có Gerber còn phải đặt linh kiện, đi dây và
chạy DRC trong EasyEDA (các bước ở mục 2 và 3).

| File | Nội dung | Dùng khi |
| --- | --- | --- |
| `noi-chan-rev2.csv` | Mỗi dòng là một chân: ký hiệu, số chân, tên chân, net | Vẽ sơ đồ trong EasyEDA và dò lại từng chân |
| `bom-jlcpcb-smt.csv` | Linh kiện dán (SMD) theo cột JLCPCB yêu cầu (Comment, Designator, Footprint, LCSC Part #) | Tải lên lúc đặt lắp ráp (PCBA) |
| `bom-day-du.csv` | Toàn bộ linh kiện, có cột SMD/THT, nguồn mã LCSC, ghi chú | Mua linh kiện, kiểm hàng |
| `netlist-rev2.tel` | Netlist dạng Allegro (Telesis) | Thử nhập thẳng vào PCB (xem mục 2, cách B) |

## 1. Thay đổi so với sơ đồ rev2 ban đầu

- **Bỏ IC sạc và cổng USB-C khỏi board.** Mạch sạc 2S có cân bằng cell cần
  thiết kế và thử riêng, nên bản in này thay khối đó bằng **J7**: header 2 chân
  (BAT+ = VBAT_F, GND) để cắm module sạc 2S rời khi cần. Mục tiêu "sạc qua
  USB-C" trong `../thiet-ke-board-mo-rong-rev2.md` vì vậy chưa có ở bản này.
  Cách đơn giản nhất vẫn là sạc pin bằng bộ sạc cân bằng qua dây balance.
- SW1 dùng lại công tắc trượt SK12F14G5 của rev1 (chân 2 là COM, nối EN; chân 1
  nối GND; chân 3 bỏ trống).
- L1 và L2 cùng dùng cuộn ZEMS0530-4R7M (4,7 µH, I<sub>sat</sub> 5 A) như rev1.

## 2. Vẽ trong EasyEDA Pro

### Cách A: vẽ sơ đồ rồi cập nhật PCB (chắc chắn chạy)

1. Mở `ProDoc_P1` (sơ đồ rev1) và lưu thành project mới `rev2`. Xóa 2 ×
   MX1616H, khối nguồn rev1 và module sạc.
2. Đặt linh kiện theo `bom-day-du.csv`: trong thư viện, tìm theo **mã LCSC**
   (ví dụ `C50506` cho DRV8833PWPR). Dùng đúng ký hiệu trong cột *Ký hiệu*.
   Linh kiện không có mã thì chọn footprint theo cột *Footprint*.
3. Nối dây bằng nhãn net (Net Label) theo `noi-chan-rev2.csv`, đi lần lượt
   từng dòng. Đặt dấu không nối (No Connect) cho chân có net `NC`.
4. **Kiểm chân theo tên, không chỉ theo số**, ở các linh kiện sau, vì thư viện
   LCSC có thể đánh số khác:
   - D1 SS34: A = anode, K = cathode (vạch trên thân).
   - DRV8833 (U3, U4): pad tản nhiệt thường là chân 17; nối GND.
   - SW1: chân giữa là COM.
   - Q1 AO3407A: 1 = G, 2 = S, 3 = D.
5. Chạy **Design → Check DRC/ERC** của sơ đồ. Mỗi net trong
   `noi-chan-rev2.csv` phải có đủ các chân như cột Net.
6. **Design → Update/Convert to PCB**.

### Cách B: nhập netlist (chưa thử)

EasyEDA Pro ghi trong tài liệu rằng **File → Import → Netlist** nhận các định
dạng `.tel`, `.enet`, `.asc`, `.net`. File `netlist-rev2.tel` đặt mã LCSC ở vị
trí tên footprint. Mình chưa thử nhập file này, và EasyEDA tìm linh kiện theo
tên trong thư viện, nên có thể nhiều linh kiện không khớp. Nếu báo lỗi, quay
lại cách A. Dù dùng cách nào, vẫn dò lại bằng `noi-chan-rev2.csv`.

## 3. Đặt linh kiện và đi dây

Giữ cơ khí rev1 để vừa khung xe: mở `ProDoc_PCB1`, **copy viền board 56 × 72
mm, 4 lỗ Ø4,2 mm (cách nhau 48 × 64 mm), vị trí 2 header DevKit J1/J3, 4 cổng
motor ở mặt dưới, header màn J8 và header ampli J4** sang PCB rev2 với đúng
tọa độ cũ. Các phần mới đặt như sau:

```
          ┌──────────── mép board phía anten DevKit ────────────┐
          │  khoét đồng 2 mặt ≥ 15 mm (không đi dây, không phủ) │
          │  J5 mic, J8 màn, J4 ampli + C60/C61                  │
          │                                                      │
          │   J1 ║        DevKit ESP32-S3         ║ J3           │
          │      ║   (R60, R61/R62 sát chân J1)   ║  R1/R2/C1    │
          │                                                      │
          │  J9/J10/J11 servo + C70   U3 ── U4 (DRV8833, pad +   │
          │                           ≥ 6 via GND), R30..R41 sát │
          │  U1 + L1 → 5V_PWR         U2 + L2 → 5V_LOG, D1        │
          │  J2 pin, F1, Q1, SW1, J7                              │
          └──────────── mép board phía USB DevKit ───────────────┘
```

- **Mic J5** cách U1/U2, L1/L2 và các cổng motor **≥ 20 mm**.
- **U1, U2:** tụ vào (C10/C11, C20/C21) sát chân VIN–GND, cùng mặt với IC.
  Nút SW (chân 2 → L) ngắn và nhỏ. Điện trở hồi tiếp (R10/R11, R20/R21) sát
  chân VFB, đi dây xa cuộn cảm.
- **U3, U4:** C30/C31 và C40/C41 sát chân VM. R sense đặt sát chân AISEN/BISEN,
  đầu GND về mặt phủ GND bằng via riêng.
- **Độ rộng dây** (đồng 1 oz):
  - VBAT_IN, VBAT_F, VIN_P, 5V_PWR: ≥ 1,5 mm hoặc vùng phủ đồng.
  - M1_A … M4_B (ra motor): ≥ 0,8 mm.
  - 5V_LOG, DK_5V: ≥ 0,8 mm.
  - Tín hiệu: 0,25 mm.
- **GND:** phủ đồng cả hai mặt, khâu via GND quanh mép board và quanh khối hạ
  áp, cách nhau khoảng 5 mm.
- **In chữ:** ghi tên từng chân header servo và UART, ghi "BAT+ / −" tại J2,
  "ON / OFF" tại SW1, cực + của C25/C70, và "rev2".
- Chạy **DRC** với quy tắc JLCPCB: dây/khe tối thiểu 0,15 mm, via 0,3/0,6 mm.

## 4. Đặt JLCPCB

**PCB:** 2 lớp, FR-4 1,6 mm, đồng 1 oz, HASL không chì. Màu tùy chọn.

**Lắp ráp (PCBA):**
- Tải `bom-jlcpcb-smt.csv` và file CPL (EasyEDA xuất cùng lúc với Gerber:
  *Fabrication → PCB Fabrication File / BOM / Pick and Place*).
- Chọn lắp **mặt trên**. 4 cổng motor nằm ở **mặt dưới**: có hai cách.
  - Bỏ M1–M4 khỏi BOM rồi hàn tay (chân 1,5 mm, dễ hàn).
  - Chọn lắp hai mặt, đắt hơn.
- Linh kiện xuyên lỗ (THT) đều hàn tay: J1, J3, J4, J7, J8, J9–J12, SW1.

**Trước khi đặt, kiểm từng mã LCSC.** Cột *Nguồn mã* trong `bom-day-du.csv`
cho biết độ tin cậy của mã:
- `đã tra lcsc/jlcpcb 30/11/2026`: đã đối chiếu trên web, nhưng tồn kho thay đổi
  theo ngày.
- `lấy từ project rev1`: đúng như board rev1 đang dùng.
- `linh kiện basic JLCPCB, chưa tra lại`: mã thông dụng, cần mở trang JLCPCB
  để chắc giá trị và điện áp đúng.
- Trống: tự chọn (C25 100 µF 10 V hóa SMD; các header).
- Riêng **F1 (C55996)**: kiểm dòng giữ (I<sub>hold</sub>) ≥ 3 A trong datasheet.
  Nếu chỉ 1,5 A, cầu chì sẽ ngắt khi xe chạy mạnh.

## 5. Sau khi nhận board

Thực hiện mục bring-up trong `../thiet-ke-board-mo-rong-rev2.md` **trước khi
cắm DevKit**:
1. Cấp nguồn có giới hạn dòng (8 V, 300 mA) vào J2.
2. Đo 5V_PWR ≈ 5,07 V, 5V_LOG ≈ 5,07 V, DK_5V ≈ 4,6 V.
3. Gạt SW1 về OFF: cả hai đường 5 V về 0.
4. Cắm ngược cực ở J2: không có dòng.

Sau đó mới nạp firmware `xiaozhi-car-rev2`.
