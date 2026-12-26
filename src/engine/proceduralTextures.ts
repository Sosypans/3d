import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap?: THREE.CanvasTexture;
  aoMap?: THREE.CanvasTexture;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  name: string,
  repeat = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = name;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function heightToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.4): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const hCtx = heightCanvas.getContext('2d')!;
  const src = hCtx.getImageData(0, 0, w, h).data;
  const [outCanvas, outCtx] = makeCanvas(w);
  const out = outCtx.createImageData(w, h);
  const dst = out.data;

  const sample = (x: number, y: number): number => {
    const wx = (x + w) % w;
    const wy = (y + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(out, 0, 0);
  return outCanvas;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates an industrial painted panel PBR set with seam lines, micro-rivets,
 * edge wear, and subtle surface grain.
 */
export function createArmorPanelTextures(baseHex = '#525b6a', accentHex = '#e67e22'): PbrTextureSet {
  const size = 512;
  const rand = seededRand(4201);
  const [albedoC, aCtx] = makeCanvas(size);
  const [heightC, hCtx] = makeCanvas(size);
  const [roughC, rCtx] = makeCanvas(size);
  const [aoC, oCtx] = makeCanvas(size);

  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#929292'; // ~0.57 roughness
  rCtx.fillRect(0, 0, size, size);
  oCtx.fillStyle = '#ffffff';
  oCtx.fillRect(0, 0, size, size);

  // Micro grain variation
  for (let i = 0; i < 4500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 5;
    const h = 1 + rand() * 3;
    const alpha = 0.03 + rand() * 0.04;
    aCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    aCtx.fillRect(x, y, w, h);
    const rv = Math.round(125 + (rand() - 0.5) * 42);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.28)`;
    rCtx.fillRect(x, y, w + 2, h + 2);
  }

  // Subtle industrial caution stripe accent along top seam
  aCtx.fillStyle = accentHex;
  aCtx.globalAlpha = 0.9;
  aCtx.fillRect(0, 26, size, 12);
  aCtx.globalAlpha = 1;
  rCtx.fillStyle = '#686868';
  rCtx.fillRect(0, 26, size, 12);

  // Panel grid seams
  const seams = [0, 128, 256, 384, 512];
  for (const pos of seams) {
    aCtx.fillStyle = 'rgba(12,14,18,0.55)';
    aCtx.fillRect(0, pos - 2, size, 4);
    aCtx.fillRect(pos - 2, 0, 4, size);

    hCtx.fillStyle = '#303030';
    hCtx.fillRect(0, pos - 2, size, 4);
    hCtx.fillRect(pos - 2, 0, 4, size);

    oCtx.fillStyle = '#6e6e6e';
    oCtx.fillRect(0, pos - 4, size, 8);
    oCtx.fillRect(pos - 4, 0, 8, size);

    // Subtle edge highlight
    aCtx.fillStyle = 'rgba(255,255,255,0.08)';
    aCtx.fillRect(0, pos + 2, size, 2);
    aCtx.fillRect(pos + 2, 0, 2, size);
  }

  // Corner rivets inside each panel quadrant
  for (let gx = 0; gx < 2; gx++) {
    for (let gy = 0; gy < 2; gy++) {
      const bx = gx * 256;
      const by = gy * 256;
      const pts = [
        [bx + 18, by + 18],
        [bx + 238, by + 18],
        [bx + 18, by + 238],
        [bx + 238, by + 238],
      ];
      for (const [rx, ry] of pts) {
        aCtx.fillStyle = 'rgba(220,228,238,0.35)';
        aCtx.beginPath();
        aCtx.arc(rx, ry, 4.5, 0, Math.PI * 2);
        aCtx.fill();

        aCtx.fillStyle = 'rgba(18,22,28,0.45)';
        aCtx.beginPath();
        aCtx.arc(rx, ry, 2.2, 0, Math.PI * 2);
        aCtx.fill();

        hCtx.fillStyle = '#d4d4d4';
        hCtx.beginPath();
        hCtx.arc(rx, ry, 4.5, 0, Math.PI * 2);
        hCtx.fill();
      }
    }
  }

  const normalC = heightToNormalCanvas(heightC, 2.8);
  return {
    map: finalizeTexture(albedoC, true, 'armor_albedo.png'),
    normalMap: finalizeTexture(normalC, false, 'armor_normal.png'),
    roughnessMap: finalizeTexture(roughC, false, 'armor_roughness.png'),
    aoMap: finalizeTexture(aoC, false, 'armor_ao.png'),
  };
}

/**
 * Generates brushed anisotropic-feeling metal maps for titanium / steel / chrome.
 */
export function createBrushedMetalTextures(baseHex = '#a6b0bf'): PbrTextureSet {
  const size = 512;
  const rand = seededRand(8813);
  const [albedoC, aCtx] = makeCanvas(size);
  const [heightC, hCtx] = makeCanvas(size);
  const [roughC, rCtx] = makeCanvas(size);

  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#484848'; // ~0.28 roughness
  rCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const shade = (rand() - 0.5) * 18;
    const alpha = 0.08 + rand() * 0.12;
    aCtx.fillStyle = shade > 0 ? `rgba(255,255,255,${alpha * 0.45})` : `rgba(0,0,0,${alpha * 0.35})`;
    aCtx.fillRect(0, y, size, 1);

    const hv = Math.round(128 + (rand() - 0.5) * 44);
    hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hCtx.fillRect(0, y, size, 1);

    const rv = Math.round(58 + (rand() - 0.5) * 40);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(0, y, size, 1);
  }

  const normalC = heightToNormalCanvas(heightC, 1.4);
  return {
    map: finalizeTexture(albedoC, true, 'brushed_metal_albedo.png'),
    normalMap: finalizeTexture(normalC, false, 'brushed_metal_normal.png'),
    roughnessMap: finalizeTexture(roughC, false, 'brushed_metal_roughness.png'),
  };
}

/**
 * Generates knurled rubber/leatherette grip texture set.
 */
export function createGripTextures(baseHex = '#2c3038'): PbrTextureSet {
  const size = 256;
  const [albedoC, aCtx] = makeCanvas(size);
  const [heightC, hCtx] = makeCanvas(size);
  const [roughC, rCtx] = makeCanvas(size);

  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#404040';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c8c8c8'; // ~0.78 roughness
  rCtx.fillRect(0, 0, size, size);

  const step = 16;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const cx = x + step / 2;
      const cy = y + step / 2;
      hCtx.fillStyle = '#d8d8d8';
      hCtx.beginPath();
      hCtx.moveTo(cx, y + 2);
      hCtx.lineTo(x + step - 2, cy);
      hCtx.lineTo(cx, y + step - 2);
      hCtx.lineTo(x + 2, cy);
      hCtx.closePath();
      hCtx.fill();

      aCtx.fillStyle = 'rgba(255,255,255,0.06)';
      aCtx.beginPath();
      aCtx.moveTo(cx, y + 3);
      aCtx.lineTo(x + step - 3, cy);
      aCtx.lineTo(cx, cy);
      aCtx.closePath();
      aCtx.fill();
    }
  }

  const normalC = heightToNormalCanvas(heightC, 3.0);
  return {
    map: finalizeTexture(albedoC, true, 'grip_albedo.png', 2),
    normalMap: finalizeTexture(normalC, false, 'grip_normal.png', 2),
    roughnessMap: finalizeTexture(roughC, false, 'grip_roughness.png', 2),
  };
}

/**
 * Generates warm architectural timber plank PBR texture set.
 */
export function createWoodTextures(): PbrTextureSet {
  const size = 512;
  const rand = seededRand(9901);
  const [albedoC, aCtx] = makeCanvas(size);
  const [heightC, hCtx] = makeCanvas(size);
  const [roughC, rCtx] = makeCanvas(size);

  aCtx.fillStyle = '#8b6440';
  aCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#b4b4b4';
  rCtx.fillRect(0, 0, size, size);

  const plankH = 64;
  for (let p = 0; p < size / plankH; p++) {
    const py = p * plankH;
    const toneShift = (rand() - 0.5) * 28;
    const r = Math.round(138 + toneShift);
    const g = Math.round(98 + toneShift * 0.72);
    const b = Math.round(64 + toneShift * 0.45);
    aCtx.fillStyle = `rgb(${r},${g},${b})`;
    aCtx.fillRect(0, py, size, plankH);

    // Grain lines
    for (let i = 0; i < 36; i++) {
      const gy = py + rand() * plankH;
      aCtx.strokeStyle = rand() > 0.5 ? 'rgba(50,30,15,0.16)' : 'rgba(220,175,130,0.12)';
      aCtx.lineWidth = 1 + rand() * 2;
      aCtx.beginPath();
      aCtx.moveTo(0, gy);
      aCtx.bezierCurveTo(size * 0.33, gy + (rand() - 0.5) * 6, size * 0.66, gy + (rand() - 0.5) * 6, size, gy);
      aCtx.stroke();
    }

    // Seam
    aCtx.fillStyle = 'rgba(30,20,12,0.75)';
    aCtx.fillRect(0, py, size, 3);
    hCtx.fillStyle = '#202020';
    hCtx.fillRect(0, py, size, 3);
    rCtx.fillStyle = '#e0e0e0';
    rCtx.fillRect(0, py, size, 3);
  }

  const normalC = heightToNormalCanvas(heightC, 2.2);
  return {
    map: finalizeTexture(albedoC, true, 'oak_albedo.png', 2),
    normalMap: finalizeTexture(normalC, false, 'oak_normal.png', 2),
    roughnessMap: finalizeTexture(roughC, false, 'oak_roughness.png', 2),
  };
}

/**
 * Generates poured architectural concrete PBR textures.
 */
export function createConcreteTextures(): PbrTextureSet {
  const size = 512;
  const rand = seededRand(3141);
  const [albedoC, aCtx] = makeCanvas(size);
  const [heightC, hCtx] = makeCanvas(size);
  const [roughC, rCtx] = makeCanvas(size);

  aCtx.fillStyle = '#7c8087';
  aCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d2d2d2';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 6000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const sz = 2 + rand() * 14;
    const alpha = 0.02 + rand() * 0.04;
    const light = rand() > 0.5;
    aCtx.fillStyle = light ? `rgba(255,255,255,${alpha})` : `rgba(20,22,26,${alpha})`;
    aCtx.fillRect(x, y, sz, sz);
    hCtx.fillStyle = light ? `rgba(170,170,170,0.08)` : `rgba(90,90,90,0.08)`;
    hCtx.fillRect(x, y, sz, sz);
  }

  // Form tie grid seams
  for (let p = 0; p <= size; p += 256) {
    aCtx.fillStyle = 'rgba(25,28,34,0.35)';
    aCtx.fillRect(0, p - 1, size, 2);
    aCtx.fillRect(p - 1, 0, 2, size);
    hCtx.fillStyle = '#404040';
    hCtx.fillRect(0, p - 1, size, 2);
    hCtx.fillRect(p - 1, 0, 2, size);
  }

  const normalC = heightToNormalCanvas(heightC, 1.8);
  return {
    map: finalizeTexture(albedoC, true, 'concrete_albedo.png', 2),
    normalMap: finalizeTexture(normalC, false, 'concrete_normal.png', 2),
    roughnessMap: finalizeTexture(roughC, false, 'concrete_roughness.png', 2),
  };
}
