# Board mở rộng ESP32-S3 cho XiaoZhi Car V3 — đặc tả thiết kế rev2

Tài liệu này dành cho người vẽ lại mạch trong EasyEDA Pro. Nó gom các cải tiến
bậc 1 và bậc 2 rút ra từ phân tích sơ đồ nguyên lý và PCB của board hiện tại
(gọi là **rev1**: `ProDoc_P1`, `ProDoc_PCB1`, 2 lớp, 56 × 72 mm).

Firmware đi kèm đã có sẵn: build `xiaozhi-car-rev2` (xem mục 10).

> **Quy ước:** "giữ nguyên" nghĩa là giống rev1 để không phải sửa firmware và
> khung xe. Các mã linh kiện ví dụ cần kiểm tra lại datasheet và tồn kho LCSC
> trước khi chốt; tài liệu này không thay thế việc đọc datasheet.

---

## 1. Mục tiêu

| # | Mục tiêu | Lý do (lỗi ở rev1) |
| --- | --- | --- |
| 1 | Công tắc không chịu dòng tải | Công tắc SK12F14G5 chỉ chịu 300 mA DC nhưng nối tiếp pin, tải thực 1–1,5 A |
| 2 | Chống cắm ngược cực, có cầu chì | Rev1 không có; cắm ngược là hỏng board |
| 3 | Đo điện áp pin | Rev1 không có; pin 2S có thể bị xả quá sâu, firmware không báo được % pin |
| 4 | Tách nguồn động lực và nguồn logic | Rev1 dùng một đường 5 V cho motor, servo và DevKit, chỉ 2 × 22 µF gốm ở đầu ra: dễ sụt áp, khởi động lại, ù tiếng |
| 5 | Anten Wi-Fi ra khỏi board | Rev1: anten DevKit nằm ngay trên IC hạ áp, cuộn cảm, mic và vùng đồng GND |
| 6 | Ampli chạy 5 V, tắt được | Rev1: MAX98357A chạy 3,3 V từ IC ổn áp của DevKit, chân SD nối cứng (luôn bật, xì nền) |
| 7 | Driver motor báo lỗi và tự giới hạn dòng | Rev1: MX1616H không báo lỗi, không giới hạn dòng khi motor kẹt |
| 8 | Mic xa nguồn nhiễu | Rev1: INMP441 sát cuộn cảm L1 và cổng motor 1 |
| 9 | Sạc qua USB-C | Rev1: phải tháo pin ra sạc |
| 10 | Header IO an toàn | Rev1 đưa ra cả GPIO35–37 (PSRAM), 19/20 (USB), 21 (dùng chung màn) |
| 11 | File thiết kế đồng bộ | Rev1: giá trị trên PCB cũ hơn sơ đồ; file BOM thuộc board khác |

**Giữ nguyên:** sơ đồ chân motor, servo, màn hình, mic và ampli (firmware rev1
chạy được trên rev2, chỉ thiếu tính năng mới); 4 lỗ bắt vít Ø4,2 mm cách nhau
48 × 64 mm; cổng motor 1,5 mm 2P ở mặt dưới; header 22 chân cho ESP32-S3-DevKitC-1
N16R8.

---

## 2. Sơ đồ khối nguồn

```
Pin 2S (6,0–8,4 V; vào tối đa 12 V)
   │  đầu XH2.54 2P có khóa, in rõ + / −
   ▼
F1  PTC hoặc cầu chì dán 3 A
   ▼
Q1  P-MOSFET chống ngược cực (diode lý tưởng)            ← mục 3.2
   ▼  VIN_P ──┬── R 100k / 22k ─► GPIO1 (đo pin)         ← mục 3.4
              ├── IC sạc 2S ◄── USB-C 5 V                ← mục 3.5
              │
     SW1 (công tắc nhỏ, chỉ kéo EN)                      ← mục 3.3
              │ EN
   ┌──────────┴──────────┐
   ▼                     ▼
U1 hạ áp ≥ 3 A        U2 hạ áp ≥ 1,5 A
5V_PWR                5V_LOG
 ├ 2 × DRV8833 (VM)    ├ D1 Schottky ─► chân 5V DevKit ─► 3V3 (LDO DevKit)
 ├ header servo 5V     ├ MAX98357A VIN
 └ tụ hóa 470 µF       └ tụ 100 µF
```

GND chung một mặt phẳng, nối sao tại cụm tụ đầu vào của U1/U2.

---

## 3. Chi tiết từng khối

### 3.1 Ngân sách dòng (5 V)

| Tải | Bình thường | Khởi động / kẹt |
| --- | --- | --- |
| 3 motor N20 6 V 100 rpm (chạy ở 5 V) | 0,2–0,4 A | đến ~1,5 A |
| Motor bắn N20 trục vít | ~0,1 A | ~0,5 A |
| 3 servo SG90 | 0,3–0,6 A | đến ~2 A |
| **Tổng 5V_PWR** | **≤ 1 A** | **3–4 A** (vài trăm ms) |
| DevKit (ESP32-S3 + Wi-Fi) + màn | 0,3–0,5 A | ~0,7 A |
| MAX98357A (5 V, loa 4 Ω) | 0,1–0,4 A | ~0,8 A |
| **Tổng 5V_LOG** | **≤ 0,9 A** | **~1,5 A** |

Dòng từ pin khi chạy bình thường khoảng 1–1,5 A, đỉnh khoảng 3 A.

### 3.2 Chống ngược cực và cầu chì

- **F1:** PTC dán 1812, dòng giữ khoảng 2,5–3 A; hoặc cầu chì dán 3 A tác động nhanh.
- **Q1:** P-MOSFET SOT-23, |V<sub>DS</sub>| ≥ 20 V, |I<sub>D</sub>| ≥ 4 A,
  |V<sub>GS(max)</sub>| ≥ 20 V (ví dụ AO3407A). Drain nối phía pin, source nối
  VIN_P, gate kéo xuống GND qua 10 kΩ. Nếu cho phép nguồn vào trên 12 V, thêm zener
  12 V từ gate lên source.
- Sụt áp ở 1,5 A khoảng 0,1 V, không đáng kể.

### 3.3 Công tắc nguồn

Bỏ công tắc nối tiếp tải. **SW1 chỉ điều khiển chân EN** của cả U1 và U2:

- EN của U1 và U2 nối chung, kéo lên VIN_P qua 100 kΩ (kiểm tra mức EN tối đa
  trong datasheet; nếu EN không chịu được 8,4 V thì dùng phân áp).
- SW1 nối giữa EN và GND: gạt sang OFF là kéo EN xuống, cả hai IC hạ áp tắt.
- Dòng qua công tắc chỉ khoảng 80 µA, công tắc trượt nhỏ nào cũng dùng được.
- Khi tắt, pin vẫn nối với Q1, IC sạc và cầu phân áp: dòng rò của cầu phân áp
  khoảng 70 µA. Nếu cần cắt hẳn để cất xe lâu ngày, thêm jumper hoặc rút pin.

### 3.4 Đo điện áp pin (GPIO1 = ADC1_CH0)

- R<sub>trên</sub> = 100 kΩ 1 %, R<sub>dưới</sub> = 22 kΩ 1 %, tụ 100 nF song song R<sub>dưới</sub>.
- 8,4 V → 1,51 V; 12 V → 2,16 V: nằm trong dải ADC (suy giảm 12 dB).
- Đặt cầu phân áp **sau Q1** (đo VIN_P) để đo đúng điện áp thật của pin khi đã
  qua bảo vệ.
- Firmware quy về điện áp mỗi cell và dùng đường cong Li-ion của component
  `adc_battery_estimation`. Nếu đổi giá trị điện trở, sửa `CAR_BATTERY_R_UPPER` /
  `CAR_BATTERY_R_LOWER` trong `config.h`.

### 3.5 Sạc qua USB-C (tùy chọn nhưng nên có)

- IC sạc nâng áp 2S từ 5 V (ví dụ dòng IP2326 của Injoinic; kiểm tra datasheet
  xem có hỗ trợ đúng 2S và dòng sạc mong muốn không).
- Cổng USB-C chỉ dùng để sạc, **không nối** vào chân USB của DevKit.
- 2 LED trạng thái (đang sạc / đầy) điều khiển trực tiếp từ IC sạc.
- Pin vẫn phải có mạch bảo vệ (BMS) riêng: IC sạc không thay thế BMS.

### 3.6 Hai IC hạ áp

| | U1 — 5V_PWR | U2 — 5V_LOG |
| --- | --- | --- |
| Dòng liên tục | ≥ 3 A | ≥ 1,5 A |
| Đầu vào | 4,5 V → ≥ 16 V | 4,5 V → ≥ 16 V |
| Cuộn cảm | 4,7 µH, I<sub>sat</sub> ≥ 5 A (loại đúc liền như rev1) | 4,7 µH, I<sub>sat</sub> ≥ 3 A |
| Tụ vào | 2 × 22 µF 25 V (0805/1206) + 100 nF | 22 µF 25 V + 100 nF |
| Tụ ra | 2 × 22 µF 10 V + **470 µF 10 V hóa** cạnh header servo | 2 × 22 µF 10 V + 100 µF 10 V |

- Có thể giữ PW2162 cho U2 nếu xác nhận được dòng ≥ 1,5 A trong datasheet.
- Phân áp hồi tiếp tính lại theo V<sub>ref</sub> của IC được chọn. Ví dụ rev1:
  PW2162 với V<sub>ref</sub> 0,6 V, 110 kΩ / 15 kΩ → 5,0 V.
- Giữ vòng dòng của mạch hạ áp (tụ vào – IC – GND) ngắn nhất có thể.

### 3.7 Nguồn cho DevKit và chống dồn ngược USB

- 5V_LOG → **D1 Schottky ≥ 2 A** (ví dụ SS34) → chân 5V của header DevKit.
  DevKit nhận khoảng 4,6 V, IC ổn áp 3,3 V trên DevKit vẫn đủ áp.
- D1 chặn dòng từ cổng USB của DevKit chảy ngược vào 5V_LOG khi cắm cáp nạp
  lúc pin đang bật.

### 3.8 Driver motor: 2 × DRV8833

- Thay MX1616H bằng DRV8833 (2,7–10,8 V, 1,5 A RMS mỗi cầu H, có nFAULT và
  chân cảm biến dòng). Kiểm tra footprint (HTSSOP-16 có pad tản nhiệt, hoặc WSON).
- **Giữ nguyên chân điều khiển:**

  | Motor | Driver | IN1 | IN2 |
  | --- | --- | --- | --- |
  | 1 bánh trái | U3 kênh A | GPIO17 | GPIO18 |
  | 2 bánh phải | U3 kênh B | GPIO8 | GPIO3 |
  | 3 bánh sau | U4 kênh A | GPIO9 | GPIO10 |
  | 4 motor bắn | U4 kênh B | GPIO11 | GPIO12 |

  Motor 2 giữ đúng cách nối của rev1 (IN1 = GPIO8, IN2 = GPIO3) dù firmware
  dùng GPIO3 làm chân PWM: hai ngõ vào của cầu H đối xứng, và giữ nguyên thì
  chiều quay mặc định (`inv_right`) giống hệt rev1. Đổi thứ tự sẽ làm bánh phải
  quay ngược trên mọi xe dùng firmware hiện tại.
- **VM** = 5V_PWR, mỗi IC: 10 µF gốm + 100 nF sát chân VM.
- **VINT:** 2,2 µF xuống GND. **VCP:** 10 nF 16 V lên VM (theo datasheet).
- **nSLEEP:** kéo lên 3V3 qua 47 kΩ (luôn hoạt động).
- **AISEN / BISEN:** điện trở cảm biến 0,2 Ω 0,5 W xuống GND → giới hạn
  khoảng 1 A mỗi motor (I<sub>trip</sub> = 200 mV / R). Motor kẹt sẽ bị giới hạn
  dòng thay vì kéo sụt cả đường nguồn.
- **nFAULT** của hai IC nối chung (cực máng hở) → **GPIO38**, kéo lên 3V3 qua 10 kΩ.
- Mỗi cổng motor: thêm chỗ hàn tụ 100 nF ngay tại motor (hướng dẫn lắp ráp).

### 3.9 Âm thanh

- **MAX98357A:** VIN = 5V_LOG, thêm 10 µF + 100 nF sát header 7 chân.
  **SD → GPIO39** qua 1 kΩ (bỏ nối cứng 3V3). GPIO39 mức cao (3,3 V > 1,4 V)
  chọn kênh trái, khớp firmware (I2S mono, slot trái); mức thấp tắt ampli.
  GAIN giữ nối GND.
- **INMP441:** dời ra xa U1/U2, cuộn cảm và cổng motor ít nhất 20 mm. Tốt hơn
  là đặt đầu cắm 6 chân (JST-PH 2.0) để đưa mic lên đầu xe bằng cáp ≤ 20 cm;
  điện trở 33 Ω nối tiếp trên SCK và WS ở phía board. Chân giữ nguyên: WS 4,
  SCK 5, SD 6.

### 3.10 Anten và bố trí DevKit

- Đặt DevKit sao cho **đầu có anten** (đầu chân 1 = 3V3 của header trái) chìa
  ra khỏi mép board. Phần module ESP32-S3-WROOM-1 từ mép ra khoảng 7 mm phải
  nằm ngoài board, hoặc trên vùng **khoét đồng cả hai mặt** rộng ≥ 15 mm.
- U1, U2, cuộn cảm và cổng motor đặt ở đầu đối diện (phía cổng USB của DevKit).
- Đầu USB của DevKit vẫn phải lấy được cáp khi xe đã lắp.

### 3.11 Header IO và servo

Header 3 hàng (tín hiệu / 5V_PWR / GND), **chỉ đưa ra các chân dùng được**:

| Vị trí | GPIO | Dùng cho |
| --- | --- | --- |
| S1 | 13 | Servo yaw |
| S2 | 14 | Servo pitch |
| S3 | 2 | Servo mở nắp |
| X1 / X2 | 43 (TX) / 44 (RX) | Mở rộng UART (mất log nếu dùng) |

Không đưa ra 35–37 (PSRAM), 19/20 (USB), 21 (màn), 0/45/46 (strapping),
1/38/39 (đã dùng ở rev2). In nhãn từng chân.

### 3.12 Điểm đo và chữ in trên board

- Điểm đo: VBAT, VIN_P, 5V_PWR, 5V_LOG, 3V3, GND.
- In rõ: cực pin, chiều cắm DevKit (anten ra ngoài), tên cổng motor
  (L / R / REAR / FIRE), thứ tự hàng servo, "rev2".

---

## 4. Bảng phân chân rev2

| GPIO | Chức năng | Giống rev1? |
| --- | --- | --- |
| 0 | Nút BOOT (trên DevKit) | ✔ |
| 1 | Đo pin (ADC1_CH0) | mới |
| 2 / 13 / 14 | Servo nắp / yaw / pitch | ✔ |
| 3, 8 | Motor 2 (bánh phải): IN1 = 8, IN2 = 3 | ✔ |
| 4 / 5 / 6 | INMP441 WS / SCK / SD | ✔ |
| 7 / 15 / 16 | MAX98357A DIN / BCLK / LRC | ✔ |
| 9, 10 | Motor 3 (bánh sau) | ✔ |
| 11, 12 | Motor 4 (bắn) | ✔ |
| 17, 18 | Motor 1 (bánh trái) | ✔ |
| 21 / 47 / 45 / 40 / 41 / 42 | Màn SCL / SDA / RES / DC / CS / BLK | ✔ |
| 38 | nFAULT của 2 × DRV8833 (ngõ vào) | mới |
| 39 | SD của MAX98357A (ngõ ra) | mới |
| 43 / 44 | TX / RX ra header mở rộng | ✔ |
| 48 | LED trên DevKit | ✔ |

---

## 5. BOM thay đổi so với rev1

| Ký hiệu | Linh kiện | SL | Ghi chú |
| --- | --- | --- | --- |
| F1 | PTC 1812 ~3 A hoặc cầu chì dán 3 A | 1 | mới |
| Q1 | P-MOSFET SOT-23 −30 V / −4 A, V<sub>GS</sub> ±20 V (ví dụ AO3407A) | 1 | mới |
| R | 10 kΩ (gate Q1) | 1 | mới |
| SW1 | Công tắc trượt nhỏ (chỉ kéo EN) | 1 | thay SK12F14G5 (có thể giữ nguyên) |
| U1 | IC hạ áp đồng bộ ≥ 3 A + cuộn cảm 4,7 µH I<sub>sat</sub> ≥ 5 A | 1 | mới |
| U2 | IC hạ áp ≥ 1,5 A (có thể là PW2162 nếu đạt) | 1 | thay U6 rev1 |
| C | 470 µF 10 V hóa; 100 µF 10 V hóa | 1 + 1 | mới |
| D1 | Schottky ≥ 2 A (ví dụ SS34) | 1 | mới |
| U3, U4 | DRV8833 | 2 | thay 2 × MX1616H |
| R | 0,2 Ω 0,5 W 1206 (cảm biến dòng) | 4 | mới |
| C | 2,2 µF (VINT), 10 nF 16 V (VCP), 10 µF (VM) | 2 + 2 + 2 | mới |
| R | 100 kΩ 1 %, 22 kΩ 1 % (đo pin); 10 kΩ (nFAULT); 47 kΩ (nSLEEP); 1 kΩ (SD) | 1 mỗi loại | mới |
| U5 | IC sạc 2S + USB-C + 2 LED (tùy chọn) | 1 | mới |
| J | JST-PH 6P cho mic (tùy chọn) | 1 | mới |

Các linh kiện còn lại (header DevKit, header màn 8P, header ampli 7P, cổng motor
1,5 mm, đầu pin XH2.54, header servo) giữ như rev1. **Xuất lại BOM từ PCB sau
khi chạy "Update PCB from Schematic"**, không dùng lại file BOM cũ.

---

## 6. Quy tắc layout

- 2 lớp, đồng 1 oz, quy chuẩn JLCPCB như rev1.
- Đường 5V_PWR, VIN_P, VBAT: ≥ 1,5 mm hoặc vùng phủ đồng; đường ra motor ≥ 0,8 mm.
- Vòng dòng của mỗi IC hạ áp (tụ vào → chân VIN → chân SW/GND) trên cùng một
  lớp, ngắn; nút SW nhỏ gọn, không đi dưới anten hay mic.
- Pad tản nhiệt của DRV8833 nối GND bằng ≥ 6 via.
- Phủ đồng GND hai mặt, khâu via quanh mép board và quanh khối hạ áp; **khoét
  đồng dưới anten** (mục 3.10).
- Tụ hóa 470 µF đặt sát header servo; tụ 10 µF + 100 nF sát chân VM từng DRV8833.
- Cầu phân áp đo pin đặt gần ESP32, đường tín hiệu ngắn, tránh nút SW.

---

## 7. Kiểm tra sau khi hàn (bring-up)

1. Chưa cắm DevKit và module: cấp 7,4 V qua nguồn giới hạn dòng 0,5 A.
2. Đo VIN_P, 5V_PWR, 5V_LOG khi SW1 ON và OFF (OFF phải về 0 V).
3. Cắm ngược cực (nguồn giới hạn dòng): board không được nhận điện.
4. Cắm DevKit, nạp `xiaozhi-car-rev2`, xem log: phải thấy
   `Battery sense on ADC1 ch0, 2 cells`.
5. So `battery_percent` trong `self.car.get_status` với đồng hồ đo VBAT
   (8,4 V ≈ 100 %, 7,4 V ≈ 40–50 %, 6,4 V ≈ 0–5 %).
6. Chặn một bánh bằng tay khi chạy: dòng bị giới hạn khoảng 1 A; nếu DRV8833
   báo lỗi, xe dừng và XiaoZhi trả lời rằng driver motor báo lỗi.
7. Nghe loa khi im lặng: không còn tiếng xì (ampli tắt qua GPIO39).
8. Kiểm tra Wi-Fi: RSSI trong log tốt hơn rev1 ở cùng vị trí.

---

## 8. Việc cần làm với file thiết kế rev1 trước khi sửa

- Chạy "Update PCB from Schematic" để PCB lấy giá trị đúng (R1 110 k, R2 15 k,
  C5/C7/C8/C9 22 µF, C4 22 pF, R3 100 k).
- Gắn mã LCSC và datasheet cho PW2162 trong thư viện.
- Bỏ file BOM `BOM_s3扩展电机驱动 (4).xlsx` (thuộc phiên bản board khác).

---

## 9. Bậc 3 (để tham khảo)

Hàn thẳng module ESP32-S3-WROOM-1-N16R8 lên board (anten ở mép), USB-C nối USB
của ESP32 để nạp, mic và ampli trên board, kích thước gọn vừa nắp đế ba thùy.
Cần một biến thể firmware mới vì định danh board khác.

---

## 10. Firmware

| Build | Dùng cho |
| --- | --- |
| `xiaozhi-car`, `xiaozhi-car-ili9341` | Board rev1 |
| `xiaozhi-car-rev2`, `xiaozhi-car-rev2-ili9341` | Board rev2 (`CONFIG_XIAOZHI_CAR_REV2`) |

```bash
python scripts/build.py xiaozhi-car --name xiaozhi-car-rev2
```

Hành vi thêm của rev2:

- Báo % pin (`GetBatteryLevel`, `battery_percent` trong `self.car.get_status`).
- Pin ≤ 5 %: xe dừng, từ chối chạy và bắn cho tới khi pin lên lại ≥ 10 %.
  Servo và hội thoại vẫn hoạt động. Firmware chỉ dựa vào mức pin vì board không
  có chân báo đang sạc (đèn sạc chỉ để nhìn).
- DRV8833 báo lỗi (GPIO38 xuống thấp): dừng mọi motor, từ chối chạy và bắn
  trong lúc còn lỗi, `motor_fault` trong trạng thái.
- Ampli bật khi có tiếng, tắt khi im lặng (GPIO39).

Không nạp build rev2 cho board rev1: GPIO1 đang bỏ trống nên phần đo pin sẽ đọc
nhiễu.
