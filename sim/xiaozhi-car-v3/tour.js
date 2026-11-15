// The auto tour: a scripted conversation in Vietnamese where every line the user says turns into the MCP call the
// assistant would make. Each step presses the same button a visitor would, so the tour and the visitor drive the same
// firmware. VIEW_FN holds the camera for each view; the cursor flies between the buttons the script presses.

// t: seconds into the tour. btn: press a console button (set: slider values first). state: device state.
// user / bot: the transcript. view: camera. display: {key: on}.
export const SCRIPT = [
  {t: 0, view: 'hero', state: 'idle', display: {labels: 0, xray: 0, trail: 0, vectors: 0, orbit: 0}, user: '', bot: ''},
  {t: 1.0, btn: 'wake', user: 'Tiểu Trí ơi!'},
  {t: 2.2, user: 'Đi thẳng hai giây nhé.'},
  {t: 3.4, btn: 'forward', set: {speed: 80, time: 2}, state: 'speaking', bot: 'Ok, đi thẳng 2 giây!'},
  {t: 4.6, view: 'top', display: {trail: 1, vectors: 1}},
  {t: 6.6, state: 'listening', user: 'Quay trái một chút.'},
  {t: 7.6, btn: 'turn_left', set: {speed: 50, time: 1.2}, state: 'speaking', bot: 'Đang quay trái.'},
  {t: 10.0, state: 'listening', user: 'Lùi lại đi.'},
  {t: 11.0, btn: 'backward', set: {speed: 60, time: 1.4}, state: 'speaking', bot: 'Lùi đây!'},
  {t: 13.4, view: 'turret', display: {trail: 0, vectors: 0}, state: 'listening', user: 'Mở tháp pháo ra.'},
  {t: 14.4, btn: 'open', state: 'speaking', bot: 'Tháp pháo đã mở.'},
  {t: 16.4, btn: 'aimL'},
  {t: 17.2, btn: 'aimU'},
  {t: 18.4, state: 'listening', user: 'Bắn!'},
  {t: 19.4, btn: 'fire', state: 'speaking', bot: 'Chưa mở khoá. Bạn nhấn đúp nút BOOT trên xe nhé.'},
  {t: 22.6, btn: 'boot2', view: 'hero'},
  {t: 24.2, state: 'listening', user: 'Bắn đi!'},
  {t: 25.2, btn: 'fire', state: 'speaking', bot: 'Bắn!'},
  {t: 28.0, view: 'chassis', display: {xray: 1, labels: 1}, state: 'listening', user: 'Rẽ phải ba giây.'},
  {t: 29.0, btn: 'turn_right', set: {speed: 35, time: 3}, state: 'speaking', bot: 'Rẽ phải 3 giây.'},
  {t: 33.0, state: 'listening', user: 'Đóng tháp pháo lại.'},
  {t: 34.0, btn: 'close', view: 'turret', display: {xray: 0, labels: 0}, state: 'speaking', bot: 'Đang thu tháp pháo về giữa rồi đóng.'},
  {t: 37.2, view: 'hero', state: 'listening', user: 'Đi thẳng mười giây.'},
  {t: 38.2, btn: 'forward', set: {speed: 50, time: 10}, state: 'speaking', bot: 'Đi thôi!', display: {trail: 1}},
  {t: 39.8, btn: 'idle', bot: ''},
  {t: 42.0, btn: 'wake', user: 'Tiểu Trí ơi! (xe tự dừng để nghe rõ)'},
  {t: 44.4, view: 'top', display: {labels: 0}},
  {t: 46.0, btn: 'idle', user: '', bot: ''},
];
export const DURATION = 48;

// camera per view, degrees and metres; rel: azimuth follows the car's heading
export const VIEW_FN = {
  // the car is ~0.23 m tall; at fov 30 it fills ~60 % of the free band (y 92..712) from about 1 m
  hero: () => ({az: 38, el: 18, d: 1.05, ty: 0.11, rel: true, sy: 48}),
  front: () => ({az: 0, el: 6, d: 0.9, ty: 0.12, rel: true, sy: 48}),
  top: () => ({az: 0, el: 70, d: 1.8, ty: 0.02, rel: false, sy: 48}),
  turret: () => ({az: 28, el: 24, d: 0.62, ty: 0.17, rel: true, sy: 48}),
  chassis: () => ({az: 142, el: 16, d: 1.0, ty: 0.105, rel: true, sy: 48}),
};

const smoother = (x) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * u * (u * (u * 6 - 15) + 10);
};
const REST = [[800, 640], [760, 600], [840, 620]];

/** Cursor path through the script's button presses: arrive just before each, linger, drift to a rest point. */
export function makeCursor(spots) {
  const EV = [];
  for (const e of SCRIPT) {
    if (e.t <= 0) continue;
    if (e.view && spots[e.view]) EV.push({t: e.t + (e.btn ? 0.5 : 0), spot: spots[e.view]});
    if (e.btn && spots[e.btn]) EV.push({t: e.t, spot: spots[e.btn]});
  }
  EV.sort((a, b) => a.t - b.t);
  const WP = [[0, 800, 640]];
  EV.forEach((e, i) => {
    WP.push([e.t - 0.18, ...e.spot], [e.t + 0.2, ...e.spot]);
    const next = EV[i + 1];
    if (!next || next.t - e.t > 2.2) WP.push([e.t + 1.4, ...REST[i % REST.length]]);
  });
  WP.sort((a, b) => a[0] - b[0]);
  return (t) => {
    let i = 0;
    while (i < WP.length - 2 && t > WP[i + 1][0]) i++;
    const [t0, x0, y0] = WP[i];
    const [t1, x1, y1] = WP[i + 1];
    const k = smoother((t - t0) / Math.max(1e-3, t1 - t0));
    const len = Math.hypot(x1 - x0, y1 - y0);
    const bow = Math.sin(Math.PI * k) * Math.min(24, len * 0.07);
    let press = false;
    let ring = 0;
    let rx = 0;
    let ry = 0;
    for (const e of EV) {
      if (t >= e.t - 0.07 && t < e.t + 0.09) press = true;
      if (t >= e.t && t < e.t + 0.55) {
        ring = 1 - (t - e.t) / 0.55;
        [rx, ry] = e.spot;
      }
    }
    return {
      x: x0 + (x1 - x0) * k + (len ? (-(y1 - y0) / len) * bow : 0),
      y: y0 + (y1 - y0) * k + (len ? ((x1 - x0) / len) * bow : 0),
      press,
      ring,
      ringX: rx,
      ringY: ry,
    };
  };
}
