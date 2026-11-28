// Garage 3D kart preview: a small, separate three.js view of makeKart(livery) on a turntable.
// Created when the garage opens and fully disposed (incl. the WebGL context) when it closes,
// so it costs nothing during the race. Usage (ui handlers.preview):
//   createKartPreview(hostEl, livery) -> { update(livery), dispose() }

import * as THREE from 'three';
import { makeKart } from './kart-model.js';
import { makeToonMaterial, addOutline } from './toon.js';

export function createKartPreview(host, livery) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  host.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: false });
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Neutral keeps the toon colours saturated (ACES washed the paint into "plastic")
  renderer.toneMapping = THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xcfeaff, 0x7a4cc8, 1.25));
  const sun = new THREE.DirectionalLight(0xfff3c4, 2.4);
  sun.position.set(3, 5, 2);
  scene.add(sun);
  // cartoon turntable: chunky sunny-yellow plate with a pink rim and ink outline
  const disc = new THREE.Group();
  const discParts = [
    new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.7, 0.14, 48), makeToonMaterial({ color: 0xff4d6d, rim: 0 })),
    new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.42, 0.03, 48), makeToonMaterial({ color: 0xffd21f, rim: 0 })),
  ];
  discParts[0].position.y = -0.07;
  discParts[1].position.y = 0.005;
  disc.add(...discParts);
  addOutline(discParts[0], { thickness: 0.035 });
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
  function setKart(l) {
    if (kart) {
      scene.remove(kart);
      kart.userData.dispose?.();
    }
    kart = makeKart(l || {}, { hero: 'full' });
    scene.add(kart);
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
  const idle = { speed: 0, steer: 0, onGround: true, throttle: 0.3, place: 0 };
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    t += dt;
    if (kart) {
      kart.rotation.y = YAW0 + Math.sin(t * 0.5) * 0.55;
      // idle hero life: blink, engine bob, a little wheel wiggle
      idle.steer = Math.sin(now / 900) * 0.35;
      kart.userData.update?.(idle, dt);
    }
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(loop);

  return {
    update(l) {
      setKart(l);
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      if (kart) kart.userData.dispose?.();
      disc.traverse((o) => o.geometry?.dispose());
      renderer.dispose();
      renderer.forceContextLoss?.();
      canvas.remove();
    },
  };
}
