# XiaoZhi Car V3 simulator

An interactive 3D simulator of the 小智小车 V3, built with the
[teardown](https://github.com/elvarofficial/teardown) Claude Code skill. It is a
**digital twin of `main/boards/xiaozhi-car`**: `xiaozhi-car-v3/firmware.js` is a
line-for-line port of `car_controller.cc`, so the LEDC duties, GPIO levels,
speed ramp, auto-stop, arming window and cooldown on screen behave exactly like
the firmware.

## What is in it

| File | Job |
| --- | --- |
| `xiaozhi-car-v3/firmware.js` | Firmware twin (20 ms control tick, MCP tools, BOOT button) and kiwi-drive kinematics |
| `xiaozhi-car-v3/v3-print.js` | Generated: the printed parts from `V3版本.3mf`, already in the assembled car frame |
| `xiaozhi-car-v3/model.js` | Assembles the printed parts into moving groups; builds the bought parts (omni wheels, SG90 servos, electronics) |
| `xiaozhi-car-v3/stage.js` | Studio, floor grid, shadows, path ribbon, velocity arrows, BBs |
| `xiaozhi-car-v3/console.js` | 1600×900 overlay: MCP log and buttons, LEDC/GPIO table, kiwi diagram, safety panel, chart |
| `xiaozhi-car-v3/tour.js` | Auto tour: a Vietnamese voice session turned into MCP calls |
| `xiaozhi-car-v3/live.js` | Real-time page glue |
| `tools/mf_parse.py`, `tools/mf_export.py` | 3MF → `v3-print.js` pipeline (standard-library Python) |

## Build

```bash
git clone --depth 1 https://github.com/elvarofficial/teardown.git ../teardown
cd ../teardown && npm install && cd -
TEARDOWN_OUT=sim/teardown-out node ../teardown/sims/build.mjs sim/xiaozhi-car-v3
```

Output: `sim/teardown-out/dist/xiaozhi-car-v3.html`, one offline file of about
1.8 MB. Open it in a browser. Click the page to take over from the tour.
Keyboard: arrows drive, space stops, `o`/`c` hatch, `f` fire, `b` arms
(BOOT double-click), `w` wake word, `1`–`5` views, `x` x-ray, `l` labels,
`t` trail, `v` vectors.

## Regenerating the printed parts

```bash
mkdir -p /tmp/v3 && cd /tmp/v3 && unzip -o "path/to/V3版本.3mf" -d x
python -I sim/tools/mf_parse.py /tmp/v3/x --dump /tmp/v3/parts.json
python -I sim/tools/mf_export.py /tmp/v3/parts.json sim/xiaozhi-car-v3/v3-print.js
```

The export script places each part using Bambu Studio's `source_offset`, which
holds the part's position in the designer's CAD assembly. The exceptions are
the base cover (`齐护上盖`, `实体718`), the side plate and the `01` logo: each
of these was exported in its own frame, so the script places it explicitly.
Meshes are simplified by vertex clustering.

## What comes from where

- **From the print file:** base cover, bevel ring gear and pinion, yaw bracket,
  parallel pitch links, head shell, screen frame, bezel, magazine, side plate,
  slats, `01` logo, pop-up launcher carriage, horns and fin.
- **Built from code:** the three 60 mm omni wheels, the lime chassis skirt (V2
  part, not in this file), the SG90 servos, gear motors, ESP32-S3 board and
  battery.
- **Assumed:**
  - The servo positions are read off the brackets they sit in.
  - The lid hinge sits on the carriage's back-top edge and opens 24°.
  - The motor top speed is 160 rpm.
  - BBs leave the barrel at 6 m/s.
  - The battery is drawn but not specified in the guide.
