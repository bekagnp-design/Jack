// Garage 3D kart preview: a small, separate three.js view of makeKart(livery) on a turntable.
// Created when the garage opens and fully disposed (incl. the WebGL context) when it closes,
// so it costs nothing during the race. Usage (ui handlers.preview):
//   createKartPreview(hostEl, livery) -> { update(livery), dispose() }

import * as THREE from 'three';
import { makeKart } from './kart-model.js';

export function createKartPreview(host, livery) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  host.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: false });
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdfefff, 0x3a3020, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 5, 2);
  scene.add(sun);
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(1.6, 40),
    new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.9 })
  );
  disc.rotation.x = -Math.PI / 2;
  scene.add(disc);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(3.4, 1.7, 3.4);
  camera.lookAt(0, 0.35, 0);

  let kart = null;
  function setKart(l) {
    if (kart) {
      scene.remove(kart);
      kart.userData.dispose?.();
    }
    kart = makeKart(l || {});
    scene.add(kart);
  }
  setKart(livery);

  function size() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  size();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null;
  ro?.observe(host);

  let raf = 0;
  let last = performance.now();
  let yaw = 0.6;
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    yaw += dt * 0.6;
    if (kart) kart.rotation.y = yaw;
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
      disc.geometry.dispose();
      disc.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      canvas.remove();
    },
  };
}
