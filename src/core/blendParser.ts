import { gunzipSync } from 'fflate';
import { decompress as zstdDecompress } from 'fzstd';

export interface BlendHeader {
  compression: 'none' | 'gzip' | 'zstd' | 'unknown';
  magic: string;
  pointerSize: 4 | 8;
  endianness: 'little' | 'big';
  versionRaw: string;
  versionFormatted: string;
  headerSize: number;
  bheadSize: 20 | 24 | 32 | 40;
}

export interface BlendBlockHeader {
  code: string;
  size: number;
  oldPtr: bigint;
  sdnaIndex: number;
  count: number;
  dataOffset: number;
}

export interface DnaField {
  typeName: string;
  name: string;
  rawName: string;
  offset: number;
  size: number;
  isPointer: boolean;
  arrayCount: number;
}

export interface DnaStruct {
  typeName: string;
  size: number;
  fields: DnaField[];
  fieldMap: Map<string, DnaField>;
}

export interface ExtractedUvChannel {
  name: string;
  /** Length = triangleVertexCount * 2 (unshared loop UVs) or vertexCount * 2 */
  data: Float32Array;
}

export interface ExtractedMaterialGroup {
  start: number;
  count: number;
  materialIndex: number;
}

export interface ExtractedBlendMesh {
  name: string;
  /** Interleaved XYZ positions in Three.js Y-up space */
  positions: Float32Array;
  /** Optional index buffer (omitted when expanded for loop UVs / multi-material faces) */
  indices: Uint32Array | null;
  /** Optional per-corner normals (smooth/flat mixed, respecting sharp_face / ME_SMOOTH) */
  normals: Float32Array | null;
  /** Optional linear RGB vertex/corner colors (3 floats per vertex) */
  colors: Float32Array | null;
  /** All extracted UV channels (first channel is primary `uv`) */
  uvChannels: ExtractedUvChannel[];
  /** Material names assigned to slots 0..N-1 (null preserves sparse slot indices) */
  materialNames: Array<string | null>;
  /** Draw groups by material slot (offsets into index buffer or unindexed vertices) */
  groups: ExtractedMaterialGroup[];
  vertexCount: number;
  triangleCount: number;
}

export interface ExtractedBlendBone {
  name: string;
  parentName: string | null;
  head: [number, number, number];
  tail: [number, number, number];
}

export interface ExtractedBlendArmature {
  name: string;
  bones: ExtractedBlendBone[];
}

export interface ExtractedBlendCollection {
  name: string;
  objectNames: string[];
  childCollectionNames: string[];
}

export interface ExtractedBlendObject {
  name: string;
  type: number; // 0=Empty, 1=Mesh, 10=Lamp/Light, 11=Camera, 25=Armature
  location: [number, number, number];
  rotation: [number, number, number];
  /** Blender quaternion [w, x, y, z] */
  quat: [number, number, number, number];
  /** Blender eRotationModes (0=QUAT, 1=XYZ, 2=XZY, 3=YXZ, 4=YZX, 5=ZXY, 6=ZYX) */
  rotMode: number;
  scale: [number, number, number];
  /** Column-major 4x4 Blender world matrix (if present in DNA) */
  worldMatrix: Float32Array | null;
  meshName: string | null;
  armatureName: string | null;
  cameraName: string | null;
  lightName: string | null;
  parentName: string | null;
  /** Instanced collection name (Empty with instance_collection / dup_group) */
  instanceCollectionName: string | null;
  /** Object-level material slot overrides (applied when matbits[i] === 1) */
  materialOverrides: Array<string | null> | null;
  materialBits: number[] | null;
}

export interface ExtractedBlendMaterialTextures {
  baseColor?: string;
  normal?: string;
  bump?: string;
  roughness?: string;
  metallic?: string;
  emissive?: string;
  alpha?: string;
  /** True when the Principled BSDF Alpha input is linked to an Image Texture's Alpha socket (RGBA) */
  alphaFromRgba?: boolean;
}

export interface ExtractedBlendMaterial {
  name: string;
  /** Linear RGB [0..1] */
  color: [number, number, number];
  emissive: [number, number, number];
  emissiveIntensity: number;
  roughness: number;
  metallic: number;
  alpha: number;
  alphaCutoff: number;
  clearcoat: number;
  transmission: number;
  ior: number;
  usesNodes: boolean;
  textures: ExtractedBlendMaterialTextures;
}

export interface ExtractedBlendImage {
  name: string;
  filepath: string;
  packed: boolean;
  mimeType: string;
  byteLength: number;
  isColor: boolean;
  /** Zero-copy view of raw packed image bytes (PNG/JPG/TGA/WEBP/TIFF/BMP) */
  data?: Uint8Array;
  /** Optional base64 representation (only used when JSON serialization is requested) */
  base64?: string;
}

export interface ExtractedBlendLight {
  name: string;
  type: 'point' | 'directional' | 'spot' | 'area';
  color: [number, number, number];
  energy: number;
}

export interface ExtractedBlendCamera {
  name: string;
  lens: number;
  sensorWidth: number;
  clipStart: number;
  clipEnd: number;
  isOrtho: boolean;
}

export interface ParsedBlendFile {
  header: BlendHeader;
  blockCount: number;
  sdnaStructCount: number;
  objects: ExtractedBlendObject[];
  meshes: ExtractedBlendMesh[];
  materials: ExtractedBlendMaterial[];
  images: ExtractedBlendImage[];
  armatures: ExtractedBlendArmature[];
  collections: ExtractedBlendCollection[];
  actions: string[];
  cameras: ExtractedBlendCamera[];
  lights: ExtractedBlendLight[];
  externalTexturePaths: string[];
  warnings: string[];
  notes: string[];
  parseTimeMs: number;
}

// Blender CustomData layer type identifiers (DNA_customdata_types.h)
const CD_MTFACE = 5;
const CD_PROP_INT32 = 11;
const CD_MLOOPUV = 16;
const CD_MLOOPCOL = 17;
const CD_MPOLY = 25;
const CD_MLOOP = 26;
const CD_PROP_COLOR = 47;
const CD_PROP_FLOAT3 = 48;
const CD_PROP_FLOAT2 = 49;
const CD_PROP_BOOL = 50;
const CD_PROP_BYTE_COLOR = 52;

const KNOWN_ID_PREFIXES = new Set([
  'OB', 'ME', 'MA', 'IM', 'AR', 'AC', 'CA', 'LA', 'LI', 'SC', 'NT', 'GR', 'CO',
  'WO', 'TX', 'CU', 'MB', 'SF', 'LT', 'TE', 'VF', 'BR', 'KE', 'SN', 'LS', 'PA',
  'MC', 'WS', 'CV', 'GP', 'PT', 'VO', 'RD', 'WM', 'PL', 'PC',
]);

const MAX_MESH_VERTS = 2_000_000;
const MAX_MESH_POLYS = 2_000_000;
const MAX_MESH_LOOPS = 6_000_000;
const MAX_LIST_NODES = 2_048;

const textDecoder = new TextDecoder('utf-8', { fatal: false });

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(bytes.length, offset + length);
  let out = '';
  for (let i = offset; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function readBlockCode(bytes: Uint8Array, offset: number): string {
  // Fast zero-regex 4-byte ASCII block code reader
  let c0 = bytes[offset];
  let c1 = bytes[offset + 1];
  let c2 = bytes[offset + 2];
  let c3 = bytes[offset + 3];
  if (c3 === 0 || c3 === 32) {
    if (c2 === 0 || c2 === 32) {
      if (c1 === 0 || c1 === 32) {
        return c0 === 0 || c0 === 32 ? '' : String.fromCharCode(c0);
      }
      return String.fromCharCode(c0, c1);
    }
    return String.fromCharCode(c0, c1, c2);
  }
  return String.fromCharCode(c0, c1, c2, c3);
}

function isPrintableBlockCode(bytes: Uint8Array, offset: number): boolean {
  if (offset + 4 > bytes.length) return false;
  for (let i = 0; i < 4; i++) {
    const c = bytes[offset + i];
    if (c === 0) return i >= 2;
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function readCString(bytes: Uint8Array, offset: number, maxLength: number): string {
  if (offset < 0 || offset >= bytes.length || maxLength <= 0) return '';
  const end = Math.min(bytes.length, offset + maxLength);
  let stop = end;
  for (let i = offset; i < end; i++) {
    if (bytes[i] === 0) {
      stop = i;
      break;
    }
  }
  return textDecoder.decode(bytes.subarray(offset, stop));
}

function readCStringWithEnd(bytes: Uint8Array, offset: number, maxEnd: number): [string, number] {
  const end = Math.min(bytes.length, maxEnd);
  let stop = end;
  for (let i = offset; i < end; i++) {
    if (bytes[i] === 0) {
      stop = i;
      break;
    }
  }
  return [textDecoder.decode(bytes.subarray(offset, stop)), stop + 1];
}

function cleanBlenderIdName(raw: string): string {
  if (!raw) return 'Unnamed';
  if (raw.length > 2) {
    const prefix = raw.slice(0, 2);
    if (KNOWN_ID_PREFIXES.has(prefix)) {
      return raw.slice(2);
    }
  }
  return raw;
}

function parseArrayCount(rawName: string): number {
  let count = 1;
  let i = rawName.indexOf('[');
  while (i !== -1) {
    const close = rawName.indexOf(']', i + 1);
    if (close === -1) break;
    const dim = Number(rawName.slice(i + 1, close));
    if (Number.isFinite(dim) && dim > 0) count *= dim;
    i = rawName.indexOf('[', close + 1);
  }
  return count;
}

function stripNameDecorators(rawName: string): string {
  let s = rawName;
  // Handle function pointers like "(*func)()"
  if (s.startsWith('(*')) {
    const end = s.indexOf(')');
    return end > 2 ? s.slice(2, end).trim() : s;
  }
  let start = 0;
  while (start < s.length && s.charCodeAt(start) === 42 /* '*' */) start++;
  let end = s.indexOf('[', start);
  if (end === -1) end = s.length;
  return s.slice(start, end).trim();
}

function sniffImageMime(bytes: Uint8Array, filename: string): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
    ) {
      return 'image/tiff';
    }
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return 'image/bmp';
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      return 'image/gif';
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.tga')) return 'image/x-tga';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'application/octet-stream';
}

export function detectBlendCompression(bytes: Uint8Array): 'none' | 'gzip' | 'zstd' | 'unknown' {
  if (bytes.length < 7) return 'unknown';
  if (readAscii(bytes, 0, 7) === 'BLENDER') return 'none';
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  // Zstd frame magic 0xFD2FB528 (LE: 28 B5 2F FD)
  if (bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) {
    return 'zstd';
  }
  // Zstd skippable frame magic 0x184D2A50..0x184D2A5F (LE: 5x 2A 4D 18)
  if ((bytes[0] & 0xf0) === 0x50 && bytes[1] === 0x2a && bytes[2] === 0x4d && bytes[3] === 0x18) {
    return 'zstd';
  }
  return 'unknown';
}

function formatVersion(raw: string): string {
  if (/^\d{3}$/.test(raw)) {
    return `${raw[0]}.${raw.slice(1)}`;
  }
  if (/^\d{4}$/.test(raw)) {
    const major = Number(raw.slice(0, 2));
    const minor = Number(raw.slice(2, 4));
    return `${major}.${minor}`;
  }
  return raw;
}

export function parseBlendHeader(
  bytes: Uint8Array,
  compression: BlendHeader['compression'],
): BlendHeader | null {
  if (bytes.length < 12) return null;
  if (readAscii(bytes, 0, 7) !== 'BLENDER') return null;

  // Blender 5.0+ 17-byte header: "BLENDER" + "17" + "-" + "01" + ("v"|"V") + "0500"
  const c7 = bytes[7];
  const c8 = bytes[8];
  if (c7 >= 48 && c7 <= 57 && c8 >= 48 && c8 <= 57 && bytes.length >= 17) {
    const headerLen = Number(String.fromCharCode(c7, c8));
    if (headerLen >= 17 && headerLen <= bytes.length) {
      const endianChar = String.fromCharCode(bytes[12]);
      const versionRaw = readAscii(bytes, 13, 4);
      // Blender 5.0 uses LargeBHead8 (32 bytes); validate offset at runtime in parseBlockHeaders
      return {
        compression,
        magic: 'BLENDER',
        pointerSize: 8,
        endianness: endianChar === 'V' ? 'big' : 'little',
        versionRaw,
        versionFormatted: formatVersion(versionRaw),
        headerSize: headerLen,
        bheadSize: 32,
      };
    }
  }

  // Standard Blender 1.x - 4.x 12-byte header: "BLENDER" + ("_"|"-") + ("v"|"V") + "306"
  const ptrChar = String.fromCharCode(c7);
  const endianChar = String.fromCharCode(c8);
  const versionRaw = readAscii(bytes, 9, 3);
  const pointerSize: 4 | 8 = ptrChar === '-' ? 8 : 4;
  return {
    compression,
    magic: 'BLENDER',
    pointerSize,
    endianness: endianChar === 'V' ? 'big' : 'little',
    versionRaw,
    versionFormatted: formatVersion(versionRaw),
    headerSize: 12,
    bheadSize: pointerSize === 8 ? 24 : 20,
  };
}

function align4(offset: number): number {
  return (offset + 3) & ~3;
}

function findNextBlockOffset(bytes: Uint8Array, dataOffset: number, size: number): number {
  const next = dataOffset + size;
  if (next >= bytes.length || isPrintableBlockCode(bytes, next)) return next;
  // Probe relative data padding (size padded to 4 bytes — handles Blender 5.0 17-byte header)
  const relPad = (4 - (size & 3)) & 3;
  if (relPad > 0 && next + relPad < bytes.length && isPrintableBlockCode(bytes, next + relPad)) {
    return next + relPad;
  }
  // Probe absolute 4-byte file alignment
  const aligned = align4(next);
  if (aligned < bytes.length && isPrintableBlockCode(bytes, aligned)) {
    return aligned;
  }
  return next;
}

function parseBlockHeaders(bytes: Uint8Array, header: BlendHeader): BlendBlockHeader[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = header.endianness === 'little';
  const blocks: BlendBlockHeader[] = [];
  let offset = header.headerSize;

  // Blender 5.0+ LargeBHead8 (32 bytes: code[4], SDNAnr:i32, old:u64, len:i64, nr:i64)
  // Auto-detect 40-byte variant if first block points to non-printable code at +32+len
  if (header.headerSize >= 17) {
    let bheadSize: 32 | 40 = 32;
    if (offset + 40 <= bytes.length) {
      const len32 = Number(view.getBigInt64(offset + 16, le));
      const probe32 = len32 >= 0 ? findNextBlockOffset(bytes, offset + 32, len32) : -1;
      const valid32 =
        probe32 >= 0 &&
        probe32 <= bytes.length &&
        (probe32 === bytes.length || isPrintableBlockCode(bytes, probe32));
      if (!valid32) {
        const len40 = Number(view.getBigInt64(offset + 24, le));
        const probe40 = len40 >= 0 ? findNextBlockOffset(bytes, offset + 40, len40) : -1;
        if (probe40 >= 0 && probe40 <= bytes.length && isPrintableBlockCode(bytes, probe40)) {
          bheadSize = 40;
        }
      }
    }
    header.bheadSize = bheadSize;

    while (offset + bheadSize <= bytes.length) {
      const code = readBlockCode(bytes, offset);
      const sdnaIndex = view.getInt32(offset + 4, le);
      let oldPtr: bigint;
      let size: number;
      let count: number;
      if (bheadSize === 32) {
        oldPtr = view.getBigUint64(offset + 8, le);
        size = Number(view.getBigInt64(offset + 16, le));
        count = Number(view.getBigInt64(offset + 24, le));
      } else {
        oldPtr = view.getBigUint64(offset + 8, le);
        size = Number(view.getBigInt64(offset + 24, le));
        count = Number(view.getBigInt64(offset + 32, le));
      }
      const dataOffset = offset + bheadSize;
      if (size < 0 || !Number.isSafeInteger(size) || dataOffset + size > bytes.length) break;
      blocks.push({ code, size, oldPtr, sdnaIndex, count, dataOffset });
      if (code === 'ENDB') break;
      offset = findNextBlockOffset(bytes, dataOffset, size);
    }
    return blocks;
  }

  const bheadSize = header.pointerSize === 8 ? 24 : 20;
  while (offset + bheadSize <= bytes.length) {
    const code = readBlockCode(bytes, offset);
    const size = view.getInt32(offset + 4, le);
    let oldPtr: bigint;
    let sdnaIndex: number;
    let count: number;
    if (header.pointerSize === 8) {
      oldPtr = view.getBigUint64(offset + 8, le);
      sdnaIndex = view.getInt32(offset + 16, le);
      count = view.getInt32(offset + 20, le);
    } else {
      oldPtr = BigInt(view.getUint32(offset + 8, le));
      sdnaIndex = view.getInt32(offset + 12, le);
      count = view.getInt32(offset + 16, le);
    }
    const dataOffset = offset + bheadSize;
    if (size < 0 || dataOffset + size > bytes.length) break;
    blocks.push({ code, size, oldPtr, sdnaIndex, count, dataOffset });
    if (code === 'ENDB') break;
    offset = findNextBlockOffset(bytes, dataOffset, size);
  }
  return blocks;
}

function parseDna1(
  bytes: Uint8Array,
  block: BlendBlockHeader,
  header: BlendHeader,
): DnaStruct[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = header.endianness === 'little';
  let pos = block.dataOffset;
  const end = block.dataOffset + block.size;

  if (pos + 4 > end || readAscii(bytes, pos, 4) !== 'SDNA') return [];
  pos += 4;

  // NAME
  if (pos + 8 > end || readAscii(bytes, pos, 4) !== 'NAME') return [];
  pos += 4;
  const nameCount = view.getInt32(pos, le);
  pos += 4;
  const names: string[] = new Array(Math.max(0, nameCount));
  for (let i = 0; i < nameCount && pos < end; i++) {
    const [s, nextPos] = readCStringWithEnd(bytes, pos, end);
    names[i] = s;
    pos = nextPos;
  }
  pos = block.dataOffset + align4(pos - block.dataOffset);

  // TYPE
  if (pos + 8 > end || readAscii(bytes, pos, 4) !== 'TYPE') return [];
  pos += 4;
  const typeCount = view.getInt32(pos, le);
  pos += 4;
  const types: string[] = new Array(Math.max(0, typeCount));
  for (let i = 0; i < typeCount && pos < end; i++) {
    const [s, nextPos] = readCStringWithEnd(bytes, pos, end);
    types[i] = s;
    pos = nextPos;
  }
  pos = block.dataOffset + align4(pos - block.dataOffset);

  // TLEN
  if (pos + 4 > end || readAscii(bytes, pos, 4) !== 'TLEN') return [];
  pos += 4;
  const typeLengths = new Uint16Array(Math.max(0, typeCount));
  for (let i = 0; i < typeCount && pos + 2 <= end; i++) {
    typeLengths[i] = view.getUint16(pos, le);
    pos += 2;
  }
  pos = block.dataOffset + align4(pos - block.dataOffset);

  // STRC
  if (pos + 8 > end || readAscii(bytes, pos, 4) !== 'STRC') return [];
  pos += 4;
  const structCount = view.getInt32(pos, le);
  pos += 4;

  const structs: DnaStruct[] = new Array(Math.max(0, structCount));
  let actualCount = 0;
  for (let s = 0; s < structCount && pos + 4 <= end; s++) {
    const typeIndex = view.getUint16(pos, le);
    const fieldCount = view.getUint16(pos + 2, le);
    pos += 4;
    const typeName = types[typeIndex] ?? `Struct_${s}`;
    let fieldOffset = 0;
    const fields: DnaField[] = new Array(fieldCount);
    const fieldMap = new Map<string, DnaField>();
    let actualFields = 0;

    for (let f = 0; f < fieldCount && pos + 4 <= end; f++) {
      const fTypeIdx = view.getUint16(pos, le);
      const fNameIdx = view.getUint16(pos + 2, le);
      pos += 4;
      const fTypeName = types[fTypeIdx] ?? 'unknown';
      const rawName = names[fNameIdx] ?? 'field';
      const isPointer = rawName.charCodeAt(0) === 42 || rawName.includes('(*');
      const arrayCount = parseArrayCount(rawName);
      const elemSize = isPointer ? header.pointerSize : (typeLengths[fTypeIdx] ?? 0);
      const size = elemSize * arrayCount;
      const cleanName = stripNameDecorators(rawName);
      const field: DnaField = {
        typeName: fTypeName,
        name: cleanName,
        rawName,
        offset: fieldOffset,
        size,
        isPointer,
        arrayCount,
      };
      fields[actualFields++] = field;
      fieldMap.set(cleanName, field);
      fieldOffset += size;
    }

    if (actualFields < fieldCount) fields.length = actualFields;
    structs[actualCount++] = {
      typeName,
      size: typeLengths[typeIndex] ?? fieldOffset,
      fields,
      fieldMap,
    };
  }
  if (actualCount < structs.length) structs.length = actualCount;
  return structs;
}

function readPtr(
  view: DataView,
  offset: number,
  pointerSize: 4 | 8,
  le: boolean,
): bigint {
  if (offset < 0 || offset + pointerSize > view.byteLength) return 0n;
  return pointerSize === 8
    ? view.getBigUint64(offset, le)
    : BigInt(view.getUint32(offset, le));
}

function readI32(view: DataView, offset: number, le: boolean, fallback = 0): number {
  if (offset < 0 || offset + 4 > view.byteLength) return fallback;
  return view.getInt32(offset, le);
}

function readI16(view: DataView, offset: number, le: boolean, fallback = 0): number {
  if (offset < 0 || offset + 2 > view.byteLength) return fallback;
  return view.getInt16(offset, le);
}

function readF32(view: DataView, offset: number, le: boolean, fallback = 0): number {
  if (offset < 0 || offset + 4 > view.byteLength) return fallback;
  const v = view.getFloat32(offset, le);
  return Number.isFinite(v) ? v : fallback;
}

function readFieldF32(
  view: DataView,
  base: number,
  struct: DnaStruct | undefined,
  fieldName: string,
  le: boolean,
  fallback: number,
): number {
  const f = struct?.fieldMap.get(fieldName);
  if (!f || f.size < 4) return fallback;
  return readF32(view, base + f.offset, le, fallback);
}

function readFieldI32(
  view: DataView,
  base: number,
  struct: DnaStruct | undefined,
  fieldName: string,
  le: boolean,
  fallback: number,
): number {
  const f = struct?.fieldMap.get(fieldName);
  if (!f || f.size < 4) return fallback;
  return readI32(view, base + f.offset, le, fallback);
}

function readFieldPtr(
  view: DataView,
  base: number,
  struct: DnaStruct | undefined,
  fieldName: string,
  pointerSize: 4 | 8,
  le: boolean,
): bigint {
  const f = struct?.fieldMap.get(fieldName);
  if (!f || !f.isPointer) return 0n;
  return readPtr(view, base + f.offset, pointerSize, le);
}

function getIdName(
  bytes: Uint8Array,
  blockOffset: number,
  struct: DnaStruct | undefined,
  structsByName: Map<string, DnaStruct>,
  pointerSize: 4 | 8,
): string {
  const idField = struct?.fieldMap.get('id');
  if (idField) {
    const idStruct = structsByName.get('ID');
    const nameField = idStruct?.fieldMap.get('name');
    if (nameField) {
      return cleanBlenderIdName(
        readCString(bytes, blockOffset + idField.offset + nameField.offset, nameField.size || 66),
      );
    }
  }
  // Safe fallback for 64-bit (next+prev+lib = 24) and 32-bit (next+prev+lib = 12)
  const fallbackOffset = pointerSize === 8 ? 24 : 12;
  return cleanBlenderIdName(readCString(bytes, blockOffset + fallbackOffset, 66));
}

function parseListBase(
  view: DataView,
  base: number,
  listField: DnaField | undefined,
  blocksByPtr: Map<bigint, BlendBlockHeader>,
  structs: DnaStruct[],
  structsByName: Map<string, DnaStruct>,
  fallbackStructName: string,
  pointerSize: 4 | 8,
  le: boolean,
): Array<{ block: BlendBlockHeader; struct: DnaStruct | undefined }> {
  if (!listField) return [];
  const firstPtr = readPtr(view, base + listField.offset, pointerSize, le);
  const out: Array<{ block: BlendBlockHeader; struct: DnaStruct | undefined }> = [];
  const visited = new Set<bigint>();
  let curPtr = firstPtr;

  while (curPtr !== 0n && !visited.has(curPtr) && out.length < MAX_LIST_NODES) {
    visited.add(curPtr);
    const blk = blocksByPtr.get(curPtr);
    if (!blk) break;
    const st = structs[blk.sdnaIndex] ?? structsByName.get(fallbackStructName);
    out.push({ block: blk, struct: st });
    const nextField = st?.fieldMap.get('next');
    if (nextField) {
      curPtr = readPtr(view, blk.dataOffset + nextField.offset, pointerSize, le);
    } else {
      // `next` is always the first pointer in Blender ListBase structs
      curPtr = readPtr(view, blk.dataOffset, pointerSize, le);
    }
  }
  return out;
}

export function parseBlendFile(input: ArrayBuffer | Uint8Array, filename: string): ParsedBlendFile {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const rawBytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const warnings: string[] = [];
  const notes: string[] = [];

  const compression = detectBlendCompression(rawBytes);
  let bytes = rawBytes;

  if (compression === 'gzip') {
    try {
      bytes = gunzipSync(rawBytes);
      notes.push('Decompressed gzip-compressed .blend archive.');
    } catch {
      return emptyReport(filename, compression, [
        'Failed to decompress gzip-encoded .blend file. The archive may be corrupted.',
      ]);
    }
  } else if (compression === 'zstd') {
    try {
      bytes = zstdDecompress(rawBytes);
      notes.push('Decompressed Zstandard (zstd) .blend archive natively.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown zstd error';
      warnings.push(
        `Failed to decompress Zstandard-compressed .blend file (${msg}). Try re-saving in Blender with File -> Save As -> uncheck Compress, or process via headless Blender.`,
      );
      return emptyReport(filename, compression, warnings);
    }
  } else if (compression !== 'none') {
    warnings.push(
      'File header does not match a valid Blender (.blend) signature. Ensure the file is a genuine .blend scene.',
    );
    return emptyReport(filename, compression, warnings);
  }

  const header = parseBlendHeader(bytes, compression);
  if (!header) {
    warnings.push('Could not parse Blender file header.');
    return emptyReport(filename, compression, warnings);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = header.endianness === 'little';
  const ptrSize = header.pointerSize;
  const blocks = parseBlockHeaders(bytes, header);
  const dnaBlock = blocks.find((b) => b.code === 'DNA1');
  const structs = dnaBlock ? parseDna1(bytes, dnaBlock, header) : [];
  const structsByName = new Map<string, DnaStruct>();
  for (const s of structs) structsByName.set(s.typeName, s);

  const blocksByPtr = new Map<bigint, BlendBlockHeader>();
  for (const b of blocks) {
    if (b.oldPtr !== 0n && !blocksByPtr.has(b.oldPtr)) {
      blocksByPtr.set(b.oldPtr, b);
    }
  }

  // 1. Extract Images (IM) — supports both Image.packedfiles (2.7–5.0) and legacy Image.packedfile
  const imStruct = structsByName.get('Image');
  const images: ExtractedBlendImage[] = [];
  const imageNameByPtr = new Map<bigint, string>();
  const externalTexturePaths: string[] = [];

  for (const b of blocks) {
    if (b.code !== 'IM') continue;
    const st = structs[b.sdnaIndex] ?? imStruct;
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    if (b.oldPtr !== 0n) imageNameByPtr.set(b.oldPtr, name);

    const fpField = st?.fieldMap.get('filepath') ?? st?.fieldMap.get('name');
    const filepath = fpField
      ? readCString(bytes, b.dataOffset + fpField.offset, fpField.size || 1024)
      : '';

    // Check colorspace_settings.name ("sRGB" vs "Non-Color" / "Raw" / "Linear")
    let isColor = true;
    const csField = st?.fieldMap.get('colorspace_settings');
    if (csField) {
      const csStruct = structsByName.get(csField.typeName);
      const csNameField = csStruct?.fieldMap.get('name');
      if (csNameField) {
        const csName = readCString(
          bytes,
          b.dataOffset + csField.offset + csNameField.offset,
          csNameField.size || 64,
        ).toLowerCase();
        if (csName.includes('non-color') || csName.includes('raw') || csName.includes('linear')) {
          isColor = false;
        }
      }
    }

    let packed = false;
    let byteLength = 0;
    let imgData: Uint8Array | undefined;
    let mimeType = sniffImageMime(new Uint8Array(0), filepath || name);

    // Helper to resolve a PackedFile* pointer into raw bytes
    const tryReadPackedFile = (pfPtr: bigint): boolean => {
      if (pfPtr === 0n) return false;
      const pfBlock = blocksByPtr.get(pfPtr);
      if (!pfBlock) return false;
      const pfStruct = structs[pfBlock.sdnaIndex] ?? structsByName.get('PackedFile');
      const dataPtr = readFieldPtr(view, pfBlock.dataOffset, pfStruct, 'data', ptrSize, le);
      const pfSize = readFieldI32(view, pfBlock.dataOffset, pfStruct, 'size', le, 0);
      const dataBlock = blocksByPtr.get(dataPtr);
      if (dataBlock && pfSize > 0 && dataBlock.dataOffset + pfSize <= bytes.length) {
        packed = true;
        byteLength = pfSize;
        imgData = bytes.subarray(dataBlock.dataOffset, dataBlock.dataOffset + pfSize);
        mimeType = sniffImageMime(imgData, filepath || name);
        return true;
      }
      return false;
    };

    // Modern path: Image.packedfiles (ListBase of ImagePackedFile)
    const packedListField = st?.fieldMap.get('packedfiles');
    if (packedListField) {
      const entries = parseListBase(
        view,
        b.dataOffset,
        packedListField,
        blocksByPtr,
        structs,
        structsByName,
        'ImagePackedFile',
        ptrSize,
        le,
      );
      for (const entry of entries) {
        const pfPtr = readFieldPtr(view, entry.block.dataOffset, entry.struct, 'packedfile', ptrSize, le);
        if (tryReadPackedFile(pfPtr)) break;
      }
    }

    // Legacy path: Image.packedfile direct pointer
    if (!packed) {
      const pfPtr = readFieldPtr(view, b.dataOffset, st, 'packedfile', ptrSize, le);
      tryReadPackedFile(pfPtr);
    }

    if (!packed && filepath && filepath !== 'Render Result' && filepath !== 'Viewer Node') {
      externalTexturePaths.push(filepath);
    }

    images.push({ name, filepath, packed, mimeType, byteLength, isColor, data: imgData });
  }

  // 2. Extract Materials (MA) + Principled BSDF Node Tree + Connected Image Textures
  const maStruct = structsByName.get('Material');
  const materials: ExtractedBlendMaterial[] = [];
  const matNameByPtr = new Map<bigint, string>();
  for (const b of blocks) {
    if (b.code !== 'MA') continue;
    const st = structs[b.sdnaIndex] ?? maStruct;
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    if (b.oldPtr !== 0n) matNameByPtr.set(b.oldPtr, name);

    const useNodesField = st?.fieldMap.get('use_nodes');
    const ntPtr = readFieldPtr(view, b.dataOffset, st, 'nodetree', ptrSize, le);
    // In Blender 5.0+ use_nodes is deprecated/removed; always inspect nodetree if present
    const usesNodes = useNodesField
      ? bytes[b.dataOffset + useNodesField.offset] === 1 || ntPtr !== 0n
      : ntPtr !== 0n;

    const mat: ExtractedBlendMaterial = {
      name,
      color: [
        clamp01(readFieldF32(view, b.dataOffset, st, 'r', le, 0.72)),
        clamp01(readFieldF32(view, b.dataOffset, st, 'g', le, 0.72)),
        clamp01(readFieldF32(view, b.dataOffset, st, 'b', le, 0.72)),
      ],
      emissive: [0, 0, 0],
      emissiveIntensity: 0,
      roughness: clamp01(readFieldF32(view, b.dataOffset, st, 'roughness', le, 0.48)),
      metallic: clamp01(readFieldF32(view, b.dataOffset, st, 'metallic', le, 0.0)),
      alpha: clamp01(readFieldF32(view, b.dataOffset, st, 'a', le, 1.0)),
      alphaCutoff: clamp01(readFieldF32(view, b.dataOffset, st, 'alpha_threshold', le, 0.0)),
      clearcoat: 0,
      transmission: 0,
      ior: 1.45,
      usesNodes,
      textures: {},
    };

    if (ntPtr !== 0n) {
      extractMaterialNodeTree(
        mat,
        ntPtr,
        bytes,
        view,
        blocksByPtr,
        structs,
        structsByName,
        imageNameByPtr,
        ptrSize,
        le,
      );
    }

    materials.push(mat);
  }

  // 3. Extract Meshes (ME) — supports Blender 2.4x–5.0 (MFace, MVert/MPoly/MLoop, CustomData attributes + UVs + material_index)
  const meStruct = structsByName.get('Mesh');
  const meshes: ExtractedBlendMesh[] = [];
  const meshByPtr = new Map<bigint, ExtractedBlendMesh>();
  let totalVerts = 0;
  let totalTris = 0;
  let totalUvChannels = 0;

  for (const b of blocks) {
    if (b.code !== 'ME') continue;
    const st = structs[b.sdnaIndex] ?? meStruct;
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    const extracted = extractMeshGeometry(
      bytes,
      view,
      b,
      st,
      structs,
      structsByName,
      blocksByPtr,
      matNameByPtr,
      header,
      le,
      name,
    );
    meshes.push(extracted);
    totalVerts += extracted.vertexCount;
    totalTris += extracted.triangleCount;
    totalUvChannels += extracted.uvChannels.length;
    if (b.oldPtr !== 0n) meshByPtr.set(b.oldPtr, extracted);
  }

  // 4. Extract Armatures (AR) & Bone hierarchy
  const armatures: ExtractedBlendArmature[] = [];
  const armatureNameByPtr = new Map<bigint, string>();
  for (const b of blocks) {
    if (b.code !== 'AR') continue;
    const st = structs[b.sdnaIndex] ?? structsByName.get('bArmature');
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    if (b.oldPtr !== 0n) armatureNameByPtr.set(b.oldPtr, name);
    const bones = extractArmatureBones(
      bytes,
      view,
      b.dataOffset,
      st,
      blocksByPtr,
      structs,
      structsByName,
      ptrSize,
      le,
    );
    armatures.push({ name, bones });
  }

  // 5. Extract Lights (LA) & Cameras (CA) & Actions (AC)
  const lights: ExtractedBlendLight[] = [];
  const lightNameByPtr = new Map<bigint, string>();
  for (const b of blocks) {
    if (b.code !== 'LA') continue;
    const st = structs[b.sdnaIndex] ?? structsByName.get('Light') ?? structsByName.get('Lamp');
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    if (b.oldPtr !== 0n) lightNameByPtr.set(b.oldPtr, name);
    const typeVal = readFieldI32(view, b.dataOffset, st, 'type', le, 0) & 0xff;
    const typeMap: Record<number, ExtractedBlendLight['type']> = {
      0: 'point',
      1: 'directional',
      2: 'spot',
      4: 'area',
    };
    lights.push({
      name,
      type: typeMap[typeVal] ?? 'point',
      color: [
        clamp01(readFieldF32(view, b.dataOffset, st, 'r', le, 1)),
        clamp01(readFieldF32(view, b.dataOffset, st, 'g', le, 1)),
        clamp01(readFieldF32(view, b.dataOffset, st, 'b', le, 1)),
      ],
      energy: readFieldF32(view, b.dataOffset, st, 'energy', le, 10),
    });
  }

  const cameras: ExtractedBlendCamera[] = [];
  const cameraNameByPtr = new Map<bigint, string>();
  for (const b of blocks) {
    if (b.code !== 'CA') continue;
    const st = structs[b.sdnaIndex] ?? structsByName.get('Camera');
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    if (b.oldPtr !== 0n) cameraNameByPtr.set(b.oldPtr, name);
    const camTypeField = st?.fieldMap.get('type');
    const camType = camTypeField ? bytes[b.dataOffset + camTypeField.offset] : 0;
    cameras.push({
      name,
      lens: readFieldF32(view, b.dataOffset, st, 'lens', le, 50),
      sensorWidth: readFieldF32(view, b.dataOffset, st, 'sensor_x', le, 36),
      clipStart: readFieldF32(view, b.dataOffset, st, 'clip_start', le, readFieldF32(view, b.dataOffset, st, 'clipsta', le, 0.1)),
      clipEnd: readFieldF32(view, b.dataOffset, st, 'clip_end', le, readFieldF32(view, b.dataOffset, st, 'clipend', le, 1000)),
      isOrtho: camType === 1,
    });
  }

  const actions: string[] = [];
  for (const b of blocks) {
    if (b.code === 'AC') {
      actions.push(getIdName(bytes, b.dataOffset, structs[b.sdnaIndex], structsByName, ptrSize));
    }
  }

  // 6. Extract Objects (OB) with obmat[4][4], rotmode/quat, material overrides, parenting & instance collections
  const obStruct = structsByName.get('Object');
  const ptrToObjName = new Map<bigint, string>();
  interface RawObj {
    name: string;
    type: number;
    parentPtr: bigint;
    dataPtr: bigint;
    instanceColPtr: bigint;
    loc: [number, number, number];
    rot: [number, number, number];
    quat: [number, number, number, number];
    rotMode: number;
    scale: [number, number, number];
    worldMatrix: Float32Array | null;
    materialOverrides: Array<string | null> | null;
    materialBits: number[] | null;
  }
  const rawObjects: RawObj[] = [];

  for (const b of blocks) {
    if (b.code !== 'OB') continue;
    const st = structs[b.sdnaIndex] ?? obStruct;
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    if (b.oldPtr !== 0n) ptrToObjName.set(b.oldPtr, name);

    const typeField = st?.fieldMap.get('type');
    const objType = typeField ? readI16(view, b.dataOffset + typeField.offset, le, 0) : 0;

    const rotModeField = st?.fieldMap.get('rotmode');
    const rotMode = rotModeField ? readI16(view, b.dataOffset + rotModeField.offset, le, 1) : 1;

    const readVec3 = (field: string, fallback: [number, number, number]): [number, number, number] => {
      const f = st?.fieldMap.get(field);
      if (!f || f.size < 12) return fallback;
      const off = b.dataOffset + f.offset;
      return [readF32(view, off, le, fallback[0]), readF32(view, off + 4, le, fallback[1]), readF32(view, off + 8, le, fallback[2])];
    };

    const readQuat = (): [number, number, number, number] => {
      const f = st?.fieldMap.get('quat');
      if (!f || f.size < 16) return [1, 0, 0, 0];
      const off = b.dataOffset + f.offset;
      return [
        readF32(view, off, le, 1),
        readF32(view, off + 4, le, 0),
        readF32(view, off + 8, le, 0),
        readF32(view, off + 12, le, 0),
      ];
    };

    let worldMatrix: Float32Array | null = null;
    const obmatField = st?.fieldMap.get('obmat') ?? st?.fieldMap.get('object_to_world');
    if (obmatField && obmatField.size >= 64) {
      const off = b.dataOffset + obmatField.offset;
      if (off + 64 <= bytes.length) {
        const m = new Float32Array(16);
        let finite = true;
        for (let i = 0; i < 16; i++) {
          const val = view.getFloat32(off + i * 4, le);
          if (!Number.isFinite(val)) {
            finite = false;
            break;
          }
          m[i] = val;
        }
        if (finite && (m[0] !== 0 || m[5] !== 0 || m[10] !== 0 || m[15] !== 0)) {
          worldMatrix = m;
        }
      }
    }

    // Object-level material slot overrides (Object.mat + Object.matbits)
    let materialOverrides: Array<string | null> | null = null;
    let materialBits: number[] | null = null;
    const totcolField = st?.fieldMap.get('totcol');
    const matField = st?.fieldMap.get('mat');
    const matbitsField = st?.fieldMap.get('matbits');
    if (totcolField && matField && matbitsField) {
      const totcol = readI16(view, b.dataOffset + totcolField.offset, le, 0);
      const matArrPtr = readPtr(view, b.dataOffset + matField.offset, ptrSize, le);
      const bitsArrPtr = readPtr(view, b.dataOffset + matbitsField.offset, ptrSize, le);
      const matArrBlk = blocksByPtr.get(matArrPtr);
      const bitsArrBlk = blocksByPtr.get(bitsArrPtr);
      if (totcol > 0 && matArrBlk && bitsArrBlk) {
        const limit = Math.min(totcol, 64);
        materialOverrides = [];
        materialBits = [];
        for (let i = 0; i < limit; i++) {
          const mOff = matArrBlk.dataOffset + i * ptrSize;
          const bOff = bitsArrBlk.dataOffset + i;
          const bit = bOff < bytes.length ? bytes[bOff] : 0;
          const mPtr = mOff + ptrSize <= bytes.length ? readPtr(view, mOff, ptrSize, le) : 0n;
          materialBits.push(bit);
          materialOverrides.push(matNameByPtr.get(mPtr) ?? null);
        }
      }
    }

    const parentPtr = readFieldPtr(view, b.dataOffset, st, 'parent', ptrSize, le);
    const dataPtr = readFieldPtr(view, b.dataOffset, st, 'data', ptrSize, le);
    const instanceColPtr =
      readFieldPtr(view, b.dataOffset, st, 'instance_collection', ptrSize, le) ||
      readFieldPtr(view, b.dataOffset, st, 'dup_group', ptrSize, le);

    rawObjects.push({
      name,
      type: objType,
      parentPtr,
      dataPtr,
      instanceColPtr,
      loc: readVec3('loc', [0, 0, 0]),
      rot: readVec3('rot', [0, 0, 0]),
      quat: readQuat(),
      rotMode,
      scale: readVec3('scale', readVec3('size', [1, 1, 1])),
      worldMatrix,
      materialOverrides,
      materialBits,
    });
  }

  // 7. Extract Collections (GR) for instanced collections
  const collections: ExtractedBlendCollection[] = [];
  const colNameByPtr = new Map<bigint, string>();
  const rawCollections: Array<{ name: string; block: BlendBlockHeader; struct: DnaStruct | undefined }> = [];
  for (const b of blocks) {
    if (b.code !== 'GR') continue;
    const st = structs[b.sdnaIndex] ?? structsByName.get('Collection') ?? structsByName.get('Group');
    const name = getIdName(bytes, b.dataOffset, st, structsByName, ptrSize);
    if (b.oldPtr !== 0n) colNameByPtr.set(b.oldPtr, name);
    rawCollections.push({ name, block: b, struct: st });
  }
  for (const rc of rawCollections) {
    const objectNames: string[] = [];
    const childCollectionNames: string[] = [];
    const objEntries = parseListBase(
      view,
      rc.block.dataOffset,
      rc.struct?.fieldMap.get('gobject'),
      blocksByPtr,
      structs,
      structsByName,
      'CollectionObject',
      ptrSize,
      le,
    );
    for (const e of objEntries) {
      const obPtr = readFieldPtr(view, e.block.dataOffset, e.struct, 'ob', ptrSize, le);
      const obName = ptrToObjName.get(obPtr);
      if (obName) objectNames.push(obName);
    }
    const childEntries = parseListBase(
      view,
      rc.block.dataOffset,
      rc.struct?.fieldMap.get('children'),
      blocksByPtr,
      structs,
      structsByName,
      'CollectionChild',
      ptrSize,
      le,
    );
    for (const e of childEntries) {
      const cPtr = readFieldPtr(view, e.block.dataOffset, e.struct, 'collection', ptrSize, le);
      const cName = colNameByPtr.get(cPtr);
      if (cName) childCollectionNames.push(cName);
    }
    collections.push({ name: rc.name, objectNames, childCollectionNames });
  }

  const objects: ExtractedBlendObject[] = rawObjects.map((r) => ({
    name: r.name,
    type: r.type,
    location: r.loc,
    rotation: r.rot,
    quat: r.quat,
    rotMode: r.rotMode,
    scale: r.scale,
    worldMatrix: r.worldMatrix,
    meshName: meshByPtr.get(r.dataPtr)?.name ?? null,
    armatureName: armatureNameByPtr.get(r.dataPtr) ?? null,
    cameraName: cameraNameByPtr.get(r.dataPtr) ?? null,
    lightName: lightNameByPtr.get(r.dataPtr) ?? null,
    parentName: ptrToObjName.get(r.parentPtr) ?? null,
    instanceCollectionName: colNameByPtr.get(r.instanceColPtr) ?? null,
    materialOverrides: r.materialOverrides,
    materialBits: r.materialBits,
  }));

  const parseTimeMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);

  if (totalVerts === 0 && meshes.length > 0) {
    warnings.push(
      `Detected ${meshes.length} mesh datablock(s) in Blender ${header.versionFormatted}, but no vertex arrays could be extracted. Headless Blender conversion is recommended for geometry-node/modifier-only meshes.`,
    );
  } else if (meshes.length > 0) {
    notes.push(
      `Extracted ${meshes.length} mesh(es) (${totalVerts.toLocaleString()} verts, ${totalTris.toLocaleString()} tris, ${totalUvChannels} UV channel(s)) directly from .blend DNA.`,
    );
  }
  const packedImages = images.filter((i) => i.packed).length;
  if (packedImages > 0) {
    notes.push(`Decoded ${packedImages} packed image texture(s) directly from .blend blocks.`);
  }
  if (armatures.length > 0) {
    const boneCount = armatures.reduce((s, a) => s + a.bones.length, 0);
    notes.push(
      `Detected ${armatures.length} armature(s) (${boneCount} bones) and ${actions.length} action(s).`,
    );
  }
  if (externalTexturePaths.length > 0) {
    warnings.push(
      `Found ${externalTexturePaths.length} externally linked texture path(s) not packed inside the .blend file.`,
    );
  }
  const nodeMatCount = materials.filter((m) => m.usesNodes).length;
  if (nodeMatCount > 0) {
    notes.push(
      `Parsed ${nodeMatCount} node-based material(s) (Principled BSDF defaults & linked Image Texture nodes). Procedural shader networks require headless Blender baking.`,
    );
  }
  notes.push(
    `Parsed ${blocks.length} blocks & ${structs.length} SDNA structs in ${parseTimeMs}ms (Blender ${header.versionFormatted}, ${ptrSize * 8}-bit ${header.endianness}-endian).`,
  );

  return {
    header,
    blockCount: blocks.length,
    sdnaStructCount: structs.length,
    objects,
    meshes,
    materials,
    images,
    armatures,
    collections,
    actions,
    cameras,
    lights,
    externalTexturePaths,
    warnings,
    notes,
    parseTimeMs,
  };
}

function extractMaterialNodeTree(
  mat: ExtractedBlendMaterial,
  ntPtr: bigint,
  bytes: Uint8Array,
  view: DataView,
  blocksByPtr: Map<bigint, BlendBlockHeader>,
  structs: DnaStruct[],
  structsByName: Map<string, DnaStruct>,
  imageNameByPtr: Map<bigint, string>,
  ptrSize: 4 | 8,
  le: boolean,
) {
  const ntBlock = blocksByPtr.get(ntPtr);
  if (!ntBlock) return;
  const ntStruct = structs[ntBlock.sdnaIndex] ?? structsByName.get('bNodeTree');
  if (!ntStruct) return;

  const nodes = parseListBase(
    view,
    ntBlock.dataOffset,
    ntStruct.fieldMap.get('nodes'),
    blocksByPtr,
    structs,
    structsByName,
    'bNode',
    ptrSize,
    le,
  );
  const links = parseListBase(
    view,
    ntBlock.dataOffset,
    ntStruct.fieldMap.get('links'),
    blocksByPtr,
    structs,
    structsByName,
    'bNodeLink',
    ptrSize,
    le,
  );

  interface NodeSocketInfo {
    ptr: bigint;
    name: string;
    storagePtr: bigint;
    storageStruct: DnaStruct | undefined;
  }

  interface NodeInfo {
    ptr: bigint;
    idname: string;
    imageName: string | null;
    inputs: NodeSocketInfo[];
    outputs: NodeSocketInfo[];
  }
  const nodeByPtr = new Map<bigint, NodeInfo>();
  const socketNameByPtr = new Map<bigint, string>();

  const readSockets = (
    nodeOffset: number,
    listField: DnaField | undefined,
  ): NodeSocketInfo[] => {
    const entries = parseListBase(
      view,
      nodeOffset,
      listField,
      blocksByPtr,
      structs,
      structsByName,
      'bNodeSocket',
      ptrSize,
      le,
    );
    return entries.map((inp) => {
      const sNameField = inp.struct?.fieldMap.get('name');
      const sName = sNameField
        ? readCString(bytes, inp.block.dataOffset + sNameField.offset, sNameField.size || 64)
        : '';
      const valPtr = readFieldPtr(view, inp.block.dataOffset, inp.struct, 'default_value', ptrSize, le);
      const valBlk = valPtr !== 0n ? blocksByPtr.get(valPtr) : undefined;
      if (inp.block.oldPtr !== 0n) {
        socketNameByPtr.set(inp.block.oldPtr, sName);
      }
      return {
        ptr: inp.block.oldPtr,
        name: sName,
        storagePtr: valPtr,
        storageStruct: valBlk ? structs[valBlk.sdnaIndex] : undefined,
      };
    });
  };

  for (const n of nodes) {
    const idnameField = n.struct?.fieldMap.get('idname');
    const idname = idnameField
      ? readCString(bytes, n.block.dataOffset + idnameField.offset, idnameField.size || 64)
      : '';
    const imgPtr = readFieldPtr(view, n.block.dataOffset, n.struct, 'id', ptrSize, le);
    const imageName = imgPtr !== 0n ? (imageNameByPtr.get(imgPtr) ?? null) : null;

    nodeByPtr.set(n.block.oldPtr, {
      ptr: n.block.oldPtr,
      idname,
      imageName,
      inputs: readSockets(n.block.dataOffset, n.struct?.fieldMap.get('inputs')),
      outputs: readSockets(n.block.dataOffset, n.struct?.fieldMap.get('outputs')),
    });
  }

  // Build reverse link map: toSocketPtr -> { fromNodePtr, fromSockName }
  const incomingBySock = new Map<bigint, { fromNodePtr: bigint; fromSockName: string }>();
  for (const l of links) {
    const fromNode = readFieldPtr(view, l.block.dataOffset, l.struct, 'fromnode', ptrSize, le);
    const fromSock = readFieldPtr(view, l.block.dataOffset, l.struct, 'fromsock', ptrSize, le);
    const toSock = readFieldPtr(view, l.block.dataOffset, l.struct, 'tosock', ptrSize, le);
    if (fromNode !== 0n && toSock !== 0n) {
      incomingBySock.set(toSock, {
        fromNodePtr: fromNode,
        fromSockName: socketNameByPtr.get(fromSock) ?? '',
      });
    }
  }

  const PASS_THROUGH_NODES = new Set([
    'ShaderNodeGamma',
    'ShaderNodeHueSaturation',
    'ShaderNodeBrightContrast',
    'ShaderNodeInvert',
    'ShaderNodeValToRGB',
    'ShaderNodeMapRange',
    'ShaderNodeMath',
    'ShaderNodeMix',
    'ShaderNodeMixRGB',
    'ShaderNodeSeparateColor',
    'ShaderNodeSeparateRGB',
    'NodeReroute',
  ]);

  interface ResolvedTex {
    imageName: string;
    fromSockName: string;
    viaBump: boolean;
  }

  const resolveTextureNode = (
    sockPtr: bigint,
    depth = 0,
    visited = new Set<bigint>(),
  ): ResolvedTex | null => {
    if (depth > 10 || visited.has(sockPtr)) return null;
    visited.add(sockPtr);
    const link = incomingBySock.get(sockPtr);
    if (!link) return null;
    const node = nodeByPtr.get(link.fromNodePtr);
    if (!node) return null;

    if (node.idname === 'ShaderNodeTexImage' && node.imageName) {
      return { imageName: node.imageName, fromSockName: link.fromSockName, viaBump: false };
    }

    if (node.idname === 'ShaderNodeBump') {
      const heightInp = node.inputs.find((i) => i.name === 'Height') ?? node.inputs[2];
      if (heightInp) {
        const found = resolveTextureNode(heightInp.ptr, depth + 1, visited);
        if (found) return { ...found, viaBump: true };
      }
      return null;
    }

    if (node.idname === 'ShaderNodeNormalMap') {
      const colorInp = node.inputs.find((i) => i.name === 'Color') ?? node.inputs[1];
      if (colorInp) {
        const found = resolveTextureNode(colorInp.ptr, depth + 1, visited);
        if (found) return { ...found, viaBump: false };
      }
      return null;
    }

    if (PASS_THROUGH_NODES.has(node.idname)) {
      // Prioritize primary color/value sockets before factor/control sockets
      const preferredOrder = ['Color', 'Color1', 'A', 'Value', 'Fac', 'Image'];
      const sorted = [...node.inputs].sort((a, b) => {
        const ia = preferredOrder.indexOf(a.name);
        const ib = preferredOrder.indexOf(b.name);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
      for (const inp of sorted) {
        const found = resolveTextureNode(inp.ptr, depth + 1, visited);
        if (found) return found;
      }
    }
    return null;
  };

  // Resolve both normal map and bump map when chained into a Normal socket
  const resolveNormalChain = (
    sockPtr: bigint,
    depth = 0,
    visited = new Set<bigint>(),
  ): void => {
    if (depth > 8 || visited.has(sockPtr)) return;
    visited.add(sockPtr);
    const link = incomingBySock.get(sockPtr);
    if (!link) return;
    const node = nodeByPtr.get(link.fromNodePtr);
    if (!node) return;

    if (node.idname === 'ShaderNodeNormalMap') {
      const colorInp = node.inputs.find((i) => i.name === 'Color') ?? node.inputs[1];
      if (colorInp && !mat.textures.normal) {
        const found = resolveTextureNode(colorInp.ptr);
        if (found) mat.textures.normal = found.imageName;
      }
      const normInp = node.inputs.find((i) => i.name === 'Normal');
      if (normInp) resolveNormalChain(normInp.ptr, depth + 1, visited);
    } else if (node.idname === 'ShaderNodeBump') {
      const heightInp = node.inputs.find((i) => i.name === 'Height') ?? node.inputs[2];
      if (heightInp && !mat.textures.bump) {
        const found = resolveTextureNode(heightInp.ptr);
        if (found) mat.textures.bump = found.imageName;
      }
      const normInp = node.inputs.find((i) => i.name === 'Normal');
      if (normInp) resolveNormalChain(normInp.ptr, depth + 1, visited);
    } else if (node.idname === 'NodeReroute') {
      const firstInp = node.inputs[0];
      if (firstInp) resolveNormalChain(firstInp.ptr, depth + 1, visited);
    } else if (node.idname === 'ShaderNodeTexImage' && node.imageName && !mat.textures.normal) {
      mat.textures.normal = node.imageName;
    }
  };

  const readSocketRgba = (storagePtr: bigint, storageStruct: DnaStruct | undefined): [number, number, number, number] | null => {
    if (storagePtr === 0n) return null;
    const blk = blocksByPtr.get(storagePtr);
    if (!blk) return null;
    const st = storageStruct ?? structsByName.get('bNodeSocketValueRGBA');
    const valField = st?.fieldMap.get('value');
    const off = blk.dataOffset + (valField?.offset ?? 0);
    if (off + 16 > bytes.length) return null;
    return [
      readF32(view, off, le, 0.8),
      readF32(view, off + 4, le, 0.8),
      readF32(view, off + 8, le, 0.8),
      readF32(view, off + 12, le, 1.0),
    ];
  };

  const readSocketFloat = (storagePtr: bigint, storageStruct: DnaStruct | undefined): number | null => {
    if (storagePtr === 0n) return null;
    const blk = blocksByPtr.get(storagePtr);
    if (!blk) return null;
    const st = storageStruct ?? structsByName.get('bNodeSocketValueFloat');
    const valField = st?.fieldMap.get('value');
    const off = blk.dataOffset + (valField?.offset ?? 0);
    if (off + 4 > bytes.length) return null;
    return readF32(view, off, le, 0.5);
  };

  const SHADER_TYPES = new Set([
    'ShaderNodeBsdfPrincipled',
    'ShaderNodeBsdfDiffuse',
    'ShaderNodeBsdfGlossy',
    'ShaderNodeBsdfGlass',
    'ShaderNodeEmission',
    'ShaderNodeBsdfTranslucent',
  ]);

  const traceMainShader = (sockPtr: bigint, depth = 0, visited = new Set<bigint>()): NodeInfo | undefined => {
    if (depth > 8 || visited.has(sockPtr)) return undefined;
    visited.add(sockPtr);
    const link = incomingBySock.get(sockPtr);
    if (!link) return undefined;
    const node = nodeByPtr.get(link.fromNodePtr);
    if (!node) return undefined;
    if (SHADER_TYPES.has(node.idname)) return node;
    if (node.idname === 'ShaderNodeMixShader' || node.idname === 'ShaderNodeAddShader') {
      // Check shader inputs; prefer Principled BSDF if both are present
      let fallback: NodeInfo | undefined;
      for (const inp of node.inputs) {
        if (inp.name === 'Fac') continue;
        const found = traceMainShader(inp.ptr, depth + 1, visited);
        if (found?.idname === 'ShaderNodeBsdfPrincipled') return found;
        if (found && !fallback) fallback = found;
      }
      return fallback;
    }
    if (node.idname === 'NodeReroute' && node.inputs[0]) {
      return traceMainShader(node.inputs[0].ptr, depth + 1, visited);
    }
    return undefined;
  };

  // 1. Trace from active Material Output -> Surface
  let mainNode: NodeInfo | undefined;
  for (const node of nodeByPtr.values()) {
    if (node.idname === 'ShaderNodeOutputMaterial') {
      const surf = node.inputs.find((i) => i.name === 'Surface') ?? node.inputs[0];
      if (surf) {
        const traced = traceMainShader(surf.ptr);
        if (traced) {
          mainNode = traced;
          break;
        }
      }
    }
  }

  // 2. Fallback: first Principled BSDF, then any supported shader node
  if (!mainNode) {
    for (const node of nodeByPtr.values()) {
      if (node.idname === 'ShaderNodeBsdfPrincipled') {
        mainNode = node;
        break;
      }
    }
  }
  if (!mainNode) {
    for (const node of nodeByPtr.values()) {
      if (SHADER_TYPES.has(node.idname)) {
        mainNode = node;
        break;
      }
    }
  }
  if (!mainNode) return;

  if (mainNode.idname === 'ShaderNodeBsdfGlass') {
    mat.transmission = 1.0;
    mat.roughness = 0.05;
  }

  for (const inp of mainNode.inputs) {
    if (inp.name === 'Normal') {
      resolveNormalChain(inp.ptr);
      continue;
    }
    const resolved = resolveTextureNode(inp.ptr);
    const texName = resolved?.imageName ?? null;
    if (inp.name === 'Base Color' || inp.name === 'Color') {
      const rgba = readSocketRgba(inp.storagePtr, inp.storageStruct);
      if (rgba && !texName) {
        mat.color = [clamp01(rgba[0]), clamp01(rgba[1]), clamp01(rgba[2])];
      } else if (texName) {
        // Use white tint so texture colors render faithfully without multiplying
        mat.color = [1, 1, 1];
        mat.textures.baseColor = texName;
      }
    } else if (inp.name === 'Metallic') {
      if (texName) {
        mat.textures.metallic = texName;
        mat.metallic = 1.0;
      } else {
        const val = readSocketFloat(inp.storagePtr, inp.storageStruct);
        if (val !== null) mat.metallic = clamp01(val);
      }
    } else if (inp.name === 'Roughness') {
      if (texName) {
        mat.textures.roughness = texName;
        mat.roughness = 1.0;
      } else {
        const val = readSocketFloat(inp.storagePtr, inp.storageStruct);
        if (val !== null) mat.roughness = clamp01(val);
      }
    } else if (inp.name === 'Alpha') {
      if (resolved) {
        mat.textures.alpha = resolved.imageName;
        if (resolved.fromSockName === 'Alpha') {
          mat.textures.alphaFromRgba = true;
        }
      } else {
        const val = readSocketFloat(inp.storagePtr, inp.storageStruct);
        if (val !== null) mat.alpha = clamp01(val);
      }
    } else if (inp.name === 'Emission Color' || inp.name === 'Emission') {
      if (texName) {
        mat.textures.emissive = texName;
        mat.emissive = [1, 1, 1];
      } else {
        const rgba = readSocketRgba(inp.storagePtr, inp.storageStruct);
        if (rgba) mat.emissive = [clamp01(rgba[0]), clamp01(rgba[1]), clamp01(rgba[2])];
      }
    } else if (inp.name === 'Emission Strength' || inp.name === 'Strength') {
      const val = readSocketFloat(inp.storagePtr, inp.storageStruct);
      if (val !== null) mat.emissiveIntensity = Math.max(0, Math.min(10, val));
    } else if (inp.name === 'Coat Weight' || inp.name === 'Clearcoat') {
      const val = readSocketFloat(inp.storagePtr, inp.storageStruct);
      if (val !== null) mat.clearcoat = clamp01(val);
    } else if (inp.name === 'Transmission Weight' || inp.name === 'Transmission') {
      const val = readSocketFloat(inp.storagePtr, inp.storageStruct);
      if (val !== null) mat.transmission = clamp01(val);
    } else if (inp.name === 'IOR') {
      const val = readSocketFloat(inp.storagePtr, inp.storageStruct);
      if (val !== null && val >= 1.0 && val <= 3.0) mat.ior = val;
    }
  }
}

function extractArmatureBones(
  bytes: Uint8Array,
  view: DataView,
  armatureOffset: number,
  armStruct: DnaStruct | undefined,
  blocksByPtr: Map<bigint, BlendBlockHeader>,
  structs: DnaStruct[],
  structsByName: Map<string, DnaStruct>,
  ptrSize: 4 | 8,
  le: boolean,
): ExtractedBlendBone[] {
  if (!armStruct) return [];
  const bones: ExtractedBlendBone[] = [];

  const readVec3 = (base: number, st: DnaStruct | undefined, fieldName: string): [number, number, number] => {
    const f = st?.fieldMap.get(fieldName);
    if (!f || f.size < 12) return [0, 0, 0];
    const off = base + f.offset;
    // Convert Blender Z-up (x, y, z) -> Three.js Y-up (x, z, -y)
    const bx = readF32(view, off, le, 0);
    const by = readF32(view, off + 4, le, 0);
    const bz = readF32(view, off + 8, le, 0);
    return [bx, bz, -by];
  };

  const visitBoneList = (listBaseOffset: number, listField: DnaField | undefined, parentName: string | null, depth: number) => {
    if (!listField || depth > 64 || bones.length > 512) return;
    const entries = parseListBase(
      view,
      listBaseOffset,
      listField,
      blocksByPtr,
      structs,
      structsByName,
      'Bone',
      ptrSize,
      le,
    );
    for (const entry of entries) {
      const nameField = entry.struct?.fieldMap.get('name');
      const bName = nameField
        ? readCString(bytes, entry.block.dataOffset + nameField.offset, nameField.size || 64)
        : `Bone_${bones.length}`;
      const head = readVec3(entry.block.dataOffset, entry.struct, 'arm_head');
      const tail = readVec3(entry.block.dataOffset, entry.struct, 'arm_tail');
      bones.push({ name: bName, parentName, head, tail });
      visitBoneList(entry.block.dataOffset, entry.struct?.fieldMap.get('childbase'), bName, depth + 1);
    }
  };

  visitBoneList(armatureOffset, armStruct.fieldMap.get('bonebase'), null, 0);
  return bones;
}

interface CustomDataLayerInfo {
  type: number;
  name: string;
  dataPtr: bigint;
}

function readCustomDataLayers(
  bytes: Uint8Array,
  view: DataView,
  meshOffset: number,
  meshStruct: DnaStruct,
  cdFieldName: string,
  blocksByPtr: Map<bigint, BlendBlockHeader>,
  structs: DnaStruct[],
  structsByName: Map<string, DnaStruct>,
  ptrSize: 4 | 8,
  le: boolean,
): CustomDataLayerInfo[] {
  const cdField = meshStruct.fieldMap.get(cdFieldName);
  if (!cdField) return [];
  const cdStruct = structsByName.get('CustomData');
  if (!cdStruct) return [];

  const cdBase = meshOffset + cdField.offset;
  const totlayer = readFieldI32(view, cdBase, cdStruct, 'totlayer', le, 0);
  const layersPtr = readFieldPtr(view, cdBase, cdStruct, 'layers', ptrSize, le);
  if (totlayer <= 0 || totlayer > 256 || layersPtr === 0n) return [];

  const layersBlock = blocksByPtr.get(layersPtr);
  if (!layersBlock) return [];
  const layerStruct = structs[layersBlock.sdnaIndex] ?? structsByName.get('CustomDataLayer');
  if (!layerStruct || layerStruct.size <= 0) return [];

  const typeField = layerStruct.fieldMap.get('type');
  const nameField = layerStruct.fieldMap.get('name');
  const dataField = layerStruct.fieldMap.get('data');
  if (!typeField || !dataField) return [];

  const out: CustomDataLayerInfo[] = [];
  for (let i = 0; i < totlayer; i++) {
    const lOff = layersBlock.dataOffset + i * layerStruct.size;
    if (lOff + layerStruct.size > bytes.length) break;
    const type = readI32(view, lOff + typeField.offset, le, -1);
    const name = nameField
      ? readCString(bytes, lOff + nameField.offset, nameField.size || 64)
      : '';
    const dataPtr = readPtr(view, lOff + dataField.offset, ptrSize, le);
    if (dataPtr !== 0n) {
      out.push({ type, name, dataPtr });
    }
  }
  return out;
}

function extractMeshGeometry(
  bytes: Uint8Array,
  view: DataView,
  meshBlock: BlendBlockHeader,
  meshStruct: DnaStruct | undefined,
  structs: DnaStruct[],
  structsByName: Map<string, DnaStruct>,
  blocksByPtr: Map<bigint, BlendBlockHeader>,
  matNameByPtr: Map<bigint, string>,
  header: BlendHeader,
  le: boolean,
  name: string,
): ExtractedBlendMesh {
  const empty: ExtractedBlendMesh = {
    name,
    positions: new Float32Array(0),
    indices: null,
    normals: null,
    colors: null,
    uvChannels: [],
    materialNames: [],
    groups: [],
    vertexCount: 0,
    triangleCount: 0,
  };
  if (!meshStruct) return empty;

  const ptrSize = header.pointerSize;
  const base = meshBlock.dataOffset;

  // 1. Material slots array (Mesh.mat -> Material**)
  const materialNames: Array<string | null> = [];
  const matField = meshStruct.fieldMap.get('mat');
  const totcolField = meshStruct.fieldMap.get('totcol');
  if (matField && totcolField) {
    const totcol = readI16(view, base + totcolField.offset, le, 0);
    const matArrayPtr = readPtr(view, base + matField.offset, ptrSize, le);
    const matArrayBlock = blocksByPtr.get(matArrayPtr);
    if (matArrayBlock && totcol > 0) {
      const limit = Math.min(totcol, 64);
      for (let i = 0; i < limit; i++) {
        const off = matArrayBlock.dataOffset + i * ptrSize;
        if (off + ptrSize > bytes.length) break;
        const mPtr = readPtr(view, off, ptrSize, le);
        materialNames.push(matNameByPtr.get(mPtr) ?? null);
      }
    }
  }

  // Counts (support Blender 4.0+ renamed verts_num / faces_num / corners_num AND legacy totvert / totpoly / totloop)
  const totvert = readFieldI32(
    view,
    base,
    meshStruct,
    'verts_num',
    le,
    readFieldI32(view, base, meshStruct, 'totvert', le, 0),
  );
  const totpoly = readFieldI32(
    view,
    base,
    meshStruct,
    'faces_num',
    le,
    readFieldI32(view, base, meshStruct, 'totpoly', le, 0),
  );
  const totloop = readFieldI32(
    view,
    base,
    meshStruct,
    'corners_num',
    le,
    readFieldI32(view, base, meshStruct, 'totloop', le, 0),
  );
  const totface = readFieldI32(view, base, meshStruct, 'totface', le, 0);

  if (totvert <= 0 || totvert > MAX_MESH_VERTS) {
    return { ...empty, materialNames };
  }

  // Read CustomData layer lists once
  const vLayers = readCustomDataLayers(bytes, view, base, meshStruct, 'vdata', blocksByPtr, structs, structsByName, ptrSize, le);
  const lLayers = readCustomDataLayers(bytes, view, base, meshStruct, 'ldata', blocksByPtr, structs, structsByName, ptrSize, le);
  const pLayers = readCustomDataLayers(bytes, view, base, meshStruct, 'pdata', blocksByPtr, structs, structsByName, ptrSize, le);

  // Blender 5.0+ AttributeStorage fallback (reads named attributes if CustomData is empty)
  const attrStorageField = meshStruct.fieldMap.get('attribute_storage');
  if (attrStorageField && vLayers.length === 0 && lLayers.length === 0 && pLayers.length === 0) {
    const asStruct = structsByName.get(attrStorageField.typeName) ?? structsByName.get('AttributeStorage');
    const asBase = base + attrStorageField.offset;
    const dnaAttrsField = asStruct?.fieldMap.get('dna_attributes') ?? asStruct?.fieldMap.get('attributes');
    const dnaCountField = asStruct?.fieldMap.get('dna_attributes_num') ?? asStruct?.fieldMap.get('attributes_num');
    if (dnaAttrsField && dnaCountField) {
      const attrCount = readI32(view, asBase + dnaCountField.offset, le, 0);
      const attrPtr = readPtr(view, asBase + dnaAttrsField.offset, ptrSize, le);
      const attrBlk = blocksByPtr.get(attrPtr);
      const attrStruct = attrBlk ? (structs[attrBlk.sdnaIndex] ?? structsByName.get('Attribute')) : undefined;
      if (attrCount > 0 && attrCount <= 256 && attrBlk && attrStruct && attrStruct.size > 0) {
        const nameF = attrStruct.fieldMap.get('name');
        const domF = attrStruct.fieldMap.get('domain');
        const typeF = attrStruct.fieldMap.get('data_type');
        const dataPtrF = attrStruct.fieldMap.get('data');
        for (let i = 0; i < attrCount; i++) {
          const aOff = attrBlk.dataOffset + i * attrStruct.size;
          if (aOff + attrStruct.size > bytes.length) break;
          const aNamePtr = nameF?.isPointer ? readPtr(view, aOff + nameF.offset, ptrSize, le) : 0n;
          let aName = '';
          if (aNamePtr !== 0n) {
            const nBlk = blocksByPtr.get(aNamePtr);
            if (nBlk) aName = readCString(bytes, nBlk.dataOffset, Math.min(nBlk.size, 128));
          } else if (nameF) {
            aName = readCString(bytes, aOff + nameF.offset, nameF.size || 64);
          }
          const domain = domF ? (domF.size >= 4 ? readI32(view, aOff + domF.offset, le, -1) : bytes[aOff + domF.offset]) : -1;
          const dType = typeF ? (typeF.size >= 4 ? readI32(view, aOff + typeF.offset, le, -1) : bytes[aOff + typeF.offset]) : -1;
          const dPtr = dataPtrF?.isPointer ? readPtr(view, aOff + dataPtrF.offset, ptrSize, le) : 0n;
          if (dPtr === 0n) continue;
          // Resolve AttributeArray.data pointer if indirect
          const dBlk = blocksByPtr.get(dPtr);
          const dSt = dBlk ? structs[dBlk.sdnaIndex] : undefined;
          const innerPtr = dSt ? readFieldPtr(view, dBlk!.dataOffset, dSt, 'data', ptrSize, le) : 0n;
          const finalPtr = innerPtr !== 0n ? innerPtr : dPtr;
          const info: CustomDataLayerInfo = { type: dType, name: aName, dataPtr: finalPtr };
          if (domain === 0) vLayers.push(info);
          else if (domain === 2) pLayers.push(info);
          else if (domain === 3) lLayers.push(info);
        }
      }
    }
  }

  // 2. Vertex positions (Blender Z-up -> Three.js Y-up: (x, z, -y))
  let rawVerts: Float32Array | null = null;

  // 2a. Modern CustomData "position" layer (Blender 3.4 - 5.0), name-first + size-validated
  const posLayer =
    vLayers.find((l) => {
      if (l.name !== 'position') return false;
      const b = blocksByPtr.get(l.dataPtr);
      return Boolean(b && b.size >= totvert * 12);
    }) ??
    vLayers.find((l) => {
      if (l.type !== CD_PROP_FLOAT3) return false;
      const b = blocksByPtr.get(l.dataPtr);
      return Boolean(b && b.size >= totvert * 12);
    });
  if (posLayer) {
    const posBlk = blocksByPtr.get(posLayer.dataPtr);
    if (posBlk && posBlk.dataOffset + totvert * 12 <= bytes.length) {
      rawVerts = new Float32Array(totvert * 3);
      for (let i = 0; i < totvert; i++) {
        const off = posBlk.dataOffset + i * 12;
        const bx = view.getFloat32(off, le);
        const by = view.getFloat32(off + 4, le);
        const bz = view.getFloat32(off + 8, le);
        rawVerts[i * 3] = bx;
        rawVerts[i * 3 + 1] = bz;
        rawVerts[i * 3 + 2] = -by;
      }
    }
  }

  // 2b. Legacy MVert array (Blender 2.4x - 3.3)
  if (!rawVerts) {
    const mvertPtr = readFieldPtr(view, base, meshStruct, 'mvert', ptrSize, le);
    const mvertBlk = blocksByPtr.get(mvertPtr);
    const mvertStruct = structsByName.get('MVert');
    const coField = mvertStruct?.fieldMap.get('co');
    if (mvertBlk && mvertStruct && coField) {
      rawVerts = new Float32Array(totvert * 3);
      const stride = mvertStruct.size;
      const coOff = coField.offset;
      for (let i = 0; i < totvert; i++) {
        const off = mvertBlk.dataOffset + i * stride + coOff;
        if (off + 12 > bytes.length) break;
        const bx = view.getFloat32(off, le);
        const by = view.getFloat32(off + 4, le);
        const bz = view.getFloat32(off + 8, le);
        rawVerts[i * 3] = bx;
        rawVerts[i * 3 + 1] = bz;
        rawVerts[i * 3 + 2] = -by;
      }
    }
  }

  if (!rawVerts || rawVerts.length === 0) {
    return { ...empty, materialNames };
  }

  // 3. Modern/Standard Polygon + Loop path (Blender 2.63 - 5.0)
  if (totpoly > 0 && totpoly <= MAX_MESH_POLYS && totloop > 0 && totloop <= MAX_MESH_LOOPS) {
    // 3a. Loop vertex indices (.corner_vert in 3.6–5.0, MLoop in 2.63–3.5)
    let loopVerts: Int32Array | null = null;
    const cornerVertLayer = lLayers.find(
      (l) => l.name === '.corner_vert' || (l.type === CD_PROP_INT32 && l.name === 'vert'),
    );
    if (cornerVertLayer) {
      const blk = blocksByPtr.get(cornerVertLayer.dataPtr);
      if (blk && blk.dataOffset + totloop * 4 <= bytes.length) {
        loopVerts = new Int32Array(totloop);
        for (let i = 0; i < totloop; i++) {
          loopVerts[i] = view.getInt32(blk.dataOffset + i * 4, le);
        }
      }
    }

    if (!loopVerts) {
      const mloopPtr = readFieldPtr(view, base, meshStruct, 'mloop', ptrSize, le);
      const mloopLayer = lLayers.find((l) => l.type === CD_MLOOP);
      const mloopBlk = blocksByPtr.get(mloopPtr || mloopLayer?.dataPtr || 0n);
      const mloopStruct = structsByName.get('MLoop');
      const vField = mloopStruct?.fieldMap.get('v');
      if (mloopBlk && mloopStruct && vField) {
        loopVerts = new Int32Array(totloop);
        const stride = mloopStruct.size;
        const vOff = vField.offset;
        for (let i = 0; i < totloop; i++) {
          const off = mloopBlk.dataOffset + i * stride + vOff;
          if (off + 4 > bytes.length) break;
          loopVerts[i] = view.getInt32(off, le);
        }
      }
    }

    // 3b. Polygon loop start/count (face_offset_indices in 3.6–5.0, MPoly in 2.63–3.5)
    let polyStarts: Int32Array | null = null;
    let polyCounts: Int32Array | null = null;
    let polyMats: Int32Array | null = null;
    let polySmooth: Uint8Array | null = null; // 1 = smooth, 0 = flat

    const faceOffsetsPtr =
      readFieldPtr(view, base, meshStruct, 'face_offset_indices', ptrSize, le) ||
      readFieldPtr(view, base, meshStruct, 'poly_offsets', ptrSize, le);
    if (faceOffsetsPtr !== 0n) {
      const blk = blocksByPtr.get(faceOffsetsPtr);
      if (blk && blk.dataOffset + (totpoly + 1) * 4 <= bytes.length) {
        polyStarts = new Int32Array(totpoly);
        polyCounts = new Int32Array(totpoly);
        let prev = view.getInt32(blk.dataOffset, le);
        for (let p = 0; p < totpoly; p++) {
          const next = view.getInt32(blk.dataOffset + (p + 1) * 4, le);
          polyStarts[p] = prev;
          polyCounts[p] = next - prev;
          prev = next;
        }
      }
    }

    if (!polyStarts || !polyCounts) {
      const mpolyPtr = readFieldPtr(view, base, meshStruct, 'mpoly', ptrSize, le);
      const mpolyLayer = pLayers.find((l) => l.type === CD_MPOLY);
      const mpolyBlk = blocksByPtr.get(mpolyPtr || mpolyLayer?.dataPtr || 0n);
      const mpolyStruct = structsByName.get('MPoly');
      const startField = mpolyStruct?.fieldMap.get('loopstart');
      const countField = mpolyStruct?.fieldMap.get('totloop');
      const matNrField = mpolyStruct?.fieldMap.get('mat_nr');
      const flagField = mpolyStruct?.fieldMap.get('flag');
      if (mpolyBlk && mpolyStruct && startField && countField) {
        polyStarts = new Int32Array(totpoly);
        polyCounts = new Int32Array(totpoly);
        if (matNrField) polyMats = new Int32Array(totpoly);
        if (flagField) polySmooth = new Uint8Array(totpoly);
        const stride = mpolyStruct.size;
        for (let p = 0; p < totpoly; p++) {
          const pOff = mpolyBlk.dataOffset + p * stride;
          if (pOff + stride > bytes.length) break;
          polyStarts[p] = view.getInt32(pOff + startField.offset, le);
          polyCounts[p] = view.getInt32(pOff + countField.offset, le);
          if (polyMats && matNrField) {
            polyMats[p] = matNrField.size >= 4
              ? view.getInt32(pOff + matNrField.offset, le)
              : view.getInt16(pOff + matNrField.offset, le);
          }
          if (polySmooth && flagField) {
            // ME_SMOOTH = 1 in Blender MPoly.flag
            polySmooth[p] = (bytes[pOff + flagField.offset] & 1) ? 1 : 0;
          }
        }
      }
    }

    // Modern per-face material_index CustomData layer (Blender 3.4 - 5.0), name-first + size-validated
    const matIdxLayer = pLayers.find((l) => {
      if (l.name !== 'material_index') return false;
      const b = blocksByPtr.get(l.dataPtr);
      return Boolean(b && b.size >= totpoly * 4);
    });
    if (matIdxLayer) {
      const blk = blocksByPtr.get(matIdxLayer.dataPtr);
      if (blk && blk.dataOffset + totpoly * 4 <= bytes.length) {
        polyMats = new Int32Array(totpoly);
        for (let p = 0; p < totpoly; p++) {
          polyMats[p] = view.getInt32(blk.dataOffset + p * 4, le);
        }
      }
    }

    // Modern sharp_face CustomData layer (Blender 3.6 - 5.0): true/1 = flat, false/0 = smooth
    const sharpFaceLayer = pLayers.find((l) => {
      if (l.name !== 'sharp_face' && l.type !== CD_PROP_BOOL) return false;
      if (l.name !== 'sharp_face') return false;
      const b = blocksByPtr.get(l.dataPtr);
      return Boolean(b && b.size >= totpoly);
    });
    if (sharpFaceLayer) {
      const blk = blocksByPtr.get(sharpFaceLayer.dataPtr);
      if (blk && blk.dataOffset + totpoly <= bytes.length) {
        polySmooth = new Uint8Array(totpoly);
        for (let p = 0; p < totpoly; p++) {
          polySmooth[p] = bytes[blk.dataOffset + p] === 0 ? 1 : 0;
        }
      }
    }

    // 3c. Extract UV channels from loop CustomData (CD_PROP_FLOAT2, CD_MLOOPUV, or size-matched float2 heuristic)
    const rawUvChannels: Array<{ name: string; data: Float32Array }> = [];
    for (const layer of lLayers) {
      if (layer.name === '.corner_vert' || layer.name === '.corner_edge') continue;
      if (layer.type === CD_PROP_FLOAT2) {
        if (layer.name.startsWith('.') && !layer.name.toLowerCase().includes('uv')) continue;
        const blk = blocksByPtr.get(layer.dataPtr);
        if (blk && blk.size >= totloop * 8 && blk.dataOffset + totloop * 8 <= bytes.length) {
          const arr = new Float32Array(totloop * 2);
          for (let i = 0; i < totloop; i++) {
            const off = blk.dataOffset + i * 8;
            arr[i * 2] = view.getFloat32(off, le);
            arr[i * 2 + 1] = view.getFloat32(off + 4, le);
          }
          rawUvChannels.push({ name: layer.name || `UV_${rawUvChannels.length}`, data: arr });
        }
      } else if (layer.type === CD_MLOOPUV) {
        const blk = blocksByPtr.get(layer.dataPtr);
        const uvStruct = structsByName.get('MLoopUV');
        const stride = uvStruct?.size || 12; // float uv[2] + int flag
        const uvOff = uvStruct?.fieldMap.get('uv')?.offset ?? 0;
        if (blk && blk.size >= totloop * stride && blk.dataOffset + totloop * stride <= bytes.length) {
          const arr = new Float32Array(totloop * 2);
          for (let i = 0; i < totloop; i++) {
            const off = blk.dataOffset + i * stride + uvOff;
            arr[i * 2] = view.getFloat32(off, le);
            arr[i * 2 + 1] = view.getFloat32(off + 4, le);
          }
          rawUvChannels.push({ name: layer.name || `UV_${rawUvChannels.length}`, data: arr });
        }
      } else if (!layer.name.startsWith('.') && layer.name.toLowerCase().includes('uv')) {
        // Resilient fallback if Blender changes CustomData float2 type enum ID
        const blk = blocksByPtr.get(layer.dataPtr);
        if (blk && blk.size === totloop * 8 && blk.dataOffset + totloop * 8 <= bytes.length) {
          const arr = new Float32Array(totloop * 2);
          for (let i = 0; i < totloop; i++) {
            const off = blk.dataOffset + i * 8;
            arr[i * 2] = view.getFloat32(off, le);
            arr[i * 2 + 1] = view.getFloat32(off + 4, le);
          }
          rawUvChannels.push({ name: layer.name, data: arr });
        }
      }
      if (rawUvChannels.length >= 4) break;
    }

    // 3d. Extract vertex or corner color attribute (linear RGB float3)
    let cornerColors: Float32Array | null = null;
    let vertexColors: Float32Array | null = null;
    const decodeColorLayer = (
      layer: CustomDataLayerInfo,
      count: number,
    ): Float32Array | null => {
      const blk = blocksByPtr.get(layer.dataPtr);
      if (!blk) return null;
      if (
        (layer.type === CD_PROP_BYTE_COLOR || layer.type === CD_MLOOPCOL) &&
        blk.size >= count * 4 &&
        blk.dataOffset + count * 4 <= bytes.length
      ) {
        const out = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          const off = blk.dataOffset + i * 4;
          out[i * 3] = srgbByteToLinear(bytes[off]);
          out[i * 3 + 1] = srgbByteToLinear(bytes[off + 1]);
          out[i * 3 + 2] = srgbByteToLinear(bytes[off + 2]);
        }
        return out;
      }
      if (
        layer.type === CD_PROP_COLOR &&
        blk.size >= count * 16 &&
        blk.dataOffset + count * 16 <= bytes.length
      ) {
        const out = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          const off = blk.dataOffset + i * 16;
          out[i * 3] = clamp01(view.getFloat32(off, le));
          out[i * 3 + 1] = clamp01(view.getFloat32(off + 4, le));
          out[i * 3 + 2] = clamp01(view.getFloat32(off + 8, le));
        }
        return out;
      }
      return null;
    };

    const isColorLayer = (l: CustomDataLayerInfo) =>
      !l.name.startsWith('.') &&
      (l.type === CD_MLOOPCOL || l.type === CD_PROP_BYTE_COLOR || l.type === CD_PROP_COLOR);
    const lColorLayer = lLayers.find(isColorLayer);
    if (lColorLayer) {
      cornerColors = decodeColorLayer(lColorLayer, totloop);
    }
    if (!cornerColors) {
      const vColorLayer = vLayers.find(isColorLayer);
      if (vColorLayer) {
        vertexColors = decodeColorLayer(vColorLayer, totvert);
      }
    }

    if (loopVerts && polyStarts && polyCounts) {
      // Count total valid triangles first (for exact single-pass typed array allocation!)
      let triCount = 0;
      let hasMixedSmooth = false;
      let anySmooth = false;
      let anyFlat = false;
      for (let p = 0; p < totpoly; p++) {
        const s = polyStarts[p];
        const c = polyCounts[p];
        if (c >= 3 && s >= 0 && s + c <= totloop) {
          triCount += c - 2;
          if (polySmooth) {
            if (polySmooth[p]) anySmooth = true;
            else anyFlat = true;
          }
        }
      }
      if (triCount <= 0) return { ...empty, materialNames };
      hasMixedSmooth = Boolean(polySmooth && anySmooth && anyFlat);
      const allSmooth = Boolean(polySmooth && anySmooth && !anyFlat);

      const hasMultiMat = polyMats !== null && materialNames.length > 1;
      const hasUvs = rawUvChannels.length > 0;
      const hasColors = Boolean(cornerColors || vertexColors);

      // Fast path: No UVs, single material, no corner colors, and uniform shading -> compact indexed buffer!
      if (!hasUvs && !hasMultiMat && !cornerColors && !hasMixedSmooth) {
        const indices = new Uint32Array(triCount * 3);
        let write = 0;
        for (let p = 0; p < totpoly; p++) {
          const s = polyStarts[p];
          const c = polyCounts[p];
          if (c < 3 || s < 0 || s + c > totloop) continue;
          const v0 = loopVerts[s];
          for (let k = 1; k + 1 < c; k++) {
            const v1 = loopVerts[s + k];
            const v2 = loopVerts[s + k + 1];
            if (v0 >= 0 && v1 >= 0 && v2 >= 0 && v0 < totvert && v1 < totvert && v2 < totvert) {
              indices[write++] = v0;
              indices[write++] = v1;
              indices[write++] = v2;
            }
          }
        }
        const finalIndices = write === indices.length ? indices : indices.subarray(0, write);
        return {
          name,
          positions: rawVerts,
          indices: finalIndices,
          normals: null,
          colors: hasColors ? vertexColors : null,
          uvChannels: [],
          materialNames,
          groups: materialNames.length > 0 ? [{ start: 0, count: finalIndices.length, materialIndex: 0 }] : [],
          vertexCount: totvert,
          triangleCount: Math.floor(finalIndices.length / 3),
        };
      }

      // Compute per-face normals (Newell's method for quads/N-gons) and area-weighted smooth vertex normals
      const faceNormals = new Float32Array(totpoly * 3);
      const smoothNormals = new Float32Array(totvert * 3);
      const needSmooth = hasMixedSmooth || allSmooth;
      for (let p = 0; p < totpoly; p++) {
        const s = polyStarts[p];
        const c = polyCounts[p];
        if (c < 3 || s < 0 || s + c > totloop) continue;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        for (let k = 0; k < c; k++) {
          const va = loopVerts[s + k];
          const vb = loopVerts[s + ((k + 1) % c)];
          if (va < 0 || va >= totvert || vb < 0 || vb >= totvert) continue;
          const ax = rawVerts[va * 3];
          const ay = rawVerts[va * 3 + 1];
          const az = rawVerts[va * 3 + 2];
          const bx = rawVerts[vb * 3];
          const by = rawVerts[vb * 3 + 1];
          const bz = rawVerts[vb * 3 + 2];
          nx += (ay - by) * (az + bz);
          ny += (az - bz) * (ax + bx);
          nz += (ax - bx) * (ay + by);
        }
        // Accumulate area-weighted normal onto smooth vertex normals before normalizing
        const isSmooth = polySmooth ? polySmooth[p] === 1 : false;
        if (needSmooth && isSmooth) {
          for (let k = 0; k < c; k++) {
            const v = loopVerts[s + k];
            if (v >= 0 && v < totvert) {
              smoothNormals[v * 3] += nx;
              smoothNormals[v * 3 + 1] += ny;
              smoothNormals[v * 3 + 2] += nz;
            }
          }
        }
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-12) {
          faceNormals[p * 3] = nx / len;
          faceNormals[p * 3 + 1] = ny / len;
          faceNormals[p * 3 + 2] = nz / len;
        } else {
          faceNormals[p * 3 + 1] = 1;
        }
      }
      if (needSmooth) {
        for (let v = 0; v < totvert; v++) {
          const o = v * 3;
          const len = Math.hypot(smoothNormals[o], smoothNormals[o + 1], smoothNormals[o + 2]);
          if (len > 1e-12) {
            smoothNormals[o] /= len;
            smoothNormals[o + 1] /= len;
            smoothNormals[o + 2] /= len;
          } else {
            smoothNormals[o + 1] = 1;
          }
        }
      }

      // Accurate path: UV seams, multi-material slots, corner colors, and/or smooth/flat normals
      const bucketCounts = new Int32Array(Math.max(1, materialNames.length));
      const clampedMatIdx = (p: number): number => {
        if (!polyMats) return 0;
        const idx = polyMats[p];
        if (idx >= 0 && idx < bucketCounts.length) return idx;
        return 0;
      };
      for (let p = 0; p < totpoly; p++) {
        const s = polyStarts[p];
        const c = polyCounts[p];
        if (c < 3 || s < 0 || s + c > totloop) continue;
        bucketCounts[clampedMatIdx(p)] += c - 2;
      }

      const bucketWrite = new Int32Array(bucketCounts.length);
      const groups: ExtractedMaterialGroup[] = [];
      let totalVertOut = 0;
      for (let m = 0; m < bucketCounts.length; m++) {
        const tris = bucketCounts[m];
        if (tris > 0) {
          bucketWrite[m] = totalVertOut;
          groups.push({ start: totalVertOut, count: tris * 3, materialIndex: m });
          totalVertOut += tris * 3;
        }
      }

      const outPos = new Float32Array(totalVertOut * 3);
      const outNorm = new Float32Array(totalVertOut * 3);
      const outCol = hasColors ? new Float32Array(totalVertOut * 3) : null;
      const outUvs = rawUvChannels.map((ch) => ({
        name: ch.name,
        data: new Float32Array(totalVertOut * 2),
      }));

      for (let p = 0; p < totpoly; p++) {
        const s = polyStarts[p];
        const c = polyCounts[p];
        if (c < 3 || s < 0 || s + c > totloop) continue;
        const m = clampedMatIdx(p);
        const l0 = s;
        const v0 = loopVerts[l0];
        if (v0 < 0 || v0 >= totvert) continue;
        const useSmooth = polySmooth ? polySmooth[p] === 1 : false;
        const fnx = faceNormals[p * 3];
        const fny = faceNormals[p * 3 + 1];
        const fnz = faceNormals[p * 3 + 2];

        for (let k = 1; k + 1 < c; k++) {
          const l1 = s + k;
          const l2 = s + k + 1;
          const v1 = loopVerts[l1];
          const v2 = loopVerts[l2];
          if (v1 < 0 || v1 >= totvert || v2 < 0 || v2 >= totvert) continue;

          const baseV = bucketWrite[m];
          bucketWrite[m] = baseV + 3;
          const pOff = baseV * 3;

          outPos[pOff] = rawVerts[v0 * 3];
          outPos[pOff + 1] = rawVerts[v0 * 3 + 1];
          outPos[pOff + 2] = rawVerts[v0 * 3 + 2];
          outPos[pOff + 3] = rawVerts[v1 * 3];
          outPos[pOff + 4] = rawVerts[v1 * 3 + 1];
          outPos[pOff + 5] = rawVerts[v1 * 3 + 2];
          outPos[pOff + 6] = rawVerts[v2 * 3];
          outPos[pOff + 7] = rawVerts[v2 * 3 + 1];
          outPos[pOff + 8] = rawVerts[v2 * 3 + 2];

          if (useSmooth && needSmooth) {
            outNorm[pOff] = smoothNormals[v0 * 3];
            outNorm[pOff + 1] = smoothNormals[v0 * 3 + 1];
            outNorm[pOff + 2] = smoothNormals[v0 * 3 + 2];
            outNorm[pOff + 3] = smoothNormals[v1 * 3];
            outNorm[pOff + 4] = smoothNormals[v1 * 3 + 1];
            outNorm[pOff + 5] = smoothNormals[v1 * 3 + 2];
            outNorm[pOff + 6] = smoothNormals[v2 * 3];
            outNorm[pOff + 7] = smoothNormals[v2 * 3 + 1];
            outNorm[pOff + 8] = smoothNormals[v2 * 3 + 2];
          } else {
            outNorm[pOff] = fnx;
            outNorm[pOff + 1] = fny;
            outNorm[pOff + 2] = fnz;
            outNorm[pOff + 3] = fnx;
            outNorm[pOff + 4] = fny;
            outNorm[pOff + 5] = fnz;
            outNorm[pOff + 6] = fnx;
            outNorm[pOff + 7] = fny;
            outNorm[pOff + 8] = fnz;
          }

          if (outCol) {
            if (cornerColors) {
              outCol[pOff] = cornerColors[l0 * 3];
              outCol[pOff + 1] = cornerColors[l0 * 3 + 1];
              outCol[pOff + 2] = cornerColors[l0 * 3 + 2];
              outCol[pOff + 3] = cornerColors[l1 * 3];
              outCol[pOff + 4] = cornerColors[l1 * 3 + 1];
              outCol[pOff + 5] = cornerColors[l1 * 3 + 2];
              outCol[pOff + 6] = cornerColors[l2 * 3];
              outCol[pOff + 7] = cornerColors[l2 * 3 + 1];
              outCol[pOff + 8] = cornerColors[l2 * 3 + 2];
            } else if (vertexColors) {
              outCol[pOff] = vertexColors[v0 * 3];
              outCol[pOff + 1] = vertexColors[v0 * 3 + 1];
              outCol[pOff + 2] = vertexColors[v0 * 3 + 2];
              outCol[pOff + 3] = vertexColors[v1 * 3];
              outCol[pOff + 4] = vertexColors[v1 * 3 + 1];
              outCol[pOff + 5] = vertexColors[v1 * 3 + 2];
              outCol[pOff + 6] = vertexColors[v2 * 3];
              outCol[pOff + 7] = vertexColors[v2 * 3 + 1];
              outCol[pOff + 8] = vertexColors[v2 * 3 + 2];
            }
          }

          for (let u = 0; u < rawUvChannels.length; u++) {
            const src = rawUvChannels[u].data;
            const dst = outUvs[u].data;
            const uOff = baseV * 2;
            dst[uOff] = src[l0 * 2];
            dst[uOff + 1] = src[l0 * 2 + 1];
            dst[uOff + 2] = src[l1 * 2];
            dst[uOff + 3] = src[l1 * 2 + 1];
            dst[uOff + 4] = src[l2 * 2];
            dst[uOff + 5] = src[l2 * 2 + 1];
          }
        }
      }

      return {
        name,
        positions: outPos,
        indices: null,
        normals: outNorm,
        colors: outCol,
        uvChannels: outUvs,
        materialNames,
        groups,
        vertexCount: totalVertOut,
        triangleCount: Math.floor(totalVertOut / 3),
      };
    }
  }

  // 4. Legacy Blender 2.4x–2.62 MFace path (mface + totface)
  if (totface > 0 && totface <= MAX_MESH_POLYS) {
    const mfacePtr = readFieldPtr(view, base, meshStruct, 'mface', ptrSize, le);
    const mfaceBlk = blocksByPtr.get(mfacePtr);
    const mfaceStruct = structsByName.get('MFace');
    if (mfaceBlk && mfaceStruct) {
      const fV1 = mfaceStruct.fieldMap.get('v1');
      const fV2 = mfaceStruct.fieldMap.get('v2');
      const fV3 = mfaceStruct.fieldMap.get('v3');
      const fV4 = mfaceStruct.fieldMap.get('v4');
      const fMat = mfaceStruct.fieldMap.get('mat_nr');
      if (fV1 && fV2 && fV3 && fV4) {
        const stride = mfaceStruct.size;
        const fLayers = readCustomDataLayers(bytes, view, base, meshStruct, 'fdata', blocksByPtr, structs, structsByName, ptrSize, le);
        const mtFaceLayer = fLayers.find((l) => l.type === CD_MTFACE);
        const mtFaceBlk = mtFaceLayer ? blocksByPtr.get(mtFaceLayer.dataPtr) : undefined;
        const mtFaceStruct = structsByName.get('MTFace');

        let triCount = 0;
        for (let f = 0; f < totface; f++) {
          const off = mfaceBlk.dataOffset + f * stride;
          if (off + stride > bytes.length) break;
          const v4 = view.getUint32(off + fV4.offset, le);
          triCount += v4 !== 0 ? 2 : 1;
        }
        const outPos = new Float32Array(triCount * 9);
        const outUv = mtFaceBlk && mtFaceStruct ? new Float32Array(triCount * 6) : null;
        let wp = 0;
        let wu = 0;
        const uvStride = mtFaceStruct?.size ?? 32;
        const uvOff = mtFaceStruct?.fieldMap.get('uv')?.offset ?? 0;

        for (let f = 0; f < totface; f++) {
          const off = mfaceBlk.dataOffset + f * stride;
          if (off + stride > bytes.length) break;
          const v1 = view.getUint32(off + fV1.offset, le);
          const v2 = view.getUint32(off + fV2.offset, le);
          const v3 = view.getUint32(off + fV3.offset, le);
          const v4 = view.getUint32(off + fV4.offset, le);
          if (v1 >= totvert || v2 >= totvert || v3 >= totvert) continue;

          const writeTri = (a: number, b: number, c: number, ia: number, ib: number, ic: number) => {
            outPos[wp++] = rawVerts![a * 3]; outPos[wp++] = rawVerts![a * 3 + 1]; outPos[wp++] = rawVerts![a * 3 + 2];
            outPos[wp++] = rawVerts![b * 3]; outPos[wp++] = rawVerts![b * 3 + 1]; outPos[wp++] = rawVerts![b * 3 + 2];
            outPos[wp++] = rawVerts![c * 3]; outPos[wp++] = rawVerts![c * 3 + 1]; outPos[wp++] = rawVerts![c * 3 + 2];
            if (outUv && mtFaceBlk) {
              const mOff = mtFaceBlk.dataOffset + f * uvStride + uvOff;
              if (mOff + 32 <= bytes.length) {
                outUv[wu++] = view.getFloat32(mOff + ia * 8, le);
                outUv[wu++] = view.getFloat32(mOff + ia * 8 + 4, le);
                outUv[wu++] = view.getFloat32(mOff + ib * 8, le);
                outUv[wu++] = view.getFloat32(mOff + ib * 8 + 4, le);
                outUv[wu++] = view.getFloat32(mOff + ic * 8, le);
                outUv[wu++] = view.getFloat32(mOff + ic * 8 + 4, le);
              }
            }
          };

          void fMat;
          writeTri(v1, v2, v3, 0, 1, 2);
          if (v4 !== 0 && v4 < totvert) {
            writeTri(v1, v3, v4, 0, 2, 3);
          }
        }
        const finalPos = wp === outPos.length ? outPos : outPos.subarray(0, wp);
        const vertCountOut = Math.floor(finalPos.length / 3);
        const uvChannels =
          outUv && wu > 0
            ? [{ name: mtFaceLayer?.name || 'UVMap', data: wu === outUv.length ? outUv : outUv.subarray(0, wu) }]
            : [];
        return {
          name,
          positions: finalPos,
          indices: null,
          normals: null,
          colors: null,
          uvChannels,
          materialNames,
          groups: materialNames.length > 0 ? [{ start: 0, count: vertCountOut, materialIndex: 0 }] : [],
          vertexCount: vertCountOut,
          triangleCount: Math.floor(vertCountOut / 3),
        };
      }
    }
  }

  return { ...empty, materialNames };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function srgbByteToLinear(byteVal: number): number {
  const c = byteVal / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function emptyReport(
  _filename: string,
  compression: BlendHeader['compression'],
  warnings: string[],
): ParsedBlendFile {
  return {
    header: {
      compression,
      magic: '',
      pointerSize: 8,
      endianness: 'little',
      versionRaw: '000',
      versionFormatted: 'Unknown',
      headerSize: 0,
      bheadSize: 24,
    },
    blockCount: 0,
    sdnaStructCount: 0,
    objects: [],
    meshes: [],
    materials: [],
    images: [],
    armatures: [],
    collections: [],
    actions: [],
    cameras: [],
    lights: [],
    externalTexturePaths: [],
    warnings,
    notes: [],
    parseTimeMs: 0,
  };
}
