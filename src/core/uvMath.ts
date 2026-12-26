export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function roundNum(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 64) : 'model';
}

export function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx === -1) return '';
  return filename.slice(idx + 1).toLowerCase();
}

export function extractBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/\//, '');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || filePath;
}

export function estimateUniqueEdges(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | null,
  vertexCount: number,
  triangleCount: number,
): number {
  if (vertexCount <= 0 || triangleCount <= 0) return 0;
  // For performance on very large meshes, fall back to Euler/triangle estimate.
  if (triangleCount > 60000) {
    return Math.round(triangleCount * 1.5);
  }
  const edges = new Set<string>();
  const getKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  if (indices) {
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      edges.add(getKey(a, b));
      edges.add(getKey(b, c));
      edges.add(getKey(c, a));
    }
  } else {
    // Non-indexed triangle soup
    const count = Math.floor(positions.length / 9) * 3;
    return Math.round(count);
  }
  return edges.size;
}

export interface UvBounds {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
  outOfUnitSquare: boolean;
  triangleCount: number;
}

export function computeUvBounds(
  uvs: ArrayLike<number>,
  indices?: ArrayLike<number> | null,
): UvBounds {
  if (!uvs || uvs.length < 2) {
    return {
      minU: 0,
      maxU: 1,
      minV: 0,
      maxV: 1,
      outOfUnitSquare: false,
      triangleCount: 0,
    };
  }
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i + 1 < uvs.length; i += 2) {
    const u = uvs[i];
    const v = uvs[i + 1];
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const triangleCount = indices
    ? Math.floor(indices.length / 3)
    : Math.floor(uvs.length / 6);
  const outOfUnitSquare = minU < -0.001 || maxU > 1.001 || minV < -0.001 || maxV > 1.001;
  return {
    minU: roundNum(minU, 3),
    maxU: roundNum(maxU, 3),
    minV: roundNum(minV, 3),
    maxV: roundNum(maxV, 3),
    outOfUnitSquare,
    triangleCount,
  };
}

export function matchTextureFile(
  targetPath: string,
  availableNames: string[],
): string | null {
  const base = extractBasename(targetPath).toLowerCase();
  if (!base) return null;
  const exact = availableNames.find((n) => extractBasename(n).toLowerCase() === base);
  if (exact) return exact;
  const stem = base.replace(/\.[^/.]+$/, '');
  const stemMatch = availableNames.find(
    (n) => extractBasename(n).toLowerCase().replace(/\.[^/.]+$/, '') === stem,
  );
  return stemMatch ?? null;
}
