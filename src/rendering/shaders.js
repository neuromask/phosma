/**
 * GLSL ES 3.00 render programs. Both are strictly two-dimensional: the
 * "depth" of a sphere exists only as a shading variable inside its fragment
 * program, never as a world coordinate or a physics property.
 */

export const BACKGROUND_VERTEX = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;

void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
  vUV = aUV;
}
`;

export const BACKGROUND_FRAGMENT = `#version 300 es
precision highp float;

in vec2 vUV;
out vec4 finalColor;

uniform vec2 uResolution;
uniform vec2 uCamera;
uniform vec2 uWorldSize;
uniform vec2 uViewSize;
uniform float uBoundary;
uniform float uTime;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  float n = hash21(p);
  return vec2(n, hash21(p + n * 37.13 + 13.7));
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.52;
  mat2 turn = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    value += amplitude * valueNoise(p);
    p = turn * p * 2.03 + vec2(17.1, 9.2);
    amplitude *= 0.5;
  }
  return value;
}

float fbm3(vec2 p) {
  float value = 0.0;
  float amplitude = 0.54;
  mat2 turn = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    value += amplitude * valueNoise(p);
    p = turn * p * 2.03 + vec2(17.1, 9.2);
    amplitude *= 0.5;
  }
  return value;
}

vec3 starLayer(vec2 uv, float cells, float density, float size, float seed, float twinkleSpeed) {
  uv *= cells;
  vec2 id = floor(uv);
  vec2 f = fract(uv) - 0.5;
  vec2 rnd = hash22(id + seed);
  float present = step(1.0 - density, rnd.x);
  vec2 offset = (rnd - 0.5) * 0.74;
  float d = length(f - offset);
  float core = smoothstep(size, 0.0, d);
  float glow = exp(-d * d * 210.0) * 0.28;
  float twinkle = 0.72 + 0.28 * sin(uTime * twinkleSpeed * (0.6 + rnd.y) + rnd.x * 40.0);
  vec3 tint = mix(vec3(0.65, 0.82, 1.0), vec3(1.0, 0.88, 0.71), step(0.68, rnd.y));
  return tint * (core * (0.55 + 0.45 * rnd.y) + glow) * present * twinkle;
}

/**
 * Sparse procedural galaxies for one depth layer. Each cell may hold a tilted
 * spiral with a warm/cool bulge, two wound arms and a dust lane. The pattern
 * lives in the same parallax-shifted layer space as the stars, so nearby
 * galaxies slide past faster than distant ones as the camera travels.
 */
vec3 galaxyLayer(vec2 uv, float cells, float density, float seed) {
  uv *= cells;
  vec2 id = floor(uv);
  vec2 f = fract(uv) - 0.5;
  vec2 rnd = hash22(id + seed);
  float present = step(1.0 - density, rnd.x);
  if (present < 0.5) return vec3(0.0);

  vec2 center = (hash22(id + seed * 1.71) - 0.5) * 0.06;
  float radius = 0.17 + 0.08 * hash21(id + seed * 2.33);
  float tilt = hash21(id + seed * 3.17) * 6.2831853;
  float innerTilt = hash21(id + seed * 4.19) * 6.2831853;
  vec2 d = f - center;
  float cs = cos(tilt);
  float sn = sin(tilt);
  d = mat2(cs, -sn, sn, cs) * d;
  float eccentricity = 0.40 + 0.32 * hash21(id + seed * 5.29);
  d.y /= eccentricity;
  float r = length(d);
  if (r > radius * 1.8) return vec3(0.0);

  float rn = r / radius;
  float angle = atan(d.y, d.x + 0.00001);
  float twist = 5.0 + 3.4 * hash21(id + seed * 6.31);
  float spiralPhase = 2.0 * angle + twist * log(rn + 0.16) + innerTilt;
  float arms = pow(0.5 + 0.5 * cos(spiralPhase), 2.3);
  float envelope = 1.0 - smoothstep(0.40, 1.55, rn);
  float disc = exp(-rn * 2.4) * (1.0 - smoothstep(0.80, 1.65, rn));
  float armMask = arms * smoothstep(0.12, 0.34, rn)
    * (1.0 - smoothstep(0.68, 1.35, rn)) * envelope;
  float bulge = exp(-pow(rn * 4.8, 2.0));
  float dust = (0.5 + 0.5 * cos(spiralPhase + 1.7))
    * smoothstep(0.15, 0.40, rn) * (1.0 - smoothstep(0.65, 1.30, rn));
  float clump = 0.68 + 0.32 * valueNoise(d * 42.0 + id * 13.7 + seed);

  vec3 armColor = mix(vec3(0.16, 0.31, 0.72), vec3(0.34, 0.25, 0.64), rnd.y);
  armColor = mix(armColor, vec3(0.82, 0.52, 0.33), step(0.76, rnd.x) * 0.45);
  vec3 coreColor = mix(vec3(0.95, 0.82, 0.64), vec3(0.75, 0.86, 1.0), step(0.55, rnd.y));
  vec3 color = coreColor * bulge * 0.72 + armColor * armMask * 0.72 * clump + armColor * disc * 0.24 * clump;
  color *= 1.0 - dust * 0.22;
  return color * present;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  // Screen-space coordinates with Y growing downward, matching the 2D world.
  vec2 screen = vec2(vUV.x * aspect, 1.0 - vUV.y);
  vec2 p = screen - vec2(aspect * 0.5, 0.5);
  // Camera displacement in viewport-height units. Each layer below uses a
  // different multiplier, which is what turns camera travel into depth.
  vec2 camNorm = uCamera / max(uViewSize.y, 1.0);
  float t = uTime;

  // A lifted indigo base with a cool heart and a faint warm counterglow.
  vec3 color = vec3(0.008, 0.014, 0.039);
  color += vec3(0.019, 0.043, 0.084) * (1.0 - smoothstep(0.0, 0.95, length(p)));
  color += vec3(0.025, 0.013, 0.031) * smoothstep(0.15, 0.95, screen.y);
  color += vec3(0.014, 0.021, 0.037) * (0.5 + 0.5 * sin(p.x * 1.5 + p.y * 1.1 + t * 0.018));

  // Layer 1 — far, broad nebula clouds. Very slow parallax, low contrast.
  vec2 farFlow = p + camNorm * 0.030 + vec2(t * 0.0020, -t * 0.0014);
  float farNoise = fbm3(farFlow * 1.28 + vec2(7.3, 2.1) + vec2(t * 0.0020, -t * 0.0014));
  float farCloud = smoothstep(0.42, 0.80, farNoise);
  vec3 farNebula = mix(vec3(0.030, 0.075, 0.20), vec3(0.065, 0.19, 0.24), smoothstep(0.34, 0.75, farNoise));
  color += farNebula * farCloud * 0.38;

  // Layer 2 — main domain-warped nebula, medium parallax.
  vec2 flow = p + camNorm * 0.088 + vec2(t * 0.0034, -t * 0.0023);
  vec2 warp = vec2(
    sin(flow.y * 2.3 + t * 0.035),
    cos(flow.x * 1.9 - t * 0.028)
  ) * 0.32;
  float n1 = fbm3(flow * 1.42 + warp + vec2(t * 0.0045, -t * 0.0030) + vec2(3.1, 7.4));
  float n2 = fbm3(flow * 2.38 - warp * 0.8 + vec2(-t * 0.006, t * 0.0038) + vec2(11.7, 2.3));
  float density = n1 * 0.62 + n2 * 0.38;
  float cloud = smoothstep(0.38, 0.79, density);
  float wisp = smoothstep(0.50, 0.80, n2) * smoothstep(0.40, 0.76, n1);
  vec3 nebula = mix(vec3(0.045, 0.12, 0.27), vec3(0.10, 0.34, 0.38), smoothstep(0.30, 0.76, n1));
  nebula = mix(nebula, vec3(0.38, 0.18, 0.085), smoothstep(0.40, 0.82, n2) * 0.55);
  nebula = mix(nebula, vec3(0.27, 0.12, 0.36), smoothstep(0.55, 0.86, n1 * n2 * 2.2) * 0.36);
  color += nebula * cloud * (0.64 + 0.32 * wisp);
  color += vec3(0.045, 0.15, 0.18) * wisp * 0.22;

  // Layer 3 — near luminous veils and filaments with stronger camera parallax.
  vec2 nearFlow = p + camNorm * 0.175 + vec2(-t * 0.0032, t * 0.0020);
  float nearNoise = fbm3(nearFlow * 2.15 + warp * 1.2 + vec2(t * 0.0065, -t * 0.0040) + vec2(1.7, 5.6));
  float nearWisp = smoothstep(0.48, 0.78, nearNoise);
  float bandA = exp(-pow((nearFlow.y + 0.18 * sin(nearFlow.x * 2.0 + t * 0.04 + n1 * 0.8) + 0.08) * 2.5, 2.0));
  float bandB = exp(-pow((nearFlow.y * 0.85 - nearFlow.x * 0.24 + 0.19 * sin(nearFlow.x * 1.6 - t * 0.03 + n2)) * 3.5, 2.0));
  vec3 nearColor = mix(vec3(0.05, 0.19, 0.27), vec3(0.22, 0.095, 0.34), smoothstep(0.25, 0.80, nearNoise));
  color += nearColor * bandA * (0.25 + 0.75 * nearNoise) * 0.50;
  color += vec3(0.055, 0.13, 0.23) * bandB * (0.20 + 0.80 * nearWisp) * 0.32;
  color += nearColor * nearWisp * 0.09;

  // Three sparse galaxy planes, each on its own depth. Their spiral arms and
  // dust lanes live in parallax layer space, so they travel with the star
  // fields instead of sitting like flat stickers on the screen.
  color += galaxyLayer(screen + camNorm * 0.040 + vec2(t * 0.00005, -t * 0.00004), 1.85, 0.17, 11.3) * 0.50;
  color += galaxyLayer(screen + camNorm * 0.085 + vec2(-t * 0.00008, t * 0.00005), 2.70, 0.105, 29.7) * 0.56;
  color += galaxyLayer(screen + camNorm * 0.155 + vec2(t * 0.00011, t * 0.00006), 3.65, 0.060, 43.1) * 0.47;

  // Six star layers. The oldest, farthest field barely moves; each nearer
  // layer carries a larger share of camera travel plus a faint slow drift.
  color += starLayer(screen + camNorm * 0.022 + vec2(t * 0.00022, t * 0.00012), 28.0, 0.100, 0.030, 1.7, 0.26) * 0.58;
  color += starLayer(screen + camNorm * 0.045 + vec2(-t * 0.00026, t * 0.00010), 40.0, 0.085, 0.033, 4.2, 0.30) * 0.62;
  color += starLayer(screen + camNorm * 0.078 + vec2(t * 0.00033, -t * 0.00014), 56.0, 0.070, 0.036, 7.3, 0.33) * 0.66;
  color += starLayer(screen + camNorm * 0.125 + vec2(-t * 0.00042, t * 0.00016), 76.0, 0.055, 0.040, 10.1, 0.37) * 0.64;
  color += starLayer(screen + camNorm * 0.190 + vec2(t * 0.00052, t * 0.00020), 102.0, 0.042, 0.044, 13.1, 0.40) * 0.58;
  color += starLayer(screen + camNorm * 0.300 + vec2(-t * 0.00062, -t * 0.00022), 132.0, 0.032, 0.052, 19.4, 0.44) * 0.50;

  // A living galactic rim around campaign and Zen worlds. It is evaluated in
  // world coordinates near the boundary only, so the centre of the field keeps
  // its calm negative space and the distant edge becomes a place, not a wall.
  if (uBoundary > 0.5) {
    // vUV.y grows upward in clip space, while 2D world Y grows downward.
    // Flipping only the Y term makes the rim appear on the boundary the player
    // is actually approaching (bottom rim at the bottom of the screen).
    vec2 worldPos = uCamera + vec2(
      (vUV.x - 0.5) * uViewSize.x,
      (0.5 - vUV.y) * uViewSize.y
    );
    float edge = min(
      min(worldPos.x, uWorldSize.x - worldPos.x),
      min(worldPos.y, uWorldSize.y - worldPos.y)
    );
    const float REACH = 620.0;
    if (edge < REACH) {
      float nearness = clamp(1.0 - edge / REACH, 0.0, 1.0);
      vec2 rimFlow = worldPos * 0.0042 + vec2(uTime * 0.006, -uTime * 0.004);
      float rn = fbm(rimFlow + vec2(2.7, 8.1));
      float rn2 = fbm(rimFlow * 2.35 + vec2(rn * 1.8, -rn * 1.2) + vec2(uTime * 0.004, uTime * 0.003));
      float rimCloud = smoothstep(0.33, 0.80, rn * 0.62 + rn2 * 0.38 + nearness * 0.24);
      float tide = 0.5 + 0.5 * sin(edge * 0.022 - uTime * 0.16 + rn * 5.5 + rn2 * 2.0);
      float base = pow(nearness, 2.15);
      float strong = pow(nearness, 4.2);
      float seam = exp(-edge / 34.0);
      vec3 rim = mix(vec3(0.16, 0.57, 1.0), vec3(0.57, 0.28, 0.98), smoothstep(0.25, 0.82, rn));
      rim = mix(rim, vec3(1.0, 0.62, 0.32), smoothstep(0.56, 0.88, rn2) * 0.45);
      color += rim * base * (0.26 + 0.64 * rimCloud) * (0.72 + 0.28 * tide) * 0.92;
      color += mix(vec3(0.16, 0.57, 1.0), vec3(0.78, 0.92, 1.0), 0.55) * pow(rimCloud, 2.2) * strong * 0.78;
      color += mix(vec3(0.55, 0.82, 1.0), vec3(0.94, 0.76, 1.0), rn) * seam * (0.32 + 0.45 * rimCloud);

      vec2 starGrid = worldPos * 0.19;
      vec2 starId = floor(starGrid);
      vec2 starF = fract(starGrid) - 0.5;
      vec2 starRnd = hash22(starId + 9.3);
      float rimStar = step(0.86, starRnd.x) * smoothstep(0.16, 0.0, length(starF - (starRnd - 0.5) * 0.7));
      color += vec3(0.72, 0.88, 1.0) * rimStar * (0.30 + 0.80 * strong);
      vec2 warmGrid = worldPos * 0.37 + 17.0;
      vec2 warmRnd = hash22(floor(warmGrid) + 3.7);
      float warmStar = step(0.90, warmRnd.y) * smoothstep(0.20, 0.0, length(fract(warmGrid) - 0.5 - (warmRnd - 0.5) * 0.7));
      color += vec3(1.0, 0.78, 0.5) * warmStar * strong * 0.8;
    }
  }

  float vignette = 1.0 - 0.30 * smoothstep(0.42, 1.02, length(p));
  color *= vignette;
  finalColor = vec4(max(color, 0.0), 1.0);
}
`;

export const SPHERE_VERTEX = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
}
`;

export const SPHERE_FRAGMENT = `#version 300 es
precision highp float;

in vec2 vUV;
out vec4 finalColor;

uniform float uTime;
uniform float uSeed;
uniform float uKind;
uniform float uEnergy;
uniform float uAlpha;
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uEdge;
uniform vec3 uRim;
uniform vec3 uGlow;

const float EXTENT = 1.85;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm3(vec2 p) {
  float value = 0.0;
  float amplitude = 0.55;
  mat2 turn = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    value += amplitude * valueNoise(p);
    p = turn * p * 2.04 + vec2(13.7, 7.1);
    amplitude *= 0.5;
  }
  return value;
}

void main() {
  vec2 p = (vUV * 2.0 - 1.0) * EXTENT;
  float r = length(p);
  float inside = 1.0 - smoothstep(0.975, 1.005, r);

  // Outer glow belongs to the same quad and the same draw call as the body.
  float h = max(r - 1.0, 0.0) / (EXTENT - 1.0);
  float halo = pow(max(1.0 - h, 0.0), 2.9);
  float haloStrength = mix(0.43, 0.56, step(1.5, uKind))
    + 0.05 * step(0.5, uKind) * (1.0 - step(1.5, uKind))
    + 0.18 * uEnergy;
  haloStrength *= 0.94 + 0.06 * sin(uTime * 0.85 + uSeed * 31.0);
  vec3 glowColor = uGlow * halo * haloStrength;
  float glowAlpha = clamp(halo * haloStrength, 0.0, 1.0);

  vec3 color = glowColor;
  float alpha = glowAlpha;

  if (r < 1.015) {
    vec2 ps = clamp(p, vec2(-1.0), vec2(1.0));
    float rr = length(ps);
    float z = sqrt(max(0.0, 1.0 - rr * rr));
    vec3 normal = vec3(ps, z);
    vec3 lightDir = normalize(vec3(-0.46, -0.58, 0.67));
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    float ndl = max(dot(normal, lightDir), 0.0);
    float wrap = ndl * 0.74 + 0.26;
    float limb = pow(1.0 - min(z, 1.0), 2.2);

    // A slowly warped, two-layer procedural plasma.
    float phase = uSeed * 43.7 + 2.0;
    vec2 q = ps * 2.25 + vec2(phase * 0.37, phase * 0.21);
    float t = uTime;
    vec2 warp = vec2(
      sin(q.y * 1.9 + t * 0.16 + phase),
      cos(q.x * 1.6 - t * 0.13 + phase * 0.7)
    ) * 0.24;
    float f1 = fbm3(q * 1.25 + warp + vec2(t * 0.034, -t * 0.023) + phase);
    float f2 = fbm3(q * 2.35 - warp * 1.35 + vec2(-t * 0.040, t * 0.029) - phase * 0.6);
    float plasma = clamp(f1 * 0.62 + f2 * 0.38, 0.0, 1.0);
    float veins = pow(clamp(1.0 - abs(2.0 * f1 - 1.0), 0.0, 1.0), 5.0);

    // Diffuse body, hot core, Fresnel-like membrane and inner shadow.
    color = mix(uEdge, uMid, smoothstep(0.08, 0.92, wrap + (plasma - 0.5) * 0.46));
    color = mix(color, uCore, pow(smoothstep(0.10, 1.0, wrap), 2.6) * (0.25 + 0.46 * f1));
    color += uMid * plasma * 0.28 * (0.40 + 0.60 * wrap);
    color += uRim * veins * 0.36 * (0.35 + wrap);
    color += uRim * limb * 0.50;
    color += uRim * limb * (0.5 + 0.5 * sin(atan(ps.y, ps.x) * 3.0 + t * 0.5 + phase + f1 * 4.0)) * 0.14;
    color *= 0.82 + 0.30 * wrap;
    float nucleus = exp(-dot(ps, ps) * 3.0);
    color += uCore * nucleus * (0.20 + 0.22 * f1);

    // Consistent upper-left key light and a glossy, soft-edged highlight.
    vec3 halfVector = normalize(lightDir + viewDir);
    float specular = pow(max(dot(normal, halfVector), 0.0), 46.0);
    color += vec3(1.0, 0.96, 0.90) * specular * 0.80;
    float broad = pow(max(dot(normal, normalize(vec3(-0.25, -0.35, 0.90))), 0.0), 10.0);
    color += uRim * broad * 0.10;

    if (uKind > 0.5 && uKind < 1.5) {
      // The player's warm inner heart sits inside cooler, brighter plasma.
      vec2 heartPos = ps - vec2(0.08, -0.05);
      float heart = exp(-dot(heartPos, heartPos) * 8.5);
      float pulse = 0.88 + 0.12 * sin(t * 1.15 + phase);
      color += vec3(1.0, 0.66, 0.34) * heart * (0.20 + 0.10 * f1) * pulse;
      color *= 1.12 + 0.05 * sin(t * 0.72 + phase);
    } else if (uKind > 1.5) {
      // Ejected nutrient droplets: compact, bright and simpler.
      color += uCore * nucleus * 0.30;
      color *= 1.08;
    }

    // Absorption feedback only brightens the organism's own light.
    color += uCore * uEnergy * (0.10 + 0.24 * veins + 0.12 * nucleus);
    color += uRim * limb * uEnergy * 0.35;
    color = color / (1.0 + color * 0.16);

    vec3 bodyColor = color;
    alpha = inside + (1.0 - inside) * glowAlpha;
    color = mix(glowColor, bodyColor, inside);
  }

  finalColor = vec4(color * uAlpha, clamp(alpha * uAlpha, 0.0, 1.0));
}
`;
