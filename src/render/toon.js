// Shared toon (cartoon) shading toolkit. Owned by the ART lead; see ART.md "Toon shading".
//
// CONTRACT (all pure three.js, no DOM needed, importable in Node for tests):
//   PALETTE                      theme palettes + shared ink/fx colours (hex strings)
//   INK                          default outline colour (hex number)
//   makeGradientTexture(bands=3) -> THREE.DataTexture (Nearest, cached per band count)
//   makeToonMaterial({color, emissive?, emissiveIntensity?, map?, vertexColors?, bands?,
//                     rim?, rimColor?, transparent?, opacity?, side?, fog?, shared?})
//                                -> THREE.MeshToonMaterial (cached + userData.shared when
//                                   shared !== false and no map; never dispose shared ones)
//   addOutline(meshOrGroup, {thickness=0.03, color=INK, filter?}) -> outline Mesh[]
//                                inverted hull children (BackSide, expanded along smoothed
//                                normals in object space); thickness <= 0 adds nothing
//   removeOutline(root), setOutlineVisible(root, on)
//   ensureOutlineNormals(geometry) adds the 'outlineNormal' attribute (averaged normals per
//                                position, so hard-edged/flat geometry does not crack)
//   paintVertexColors(geometry, color)          fill the 'color' attribute with one colour
//   bakeVertexAO(geometry, {minY?, maxY?, strength=0.45, downStrength=0.25, power=1.6})
//                                fake ambient occlusion: darkens low and downward-facing
//                                vertices by multiplying the existing 'color' attribute
//   tintVertexColors(geometry, color, amount)   blend existing vertex colours toward color
//   makeToonLights(themeId)      -> THREE.Group {hemisphere + key directional}, userData.sun
//   themePalette(themeId)        -> PALETTE.themes[themeId] (falls back to 'lake')
//   disposeToonCaches()          frees cached gradients/materials (tests, renderer dispose)
//
// Budget notes: every outline is one extra draw call per mesh, so outline merged meshes
// (one per character, one per kart body), never per-part meshes, and never terrain.
// Quality 'low' should call addOutline with thickness 0 (or setOutlineVisible(root, false)).
import * as THREE from 'three';

// ---------------------------------------------------------------------------------------
// Palette (mirrors ART.md; ART.md is the source of truth for designers)
export const INK = 0x1b1030; // outline ink: deep violet-black, never pure #000

export const PALETTE = {
  ink: '#1b1030',
  white: '#fffaf0',
  fx: {
    boom: '#ff4d2e', pow: '#ffd21f', rekt: '#e8304a', moon: '#7c5cff', hodl: '#20d3a8',
    gm: '#ffb03b', coin: '#ffc83d', coinRim: '#c98a12', confetti: ['#ff4d6d', '#ffd21f', '#3ddc84', '#38b6ff', '#a66cff', '#ff8c1a'],
    dust: '#f3e3c3', star: '#fff27a', speedLine: '#ffffff',
  },
  themes: {
    lake: {
      name: 'Forest-Lake Day',
      skyTop: '#3aa8ff', skyHorizon: '#bfe9ff', sun: '#fff3c4', fog: '#bfe3f5',
      ambientSky: '#cfeaff', ambientGround: '#5f8f3a',
      grass: '#5fcf3a', grassDark: '#3e9e2a', dirt: '#d9a066', rock: '#9a8f86',
      road: '#5d5a6b', roadLine: '#fff6d8', kerbA: '#ff3b3b', kerbB: '#ffffff',
      water: '#2fc3e8', waterDeep: '#1478c8', foam: '#ffffff',
      treeA: '#2fae4a', treeB: '#7ed957', treeC: '#ffb03b', trunk: '#8a5a33',
      mountain: '#7b8fd1', snow: '#ffffff',
      accent: ['#ff4d6d', '#ffd21f', '#38b6ff', '#a66cff'],
    },
    moon: {
      name: 'Moon Base',
      skyTop: '#05051a', skyHorizon: '#1c1a4a', sun: '#f4f1ff', fog: '#1a1840',
      ambientSky: '#8a8cff', ambientGround: '#3a3550',
      grass: '#b9b6c8', grassDark: '#8c88a3', dirt: '#a7a2bb', rock: '#6f6a86',
      road: '#3b3d58', roadLine: '#61f3ff', kerbA: '#ff8c1a', kerbB: '#2b2d44',
      crater: '#7c7896', dome: '#a8f0ff', domeFrame: '#e8e8f4',
      earthOcean: '#2f7bff', earthLand: '#3ddc84', earthCloud: '#ffffff',
      neon: '#61f3ff', warning: '#ffd21f',
      accent: ['#ff8c1a', '#61f3ff', '#ff4dd2', '#ffd21f'],
    },
    city: {
      name: 'Crypto City Night',
      skyTop: '#0b0326', skyHorizon: '#3b0f5c', sun: '#c7b8ff', fog: '#2a0b4a',
      ambientSky: '#6a4cff', ambientGround: '#1a0f2e',
      grass: '#2b1f45', grassDark: '#1b1330', dirt: '#3a2c55', rock: '#4a3f66',
      road: '#24203a', roadWet: '#3a3466', roadLine: '#ffe14d', kerbA: '#ff2fb4', kerbB: '#22e6ff',
      tower: '#1d1838', towerLit: '#ffd76a', candleUp: '#2bff88', candleDown: '#ff3864',
      neonPink: '#ff2fb4', neonCyan: '#22e6ff', neonLime: '#b6ff2b', neonGold: '#ffc83d',
      accent: ['#ff2fb4', '#22e6ff', '#b6ff2b', '#ffc83d'],
    },
  },
};

export function themePalette(themeId) {
  return PALETTE.themes[themeId] || PALETTE.themes.lake;
}

// ---------------------------------------------------------------------------------------
// Gradient ramp (MeshToonMaterial.gradientMap). Bands are evenly spaced brightness steps,
// lifted so the darkest band is never black (cartoon shadows are coloured, not dead).
const gradientCache = new Map();

export function makeGradientTexture(bands = 3) {
  const n = Math.max(2, Math.min(8, Math.round(bands)));
  const cached = gradientCache.get(n);
  if (cached) return cached;
  const data = new Uint8Array(n * 4);
  const lo = 0.5; // shadow band brightness (high-key Crazy Kart look: coloured, sunny shadows)
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 1 : i / (n - 1);
    // ease so mid bands sit nearer the light: chunkier lit area, crisp shadow edge
    const v = Math.round(255 * (lo + (1 - lo) * Math.pow(t, 0.8)));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.name = `toonGradient${n}`;
  tex.needsUpdate = true;
  gradientCache.set(n, tex);
  return tex;
}

// ---------------------------------------------------------------------------------------
// Toon material with a banded rim light (injected into MeshToonMaterial).
const materialCache = new Map();

function colorKey(c) {
  if (c === undefined || c === null) return '-';
  return new THREE.Color(c).getHexString();
}

/**
 * @param {object} o
 * @param {THREE.ColorRepresentation} [o.color=0xffffff]
 * @param {THREE.ColorRepresentation} [o.emissive]
 * @param {number} [o.emissiveIntensity=1]
 * @param {THREE.Texture} [o.map]
 * @param {boolean} [o.vertexColors=false]
 * @param {number} [o.bands=3]           3 = default, 4 for hero characters (smoother faces)
 * @param {number} [o.rim=0.35]          rim light strength (0 = off)
 * @param {THREE.ColorRepresentation} [o.rimColor=0xffffff]
 * @param {boolean} [o.shared=true]      return a cached shared material when possible
 */
export function makeToonMaterial(o = {}) {
  const {
    color = 0xffffff, emissive, emissiveIntensity = 1, map = null, vertexColors = false,
    bands = 3, rim = 0.35, rimColor = 0xffffff, transparent = false, opacity = 1,
    side = THREE.FrontSide, fog = true, shared = true, name,
  } = o;
  const canShare = shared && !map;
  const key = canShare
    ? [colorKey(color), colorKey(emissive), emissiveIntensity, vertexColors ? 1 : 0, bands, rim,
       colorKey(rimColor), transparent ? 1 : 0, opacity, side, fog ? 1 : 0].join('|')
    : null;
  if (key && materialCache.has(key)) return materialCache.get(key);

  const mat = new THREE.MeshToonMaterial({
    color, map, vertexColors, transparent, opacity, side, fog,
    gradientMap: makeGradientTexture(bands),
  });
  if (emissive !== undefined && emissive !== null) {
    mat.emissive = new THREE.Color(emissive);
    mat.emissiveIntensity = emissiveIntensity;
  }
  if (name) mat.name = name;
  applyRim(mat, rim, rimColor);
  if (key) {
    mat.userData.shared = true;
    materialCache.set(key, mat);
  }
  return mat;
}

function applyRim(mat, strength, rimColor) {
  mat.userData.rim = strength;
  if (!(strength > 0)) return;
  const uniforms = {
    uRimColor: { value: new THREE.Color(rimColor) },
    uRimStrength: { value: strength },
  };
  mat.userData.rimUniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = uniforms.uRimColor;
    shader.uniforms.uRimStrength = uniforms.uRimStrength;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uRimColor;\nuniform float uRimStrength;\nvoid main() {')
      .replace(
        '#include <opaque_fragment>',
        [
          '{',
          '  vec3 viewDir = normalize( vViewPosition );',
          '  float rimF = 1.0 - clamp( dot( viewDir, normal ), 0.0, 1.0 );',
          '  // one hard-edged band, a cartoon highlight rather than a soft fresnel glow',
          '  float rimBand = smoothstep( 0.62, 0.7, rimF );',
          '  outgoingLight += uRimColor * rimBand * uRimStrength * diffuseColor.rgb;',
          '}',
          '#include <opaque_fragment>',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'toonRim';
}

// ---------------------------------------------------------------------------------------
// Inverted-hull outlines
const outlineMatCache = new Map();

function outlineMaterial(color, thickness) {
  const key = `${colorKey(color)}|${thickness}`;
  const hit = outlineMatCache.get(key);
  if (hit) return hit;
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, fog: true });
  mat.name = 'toonOutline';
  const uThickness = { value: thickness };
  mat.userData.shared = true;
  mat.userData.thickness = uThickness;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThickness = uThickness;
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'attribute vec3 outlineNormal;\nuniform float uOutlineThickness;\nvoid main() {')
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = vec3( position ) + outlineNormal * uOutlineThickness;',
      );
  };
  mat.customProgramCacheKey = () => 'toonOutline';
  outlineMatCache.set(key, mat);
  return mat;
}

/**
 * Adds an 'outlineNormal' attribute: the normal averaged over all vertices sharing a
 * position, so hulls stay closed on flat-shaded / split-vertex geometry. Idempotent.
 */
export function ensureOutlineNormals(geometry) {
  if (geometry.getAttribute('outlineNormal')) return geometry.getAttribute('outlineNormal');
  const pos = geometry.getAttribute('position');
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const nrm = geometry.getAttribute('normal');
  const count = pos.count;
  const sums = new Map();
  const keys = new Array(count);
  const PREC = 1e4;
  for (let i = 0; i < count; i++) {
    const k = `${Math.round(pos.getX(i) * PREC)},${Math.round(pos.getY(i) * PREC)},${Math.round(pos.getZ(i) * PREC)}`;
    keys[i] = k;
    let s = sums.get(k);
    if (!s) { s = [0, 0, 0]; sums.set(k, s); }
    s[0] += nrm.getX(i); s[1] += nrm.getY(i); s[2] += nrm.getZ(i);
  }
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const s = sums.get(keys[i]);
    let len = Math.sqrt(s[0] * s[0] + s[1] * s[1] + s[2] * s[2]);
    if (len < 1e-8) { out[i * 3 + 1] = 1; continue; }
    out[i * 3] = s[0] / len; out[i * 3 + 1] = s[1] / len; out[i * 3 + 2] = s[2] / len;
  }
  const attr = new THREE.BufferAttribute(out, 3);
  geometry.setAttribute('outlineNormal', attr);
  return attr;
}

function defaultOutlineFilter(mesh) {
  if (mesh.userData.noOutline || mesh.userData.isOutline) return false;
  if (mesh.isSkinnedMesh) return false;
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (m && (m.transparent || m.side === THREE.DoubleSide)) return false;
  return true;
}

/**
 * Adds inverted-hull outline meshes as children of each eligible mesh.
 * @param {THREE.Object3D} root mesh or group
 * @param {{thickness?: number, color?: THREE.ColorRepresentation, filter?: (m: THREE.Mesh) => boolean}} [opts]
 *   thickness in the mesh's local units (metres for unscaled meshes): characters ~0.025,
 *   karts ~0.03, big props ~0.06-0.1
 * @returns {THREE.Mesh[]} the created outline meshes
 */
export function addOutline(root, { thickness = 0.03, color = INK, filter = defaultOutlineFilter } = {}) {
  const created = [];
  if (!root || !(thickness > 0)) return created;
  const targets = [];
  root.traverse((o) => {
    if (o.isMesh && filter(o)) targets.push(o);
  });
  const mat = outlineMaterial(color, thickness);
  for (const mesh of targets) {
    // one hull per mesh: replace an existing one
    for (const c of [...mesh.children]) if (c.userData.isOutline) mesh.remove(c);
    ensureOutlineNormals(mesh.geometry);
    let hull;
    if (mesh.isInstancedMesh) {
      hull = new THREE.InstancedMesh(mesh.geometry, mat, mesh.instanceMatrix.count);
      hull.instanceMatrix = mesh.instanceMatrix;
      hull.count = mesh.count;
      hull.onBeforeRender = () => { hull.count = mesh.count; };
      hull.frustumCulled = mesh.frustumCulled;
    } else {
      hull = new THREE.Mesh(mesh.geometry, mat);
    }
    hull.name = `${mesh.name || 'mesh'}_outline`;
    hull.userData.isOutline = true;
    hull.castShadow = false;
    hull.receiveShadow = false;
    hull.renderOrder = mesh.renderOrder;
    hull.raycast = () => {};
    mesh.add(hull);
    created.push(hull);
  }
  return created;
}

export function removeOutline(root) {
  const hulls = [];
  root.traverse((o) => { if (o.userData.isOutline) hulls.push(o); });
  for (const h of hulls) h.parent && h.parent.remove(h);
  return hulls.length;
}

export function setOutlineVisible(root, on) {
  root.traverse((o) => { if (o.userData.isOutline) o.visible = !!on; });
}

// ---------------------------------------------------------------------------------------
// Vertex colour helpers (fake AO, flat paint)
function colorAttr(geometry, fill = 1) {
  let c = geometry.getAttribute('color');
  const n = geometry.getAttribute('position').count;
  if (!c || c.count !== n) {
    const arr = new Float32Array(n * 3).fill(fill);
    c = new THREE.BufferAttribute(arr, 3);
    geometry.setAttribute('color', c);
  }
  return c;
}

/** Fill every vertex with one colour (use with makeToonMaterial({vertexColors: true})). */
export function paintVertexColors(geometry, color) {
  const col = new THREE.Color(color);
  const c = colorAttr(geometry);
  for (let i = 0; i < c.count; i++) c.setXYZ(i, col.r, col.g, col.b);
  c.needsUpdate = true;
  return geometry;
}

/** Blend existing vertex colours toward `color` by `amount` (0..1). */
export function tintVertexColors(geometry, color, amount = 0.5) {
  const col = new THREE.Color(color);
  const c = colorAttr(geometry);
  const a = Math.max(0, Math.min(1, amount));
  for (let i = 0; i < c.count; i++) {
    c.setXYZ(i, c.getX(i) + (col.r - c.getX(i)) * a, c.getY(i) + (col.g - c.getY(i)) * a, c.getZ(i) + (col.b - c.getZ(i)) * a);
  }
  c.needsUpdate = true;
  return geometry;
}

/**
 * Soft fake AO baked into vertex colours (multiplies the existing colours; white if none).
 * Height term: vertices near minY get darker (contact shadow under heads, in wheel wells).
 * Down term: faces pointing down get darker (under chins, under kart bodies).
 */
export function bakeVertexAO(geometry, { minY, maxY, strength = 0.45, downStrength = 0.25, power = 1.6 } = {}) {
  const pos = geometry.getAttribute('position');
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const nrm = geometry.getAttribute('normal');
  if (minY === undefined || maxY === undefined) {
    geometry.computeBoundingBox();
    if (minY === undefined) minY = geometry.boundingBox.min.y;
    if (maxY === undefined) maxY = geometry.boundingBox.max.y;
  }
  const span = Math.max(1e-6, maxY - minY);
  const c = colorAttr(geometry);
  for (let i = 0; i < pos.count; i++) {
    const h = Math.max(0, Math.min(1, (pos.getY(i) - minY) / span));
    const heightAO = 1 - strength * Math.pow(1 - h, power);
    const down = Math.max(0, -nrm.getY(i));
    const ao = Math.max(0.2, heightAO * (1 - downStrength * down));
    c.setXYZ(i, c.getX(i) * ao, c.getY(i) * ao, c.getZ(i) * ao);
  }
  c.needsUpdate = true;
  return geometry;
}

// ---------------------------------------------------------------------------------------
// Lights tuned for toon ramps: strong key light + coloured hemisphere fill.
export function makeToonLights(themeId = 'lake') {
  const p = themePalette(themeId);
  const g = new THREE.Group();
  g.name = 'toonLights';
  const hemi = new THREE.HemisphereLight(p.ambientSky, p.ambientGround, themeId === 'lake' ? 1.1 : 0.9);
  const sun = new THREE.DirectionalLight(p.sun, themeId === 'lake' ? 2.4 : 1.8);
  sun.position.set(-40, 80, 30);
  g.add(hemi, sun, sun.target);
  g.userData.sun = sun;
  g.userData.hemi = hemi;
  return g;
}

export function disposeToonCaches() {
  for (const t of gradientCache.values()) t.dispose();
  for (const m of materialCache.values()) m.dispose();
  for (const m of outlineMatCache.values()) m.dispose();
  gradientCache.clear();
  materialCache.clear();
  outlineMatCache.clear();
}
