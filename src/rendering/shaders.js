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
 * Sparse procedural galaxies for one depth layer. Each cell may hold one of
 * several deterministic morphologies: a face-on spiral, a Milky-Way-like
 * barred spiral, a smooth elliptical, an irregular clump or a ring/lenticular
 * galaxy. The pattern lives in the same parallax-shifted layer space as the
 * stars, so nearby galaxies slide past faster than distant ones as the camera
 * travels.
 */
vec3 galaxyLayer(vec2 uv, float cells, float density, float seed) {
  uv *= cells;
  vec2 id = floor(uv);
  vec2 f = fract(uv) - 0.5;
  vec2 rnd = hash22(id + seed);
  float present = step(1.0 - density, rnd.x);
  if (present < 0.5) return vec3(0.0);

  float typeRoll = hash21(id + seed * 7.91);
  vec2 center = (hash22(id + seed * 1.71) - 0.5) * 0.06;
  float radius = 0.17 + 0.08 * hash21(id + seed * 2.33);
  // Milky-Way-like barred spirals are intentionally a little more expansive.
  if (typeRoll >= 0.26 && typeRoll < 0.56) radius *= 1.15;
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
  float clump = 0.68 + 0.32 * valueNoise(d * 42.0 + id * 13.7 + seed);
  vec3 armColor = mix(vec3(0.16, 0.31, 0.72), vec3(0.34, 0.25, 0.64), rnd.y);
  armColor = mix(armColor, vec3(0.82, 0.52, 0.33), step(0.76, rnd.x) * 0.45);
  vec3 coreColor = mix(vec3(0.95, 0.82, 0.64), vec3(0.75, 0.86, 1.0), step(0.55, rnd.y));
  vec3 color = vec3(0.0);

  if (typeRoll < 0.26) {
    // Classic two-armed spiral.
    float spiralPhase = 2.0 * angle + twist * log(rn + 0.16) + innerTilt;
    float arms = pow(0.5 + 0.5 * cos(spiralPhase), 2.3);
    float envelope = 1.0 - smoothstep(0.40, 1.55, rn);
    float disc = exp(-rn * 2.4) * (1.0 - smoothstep(0.80, 1.65, rn));
    float armMask = arms * smoothstep(0.12, 0.34, rn)
      * (1.0 - smoothstep(0.68, 1.35, rn)) * envelope;
    float bulge = exp(-pow(rn * 4.8, 2.0));
    float dust = (0.5 + 0.5 * cos(spiralPhase + 1.7))
      * smoothstep(0.15, 0.40, rn) * (1.0 - smoothstep(0.65, 1.30, rn));
    color = coreColor * bulge * 0.72
      + armColor * armMask * 0.72 * clump
      + armColor * disc * 0.24 * clump;
    color *= 1.0 - dust * 0.22;
  } else if (typeRoll < 0.56) {
    // Milky-Way-like barred spiral: a warm bar crossing the bulge, two wound
    // arms and a dust lane through the bar.
    float spiralPhase = 2.0 * angle + twist * log(rn + 0.20) + innerTilt;
    float arms = pow(0.5 + 0.5 * cos(spiralPhase), 2.7);
    float envelope = 1.0 - smoothstep(0.42, 1.55, rn);
    float disc = exp(-rn * 2.2) * (1.0 - smoothstep(0.80, 1.65, rn));
    float armMask = arms * smoothstep(0.16, 0.42, rn)
      * (1.0 - smoothstep(0.74, 1.38, rn)) * envelope;
    float bulge = exp(-pow(rn * 4.2, 2.0));
    float barX = d.x / (radius * 0.54);
    float barY = d.y / (radius * 0.16);
    float bar = exp(-barX * barX - barY * barY);
    float barLane = exp(-barY * barY * 4.0)
      * smoothstep(0.08, 0.24, rn) * (1.0 - smoothstep(0.45, 0.70, rn));
    float dust = (0.5 + 0.5 * cos(spiralPhase + 1.7))
      * smoothstep(0.15, 0.40, rn) * (1.0 - smoothstep(0.65, 1.30, rn));
    vec3 barColor = mix(coreColor, vec3(1.0, 0.86, 0.66), 0.45);
    color = coreColor * bulge * 0.82
      + barColor * bar * 0.78
      + armColor * armMask * 0.66 * clump
      + armColor * disc * 0.20 * clump;
    color *= 1.0 - dust * 0.26;
    color *= 1.0 - barLane * 0.18;
  } else if (typeRoll < 0.79) {
    // Smooth elliptical / early-type galaxy: no arms, a broad warm or cool
    // halo and a concentrated nucleus.
    float ell = exp(-rn * rn * 6.8);
    float halo = exp(-rn * 2.1) * (1.0 - smoothstep(0.85, 1.75, rn));
    vec3 ellColor = mix(
      vec3(0.96, 0.82, 0.60),
      vec3(0.82, 0.78, 0.95),
      step(0.62, hash21(id + seed * 9.30))
    );
    color = ellColor * (ell * 0.58 + halo * 0.34);
    color += coreColor * exp(-rn * rn * 42.0) * 0.30;
    color *= 0.86 + 0.14 * clump;
  } else if (typeRoll < 0.93) {
    // Irregular galaxy: a handful of blue star-forming clumps with no
    // rotational symmetry.
    vec2 p = d / radius;
    vec2 offA = (hash22(id + seed * 8.30) - 0.5) * 0.90;
    vec2 offB = (hash22(id + seed * 10.70) - 0.5) * 0.90;
    vec2 offC = (hash22(id + seed * 12.10) - 0.5) * 0.90;
    vec2 da = p - offA;
    vec2 db = p - offB;
    vec2 dc = p - offC;
    float blobA = exp(-dot(da, da) * 7.0);
    float blobB = exp(-dot(db, db) * 11.0);
    float blobC = exp(-dot(dc, dc) * 15.0);
    float irregular = blobA * 0.62 + blobB * 0.48 + blobC * 0.34;
    vec3 irregularColor = mix(armColor, vec3(0.30, 0.55, 0.95), 0.22);
    color = irregularColor * irregular * clump * 0.72;
    color += coreColor * blobA * 0.22;
    color += vec3(0.32, 0.56, 0.98) * blobB * 0.14;
  } else {
    // Ring / lenticular galaxy: a smooth old disc with a brighter outer ring.
    float ringRadius = 0.56 + 0.14 * hash21(id + seed * 11.30);
    float ringDelta = (rn - ringRadius) / 0.085;
    float ring = exp(-ringDelta * ringDelta);
    float disc = exp(-rn * 2.7) * (1.0 - smoothstep(0.85, 1.65, rn));
    float bulge = exp(-pow(rn * 4.4, 2.0));
    color = coreColor * bulge * 0.54
      + armColor * ring * 0.62 * clump
      + armColor * disc * 0.20 * clump;
  }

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

  // Three sparse galaxy planes, each on its own depth. Spiral arms, bars,
  // elliptical halos, irregular clumps and rings all live in parallax layer
  // space, so they travel with the star fields instead of sitting like flat
  // stickers on the screen.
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
uniform float uDetail;
uniform float uExtent;
uniform float uHaloExtent;
uniform float uFeature;
uniform float uFeatureSeed;
uniform float uFeatureStrength;
uniform float uFeatureSize;
uniform float uFeatureDetail;
uniform float uAlpha;
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uEdge;
uniform vec3 uRim;
uniform vec3 uGlow;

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

// Per-planet feature variation, independent from the base-material seed. A
// stable 0..1 seed plus a small channel number gives every planet its own ring
// tilt, storm position or belt frequency without any runtime randomness.
float featureRand(float channel) {
  return hash21(
    vec2(
      uFeatureSeed * 119.3 + channel * 1.37,
      uFeatureSeed * 53.7 - channel * 2.11
    )
  );
}

void main() {
  vec2 p = (vUV * 2.0 - 1.0) * uExtent;
  float r = length(p);
  // Screen-space coverage only. The previous 0.03-sphere-radius feather was
  // multiplied by the body's pixel radius, so a large planet received a wide
  // blurred edge. fwidth(r) is the change in r across one screen pixel, which
  // keeps this transition at roughly one pixel at every zoom and body size.
  float edge = max(fwidth(r), 1e-5);
  float inside = 1.0 - smoothstep(1.0 - edge * 0.55, 1.0 + edge * 0.55, r);
  float planetOnly = 1.0 - step(0.5, uKind);

  // Outer glow belongs to the same quad and the same draw call as the body.
  float h = max(r - 1.0, 0.0) / max(uHaloExtent - 1.0, 0.001);
  float halo = pow(max(1.0 - h, 0.0), 2.9);
  float haloStrength = mix(0.43, 0.56, step(1.5, uKind))
    + 0.05 * step(0.5, uKind) * (1.0 - step(1.5, uKind))
    + 0.18 * uEnergy;
  haloStrength *= 0.94 + 0.06 * sin(uTime * 0.85 + uSeed * 31.0);
  // Every ordinary planet breathes a faster moving variant of its common
  // halo. This is deliberately only angular modulation of the existing glow:
  // no extra texture, geometry or draw call. The player and ejected droplets
  // keep their own recognizable halos.
  float planetAngle = 0.0;
  if (uKind < 0.5) {
    planetAngle = atan(p.y, p.x + 1e-4);
    float haloSeed = fract(uSeed * 13.71 + 0.37);
    float haloLobes = 2.0 + floor(fract(uSeed * 7.31 + 0.11) * 3.0);
    float haloSpeed = mix(1.15, 1.65, haloSeed);
    haloStrength *= 0.86
      + 0.14 * sin(planetAngle * haloLobes + uTime * haloSpeed + uSeed * 37.0)
      + 0.05 * sin(
        planetAngle * (haloLobes + 2.0) - uTime * haloSpeed * 1.6 + uSeed * 13.0
      );
  }
  float glowAlpha = clamp(halo * haloStrength, 0.0, 1.0);
  vec3 glowColor = uGlow * halo * haloStrength;

  // Distinctive atmosphere: extra layered scattering outside the opaque
  // silhouette. It is composited into the halo only, never into the body, so
  // the planet's edge stays crisp. The shader branch is skipped entirely for
  // all other features and for bodies below their screen-size gate.
  if (uFeature > 2.5 && uFeature < 3.5 && uFeatureStrength > 0.001) {
    float outDist = max(r - 1.0, 0.0);
    float angle = planetAngle;
    float flowA = 0.5 + 0.5 * sin(
      angle * 3.0 + uTime * 0.80 + featureRand(1.0) * 6.2831853
      + sin(angle * 2.0 + uTime * 0.40) * 1.40
    );
    float flowB = 0.5 + 0.5 * sin(
      angle * 5.0 - uTime * 0.58 + featureRand(2.0) * 6.2831853
    );
    float rim = exp(-pow(outDist / 0.026, 2.0));
    float layerA = exp(-outDist * 7.0) * (0.26 + 0.58 * flowA);
    float layerB = exp(-outDist * 2.8) * (0.16 + 0.42 * flowB);
    float veil = exp(-outDist * 1.55)
      * smoothstep(0.35, 0.82, uFeatureDetail) * (0.10 + 0.10 * flowB);
    float atmosphere = (rim * 0.66 + layerA * 0.48 + layerB * 0.26 + veil)
      * uFeatureStrength;
    vec3 atmTint = mix(mix(uRim, uGlow, 0.5), vec3(0.32, 0.58, 0.95), 0.32);
    atmTint = mix(atmTint, vec3(0.76, 0.48, 0.94), 0.18 * featureRand(3.0));
    // Keep the halo colour restrained by pulling it slightly toward neutral.
    atmTint = mix(atmTint, vec3(dot(atmTint, vec3(0.299, 0.587, 0.114))), 0.18);
    // Composite the atmosphere over the existing halo in premultiplied space,
    // then convert back to the un-premultiplied form used by the body mix.
    float baseHaloAlpha = glowAlpha;
    vec3 haloPremult = glowColor * baseHaloAlpha;
    haloPremult = haloPremult * (1.0 - atmosphere) + atmTint * atmosphere;
    glowAlpha = baseHaloAlpha * (1.0 - atmosphere) + atmosphere;
    glowColor = haloPremult / max(glowAlpha, 1e-4);
  }

  // Ozone envelope: two clearly separated translucent shells around the solid
  // planet, reminiscent of Earth's blue limb, plus a faster layered drift. It
  // is kept entirely in the halo so the actual body silhouette stays crisp.
  if (uFeature > 5.5 && uFeatureStrength > 0.001) {
    float outDist = max(r - 1.0, 0.0);
    float angle = planetAngle;
    float innerSpin = uTime * mix(1.35, 1.75, featureRand(1.0));
    float outerSpin = uTime * mix(0.95, 1.30, featureRand(2.0));
    float flowInner = 0.5 + 0.5 * sin(
      angle * 4.0 - innerSpin + featureRand(3.0) * 6.2831853
      + sin(angle * 2.0 + uTime * 0.55) * 1.10
    );
    float flowOuter = 0.5 + 0.5 * sin(
      angle * 3.0 + outerSpin + featureRand(4.0) * 6.2831853
      + sin(angle * 2.0 - uTime * 0.38) * 1.30
    );
    float innerOffset = mix(0.045, 0.070, uFeatureSize);
    float innerWidth = mix(0.026, 0.046, uFeatureSize);
    // Keep the two ozone layers overlapping enough to avoid a dark gap that
    // could read as a drop shadow; they still peak at different radii.
    float outerOffset = mix(0.11, 0.18, uFeatureSize);
    float outerWidth = mix(0.070, 0.110, uFeatureSize);
    float innerDelta = (outDist - innerOffset) / innerWidth;
    float outerDelta = (outDist - outerOffset) / outerWidth;
    float innerShell = exp(-innerDelta * innerDelta)
      * (0.55 + 0.45 * flowInner);
    float outerShell = exp(-outerDelta * outerDelta)
      * (0.35 + 0.40 * flowOuter)
      * mix(0.55, 1.0, smoothstep(0.0, 0.70, uFeatureDetail));
    float innerAlpha = clamp(innerShell * uFeatureStrength * 0.48, 0.0, 0.62);
    float outerAlpha = clamp(outerShell * uFeatureStrength * 0.30, 0.0, 0.44);
    vec3 innerTint = mix(vec3(0.20, 0.58, 1.0), uRim, 0.20);
    innerTint = mix(
      innerTint,
      vec3(0.34, 0.82, 0.96),
      0.18 * featureRand(5.0)
    );
    vec3 outerTint = mix(
      vec3(0.40, 0.47, 1.0),
      vec3(0.30, 0.72, 0.95),
      0.45 * featureRand(6.0)
    );
    float baseAlpha = glowAlpha;
    vec3 haloPremult = glowColor * baseAlpha;
    // Inner ozone shell, then the broader outer translucent layer.
    haloPremult = haloPremult * (1.0 - innerAlpha) + innerTint * innerAlpha;
    baseAlpha = baseAlpha * (1.0 - innerAlpha) + innerAlpha;
    haloPremult = haloPremult * (1.0 - outerAlpha) + outerTint * outerAlpha;
    baseAlpha = baseAlpha * (1.0 - outerAlpha) + outerAlpha;
    glowAlpha = baseAlpha;
    glowColor = haloPremult / max(glowAlpha, 1e-4);
  }

  vec3 color = vec3(0.0);
  vec3 bodyColor = vec3(0.0);

  if (inside > 0.001) {
    vec2 ps = clamp(p, vec2(-1.0), vec2(1.0));
    float rr = length(ps);
    float z = sqrt(max(0.0, 1.0 - rr * rr));
    vec3 normal = vec3(ps, z);
    vec3 lightDir = normalize(vec3(-0.46, -0.58, 0.67));
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    float ndl = max(dot(normal, lightDir), 0.0);
    float wrap = ndl * 0.74 + 0.26;
    float limb = pow(1.0 - min(z, 1.0), 2.2);

    float phase = uSeed * 43.7 + 2.0;
    vec2 q = ps * 2.25 + vec2(phase * 0.37, phase * 0.21);
    float t = uTime;
    float nucleus = exp(-dot(ps, ps) * 3.0);
    // Large bodies trade part of the old enlarged-highlight look for the
    // structured, breathing interior below. Small bodies keep the original
    // highlight exactly; the blend is continuous in uDetail.
    float largeSmooth = smoothstep(0.20, 0.80, uDetail);
    vec3 halfVector = normalize(lightDir + viewDir);
    float specular = pow(max(dot(normal, halfVector), 0.0), 46.0);
    float broad = pow(max(dot(normal, normalize(vec3(-0.25, -0.35, 0.90))), 0.0), 10.0);

    vec2 warp = vec2(
        sin(q.y * 1.9 + t * 0.16 + phase),
        cos(q.x * 1.6 - t * 0.13 + phase * 0.7)
      ) * 0.24;
      float f1 = fbm3(q * 1.25 + warp + vec2(t * 0.034, -t * 0.023) + phase);
      float f2 = fbm3(q * 2.35 - warp * 1.35 + vec2(-t * 0.040, t * 0.029) - phase * 0.6);
      float plasma = clamp(f1 * 0.62 + f2 * 0.38, 0.0, 1.0);
      float veins = pow(clamp(1.0 - abs(2.0 * f1 - 1.0), 0.0, 1.0), 5.0);

      // Ordinary planets are self-luminous: lift the old shadow-side edge
      // colour and keep the light-direction swing narrow so no dark cast
      // shadow remains. The player and ejected droplets retain their original
      // contrast.
      vec3 bodyBase = mix(uEdge, uMid, 0.72 * planetOnly);
      color = mix(
        bodyBase,
        uMid,
        smoothstep(0.08, 0.92, wrap + (plasma - 0.5) * 0.46)
      );
      color = mix(color, uCore, pow(smoothstep(0.10, 1.0, wrap), 2.6) * (0.25 + 0.46 * f1));
      color += uMid * plasma * 0.28 * (0.40 + 0.60 * wrap);
      color += uRim * veins * 0.36 * (0.35 + wrap);
      color += uRim * limb * 0.50;
      color += uRim * limb * (0.5 + 0.5 * sin(atan(ps.y, ps.x) * 3.0 + t * 0.5 + phase + f1 * 4.0)) * 0.14;
      color *= mix(0.82, 0.94, planetOnly) + mix(0.30, 0.12, planetOnly) * wrap;
      color += uCore * nucleus * (0.20 + 0.22 * f1) * (1.0 - 0.65 * largeSmooth);
      color += vec3(1.0, 0.96, 0.90) * specular * 0.80 * (1.0 - 0.65 * largeSmooth);
      color += uRim * broad * 0.10 * (1.0 - 0.35 * largeSmooth);

      // Continuous, size-driven internal life. uDetail comes from the body's
      // radius relative to the player's current radius and from its projected
      // screen radius, so tiny or sub-pixel organisms keep the original path
      // and cost. Each gate only fades new work in; nothing switches abruptly.
      float living = smoothstep(0.02, 0.45, uDetail);
      float livingCore = smoothstep(0.10, 0.48, uDetail);
      float livingDeep = smoothstep(0.30, 0.85, uDetail);
      float livingInclusions = smoothstep(0.48, 0.72, uDetail);

      if (uDetail > 0.02) {
        // Wide translucent currents reuse the two noise fields computed above.
        // No additional fbm is evaluated for the flow itself. Mixing toward a
        // tinted plasma keeps the currents readable even in already bright
        // regions, where additive light would simply clip to white.
        float current = smoothstep(0.30, 0.78, f1 * 0.72 + f2 * 0.28);
        float deepCurrent = smoothstep(0.44, 0.84, f2 * 0.65 + f1 * 0.35);
        float interior = 1.0 - smoothstep(0.55, 1.0, rr) * 0.55;
        float wrapFlow = 0.34 + 0.66 * wrap;
        vec3 flowTint = mix(uMid, uRim, 0.55);
        vec3 layerTint = mix(uEdge, uMid, 0.55 + 0.25 * planetOnly);
        color = mix(color, flowTint, current * living * interior * wrapFlow * 0.26);
        color = mix(color, layerTint, deepCurrent * living * interior * wrapFlow * 0.17);
        color += flowTint * current * living * interior * wrapFlow * 0.05;
      }

      if (uDetail > 0.10) {
        // A soft, breathing nucleus. The 0.30-0.43 rad/s breath gives roughly
        // 15-21 s periods, slow enough to read as breathing rather than blinking.
        float coreSeedA = hash21(vec2(phase, 7.31));
        float coreSeedB = hash21(vec2(phase, 3.17));
        vec2 coreDrift = vec2(
          sin(t * (0.045 + 0.028 * coreSeedA) + phase),
          cos(t * (0.039 + 0.022 * coreSeedB) + phase * 1.7)
        ) * (0.045 + 0.035 * coreSeedB);
        vec2 coreP = ps - coreDrift;
        coreP.y /= 0.78 + 0.34 * coreSeedA;
        float coreShape = 0.72 + 0.28 * f1;
        float core = exp(-dot(coreP, coreP) * (8.2 + 2.6 * coreSeedA)) * coreShape;
        float breath = 0.72 + 0.28 * sin(t * (0.30 + 0.13 * coreSeedB) + phase * 1.9);
        float playerCore = (uKind > 0.5 && uKind < 1.5) ? 1.18 : 1.0;
        vec3 coreTint = mix(uCore, uRim, 0.40);
        if (uKind > 0.5 && uKind < 1.5) {
          // The player's breathing core keeps the warm heart identity while
          // nearby organisms stay tinted by their own palette.
          coreTint = mix(coreTint, vec3(1.0, 0.68, 0.36), 0.45);
        }
        float coreStrength = core * livingCore * breath * playerCore;
        color = mix(color, coreTint, clamp(coreStrength * 0.34, 0.0, 0.55));
        color += coreTint * coreStrength * 0.055;
      }

      if (uDetail > 0.30) {
        // The largest organisms grow a few slow filaments plus (above 0.48)
        // drifting inclusions. Everything is sphere-local and fades before the
        // membrane, so the structures can never leave the silhouette.
        float contained = 1.0 - smoothstep(0.74, 0.99, rr);
        float ridge = 1.0 - abs(2.0 * (f1 * 0.35 + f2 * 0.65) - 1.0);
        float filament = pow(clamp(ridge, 0.0, 1.0), 6.0);
        float angle = atan(ps.y, ps.x);
        float lobes = 2.0 + floor(hash21(vec2(phase, 11.9)) * 3.0);
        float swirl = 0.5 + 0.5 * cos(
          angle * lobes + log(rr + 0.12) * 4.2 + t * 0.032 + f1 * 3.4 + phase
        );
        float spiral = pow(swirl, 5.0);
        vec3 filamentTint = mix(uRim, uCore, 0.30);
        float filamentAmount = clamp(filament * 0.36 + spiral * 0.18, 0.0, 0.55);
        color = mix(color, filamentTint, filamentAmount * livingDeep * contained);
        color += uRim * (filament * 0.08 + spiral * 0.045)
          * livingDeep * contained * (0.35 + 0.65 * wrap);

        if (uDetail > 0.48) {
          vec2 incP = ps * 2.8
            + vec2(phase * 0.37, phase * 0.19)
            + vec2(t * 0.010, t * 0.007);
          vec2 incCell = floor(incP);
          vec2 incF = fract(incP) - 0.5;
          vec2 incRnd = vec2(
            hash21(incCell + phase),
            hash21(incCell + phase + 19.7)
          );
          float incPresent = step(0.83, incRnd.x);
          vec2 incPos = (incRnd - 0.5) * 0.5
            + 0.07 * vec2(
              sin(t * 0.05 + incRnd.y * 6.2831853),
              cos(t * 0.043 + incRnd.x * 6.2831853)
          );
          float inc = smoothstep(0.15, 0.0, length(incF - incPos)) * incPresent;
          vec3 incTint = mix(uCore, uRim, 0.45);
          color = mix(
            color,
            incTint,
            clamp(inc * livingDeep * livingInclusions * contained * 0.55, 0.0, 0.55)
          );
        }
      }

      // One primary planetary feature per eligible planet. The selected
      // feature is a surface effect in sphere-local coordinates; it never
      // changes the silhouette or the physical body. Branches are uniform for
      // the whole draw call, so small planets and other feature classes do not
      // evaluate these paths.
      if (uFeatureStrength > 0.001) {
        if (uFeature > 1.5 && uFeature < 2.5) {
          // Giant atmospheric storm: one slow cyclonic vortex attached to a
          // fixed surface location, with several curved cloud bands.
          float stormAngle = featureRand(1.0) * 6.2831853;
          float stormDistance = mix(0.16, 0.40, featureRand(2.0));
          vec2 stormCenter = vec2(cos(stormAngle), sin(stormAngle)) * stormDistance;
          float stormRadius = mix(0.40, 0.62, uFeatureSize);
          vec2 stormDelta = ps - stormCenter;
          float stormDist = length(stormDelta);
          if (stormDist < stormRadius * 1.80) {
            float falloff = 1.0 - smoothstep(
              stormRadius * 0.58,
              stormRadius * 1.72,
              stormDist
            );
            float swirlAngle = atan(stormDelta.y, stormDelta.x + 1e-4);
            float wind = uTime * mix(0.034, 0.058, featureRand(3.0));
            float winding = swirlAngle
              + log(stormDist + 0.09) * mix(1.8, 3.3, featureRand(4.0))
              - wind;
            float bandA = 0.5 + 0.5 * sin(
              winding * 3.0 + featureRand(5.0) * 6.2831853
            );
            float bandB = 0.5 + 0.5 * sin(
              winding * 5.0 - uTime * 0.021 + featureRand(6.0) * 6.2831853
            );
            float clouds = pow(
              clamp(bandA * 0.64 + bandB * 0.36, 0.0, 1.0),
              1.55
            );
            float eye = exp(-pow(stormDist / (stormRadius * 0.17), 2.0));
            float eyewall = exp(-pow(
              (stormDist - stormRadius * 0.30) / (stormRadius * 0.12),
              2.0
            ));
            float outerWall = exp(-pow(
              (stormDist - stormRadius * 0.82) / (stormRadius * 0.14),
              2.0
            ));
            float variation = 0.62 + 0.38 * (f1 * 0.64 + f2 * 0.36);
            vec3 stormLight = mix(uCore, uRim, 0.34);
            vec3 stormDark = mix(uEdge, uMid, 0.34);
            // The whole vortex has a darker body, with a dark eye and brighter
            // spiral cloud lanes. This gives the storm a readable circular
            // structure even against the already bright base plasma.
            color = mix(
              color,
              stormDark,
              falloff * uFeatureStrength * 0.30
            );
            color = mix(
              color,
              stormDark,
              falloff * (1.0 - clouds) * uFeatureStrength * 0.24
            );
            color = mix(
              color,
              stormLight,
              falloff * clouds * variation * uFeatureStrength * 0.52
            );
            color = mix(color, stormDark, eye * uFeatureStrength * 0.30);
            color = mix(color, stormLight, eyewall * uFeatureStrength * 0.22);
            color = mix(color, stormDark, outerWall * uFeatureStrength * 0.16);
            if (uFeatureDetail > 0.35) {
              float fineBands = 0.5 + 0.5 * sin(
                winding * 7.0 + f1 * 2.8 - uTime * 0.013
              );
              color += stormLight * pow(fineBands, 3.0) * falloff
                * uFeatureStrength * 0.085
                * smoothstep(0.35, 0.82, uFeatureDetail);
            }
          }
        } else if (uFeature > 2.5 && uFeature < 3.5) {
          // The external layers live in the halo above. Inside the solid body
          // only a restrained limb tint is added, keeping the silhouette
          // opaque and bringing the atmosphere color onto the surface.
          vec3 innerTint = mix(mix(uRim, uGlow, 0.55), vec3(0.32, 0.58, 0.95), 0.30);
          color += innerTint * pow(limb, 1.35) * uFeatureStrength * 0.22;
        } else if (uFeature > 4.5 && uFeature < 5.5) {
          // Gas giant cloud belts: broad, smoothly blended bands around a
          // mostly vertical axis. Each layer samples its flow at a slightly
          // different speed, driven by the same slow simulation clock.
          float beltAxisX = mix(-0.34, 0.34, featureRand(1.0));
          vec3 beltAxis = normalize(vec3(beltAxisX, 1.0, 0.38));
          vec3 beltU = normalize(cross(beltAxis, vec3(0.0, 0.0, 1.0)));
          vec3 beltV = cross(beltAxis, beltU);
          float beltLatitude = dot(normal, beltAxis);
          vec2 equator = vec2(dot(normal, beltU), dot(normal, beltV));
          float flowA = valueNoise(
            equator * 2.6
            + vec2(uTime * 0.018, -uTime * 0.012)
            + featureRand(2.0) * 13.7
          );
          float flowB = valueNoise(
            equator * 4.3
            + vec2(-uTime * 0.014, uTime * 0.010)
            + featureRand(3.0) * 7.3
          );
          float warp = (flowA - 0.5) * 0.62 + (f1 - 0.5) * 0.30;
          float cycles = mix(5.5, 9.0, uFeatureSize);
          float beltPhase = featureRand(4.0) * 6.2831853;
          float bandA = 0.5 + 0.5 * sin(
            beltLatitude * cycles * 2.0 + beltPhase + warp + uTime * 0.007
          );
          float bandB = 0.5 + 0.5 * sin(
            beltLatitude * cycles * 3.4 - beltPhase * 1.3
            - warp * 0.6 + uTime * 0.012
          );
          float bandC = 0.5 + 0.5 * sin(
            beltLatitude * cycles * 5.2 + beltPhase * 0.7
            + flowB * 1.7 + uTime * 0.009
          );
          float broadBand = smoothstep(0.22, 0.85, bandA);
          float midBand = smoothstep(0.28, 0.88, bandB);
          float fineBand = smoothstep(0.35, 0.90, bandC)
            * smoothstep(0.25, 0.80, uFeatureDetail);
          float zonal = 0.5 + 0.5 * sin(
            beltLatitude * 2.1 + beltPhase * 0.5 + flowA * 0.8 + uTime * 0.006
          );
          vec3 tintA = mix(uMid, uCore, 0.42);
          vec3 tintB = mix(uEdge, uMid, 0.55);
          vec3 tintC = mix(uRim, uMid, 0.40);
          color = mix(
            color,
            tintA,
            broadBand * uFeatureStrength * 0.38 * (0.60 + 0.40 * zonal)
          );
          color = mix(color, tintB, midBand * uFeatureStrength * 0.23);
          color += tintC * fineBand * uFeatureStrength * 0.07;
          color = mix(
            color,
            tintB,
            smoothstep(0.50, 0.90, zonal) * uFeatureStrength * 0.11
          );
        } else if (uFeature > 5.5) {
          // Ozone limb: a restrained cool scattering tint just inside the
          // opaque edge. The two translucent ozone shells live in the halo
          // above, outside the actual body silhouette.
          vec3 ozoneLimb = mix(
            vec3(0.20, 0.56, 1.0),
            vec3(0.45, 0.36, 1.0),
            0.25 * featureRand(7.0)
          );
          color += ozoneLimb * pow(limb, 1.25) * uFeatureStrength * 0.16;
        }
      }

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

    bodyColor = color;
  }

  // The opaque body carries the only coverage; the halo, atmosphere and ozone
  // layers are additive light. A dark or strongly tone-graded halo can no
  // longer alpha-blend the background into a black drop shadow.
  float outAlpha = clamp(inside, 0.0, 1.0);
  vec3 outPremult = bodyColor * outAlpha
    + glowColor * glowAlpha * (1.0 - outAlpha);

  // Composite the selected ring plane over the resolved body/glow. The ring
  // itself remains normal alpha-over, so its translucent bands still mask the
  // sky correctly.

  if (uFeature > 0.5 && uFeature < 1.5 && uFeatureStrength > 0.001) {
    float ringRoll = featureRand(1.0) * 6.2831853;
    float ringCos = mix(0.20, 0.62, featureRand(2.0));
    float ringSin = sqrt(max(0.0, 1.0 - ringCos * ringCos));
    vec2 ringU = vec2(cos(ringRoll), sin(ringRoll));
    vec2 ringV = vec2(-ringU.y, ringU.x);
    float ringMajor = dot(p, ringU);
    float ringMinor = dot(p, ringV);
    // True radius in the tilted ring plane. The screen-plane minor axis is
    // foreshortened by ringCos; the corresponding depth below the camera is
    // ringMinor * tan(inclination).
    float planeRadius = length(vec2(ringMajor, ringMinor / ringCos));
    float innerRadius = mix(1.26, 1.42, featureRand(3.0));
    float ringWidth = mix(0.50, 1.18, uFeatureSize)
      * (0.88 + 0.24 * featureRand(4.0));
    float ringQ = (planeRadius - innerRadius) / ringWidth;

    if (ringQ > -0.08 && ringQ < 1.08) {
      float radialEdge = smoothstep(-0.018, 0.06, ringQ)
        * (1.0 - smoothstep(0.92, 1.03, ringQ));
      float ringPhase = featureRand(5.0) * 6.2831853;
      float bandA = 0.5 + 0.5 * sin(
        ringQ * 6.2831853 * (4.0 + 2.0 * featureRand(6.0)) + ringPhase
      );
      float bandB = 0.5 + 0.5 * sin(
        ringQ * 6.2831853 * (11.0 + 4.0 * featureRand(7.0)) - ringPhase * 1.7
      );
      float detailGate = smoothstep(0.25, 0.85, uFeatureDetail);
      float density = radialEdge * (
        0.62 + 0.20 * bandA + 0.12 * bandB * detailGate
      );
      // Two narrow, deterministic gaps. They fade in with projected detail so
      // a distant ring remains a clean band rather than sparkling.
      float gapA = exp(-pow(
        (ringQ - (0.27 + 0.11 * featureRand(8.0))) / 0.030,
        2.0
      ));
      float gapB = exp(-pow(
        (ringQ - (0.63 + 0.15 * featureRand(9.0))) / 0.045,
        2.0
      ));
      density *= 1.0 - (gapA * 0.74 + gapB * 0.42) * detailGate;
      float ringAngle = atan(ringMinor / ringCos, ringMajor + 1e-4);
      density *= 0.82 + 0.18 * sin(
        ringAngle * (2.4 + 1.2 * featureRand(10.0))
        + ringPhase + uTime * 0.008
      );

      float opacity = 0.42 + 0.24 * featureRand(11.0);
      float ringAlpha = clamp(
        density * opacity * uFeatureStrength,
        0.0,
        0.72
      );

      // The ring is a flat plane through the planet's centre. A fragment that
      // falls inside the sphere's silhouette is only reached by the front half
      // of the ring; the rear half is hidden behind the opaque sphere.
      float zSphere = sqrt(max(0.0, 1.0 - r * r));
      float zRing = ringMinor * (ringSin / ringCos);
      float frontMask = r >= 1.0
        ? 1.0
        : smoothstep(-0.006, 0.006, zRing - zSphere);
      ringAlpha *= frontMask;

      vec3 ringTint = mix(uRim, uCore, 0.50);
      ringTint = mix(ringTint, uMid, 0.28);
      ringTint = mix(ringTint, vec3(0.64, 0.68, 0.78), 0.38);
      ringTint *= 0.80 + 0.20 * bandA;
      // Subtle lighting across the inclined plane: the rear half is quieter.
      ringTint *= 0.70 + 0.30 * smoothstep(-0.25, 0.25, zRing);

      outPremult = outPremult * (1.0 - ringAlpha) + ringTint * ringAlpha;
      outAlpha = outAlpha * (1.0 - ringAlpha) + ringAlpha;
    }
  }

  // Deterministic per-planet tone. The current bright, saturated look remains
  // the upper bound, while a seeded subset drifts toward quieter and cooler
  // colours. Grading the finished premultiplied result (body, feature, halo
  // and ring) keeps each planet visually coherent. The player and ejected
  // droplets keep their original tone.
  if (planetOnly > 0.5) {
    float toneA = fract(uSeed * 27.31 + 0.43);
    float toneB = fract(uSeed * 61.17 + 0.29);
    float brightness = 0.66 + 0.34 * smoothstep(0.12, 0.82, toneA);
    float saturation = 0.52 + 0.48 * smoothstep(0.08, 0.78, toneB);
    float toneLuma = dot(outPremult, vec3(0.299, 0.587, 0.114));
    outPremult = mix(vec3(toneLuma), outPremult, saturation) * brightness;
  }

  finalColor = vec4(
    outPremult * uAlpha,
    clamp(outAlpha * uAlpha, 0.0, 1.0)
  );
}
`;
