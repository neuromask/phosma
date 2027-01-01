/** Convert authored hex colours into shader and Pixi tint representations. */
export function hexToRgbUnit(hex) {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

export function hexToNumber(hex) {
  return Number.parseInt(hex.replace('#', ''), 16) & 0xffffff;
}

export function paletteToRgb(palette) {
  return {
    core: new Float32Array(hexToRgbUnit(palette.core)),
    mid: new Float32Array(hexToRgbUnit(palette.mid)),
    edge: new Float32Array(hexToRgbUnit(palette.edge)),
    rim: new Float32Array(hexToRgbUnit(palette.rim)),
    glow: new Float32Array(hexToRgbUnit(palette.glow)),
    glowNumber: hexToNumber(palette.glow),
    coreNumber: hexToNumber(palette.core),
    rimNumber: hexToNumber(palette.rim),
  };
}

export function copyRgb(target, source) {
  target[0] = source[0];
  target[1] = source[1];
  target[2] = source[2];
}
