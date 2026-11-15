// The studio: a pale cool backdrop, a gridded floor that fades into it, soft shadows that follow the rover, the path it
// has driven as a ribbon on the floor, a velocity arrow per wheel and one for the body, and the BBs in flight.
// frame(state, cam) poses the car and draws one frame.
import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {GEO} from './firmware.js';
import {buildCar} from './model.js';

const V3 = THREE.Vector3;
export const SCOL = {bg: '#e9ebf0', floor: '#e3e6ec', grid: '#c9cdd8', major: '#b3b8c6', accent: '#ff5a1f', blue: '#3f6fd8', idle: '#9aa0ad'};

const FLOOR_VERT = /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FLOOR_FRAG = /* glsl */ `uniform vec3 uF; uniform vec3 uG; uniform vec3 uM; uniform vec3 uBg; uniform vec3 uC; varying vec3 vW;
  float line(float x, float w){ float d = abs(fract(x - 0.5) - 0.5) / fwidth(x); return 1.0 - clamp(d - w, 0.0, 1.0); }
  void main(){
    vec2 p = vW.xz;
    float minor = max(line(p.x / 0.05, 0.1), line(p.y / 0.05, 0.1));
    float major = max(line(p.x / 0.25, 0.35), line(p.y / 0.25, 0.35));
    vec3 col = mix(uF, uG, minor * 0.55);
    col = mix(col, uM, major * 0.8);
    float d = length(p - uC.xz);
    // smoothstep(a, b) with a > b returns 0 on ANGLE/D3D: keep a < b
    gl_FragColor = vec4(mix(col, uBg, smoothstep(0.9, 3.2, d)), 1.0);
  }`;

export function createStage({canvas}) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance'});
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SCOL.bg);
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.01, 40);
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, {type: THREE.HalfFloatType, samples: 8}));
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new OutputPass());

  {
    const env = new THREE.Scene();
    env.background = new THREE.Color('#e4e7ee');
    const box = (w, h, pos, k) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({color: new THREE.Color(0.97, 0.98, 1).multiplyScalar(k), side: THREE.DoubleSide}));
      m.position.copy(pos);
      m.lookAt(0, 0, 0);
      env.add(m);
    };
    box(12, 12, new V3(0, 14, 2), 2.2);
    box(3, 14, new V3(-12, 4, 6), 2.6);
    box(3, 14, new V3(12, 4, -4), 1.8);
    box(18, 2, new V3(0, 2, 14), 1.4);
    const g = new THREE.Mesh(new THREE.CircleGeometry(40, 32), new THREE.MeshBasicMaterial({color: '#c7cbd6', side: THREE.DoubleSide}));
    g.rotation.x = -Math.PI / 2;
    g.position.y = -2;
    env.add(g);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(env, 0.02).texture;
    scene.environmentIntensity = 0.9;
    pm.dispose();
  }
  const SUN_DIR = new V3(-0.4, 0.85, 0.35).normalize();
  const sun = new THREE.DirectionalLight('#fffaf2', 2.1);
  sun.castShadow = true;
  const EXT = 0.32;
  Object.assign(sun.shadow.camera, {left: -EXT, right: EXT, top: EXT, bottom: -EXT, near: 0.05, far: 4});
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 8;
  sun.shadow.blurSamples = 16;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.0004;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight('#ffffff', '#cdd2dd', 0.7));

  const floorMat = new THREE.ShaderMaterial({
    vertexShader: FLOOR_VERT,
    fragmentShader: FLOOR_FRAG,
    uniforms: {uF: {value: new THREE.Color(SCOL.floor)}, uG: {value: new THREE.Color(SCOL.grid)}, uM: {value: new THREE.Color(SCOL.major)}, uBg: {value: new THREE.Color(SCOL.bg)}, uC: {value: new V3()}},
    toneMapped: false,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const shade = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.ShadowMaterial({color: '#4b5160', opacity: 0.32, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8}),
  );
  shade.rotation.x = -Math.PI / 2;
  shade.receiveShadow = true;
  scene.add(shade);

  // ---------------------------------------------------------------- the path ribbon
  const MAXP = 4000;
  const tPos = new Float32Array(MAXP * 2 * 3);
  const tIdx = [];
  for (let i = 0; i < MAXP - 1; i++) {
    const a = i * 2;
    tIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
  trailGeo.setIndex(tIdx);
  const trailMat = new THREE.MeshBasicMaterial({color: SCOL.accent, transparent: true, opacity: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -10, depthWrite: false});
  const trail = new THREE.Mesh(trailGeo, trailMat);
  trail.frustumCulled = false;
  scene.add(trail);
  let trailLen = -1;
  const setTrail = (pts, k) => {
    trailMat.opacity = 0.75 * k;
    trail.visible = k > 0.01;
    if (pts.length === trailLen || !trail.visible) return;
    trailLen = pts.length;
    const W = 0.0035;
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i];
      const [x0, z0] = pts[Math.max(0, i - 1)];
      const [x1, z1] = pts[Math.min(pts.length - 1, i + 1)];
      let dx = x1 - x0;
      let dz = z1 - z0;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      tPos.set([x - dz * W, 0.0004, z + dx * W, x + dz * W, 0.0004, z - dx * W], i * 6);
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.setDrawRange(0, Math.max(0, pts.length - 1) * 6);
  };

  // ---------------------------------------------------------------- velocity arrows
  const arrow = (color) => {
    const a = new THREE.ArrowHelper(new V3(0, 0, 1), new V3(), 0.1, color, 0.018, 0.012);
    a.line.material.linewidth = 2;
    for (const m of [a.line.material, a.cone.material]) {
      m.transparent = true;
      m.depthTest = false;
      m.toneMapped = false;
    }
    a.renderOrder = 20;
    scene.add(a);
    return a;
  };
  const wheelArrows = [0, 1, 2].map(() => arrow(SCOL.accent));
  const bodyArrow = arrow(SCOL.blue);
  const setArrow = (a, origin, dir, len, k, color) => {
    a.visible = k > 0.01 && len > 0.004;
    if (!a.visible) return;
    a.position.copy(origin);
    a.setDirection(dir);
    a.setLength(len, Math.min(0.018, len * 0.45), Math.min(0.012, len * 0.3));
    a.setColor(color);
    a.line.material.opacity = k;
    a.cone.material.opacity = k;
  };

  // ---------------------------------------------------------------- BBs
  const bbMat = new THREE.MeshStandardMaterial({color: '#f4cf2a', emissive: '#f4cf2a', emissiveIntensity: 0.25, roughness: 0.3});
  const bbs = Array.from({length: 16}, () => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.003, 12, 8), bbMat);
    m.castShadow = true;
    m.visible = false;
    scene.add(m);
    return m;
  });

  const car = buildCar();
  scene.add(car.root);
  car.root.traverse((o) => {
    if (o.isMesh && o.material.transparent && o.material.opacity < 1) o.castShadow = false;
  });

  const size = {w: 1600, h: 900};
  const resize = (w, h, pr) => {
    size.w = w;
    size.h = h;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const right = new V3().crossVectors(new V3(0, 1, 0), SUN_DIR).normalize();
  const upL = new V3().crossVectors(SUN_DIR, right);
  let texel = (2 * EXT) / sun.shadow.mapSize.x;
  const tmp = new V3();
  const o = new V3();
  const dir = new V3();

  // s: model pose (see model.update) + {xray, trail, vectors, bbs:[[x,y,z]], wheelS:[m/s], twist, trailPts}
  // cam: {tx, ty, tz, az, el, d (rad, m), sy (px shift up)}
  const frame = (s, cam) => {
    car.update(s);
    car.setXray(s.xray);
    setTrail(s.trailPts, s.trail);
    // wheel arrows at the contact patches, along each wheel's drive direction, scaled 0.35 m per m/s
    const c = Math.cos(s.heading);
    const sn = Math.sin(s.heading);
    const toWorld = (lx, lz) => [s.x + lx * c + lz * sn, s.z - lx * sn + lz * c];
    for (let i = 0; i < 3; i++) {
      const f = GEO.phi[i];
      const [wx, wz] = toWorld(Math.sin(f) * (GEO.contactR + 0.016), Math.cos(f) * (GEO.contactR + 0.016));
      const tx = Math.cos(f);
      const tz = -Math.sin(f);
      const sg = Math.sign(s.wheelS[i]) || 1;
      dir.set((tx * c + tz * sn) * sg, 0, (-tx * sn + tz * c) * sg);
      o.set(wx, 0.004, wz);
      setArrow(wheelArrows[i], o, dir, Math.abs(s.wheelS[i]) * 0.35, s.vectors, s.speeds[i] !== 0 ? SCOL.accent : SCOL.idle);
    }
    const v = Math.hypot(s.twist.vx, s.twist.vz);
    if (v > 1e-4) {
      const [bx, bz] = toWorld(s.twist.vx / v, s.twist.vz / v);
      dir.set(bx - s.x, 0, bz - s.z).normalize();
    }
    o.set(s.x, 0.006, s.z);
    setArrow(bodyArrow, o, dir, v * 0.35, s.vectors, SCOL.blue);
    bbs.forEach((m, i) => {
      const p = s.bbs[i];
      m.visible = !!p;
      if (p) m.position.set(p[0], p[1], p[2]);
    });

    const tx = cam.tx;
    const ty = cam.ty;
    const tz = cam.tz;
    camera.position.set(tx + cam.d * Math.cos(cam.el) * Math.sin(cam.az), ty + cam.d * Math.sin(cam.el), tz + cam.d * Math.cos(cam.el) * Math.cos(cam.az));
    camera.lookAt(tx, ty, tz);
    camera.setViewOffset(size.w, size.h, 0, (cam.sy ?? 0) * (size.w / 1600), size.w, size.h);
    camera.updateMatrixWorld();
    floorMat.uniforms.uC.value.set(tx, 0, tz);
    tmp.set(s.x, 0.06, s.z);
    const rr = Math.round(tmp.dot(right) / texel) * texel;
    const uu = Math.round(tmp.dot(upL) / texel) * texel;
    sun.target.position.copy(right).multiplyScalar(rr).addScaledVector(upL, uu).addScaledVector(SUN_DIR, tmp.dot(SUN_DIR));
    sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 2);
    sun.target.updateMatrixWorld();
    composer.render();
  };
  const pv = new V3();
  const project = (obj) => {
    obj.getWorldPosition(pv);
    pv.project(camera);
    if (pv.z > 1) return null;
    return [(pv.x * 0.5 + 0.5) * 1600, (-pv.y * 0.5 + 0.5) * 900];
  };
  /** World position and direction of the muzzle, for spawning a BB. */
  const muzzle = () => {
    const p = new V3();
    car.muzzle.getWorldPosition(p);
    const q = new THREE.Quaternion();
    car.muzzle.getWorldQuaternion(q);
    const d = new V3(0, 0, 1).applyQuaternion(q);
    return {p: [p.x, p.y, p.z], d: [d.x, d.y, d.z]};
  };
  const setQuality = ({samples, shadow}) => {
    if (samples !== undefined)
      for (const t of [composer.renderTarget1, composer.renderTarget2]) {
        t.samples = samples;
        t.dispose();
      }
    if (shadow !== undefined) {
      sun.shadow.mapSize.set(shadow, shadow);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      texel = (2 * EXT) / shadow;
    }
  };
  return {renderer, scene, camera, composer, car, resize, frame, project, muzzle, setQuality, size};
}
