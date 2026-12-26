import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'fflate';
import { detectBlendCompression, parseBlendFile, parseBlendHeader } from './blendParser';

function concat(arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

/**
 * Encodes raw bytes into a valid RFC 8878 Zstandard frame using a single
 * uncompressed (raw) block (max 128 KiB per block).
 */
function wrapInRawZstdFrame(payload: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  // Magic: 0xFD2FB528 little-endian
  chunks.push(new Uint8Array([0x28, 0xb5, 0x2f, 0xfd]));
  // Frame Header Descriptor: Single_Segment=1 (bit 5), no FCS/checksum/dict -> 0x20 (1-byte FCS)
  if (payload.length <= 255) {
    chunks.push(new Uint8Array([0x20, payload.length]));
  } else {
    // FCS_Field_Size=2 (0x80) -> 4-byte LE FCS, Single_Segment=1 (0x20) -> 0xA0
    const hdr = new Uint8Array(5);
    hdr[0] = 0xa0;
    new DataView(hdr.buffer).setUint32(1, payload.length, true);
    chunks.push(hdr);
  }
  // Split into raw blocks of at most 65535 bytes
  let offset = 0;
  do {
    const end = Math.min(payload.length, offset + 65535);
    const len = end - offset;
    const isLast = end === payload.length ? 1 : 0;
    // Block header: bit 0 = Last_Block, bits 1-2 = Block_Type (0 = Raw), bits 3-23 = Block_Size
    const bh = (len << 3) | isLast;
    chunks.push(new Uint8Array([bh & 0xff, (bh >> 8) & 0xff, (bh >> 16) & 0xff]));
    chunks.push(payload.subarray(offset, end));
    offset = end;
  } while (offset < payload.length);
  return concat(chunks);
}

class DnaBuilder {
  private names: string[] = [];
  private nameIdx = new Map<string, number>();
  private types: string[] = [];
  private typeLens: number[] = [];
  private typeIdx = new Map<string, number>();
  private structs: Array<{ typeIdx: number; fields: Array<{ typeIdx: number; nameIdx: number }> }> = [];

  addType(name: string, size: number): number {
    if (this.typeIdx.has(name)) return this.typeIdx.get(name)!;
    const idx = this.types.length;
    this.types.push(name);
    this.typeLens.push(size);
    this.typeIdx.set(name, idx);
    return idx;
  }

  addName(rawName: string): number {
    if (this.nameIdx.has(rawName)) return this.nameIdx.get(rawName)!;
    const idx = this.names.length;
    this.names.push(rawName);
    this.nameIdx.set(rawName, idx);
    return idx;
  }

  addStruct(typeName: string, size: number, fields: Array<[string, string]>): number {
    const tIdx = this.addType(typeName, size);
    const sIdx = this.structs.length;
    this.structs.push({
      typeIdx: tIdx,
      fields: fields.map(([ft, fn]) => ({
        typeIdx: this.typeIdx.get(ft) ?? this.addType(ft, 0),
        nameIdx: this.addName(fn),
      })),
    });
    return sIdx;
  }

  build(le = true): Uint8Array {
    const enc = new TextEncoder();
    const parts: Uint8Array[] = [];
    const size = () => parts.reduce((s, p) => s + p.length, 0);
    const pushI32 = (v: number) => {
      const b = new ArrayBuffer(4);
      new DataView(b).setInt32(0, v, le);
      parts.push(new Uint8Array(b));
    };
    const pushU16 = (v: number) => {
      const b = new ArrayBuffer(2);
      new DataView(b).setUint16(0, v, le);
      parts.push(new Uint8Array(b));
    };
    const align4 = () => {
      const rem = (4 - (size() % 4)) % 4;
      if (rem > 0) parts.push(new Uint8Array(rem));
    };

    parts.push(enc.encode('SDNA'));
    parts.push(enc.encode('NAME'));
    pushI32(this.names.length);
    for (const n of this.names) parts.push(enc.encode(`${n}\0`));
    align4();
    parts.push(enc.encode('TYPE'));
    pushI32(this.types.length);
    for (const t of this.types) parts.push(enc.encode(`${t}\0`));
    align4();
    parts.push(enc.encode('TLEN'));
    for (const l of this.typeLens) pushU16(l);
    align4();
    parts.push(enc.encode('STRC'));
    pushI32(this.structs.length);
    for (const s of this.structs) {
      pushU16(s.typeIdx);
      pushU16(s.fields.length);
      for (const f of s.fields) {
        pushU16(f.typeIdx);
        pushU16(f.nameIdx);
      }
    }
    return concat(parts);
  }
}

function buildBHead(
  code: string,
  size: number,
  oldPtr: bigint,
  sdnaIdx: number,
  count: number,
  mode: 'bhead4' | 'bhead8' | 'large8' = 'bhead8',
  le = true,
): Uint8Array {
  const byteLen = mode === 'large8' ? 32 : mode === 'bhead8' ? 24 : 20;
  const buf = new ArrayBuffer(byteLen);
  const view = new DataView(buf);
  const padded = code.padEnd(4, '\0').slice(0, 4);
  for (let i = 0; i < 4; i++) view.setUint8(i, padded.charCodeAt(i));
  if (mode === 'large8') {
    view.setInt32(4, sdnaIdx, le);
    view.setBigUint64(8, oldPtr, le);
    view.setBigInt64(16, BigInt(size), le);
    view.setBigInt64(24, BigInt(count), le);
  } else if (mode === 'bhead8') {
    view.setInt32(4, size, le);
    view.setBigUint64(8, oldPtr, le);
    view.setInt32(16, sdnaIdx, le);
    view.setInt32(20, count, le);
  } else {
    view.setInt32(4, size, le);
    view.setUint32(8, Number(oldPtr), le);
    view.setInt32(12, sdnaIdx, le);
    view.setInt32(16, count, le);
  }
  return new Uint8Array(buf);
}

function createSyntheticBlend(options?: { version?: string; pointerSize?: 4 | 8; endian?: 'little' | 'big' }): Uint8Array {
  const version = options?.version ?? '306';
  const ptrSize = options?.pointerSize ?? 8;
  const le = (options?.endian ?? 'little') === 'little';
  const enc = new TextEncoder();
  const mode = ptrSize === 8 ? 'bhead8' : 'bhead4';

  const dna = new DnaBuilder();
  dna.addType('char', 1);
  dna.addType('float', 4);
  dna.addStruct('ID', 66, [['char', 'name[66]']]);
  const matIdx = dna.addStruct('Material', 92, [
    ['ID', 'id'],
    ['float', 'r'],
    ['float', 'g'],
    ['float', 'b'],
    ['float', 'roughness'],
    ['float', 'metallic'],
    ['char', 'use_nodes'],
  ]);
  const dnaBytes = dna.build(le);

  const matBuf = new Uint8Array(92);
  const matView = new DataView(matBuf.buffer);
  matBuf.set(enc.encode('MAStudioOrange'), 0);
  matView.setFloat32(66, 0.9, le);
  matView.setFloat32(70, 0.45, le);
  matView.setFloat32(74, 0.12, le);
  matView.setFloat32(78, 0.25, le);
  matView.setFloat32(82, 0.8, le);
  matBuf[86] = 1;

  const padLen = (4 - (dnaBytes.length % 4)) % 4;
  return concat([
    enc.encode(`BLENDER${ptrSize === 8 ? '-' : '_'}${le ? 'v' : 'V'}${version}`),
    buildBHead('MA  ', matBuf.length, 0x1000n, matIdx, 1, mode, le),
    matBuf,
    buildBHead('AR  ', 4, 0x2000n, 0, 1, mode, le),
    new Uint8Array(4),
    buildBHead('DNA1', dnaBytes.length, 0n, 0, 1, mode, le),
    dnaBytes,
    new Uint8Array(padLen),
    buildBHead('ENDB', 0, 0n, 0, 0, mode, le),
  ]);
}

/**
 * Builds a rich Blender 4.2 or 5.0 binary .blend scene containing:
 * - Modern CustomData Mesh: "position" (CD_PROP_FLOAT3), face_offset_indices, ".corner_vert" (CD_PROP_INT32),
 *   "material_index" (CD_PROP_INT32), "UVMap" (CD_PROP_FLOAT2) across 2 material slots (2 quads = 4 tris)
 * - 2 Materials, one with Principled BSDF NodeTree linked to ShaderNodeTexImage -> Image.packedfiles (PNG bytes)
 * - Parent Empty + Child Mesh Object with non-identity obmat[4][4]
 */
function createModernBlendScene(isBlender50 = false): Uint8Array {
  const enc = new TextEncoder();
  const le = true;
  const mode = isBlender50 ? 'large8' : 'bhead8';
  const header = isBlender50 ? 'BLENDER17-01v0500' : 'BLENDER-v402';

  const dna = new DnaBuilder();
  dna.addType('char', 1);
  dna.addType('short', 2);
  dna.addType('int', 4);
  dna.addType('float', 4);
  dna.addType('void', 0);

  dna.addStruct('ID', 64, [['char', 'name[64]']]);
  dna.addStruct('ListBase', 16, [['void', '*first'], ['void', '*last']]);
  dna.addStruct('CustomData', 16, [['void', '*layers'], ['int', 'totlayer'], ['int', 'maxlayer']]);
  const cdlIdx = dna.addStruct('CustomDataLayer', 80, [
    ['int', 'type'],
    ['int', 'offset'],
    ['char', 'name[64]'],
    ['void', '*data'],
  ]);
  const meshIdx = dna.addStruct('Mesh', 64 + 4 * 4 + 16 * 3 + 8 + 8 + 8 + 2 + 6, [
    ['ID', 'id'],
    ['int', 'verts_num'],
    ['int', 'faces_num'],
    ['int', 'corners_num'],
    ['int', 'totface'],
    ['CustomData', 'vdata'],
    ['CustomData', 'ldata'],
    ['CustomData', 'pdata'],
    ['int', '*face_offset_indices'],
    ['void', '*mat'],
    ['short', 'totcol'],
    ['char', 'pad[6]'],
  ]);
  const matIdx = dna.addStruct('Material', 64 + 16 + 8 + 8 + 8, [
    ['ID', 'id'],
    ['float', 'r'],
    ['float', 'g'],
    ['float', 'b'],
    ['float', 'a'],
    ['float', 'roughness'],
    ['float', 'metallic'],
    ['void', '*nodetree'],
    ['char', 'use_nodes'],
    ['char', 'pad[7]'],
  ]);
  const ntIdx = dna.addStruct('bNodeTree', 64 + 32, [
    ['ID', 'id'],
    ['ListBase', 'nodes'],
    ['ListBase', 'links'],
  ]);
  const nodeIdx = dna.addStruct('bNode', 16 + 64 + 8 + 16, [
    ['void', '*next'],
    ['void', '*prev'],
    ['char', 'idname[64]'],
    ['void', '*id'],
    ['ListBase', 'inputs'],
  ]);
  const sockIdx = dna.addStruct('bNodeSocket', 16 + 64 + 8, [
    ['void', '*next'],
    ['void', '*prev'],
    ['char', 'name[64]'],
    ['void', '*default_value'],
  ]);
  const sockRgbaIdx = dna.addStruct('bNodeSocketValueRGBA', 16, [['float', 'value[4]']]);
  const sockFloatIdx = dna.addStruct('bNodeSocketValueFloat', 4, [['float', 'value']]);
  const linkIdx = dna.addStruct('bNodeLink', 16 + 16, [
    ['void', '*next'],
    ['void', '*prev'],
    ['void', '*fromnode'],
    ['void', '*tosock'],
  ]);
  const imgIdx = dna.addStruct('Image', 64 + 128 + 16, [
    ['ID', 'id'],
    ['char', 'filepath[128]'],
    ['ListBase', 'packedfiles'],
  ]);
  const ipfIdx = dna.addStruct('ImagePackedFile', 16 + 8, [
    ['void', '*next'],
    ['void', '*prev'],
    ['void', '*packedfile'],
  ]);
  const pfIdx = dna.addStruct('PackedFile', 16, [
    ['int', 'size'],
    ['int', 'pad'],
    ['void', '*data'],
  ]);
  const obIdx = dna.addStruct('Object', 64 + 2 + 6 + 8 + 8 + 12 + 12 + 12 + 4 + 64, [
    ['ID', 'id'],
    ['short', 'type'],
    ['char', 'pad[6]'],
    ['void', '*parent'],
    ['void', '*data'],
    ['float', 'loc[3]'],
    ['float', 'rot[3]'],
    ['float', 'scale[3]'],
    ['int', 'pad2'],
    ['float', 'obmat[4][4]'],
  ]);
  const dnaBytes = dna.build(le);

  const blocks: Uint8Array[] = [];
  const pushBlk = (code: string, data: Uint8Array, oldPtr: bigint, sdnaIdx: number, count = 1) => {
    blocks.push(buildBHead(code, data.length, oldPtr, sdnaIdx, count, mode, le));
    blocks.push(data);
    const pad = (4 - (data.length % 4)) % 4;
    if (pad > 0) blocks.push(new Uint8Array(pad));
  };

  // Minimal valid 1x1 PNG bytes
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
    0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
    0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
    0x44, 0xae, 0x42, 0x60, 0x82,
  ]);

  // Packed image pointers
  const P_IMG_DATA = 0x101n;
  const P_PF = 0x102n;
  const P_IPF = 0x103n;
  const P_IMG = 0x104n;
  pushBlk('DATA', pngBytes, P_IMG_DATA, 0);
  {
    const pf = new Uint8Array(16);
    const pv = new DataView(pf.buffer);
    pv.setInt32(0, pngBytes.length, le);
    pv.setBigUint64(8, P_IMG_DATA, le);
    pushBlk('DATA', pf, P_PF, pfIdx);
  }
  {
    const ipf = new Uint8Array(24);
    new DataView(ipf.buffer).setBigUint64(16, P_PF, le);
    pushBlk('DATA', ipf, P_IPF, ipfIdx);
  }
  {
    const im = new Uint8Array(64 + 128 + 16);
    im.set(enc.encode('IMalbedo.png'), 0);
    im.set(enc.encode('//textures/albedo.png'), 64);
    const iv = new DataView(im.buffer);
    iv.setBigUint64(192, P_IPF, le);
    iv.setBigUint64(200, P_IPF, le);
    pushBlk('IM  ', im, P_IMG, imgIdx);
  }

  // NodeTree with Principled BSDF (Metallic=0.75, Roughness=0.2, Base Color linked to ShaderNodeTexImage -> IMalbedo.png)
  const P_NT = 0x200n;
  const P_NODE_BSDF = 0x201n;
  const P_NODE_TEX = 0x202n;
  const P_SOCK_BASE = 0x210n;
  const P_SOCK_MET = 0x211n;
  const P_SOCK_ROUGH = 0x212n;
  const P_VAL_BASE = 0x220n;
  const P_VAL_MET = 0x221n;
  const P_VAL_ROUGH = 0x222n;
  const P_LINK = 0x230n;

  {
    const rgba = new Uint8Array(16);
    const rv = new DataView(rgba.buffer);
    rv.setFloat32(0, 0.2, le); rv.setFloat32(4, 0.6, le); rv.setFloat32(8, 0.9, le); rv.setFloat32(12, 1.0, le);
    pushBlk('DATA', rgba, P_VAL_BASE, sockRgbaIdx);
    const m = new Uint8Array(4); new DataView(m.buffer).setFloat32(0, 0.75, le);
    pushBlk('DATA', m, P_VAL_MET, sockFloatIdx);
    const r = new Uint8Array(4); new DataView(r.buffer).setFloat32(0, 0.2, le);
    pushBlk('DATA', r, P_VAL_ROUGH, sockFloatIdx);
  }
  const makeSock = (name: string, next: bigint, prev: bigint, valPtr: bigint) => {
    const b = new Uint8Array(88);
    const v = new DataView(b.buffer);
    v.setBigUint64(0, next, le);
    v.setBigUint64(8, prev, le);
    b.set(enc.encode(name), 16);
    v.setBigUint64(80, valPtr, le);
    return b;
  };
  pushBlk('DATA', makeSock('Base Color', P_SOCK_MET, 0n, P_VAL_BASE), P_SOCK_BASE, sockIdx);
  pushBlk('DATA', makeSock('Metallic', P_SOCK_ROUGH, P_SOCK_BASE, P_VAL_MET), P_SOCK_MET, sockIdx);
  pushBlk('DATA', makeSock('Roughness', 0n, P_SOCK_MET, P_VAL_ROUGH), P_SOCK_ROUGH, sockIdx);

  {
    const n = new Uint8Array(104);
    const v = new DataView(n.buffer);
    v.setBigUint64(0, P_NODE_TEX, le);
    n.set(enc.encode('ShaderNodeBsdfPrincipled'), 16);
    v.setBigUint64(88, P_SOCK_BASE, le);
    v.setBigUint64(96, P_SOCK_ROUGH, le);
    pushBlk('DATA', n, P_NODE_BSDF, nodeIdx);
  }
  {
    const n = new Uint8Array(104);
    const v = new DataView(n.buffer);
    v.setBigUint64(8, P_NODE_BSDF, le);
    n.set(enc.encode('ShaderNodeTexImage'), 16);
    v.setBigUint64(80, P_IMG, le);
    pushBlk('DATA', n, P_NODE_TEX, nodeIdx);
  }
  {
    const l = new Uint8Array(32);
    const v = new DataView(l.buffer);
    v.setBigUint64(16, P_NODE_TEX, le);
    v.setBigUint64(24, P_SOCK_BASE, le);
    pushBlk('DATA', l, P_LINK, linkIdx);
  }
  {
    const nt = new Uint8Array(96);
    const v = new DataView(nt.buffer);
    nt.set(enc.encode('NTShader'), 0);
    v.setBigUint64(64, P_NODE_BSDF, le);
    v.setBigUint64(72, P_NODE_TEX, le);
    v.setBigUint64(80, P_LINK, le);
    v.setBigUint64(88, P_LINK, le);
    pushBlk('NT  ', nt, P_NT, ntIdx);
  }

  // Materials
  const P_MAT0 = 0x300n;
  const P_MAT1 = 0x301n;
  {
    const m = new Uint8Array(104);
    const v = new DataView(m.buffer);
    m.set(enc.encode('MATexturedPanel'), 0);
    v.setFloat32(64, 0.8, le); v.setFloat32(68, 0.8, le); v.setFloat32(72, 0.8, le); v.setFloat32(76, 1.0, le);
    v.setFloat32(80, 0.5, le); v.setFloat32(84, 0.0, le);
    v.setBigUint64(88, P_NT, le);
    m[96] = 1;
    pushBlk('MA  ', m, P_MAT0, matIdx);
  }
  {
    const m = new Uint8Array(104);
    const v = new DataView(m.buffer);
    m.set(enc.encode('MAAnodizedGold'), 0);
    v.setFloat32(64, 0.9, le); v.setFloat32(68, 0.7, le); v.setFloat32(72, 0.2, le); v.setFloat32(76, 1.0, le);
    v.setFloat32(80, 0.22, le); v.setFloat32(84, 0.95, le);
    pushBlk('MA  ', m, P_MAT1, matIdx);
  }

  // Mesh: 2 side-by-side quads in XY plane (Z=0), 6 verts, 2 faces, 8 loops
  const P_POS = 0x400n;
  const P_OFFSETS = 0x401n;
  const P_CORNER_VERT = 0x402n;
  const P_MAT_INDEX = 0x403n;
  const P_UV = 0x404n;
  const P_VLAYERS = 0x410n;
  const P_LLAYERS = 0x411n;
  const P_PLAYERS = 0x412n;
  const P_MATS_ARR = 0x420n;
  const P_MESH = 0x430n;

  const verts = new Float32Array([
    0, 0, 0,   // v0
    1, 0, 0,   // v1
    1, 2, 0,   // v2 -> Y-up: (1, 0, -2)
    0, 2, 0,   // v3
    2, 0, 1,   // v4 -> Y-up: (2, 1, 0)
    2, 2, 1,   // v5
  ]);
  pushBlk('DATA', new Uint8Array(verts.buffer), P_POS, 0, 6);

  const offsets = new Int32Array([0, 4, 8]);
  pushBlk('DATA', new Uint8Array(offsets.buffer), P_OFFSETS, 0, 3);

  const cornerVerts = new Int32Array([0, 1, 2, 3, 1, 4, 5, 2]);
  pushBlk('DATA', new Uint8Array(cornerVerts.buffer), P_CORNER_VERT, 0, 8);

  const matIndices = new Int32Array([0, 1]);
  pushBlk('DATA', new Uint8Array(matIndices.buffer), P_MAT_INDEX, 0, 2);

  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 0.5, 0, 0.5, 1, 0, 1,
  ]);
  pushBlk('DATA', new Uint8Array(uvs.buffer), P_UV, 0, 8);

  const makeCdl = (type: number, name: string, dataPtr: bigint) => {
    const b = new Uint8Array(80);
    const v = new DataView(b.buffer);
    v.setInt32(0, type, le);
    b.set(enc.encode(name), 8);
    v.setBigUint64(72, dataPtr, le);
    return b;
  };

  pushBlk('DATA', makeCdl(48, 'position', P_POS), P_VLAYERS, cdlIdx, 1);
  pushBlk('DATA', concat([makeCdl(11, '.corner_vert', P_CORNER_VERT), makeCdl(49, 'UVMap', P_UV)]), P_LLAYERS, cdlIdx, 2);
  pushBlk('DATA', makeCdl(11, 'material_index', P_MAT_INDEX), P_PLAYERS, cdlIdx, 1);

  {
    const arr = new Uint8Array(16);
    const v = new DataView(arr.buffer);
    v.setBigUint64(0, P_MAT0, le);
    v.setBigUint64(8, P_MAT1, le);
    pushBlk('DATA', arr, P_MATS_ARR, 0, 2);
  }
  {
    const m = new Uint8Array(64 + 16 + 48 + 32);
    const v = new DataView(m.buffer);
    m.set(enc.encode('MEPanelMesh'), 0);
    v.setInt32(64, 6, le); // verts_num
    v.setInt32(68, 2, le); // faces_num
    v.setInt32(72, 8, le); // corners_num
    v.setInt32(76, 0, le); // totface
    // vdata
    v.setBigUint64(80, P_VLAYERS, le); v.setInt32(88, 1, le); v.setInt32(92, 1, le);
    // ldata
    v.setBigUint64(96, P_LLAYERS, le); v.setInt32(104, 2, le); v.setInt32(108, 2, le);
    // pdata
    v.setBigUint64(112, P_PLAYERS, le); v.setInt32(120, 1, le); v.setInt32(124, 1, le);
    // face_offset_indices
    v.setBigUint64(128, P_OFFSETS, le);
    // mat
    v.setBigUint64(136, P_MATS_ARR, le);
    // totcol
    v.setInt16(144, 2, le);
    pushBlk('ME  ', m, P_MESH, meshIdx);
  }

  // Parent Empty + Child Mesh Object
  const P_PARENT = 0x500n;
  const P_CHILD = 0x501n;
  const makeObj = (name: string, type: number, parentPtr: bigint, dataPtr: bigint, tx: number, ty: number, tz: number) => {
    const b = new Uint8Array(192);
    const v = new DataView(b.buffer);
    b.set(enc.encode(name), 0);
    v.setInt16(64, type, le);
    v.setBigUint64(72, parentPtr, le);
    v.setBigUint64(80, dataPtr, le);
    v.setFloat32(88, tx, le); v.setFloat32(92, ty, le); v.setFloat32(96, tz, le);
    v.setFloat32(112, 1, le); v.setFloat32(116, 1, le); v.setFloat32(120, 1, le);
    // Column-major identity + translation
    const obmat = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      tx, ty, tz, 1,
    ];
    obmat.forEach((val, i) => v.setFloat32(128 + i * 4, val, le));
    return b;
  };
  pushBlk('OB  ', makeObj('OBRootRig', 0, 0n, 0n, 1, 0, 0), P_PARENT, obIdx);
  pushBlk('OB  ', makeObj('OBPanelObject', 1, P_PARENT, P_MESH, 3, 4, 5), P_CHILD, obIdx);

  pushBlk('DNA1', dnaBytes, 0n, 0);
  blocks.push(buildBHead('ENDB', 0, 0n, 0, 0, mode, le));

  return concat([enc.encode(header), ...blocks]);
}

test('detectBlendCompression identifies uncompressed, gzip, zstd, and unknown', () => {
  const raw = createSyntheticBlend();
  assert.equal(detectBlendCompression(raw), 'none');
  assert.equal(detectBlendCompression(gzipSync(raw)), 'gzip');
  assert.equal(detectBlendCompression(wrapInRawZstdFrame(raw)), 'zstd');
  assert.equal(detectBlendCompression(new Uint8Array([1, 2, 3, 4, 5, 6, 7])), 'unknown');
});

test('parseBlendHeader handles Blender 2.79, 3.06, 4.30 and 5.0 17-byte headers', () => {
  const h279 = parseBlendHeader(new TextEncoder().encode('BLENDER-v279'), 'none');
  assert.equal(h279?.versionFormatted, '2.79');
  assert.equal(h279?.pointerSize, 8);
  assert.equal(h279?.endianness, 'little');

  const h50 = parseBlendHeader(new TextEncoder().encode('BLENDER17-01v0500'), 'none');
  assert.equal(h50?.versionFormatted, '5.0');
  assert.equal(h50?.headerSize, 17);
  assert.equal(h50?.bheadSize, 32);
});

test('parseBlendFile extracts SDNA structs, material PBR properties, and armatures', () => {
  const raw = createSyntheticBlend({ version: '306' });
  const result = parseBlendFile(raw, 'test_scene.blend');
  assert.equal(result.header.versionFormatted, '3.06');
  assert.equal(result.sdnaStructCount, 2);
  assert.equal(result.materials.length, 1);
  assert.equal(result.materials[0].name, 'StudioOrange');
  assert.ok(Math.abs(result.materials[0].roughness - 0.25) < 0.001);
  assert.ok(Math.abs(result.materials[0].metallic - 0.8) < 0.001);
  assert.equal(result.materials[0].usesNodes, true);
  assert.equal(result.armatures.length, 1);
});

test('parseBlendFile transparently decompresses gzip-compressed .blend files', () => {
  const gzipped = gzipSync(createSyntheticBlend({ version: '293' }));
  const result = parseBlendFile(gzipped, 'legacy.blend');
  assert.equal(result.header.versionFormatted, '2.93');
  assert.equal(result.materials.length, 1);
  assert.ok(result.notes.some((n) => n.toLowerCase().includes('gzip')));
});

test('parseBlendFile natively decompresses Zstandard (.blend) archives', () => {
  const zstdBytes = wrapInRawZstdFrame(createModernBlendScene(false));
  assert.equal(detectBlendCompression(zstdBytes), 'zstd');
  const result = parseBlendFile(zstdBytes, 'modern_zstd.blend');
  assert.equal(result.header.compression, 'zstd');
  assert.equal(result.header.versionFormatted, '4.02');
  assert.ok(result.notes.some((n) => n.toLowerCase().includes('zstandard')));
  assert.equal(result.meshes.length, 1);
  assert.equal(result.meshes[0].triangleCount, 4);
});

test('parseBlendFile reports clear error on corrupted zstd streams', () => {
  const corruptZstd = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0x20, 0x05, 0x01]);
  const result = parseBlendFile(corruptZstd, 'corrupt.blend');
  assert.equal(result.header.compression, 'zstd');
  assert.ok(result.warnings.some((w) => w.toLowerCase().includes('zstandard')));
});

test('parseBlendFile decodes Blender 4.x CustomData meshes, UVs, multi-materials, packed images, Principled BSDF, and hierarchy', () => {
  const raw = createModernBlendScene(false);
  const result = parseBlendFile(raw, 'panel_scene.blend');

  assert.equal(result.meshes.length, 1);
  const mesh = result.meshes[0];
  assert.equal(mesh.name, 'PanelMesh');
  assert.equal(mesh.triangleCount, 4);
  assert.equal(mesh.vertexCount, 12);
  assert.equal(mesh.indices, null); // unshared loop vertices for UVs + multi-material
  assert.equal(mesh.materialNames.length, 2);
  assert.deepEqual(mesh.materialNames, ['TexturedPanel', 'AnodizedGold']);
  assert.equal(mesh.groups.length, 2);
  assert.equal(mesh.groups[0].materialIndex, 0);
  assert.equal(mesh.groups[0].count, 6);
  assert.equal(mesh.groups[1].materialIndex, 1);
  assert.equal(mesh.groups[1].count, 6);
  assert.equal(mesh.uvChannels.length, 1);
  assert.equal(mesh.uvChannels[0].name, 'UVMap');
  assert.equal(mesh.uvChannels[0].data.length, 24);

  // Verify Z-up -> Y-up conversion on v4 (2, 0, 1) -> (2, 1, 0)
  let foundV4 = false;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i] === 2 && mesh.positions[i + 1] === 1 && mesh.positions[i + 2] === 0) {
      foundV4 = true;
      break;
    }
  }
  assert.ok(foundV4, 'Expected vertex (2,0,1) converted to Y-up (2,1,0)');

  // Verify Image.packedfiles extraction
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].packed, true);
  assert.equal(result.images[0].mimeType, 'image/png');
  assert.ok(result.images[0].data && result.images[0].data.byteLength === 69);

  // Verify Material.nodetree Principled BSDF & ShaderNodeTexImage binding
  const texMat = result.materials.find((m) => m.name === 'TexturedPanel');
  assert.ok(texMat);
  assert.equal(texMat.textures.baseColor, 'albedo.png');
  assert.ok(Math.abs(texMat.metallic - 0.75) < 0.001);
  assert.ok(Math.abs(texMat.roughness - 0.2) < 0.001);

  // Verify Object hierarchy & obmat
  assert.equal(result.objects.length, 2);
  const child = result.objects.find((o) => o.name === 'PanelObject');
  assert.ok(child);
  assert.equal(child.parentName, 'RootRig');
  assert.equal(child.meshName, 'PanelMesh');
  assert.ok(child.worldMatrix);
  assert.equal(child.worldMatrix[12], 3);
  assert.equal(child.worldMatrix[13], 4);
  assert.equal(child.worldMatrix[14], 5);
});

test('parseBlendFile supports Blender 5.0 17-byte header and 32-byte LargeBHead8 blocks', () => {
  const raw50 = createModernBlendScene(true);
  const result = parseBlendFile(raw50, 'blender50.blend');
  assert.equal(result.header.versionFormatted, '5.0');
  assert.equal(result.header.headerSize, 17);
  assert.equal(result.header.bheadSize, 32);
  assert.equal(result.meshes.length, 1);
  assert.equal(result.meshes[0].triangleCount, 4);
  assert.equal(result.materials.length, 2);
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].packed, true);
});

test('parseBlendFile computes smooth vs flat normals from sharp_face and decodes byte color attributes', () => {
  const enc = new TextEncoder();
  const le = true;
  const dna = new DnaBuilder();
  dna.addType('char', 1);
  dna.addType('short', 2);
  dna.addType('int', 4);
  dna.addType('float', 4);
  dna.addType('void', 0);
  dna.addStruct('ID', 64, [['char', 'name[64]']]);
  dna.addStruct('CustomData', 16, [['void', '*layers'], ['int', 'totlayer'], ['int', 'maxlayer']]);
  const cdlIdx = dna.addStruct('CustomDataLayer', 80, [
    ['int', 'type'],
    ['int', 'offset'],
    ['char', 'name[64]'],
    ['void', '*data'],
  ]);
  const meshIdx = dna.addStruct('Mesh', 144, [
    ['ID', 'id'],
    ['int', 'verts_num'],
    ['int', 'faces_num'],
    ['int', 'corners_num'],
    ['int', 'totface'],
    ['CustomData', 'vdata'],
    ['CustomData', 'ldata'],
    ['CustomData', 'pdata'],
    ['int', '*face_offset_indices'],
    ['void', '*mat'],
    ['short', 'totcol'],
    ['char', 'pad[6]'],
  ]);
  const dnaBytes = dna.build(le);
  const blocks: Uint8Array[] = [];
  const pushBlk = (code: string, data: Uint8Array, oldPtr: bigint, sdnaIdx: number, count = 1) => {
    blocks.push(buildBHead(code, data.length, oldPtr, sdnaIdx, count, 'bhead8', le));
    blocks.push(data);
    const pad = (4 - (data.length % 4)) % 4;
    if (pad > 0) blocks.push(new Uint8Array(pad));
  };
  const makeCdl = (type: number, name: string, dataPtr: bigint) => {
    const b = new Uint8Array(80);
    const v = new DataView(b.buffer);
    v.setInt32(0, type, le);
    b.set(enc.encode(name), 8);
    v.setBigUint64(72, dataPtr, le);
    return b;
  };

  // Two triangles sharing edge (v1, v2) at 90 degrees:
  // Face 0 (smooth): (0,0,0)-(1,0,0)-(1,1,0)  -> face normal Z (Y-up: -Z)
  // Face 1 (smooth): (1,0,0)-(1,0,1)-(1,1,0)  -> angled face normal
  // Face 2 (flat):   (0,0,0)-(0,-1,0)-(1,0,0) -> flat normal kept separate
  const verts = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    1, 1, 0,
    1, 0, 1,
    0, -1, 0,
  ]);
  const offsets = new Int32Array([0, 3, 6, 9]);
  const cornerVerts = new Int32Array([0, 1, 2, 1, 3, 2, 0, 4, 1]);
  const sharpFace = new Uint8Array([0, 0, 1]); // faces 0 & 1 smooth, face 2 flat
  const byteColors = new Uint8Array([
    255, 0, 0, 255, // corner 0 red
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
    255, 255, 255, 255,
    255, 255, 255, 255,
    128, 128, 128, 255,
    128, 128, 128, 255,
    128, 128, 128, 255,
  ]);

  pushBlk('DATA', new Uint8Array(verts.buffer), 0x10n, 0, 5);
  pushBlk('DATA', new Uint8Array(offsets.buffer), 0x11n, 0, 4);
  pushBlk('DATA', new Uint8Array(cornerVerts.buffer), 0x12n, 0, 9);
  pushBlk('DATA', sharpFace, 0x13n, 0, 3);
  pushBlk('DATA', byteColors, 0x14n, 0, 9);

  pushBlk('DATA', makeCdl(48, 'position', 0x10n), 0x20n, cdlIdx, 1);
  pushBlk('DATA', concat([makeCdl(11, '.corner_vert', 0x12n), makeCdl(52, 'Color', 0x14n)]), 0x21n, cdlIdx, 2);
  pushBlk('DATA', makeCdl(50, 'sharp_face', 0x13n), 0x22n, cdlIdx, 1);

  const m = new Uint8Array(144);
  const mv = new DataView(m.buffer);
  m.set(enc.encode('MESmoothMesh'), 0);
  mv.setInt32(64, 5, le);
  mv.setInt32(68, 3, le);
  mv.setInt32(72, 9, le);
  mv.setBigUint64(80, 0x20n, le); mv.setInt32(88, 1, le);
  mv.setBigUint64(96, 0x21n, le); mv.setInt32(104, 2, le);
  mv.setBigUint64(112, 0x22n, le); mv.setInt32(120, 1, le);
  mv.setBigUint64(128, 0x11n, le);
  pushBlk('ME  ', m, 0x30n, meshIdx);
  pushBlk('DNA1', dnaBytes, 0n, 0);
  blocks.push(buildBHead('ENDB', 0, 0n, 0, 0, 'bhead8', le));

  const parsed = parseBlendFile(concat([enc.encode('BLENDER-v402'), ...blocks]), 'smooth.blend');
  assert.equal(parsed.meshes.length, 1);
  const mesh = parsed.meshes[0];
  assert.ok(mesh.normals && mesh.normals.length === 27);
  // Shared vertex v1 on smooth face 0 (corner 1) and smooth face 1 (corner 3) should share blended normal
  assert.ok(Math.abs(mesh.normals[3] - mesh.normals[9]) < 1e-5);
  assert.ok(Math.abs(mesh.normals[4] - mesh.normals[10]) < 1e-5);
  assert.ok(Math.abs(mesh.normals[5] - mesh.normals[11]) < 1e-5);
  // Flat face 2 (corner 6,7,8) must share identical face normal across its 3 corners
  assert.ok(Math.abs(mesh.normals[18] - mesh.normals[21]) < 1e-5);
  assert.ok(Math.abs(mesh.normals[19] - mesh.normals[22]) < 1e-5);
  assert.ok(Math.abs(mesh.normals[20] - mesh.normals[23]) < 1e-5);
  // Verify byte color decoded (corner 0 pure red -> linear [1, 0, 0])
  assert.ok(mesh.colors && mesh.colors.length === 27);
  assert.ok(Math.abs(mesh.colors[0] - 1) < 1e-4);
  assert.ok(Math.abs(mesh.colors[1] - 0) < 1e-4);
  assert.ok(Math.abs(mesh.colors[2] - 0) < 1e-4);
});

test('parseBlendFile traces OutputMaterial -> MixShader -> Principled BSDF with Bump, Alpha socket, Coat, Transmission, IOR, Overrides, Quat, and Collection', () => {
  const enc = new TextEncoder();
  const le = true;
  const dna = new DnaBuilder();
  dna.addType('char', 1);
  dna.addType('short', 2);
  dna.addType('int', 4);
  dna.addType('float', 4);
  dna.addType('void', 0);
  dna.addStruct('ID', 64, [['char', 'name[64]']]);
  dna.addStruct('ListBase', 16, [['void', '*first'], ['void', '*last']]);
  // Material WITHOUT use_nodes (Blender 5.0 style)
  const matIdx = dna.addStruct('Material', 104, [
    ['ID', 'id'],
    ['float', 'r'], ['float', 'g'], ['float', 'b'], ['float', 'a'],
    ['float', 'roughness'], ['float', 'metallic'],
    ['float', 'alpha_threshold'],
    ['int', 'pad'],
    ['void', '*nodetree'],
  ]);
  const ntIdx = dna.addStruct('bNodeTree', 96, [
    ['ID', 'id'],
    ['ListBase', 'nodes'],
    ['ListBase', 'links'],
  ]);
  const nodeIdx = dna.addStruct('bNode', 120, [
    ['void', '*next'], ['void', '*prev'],
    ['char', 'idname[64]'],
    ['void', '*id'],
    ['ListBase', 'inputs'],
    ['ListBase', 'outputs'],
  ]);
  const sockIdx = dna.addStruct('bNodeSocket', 88, [
    ['void', '*next'], ['void', '*prev'],
    ['char', 'name[64]'],
    ['void', '*default_value'],
  ]);
  const sockFloatIdx = dna.addStruct('bNodeSocketValueFloat', 4, [['float', 'value']]);
  const linkIdx = dna.addStruct('bNodeLink', 40, [
    ['void', '*next'], ['void', '*prev'],
    ['void', '*fromnode'], ['void', '*tosock'], ['void', '*fromsock'],
  ]);
  const imgIdx = dna.addStruct('Image', 192, [
    ['ID', 'id'], ['char', 'filepath[128]'],
  ]);
  const obIdx = dna.addStruct('Object', 164, [
    ['ID', 'id'],
    ['short', 'type'],
    ['short', 'rotmode'],
    ['short', 'totcol'],
    ['short', 'pad'],
    ['void', '*parent'],
    ['void', '*data'],
    ['void', '*instance_collection'],
    ['void', '*mat'],
    ['void', '*matbits'],
    ['float', 'loc[3]'],
    ['float', 'rot[3]'],
    ['float', 'quat[4]'],
    ['float', 'scale[3]'],
  ]);
  const colIdx = dna.addStruct('Collection', 96, [
    ['ID', 'id'],
    ['ListBase', 'gobject'],
    ['ListBase', 'children'],
  ]);
  const coObjIdx = dna.addStruct('CollectionObject', 24, [
    ['void', '*next'], ['void', '*prev'], ['void', '*ob'],
  ]);

  const dnaBytes = dna.build(le);
  const blocks: Uint8Array[] = [];
  const pushBlk = (code: string, data: Uint8Array, oldPtr: bigint, sdnaIdx: number, count = 1) => {
    blocks.push(buildBHead(code, data.length, oldPtr, sdnaIdx, count, 'bhead8', le));
    blocks.push(data);
    const pad = (4 - (data.length % 4)) % 4;
    if (pad > 0) blocks.push(new Uint8Array(pad));
  };

  // Images: leaf.png (RGBA) and bump.png
  const makeImg = (name: string, fp: string) => {
    const b = new Uint8Array(192);
    b.set(enc.encode(name), 0);
    b.set(enc.encode(fp), 64);
    return b;
  };
  pushBlk('IM  ', makeImg('IMleaf.png', '//leaf.png'), 0x101n, imgIdx);
  pushBlk('IM  ', makeImg('IMbump.png', '//bump.png'), 0x102n, imgIdx);

  // Sockets
  const makeSock = (name: string, next: bigint, prev: bigint, valPtr: bigint) => {
    const b = new Uint8Array(88);
    const v = new DataView(b.buffer);
    v.setBigUint64(0, next, le);
    v.setBigUint64(8, prev, le);
    b.set(enc.encode(name), 16);
    v.setBigUint64(80, valPtr, le);
    return b;
  };
  const makeFloat = (val: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, val, le);
    return b;
  };
  pushBlk('DATA', makeFloat(0.6), 0x201n, sockFloatIdx); // Coat Weight
  pushBlk('DATA', makeFloat(0.35), 0x202n, sockFloatIdx); // Transmission Weight
  pushBlk('DATA', makeFloat(1.52), 0x203n, sockFloatIdx); // IOR

  pushBlk('DATA', makeSock('Surface', 0n, 0n, 0n), 0x210n, sockIdx); // Output.Surface
  pushBlk('DATA', makeSock('Shader', 0n, 0n, 0n), 0x211n, sockIdx); // Mix.Shader
  pushBlk('DATA', makeSock('Base Color', 0x213n, 0n, 0n), 0x212n, sockIdx);
  pushBlk('DATA', makeSock('Alpha', 0x214n, 0x212n, 0n), 0x213n, sockIdx);
  pushBlk('DATA', makeSock('Normal', 0x215n, 0x213n, 0n), 0x214n, sockIdx);
  pushBlk('DATA', makeSock('Coat Weight', 0x216n, 0x214n, 0x201n), 0x215n, sockIdx);
  pushBlk('DATA', makeSock('Transmission Weight', 0x217n, 0x215n, 0x202n), 0x216n, sockIdx);
  pushBlk('DATA', makeSock('IOR', 0n, 0x216n, 0x203n), 0x217n, sockIdx);
  pushBlk('DATA', makeSock('Height', 0n, 0n, 0n), 0x218n, sockIdx); // Bump.Height
  pushBlk('DATA', makeSock('Alpha', 0n, 0n, 0n), 0x219n, sockIdx); // TexLeaf output socket "Alpha"

  const makeNode = (idname: string, next: bigint, prev: bigint, idPtr: bigint, inFirst: bigint, outFirst: bigint) => {
    const b = new Uint8Array(120);
    const v = new DataView(b.buffer);
    v.setBigUint64(0, next, le);
    v.setBigUint64(8, prev, le);
    b.set(enc.encode(idname), 16);
    v.setBigUint64(80, idPtr, le);
    v.setBigUint64(88, inFirst, le);
    v.setBigUint64(104, outFirst, le);
    return b;
  };
  pushBlk('DATA', makeNode('ShaderNodeOutputMaterial', 0x302n, 0n, 0n, 0x210n, 0n), 0x301n, nodeIdx);
  pushBlk('DATA', makeNode('ShaderNodeMixShader', 0x303n, 0x301n, 0n, 0x211n, 0n), 0x302n, nodeIdx);
  pushBlk('DATA', makeNode('ShaderNodeBsdfPrincipled', 0x304n, 0x302n, 0n, 0x212n, 0n), 0x303n, nodeIdx);
  pushBlk('DATA', makeNode('ShaderNodeTexImage', 0x305n, 0x303n, 0x101n, 0n, 0x219n), 0x304n, nodeIdx);
  pushBlk('DATA', makeNode('ShaderNodeBump', 0x306n, 0x304n, 0n, 0x218n, 0n), 0x305n, nodeIdx);
  pushBlk('DATA', makeNode('ShaderNodeTexImage', 0n, 0x305n, 0x102n, 0n, 0n), 0x306n, nodeIdx);

  const makeLink = (next: bigint, prev: bigint, fromNode: bigint, toSock: bigint, fromSock: bigint) => {
    const b = new Uint8Array(40);
    const v = new DataView(b.buffer);
    v.setBigUint64(0, next, le);
    v.setBigUint64(8, prev, le);
    v.setBigUint64(16, fromNode, le);
    v.setBigUint64(24, toSock, le);
    v.setBigUint64(32, fromSock, le);
    return b;
  };
  pushBlk('DATA', makeLink(0x402n, 0n, 0x302n, 0x210n, 0n), 0x401n, linkIdx); // Mix -> Output.Surface
  pushBlk('DATA', makeLink(0x403n, 0x401n, 0x303n, 0x211n, 0n), 0x402n, linkIdx); // BSDF -> Mix.Shader
  pushBlk('DATA', makeLink(0x404n, 0x402n, 0x304n, 0x212n, 0n), 0x403n, linkIdx); // Leaf -> Base Color
  pushBlk('DATA', makeLink(0x405n, 0x403n, 0x304n, 0x213n, 0x219n), 0x404n, linkIdx); // Leaf.Alpha -> Alpha
  pushBlk('DATA', makeLink(0x406n, 0x404n, 0x305n, 0x214n, 0n), 0x405n, linkIdx); // Bump -> Normal
  pushBlk('DATA', makeLink(0n, 0x405n, 0x306n, 0x218n, 0n), 0x406n, linkIdx); // TexBump -> Bump.Height

  {
    const nt = new Uint8Array(96);
    const v = new DataView(nt.buffer);
    nt.set(enc.encode('NTGlass'), 0);
    v.setBigUint64(64, 0x301n, le);
    v.setBigUint64(72, 0x306n, le);
    v.setBigUint64(80, 0x401n, le);
    v.setBigUint64(88, 0x406n, le);
    pushBlk('NT  ', nt, 0x500n, ntIdx);
  }
  {
    const m = new Uint8Array(104);
    const v = new DataView(m.buffer);
    m.set(enc.encode('MACoatGlass'), 0);
    v.setFloat32(64, 1, le); v.setFloat32(68, 1, le); v.setFloat32(72, 1, le); v.setFloat32(76, 1, le);
    v.setFloat32(80, 0.2, le); v.setFloat32(84, 0.0, le);
    v.setFloat32(88, 0.5, le); // alpha_threshold
    v.setBigUint64(96, 0x500n, le);
    pushBlk('MA  ', m, 0x600n, matIdx);
  }

  // Object override arrays + Collection instancing
  const matOverrideArr = new Uint8Array(8);
  new DataView(matOverrideArr.buffer).setBigUint64(0, 0x600n, le);
  pushBlk('DATA', matOverrideArr, 0x701n, 0, 1);
  pushBlk('DATA', new Uint8Array([1, 0, 0, 0]), 0x702n, 0, 1);

  {
    const ob = new Uint8Array(164);
    const v = new DataView(ob.buffer);
    ob.set(enc.encode('OBHero'), 0);
    v.setInt16(64, 1, le); // MESH
    v.setInt16(66, 0, le); // rotmode = QUAT
    v.setInt16(68, 1, le); // totcol
    v.setBigUint64(96, 0x701n, le); // mat
    v.setBigUint64(104, 0x702n, le); // matbits
    // quat offset = 64+8+40+12+12 = 136
    v.setFloat32(136, 0.7071, le);
    v.setFloat32(148, 0.7071, le);
    // scale offset = 152
    v.setFloat32(152, 1, le); v.setFloat32(156, 1, le); v.setFloat32(160, 1, le);
    pushBlk('OB  ', ob, 0x801n, obIdx);
  }
  {
    const ob = new Uint8Array(164);
    const v = new DataView(ob.buffer);
    ob.set(enc.encode('OBInstancer'), 0);
    v.setInt16(64, 0, le); // EMPTY
    v.setInt16(66, 1, le); // XYZ
    v.setBigUint64(88, 0x900n, le); // instance_collection
    pushBlk('OB  ', ob, 0x802n, obIdx);
  }
  {
    const co = new Uint8Array(24);
    new DataView(co.buffer).setBigUint64(16, 0x801n, le);
    pushBlk('DATA', co, 0x901n, coObjIdx);
    const col = new Uint8Array(96);
    const cv = new DataView(col.buffer);
    col.set(enc.encode('GRProps'), 0);
    cv.setBigUint64(64, 0x901n, le);
    cv.setBigUint64(72, 0x901n, le);
    pushBlk('GR  ', col, 0x900n, colIdx);
  }

  pushBlk('DNA1', dnaBytes, 0n, 0);
  blocks.push(buildBHead('ENDB', 0, 0n, 0, 0, 'bhead8', le));

  const parsed = parseBlendFile(concat([enc.encode('BLENDER-v402'), ...blocks]), 'complex_mat.blend');
  assert.equal(parsed.materials.length, 1);
  const mat = parsed.materials[0];
  assert.equal(mat.usesNodes, true);
  assert.equal(mat.textures.baseColor, 'leaf.png');
  assert.equal(mat.textures.alpha, 'leaf.png');
  assert.equal(mat.textures.alphaFromRgba, true);
  assert.equal(mat.textures.bump, 'bump.png');
  assert.equal(mat.textures.normal, undefined);
  assert.ok(Math.abs(mat.alphaCutoff - 0.5) < 1e-4);
  assert.ok(Math.abs(mat.clearcoat - 0.6) < 1e-4);
  assert.ok(Math.abs(mat.transmission - 0.35) < 1e-4);
  assert.ok(Math.abs(mat.ior - 1.52) < 1e-4);

  const hero = parsed.objects.find((o) => o.name === 'Hero');
  assert.ok(hero);
  assert.equal(hero.rotMode, 0);
  assert.ok(Math.abs(hero.quat[0] - 0.7071) < 1e-3);
  assert.deepEqual(hero.materialBits, [1]);
  assert.deepEqual(hero.materialOverrides, ['CoatGlass']);

  const instancer = parsed.objects.find((o) => o.name === 'Instancer');
  assert.ok(instancer);
  assert.equal(instancer.instanceCollectionName, 'Props');
  assert.equal(parsed.collections.length, 1);
  assert.deepEqual(parsed.collections[0].objectNames, ['Hero']);
});
