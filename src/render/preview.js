// Garage 3D kart preview: a small, separate three.js view of makeKart(livery) on a turntable.
// Created when the garage opens and fully disposed (incl. the WebGL context) when it closes,
// so it costs nothing during the race. Usage (ui handlers.preview):
//   createKartPreview(hostEl, livery) -> { update(livery), dispose(), cues }
// Round 3 heroes: the hero is the 'full' characters.js model; when a new hero is picked it
// plays its skill pose (POPCAT O mouth, MOG shades drop ...) and then cycles through a few
// expressions so the garage shows the same signature cues as the race (CHARACTERS[i].cues,
// exposed as `cues` for the UI caption). Only the body / paint changing keeps the hero calm.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { makeKart } from './kart-model.js';
import { makeToonMaterial, addOutline } from './toon.js';
import { characterById } from './characters.js';

// expression showcase after the pick (seconds per step); loops while the garage is open
const SHOW = [
  ['skill', 1.3],
  ['happy', 2.2],
  ['smug', 1.6],
  ['happy', 2.4],
  ['cheer', 1.4],
  ['happy', 2.4],
  ['focused', 1.4],
];

export function createKartPreview(host, livery, opts = {}) {
  const REAL = opts.mode === 'realistic';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  host.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: false });
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Neutral keeps the toon colours saturated (ACES washed the paint into "plastic")
  renderer.toneMapping = REAL ? THREE.ACESFilmicToneMapping : THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  let envRT = null;
  if (REAL) {
    // realistic showroom: baked studio environment (reflections on the PBR paint) + one sun
    const pm = new THREE.PMREMGenerator(renderer);
    envRT = pm.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pm.dispose();
    const sunL = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sunL.position.set(3, 5, 2);
    scene.add(sunL, new THREE.HemisphereLight(0xcfe2ff, 0x6b6a4c, 0.3));
  } else {
    scene.add(new THREE.HemisphereLight(0xcfeaff, 0x7a4cc8, 1.25));
    const sun = new THREE.DirectionalLight(0xfff3c4, 2.4);
    sun.position.set(3, 5, 2);
    scene.add(sun);
  }
  // cartoon turntable: chunky sunny-yellow plate with a pink rim and ink outline
  const disc = new THREE.Group();
  const discParts = REAL
    ? [
        new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.7, 0.14, 48), new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.55, metalness: 0.6 })),
        new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.42, 0.03, 48), new THREE.MeshStandardMaterial({ color: 0x14171b, roughness: 0.85, metalness: 0.1 })),
      ]
    : [
        new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.7, 0.14, 48), makeToonMaterial({ color: 0xff4d6d, rim: 0 })),
        new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.42, 0.03, 48), makeToonMaterial({ color: 0xffd21f, rim: 0 })),
      ];
  discParts[0].position.y = -0.07;
  discParts[1].position.y = 0.005;
  disc.add(...discParts);
  if (!REAL) addOutline(discParts[0], { thickness: 0.035 });
  scene.add(disc);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  // frame the kart by the card's aspect: as close as possible (big hero) without cropping
  // the wheels/wing on narrow cards
  function frame() {
    const halfW = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const d = Math.max(3.9, Math.min(6.2, 1.42 / halfW));
    const dir = new THREE.Vector3(1, 0.36, 1).normalize();
    camera.position.copy(dir.multiplyScalar(d)).add(new THREE.Vector3(0, 0.45, 0));
    camera.lookAt(0, 0.45, 0);
  }
  frame();

  let kart = null;
  let heroId = null;
  let showI = 0;
  let showT = 0;
  function play(step) {
    const hero = kart?.userData.hero;
    if (!hero) return;
    const [name, dur] = step;
    hero.cheer?.(name === 'cheer');
    if (name === 'skill') hero.skillPose?.(dur);
    else if (name !== 'cheer') hero.setExpression?.(name, name === 'happy' ? 0 : dur);
  }
  function setKart(l) {
    if (kart) {
      scene.remove(kart);
      kart.userData.dispose?.();
    }
    kart = makeKart(l || {}, { hero: 'full', mode: REAL ? 'realistic' : 'cartoon' });
    scene.add(kart);
    const id = kart.userData.character || l?.character || null;
    // a new hero introduces itself with its skill pose; paint / body changes stay calm
    showI = id !== heroId ? 0 : 1;
    showT = 0;
    heroId = id;
    play(SHOW[showI]);
  }
  setKart(livery);

  function size() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    frame();
  }
  size();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null;
  ro?.observe(host);

  let raf = 0;
  let last = performance.now();
  // nose is +x; yaw -PI/4 points it at the camera. Sway around a 3/4 front view so the
  // hero's face is always on show (a full turntable spent half the time on its back).
  const YAW0 = -0.3;
  let t = 0;
  // drag / swipe on the kart spins it by hand (full 360 degrees, with a little inertia);
  // after a couple of idle seconds it eases back to the gentle sway
  let userYaw = 0;
  let spinVel = 0;
  let dragging = false;
  let lastX = 0;
  let lastMove = 0;
  let idleFor = 99;
  let auto = 1;
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  const onDown = (e) => {
    dragging = true;
    lastX = e.clientX;
    spinVel = 0;
    idleFor = 0;
    lastMove = performance.now();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    canvas.style.cursor = 'grabbing';
    e.preventDefault();
  };
  const onMove = (e) => {
    if (!dragging) return;
    const now = performance.now();
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    const d = dx * 0.012;
    userYaw += d;
    const dtm = Math.max(1, now - lastMove) / 1000;
    spinVel = d / dtm * 0.6 + spinVel * 0.4;
    lastMove = now;
    idleFor = 0;
    e.preventDefault();
  };
  const onUp = (e) => {
    if (!dragging) return;
    dragging = false;
    if (performance.now() - lastMove > 90) spinVel = 0; // finger rested before lifting: no fling
    canvas.style.cursor = 'grab';
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('lostpointercapture', onUp);
  const idle = { speed: 0, steer: 0, onGround: true, throttle: 0.3, place: 0 };
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    t += dt;
    if (kart) {
      if (!dragging) {
        userYaw += spinVel * dt;
        spinVel *= Math.pow(0.04, dt); // inertia fades in about a second
        idleFor += dt;
      }
      const interacting = dragging || idleFor < 2.2;
      auto += ((interacting ? 0 : 1) - auto) * Math.min(1, dt * 2.5);
      if (!interacting) {
        // wrap to the nearest turn, then ease back to the 3/4 front view
        userYaw = ((userYaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
        userYaw -= userYaw * Math.min(1, dt * 1.6);
      }
      kart.rotation.y = YAW0 + userYaw + Math.sin(t * 0.5) * 0.55 * auto;
      // idle hero life: blink, engine bob, a little wheel wiggle
      idle.steer = Math.sin(now / 900) * 0.35;
      kart.userData.update?.(idle, dt);
      showT += dt;
      if (showT >= SHOW[showI][1]) {
        showT = 0;
        showI = (showI + 1) % SHOW.length;
        play(SHOW[showI]);
      }
    }
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(loop);

  return {
    update(l) {
      setKart(l);
    },
    /** Signature cues of the hero on show (characters.js), for captions / QA. */
    get cues() {
      return characterById(heroId)?.cues || [];
    },
    dispose() {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('lostpointercapture', onUp);
      ro?.disconnect();
      if (kart) kart.userData.dispose?.();
      disc.traverse((o) => {
        o.geometry?.dispose();
        if (REAL) o.material?.dispose?.();
      });
      envRT?.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      canvas.remove();
    },
  };
}
