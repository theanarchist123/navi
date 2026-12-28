import * as THREE from "three";

/**
 * The scroll story: a black and white warehouse with one yellow crate in it. `beat` runs 0 to 5, one whole
 * number per chapter; the scene rests around each whole number and travels in between.
 */
export interface Stage {
  setBeat(beat: number): void;
  dispose(): void;
}

const YELLOW = 0xffdd00;
const LIGHT = new THREE.Color(0xdfe1df);
const DARK = new THREE.Color(0x08090a);
const DECK = 1; // height of the conveyor surface
const CRATE = { w: 1.9, h: 1.45, d: 1.9 };
const SHELF_SPOT = { x: 5.1, y: 5.85, z: -57 }; // where the crate ends up

type Vec = [number, number, number];
interface Key {
  cam: Vec;
  look: Vec;
  fov: number;
  crate: Vec;
  /** 0 daylight, 1 repair bench at night. */
  night: number;
  /** How far the crate is moved aside to leave room for the text, as a share of the screen. */
  aside: number;
  /** Tall screens turn this far to the right, to keep a crate seen from the side in frame. */
  turn?: number;
}

const onBelt = (z: number): Vec => [0, DECK, z];
const KEYS: Key[] = [
  { cam: [0, 11, 16], look: [0, 9.1, -10], fov: 50, crate: onBelt(-6), night: 0, aside: 0 },
  { cam: [3.1, 3.5, 0.2], look: [0, 1.75, -6], fov: 42, crate: onBelt(-6), night: 0, aside: 0.2 },
  { cam: [-2.9, 2.5, -14.5], look: [0, 2.1, -22.5], fov: 46, crate: onBelt(-21), night: 0, aside: 0.2, turn: 1 },
  { cam: [0, 17, -36], look: [0, 0, -39.5], fov: 44, crate: onBelt(-39), night: 0, aside: 0.18 },
  { cam: [2.6, 4.6, -49], look: [0, 3.1, -57], fov: 40, crate: onBelt(-57), night: 1, aside: 0.2 },
  { cam: [-13, 25, -31], look: [5, 3, -57], fov: 42, crate: [SHELF_SPOT.x, SHELF_SPOT.y, SHELF_SPOT.z], night: 0, aside: 0.16 },
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixVec = (a: Vec, b: Vec, t: number): Vec => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/** Repeatable randomness, so the shelves look the same on every visit. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function drawn(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The NAVI mark: two uprights and a diagonal. */
function mark(c: CanvasRenderingContext2D, x: number, y: number, s: number, uprights: string, diagonal: string) {
  const poly = (points: [number, number][], fill: string) => {
    c.fillStyle = fill;
    c.beginPath();
    points.forEach(([px, py], i) => (i ? c.lineTo(x + px * s, y + py * s) : c.moveTo(x + px * s, y + py * s)));
    c.fill();
  };
  poly([[0, 0.42], [0.3, 0.62], [0.3, 0.86], [0, 1]], uprights);
  poly([[1, 0.58], [0.7, 0.38], [0.7, 0.14], [1, 0]], uprights);
  poly([[0, 0], [0.24, 0], [1, 0.72], [1, 1], [0.76, 1], [0, 0.28]], diagonal);
}

function buildCrate() {
  const group = new THREE.Group();
  const face = drawn(512, 392, (c) => {
    c.fillStyle = "#FFDD00";
    c.fillRect(0, 0, 512, 392);
    mark(c, 40, 60, 190, "#0b0b0b", "#0b0b0b");
    c.fillStyle = "#fff";
    c.fillRect(290, 200, 182, 132);
    c.fillStyle = "#0b0b0b";
    c.font = "800 34px 'Archivo Variable', Arial, sans-serif";
    c.fillText("CB-204", 306, 242);
    for (let i = 0, x = 306; x < 456; i++) {
      const w = [3, 6, 2, 8, 4][i % 5]!;
      c.fillRect(x, 260, w, 54);
      x += w + [4, 3, 6][i % 3]!;
    }
    c.fillRect(0, 380, 512, 12);
  });
  const side = new THREE.MeshStandardMaterial({ map: face, roughness: 0.62, emissive: 0xffffff, emissiveMap: face, emissiveIntensity: 0.2 });
  const plain = new THREE.MeshStandardMaterial({ color: YELLOW, roughness: 0.62, emissive: YELLOW, emissiveIntensity: 0.2 });
  const inside = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
  const { w, h, d } = CRATE;
  const t = 0.07;
  const add = (size: Vec, at: Vec, material: THREE.Material | THREE.Material[]) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...at);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  add([w, t, d], [0, t / 2, 0], inside);
  add([w, h, t], [0, h / 2, d / 2 - t / 2], [plain, plain, plain, plain, side, inside]);
  add([w, h, t], [0, h / 2, -d / 2 + t / 2], [plain, plain, plain, plain, inside, side]);
  add([t, h, d - t * 2], [w / 2 - t / 2, h / 2, 0], [side, inside, plain, plain, plain, plain]);
  add([t, h, d - t * 2], [-w / 2 + t / 2, h / 2, 0], [inside, side, plain, plain, plain, plain]);

  // Two flaps hinged on the long edges.
  const flaps = [-1, 1].map((dir) => {
    const hinge = new THREE.Group();
    hinge.position.set((dir * w) / 2, h, 0);
    const flap = new THREE.Mesh(new THREE.BoxGeometry(w / 2, t, d), plain);
    flap.position.set((-dir * w) / 4, t / 2, 0);
    flap.castShadow = true;
    hinge.add(flap);
    group.add(hinge);
    return { hinge, dir };
  });
  return { group, flaps };
}

function buildBoard() {
  const group = new THREE.Group();
  const rand = random(77);
  const traces = drawn(1024, 1024, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, 1024, 1024);
    c.strokeStyle = "#FFDD00";
    c.fillStyle = "#FFDD00";
    c.lineJoin = "round";
    for (let i = 0; i < 46; i++) {
      c.lineWidth = i % 5 === 0 ? 9 : 4;
      const lane = 60 + i * 20;
      const bend = 180 + rand() * 260;
      const shift = (rand() > 0.5 ? 1 : -1) * (40 + rand() * 120);
      const flip = i % 2 === 1;
      const p = (a: number, b: number): [number, number] => (flip ? [a, b] : [b, a]);
      c.beginPath();
      c.moveTo(...p(lane, 30));
      c.lineTo(...p(lane, bend));
      c.lineTo(...p(lane + shift, bend + Math.abs(shift)));
      c.lineTo(...p(lane + shift, 700 + rand() * 280));
      c.stroke();
      const [x, y] = p(lane, 30);
      c.beginPath();
      c.arc(x, y, 10, 0, 7);
      c.fill();
    }
  });
  const base = new THREE.MeshStandardMaterial({ color: 0x101312, roughness: 0.45, metalness: 0.2 });
  const top = new THREE.MeshStandardMaterial({ color: 0x101312, emissive: 0xffffff, emissiveMap: traces, emissiveIntensity: 0, roughness: 0.45 });
  const plate = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 1.55), [base, base, top, base, base, base]);
  group.add(plate);
  const chip = new THREE.MeshStandardMaterial({ color: 0x1b1d1e, roughness: 0.35, metalness: 0.4 });
  const pale = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.5 });
  const parts: [number, number, number, number, number, THREE.Material][] = [
    [0.1, -0.08, 0.5, 0.1, 0.5, chip], [-0.5, 0.45, 0.26, 0.09, 0.34, chip], [0.55, 0.5, 0.2, 0.2, 0.2, pale],
    [-0.52, -0.5, 0.18, 0.26, 0.18, pale], [-0.24, -0.55, 0.18, 0.26, 0.18, pale], [0.58, -0.5, 0.22, 0.08, 0.42, chip], [0.05, 0.55, 0.36, 0.07, 0.12, pale],
  ];
  for (const [x, z, w, h, d, material] of parts) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, 0.03 + h / 2, z);
    group.add(mesh);
  }
  return { group, top };
}

export function createStage(host: HTMLElement, tag: HTMLElement, options: { reducedMotion: boolean }): Stage {
  const small = host.clientWidth < 760;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const sky = LIGHT.clone();
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 18, 105);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 160);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x9a9d9b, 2.1);
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 80 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.04;
  const lamp = new THREE.SpotLight(0xfff3c0, 0, 26, 0.62, 0.7, 1.2);
  scene.add(hemi, sun, sun.target, lamp, lamp.target);

  // ---- floor with painted lettering
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(220, 260), new THREE.MeshStandardMaterial({ color: 0xc9cbc8, roughness: 0.85 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = -40;
  floor.receiveShadow = true;
  scene.add(floor);
  const paint = drawn(1024, 256, (c) => {
    c.fillStyle = "#0b0b0b";
    c.font = "900 210px 'Archivo Variable', Arial, sans-serif";
    c.textAlign = "center";
    c.fillText("ISSUED", 512, 204, 1000);
  });
  const lettering = new THREE.Mesh(new THREE.PlaneGeometry(9.4, 2.35), new THREE.MeshBasicMaterial({ map: paint, transparent: true }));
  lettering.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  lettering.position.set(2.75, 0.02, -39.5);
  scene.add(lettering);

  // ---- racks and boxes, drawn as instances
  const rand = random(20411);
  const rows = small ? [-6.45, -5.1, 5.1, 6.45, -14.2, 14.2, 15.55] : [-24.6, -23.3, -15.55, -14.2, -6.45, -5.1, 5.1, 6.45, 14.2, 15.55, 23.3, 24.6];
  const bay = 3;
  const firstZ = 9;
  const bays = small ? 30 : 36;
  const levels = [0.25, 2.1, 3.95, 5.8];
  const steel: { size: Vec; at: Vec }[] = [];
  const boxes: { size: Vec; at: Vec; shade: number }[] = [];
  for (const x of rows) {
    for (const y of levels) steel.push({ size: [1.25, 0.1, bay * bays], at: [x, y, firstZ - (bay * bays) / 2] });
    for (let b = 0; b <= bays; b++) {
      const z = firstZ - b * bay;
      for (const dx of [-0.6, 0.6]) steel.push({ size: [0.09, 6.4, 0.12], at: [x + dx, 3.2, z] });
      if (b === bays) continue;
      for (const y of levels) {
        let along = 0.16;
        while (along < bay - 0.6) {
          const w = 0.55 + rand() * 0.85;
          if (along + w > bay - 0.1) break;
          const h = 0.5 + rand() * (y > 5 ? 0.95 : 0.9);
          const at: Vec = [x, y + 0.05 + h / 2, z - along - w / 2];
          const reserved = x === SHELF_SPOT.x && y === levels[3] && Math.abs(at[2] - SHELF_SPOT.z) < 1.9;
          if (rand() > 0.09 && !reserved) boxes.push({ size: [1.02, h, w], at, shade: rand() });
          along += w + 0.07;
        }
      }
    }
  }
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const place = (mesh: THREE.InstancedMesh, i: number, size: Vec, at: Vec) => mesh.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion(), new THREE.Vector3(...size)));
  const rackMesh = new THREE.InstancedMesh(cube, new THREE.MeshStandardMaterial({ color: 0x121314, roughness: 0.6 }), steel.length);
  steel.forEach((s, i) => place(rackMesh, i, s.size, s.at));
  const boxMesh = new THREE.InstancedMesh(cube, new THREE.MeshStandardMaterial({ roughness: 0.85 }), boxes.length);
  const shades = [0xffffff, 0xf1f2f0, 0xd5d7d4, 0xb4b7b4, 0x7e8280, 0x2a2c2d].map((h) => new THREE.Color(h));
  boxes.forEach((b, i) => {
    place(boxMesh, i, b.size, b.at);
    boxMesh.setColorAt(i, shades[Math.floor(b.shade * shades.length)]!);
  });
  for (const mesh of [rackMesh, boxMesh]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  // ---- conveyor
  const beltLength = 74;
  const beltZ = 10 - beltLength / 2;
  const dark = new THREE.MeshStandardMaterial({ color: 0x18191a, roughness: 0.5 });
  for (const x of [-1.2, 1.2]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, beltLength), dark);
    rail.position.set(x, DECK - 0.1, beltZ);
    rail.castShadow = true;
    scene.add(rail);
  }
  const rollers = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.1, 2.28, small ? 8 : 14), new THREE.MeshStandardMaterial({ color: 0xf0f1ef, roughness: 0.35, metalness: 0.25 }), Math.floor(beltLength / 0.34));
  const lying = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
  for (let i = 0; i < rollers.count; i++) rollers.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(0, DECK - 0.1, 10 - i * 0.34), lying, new THREE.Vector3(1, 1, 1)));
  rollers.castShadow = rollers.receiveShadow = true;
  rollers.frustumCulled = false;
  scene.add(rollers);
  const legs = new THREE.InstancedMesh(cube, dark, Math.floor(beltLength / 3) * 2);
  for (let i = 0; i < legs.count; i++) place(legs, i, [0.12, DECK, 0.12], [i % 2 ? 1.2 : -1.2, DECK / 2, 9 - Math.floor(i / 2) * 3]);
  legs.frustumCulled = false;
  scene.add(legs);

  // ---- approval gate
  const gateZ = -23.2;
  const gate = new THREE.Group();
  gate.position.set(0, 0, gateZ);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.3, 0.42), dark);
  post.position.set(1.85, 1.65, 0);
  post.castShadow = true;
  const stripes = drawn(512, 64, (c) => {
    c.fillStyle = "#fff";
    c.fillRect(0, 0, 512, 64);
    c.fillStyle = "#0b0b0b";
    for (let x = -64; x < 512; x += 96) {
      c.beginPath();
      c.moveTo(x, 64);
      c.lineTo(x + 48, 64);
      c.lineTo(x + 96, 0);
      c.lineTo(x + 48, 0);
      c.fill();
    }
  });
  const arm = new THREE.Group();
  arm.position.set(1.85, 2.15, 0.28);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(4, 0.3, 0.12), new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.6 }));
  boom.position.x = -1.9;
  boom.castShadow = true;
  arm.add(boom);
  const signal = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 16), new THREE.MeshBasicMaterial({ color: 0x333333 }));
  signal.position.set(1.85, 3.55, 0);
  gate.add(post, arm, signal);
  scene.add(gate);

  const { group: crate, flaps } = buildCrate();
  const { group: board, top: boardTop } = buildBoard();
  scene.add(crate, board);

  // ---- frame loop
  let width = 0;
  let height = 0;
  const resize = () => {
    width = host.clientWidth;
    height = host.clientHeight;
    renderer.setSize(width, height);
    camera.aspect = width / Math.max(1, height);
  };
  resize();

  let target = 0;
  let beat = 0;
  let pointerX = 0;
  let pointerY = 0;
  let easedX = 0;
  let easedY = 0;
  let frame = 0;
  let visible = true;
  let last = performance.now();
  const began = last;
  const stop = new THREE.Color(0xe5231b);
  const go = new THREE.Color(YELLOW);
  const point = new THREE.Vector3();

  const draw = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const still = options.reducedMotion;
    beat = still ? Math.round(target) : beat + (target - beat) * (1 - Math.exp(-dt * 7));
    easedX += (pointerX - easedX) * (1 - Math.exp(-dt * 3));
    easedY += (pointerY - easedY) * (1 - Math.exp(-dt * 3));
    const intro = still ? 1 : 1 - (1 - clamp01((now - began) / 2200)) ** 4;

    const i = Math.min(KEYS.length - 2, Math.floor(beat));
    const from = KEYS[i]!;
    const to = KEYS[i + 1]!;
    const t = smooth(0.24, 0.8, beat - i);
    const night = mix(from.night, to.night, t);
    const portrait = width < height;

    const [cx, cy, cz] = mixVec(from.crate, to.crate, t);
    const lift = i === 4 ? Math.sin(Math.PI * t) * 3 : 0; // clears the rack on its way to the shelf
    crate.position.set(cx, cy + lift + (1 - intro) * 14, cz);
    crate.rotation.y = i === 4 ? (t * Math.PI) / 2 : 0;

    // The box opens and the board rises while the repair chapter is on screen.
    const open = smooth(3.7, 3.95, beat) * (1 - smooth(4.32, 4.5, beat));
    const rise = smooth(3.82, 4.12, beat) * (1 - smooth(4.22, 4.42, beat));
    for (const { hinge, dir } of flaps) hinge.rotation.z = -dir * open * 2.2;
    board.visible = open > 0.02;
    board.position.set(cx, cy + 0.5 + rise * 2.35 + (still ? 0 : Math.sin(now / 900) * 0.05 * rise), cz);
    board.rotation.set(rise * 0.95, rise * (still ? 0.5 : 0.5 + Math.sin(now / 2600) * 0.35), 0);
    boardTop.emissiveIntensity = rise * 1.5;

    const allowed = smooth(1.62, 1.96, beat);
    arm.rotation.z = -allowed * 1.45;
    (signal.material as THREE.MeshBasicMaterial).color.lerpColors(stop, go, allowed);

    sky.lerpColors(LIGHT, DARK, night);
    const fog = scene.fog as THREE.Fog;
    fog.color.copy(sky);
    fog.near = mix(18, 7, night);
    fog.far = mix(105, 34, night);
    hemi.intensity = mix(2.1, 0.16, night);
    sun.intensity = mix(2.4, 0.12, night);
    sun.position.set(cx - 14, 30, cz + 12);
    sun.target.position.set(cx, 0, cz - 4);
    lamp.intensity = night * 170;
    lamp.position.set(cx + 1.5, 11, cz + 3);
    lamp.target.position.set(cx, 1.6, cz);

    const cam = mixVec(from.cam, to.cam, t);
    const look = mixVec(from.look, to.look, t);
    const reach = 1 + night * -0.4;
    camera.position.set(cam[0] + easedX * 0.9 * reach, cam[1] - easedY * 0.5 + (1 - intro) * 5, cam[2] + (1 - intro) * 9);
    // Tall screens see less sideways, so the lens opens up a little.
    camera.fov = mix(from.fov, to.fov, t) * (portrait ? 1.22 : 1);
    camera.lookAt(look[0] + (portrait ? mix(from.turn ?? 0, to.turn ?? 0, t) : 0), look[1], look[2]);
    const aside = mix(from.aside, to.aside, t);
    if (portrait) camera.setViewOffset(width, height, 0, Math.max(aside, 0.06) * height * 0.9, width, height);
    else camera.setViewOffset(width, height, -aside * width, 0, width, height);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);

    // The label follows the crate.
    point.set(crate.position.x, crate.position.y + CRATE.h + 0.25 + open * 0.2, crate.position.z).project(camera);
    const x = ((point.x + 1) / 2) * width;
    const y = ((1 - point.y) / 2) * height;
    tag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    tag.style.opacity = String(point.z < 1 && intro > 0.9 && rise < 0.1 ? 1 : 0);
    if (visible) frame = requestAnimationFrame(draw);
  };

  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || options.reducedMotion) return;
    pointerX = (e.clientX / window.innerWidth) * 2 - 1;
    pointerY = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", onPointer, { passive: true });
  // Nothing is drawn while the story is off screen.
  const watcher = new IntersectionObserver(([entry]) => {
    const next = entry!.isIntersecting;
    if (next && !visible) {
      last = performance.now();
      frame = requestAnimationFrame(draw);
    }
    visible = next;
  });
  watcher.observe(host);
  frame = requestAnimationFrame(draw);

  return {
    setBeat(next) {
      target = Math.min(KEYS.length - 1, Math.max(0, next));
    },
    dispose() {
      visible = false;
      cancelAnimationFrame(frame);
      watcher.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointer);
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const m of [mesh.material ?? []].flat()) {
          (m as THREE.MeshStandardMaterial).map?.dispose();
          (m as THREE.MeshStandardMaterial).emissiveMap?.dispose();
          m.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
