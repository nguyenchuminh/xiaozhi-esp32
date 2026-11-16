// The V3 as a page you drive. The firmware twin ticks every 20 ms exactly like the control task, the chassis follows the
// motor PWM, and every button is an MCP tool call or a press of the BOOT button. Left alone, the page plays the tour:
// a scripted conversation pressing the same buttons, with the operator's cursor. A click, drag, wheel or key hands
// control over; 25 s of quiet hands it back.
import {warmComposer} from 'teardown-kit/warm.js';
import {createConsole, DISPLAY, logCall, logEvent, VIEWS} from './console.js';
import {Chassis, Firmware, GEO, P} from './firmware.js';
import {createStage} from './stage.js';
import {DURATION, makeCursor, SCRIPT, VIEW_FN} from './tour.js';

const W = 1600;
const H = 900;
const IDLE = 25;
const D2R = Math.PI / 180;
const DT = P.tickMs / 1000;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const ss = (a, b, t) => {
  const u = clamp((t - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};

const CSS = `
html,body{background:#e9ebf0;overflow:hidden}
#app{position:absolute!important;inset:auto!important;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0}
#gl{touch-action:none;cursor:grab}
#gl.drag{cursor:grabbing}
.tourchip{position:absolute;left:800px;top:106px;transform:translateX(-50%);display:flex;align-items:center;gap:7px;height:22px;padding:0 11px;border:1px solid #e1e4eb;border-radius:4px;background:rgba(250,251,253,.95);color:#1f2230;font:700 9px 'JetBrains Mono',monospace;letter-spacing:1.3px;white-space:nowrap;cursor:pointer;pointer-events:auto}
.tourchip i{display:block;width:6px;height:6px;border-radius:50%;background:#ff5a1f}
.tourchip.on i{animation:blink 1.2s steps(2) infinite}
@keyframes blink{50%{opacity:.15}}
.turn{position:fixed;left:0;right:0;bottom:18px;text-align:center;font:600 12px/1.4 'JetBrains Mono',monospace;letter-spacing:1px;color:#8a90a0;text-transform:uppercase;display:none}
@media (orientation:portrait) and (max-width:820px){.turn{display:block}}
`;

// labels: anchor, title, subtitle, vertical offset; xr = only in x-ray
const LABELS = {
  screen: {a: 'screen', title: '2.4" LCD · 240×320', sub: 'SPI3 · GPIO 21 47 40 41 · BL 42', dy: -70},
  launcher: {a: 'launcher', title: 'BB LAUNCHER', sub: 'LEDC CH7 · GPIO 11/12', dy: -40},
  hatch: {a: 'hatch', title: 'HATCH SERVO · POP-UP CARRIAGE', sub: 'CH3 · GPIO 2 · 90° SHUT, 0° OPEN', dy: -70},
  pitch: {a: 'pitch', title: 'PITCH SERVO · PARALLEL LINKS', sub: 'CH2 · GPIO 14 · 60..120°', dy: -10},
  yaw: {a: 'yaw', title: 'YAW SERVO · BEVEL RING GEAR', sub: 'CH1 · GPIO 13 · 30..150°', dy: 18},
  wheelL: {a: 'wheelL', title: 'OMNI WHEEL · LEFT', sub: 'CH4 · GPIO 17 PWM / 18 DIR', dy: 50},
  wheelR: {a: 'wheelR', title: 'OMNI WHEEL · RIGHT', sub: 'CH5 · GPIO 3 PWM / 8 DIR', dy: 50},
  wheelB: {a: 'wheelB', title: 'OMNI WHEEL · REAR', sub: 'CH6 · GPIO 9 PWM / 10 DIR', dy: 40},
  esp: {a: 'esp', title: 'ESP32-S3 + EXPANSION BOARD', sub: 'MOTOR DRIVERS · PLUG-IN DEVKIT', dy: -60, xr: true},
  mic: {a: 'mic', title: 'INMP441 + MAX98357A', sub: 'I2S · GPIO 4 5 6 / 7 15 16', dy: 118, xr: true},
  battery: {a: 'battery', title: 'BATTERY', sub: 'NOT SPECIFIED IN THE GUIDE', dy: 90, xr: true},
};

// what the user "said" for a button pressed by hand, and how the assistant answers the tool result
const SAY = {
  forward: (s) => `Đi thẳng ${s.time.toFixed(1)} giây.`,
  backward: (s) => `Lùi lại ${s.time.toFixed(1)} giây.`,
  turn_left: (s) => `Quay trái ${s.time.toFixed(1)} giây.`,
  turn_right: (s) => `Quay phải ${s.time.toFixed(1)} giây.`,
  stop: () => 'Dừng lại!',
  open: () => 'Mở tháp pháo.',
  close: () => 'Đóng tháp pháo.',
  aimL: () => 'Xoay tháp pháo sang trái.',
  aimR: () => 'Xoay tháp pháo sang phải.',
  aimU: () => 'Ngẩng lên.',
  aimD: () => 'Cúi xuống.',
  aimC: () => 'Nhìn thẳng.',
  fire: () => 'Bắn!',
  flip: () => 'Bánh trái quay ngược rồi.',
  status: () => 'Xe đang thế nào?',
};
const REPLY = (r) => {
  if (r === true) return 'Ok!';
  if (typeof r === 'object') return r.moving ? 'Đang chạy.' : 'Đang đứng yên.';
  if (r.includes('not armed')) return 'Chưa mở khoá. Nhấn đúp nút BOOT trên xe nhé.';
  if (r.includes('not fully open')) return 'Tháp pháo chưa mở hẳn.';
  if (r.includes('cooling')) return 'Đợi 2 giây đã.';
  if (r.includes('open the turret')) return 'Mở tháp pháo trước đã.';
  return r;
};

function drawScreen(cv, st, t) {
  const g = cv.getContext('2d');
  g.fillStyle = '#0b0d16';
  g.fillRect(0, 0, 240, 320);
  g.fillStyle = '#8fe33f';
  g.font = '600 15px Inter, system-ui, sans-serif';
  g.textAlign = 'center';
  const label = {idle: 'Chờ lệnh', connecting: 'Đang kết nối', listening: 'Đang nghe...', speaking: 'Đang nói'}[st.state] || '';
  g.fillText(label, 120, 30);
  g.fillStyle = '#2a2f44';
  g.fillRect(16, 42, 208, 1);
  // the face: two eyes and a mouth that move with the device state
  const blink = (t % 4.2) > 4.05 ? 0.15 : 1;
  const look = st.state === 'listening' ? Math.sin(t * 2) * 6 : 0;
  g.fillStyle = '#ffffff';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(120 + s * 42 + look, 140, 20, 28 * blink, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#0b0d16';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.arc(120 + s * 42 + look + 4, 146, 8 * blink, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = '#8fe33f';
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.beginPath();
  if (st.state === 'speaking') {
    const o = 8 + Math.abs(Math.sin(t * 11)) * 12;
    g.ellipse(120, 212, 22, o, 0, 0, Math.PI * 2);
  } else if (st.armed) {
    g.moveTo(92, 214);
    g.lineTo(148, 206);
  } else g.arc(120, 196, 26, 0.2 * Math.PI, 0.8 * Math.PI);
  g.stroke();
  if (st.armed) {
    g.fillStyle = '#ff5a1f';
    g.font = '700 13px JetBrains Mono, monospace';
    g.fillText('ARMED', 120, 262);
  }
  g.fillStyle = '#d9dcef';
  g.font = '500 14px Inter, system-ui, sans-serif';
  const words = (st.text || '').split(' ');
  let line = '';
  let y = 288;
  for (const w of words) {
    if (g.measureText(line + w).width > 210) {
      g.fillText(line.trim(), 120, y);
      line = '';
      y += 18;
      if (y > 312) break;
    }
    line += w + ' ';
  }
  if (y <= 312) g.fillText(line.trim(), 120, y);
}

export function runLive() {
  // documentation stills (?still=...) snap the camera instead of easing it
  const STILL = new URLSearchParams(location.search).has('still');
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const app = document.getElementById('app');
  const canvas = document.createElement('canvas');
  canvas.id = 'gl';
  app.appendChild(canvas);
  const st = createStage({canvas});
  const ui = createConsole(app);
  const tourCursor = makeCursor(ui.spots);

  // ------------------------------------------------------------ quality tiers
  const TIERS = [
    {samples: 8, shadow: 2048, pr: 2},
    {samples: 4, shadow: 1024, pr: 1.5},
    {samples: 2, shadow: 1024, pr: 1},
  ];
  const light = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 700;
  let tier = light ? 2 : 0;
  let scale = 1;
  const fit = () => {
    scale = Math.min(innerWidth / W, innerHeight / H);
    app.style.transform = `translate(${(innerWidth - W * scale) / 2}px, ${(innerHeight - H * scale) / 2}px) scale(${scale})`;
    st.resize(W, H, clamp((devicePixelRatio || 1) * scale, 0.75, TIERS[tier].pr));
  };
  const applyTier = () => {
    const {pr, ...q} = TIERS[tier];
    st.setQuality(q);
    fit();
  };
  applyTier();
  addEventListener('resize', fit);
  const toStage = (cx, cy) => {
    const r = app.getBoundingClientRect();
    return [(cx - r.left) / scale, (cy - r.top) / scale];
  };
  const tourChip = document.createElement('div');
  tourChip.className = 'tourchip';
  ui.root.appendChild(tourChip);
  const note = document.createElement('div');
  note.className = 'turn';
  note.textContent = 'Turn your phone sideways for the full console';
  document.body.appendChild(note);

  // ------------------------------------------------------------ world
  const fw = new Firmware();
  const ch = new Chassis();
  const W0 = {
    state: 'idle',
    speed: 80,
    time: 2,
    aimYaw: 0,
    aimPitch: 0,
    sayUser: '',
    sayBot: '',
  };
  const S = {...W0};
  let log = [];
  let hist = [];
  let bbs = [];
  let pendingShots = [];
  let flywheel = 0;
  let acc = 0;
  let simT = 0;
  let seenEvents = 0;
  let lastFire = 0;
  const resetWorld = () => {
    fw.reset();
    ch.reset();
    Object.assign(S, W0);
    log = [];
    hist = [];
    bbs = [];
    pendingShots = [];
    seenEvents = 0;
    lastFire = 0;
  };

  let T = 0;
  let view = 'hero';
  let viewAt0 = 0;
  const disp = Object.fromEntries(DISPLAY.map((k) => [k, {on: 0, t: -9}]));
  const setDisp = (k, on) => {
    if (disp[k].on !== on) {
      disp[k].on = on;
      disp[k].t = T;
    }
  };
  const eased = (k, dur = 0.6) => {
    const d = disp[k];
    const x = ss(d.t, d.t + dur, T);
    return d.on ? x : 1 - x;
  };
  const off = {az: 0, el: 0, k: 1};
  const cam = {tx: 0, ty: 0.11, tz: 0, az: 38, el: 18, d: 1.05, sy: 48};
  let ring = {t: -9, x: 0, y: 0};

  // ------------------------------------------------------------ actions: the same for the tour and the visitor
  const call = (name, args = {}) => {
    const res = fw.call(name, args);
    log.push(logCall(name, args, res));
    return res;
  };
  const act = (id) => {
    const mv = ['forward', 'backward', 'turn_left', 'turn_right'];
    let res = null;
    if (mv.includes(id)) res = call('self.car.move', {direction: id, speed: S.speed, duration_ms: Math.round(S.time * 1000)});
    else if (id === 'stop') res = call('self.car.stop');
    else if (id === 'open' || id === 'close') res = call('self.car.turret.set_hatch', {open: id === 'open'});
    else if (id.startsWith('aim')) {
      if (id === 'aimL') S.aimYaw = clamp(S.aimYaw + 20, -60, 60);
      if (id === 'aimR') S.aimYaw = clamp(S.aimYaw - 20, -60, 60);
      if (id === 'aimU') S.aimPitch = clamp(S.aimPitch + 12, -30, 30);
      if (id === 'aimD') S.aimPitch = clamp(S.aimPitch - 12, -30, 30);
      if (id === 'aimC') S.aimYaw = S.aimPitch = 0;
      res = call('self.car.turret.aim', {yaw: S.aimYaw, pitch: S.aimPitch});
    } else if (id === 'fire') res = call('self.car.turret.fire');
    else if (id === 'flip') res = call('self.car.set_motor_direction', {wheel: 'left', reverse: true});
    else if (id === 'status') res = call('self.car.get_status');
    else if (id === 'boot1') {
      fw.boot('click');
      log.push(logEvent('BOOT ×1 · STOP + TOGGLE CHAT'));
      S.state = S.state === 'idle' ? 'listening' : 'idle';
    } else if (id === 'boot2') fw.boot('double');
    else if (id === 'wake') {
      if (S.state === 'idle') S.state = 'listening';
    } else if (id === 'idle') S.state = 'idle';
    if (res && SAY[id]) {
      S.sayUser = SAY[id](S);
      S.sayBot = REPLY(res.result);
    }
  };

  // ------------------------------------------------------------ the tour
  const AP = {on: true, t0: 0, idx: 0};
  let lastInput = 0;
  const startTour = () => {
    AP.on = true;
    AP.t0 = T;
    AP.idx = 0;
    resetWorld();
    Object.assign(off, {az: 0, el: 0, k: 1});
  };
  const takeOver = () => {
    lastInput = T;
    if (!AP.on) return;
    AP.on = false;
    viewAt0 = T;
  };
  const runScript = (cyc) => {
    while (AP.idx < SCRIPT.length && SCRIPT[AP.idx].t <= cyc) {
      const e = SCRIPT[AP.idx++];
      if (e.set) Object.assign(S, e.set);
      if (e.btn) {
        act(e.btn);
        const sp = ui.spots[e.btn];
        if (sp) ring = {t: T, x: sp[0], y: sp[1]};
      }
      if (e.state) S.state = e.state;
      if (e.user !== undefined) S.sayUser = e.user;
      if (e.bot !== undefined) S.sayBot = e.bot;
      if (e.view) {
        view = e.view;
        viewAt0 = T;
      }
      if (e.display) for (const [k, v] of Object.entries(e.display)) setDisp(k, v);
    }
  };
  tourChip.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    lastInput = T;
    if (AP.on) takeOver();
    else startTour();
  });
  addEventListener('pointerdown', (e) => {
    if (e.target !== tourChip) takeOver();
  });

  // ------------------------------------------------------------ controls
  const press = (id) => {
    takeOver();
    const sp = ui.spots[id];
    if (sp) ring = {t: T, x: sp[0], y: sp[1]};
  };
  for (const id of ['forward', 'backward', 'turn_left', 'turn_right', 'stop', 'open', 'close', 'aimL', 'aimR', 'aimU', 'aimD', 'aimC', 'fire', 'boot1', 'boot2', 'wake', 'idle', 'flip', 'status'])
    ui.btn[id].addEventListener('click', () => {
      press(id);
      act(id);
    });
  for (const v of VIEWS)
    ui.btn[v].addEventListener('click', () => {
      press(v);
      view = v;
      viewAt0 = T;
      Object.assign(off, {az: 0, el: 0, k: 1});
    });
  for (const k of DISPLAY)
    ui.btn[k].addEventListener('click', () => {
      press(k);
      setDisp(k, disp[k].on ? 0 : 1);
    });
  const slider = ({x, w, y}, apply) => {
    const d = document.createElement('div');
    d.className = 'hit';
    Object.assign(d.style, {left: `${x - 8}px`, top: `${y - 11}px`, width: `${w + 16}px`, height: '22px'});
    const move = (e) => {
      const [px] = toStage(e.clientX, e.clientY);
      apply(clamp((px - x) / w, 0, 1));
      lastInput = T;
    };
    d.addEventListener('pointerdown', (e) => {
      takeOver();
      d.setPointerCapture(e.pointerId);
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
      move(e);
    });
    ui.root.appendChild(d);
  };
  slider(ui.SL.speed, (k) => (S.speed = Math.round(30 + k * 70)));
  slider(ui.SL.time, (k) => (S.time = Math.round((0.2 + k * 9.8) * 10) / 10));
  addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key;
    const map = {ArrowUp: 'forward', ArrowDown: 'backward', ArrowLeft: 'turn_left', ArrowRight: 'turn_right', ' ': 'stop', f: 'fire', o: 'open', c: 'close', b: 'boot2', w: 'wake', x: 'xray', l: 'labels', t: 'trail', v: 'vectors'};
    const v = {1: 'hero', 2: 'front', 3: 'top', 4: 'turret', 5: 'chassis'}[key] || map[key];
    if (!v) return;
    ui.btn[v].click();
    e.preventDefault();
  });
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    drag = {x: e.clientX, y: e.clientY};
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    off.az -= ((e.clientX - drag.x) / scale) * 0.3;
    off.el = clamp(off.el + ((e.clientY - drag.y) / scale) * 0.2, -15, 70);
    drag = {x: e.clientX, y: e.clientY};
    lastInput = T;
  });
  const endDrag = () => {
    drag = null;
    canvas.classList.remove('drag');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      takeOver();
      off.k = clamp(off.k * Math.exp(e.deltaY * 0.0012), 0.35, 3);
    },
    {passive: false},
  );

  // ------------------------------------------------------------ simulation step (20 ms, like the control task)
  const g = -9.81;
  const stepSim = () => {
    fw.tick(S.state);
    ch.step(DT, fw.speeds);
    simT += DT;
    hist.push([fw.speeds[0], fw.speeds[1], fw.speeds[2], fw.fireSpeed]);
    if (hist.length > 400) hist.shift();
    for (const e of fw.events) {
      if (e.id <= seenEvents) continue;
      seenEvents = e.id;
      if (e.kind !== 'shot') log.push(logEvent(e.text));
    }
    if (log.length > 60) log = log.slice(-30);
    if (fw.fireSpeed && !lastFire) pendingShots.push(simT + 0.12); // flywheels spin up, then the BB leaves
    lastFire = fw.fireSpeed;
    for (const b of bbs) {
      b.v[1] += g * DT;
      for (let k = 0; k < 3; k++) b.p[k] += b.v[k] * DT;
      if (b.p[1] < 0.003) {
        b.p[1] = 0.003;
        b.v[1] = Math.abs(b.v[1]) * 0.35;
        b.v[0] *= 0.7;
        b.v[2] *= 0.7;
      }
      b.age += DT;
    }
    bbs = bbs.filter((b) => b.age < 3);
  };

  // ------------------------------------------------------------ the frame
  startTour();
  let last = performance.now();
  const perf = {n: 0, sum: 0, slow: 0, age: 0};
  let screenT = 0;
  const frame = (now) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    T += dt;
    if (tier < TIERS.length - 1) {
      perf.age += dt;
      if (perf.age > 0.6) {
        perf.sum += dt;
        perf.n++;
        if (perf.sum >= 0.5 && perf.n >= 6) {
          perf.slow = perf.sum / perf.n > 0.022 ? perf.slow + 1 : 0;
          perf.sum = 0;
          perf.n = 0;
          if (perf.slow >= (perf.age < 6 ? 1 : 2)) {
            tier++;
            applyTier();
            Object.assign(perf, {age: 0, slow: 0});
          }
        }
      }
    }

    let cursor;
    if (AP.on) {
      let cyc = T - AP.t0;
      if (cyc >= DURATION) {
        startTour();
        cyc = 0;
      }
      runScript(cyc);
      cursor = tourCursor(cyc);
    } else {
      if (T - lastInput > IDLE) startTour();
      const rk = Math.max(0, 1 - (T - ring.t) / 0.55);
      cursor = {x: -99, y: -99, press: false, ring: rk, ringX: ring.x, ringY: ring.y};
    }
    if (AP.on) {
      const rk = Math.max(0, 1 - (T - ring.t) / 0.55);
      if (rk > cursor.ring) Object.assign(cursor, {ring: rk, ringX: ring.x, ringY: ring.y});
    }

    acc += dt;
    while (acc >= DT) {
      acc -= DT;
      stepSim();
    }
    while (pendingShots.length && pendingShots[0] <= simT) {
      pendingShots.shift();
      const m = st.muzzle();
      const hv = ch.twist;
      const c = Math.cos(ch.heading);
      const sn = Math.sin(ch.heading);
      const carV = [hv.vx * c + hv.vz * sn, 0, -hv.vx * sn + hv.vz * c];
      bbs.push({p: [...m.p], v: m.d.map((d, k) => d * GEO.bbSpeed + carV[k]), age: 0});
    }
    flywheel += (fw.fireSpeed / 100) * 260 * dt;

    // camera: the view's framing around the car, the visitor's orbit offset on top
    const tgt = VIEW_FN[view](T - viewAt0);
    let az = tgt.az + (tgt.rel ? (ch.heading * 180) / Math.PI : 0) + off.az + (disp.orbit.on ? 12 * (T - disp.orbit.t) : 0);
    const el = clamp(tgt.el + off.el, -10, 85);
    const k = STILL ? 1 : 1 - Math.exp(-dt / (AP.on ? 0.35 : 0.3));
    cam.az += wrap(az - cam.az) * k;
    cam.el += (el - cam.el) * k;
    cam.d += (tgt.d * off.k - cam.d) * k;
    cam.ty += (tgt.ty - cam.ty) * k;
    cam.sy += (tgt.sy - cam.sy) * k;
    const kf = STILL ? 1 : 1 - Math.exp(-dt / 0.25);
    cam.tx += (ch.x - cam.tx) * kf;
    cam.tz += (ch.z - cam.tz) * kf;

    const xray = eased('xray');
    st.frame(
      {
        x: ch.x,
        z: ch.z,
        heading: ch.heading,
        spin: ch.spin,
        roll: ch.roll,
        speeds: fw.speeds,
        fireSpeed: fw.fireSpeed,
        yaw: fw.yaw,
        pitch: fw.pitch,
        hatch: fw.hatch,
        flywheel,
        xray,
        trail: eased('trail'),
        vectors: eased('vectors'),
        trailPts: ch.trail,
        wheelS: ch.s,
        twist: ch.twist,
        bbs: bbs.map((b) => b.p),
      },
      {...cam, az: cam.az * D2R, el: cam.el * D2R},
    );
    screenT += dt;
    if (screenT > 0.08) {
      screenT = 0;
      drawScreen(st.car.screenCanvas, {state: S.state, text: S.sayBot, armed: fw.isArmed()}, T);
      st.car.screenTex.needsUpdate = true;
    }
    const lk = eased('labels', 0.5) * ss(0.5, 1.1, T - viewAt0);
    const labels = {};
    const centre = st.project(st.car.anchors.yaw);
    for (const [id, l] of Object.entries(LABELS)) {
      const kk = lk * (l.xr ? xray : 1);
      if (kk <= 0.02) continue;
      const p = st.project(st.car.anchors[l.a]);
      const side = p && centre ? (p[0] < centre[0] ? -1 : 1) : 1;
      labels[id] = {p, k: kk, title: l.title, sub: l.sub, dx: side * 120, dy: l.dy};
    }
    ui.update({fw, ch, state: S.state, sayUser: S.sayUser, sayBot: S.sayBot, log, speed: S.speed, time: S.time, view, display: Object.fromEntries(DISPLAY.map((x) => [x, disp[x].on])), hist, wheelS: ch.s, twist: ch.twist, labels, cursor});
    if (tourChip.classList.contains('on') !== AP.on || !tourChip.firstChild) {
      tourChip.classList.toggle('on', AP.on);
      tourChip.innerHTML = AP.on ? '<i></i>AUTO TOUR · CLICK TO TAKE OVER' : '▶ RESUME TOUR';
    }
    if (!window.SIM_SHOWN) {
      window.SIM_SHOWN = true;
      dispatchEvent(new Event('simframe'));
    }
    requestAnimationFrame(frame);
  };
  // Stills for documentation: ?still=<tour s>&view=<v>&az=<deg>&el=<deg>&zoom=<k>&xray=1&labels=1&trail=1
  // &vectors=1&ui=0 replays the tour to that moment, then holds the framing (no tour takeover afterwards).
  const q = new URLSearchParams(location.search);
  const still = () => {
    if (!q.has('still')) return;
    window.LIVE.seekTour(Number(q.get('still')) || 0);
    takeOver();
    lastInput = 1e9;
    if (q.get('view')) {
      view = q.get('view');
      viewAt0 = T - 5;
    }
    Object.assign(off, {az: Number(q.get('az') || 0), el: Number(q.get('el') || 0), k: Number(q.get('zoom') || 1)});
    for (const k of DISPLAY) if (q.has(k)) setDisp(k, q.get(k) === '1' ? 1 : 0);
    for (const k of DISPLAY) disp[k].t = T - 5;
    if (q.get('ui') === '0') {
      ui.root.style.display = 'none';
      note.style.display = 'none';
    }
  };
  warmComposer(st.renderer, st.composer, st.scene, st.camera).then(() => {
    requestAnimationFrame(frame);
    setTimeout(still, 0);
  });
  window.LIVE = {
    st,
    fw,
    ch,
    S,
    act,
    startTour,
    takeOver,
    setView: (v) => {
      view = v;
      viewAt0 = T;
    },
    setDisp,
    seekTour: (t) => {
      // replay the tour up to t (seconds) at the 20 ms tick, for review stills
      startTour();
      AP.t0 = T - t;
      for (let c = 0; c < t; c += DT) {
        runScript(c);
        stepSim();
      }
    },
    get T() {
      return T;
    },
  };
}
