# XiaoZhi Car V3 (小智小车 V3)

Voice-controlled three-wheel car with a BB turret, built on a single ESP32-S3
DevKit plugged into the V3 expansion board.

- Expansion board: <https://oshwhub.com/swanzhou/s3-kuo-zhan-dian-ji-qu-dong>
- 3D models: <https://makerworld.com.cn/zh/models/1254861-xiao-zhi-xiao-che>

Unlike the original prebuilt `xiaozhicar.bin`, this board moves the movement
logic into firmware. The LLM calls high-level tools (`self.car.move`) instead of
composing single-wheel commands from a role prompt.

## Build

```bash
python scripts/build.py xiaozhi-car                       # ST7789 240x320 (default)
python scripts/build.py xiaozhi-car --name xiaozhi-car-ili9341  # ILI9341 240x320
python scripts/build.py xiaozhi-car --name xiaozhi-car-rev2           # expansion board rev2
python scripts/build.py xiaozhi-car --name xiaozhi-car-rev2-ili9341   # rev2 + ILI9341
```

Only flash a `rev2` build onto an expansion board rev2
(`CONFIG_XIAOZHI_CAR_REV2`). On the original board GPIO1, 38 and 39 are free
header pins, so a rev2 build reads noise as battery level.

Default flash layout is 16 MB. Non-IPS panels can be selected in `menuconfig`
under `LCD Type` (`ST7789 240*320, Non-IPS` / `ILI9341 240*320, Non-IPS`).

## Pin map

| Function | GPIO |
| --- | --- |
| INMP441 WS / SCK / SD | 4 / 5 / 6 |
| MAX98357A DIN / BCLK / LRC | 7 / 15 / 16 |
| LCD SCL / SDA / RES / DC / CS / BLK | 21 / 47 / 45 / 40 / 41 / 42 |
| Left wheel motor (PWM / DIR) | 17 / 18 |
| Right wheel motor (PWM / DIR) | 3 / 8 |
| Rear wheel motor (PWM / DIR) | 9 / 10 |
| BB launcher motor (PWM / DIR) | 11 / 12 |
| Yaw servo / pitch servo / hatch servo | 13 / 14 / 2 |
| BOOT button | 0 |

The audio and display wiring match `bread-compact-wifi-lcd`. GPIO3 is an
ESP32-S3 strapping pin; it is harmless unless the JTAG-source eFuse has been
burned.

### Expansion board rev2 additions

| Function | GPIO | Behaviour |
| --- | --- | --- |
| Battery sense (2S via 100k / 22k) | 1 (ADC1_CH0) | `GetBatteryLevel()` and battery percent in `self.car.get_status`. At 5 % the car stops and refuses to drive or fire until the level is back at 10 %. |
| MAX98357A SD (amplifier on) | 39 | High while audio output is enabled, low otherwise |
| DRV8833 nFAULT (both drivers, open drain) | 38 | Low stops all motors; drive and fire are refused while it stays low |

The hardware design notes for rev2 are in
`sim/guide/thiet-ke-board-mo-rong-rev2.md`.

## MCP tools

| Tool | Purpose |
| --- | --- |
| `self.car.move` | `forward` / `backward` / `turn_left` / `turn_right`, speed 30-100 %, auto-stop after `duration_ms` (default 3 s, max 10 s) |
| `self.car.drive_wheels` | Advanced per-wheel control, -100..100 % each |
| `self.car.stop` | Stop wheels and launcher |
| `self.car.turret.set_hatch` | Open or close the turret (closing re-centers it first) |
| `self.car.turret.aim` | Yaw/pitch offset from center, clamped to `CAR_*_MIN/MAX` in `config.h` |
| `self.car.turret.fire` | One shot, only while armed, hatch open, 2 s cooldown |
| `self.car.get_status` | Moving, remaining time, turret angles, hatch and arm state |
| `self.car.set_motor_direction` | Flip a wheel's direction; saved in NVS |

You no longer need the movement rules in the agent role prompt. Remove them
so they do not conflict with `self.car.move`.

## Safety and behaviour

- **Launcher interlock:** double-click BOOT to arm the launcher for 60 seconds.
  The screen shows a notice. Double-click again to disarm. Voice alone cannot
  fire an unarmed car.
- **Emergency stop:** a single BOOT click stops all motors before toggling chat.
- **Auto-stop:** every drive command has a time limit (max 10 s). Motors also
  stop when a new conversation starts from idle, and on OTA upgrade or Wi-Fi
  configuration.
- **Soft start:** wheel speed ramps up over about 200 ms to reduce inrush
  current and brownout resets.
- **Quiet PWM:** motors are driven at 20 kHz, above the audible range.

## Calibration

The defaults reproduce the V3 guide, where forward means the left and right
motors run in reverse. If a wheel turns the wrong way, say for example "the
left wheel is reversed". The assistant calls `self.car.set_motor_direction`,
and the setting is stored in NVS namespace `car` (`inv_left`, `inv_right`,
`inv_rear`).

When fitting the turret, power the car first so the servos move to their reset
positions: yaw 90 deg, pitch 90 deg, hatch closed 90 deg (open is 0 deg).

## Hardware notes

- Power the motors from a supply that can deliver their stall current, and
  keep the motor supply decoupled from the ESP32 3.3 V rail. Motor noise and
  voltage dips are the most common causes of resets and poor wake-word
  detection.
- LEDC usage: channel 0 / timer 0 backlight, channels 1-3 servos (timer 1,
  50 Hz), channels 4-7 motors (timer 2, 20 kHz). All eight LEDC channels are
  used.
