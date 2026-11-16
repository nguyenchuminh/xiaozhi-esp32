// The math. A line-for-line port of main/boards/xiaozhi-car (config.h + car_controller.cc) plus the kiwi-drive
// kinematics of the V3 chassis. No three.js in here: the 3D model, the panels and the charts all read the state this
// file produces, so nothing on screen can disagree with the firmware.

// ------------------------------------------------------------------ firmware constants (config.h / car_controller.cc)
export const P = {
  tickMs: 20,
  queueLen: 8,
  ramp: 10, // % per tick, 0 -> 100 % in 200 ms
  servoStep: 3, // deg per tick, ~150 deg/s
  minMoveSpeed: 30,
  yaw: {center: 90, min: 30, max: 150},
  pitch: {center: 90, min: 60, max: 120},
  hatch: {open: 0, closed: 90},
  defMoveMs: 3000,
  maxMoveMs: 10000,
  armMs: 60000,
  cooldownMs: 2000,
  defFireMs: 400,
  maxFireMs: 1500,
  pwmHz: 20000,
  motorDutyMax: 1023, // LEDC_TIMER_10_BIT
  servoBits: 13,
  servoPeriodUs: 20000,
};

// GPIO and LEDC channel per actuator, exactly as config.h
export const PINS = {
  left: {a: 17, b: 18, ch: 4},
  right: {a: 3, b: 8, ch: 5},
  rear: {a: 9, b: 10, ch: 6},
  fire: {a: 11, b: 12, ch: 7},
  yaw: {pin: 13, ch: 1},
  pitch: {pin: 14, ch: 2},
  hatch: {pin: 2, ch: 3},
};
export const WHEELS = ['left', 'right', 'rear'];
const INVERT_DEFAULT = [true, true, true]; // reproduces the V3 guide: forward = left + right motors in reverse

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const stepToward = (cur, tgt, step) => (cur < tgt ? Math.min(cur + step, tgt) : Math.max(cur - step, tgt));

/** CarMotor: pin A carries PWM, pin B selects direction (one LEDC channel per motor). */
export const motorPins = (speed) =>
  speed >= 0
    ? {duty: Math.floor((P.motorDutyMax * speed) / 100), b: 0}
    : {duty: Math.floor((P.motorDutyMax * (100 + speed)) / 100), b: 1};

/** CarServo::Write: 500..2500 us over 0..180 deg, 13-bit duty at 50 Hz. */
export const servoPulse = (angle) => {
  const a = clamp(Math.round(angle), 0, 180);
  const us = 500 + Math.floor((a * 2000) / 180);
  return {us, duty: Math.floor((us * (1 << P.servoBits)) / P.servoPeriodUs)};
};

const TOOL_RANGES = {
  'self.car.move': {speed: [P.minMoveSpeed, 100], duration_ms: [200, P.maxMoveMs]},
  'self.car.drive_wheels': {left: [-100, 100], right: [-100, 100], rear: [-100, 100], duration_ms: [200, P.maxMoveMs]},
  'self.car.turret.aim': {yaw: [-90, 90], pitch: [-90, 90]},
  'self.car.turret.fire': {duration_ms: [100, P.maxFireMs]},
};
const TOOL_DEFAULTS = {
  'self.car.move': {speed: 80, duration_ms: P.defMoveMs},
  'self.car.drive_wheels': {left: 0, right: 0, rear: 0, duration_ms: P.defMoveMs},
  'self.car.turret.aim': {yaw: 0, pitch: 0},
  'self.car.turret.fire': {duration_ms: P.defFireMs},
  'self.car.set_motor_direction': {reverse: true},
};

/**
 * CarController. Time is firmware milliseconds; tick() advances it by one 20 ms control period. call() is the MCP
 * tool surface with the same validation, refusals and return strings as the C++ callbacks.
 */
export class Firmware {
  constructor() {
    this.reset();
  }

  reset() {
    this.now = 0;
    this.speeds = [0, 0, 0]; // CarMotor::speed() per wheel, raw (after inversion)
    this.fireSpeed = 0;
    this.targets = [0, 0, 0];
    this.inverted = [...INVERT_DEFAULT];
    this.queue = [];
    this.moving = false;
    this.driveEnd = 0;
    this.yaw = P.yaw.center;
    this.pitch = P.pitch.center;
    this.hatch = P.hatch.closed;
    this.yawTarget = P.yaw.center;
    this.pitchTarget = P.pitch.center;
    this.hatchTarget = P.hatch.closed;
    this.hatchOpenTarget = false;
    this.pendingClose = false;
    this.armedUntil = 0;
    this.lastFire = -1e9;
    this.fireEnd = 0;
    this.lastState = 'unknown';
    this.shotsFired = 0;
    this.events = []; // {t, kind, text}: what the firmware did on its own (auto-stop, shots)
  }

  log(kind, text) {
    this.eventId = (this.eventId || 0) + 1;
    this.events.push({id: this.eventId, t: this.now, kind, text});
    if (this.events.length > 40) this.events.shift();
  }

  // ---------------------------------------------------------------- control task
  tick(deviceState) {
    while (this.queue.length) this.handle(this.queue.shift());
    this.checkDeviceState(deviceState);
    if (this.moving && this.now >= this.driveEnd) this.targets = [0, 0, 0];
    let any = false;
    for (let i = 0; i < 3; i++) {
      const next = stepToward(this.speeds[i], this.targets[i], P.ramp);
      this.speeds[i] = next;
      any = any || next !== 0 || this.targets[i] !== 0;
    }
    this.moving = any;
    if (this.fireSpeed !== 0 && this.now >= this.fireEnd) this.fireSpeed = 0;
    this.updateServos();
    this.now += P.tickMs;
  }

  handle(cmd) {
    switch (cmd.type) {
      case 'drive':
        for (let i = 0; i < 3; i++) this.targets[i] = this.inverted[i] ? -cmd.speeds[i] : cmd.speeds[i];
        this.driveEnd = this.now + cmd.duration_ms;
        this.moving = true;
        break;
      case 'stop':
        this.stopAll();
        break;
      case 'hatch':
        if (cmd.open) {
          this.pendingClose = false;
          this.hatchTarget = P.hatch.open;
        } else {
          this.fireSpeed = 0;
          this.yawTarget = P.yaw.center;
          this.pitchTarget = P.pitch.center;
          this.pendingClose = true;
        }
        this.hatchOpenTarget = cmd.open;
        break;
      case 'aim':
        this.yawTarget = clamp(cmd.yaw, P.yaw.min, P.yaw.max);
        this.pitchTarget = clamp(cmd.pitch, P.pitch.min, P.pitch.max);
        break;
      case 'fire':
        this.fireEnd = this.now + cmd.duration_ms;
        this.fireSpeed = 100;
        this.shotsFired++;
        this.log('shot', `LAUNCHER ON ${cmd.duration_ms} ms`);
        break;
    }
  }

  stopAll() {
    this.targets = [0, 0, 0];
    this.speeds = [0, 0, 0];
    this.fireSpeed = 0;
    this.driveEnd = 0;
    this.moving = false;
  }

  checkDeviceState(state) {
    if (state === this.lastState) return;
    const prev = this.lastState;
    this.lastState = state;
    const newConversation = prev === 'idle' && (state === 'connecting' || state === 'listening');
    const unsafe = state === 'upgrading' || state === 'wifi' || state === 'error';
    if ((newConversation || unsafe) && (this.moving || this.fireSpeed !== 0)) {
      this.stopAll();
      this.log('auto', `AUTO-STOP · ${newConversation ? 'NEW CONVERSATION' : state.toUpperCase()}`);
    }
  }

  updateServos() {
    this.yaw = stepToward(this.yaw, this.yawTarget, P.servoStep);
    this.pitch = stepToward(this.pitch, this.pitchTarget, P.servoStep);
    if (this.pendingClose && this.yaw === P.yaw.center && this.pitch === P.pitch.center) {
      this.hatchTarget = P.hatch.closed;
      this.pendingClose = false;
    }
    this.hatch = stepToward(this.hatch, this.hatchTarget, P.servoStep);
  }

  // ---------------------------------------------------------------- MCP tools
  enqueue(cmd) {
    if (this.queue.length >= P.queueLen) return false;
    this.queue.push(cmd);
    return true;
  }
  requestStop() {
    if (!this.enqueue({type: 'stop'})) {
      this.queue = [];
      this.enqueue({type: 'stop'});
    }
  }
  isArmed() {
    return this.now < this.armedUntil;
  }
  isHatchOpen() {
    return this.hatchOpenTarget && this.hatch === P.hatch.open;
  }

  /** BOOT button: click = emergency stop (then chat toggle), double = arm/disarm the launcher. */
  boot(kind) {
    if (kind === 'double') {
      const arm = !this.isArmed();
      this.armedUntil = arm ? this.now + P.armMs : 0;
      this.log('arm', arm ? 'LAUNCHER ARMED · 60 S' : 'LAUNCHER SAFE');
      return arm ? 'Launcher ARMED (60s)' : 'Launcher safe';
    }
    this.requestStop();
    return 'stop';
  }

  /** Returns {ok, result}; ok false is an MCP error (bad argument), a refusal is ok with a string result. */
  call(name, rawArgs = {}) {
    const args = {...(TOOL_DEFAULTS[name] || {}), ...rawArgs};
    for (const [k, [lo, hi]] of Object.entries(TOOL_RANGES[name] || {})) {
      if (args[k] < lo || args[k] > hi) return {ok: false, result: `Invalid argument: ${k} must be in ${lo}..${hi}`};
    }
    const busy = 'Error: car is busy, try again';
    switch (name) {
      case 'self.car.move': {
        const s = args.speed;
        const m = {forward: [s, s, 0], backward: [-s, -s, 0], turn_left: [-s, s, s], turn_right: [s, -s, -s]}[args.direction];
        if (!m) return {ok: true, result: 'Error: direction must be forward, backward, turn_left or turn_right'};
        return {ok: true, result: this.enqueue({type: 'drive', speeds: m, duration_ms: args.duration_ms}) ? true : busy};
      }
      case 'self.car.drive_wheels':
        return {ok: true, result: this.enqueue({type: 'drive', speeds: [args.left, args.right, args.rear], duration_ms: args.duration_ms}) ? true : busy};
      case 'self.car.stop':
        this.requestStop();
        return {ok: true, result: true};
      case 'self.car.turret.set_hatch':
        if (!this.enqueue({type: 'hatch', open: !!args.open})) return {ok: true, result: busy};
        this.hatchOpenTarget = !!args.open;
        return {ok: true, result: true};
      case 'self.car.turret.aim':
        if (!this.hatchOpenTarget) return {ok: true, result: 'Error: open the turret hatch first'};
        return {ok: true, result: this.enqueue({type: 'aim', yaw: P.yaw.center + args.yaw, pitch: P.pitch.center + args.pitch}) ? true : busy};
      case 'self.car.turret.fire':
        if (!this.isArmed()) return {ok: true, result: 'Refused: launcher is not armed. Ask the user to double-click the BOOT button on the car.'};
        if (!this.isHatchOpen()) return {ok: true, result: 'Refused: turret hatch is not fully open yet'};
        if (this.now - this.lastFire < P.cooldownMs) return {ok: true, result: 'Refused: launcher is cooling down, wait 2 seconds'};
        if (!this.enqueue({type: 'fire', duration_ms: args.duration_ms})) return {ok: true, result: busy};
        this.lastFire = this.now;
        return {ok: true, result: true};
      case 'self.car.get_status':
        return {ok: true, result: this.status()};
      case 'self.car.set_motor_direction': {
        const i = WHEELS.indexOf(args.wheel);
        if (i < 0) return {ok: true, result: 'Error: wheel must be left, right or rear'};
        if (!args.reverse) return {ok: true, result: true};
        this.requestStop();
        this.inverted[i] = !this.inverted[i];
        return {ok: true, result: true};
      }
    }
    return {ok: false, result: `Unknown tool: ${name}`};
  }

  status() {
    const armed = this.isArmed() ? Math.floor((this.armedUntil - this.now) / 1000) : 0;
    return {
      moving: this.moving,
      remaining_ms: this.moving ? Math.max(0, this.driveEnd - this.now) : 0,
      hatch_open: this.isHatchOpen(),
      yaw: this.yaw - P.yaw.center,
      pitch: this.pitch - P.pitch.center,
      armed: armed > 0,
      armed_remaining_s: armed,
    };
  }
}

// ------------------------------------------------------------------ the V3 chassis (metres)
// Measured off the MakerWorld photos against the 60 mm omni wheels; the motor speed is not in the guide.
const D2R = Math.PI / 180;
export const GEO = {
  wheelR: 0.03, // 60 mm omni wheel
  wheelW: 0.026,
  rollerR: 0.0055,
  contactR: 0.074, // centre to each wheel's contact patch
  phi: [60 * D2R, -60 * D2R, 180 * D2R], // left (front-left), right (front-right), rear; from forward toward left
  mount: [1, -1, -1], // motor "forward" -> wheel CCW-tangent rim speed, fixed by the guide's motion table
  rpmMax: 100, // N20 6 V 100 rpm gear motor (V3 parts list), taken as its no-load speed at 100 % duty
  tau: 0.08, // motor + wheel speed lag, s (assumed)
  baseR: 0.062,
  skirt: [0.012, 0.034],
  domeTop: 0.064,
  domeTopR: 0.04,
  turnR: 0.034,
  turnH: 0.008,
  neckH: 0.05,
  head: {w: 0.094, h: 0.086, d: 0.09},
  screen: {w: 0.0367, h: 0.049}, // 2.4" 240 x 320 active area
  bbSpeed: 6, // m/s at the muzzle (assumed, the guide only says "short range")
};
export const VMAX = ((GEO.rpmMax / 60) * 2 * Math.PI * GEO.wheelR); // rim speed at 100 %

// wheel i sits at p = R (sin phi, cos phi) in the car frame (x = left, z = forward); its CCW drive direction is
// t = (cos phi, -sin phi). Rim speed s_i = t_i . v + R w. Three equations, three unknowns: invert once.
const M = GEO.phi.map((f) => [Math.cos(f), -Math.sin(f), GEO.contactR]);
const inv3 = (m) => {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
};
const MINV = inv3(M);

/** Wheel rim speeds (m/s, CCW-tangent positive) -> body twist {vx (left), vz (forward), w (rad/s, + = turn left)}. */
export const twistOf = (s) => {
  const [vx, vz, w] = MINV.map((r) => r[0] * s[0] + r[1] * s[1] + r[2] * s[2]);
  return {vx, vz, w};
};

/** The rover on the floor: motors lag toward their PWM, the kiwi solves the twist, the pose integrates. */
export class Chassis {
  constructor() {
    this.reset();
  }
  reset() {
    this.x = 0;
    this.z = 0;
    this.heading = 0;
    this.s = [0, 0, 0];
    this.spin = [0, 0, 0];
    this.roll = [0, 0, 0];
    this.twist = {vx: 0, vz: 0, w: 0};
    this.odo = 0;
    this.trail = [[0, 0]];
  }
  step(dt, speeds) {
    const k = 1 - Math.exp(-dt / GEO.tau);
    for (let i = 0; i < 3; i++) {
      const target = GEO.mount[i] * (speeds[i] / 100) * VMAX;
      this.s[i] += (target - this.s[i]) * k;
      if (Math.abs(this.s[i]) < 1e-5 && target === 0) this.s[i] = 0;
    }
    const tw = twistOf(this.s);
    this.twist = tw;
    const h = this.heading + (tw.w * dt) / 2;
    const c = Math.cos(h);
    const sn = Math.sin(h);
    this.x += (tw.vx * c + tw.vz * sn) * dt;
    this.z += (-tw.vx * sn + tw.vz * c) * dt;
    this.heading += tw.w * dt;
    this.odo += Math.hypot(tw.vx, tw.vz) * dt;
    for (let i = 0; i < 3; i++) {
      this.spin[i] += (this.s[i] / GEO.wheelR) * dt;
      // the rollers turn with whatever the wheel does not drive: the slide along its axle
      const f = GEO.phi[i];
      const u = Math.sin(f) * tw.vx + Math.cos(f) * tw.vz;
      this.roll[i] += (u / GEO.rollerR) * dt;
    }
    const [lx, lz] = this.trail[this.trail.length - 1];
    if (Math.hypot(this.x - lx, this.z - lz) > 0.01) {
      this.trail.push([this.x, this.z]);
      if (this.trail.length > 4000) this.trail.shift();
    }
  }
  /** Wheel rpm as the motor shaft sees it (sign = motor direction). */
  rpm(i) {
    return ((GEO.mount[i] * this.s[i]) / (2 * Math.PI * GEO.wheelR)) * 60;
  }
}
