// The place the machines stand in: a black stone deck, flush with a still
// alpine lake, ringed by mountains. By night an aurora hangs over the peaks
// and its brightness follows the cluster's own CPU history (oldest on the
// left, now on the right); by day it is a pale, misty dawn. All of it is
// computed: there are no image or model files.
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

const NOISE = /* glsl */`
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
`;
// The sky's colour at a height above the horizon; the water and the mist on
// the mountains use the same one, so everything meets without a seam.
const SKY = /* glsl */`
  vec3 skyBase(float h, float night) {
    vec3 n = mix(vec3(0.020, 0.052, 0.080), vec3(0.003, 0.008, 0.022), smoothstep(0.0, 0.45, h));
    vec3 d = mix(vec3(0.90, 0.62, 0.48), vec3(0.52, 0.62, 0.80), smoothstep(0.0, 0.20, h));
    d = mix(d, vec3(0.16, 0.31, 0.60), smoothstep(0.14, 0.60, h));
    return mix(d, n, night);
  }
`;

// ---- terrain ---------------------------------------------------------------

function jsNoise(x, y) {
  const h = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  const i = Math.floor(x), j = Math.floor(y);
  let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}
function ridged(x, y) {
  let sum = 0, amp = 0.55, weight = 1;
  for (let o = 0; o < 6; o++) {
    let n = 1 - Math.abs(jsNoise(x, y) * 2 - 1);
    n *= n * weight; weight = Math.min(1, n * 1.9);
    sum += n * amp; amp *= 0.5; x = x * 2.07 + 13.7; y = y * 2.07 + 5.3;
  }
  return sum;
}

function buildMountains(shared) {
  const W = 420, D = 130, geo = new THREE.PlaneGeometry(W, D, 340, 96);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const back = (D / 2 - z) / D;                       // 0 at the shore .. 1 far away
    const shore = 0.10 + 0.05 * Math.sin(x * 0.07) + 0.04 * Math.sin(x * 0.19 + 2);
    const rise = Math.min(1, Math.max(0, (back - shore) / 0.5));
    // a saddle in the middle, so the aurora has somewhere to come down to
    const saddle = 0.40 + 0.60 * ((v) => v * v * (3 - 2 * v))(Math.min(1, Math.abs(x + 4) / 95));
    const h = Math.pow(ridged(x * 0.021 + 3.1, z * 0.027 + 8.4), 1.25) * 36 * Math.pow(rise, 0.9) * saddle;
    p.setY(i, h * (rise > 0 ? 1 : 0) - (rise > 0 ? 0 : 0.6));
  }
  geo.computeVertexNormals();
  const material = new THREE.ShaderMaterial({
    uniforms: { night: shared.night, glow: shared.glow, tint: shared.tint },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vP;
      void main() { vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`
      varying vec3 vN; varying vec3 vP; uniform float night, glow; uniform vec3 tint;
      ${NOISE}${SKY}
      void main() {
        vec3 n = normalize(vN + 0.35 * (vec3(noise(vP.xz * 1.7), 0.5, noise(vP.xz * 1.7 + 40.0)) - 0.5));
        float snow = smoothstep(0.66, 0.86, n.y + (vP.y - 11.0) * 0.016 + (fbm(vP.xz * 0.5) - 0.5) * 0.5);
        vec3 rock = mix(vec3(0.13, 0.145, 0.19), vec3(0.016, 0.022, 0.033), night);
        vec3 ice = mix(vec3(0.80, 0.85, 0.94), vec3(0.13, 0.18, 0.25), night);
        float sun = max(0.0, dot(n, normalize(vec3(-0.75, 0.42, 0.45))));
        float moon = max(0.0, dot(n, normalize(vec3(0.55, 0.5, 0.65))));
        vec3 light = mix(vec3(0.26, 0.34, 0.52) + vec3(1.15, 0.68, 0.42) * sun, vec3(0.16, 0.20, 0.27) + vec3(0.62, 0.78, 1.0) * moon * 0.75, night);
        light += night * glow * vec3(0.10, 0.62, 0.45) * max(0.0, n.y) * 0.55;
        vec3 c = mix(rock, ice, snow) * light;
        float d = length(vP.xz);
        float mist = 1.0 - exp(-max(0.0, d - 45.0) * mix(0.0062, 0.0030, night));
        mist = clamp(mist + exp(-vP.y * 0.42) * mix(0.75, 0.6, night), 0.0, 1.0);
        c = mix(c, skyBase(0.03, night) * tint, mist);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, material);
  m.position.set(0, 0, -52 - D / 2);
  return m;
}

// ---- sky -------------------------------------------------------------------

// The aurora is soft, so it is drawn into a small texture a few times a
// second and stretched over the sky: a fraction of the cost of doing it for
// every pixel of the screen, twice (the lake mirrors it).
function buildSky(shared) {
  const rt = new THREE.WebGLRenderTarget(640, 200, { type: THREE.HalfFloatType, depthBuffer: false });
  const history = new THREE.DataTexture(new Float32Array(64), 64, 1, THREE.RedFormat, THREE.FloatType);
  history.minFilter = history.magFilter = THREE.NearestFilter;   // float textures cannot always be filtered: the shader blends
  history.needsUpdate = true;
  const auroraMat = new THREE.ShaderMaterial({
    uniforms: { time: shared.time, history: { value: history } },
    depthTest: false, depthWrite: false,
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: /* glsl */`
      varying vec2 vUv; uniform float time; uniform sampler2D history;
      ${NOISE}
      float cpu(float u) {
        float x = clamp(u, 0.0, 1.0) * 63.0, i = floor(x);
        return mix(texture2D(history, vec2((i + 0.5) / 64.0, 0.5)).r, texture2D(history, vec2((min(i + 1.0, 63.0) + 0.5) / 64.0, 0.5)).r, fract(x));
      }
      void main() {
        vec3 sum = vec3(0.0);
        float t = time * 0.035;
        for (int i = 0; i < 4; i++) {
          float fi = float(i);
          float u = vUv.x + (fbm(vec2(vUv.x * 3.0 + fi * 9.0, vUv.y * 1.4 + t)) - 0.5) * 0.16;
          float base = 0.13 + fi * 0.105 + (fbm(vec2(u * 3.4 + fi * 17.0, t * 1.6 + fi)) - 0.5) * 0.46;
          float h = vUv.y - base;
          float load = cpu(vUv.x);
          float tall = 0.16 + 0.34 * load + 0.16 * noise(vec2(u * 6.0 + fi * 5.0, t * 3.0));
          float curtain = smoothstep(-0.018, 0.028, h) * exp(-max(h, 0.0) / tall * 1.7);
          float rays = 0.34 + 1.25 * noise(vec2(u * 85.0 + fi * 31.0, t * 4.0)) * noise(vec2(u * 27.0 - t * 5.0, fi));
          float patches = smoothstep(0.26, 0.72, fbm(vec2(u * 2.3 - t * 1.4 + fi * 4.0, fi * 3.0 + t)));
          vec3 c = mix(vec3(0.06, 1.0, 0.52), vec3(0.06, 0.60, 0.85), smoothstep(0.02, 0.30, h));
          c = mix(c, vec3(0.50, 0.16, 0.95), smoothstep(0.09, 0.34, h));
          c += vec3(0.75, 0.10, 0.35) * smoothstep(0.03, -0.01, h) * 0.5 * load;
          sum += c * curtain * rays * patches * (0.30 + 1.15 * load) * (1.0 - fi * 0.15);
        }
        float edge = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.90, vUv.x) * smoothstep(1.0, 0.72, vUv.y);
        gl_FragColor = vec4(sum * edge, 1.0);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), auroraMat);
  const quadScene = new THREE.Scene(); quadScene.add(quad);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const dome = new THREE.Mesh(new THREE.SphereGeometry(320, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { aurora: { value: rt.texture }, night: shared.night, time: shared.time, tint: shared.tint },
    vertexShader: "varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }",
    fragmentShader: /* glsl */`
      varying vec3 vD; uniform sampler2D aurora; uniform float night, time; uniform vec3 tint;
      ${NOISE}${SKY}
      void main() {
        vec3 d = normalize(vD);
        float h = max(d.y, 0.0);
        vec3 c = skyBase(h, night) * tint;
        float a = atan(d.x, -d.z);
        // dawn: the sun is just behind the left ridge
        float sun = max(0.0, dot(d, normalize(vec3(-0.62, 0.17, -0.77))));
        c += (1.0 - night) * (vec3(1.0, 0.62, 0.34) * pow(sun, 14.0) * 0.55 + vec3(1.0, 0.85, 0.6) * pow(sun, 220.0) * 1.2);
        float cloud = smoothstep(0.48, 0.85, fbm(vec2(a * 3.2 + time * 0.003, h * 17.0)));
        c = mix(c, mix(c, vec3(1.05, 0.86, 0.78), 0.55), cloud * (1.0 - night) * smoothstep(0.02, 0.2, h));
        if (night > 0.01) {
          vec2 g = vec2(a * 95.0, asin(clamp(d.y, -1.0, 1.0)) * 95.0), id = floor(g);
          float r = hash(id);
          vec2 o = fract(g) - 0.5 - 0.6 * (vec2(hash(id + 3.0), hash(id + 9.0)) - 0.5);
          float star = step(0.90, r) * smoothstep(0.13, 0.0, length(o)) * (0.25 + 1.5 * pow(hash(id + 21.0), 6.0));
          star *= 0.75 + 0.25 * sin(time * (0.6 + r * 2.0) + r * 90.0);
          c += night * star * vec3(0.80, 0.90, 1.0) * smoothstep(0.02, 0.18, h);
          vec2 uv = vec2(a / 2.7 + 0.5, (h - 0.02) / 0.42);
          if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) c += night * texture2D(aurora, uv).rgb * 0.66;
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
  dome.frustumCulled = false;
  dome.renderOrder = -10;

  return {
    dome,
    setHistory(values) {
      // unknown is drawn as no light at all, not as an idle cluster
      values.forEach((v, i) => { history.image.data[i] = v == null ? -0.26 : Math.sqrt(v); });
      history.needsUpdate = true;
    },
    paint(renderer) {
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(rt); renderer.render(quadScene, quadCam); renderer.setRenderTarget(prev);
    },
    dispose() { rt.dispose(); history.dispose(); auroraMat.dispose(); quad.geometry.dispose(); },
  };
}

// ---- the deck and the lake ----------------------------------------------------

// One mirrored plane drawn by one shader: polished stone inside the deck's
// outline, rippling water outside it.
function buildFloor(shared) {
  const mirror = new Reflector(new THREE.PlaneGeometry(420, 420), {
    textureWidth: 1024, textureHeight: 1024, clipBias: 0.002, multisample: 0, color: 0xffffff,
    shader: {
      name: "DeckAndLake",
      uniforms: {
        tDiffuse: { value: null }, color: { value: null }, textureMatrix: { value: null },
        night: { value: 0 }, time: { value: 0 }, deck: { value: new THREE.Vector4(4, 3, 0, 0) },
        accent: { value: new THREE.Color() }, tint: { value: new THREE.Color(1, 1, 1) }, mirrored: { value: 1 },
      },
      vertexShader: /* glsl */`
        uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vP;
        void main() { vUv = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse; uniform float night, time, mirrored; uniform vec4 deck; uniform vec3 accent, tint, color;
        varying vec4 vUv; varying vec3 vP;
        ${NOISE}${SKY}
        float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
        float line(float d, float w) { float aa = fwidth(d) + 0.0005; return 1.0 - smoothstep(w, w + aa, abs(d)); }
        vec3 look(vec2 uv) { return mirrored > 0.5 ? min(texture2D(tDiffuse, uv).rgb, vec3(3.0)) : skyBase(0.25, night) * tint; }
        void main() {
          vec2 uv = vUv.xy / vUv.w;
          vec3 toEye = cameraPosition - vP; float dist = length(toEye); vec3 v = toEye / dist;
          float fres = 0.04 + 0.96 * pow(1.0 - max(v.y, 0.0), 5.0);
          float d = box(vP.xz - deck.zw, deck.xy, 1.1);

          // water
          float far = 1.0 / (1.0 + dist * 0.035);
          vec2 q = vP.xz * vec2(0.55, 1.5);
          float n1 = fbm(q + vec2(time * 0.10, time * 0.16)) - 0.47, n2 = fbm(q * 2.3 - vec2(time * 0.14, -time * 0.07)) - 0.47;
          vec2 bend = vec2(n1 + n2 * 0.5, (n1 * 0.9 - n2 * 0.6)) * 0.050 * far;
          float lap = exp(-max(d, 0.0) * 1.3);
          bend += lap * 0.007 * sin(d * 13.0 - time * 1.5);
          vec3 deep = mix(vec3(0.10, 0.19, 0.26), vec3(0.004, 0.014, 0.022), night);
          vec3 water = mix(deep, look(uv + bend), clamp(fres * 1.5 + 0.24, 0.0, 0.92) * (1.0 - 0.86 * exp(-max(d, 0.0) * 0.9)));
          water = mix(water, skyBase(0.03, night) * tint, smoothstep(30.0, 90.0, dist) * 0.45);

          // stone: the reflection is spread a little, more so further from the eye
          vec2 g = (vec2(noise(vP.xz * 46.0), noise(vP.xz * 46.0 + 19.0)) - 0.5) * 0.0030;
          vec3 r = look(uv + g) * 0.34;
          for (int i = 0; i < 6; i++) { float a = float(i) * 1.047 + 0.4; r += look(uv + g + vec2(cos(a), sin(a) * 1.7) * 0.0050) * 0.11; }
          float grain = fbm(vP.xz * vec2(1.1, 2.6) + 4.0);
          float vein = smoothstep(0.035, 0.0, abs(fbm(vP.xz * 0.75 + 11.0) - 0.48)) * 0.35;
          vec3 stone = mix(vec3(0.085, 0.092, 0.105), vec3(0.013, 0.017, 0.023), night) * (0.65 + 0.7 * grain + vein);
          stone += r * (0.20 + 0.75 * fres);
          // joints between the slabs, and a lit seam just inside the edge
          vec2 slab = abs(fract((vP.xz - deck.zw) / 1.5 + 0.5) - 0.5) * 1.5;
          stone *= 1.0 - 0.45 * max(line(slab.x - 0.75, 0.004), line(slab.y - 0.75, 0.004));
          stone += accent * (line(d + 0.16, 0.010) * 1.0 + exp(-abs(d + 0.16) * 15.0) * 0.13) * mix(0.5, 1.0, night);
          water += accent * exp(-max(d, 0.0) * 2.6) * 0.085 * night;

          float inside = 1.0 - smoothstep(-0.012, 0.012, d);
          vec3 c = mix(water, stone, inside);
          c *= 1.0 - 0.6 * line(d, 0.022);
          gl_FragColor = vec4(c * color, 1.0);
        }`,
    },
  });
  mirror.rotation.x = -Math.PI / 2;
  const u = mirror.material.uniforms;
  for (const k of ["night", "time", "accent", "tint"]) u[k] = shared[k];
  return mirror;
}

// ---- light -------------------------------------------------------------------

// Black machines are only as good as what they reflect, so the room around
// them is a photographer's: long soft panels, prefiltered into an
// environment map once per theme.
function studio(renderer, night) {
  const s = new THREE.Scene();
  const panel = (color, power, w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  s.background = new THREE.Color(night ? 0x0a121c : 0x6f8198);
  if (night) {
    panel(0xcfe2ff, 5.0, 9, 1.8, 0, 7, 3);
    panel(0xa9c6d6, 1.1, 16, 2.0, 0, 3.5, -9);
    panel(0x9a8cff, 2.2, 2, 6, -9, 3, -1);
    panel(0xdbe8ff, 3.0, 1.4, 6, 9, 3, 2.5);
  } else {
    panel(0xf4f8ff, 4.0, 10, 2, 0, 8, 3);
    panel(0xffeee2, 2.4, 3, 6, -9, 3, -2);
    panel(0xdce8ff, 3.5, 3, 6, 9, 3, 2);
    panel(0xe6ecf5, 1.4, 16, 2, 0, 3, -9);
  }
  const gen = new THREE.PMREMGenerator(renderer);
  const rt = gen.fromScene(s, 0.02);
  gen.dispose();
  s.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  return rt;
}

const ACCENT = { ok: new THREE.Color(0x2fe0a8), warn: new THREE.Color(0xffa928), bad: new THREE.Color(0xff3b3b) };
const TINT = { ok: new THREE.Color(1, 1, 1), warn: new THREE.Color(1.06, 0.99, 0.90), bad: new THREE.Color(1.25, 0.84, 0.82) };

export function buildWorld(scene, renderer, dark) {
  const shared = {
    night: { value: dark ? 1 : 0 }, time: { value: 0 }, glow: { value: 0.5 },
    accent: { value: ACCENT.ok.clone() }, tint: { value: TINT.ok.clone() },
  };
  const sky = buildSky(shared), hills = buildMountains(shared), floor = buildFloor(shared);
  scene.add(sky.dome, hills, floor);
  const envs = [studio(renderer, false), studio(renderer, true)];

  const key = new THREE.SpotLight(0xffffff, 100, 40, 0.62, 0.8, 1.6);
  key.position.set(-4.5, 9, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02;
  key.shadow.camera.near = 2; key.shadow.camera.far = 26;
  const rim = new THREE.DirectionalLight(0x59f0bd, 1);
  rim.position.set(3, 5, -8);
  scene.add(key, key.target, rim);
  const reflect = floor.onBeforeRender;
  const c = new THREE.Color();
  let frame = 0;

  return {
    floor, shared,
    setHistory(values) {
      sky.setHistory(values);
      const known = values.filter(v => v != null);
      shared.glow.value = known.length ? 0.35 + known.reduce((a, b) => a + b, 0) / known.length : 0;
    },
    setDeck(halfW, halfD, z) {
      floor.material.uniforms.deck.value.set(halfW, halfD, 0, z);
      key.target.position.set(0, 0, z * 0.5);
      key.angle = Math.min(1.1, Math.atan2(Math.hypot(halfW, halfD) + 1, 9));
    },
    // off really is off: the lake then borrows the sky's colour instead of
    // drawing the scene a second time
    setMirror(on) {
      floor.material.uniforms.mirrored.value = on ? 1 : 0;
      floor.onBeforeRender = on ? reflect : () => {};
    },
    // `ease` is how far to move towards the theme and alert colours this frame
    update(t, night, alert, ease) {
      shared.time.value = t; shared.night.value = night;
      shared.accent.value.lerp(ACCENT[alert], ease);
      shared.tint.value.lerp(TINT[alert], ease);
      scene.environment = envs[night > 0.5 ? 1 : 0].texture;
      key.color.setHex(0xfff0e2).lerp(c.setHex(0xcfe0ff), night);
      key.intensity = 190 - 85 * night;
      rim.color.setHex(0xffcfae).lerp(c.setHex(0xb4d6ea), night);
      rim.intensity = 1.0 - 0.65 * night;
      if (night > 0.01 && frame++ % 4 === 0) sky.paint(renderer);
    },
    dispose() { sky.dispose(); floor.dispose(); for (const e of envs) e.dispose(); key.dispose(); },
  };
}
