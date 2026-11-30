"""Generate the rev2 expansion board schematic page (SVG sheets, netlist, BOM) from one parts list.

usage: python -I schematic_rev2.py <out.html>

Every connection is by net name (net-label style, like EasyEDA). The same data drives the drawing,
the netlist and the BOM, and the script fails if a net has a single node or a pin is listed twice.
Part choices marked "ví dụ" in the BOM still need a datasheet check before layout.
"""
import collections
import html
import sys

PITCH = 20
STUB = 26
POWER = {'VIN_P', 'VBAT_IN', 'VBAT_F', '5V_PWR', '5V_LOG', 'DK_5V', '3V3', 'USB_VBUS'}

# --------------------------------------------------------------------------------------------- parts
# ic / conn: dict(ref, value, fp, x, y, w, left=[(pin, name, net)], right=[...], note)
# two-terminal: dict(ref, kind in R C CP L D F SW LED, value, fp, x, y, orient 'v'|'h', a=net1, b=net2)
#   'v': a on top, b at the bottom; 'h': a on the left, b on the right. D: anode a, cathode b.

SHEETS = []


def sheet(key, title, intro, notes, parts):
    SHEETS.append(dict(key=key, title=title, intro=intro, notes=notes, parts=parts))


def two(ref, kind, value, fp, x, y, orient, a, b, note=''):
    return dict(ref=ref, kind=kind, value=value, fp=fp, x=x, y=y, orient=orient, a=a, b=b, note=note)


def ic(ref, value, fp, x, y, w, left, right, note='', kind='ic'):
    return dict(ref=ref, kind=kind, value=value, fp=fp, x=x, y=y, w=w, left=left, right=right, note=note)


# 1 — power entry, protection, battery sense, switch, charger
sheet('nguon-vao', 'Nguồn vào, bảo vệ, đo pin, công tắc, sạc',
      'Pin 2S đi qua cầu chì và P-MOSFET chống ngược cực thành VIN_P. Công tắc chỉ kéo chân EN '
      'của hai IC hạ áp, không mang dòng tải. Cầu phân áp đưa điện áp pin vào GPIO1.',
      ['Q1 dẫn qua diode thân lúc mới cấp điện, sau đó V<sub>GS</sub> ≈ −V<sub>pin</sub> mở kênh: '
       'sụt áp ≈ 0,1 V ở 1,5 A. Cắm ngược: diode thân khóa, Q1 tắt.',
       'Nguồn vào trên 12 V: thêm zener 12 V giữa G và S của Q1 (|V<sub>GS(max)</sub>| = 20 V).',
       '8,4 V → VBAT_SENSE 1,51 V; 12 V → 2,16 V, trong dải ADC suy giảm 12 dB.',
       'SW1 đóng (về GND) là <b>tắt</b>: EN bị kéo xuống, cả U1 và U2 dừng. Dòng qua SW1 ≈ 80 µA.',
       'U5 là khối tham khảo: đi dây chân LED, NTC, đặt dòng sạc theo datasheet IC sạc 2S được chọn.',
       'USB-C J6 chỉ để sạc, không nối vào chân USB của DevKit. R5/R6 5,1 kΩ báo cho bộ sạc biết đây là thiết bị nhận điện.'],
      [
          ic('J2', 'XH2.54 2P', 'CONN-SMD_2P-P2.54 (như rev1)', 40, 60, 90,
             [], [('1', '−', 'GND'), ('2', '+', 'VBAT_IN')], kind='conn'),
          two('F1', 'F', '3 A', 'PTC 1812 / cầu chì 1206', 310, 100, 'h', 'VBAT_IN', 'VBAT_F'),
          ic('Q1', 'AO3407A (ví dụ)', 'SOT-23', 570, 60, 90,
             [('3', 'D', 'VBAT_F'), ('1', 'G', 'Q1_G')], [('2', 'S', 'VIN_P')]),
          two('R4', 'R', '10k', '0603', 470, 150, 'v', 'Q1_G', 'GND'),
          two('C3', 'C', '22µF 25V', '1206', 360, 150, 'v', 'VBAT_F', 'GND'),
          two('R1', 'R', '100k 1%', '0603', 770, 50, 'v', 'VIN_P', 'VBAT_SENSE'),
          two('R2', 'R', '22k 1%', '0603', 770, 170, 'v', 'VBAT_SENSE', 'GND'),
          two('C1', 'C', '100nF', '0603', 870, 170, 'v', 'VBAT_SENSE', 'GND'),
          two('R3', 'R', '100k', '0603', 60, 300, 'v', 'VIN_P', 'EN'),
          two('SW1', 'SW', 'trượt SPST nhỏ', 'SW-SMD', 150, 300, 'v', 'EN', 'GND'),
          ic('J6', 'USB-C 6P (chỉ sạc)', 'USB-C-SMD_6P', 310, 300, 120,
             [], [('A9', 'VBUS', 'USB_VBUS'), ('A5', 'CC1', 'CC1'), ('B5', 'CC2', 'CC2'), ('G', 'GND', 'GND')],
             kind='conn'),
          two('R5', 'R', '5.1k', '0603', 560, 310, 'v', 'CC1', 'GND'),
          two('R6', 'R', '5.1k', '0603', 620, 310, 'v', 'CC2', 'GND'),
          two('C2', 'C', '10µF 16V', '0805', 690, 310, 'v', 'USB_VBUS', 'GND'),
          ic('U5', 'IC sạc 2S (khối)', 'theo IC chọn', 790, 300, 110,
             [('VIN', 'VIN', 'USB_VBUS'), ('GND', 'GND', 'GND')], [('BAT', 'BAT', 'VBAT_F')],
             note='ví dụ dòng IP2326; LED/NTC theo datasheet'),
      ])

# 2 — the two bucks
BUCK_NOTES = [
    'TPS563200: 4,5–17 V vào, 3 A, V<sub>ref</sub> = 0,768 V. V<sub>out</sub> = 0,768 × (1 + 56k / 10k) = 5,07 V.',
    'Có thể thay bằng IC hạ áp đồng bộ khác (ví dụ PW2162 cho nhánh 5V_LOG nếu đạt ≥ 1,5 A): '
    'khi đó tính lại cặp điện trở hồi tiếp theo V<sub>ref</sub> của IC.',
    'Vòng dòng tụ vào → VIN → GND của IC phải ngắn nhất; nút SW nhỏ gọn, xa anten và mic.',
    'D1 chặn dòng từ cổng USB của DevKit chảy ngược vào 5V_LOG khi cắm cáp lúc pin đang bật; DevKit nhận ≈ 4,6 V.',
]


def buck(n, y, out, extra):
    s = str(n)
    return [
        ic(f'U{n}', 'TPS563200 (ví dụ)', 'SOT-23-6', 260, y, 120,
           [('3', 'VIN', 'VIN_P'), ('5', 'EN', 'EN'), ('1', 'GND', 'GND')],
           [('6', 'VBST', f'BST{s}'), ('2', 'SW', f'SW{s}N'), ('4', 'VFB', f'FB{s}')]),
        two(f'C{n}0', 'C', '22µF 25V', '1206', 30, y + 10, 'v', 'VIN_P', 'GND'),
        two(f'C{n}1', 'C', '100nF', '0603', 120, y + 10, 'v', 'VIN_P', 'GND'),
        two(f'C{n}2', 'C', '100nF', '0603', 470, y - 10, 'v', f'BST{s}', f'SW{s}N'),
        two(f'L{n}', 'L', '4.7µH ' + ('Isat≥5A' if n == 1 else 'Isat≥3A'), 'IND-SMD 5x5', 560, y + 70, 'h', f'SW{s}N', out),
        two(f'R{n}0', 'R', '56k 1%', '0603', 720, y - 10, 'v', out, f'FB{s}'),
        two(f'R{n}1', 'R', '10k 1%', '0603', 720, y + 100, 'v', f'FB{s}', 'GND'),
        two(f'C{n}3', 'C', '22µF 10V', '0805', 820, y + 60, 'v', out, 'GND'),
        two(f'C{n}4', 'C', '22µF 10V', '0805', 910, y + 60, 'v', out, 'GND'),
    ] + extra


sheet('ha-ap', 'Hai IC hạ áp: U1 → 5V_PWR, U2 → 5V_LOG',
      'U1 nuôi motor và servo (đỉnh 3–4 A). U2 nuôi DevKit (qua D1) và ampli. Hai chân EN nối chung, '
      'một công tắc tắt cả hai.',
      BUCK_NOTES,
      buck(1, 70, '5V_PWR', []) + buck(2, 330, '5V_LOG', [
          two('D1', 'D', 'SS34', 'SMA', 560, 560, 'h', '5V_LOG', 'DK_5V'),
          two('C25', 'CP', '100µF 10V', 'CAP-SMD 6.3x5.4', 820, 520, 'v', '5V_LOG', 'GND'),
      ]))

# 3 — DevKit headers
J1 = [('1', '3V3', '3V3'), ('2', '3V3', '3V3'), ('3', 'RST', 'NC'), ('4', 'IO4', 'MIC_WS_G'),
      ('5', 'IO5', 'MIC_SCK_G'), ('6', 'IO6', 'MIC_SD'), ('7', 'IO7', 'AMP_DIN'), ('8', 'IO15', 'AMP_BCLK'),
      ('9', 'IO16', 'AMP_LRC'), ('10', 'IO17', 'M1_IN1'), ('11', 'IO18', 'M1_IN2'), ('12', 'IO8', 'M2_IN1'),
      ('13', 'IO3', 'M2_IN2'), ('14', 'IO46', 'NC'), ('15', 'IO9', 'M3_IN1'), ('16', 'IO10', 'M3_IN2'),
      ('17', 'IO11', 'M4_IN1'), ('18', 'IO12', 'M4_IN2'), ('19', 'IO13', 'SERVO_YAW'), ('20', 'IO14', 'SERVO_PITCH'),
      ('21', '5V', 'DK_5V'), ('22', 'GND', 'GND')]
J3 = [('1', 'GND', 'GND'), ('2', 'TX', 'UART_TX'), ('3', 'RX', 'UART_RX'), ('4', 'IO1', 'VBAT_SENSE'),
      ('5', 'IO2', 'SERVO_HATCH'), ('6', 'IO42', 'LCD_BLK'), ('7', 'IO41', 'LCD_CS'), ('8', 'IO40', 'LCD_DC'),
      ('9', 'IO39', 'AMP_SD_G'), ('10', 'IO38', 'MOTOR_FAULT'), ('11', 'IO37', 'NC'), ('12', 'IO36', 'NC'),
      ('13', 'IO35', 'NC'), ('14', 'IO0', 'NC'), ('15', 'IO45', 'LCD_RES'), ('16', 'IO48', 'NC'),
      ('17', 'IO47', 'LCD_SDA'), ('18', 'IO21', 'LCD_SCL'), ('19', 'IO20', 'NC'), ('20', 'IO19', 'NC'),
      ('21', 'GND', 'GND'), ('22', 'GND', 'GND')]
sheet('devkit', 'ESP32-S3-DevKitC-1 N16R8: J1 (trái), J3 (phải)',
      'Hai hàng header cái 22 chân như rev1. Thứ tự chân theo DevKitC-1; chân 1 của J1 (3V3) ở đầu có anten.',
      ['IO35–37 dùng cho PSRAM của bản N16R8, IO19/20 là USB, IO0/45/46 là chân strapping: để NC (IO45 chỉ dùng làm RES màn như rev1).',
       'IO1 (ADC1_CH0), IO38, IO39 là ba chân mới của rev2; firmware <code>xiaozhi-car-rev2</code> dùng đúng ba chân này.',
       'Motor 2: M2_IN1 = IO8, M2_IN2 = IO3, giữ đúng cách nối của rev1 để chiều quay mặc định không đổi.',
       'Đặt DevKit sao cho đoạn module có anten (~7 mm từ đầu chân 1) chìa ra khỏi mép board hoặc nằm trên vùng khoét đồng.'],
      [ic('J1', 'Header cái 1x22 (DevKit trái)', 'HDR-TH_22P-P2.54-V-F', 330, 50, 130, J1, [], kind='conn'),
       ic('J3', 'Header cái 1x22 (DevKit phải)', 'HDR-TH_22P-P2.54-V-F', 560, 50, 130, [], J3, kind='conn')])

# 4 — motor drivers


def drv(n, y, m1, m2, s):
    return [
        ic(f'U{n}', 'DRV8833PWP', 'HTSSOP-16 + pad', 300, y, 130,
           [('16', 'AIN1', f'M{m1}_IN1'), ('15', 'AIN2', f'M{m1}_IN2'), ('9', 'BIN1', f'M{m2}_IN1'),
            ('10', 'BIN2', f'M{m2}_IN2'), ('1', 'nSLEEP', 'NSLEEP'), ('8', 'nFAULT', 'MOTOR_FAULT')],
           [('12', 'VM', '5V_PWR'), ('11', 'VCP', f'VCP{s}'), ('14', 'VINT', f'VINT{s}'), ('2', 'AOUT1', f'M{m1}_A'),
            ('4', 'AOUT2', f'M{m1}_B'), ('3', 'AISEN', f'ISA{s}'), ('7', 'BOUT1', f'M{m2}_A'), ('5', 'BOUT2', f'M{m2}_B'),
            ('6', 'BISEN', f'ISB{s}'), ('13', 'GND', 'GND'), ('EP', 'PAD', 'GND')]),
        two(f'C{n}0', 'C', '10µF 10V', '0805', 40, y + 120, 'v', '5V_PWR', 'GND'),
        two(f'C{n}1', 'C', '100nF', '0603', 130, y + 120, 'v', '5V_PWR', 'GND'),
        two(f'C{n}2', 'C', '10nF 16V', '0603', 620, y - 10, 'v', f'VCP{s}', '5V_PWR'),
        two(f'C{n}3', 'C', '2.2µF 6.3V', '0603', 710, y - 10, 'v', f'VINT{s}', 'GND'),
        two(f'R{n}0', 'R', '0.2Ω 0.5W', '1206', 620, y + 120, 'v', f'ISA{s}', 'GND'),
        two(f'R{n}1', 'R', '0.2Ω 0.5W', '1206', 710, y + 120, 'v', f'ISB{s}', 'GND'),
        ic(f'M{m1}', f'Motor {m1} · 1.5mm 2P', 'CONN-SMD_1.5-2P (mặt dưới)', 880, y, 110,
           [('1', '1', f'M{m1}_A'), ('2', '2', f'M{m1}_B')], [], kind='conn'),
        ic(f'M{m2}', f'Motor {m2} · 1.5mm 2P', 'CONN-SMD_1.5-2P (mặt dưới)', 880, y + 100, 110,
           [('1', '1', f'M{m2}_A'), ('2', '2', f'M{m2}_B')], [], kind='conn'),
    ]


sheet('motor', 'Driver motor: U3, U4 (DRV8833)',
      'Thay 2 × MX1616H. Chân điều khiển giữ nguyên rev1. Điện trở cảm biến giới hạn dòng mỗi motor, '
      'nFAULT báo lỗi về GPIO38.',
      ['I<sub>trip</sub> = 200 mV / R<sub>SENSE</sub> = 1 A với 0,2 Ω; motor kẹt bị cắt dòng theo chu kỳ thay vì kéo sụt 5V_PWR.',
       'M1 bánh trái · M2 bánh phải · M3 bánh sau · M4 motor bắn (như cổng 电机1–4 của rev1).',
       'Pad tản nhiệt của DRV8833 nối GND bằng ≥ 6 via. C30/C40 (10 µF) và C31/C41 (100 nF) đặt sát chân VM.',
       'Hàn thêm tụ 100 nF ngay hai cực mỗi motor (ngoài board).'],
      drv(3, 60, 1, 2, '1') + drv(4, 370, 3, 4, '2') + [
          two('R50', 'R', '47k', '0603', 40, 330, 'v', '3V3', 'NSLEEP'),
          two('R51', 'R', '10k', '0603', 130, 330, 'v', '3V3', 'MOTOR_FAULT'),
      ])

# 5 — audio + display
sheet('am-thanh', 'Âm thanh và màn hình',
      'Ampli chạy 5V_LOG, chân SD do GPIO39 điều khiển. Mic nối qua đầu cắm để đưa lên đầu xe. '
      'Màn hình giữ nguyên header 8 chân của rev1.',
      ['SD ở mức cao (3,3 V > 1,4 V) chọn kênh trái, khớp firmware (I2S mono, slot trái); mức thấp (< 0,16 V) tắt ampli.',
       'Module MAX98357A thường có sẵn điện trở kéo SD lên VIN: R60 1 kΩ cho phép GPIO39 kéo xuống mà không đụng nguồn 5 V.',
       'Cáp mic ≤ 20 cm; R61/R62 33 Ω đặt sát J1 để giảm phản xạ trên SCK/WS.',
       'Thứ tự chân J_MIC giữ như footprint INMP441 của rev1 (1 GND · 2 WS · 3 SCK · 4 L/R · 5 VDD · 6 SD).'],
      [
          ic('J4', 'Header cái 1x7 (MAX98357A)', 'HDR-TH_7P-P2.54-V-F', 40, 60, 130,
             [], [('1', 'VIN', '5V_LOG'), ('2', 'GND', 'GND'), ('3', 'SD', 'AMP_SD'), ('4', 'GAIN', 'GND'),
                  ('5', 'DIN', 'AMP_DIN'), ('6', 'BCLK', 'AMP_BCLK'), ('7', 'LRC', 'AMP_LRC')], kind='conn'),
          two('R60', 'R', '1k', '0603', 460, 120, 'h', 'AMP_SD_G', 'AMP_SD'),
          two('C60', 'C', '10µF 10V', '0805', 680, 70, 'v', '5V_LOG', 'GND'),
          two('C61', 'C', '100nF', '0603', 750, 70, 'v', '5V_LOG', 'GND'),
          ic('J5', 'JST-PH 6P (mic INMP441)', 'JST-PH-6P', 40, 290, 130,
             [], [('1', 'GND', 'GND'), ('2', 'WS', 'MIC_WS'), ('3', 'SCK', 'MIC_SCK'), ('4', 'L/R', 'GND'),
                  ('5', 'VDD', '3V3'), ('6', 'SD', 'MIC_SD')], kind='conn'),
          two('R61', 'R', '33Ω', '0603', 460, 320, 'h', 'MIC_WS_G', 'MIC_WS'),
          two('R62', 'R', '33Ω', '0603', 460, 380, 'h', 'MIC_SCK_G', 'MIC_SCK'),
          two('C62', 'C', '100nF', '0603', 750, 300, 'v', '3V3', 'GND'),
          ic('J8', 'Header cái 1x8 (màn 2.4")', 'HDR-TH_8P-P2.54-V-F', 40, 480, 130,
             [], [('1', 'BLK', 'LCD_BLK'), ('2', 'CS', 'LCD_CS'), ('3', 'DC', 'LCD_DC'), ('4', 'RES', 'LCD_RES'),
                  ('5', 'SDA', 'LCD_SDA'), ('6', 'SCL', 'LCD_SCL'), ('7', 'VCC', '3V3'), ('8', 'GND', 'GND')],
             kind='conn'),
      ])

# 6 — servo + expansion header
sheet('servo', 'Header servo và cổng mở rộng',
      'Ba vị trí servo (tín hiệu · 5V_PWR · GND) và một cổng UART 4 chân. Tụ lớn đặt sát header servo.',
      ['Thứ tự mỗi cụm servo: 1 tín hiệu (dây cam/vàng) · 2 + (dây đỏ) · 3 − (dây nâu), cắm thẳng đầu servo SG90.',
       'C70 470 µF hấp thụ dòng đỉnh khi servo khởi động hoặc kẹt, tránh sụt 5V_PWR.',
       'Cổng mở rộng dùng 3V3 cho thiết bị logic; dùng TX/RX sẽ mất cổng log UART0.',
       'Không đưa ra IO35–37, IO19/20, IO21 như rev1.'],
      [
          ic('J9', 'Servo yaw 1x3', 'HDR-TH_3P-P2.54-V-M', 40, 60, 110,
             [], [('1', 'S', 'SERVO_YAW'), ('2', '+', '5V_PWR'), ('3', '−', 'GND')], kind='conn'),
          ic('J10', 'Servo pitch 1x3', 'HDR-TH_3P-P2.54-V-M', 40, 180, 110,
             [], [('1', 'S', 'SERVO_PITCH'), ('2', '+', '5V_PWR'), ('3', '−', 'GND')], kind='conn'),
          ic('J11', 'Servo nắp 1x3', 'HDR-TH_3P-P2.54-V-M', 40, 300, 110,
             [], [('1', 'S', 'SERVO_HATCH'), ('2', '+', '5V_PWR'), ('3', '−', 'GND')], kind='conn'),
          two('C70', 'CP', '470µF 10V', 'CAP-SMD 8x10', 480, 120, 'v', '5V_PWR', 'GND'),
          two('C71', 'C', '100nF', '0603', 560, 120, 'v', '5V_PWR', 'GND'),
          ic('J12', 'UART mở rộng 1x4', 'HDR-TH_4P-P2.54-V-M', 480, 280, 110,
             [], [('1', 'TX', 'UART_TX'), ('2', 'RX', 'UART_RX'), ('3', '3V3', '3V3'), ('4', 'GND', 'GND')], kind='conn'),
      ])

# --------------------------------------------------------------------------------------------- drawing
E = html.escape


def tw(s):
    return len(s) * 6.6 + 10


class Svg:
    def __init__(self):
        self.out = []
        self.maxx = 0
        self.maxy = 0

    def ext(self, x, y):
        self.maxx = max(self.maxx, x)
        self.maxy = max(self.maxy, y)

    def add(self, s):
        self.out.append(s)

    def line(self, x1, y1, x2, y2, cls='w'):
        self.add(f'<line class="{cls}" x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}"/>')
        self.ext(max(x1, x2), max(y1, y2))

    def text(self, x, y, s, cls, anchor='start'):
        self.add(f'<text class="{cls}" x="{x:.1f}" y="{y:.1f}" text-anchor="{anchor}">{s}</text>')
        w = tw(html.unescape(s)) if anchor == 'start' else 0
        self.ext(x + w, y + 4)

    def ground(self, x, y, down=True):
        # y is the stub end; draw a short drop then three bars
        d = 1 if down else -1
        self.line(x, y, x, y + 8 * d)
        for i, w in enumerate((10, 6, 2)):
            yy = y + (8 + i * 3.5) * d
            self.line(x - w, yy, x + w, yy)
        self.ext(x + 10, y + 20)

    def net(self, x, y, name, side):
        """Net label at a stub end. side: 'l' label extends left, 'r' right, 'u' up, 'd' down."""
        if name == 'GND':
            if side in ('l', 'r'):
                self.line(x, y, x, y + 4)
                self.ground(x, y + 4)
            else:
                self.ground(x, y, down=(side == 'd'))
            return
        if name == 'NC':
            self.line(x - 4, y - 4, x + 4, y + 4, 'nc')
            self.line(x - 4, y + 4, x + 4, y - 4, 'nc')
            return
        cls = 'tag-p' if name in POWER else 'tag-s'
        w = tw(name)
        h = 15
        if side == 'l':
            x0, y0 = x - w, y - h / 2
        elif side == 'r':
            x0, y0 = x, y - h / 2
        elif side == 'u':
            x0, y0 = x - w / 2, y - h
        else:
            x0, y0 = x - w / 2, y
        self.add(f'<rect class="{cls}" x="{x0:.1f}" y="{y0:.1f}" width="{w:.1f}" height="{h}" rx="2"/>')
        self.add(f'<text class="nt {cls}-t" x="{x0 + w / 2:.1f}" y="{y0 + 11:.1f}" text-anchor="middle">{E(name)}</text>')
        self.ext(x0 + w, y0 + h)


def draw_ic(s, p):
    left, right = p['left'], p['right']
    rows = max(len(left), len(right), 1)
    x, y, w = p['x'], p['y'], p['w']
    h = rows * PITCH + 16
    conn = p['kind'] == 'conn'
    s.add(f'<rect class="{"cbody" if conn else "body"}" x="{x}" y="{y}" width="{w}" height="{h}" rx="3"/>')
    s.text(x, y - 18, E(p['ref']), 'ref')
    s.text(x, y - 6, E(p['value']), 'val')
    for side, pins in (('l', left), ('r', right)):
        for i, (num, name, net) in enumerate(pins):
            py = y + 18 + i * PITCH
            if side == 'l':
                s.line(x, py, x - STUB, py)
                s.text(x - 4, py - 3, E(num), 'pn', 'end')
                s.text(x + 5, py + 4, E(name), 'pname')
                s.net(x - STUB, py, net, 'l')
            else:
                s.line(x + w, py, x + w + STUB, py)
                s.text(x + w + 4, py - 3, E(num), 'pn')
                s.text(x + w - 5, py + 4, E(name), 'pname', 'end')
                s.net(x + w + STUB, py, net, 'r')
    s.ext(x + w, y + h)


def body_two(s, kind, cx, cy, orient):
    """Symbol centred at (cx, cy), 24 long along the axis."""
    v = orient == 'v'

    def L(x1, y1, x2, y2, cls='w'):
        if v:
            s.line(cx + x1, cy + y1, cx + x2, cy + y2, cls)
        else:
            s.line(cx + y1, cy + x1, cx + y2, cy + x2, cls)

    if kind == 'R':
        if v:
            s.add(f'<rect class="sym" x="{cx - 5}" y="{cy - 12}" width="10" height="24"/>')
        else:
            s.add(f'<rect class="sym" x="{cx - 12}" y="{cy - 5}" width="24" height="10"/>')
    elif kind in ('C', 'CP'):
        L(0, -12, 0, -3)
        L(0, 3, 0, 12)
        L(-9, -3, 9, -3)
        L(-9, 3, 9, 3, 'w' if kind == 'C' else 'w2')
        if kind == 'CP':
            s.text(cx + (-15 if v else -12), cy + (-5 if v else -10), '+', 'pn')
    elif kind == 'L':
        if v:
            d = f'M{cx},{cy - 12} ' + ' '.join(f'a3,3 0 0 1 0,6' for _ in range(4))
        else:
            d = f'M{cx - 12},{cy} ' + ' '.join(f'a3,3 0 0 1 6,0' for _ in range(4))
        s.add(f'<path class="w" fill="none" d="{d}"/>')
    elif kind in ('D', 'LED'):
        if v:
            s.add(f'<path class="sym" d="M{cx - 7},{cy - 6} L{cx + 7},{cy - 6} L{cx},{cy + 6} Z"/>')
            s.line(cx - 7, cy + 6, cx + 7, cy + 6)
            s.line(cx, cy - 12, cx, cy - 6)
            s.line(cx, cy + 6, cx, cy + 12)
        else:
            s.add(f'<path class="sym" d="M{cx - 6},{cy - 7} L{cx - 6},{cy + 7} L{cx + 6},{cy} Z"/>')
            s.line(cx + 6, cy - 7, cx + 6, cy + 7)
            s.line(cx - 12, cy, cx - 6, cy)
            s.line(cx + 6, cy, cx + 12, cy)
    elif kind == 'F':
        if v:
            s.add(f'<rect class="sym" x="{cx - 5}" y="{cy - 12}" width="10" height="24"/>')
        else:
            s.add(f'<rect class="sym" x="{cx - 12}" y="{cy - 5}" width="24" height="10"/>')
        L(0, -12, 0, 12)
    elif kind == 'SW':
        L(0, -12, 0, -6)
        L(0, 6, 0, 12)
        s.add(f'<circle class="sym" cx="{cx}" cy="{cy - 6 if v else cy}" r="2"/>' if v else
              f'<circle class="sym" cx="{cx - 6}" cy="{cy}" r="2"/>')
        s.add(f'<circle class="sym" cx="{cx}" cy="{cy + 6}" r="2"/>' if v else
              f'<circle class="sym" cx="{cx + 6}" cy="{cy}" r="2"/>')
        if v:
            s.line(cx, cy + 6, cx + 9, cy - 7)
        else:
            s.line(cx - 6, cy, cx + 7, cy - 9)


def draw_two(s, p):
    x, y = p['x'], p['y']
    if p['orient'] == 'v':
        s.line(x, y, x, y + 18)
        s.line(x, y + 42, x, y + 60)
        body_two(s, p['kind'], x, y + 30, 'v')
        s.text(x + 13, y + 27, E(p['ref']), 'ref')
        s.text(x + 13, y + 40, E(p['value']), 'val')
        s.net(x, y, p['a'], 'u')
        s.net(x, y + 60, p['b'], 'd')
    else:
        s.line(x, y, x + 18, y)
        s.line(x + 42, y, x + 60, y)
        body_two(s, p['kind'], x + 30, y, 'h')
        s.text(x + 30, y - 20, E(p['ref']), 'ref', 'middle')
        s.text(x + 30, y + 26, E(p['value']), 'val', 'middle')
        s.net(x, y, p['a'], 'l')
        s.net(x + 60, y, p['b'], 'r')


def nodes_of(p):
    if p['kind'] in ('ic', 'conn'):
        return [(num, net) for num, _, net in p['left'] + p['right']]
    return [('1', p['a']), ('2', p['b'])]


def render(sh, idx, total):
    s = Svg()
    for p in sh['parts']:
        (draw_ic if p['kind'] in ('ic', 'conn') else draw_two)(s, p)
    W = max(980, s.maxx + 30)
    H = s.maxy + 60
    # title block, bottom right
    tb = (f'<g class="tb"><rect x="{W - 290}" y="{H - 42}" width="280" height="34"/>'
          f'<text class="tbt" x="{W - 280}" y="{H - 21}">XiaoZhi Car · board mở rộng rev2</text>'
          f'<text class="tbn" x="{W - 20}" y="{H - 21}" text-anchor="end">{idx}/{total}</text></g>')
    body = '\n'.join(s.out)
    return (f'<svg class="sch" viewBox="0 0 {W:.0f} {H:.0f}" style="min-width:{min(W, 980):.0f}px" role="img" '
            f'aria-label="{E(sh["title"])}">{body}{tb}</svg>')


# --------------------------------------------------------------------------------------------- checks
def check():
    nets = collections.defaultdict(list)
    seen = set()
    refs = set()
    for sh in SHEETS:
        for p in sh['parts']:
            if p['ref'] in refs:
                raise SystemExit(f'duplicate ref {p["ref"]}')
            refs.add(p['ref'])
            for num, net in nodes_of(p):
                key = (p['ref'], num)
                if key in seen:
                    raise SystemExit(f'pin listed twice: {key}')
                seen.add(key)
                if net != 'NC':
                    nets[net].append(f'{p["ref"]}.{num}')
    singles = {n: m for n, m in nets.items() if len(m) < 2}
    if singles:
        raise SystemExit(f'nets with a single node: {singles}')
    return nets


# --------------------------------------------------------------------------------------------- page
CSS = """
:root{--paper:#f4f6f5;--sheet:#ffffff;--ink:#1b2836;--muted:#5b6977;--line:#d5dce1;--part:#f8fafb;
--pwr:#b13f22;--pwr-bg:#fbeee9;--sig:#1d64a5;--sig-bg:#e9f1fa;--acc:#0b7457;--warn-bg:#fff5e2;--warn:#8a5600;
--sans:"IBM Plex Sans",system-ui,"Segoe UI",sans-serif;--mono:"IBM Plex Mono",ui-monospace,Consolas,monospace}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--paper:#0f151b;--sheet:#151d25;--ink:#dbe4eb;
--muted:#93a2ae;--line:#2a3640;--part:#1a242d;--pwr:#f2937a;--pwr-bg:#3a201a;--sig:#7cb6ee;--sig-bg:#17293b;
--acc:#4ccaa3;--warn-bg:#33270f;--warn:#f0c470;color-scheme:dark}}
:root[data-theme="dark"]{--paper:#0f151b;--sheet:#151d25;--ink:#dbe4eb;--muted:#93a2ae;--line:#2a3640;--part:#1a242d;
--pwr:#f2937a;--pwr-bg:#3a201a;--sig:#7cb6ee;--sig-bg:#17293b;--acc:#4ccaa3;--warn-bg:#33270f;--warn:#f0c470;color-scheme:dark}
body{background:var(--paper);color:var(--ink);font:15px/1.6 var(--sans)}
.wrap{max-width:1120px;margin:0 auto;padding-block:28px 64px;padding-left:max(16px,env(safe-area-inset-left,0px));
padding-right:max(16px,env(safe-area-inset-right,0px))}
h1{font-size:30px;line-height:1.2;margin:0 0 6px;font-weight:600;text-wrap:balance}
h2{font-size:20px;margin:0 0 4px;font-weight:600;text-wrap:balance}
.eyebrow{font:500 12px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--acc)}
.lead{max-width:70ch;color:var(--muted);margin:8px 0 0}
.status{display:inline-block;margin-top:14px;padding:6px 10px;border-radius:6px;background:var(--warn-bg);color:var(--warn);font-size:13.5px}
nav.toc{display:flex;flex-wrap:wrap;gap:6px 14px;margin:22px 0 8px;font:500 13px var(--mono)}
nav.toc a{color:var(--sig);text-decoration:none}nav.toc a:hover{text-decoration:underline}
.legend{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:13px;color:var(--muted);margin:10px 0 0}
.chip{display:inline-block;padding:0 6px;border-radius:3px;font:500 12px var(--mono);border:1px solid}
.chip.p{color:var(--pwr);background:var(--pwr-bg);border-color:var(--pwr)}.chip.s{color:var(--sig);background:var(--sig-bg);border-color:var(--sig)}
section{margin-top:40px}
.sheet{margin-top:12px;background:var(--sheet);border:1px solid var(--line);border-radius:8px;overflow-x:auto}
.sheet svg{display:block;width:100%;height:auto}
.notes{margin:12px 0 0;padding-left:20px;max-width:80ch;font-size:14px}.notes li{margin:3px 0}
.sch .w,.sch .w2{stroke:var(--ink);stroke-width:1.3;fill:none}.sch .w2{stroke-width:2.4}
.sch .nc{stroke:var(--muted);stroke-width:1.2}
.sch .body{fill:var(--part);stroke:var(--ink);stroke-width:1.4}.sch .cbody{fill:var(--part);stroke:var(--ink);stroke-width:1.4;stroke-dasharray:5 3}
.sch .sym{fill:var(--part);stroke:var(--ink);stroke-width:1.3}
.sch text{font-family:var(--mono);fill:var(--ink)}
.sch .ref{font:600 12px var(--sans);fill:var(--ink)}.sch .val{font:11px var(--mono);fill:var(--muted)}
.sch .pn{font-size:10px;fill:var(--muted)}.sch .pname{font-size:11px}
.sch .tag-p{fill:var(--pwr-bg);stroke:var(--pwr);stroke-width:1}.sch .tag-s{fill:var(--sig-bg);stroke:var(--sig);stroke-width:1}
.sch .nt{font-size:10.5px;font-weight:500}.sch .tag-p-t{fill:var(--pwr)}.sch .tag-s-t{fill:var(--sig)}
.sch .tb rect{fill:none;stroke:var(--line)}.sch .tbt{font:500 11px var(--sans);fill:var(--muted)}.sch .tbn{font:600 12px var(--mono);fill:var(--ink)}
.tbl{overflow-x:auto;margin-top:12px;border:1px solid var(--line);border-radius:8px;background:var(--sheet)}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600;background:var(--part);position:sticky;top:0}
td.m,th.m{font-family:var(--mono);font-size:12.5px}td.n{font-variant-numeric:tabular-nums;text-align:right}
tr:last-child td{border-bottom:0}
code{font-family:var(--mono);font-size:.92em}
a:focus-visible{outline:2px solid var(--sig);outline-offset:2px}
"""


def page(nets):
    total = len(SHEETS)
    toc = ' '.join(f'<a href="#{sh["key"]}">{i + 1}. {E(sh["title"].split(":")[0])}</a>' for i, sh in enumerate(SHEETS))
    secs = []
    for i, sh in enumerate(SHEETS):
        notes = ''.join(f'<li>{n}</li>' for n in sh['notes'])
        secs.append(f'<section id="{sh["key"]}"><div class="eyebrow">Trang {i + 1}/{total}</div>'
                    f'<h2>{E(sh["title"])}</h2><p class="lead">{sh["intro"]}</p>'
                    f'<div class="sheet">{render(sh, i + 1, total)}</div><ul class="notes">{notes}</ul></section>')
    rows = ''.join(
        f'<tr><td class="m">{E(n)}</td><td class="n">{len(m)}</td><td class="m">{E(" ".join(sorted(m)))}</td></tr>'
        for n, m in sorted(nets.items(), key=lambda kv: (kv[0] != 'GND', kv[0] not in POWER, kv[0])))
    bom = collections.OrderedDict()
    for sh in SHEETS:
        for p in sh['parts']:
            k = (p['value'], p.get('fp', ''))
            bom.setdefault(k, {'refs': [], 'note': p.get('note', '')})['refs'].append(p['ref'])
    brows = ''.join(
        f'<tr><td>{E(v)}</td><td class="m">{E(fp)}</td><td class="n">{len(d["refs"])}</td>'
        f'<td class="m">{E(", ".join(d["refs"]))}</td><td>{E(d["note"])}</td></tr>'
        for (v, fp), d in bom.items())
    nparts = sum(len(sh['parts']) for sh in SHEETS)
    return f"""<meta charset="utf-8">
<title>Mạch XiaoZhi Car rev2</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>{CSS}</style>
<div class="wrap">
<div class="eyebrow">Sơ đồ nguyên lý · bản thiết kế đề xuất</div>
<h1>Board mở rộng ESP32-S3 rev2 cho XiaoZhi Car V3</h1>
<p class="lead">{total} trang sơ đồ, {nparts} linh kiện và cụm, {len(nets)} net. Nối dây bằng nhãn net: hai chân cùng tên net là nối với nhau.
Sơ đồ, netlist và BOM bên dưới sinh từ cùng một danh sách linh kiện (<code>sim/tools/schematic_rev2.py</code>), và script từ chối chạy
nếu có net chỉ một đầu hoặc chân bị khai hai lần.</p>
<div class="status">Chưa nhập vào EDA và chưa kiểm tra bằng ERC/DRC. Linh kiện ghi "ví dụ" cần đối chiếu datasheet và tồn kho LCSC trước khi vẽ PCB.</div>
<div class="legend"><span><span class="chip p">5V_PWR</span> net nguồn</span><span><span class="chip s">M1_IN1</span> net tín hiệu</span>
<span>⏚ GND</span><span>✕ không nối</span><span>Viền nét đứt: đầu cắm</span></div>
<nav class="toc">{toc} <a href="#netlist">Netlist</a> <a href="#bom">BOM</a></nav>
{''.join(secs)}
<section id="netlist"><div class="eyebrow">Tổng hợp</div><h2>Netlist</h2>
<p class="lead">Mỗi net và các chân nối vào nó (ký hiệu.chân). Dùng để đối chiếu khi vẽ lại trong EasyEDA.</p>
<div class="tbl"><table><thead><tr><th>Net</th><th class="n">Số chân</th><th>Chân</th></tr></thead><tbody>{rows}</tbody></table></div></section>
<section id="bom"><div class="eyebrow">Tổng hợp</div><h2>BOM</h2>
<p class="lead">Gom theo giá trị và footprint. Tụ 22 µF ghi 25 V ở đầu vào (pin tới 12 V) và 10 V ở đầu ra 5 V.</p>
<div class="tbl"><table><thead><tr><th>Giá trị</th><th>Footprint</th><th class="n">SL</th><th>Ký hiệu</th><th>Ghi chú</th></tr></thead>
<tbody>{brows}</tbody></table></div></section>
</div>
"""


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    nets = check()
    out = page(nets)
    open(sys.argv[1], 'w', encoding='utf-8', newline='\n').write(out)
    print('ok', len(SHEETS), 'sheets', sum(len(s['parts']) for s in SHEETS), 'parts', len(nets), 'nets')
