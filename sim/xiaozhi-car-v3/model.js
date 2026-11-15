// The geometry. Everything that is printed comes from the V3 print file itself (v3-print.js, exported from
// V3版本.3mf by mf_export.py): the three-lobed base cover, the yellow bevel ring gear and pinion, the black yaw
// bracket, the two purple parallel links, the purple head shell with its screen frame, lime bezel, magazine, side
// plate and slats, and the pop-up launcher carriage with its horns and yellow fin. The bought parts are built from
// code: three 60 mm omni wheels, the lime skirt of the chassis underneath, motors and the electronics (x-ray).
// update(pose) poses it all from the firmware's servo angles and the chassis' wheel spins.
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {toCreasedNormals} from 'three/addons/utils/BufferGeometryUtils.js';
import {GEO, P} from './firmware.js';
import {META, PARTS, PIVOTS} from './v3-print.js';

const D2R = Math.PI / 180;
export const COL = {
  purple: '#A100FF',
  lime: '#6EE53C',
  yellow: '#D9E411',
  black: '#2a2a2e',
  roller: '#1b1b1e',
  servo: '#3f6fd8',
  pcb: '#1f5e45',
  module: '#c9ccd2',
  can: '#b9bec6',
};
// how far the launcher carriage tips up about its back-top edge when the hatch servo is fully open: the photos show
// the yellow muzzle frame clearing the head's top by about one launcher height
export const LID_POP = 24 * D2R;

const std = (color, o = {}) => new THREE.MeshStandardMaterial({color, roughness: 0.55, metalness: 0, envMapIntensity: 0.6, ...o});
const b64 = (s) => {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
};

/** One printed part as a geometry in the car frame (metres). */
function partGeometry(p) {
  const q = new Int16Array(b64(p.p));
  const pos = new Float32Array(q.length);
  for (let i = 0; i < q.length; i += 3) {
    pos[i] = q[i] * 1e-5 + p.c[0];
    pos[i + 1] = q[i + 1] * 1e-5 + p.c[1];
    pos[i + 2] = q[i + 2] * 1e-5 + p.c[2];
  }
  const idx = p.u32 ? new Uint32Array(b64(p.i)) : new Uint16Array(b64(p.i));
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g = toCreasedNormals(g, 38 * D2R);
  g.computeBoundingSphere();
  return g;
}

export function buildCar() {
  const root = new THREE.Group();
  const shells = [];
  const matCache = {};
  const printMat = (colour, shell) => {
    const k = colour + (shell ? 's' : '');
    if (!matCache[k]) {
      matCache[k] = std(colour, {roughness: colour === COL.black ? 0.6 : 0.48});
      if (shell) shells.push(matCache[k]);
    }
    return matCache[k];
  };
  const M = {
    lime: std(COL.lime, {roughness: 0.45}),
    skirt: std(COL.lime, {roughness: 0.45}),
    black: std(COL.black, {roughness: 0.6}),
    roller: std(COL.roller, {roughness: 0.7}),
    servo: std(COL.servo, {roughness: 0.5}),
    pcb: std(COL.pcb, {roughness: 0.6}),
    module: std(COL.module, {roughness: 0.35, metalness: 0.6}),
    can: std(COL.can, {roughness: 0.35, metalness: 0.7}),
    gear: std('#d4a640', {roughness: 0.4, metalness: 0.5}),
    battery: std('#3b4250', {roughness: 0.6}),
    glow: std('#ff5a1f', {emissive: '#ff5a1f', emissiveIntensity: 0, roughness: 0.4}),
  };
  shells.push(M.skirt);
  const add = (parent, geo, mat, pos = [0, 0, 0], rot = [0, 0, 0], shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const anchor = (parent, pos) => {
    const a = new THREE.Object3D();
    a.position.set(...pos);
    parent.add(a);
    return a;
  };
  const anchors = {};
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  // a pivot group at p (in its parent's frame) whose children keep car-frame coordinates via an inner offset
  const pivot = (parent, p) => {
    const g = new THREE.Group();
    g.position.set(...p);
    parent.add(g);
    const inner = new THREE.Group();
    inner.position.set(-p[0], -p[1], -p[2]);
    g.add(inner);
    return {g, inner};
  };

  // ---------------------------------------------------------------- groups and the printed parts
  const base = new THREE.Group();
  root.add(base);
  const yaw = pivot(base, PIVOTS.yaw);
  const link1 = pivot(yaw.inner, PIVOTS.link1);
  const link2 = pivot(yaw.inner, PIVOTS.link2);
  const head = new THREE.Group();
  yaw.inner.add(head);
  const lid = pivot(head, PIVOTS.lid);
  const gear11 = pivot(lid.inner, PIVOTS.gear11);
  const holder = {base, cover: base, yaw: yaw.inner, link1: link1.inner, link2: link2.inner, head, lid: lid.inner};
  const meshes = {};
  for (const p of PARTS) {
    let parent = holder[p.group];
    if (p.id === '11') parent = gear11.inner;
    meshes[p.id] = add(parent, partGeometry(p), printMat(p.colour, p.shell));
  }
  const strip = meshes['57'];

  // ---------------------------------------------------------------- the chassis under the cover: lime skirt
  const lathe = (pts, seg = 72) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  const R = 0.054;
  add(base, lathe([[0.0, 0.021], [R - 0.004, 0.021], [R, 0.024], [R + 0.001, 0.031], [R - 0.002, 0.0345], [0.0, 0.0345]]), M.skirt);
  add(base, new THREE.BoxGeometry(0.012, 0.005, 0.004), M.black, [0, 0.028, R + 0.0005]);
  // wheel brackets from the skirt out to each axle
  GEO.phi.forEach((f) => {
    const r = GEO.contactR - GEO.wheelW / 2 - 0.006;
    add(base, new THREE.BoxGeometry(0.03, 0.016, 0.014), M.black, [Math.sin(f) * (r - 0.004), GEO.wheelR, Math.cos(f) * (r - 0.004)], [0, f, 0]);
  });

  // ---------------------------------------------------------------- the three omni wheels (bought, 60 mm)
  const rollerGeo = lathe(
    [[0.0, -0.0075], [0.0035, -0.0074], [0.0048, -0.005], [GEO.rollerR, 0.0], [0.0048, 0.005], [0.0035, 0.0074], [0.0, 0.0075]],
    16,
  );
  const wheels = GEO.phi.map((f, i) => {
    const mount = new THREE.Group();
    mount.position.set(Math.sin(f) * GEO.contactR, GEO.wheelR, Math.cos(f) * GEO.contactR);
    mount.rotation.y = f + Math.PI / 2;
    base.add(mount);
    const spin = new THREE.Group();
    mount.add(spin);
    const plate = new THREE.CylinderGeometry(0.023, 0.023, 0.003, 40);
    for (const s of [-1, 1]) add(spin, plate, M.lime, [s * 0.0105, 0, 0], [0, 0, Math.PI / 2]);
    add(spin, new THREE.CylinderGeometry(0.015, 0.015, 0.018, 32), M.lime, [0, 0, 0], [0, 0, Math.PI / 2]);
    for (let k = 0; k < 4; k++) add(spin, new THREE.BoxGeometry(0.0255, 0.004, 0.044), M.lime, [0, 0, 0], [(k * Math.PI) / 4, 0, 0]);
    add(spin, new THREE.CylinderGeometry(0.006, 0.006, 0.026, 20), M.black, [0, 0, 0], [0, 0, Math.PI / 2]);
    const rollers = [];
    for (let row = 0; row < 2; row++) {
      for (let k = 0; k < 8; k++) {
        const a = ((k + row * 0.5) / 8) * Math.PI * 2;
        const piv = new THREE.Group();
        piv.rotation.x = a;
        spin.add(piv);
        const h = new THREE.Group();
        h.position.set((row ? 1 : -1) * 0.0058, 0, GEO.wheelR - GEO.rollerR);
        piv.add(h);
        // the lathe axis (y) is already the rim tangent here: the holder sits on +z, the axle is x
        rollers.push(add(h, rollerGeo, M.roller));
      }
    }
    anchors[['wheelL', 'wheelR', 'wheelB'][i]] = anchor(mount, [0, GEO.wheelR + 0.002, 0]);
    return {spin, rollers};
  });

  // ---------------------------------------------------------------- electronics and motors (x-ray only)
  const inner = new THREE.Group();
  base.add(inner);
  const motors = GEO.phi.map((f, i) => {
    const g = new THREE.Group();
    g.position.set(Math.sin(f) * 0.044, GEO.wheelR, Math.cos(f) * 0.044);
    g.rotation.y = f + Math.PI / 2;
    inner.add(g);
    add(g, new THREE.CylinderGeometry(0.006, 0.006, 0.015, 24), M.can, [0.006, 0, 0], [0, 0, Math.PI / 2]);
    add(g, new THREE.BoxGeometry(0.01, 0.012, 0.012), M.gear, [-0.0065, 0, 0]);
    add(g, new THREE.CylinderGeometry(0.0015, 0.0015, 0.014, 10), M.can, [-0.017, 0, 0], [0, 0, Math.PI / 2]);
    const glow = add(g, new THREE.CylinderGeometry(0.0062, 0.0062, 0.004, 24), M.glow.clone(), [0.015, 0, 0], [0, 0, Math.PI / 2], false);
    anchors[['motorL', 'motorR', 'motorB'][i]] = anchor(g, [0.006, 0.008, 0]);
    return {glow};
  });
  const board = new THREE.Group();
  board.position.set(0, 0.046, -0.004);
  inner.add(board);
  add(board, new RoundedBoxGeometry(0.06, 0.0016, 0.07, 2, 0.003), M.pcb);
  add(board, new THREE.BoxGeometry(0.0254, 0.0016, 0.063), M.black, [0, 0.009, 0]);
  add(board, new THREE.BoxGeometry(0.018, 0.0032, 0.025), M.module, [0, 0.0115, 0.014]);
  for (const s of [-1, 1]) add(board, new THREE.BoxGeometry(0.0026, 0.008, 0.056), M.black, [s * 0.0115, 0.004, 0]);
  add(board, new THREE.BoxGeometry(0.014, 0.0014, 0.014), std('#5c3fb0'), [0.022, 0.0016, 0.024]);
  add(board, new THREE.BoxGeometry(0.018, 0.0014, 0.018), std('#5c3fb0'), [-0.021, 0.0016, 0.022]);
  anchors.esp = anchor(board, [0, 0.013, 0.01]);
  anchors.mic = anchor(board, [0.022, 0.003, 0.024]);
  for (const s of [-1, 1]) add(inner, new THREE.CylinderGeometry(0.009, 0.009, 0.065, 24), M.battery, [s * 0.0095, 0.03, -0.004], [Math.PI / 2, 0, 0]);
  anchors.battery = anchor(inner, [0.019, 0.032, -0.03]);

  // ---------------------------------------------------------------- the three SG90 servos (bought, not in the print)
  // positions are read off the printed brackets they sit in; the shaft (local +y) points at what each one drives
  const asm = (x, y, z) => [x * 0.001, z * 0.001 + 0.08375, -y * 0.001];
  const sg90 = (parent, pos, rot) => {
    const g = new THREE.Group();
    g.position.set(...pos);
    g.rotation.set(...rot);
    parent.add(g);
    add(g, new THREE.BoxGeometry(0.0228, 0.0225, 0.0122), M.servo, [0, -0.002, 0]);
    add(g, new THREE.BoxGeometry(0.032, 0.0025, 0.0122), M.servo, [0, 0.0045, 0]);
    add(g, new THREE.CylinderGeometry(0.0025, 0.0025, 0.004, 12), std('#f2f2f2'), [0.0058, 0.0115, 0]);
    add(g, new THREE.BoxGeometry(0.004, 0.0015, 0.016), std('#f2f2f2'), [0.0058, 0.0138, 0]);
    return g;
  };
  sg90(yaw.inner, asm(-14, 22, 16), [0, 0, -Math.PI / 2]); // yaw: drives the bevel pinion along +x
  sg90(yaw.inner, asm(-8, 26, 38), [0, 0, Math.PI / 2]); // pitch: horn on the parallel links at x = -20
  sg90(head, asm(1, 0.7, 76), [0, 0, 0]); // hatch: upright in its black bracket under the carriage

  // ---------------------------------------------------------------- the LCD in the lime bezel
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 240;
  screenCanvas.height = 320;
  const screenTex = new THREE.CanvasTexture(screenCanvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  const screenMat = new THREE.MeshStandardMaterial({color: '#000', emissive: '#ffffff', emissiveMap: screenTex, emissiveIntensity: 0.92, roughness: 0.25});
  add(head, new THREE.PlaneGeometry(GEO.screen.w, GEO.screen.h), screenMat, PIVOTS.lcd, [0, 0, 0], false);

  // ---------------------------------------------------------------- anchors for the labels and the BB
  anchors.screen = anchor(head, [PIVOTS.lcd[0], PIVOTS.lcd[1] + 0.03, PIVOTS.lcd[2]]);
  anchors.launcher = anchor(lid.inner, [PIVOTS.muzzle[0], PIVOTS.muzzle[1] + 0.012, PIVOTS.muzzle[2] - 0.02]);
  anchors.hatch = anchor(lid.inner, [0, PIVOTS.lid[1] + 0.02, PIVOTS.lid[2] + 0.01]);
  anchors.pitch = anchor(link2.inner, [0.025, PIVOTS.link2[1], PIVOTS.link2[2] + 0.02]);
  anchors.yaw = anchor(yaw.inner, [0.03, META.coverTop + 0.008, 0]);
  const muzzle = anchor(lid.inner, PIVOTS.muzzle);

  // ---------------------------------------------------------------- pose
  const L = META.linkLen;
  const update = (s) => {
    root.position.set(s.x, 0, s.z);
    root.rotation.y = s.heading;
    wheels.forEach((wh, i) => {
      wh.spin.rotation.x = s.spin[i];
      for (const r of wh.rollers) r.rotation.y = s.roll[i];
    });
    motors.forEach((m, i) => (m.glow.material.emissiveIntensity = Math.min(0.9, Math.abs(s.speeds[i]) / 110)));
    // yaw: the bracket turns on the ring gear
    yaw.g.rotation.y = (s.yaw - P.yaw.center) * D2R;
    // pitch: two equal parallel links, so the head rides a 42 mm arc without tilting
    const th = (s.pitch - P.pitch.center) * D2R;
    link1.g.rotation.x = -th;
    link2.g.rotation.x = -th;
    head.position.set(0, L * Math.sin(th), L * (Math.cos(th) - 1));
    // hatch: the launcher carriage tips up about its back edge
    const open = (P.hatch.closed - s.hatch) / (P.hatch.closed - P.hatch.open);
    lid.g.rotation.x = -open * LID_POP;
    gear11.g.rotation.y = s.flywheel;
    strip.position.z = s.fireSpeed ? Math.sin(s.flywheel * 2) * 0.003 : 0;
  };
  const setXray = (k) => {
    const op = 1 - 0.86 * k;
    for (const m of shells) {
      const t = op < 0.995;
      if (m.transparent !== t) {
        m.transparent = t;
        m.needsUpdate = true;
      }
      m.opacity = op;
      m.depthWrite = !t;
    }
    inner.visible = k > 0.02;
  };
  setXray(0);

  return {root, update, setXray, anchors, muzzle, screenCanvas, screenTex};
}
