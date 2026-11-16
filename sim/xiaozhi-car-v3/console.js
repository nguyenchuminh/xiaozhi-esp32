// The console, laid out at 1600 x 900: the voice/MCP log and the tool buttons on the left, the firmware's LEDC/GPIO
// table, the kiwi-drive diagram and the safety interlocks on the right, views, display toggles and the wheel-command
// chart along the bottom, labels with leaders into the car. update(s) redraws every live part from the frame's state.
import {GEO, P, PINS, motorPins, servoPulse} from './firmware.js';

export const C = {ink: '#1f2230', mute: '#8a90a0', faint: '#d3d7e0', line: '#e1e4eb', panel: 'rgba(250,251,253,.95)', or: '#ff5a1f', green: '#18a66a', blue: '#3f6fd8', purple: '#7a5ff0'};
export const WHEEL_COL = [C.purple, C.green, C.blue];
export const VIEWS = ['hero', 'front', 'top', 'turret', 'chassis'];
export const VIEW_LABEL = {hero: 'HERO', front: 'FRONT', top: 'TOP', turret: 'TURRET', chassis: 'CHASSIS'};
export const DISPLAY = ['labels', 'xray', 'trail', 'vectors', 'orbit'];
export const DISPLAY_LABEL = {labels: 'LABELS', xray: 'X-RAY', trail: 'TRAIL', vectors: 'VECTORS', orbit: 'ORBIT'};
const STATE_COL = {idle: C.mute, connecting: C.blue, listening: C.green, speaking: C.purple};

const CSS = `
#app{font-family:Inter,system-ui,sans-serif;color:${C.ink};-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
.ui{position:absolute;inset:0;pointer-events:none}
.mo{font-family:'JetBrains Mono',ui-monospace,monospace}
.cp{position:absolute;background:${C.panel};border:1px solid ${C.line};border-radius:6px;box-shadow:0 2px 10px rgba(40,50,80,.06)}
.ph{position:absolute;display:flex;align-items:center;gap:9px;font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:1.8px}
.ph i{display:block;width:3px;height:13px;background:${C.or}}
.pn{position:absolute;font:500 9.5px 'JetBrains Mono',monospace;color:${C.mute};letter-spacing:1px}
.sm{position:absolute;font:500 9px 'JetBrains Mono',monospace;letter-spacing:1.5px;color:${C.mute};text-transform:uppercase;white-space:nowrap}
.bt{position:absolute;height:26px;display:flex;align-items:center;justify-content:center;gap:6px;border:1px solid ${C.faint};border-radius:4px;background:#fff;font:700 9.6px 'JetBrains Mono',monospace;letter-spacing:1.2px;color:${C.ink};white-space:nowrap;pointer-events:auto;cursor:pointer;user-select:none}
.bt:hover{background:#f4f6fa}
.bt.on{background:${C.ink};color:#fff;border-color:${C.ink}}
.bt.hot{border-color:${C.or};color:${C.or}}
.bt.fire{background:${C.or};border-color:${C.or};color:#fff}
.bt.fire.off{background:#fff;color:${C.mute};border-color:${C.faint}}
.rd{position:absolute;font:600 11px 'JetBrains Mono',monospace;text-align:right;white-space:nowrap}
.tr{position:absolute;height:4px;background:#e8ebf1;border-radius:2px;overflow:hidden}
.tr b{position:absolute;top:0;bottom:0;border-radius:2px}
.log{position:absolute;left:38px;width:292px;font:500 9.2px/1.5 'JetBrains Mono',monospace;color:#4a5060;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.say{position:absolute;left:38px;width:292px;font:500 12.5px/1.35 Inter,'Segoe UI',system-ui,sans-serif;color:${C.ink}}
.hit{position:absolute;pointer-events:auto;cursor:ew-resize}
.cur{position:absolute;left:0;top:0;z-index:50;filter:drop-shadow(0 1px 2px rgba(0,0,0,.3))}
.ring{position:absolute;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:1.5px solid ${C.or};opacity:0;z-index:49}
.lab{position:absolute;padding:3px 7px;border-radius:3px;background:rgba(255,255,255,.94);border:1px solid ${C.line};font:700 9px 'JetBrains Mono',monospace;letter-spacing:1px;white-space:nowrap}
.lab span{display:block;font-weight:500;color:${C.mute};font-size:8px;margin-top:1px}
`;
const el = (h) => {
  const d = document.createElement('div');
  d.innerHTML = h.trim();
  return d.firstElementChild;
};
const NS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[c]);

export function createConsole(app) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const ui = el(`<div class="ui"></div>`);
  app.appendChild(ui);
  const add = (h) => {
    const n = el(h);
    ui.appendChild(n);
    return n;
  };
  const panel = (x, y, w, h, title, n) => {
    add(`<div class="cp" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"></div>`);
    add(`<div class="ph" style="left:${x + 14}px;top:${y + 13}px"><i></i>${title}</div>`);
    add(`<div class="pn" style="right:${1600 - x - w + 14}px;top:${y + 15}px">${n}</div>`);
  };
  const btn = {};
  const spots = {};
  const button = (id, x, y, w, label, cls = '') => {
    btn[id] = add(`<div class="bt ${cls}" style="left:${x}px;top:${y}px;width:${w}px">${label}</div>`);
    spots[id] = [x + w / 2, y + 13];
    return btn[id];
  };
  const bar = (x, y, w) => {
    const t = add(`<div class="tr" style="left:${x}px;top:${y}px;width:${w}px"><b></b></div>`);
    const b = t.firstChild;
    return (k0, k1, col) => {
      b.style.left = `${Math.max(0, Math.min(k0, k1)) * 100}%`;
      b.style.width = `${Math.abs(k1 - k0) * 100}%`;
      b.style.background = col;
    };
  };

  // ------------------------------------------------------------ header
  add(`<div style="position:absolute;left:0;top:0;width:150px;height:92px;background:${C.purple}"></div>`);
  add(`<div style="position:absolute;left:26px;top:22px;color:#fff;font:800 40px/1 Inter;letter-spacing:-1px">V3</div>`);
  add(`<div class="mo" style="position:absolute;left:28px;top:66px;color:#d9d0ff;font-size:9px;letter-spacing:2.4px">小智小车</div>`);
  add(`<div class="sm" style="left:172px;top:20px;letter-spacing:2.4px">XIAOZHI AI · ESP32-S3 · VOICE ROVER</div>`);
  add(`<div style="position:absolute;left:171px;top:35px;font-size:33px;font-weight:700;letter-spacing:-.6px;line-height:1">XiaoZhi Car V3 <span style="color:${C.or};font-weight:400">/</span></div>`);
  add(`<div class="mo" style="position:absolute;left:172px;top:75px;font-size:11px;letter-spacing:2px;color:#5d6375">KIWI DRIVE · BB TURRET · FIRMWARE TWIN OF main/boards/xiaozhi-car</div>`);
  add(`<div class="sm" style="left:1136px;top:28px;line-height:15px;letter-spacing:2px;text-align:right;right:24px;left:auto">3 OMNI WHEELS · 4 MOTORS · 3 SERVOS<br>8 MCP TOOLS · 8/8 LEDC CHANNELS<br><span style="color:${C.or}">EVERY NUMBER FROM car_controller.cc</span></div>`);

  // ------------------------------------------------------------ 01 voice + MCP log
  panel(24, 106, 320, 300, 'VOICE · MCP', '01');
  const stDot = add(`<div style="position:absolute;left:38px;top:148px;width:10px;height:10px;border-radius:50%"></div>`);
  const stName = add(`<div class="mo" style="position:absolute;left:56px;top:144px;font-size:13px;font-weight:700;letter-spacing:1.5px"></div>`);
  add(`<div class="sm" style="right:1270px;top:147px;left:auto">DEVICE STATE</div>`);
  add(`<div style="position:absolute;left:38px;top:170px;width:292px;height:1px;background:${C.line}"></div>`);
  add(`<div class="sm" style="left:38px;top:180px">USER</div>`);
  const sayU = add(`<div class="say" style="top:194px"></div>`);
  add(`<div class="sm" style="left:38px;top:228px;color:${C.purple}">XIAOZHI</div>`);
  const sayA = add(`<div class="say" style="top:242px;color:#4b3aa8"></div>`);
  add(`<div style="position:absolute;left:38px;top:278px;width:292px;height:1px;background:${C.line}"></div>`);
  add(`<div class="sm" style="left:38px;top:287px">TOOLS/CALL · JSON-RPC</div>`);
  const logRows = Array.from({length: 6}, (_, i) => add(`<div class="log" style="top:${304 + i * 16}px"></div>`));

  // ------------------------------------------------------------ 02 tools
  panel(24, 418, 320, 458, 'MCP TOOLS', '02');
  add(`<div class="sm" style="left:38px;top:452px">self.car.move</div>`);
  button('forward', 38, 468, 142, '▲ FORWARD');
  button('backward', 188, 468, 142, '▼ BACKWARD');
  button('turn_left', 38, 500, 142, '↺ TURN LEFT');
  button('turn_right', 188, 500, 142, 'TURN RIGHT ↻');
  button('stop', 38, 532, 292, '■ STOP · self.car.stop', 'hot');
  const sliderRow = (y, name) => {
    add(`<div class="sm" style="left:38px;top:${y - 5}px">${name}</div>`);
    add(`<div style="position:absolute;left:104px;top:${y - 1}px;width:170px;height:3px;border-radius:2px;background:#e3e6ed"></div>`);
    const fill = add(`<div style="position:absolute;left:104px;top:${y - 1}px;height:3px;border-radius:2px;background:${C.ink}"></div>`);
    const knob = add(`<div style="position:absolute;top:${y - 6}px;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:#fff;border:2px solid ${C.ink}"></div>`);
    const val = add(`<div class="rd" style="right:${1600 - 330}px;top:${y - 7}px"></div>`);
    return (k, txt) => {
      fill.style.width = `${k * 170}px`;
      knob.style.left = `${104 + k * 170}px`;
      val.textContent = txt;
    };
  };
  const speedSl = sliderRow(578, 'SPEED');
  const timeSl = sliderRow(604, 'TIME');
  const SL = {speed: {x: 104, w: 170, y: 578}, time: {x: 104, w: 170, y: 604}};
  spots.speed = [104 + 85, 578];
  spots.time = [104 + 85, 604];
  add(`<div class="sm" style="left:38px;top:626px">self.car.turret.*</div>`);
  button('open', 38, 642, 142, 'OPEN HATCH');
  button('close', 188, 642, 142, 'CLOSE HATCH');
  button('aimL', 38, 674, 52, '◀');
  button('aimR', 98, 674, 52, '▶');
  button('aimU', 158, 674, 52, '▲');
  button('aimD', 218, 674, 52, '▼');
  button('aimC', 278, 674, 52, '◎');
  button('fire', 38, 706, 292, '✱ FIRE · self.car.turret.fire', 'fire');
  add(`<div class="sm" style="left:38px;top:744px">BOOT BUTTON · DEVICE STATE</div>`);
  button('boot1', 38, 760, 142, 'BOOT ×1 · STOP');
  button('boot2', 188, 760, 142, 'BOOT ×2 · ARM');
  button('wake', 38, 792, 142, '◉ WAKE WORD');
  button('idle', 188, 792, 142, 'END CHAT · IDLE');
  button('flip', 38, 824, 142, '⇄ FLIP L WHEEL');
  button('status', 188, 824, 142, 'GET STATUS');

  // ------------------------------------------------------------ 03 LEDC / GPIO
  panel(1256, 106, 320, 272, 'LEDC · GPIO', '03');
  add(`<div class="sm" style="left:1270px;top:140px">CH</div><div class="sm" style="left:1298px;top:140px">OUTPUT</div><div class="sm" style="left:1378px;top:140px">GPIO</div><div class="sm" style="right:38px;left:auto;top:140px">VALUE</div>`);
  const ROWS = [
    ['left', 'LEFT WHEEL'],
    ['right', 'RIGHT WHEEL'],
    ['rear', 'REAR WHEEL'],
    ['fire', 'LAUNCHER'],
    ['yaw', 'YAW SERVO'],
    ['pitch', 'PITCH SERVO'],
    ['hatch', 'HATCH SERVO'],
  ];
  const ledc = ROWS.map(([k, name], i) => {
    const y = 158 + i * 28;
    const p = PINS[k];
    add(`<div class="mo" style="position:absolute;left:1270px;top:${y}px;font-size:10px;font-weight:700;color:${C.mute}">${p.ch}</div>`);
    add(`<div class="mo" style="position:absolute;left:1298px;top:${y}px;font-size:10px;font-weight:700">${name}</div>`);
    add(`<div class="mo" style="position:absolute;left:1378px;top:${y}px;font-size:10px;color:#5d6375">${p.a !== undefined ? `${p.a}/${p.b}` : p.pin}</div>`);
    const b = bar(1298, y + 15, 152);
    const dir = p.a !== undefined ? add(`<div class="mo" style="position:absolute;left:1458px;top:${y + 9}px;font-size:8.5px;font-weight:700;letter-spacing:.5px"></div>`) : null;
    const v = add(`<div class="rd" style="right:38px;top:${y}px;font-size:10.5px"></div>`);
    return {k, b, v, dir};
  });
  add(`<div class="sm" style="left:1270px;top:356px;letter-spacing:1px">T2 20 kHz 10-BIT · T1 50 Hz 13-BIT · CH0 BACKLIGHT</div>`);

  // ------------------------------------------------------------ 04 kiwi drive
  panel(1256, 390, 320, 250, 'KIWI DRIVE', '04');
  const kiwi = add(`<svg style="position:absolute;left:1268px;top:420px" width="136" height="136" viewBox="-68 -68 136 136"></svg>`);
  const kv = {};
  [['speed', 'SPEED', 'm/s'], ['yawrate', 'YAW RATE', '°/s'], ['heading', 'HEADING', '°'], ['odo', 'ODOMETER', 'm']].forEach(([k, n, u], i) => {
    const y = 428 + i * 30;
    add(`<div class="sm" style="left:1418px;top:${y}px">${n}</div>`);
    kv[k] = add(`<div class="rd" style="right:38px;top:${y + 11}px;font-size:14px"></div>`);
    add(`<div class="sm" style="left:1418px;top:${y + 15}px;font-size:8px;letter-spacing:1px">${u}</div>`);
  });
  const rpm = ['L', 'R', 'B'].map((n, i) => {
    const y = 572 + i * 20;
    add(`<div class="mo" style="position:absolute;left:1270px;top:${y - 5}px;font-size:10px;font-weight:700;color:${WHEEL_COL[i]}">${n}</div>`);
    add(`<div style="position:absolute;left:1365px;top:${y - 4}px;width:1px;height:12px;background:${C.faint}"></div>`);
    const b = bar(1288, y, 154);
    const v = add(`<div class="rd" style="right:38px;top:${y - 6}px;font-size:10.5px"></div>`);
    return {b, v};
  });
  add(`<div class="sm" style="left:1288px;top:620px;letter-spacing:1px">MOTOR RPM · N20 6 V ${GEO.rpmMax} RPM AT 100 %</div>`);

  // ------------------------------------------------------------ 05 safety
  panel(1256, 652, 320, 224, 'SAFETY INTERLOCKS', '05');
  const armChip = add(`<div class="mo" style="position:absolute;left:1270px;top:688px;padding:4px 9px;border-radius:3px;font-size:11px;font-weight:700;letter-spacing:1.5px"></div>`);
  const armTxt = add(`<div class="rd" style="right:38px;top:691px"></div>`);
  const armBar = bar(1270, 718, 292);
  const sRows = [['COOLDOWN', 734], ['DRIVE TIMER', 766], ['HATCH', 798]].map(([n, y]) => {
    add(`<div class="sm" style="left:1270px;top:${y}px">${n}</div>`);
    const v = add(`<div class="rd" style="right:38px;top:${y - 2}px"></div>`);
    const b = bar(1270, y + 16, 292);
    return {v, b};
  });
  add(`<div class="mo" style="position:absolute;left:1270px;top:832px;width:292px;font-size:8.6px;line-height:1.55;color:#5d6375">BOOT×2 ARMS 60 s · 2 s BETWEEN SHOTS · 10 s MAX DRIVE · NEW CONVERSATION STOPS THE WHEELS</div>`);

  // ------------------------------------------------------------ views, display, chart
  let x = 360;
  add(`<div class="sm" style="left:${x}px;top:712px">VIEW</div>`);
  for (const v of VIEWS) {
    const w = VIEW_LABEL[v].length * 7.4 + 22;
    button(v, x, 726, w, VIEW_LABEL[v]);
    x += w + 5;
  }
  x += 18;
  add(`<div class="sm" style="left:${x}px;top:712px">DISPLAY</div>`);
  for (const k of DISPLAY) {
    const w = DISPLAY_LABEL[k].length * 7.4 + 22;
    button(k, x, 726, w, DISPLAY_LABEL[k]);
    x += w + 5;
  }
  add(`<div class="cp" style="left:360px;top:764px;width:880px;height:112px"></div>`);
  add(`<div class="ph" style="left:374px;top:775px"><i></i>WHEEL COMMAND · CarMotor::speed() · LAST 8 S</div>`);
  add(`<div class="sm" style="right:374px;left:auto;top:778px"><span style="color:${WHEEL_COL[0]}">■ LEFT</span>&nbsp; <span style="color:${WHEEL_COL[1]}">■ RIGHT</span>&nbsp; <span style="color:${WHEEL_COL[2]}">■ REAR</span>&nbsp; <span style="color:${C.or}">■ LAUNCHER</span></div>`);
  const chart = add(`<canvas width="1704" height="152" style="position:absolute;left:372px;top:796px;width:852px;height:76px"></canvas>`);
  const cx = chart.getContext('2d');

  // ------------------------------------------------------------ labels, cursor
  const labSvg = add(`<svg style="position:absolute;left:0;top:0" width="1600" height="900"></svg>`);
  const labs = {};
  const cur = add(`<svg class="cur" width="22" height="26" viewBox="0 0 22 26"><path d="M2 2l16 11-7 1.5L15 23l-3.4 1.6L7.6 16 2 20z" fill="#fff" stroke="${C.ink}" stroke-width="1.6" stroke-linejoin="round"/></svg>`);
  const ring = add(`<div class="ring"></div>`);

  const kiwiDraw = (s) => {
    let h = `<circle r="${(GEO.baseR / GEO.contactR) * 52}" fill="#f1eefe" stroke="${C.purple}" stroke-width="1.4"/>`;
    h += `<path d="M0 -40 l5 9 h-10z" fill="${C.purple}" opacity=".5"/>`;
    GEO.phi.forEach((f, i) => {
      const px = -Math.sin(f) * 52;
      const py = -Math.cos(f) * 52;
      const ang = (-f * 180) / Math.PI;
      h += `<g transform="translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${ang.toFixed(1)})"><rect x="-10" y="-4" width="20" height="8" rx="2" fill="${WHEEL_COL[i]}"/></g>`;
      const sv = s.wheelS[i];
      if (Math.abs(sv) > 1e-3) {
        // CCW tangent in screen space (x right = car right, y down = car back): t = (-cos f, sin f)
        const L = Math.min(30, Math.abs(sv) * 60) * Math.sign(sv);
        const ex = px - Math.cos(f) * L;
        const ey = py + Math.sin(f) * L;
        h += `<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="${C.or}" stroke-width="2.2" marker-end="url(#ah)"/>`;
      }
    });
    const {vx, vz, w} = s.twist;
    const v = Math.hypot(vx, vz);
    if (v > 1e-3) {
      const L = Math.min(40, v * 70);
      h += `<line x1="0" y1="0" x2="${((-vx / v) * L).toFixed(1)}" y2="${((-vz / v) * L).toFixed(1)}" stroke="${C.blue}" stroke-width="2.6" marker-end="url(#ab)"/>`;
    }
    if (Math.abs(w) > 0.05) {
      const a = Math.min(Math.PI * 1.2, Math.abs(w) * 0.4);
      const r = 22;
      const sgn = w > 0 ? -1 : 1;
      const a0 = -Math.PI / 2;
      const a1 = a0 + sgn * a;
      h += `<path d="M${(r * Math.cos(a0)).toFixed(1)} ${(r * Math.sin(a0)).toFixed(1)} A${r} ${r} 0 ${a > Math.PI ? 1 : 0} ${sgn > 0 ? 1 : 0} ${(r * Math.cos(a1)).toFixed(1)} ${(r * Math.sin(a1)).toFixed(1)}" fill="none" stroke="${C.blue}" stroke-width="2" marker-end="url(#ab)"/>`;
    }
    h += `<circle r="3" fill="${C.ink}"/>`;
    kiwi.innerHTML = `<defs><marker id="ah" viewBox="0 0 6 6" refX="4" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L6 3L0 6z" fill="${C.or}"/></marker><marker id="ab" viewBox="0 0 6 6" refX="4" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L6 3L0 6z" fill="${C.blue}"/></marker></defs>${h}`;
  };

  const drawChart = (hist, fw) => {
    const W = 1704;
    const H = 152;
    cx.clearRect(0, 0, W, H);
    const yOf = (v) => H / 2 - (v / 100) * (H / 2 - 10);
    cx.strokeStyle = C.line;
    cx.lineWidth = 2;
    for (const v of [-100, 0, 100]) {
      cx.beginPath();
      cx.moveTo(0, yOf(v));
      cx.lineTo(W, yOf(v));
      cx.stroke();
    }
    cx.fillStyle = C.mute;
    cx.font = '500 17px JetBrains Mono';
    cx.fillText('+100', 4, yOf(100) + 18);
    cx.fillText('-100', 4, yOf(-100) - 6);
    const n = hist.length;
    if (!n) return;
    const N = 400;
    const xOf = (i) => W - ((n - 1 - i) / (N - 1)) * W;
    cx.fillStyle = 'rgba(255,90,31,.16)';
    for (let i = 0; i < n; i++) if (hist[i][3]) cx.fillRect(xOf(i), 0, W / N + 1, H);
    for (let k = 0; k < 3; k++) {
      cx.strokeStyle = WHEEL_COL[k];
      cx.lineWidth = 3.4;
      cx.beginPath();
      for (let i = 0; i < n; i++) {
        const y = yOf(hist[i][k]) + (k - 1) * 2;
        if (i) cx.lineTo(xOf(i), y);
        else cx.moveTo(xOf(i), y);
      }
      cx.stroke();
    }
    void fw;
  };

  let lastKiwi = '';
  let lastLog = '';
  const update = (s) => {
    const {fw, ch} = s;
    // 01
    stDot.style.background = STATE_COL[s.state] || C.mute;
    stName.textContent = s.state.toUpperCase();
    stName.style.color = STATE_COL[s.state] || C.ink;
    if (sayU.textContent !== s.sayUser) sayU.textContent = s.sayUser;
    if (sayA.textContent !== s.sayBot) sayA.textContent = s.sayBot;
    const lg = s.log.slice(-6);
    const key = lg.map((r) => r.html).join('|');
    if (key !== lastLog) {
      lastLog = key;
      logRows.forEach((r, i) => (r.innerHTML = lg[i] ? lg[i].html : ''));
    }
    // 02
    speedSl((s.speed - 30) / 70, `${s.speed} %`);
    timeSl((s.time - 0.2) / 9.8, `${s.time.toFixed(1)} s`);
    const canFire = fw.isArmed() && fw.isHatchOpen();
    btn.fire.classList.toggle('off', !canFire);
    btn.open.classList.toggle('on', fw.hatchOpenTarget);
    btn.close.classList.toggle('on', !fw.hatchOpenTarget);
    btn.wake.classList.toggle('on', s.state !== 'idle');
    btn.idle.classList.toggle('on', s.state === 'idle');
    // 03
    for (const r of ledc) {
      if (r.k === 'left' || r.k === 'right' || r.k === 'rear' || r.k === 'fire') {
        const sp = r.k === 'fire' ? fw.fireSpeed : fw.speeds[['left', 'right', 'rear'].indexOf(r.k)];
        const {duty, b} = motorPins(sp);
        const k = duty / P.motorDutyMax;
        r.b(0, k, sp === 0 ? C.faint : b ? C.blue : C.or);
        r.v.textContent = `${duty}/1023`;
        r.v.style.color = sp === 0 ? C.mute : C.ink;
        r.dir.textContent = sp === 0 ? 'COAST' : b ? 'B=1 REV' : 'B=0 FWD';
        r.dir.style.color = sp === 0 ? C.mute : b ? C.blue : C.or;
      } else {
        const a = fw[r.k];
        const {us} = servoPulse(a);
        const moving = a !== fw[r.k + 'Target'];
        r.b(0, (us - 500) / 2000, moving ? C.or : C.ink);
        r.v.textContent = `${us} µs · ${a}°`;
        r.v.style.color = C.ink;
      }
    }
    // 04
    const kkey = s.wheelS.map((v) => v.toFixed(3)).join() + s.twist.w.toFixed(2);
    if (kkey !== lastKiwi) {
      lastKiwi = kkey;
      kiwiDraw(s);
    }
    const v = Math.hypot(s.twist.vx, s.twist.vz);
    kv.speed.textContent = v.toFixed(2);
    kv.yawrate.textContent = ((s.twist.w * 180) / Math.PI).toFixed(0);
    kv.heading.textContent = ((((ch.heading * 180) / Math.PI) % 360) + 360) % 360 < 0.5 ? '0' : (((((ch.heading * 180) / Math.PI) % 360) + 360) % 360).toFixed(0);
    kv.odo.textContent = ch.odo.toFixed(2);
    rpm.forEach((r, i) => {
      const x = ch.rpm(i) / GEO.rpmMax;
      r.b(0.5, 0.5 + x / 2, WHEEL_COL[i]);
      r.v.textContent = ch.rpm(i).toFixed(0);
    });
    // 05
    const armed = fw.isArmed();
    armChip.textContent = armed ? 'ARMED' : 'SAFE';
    armChip.style.background = armed ? C.or : '#e8ebf1';
    armChip.style.color = armed ? '#fff' : C.ink;
    armTxt.textContent = armed ? `${((fw.armedUntil - fw.now) / 1000).toFixed(1)} s` : 'BOOT ×2 TO ARM';
    armBar(0, armed ? (fw.armedUntil - fw.now) / P.armMs : 0, C.or);
    const cd = Math.max(0, P.cooldownMs - (fw.now - fw.lastFire));
    sRows[0].v.textContent = cd > 0 ? `${(cd / 1000).toFixed(1)} s` : 'READY';
    sRows[0].b(0, cd / P.cooldownMs, C.or);
    const rem = fw.moving ? Math.max(0, fw.driveEnd - fw.now) : 0;
    sRows[1].v.textContent = fw.moving ? `${(rem / 1000).toFixed(1)} s LEFT` : 'STOPPED';
    sRows[1].b(0, rem / P.maxMoveMs, C.green);
    const open = fw.isHatchOpen();
    sRows[2].v.textContent = `${open ? 'OPEN' : fw.hatchOpenTarget ? 'OPENING' : fw.hatch === P.hatch.closed ? 'CLOSED' : fw.pendingClose ? 'CENTRING' : 'CLOSING'} · ${fw.hatch}°`;
    sRows[2].b(0, (P.hatch.closed - fw.hatch) / P.hatch.closed, C.purple);
    // bottom
    for (const k of VIEWS) btn[k].classList.toggle('on', s.view === k);
    for (const k of DISPLAY) btn[k].classList.toggle('on', !!s.display[k]);
    drawChart(s.hist, fw);
    // labels
    let lh = '';
    for (const [id, l] of Object.entries(s.labels)) {
      let n = labs[id];
      if (!n) {
        n = labs[id] = add(`<div class="lab"><div></div><span></span></div>`);
        n.firstChild.textContent = l.title;
        n.lastChild.textContent = l.sub;
      }
      const vis = l.k > 0.02 && l.p;
      n.style.display = vis ? 'block' : 'none';
      if (!vis) continue;
      const [ax, ay] = l.p;
      const tx = ax + l.dx;
      const ty = ay + l.dy;
      n.style.opacity = l.k;
      n.style.left = `${l.dx < 0 ? tx - n.offsetWidth : tx}px`;
      n.style.top = `${ty - 12}px`;
      lh += `<g opacity="${l.k}"><line x1="${ax}" y1="${ay}" x2="${tx}" y2="${ty}" stroke="${C.ink}" stroke-width="1"/><circle cx="${ax}" cy="${ay}" r="2.6" fill="${C.or}"/></g>`;
    }
    for (const [id, n] of Object.entries(labs)) if (!s.labels[id]) n.style.display = 'none';
    labSvg.innerHTML = lh;
    // cursor
    const c = s.cursor;
    cur.style.transform = `translate(${c.x - 2}px, ${c.y - 2}px) scale(${c.press ? 0.88 : 1})`;
    cur.style.display = c.x < 0 ? 'none' : 'block';
    ring.style.opacity = c.ring;
    ring.style.left = `${c.ringX}px`;
    ring.style.top = `${c.ringY}px`;
    ring.style.transform = `scale(${1.6 - c.ring * 0.6})`;
  };

  return {root: ui, btn, spots, SL, update};
}

/** One log row per tool call (request + result) and per firmware event. */
export const logCall = (name, args, res) => {
  const a = Object.entries(args)
    .map(([k, v]) => `${k}:${typeof v === 'string' ? v : v}`)
    .join(' ');
  const r = res.result;
  const ok = r === true;
  const txt = typeof r === 'object' ? JSON.stringify(r) : String(r);
  const col = ok ? C.green : res.ok ? C.or : '#c0392b';
  return {html: `<span style="color:${C.ink};font-weight:700">${esc(name.replace('self.car.', ''))}</span> ${esc(a)} <span style="color:${col}">← ${esc(ok ? 'true' : txt)}</span>`};
};
export const logEvent = (text) => ({html: `<span style="color:${C.or};font-weight:700">⚙ FIRMWARE</span> ${esc(text)}`});
