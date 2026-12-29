// SPDX-License-Identifier: AGPL-3.0-only
// Universal browser + Node.js 24 Gzip compression and decompression via Web Streams API.

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function readStreamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

export async function gzipDecompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (!isGzipBytes(bytes)) return bytes;
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(bytes)).then(() => writer.close());
  const readPromise = readStreamBytes(ds.readable);
  const [, result] = await Promise.all([writePromise, readPromise]);
  return result;
}

export async function gzipCompress(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(bytes)).then(() => writer.close());
  const readPromise = readStreamBytes(cs.readable);
  const [, result] = await Promise.all([writePromise, readPromise]);
  return result;
}

export async function decodeMaybeGzipUtf8(bytes: Uint8Array): Promise<string> {
  const raw = isGzipBytes(bytes) ? await gzipDecompress(bytes) : bytes;
  return new TextDecoder('utf-8').decode(raw);
}

export async function encodeGzipUtf8(text: string): Promise<Uint8Array> {
  return gzipCompress(new TextEncoder().encode(text));
}

/** Decodes hex-encoded little-endian IEEE 754 doubles (used in FluidSIM symbol geometry). */
export function decodeHexLittleEndianDoubles(hex: string): number[] {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length < 16 || clean.length % 16 !== 0) return [];
  const byteLen = clean.length / 2;
  const buf = new ArrayBuffer(byteLen);
  const u8 = new Uint8Array(buf);
  for (let i = 0; i < byteLen; i++) {
    u8[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  const view = new DataView(buf);
  const count = byteLen / 8;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push(view.getFloat64(i * 8, true));
  }
  return out;
}

/** Encodes numbers as uppercase hex little-endian IEEE 754 doubles. */
export function encodeHexLittleEndianDoubles(values: number[]): string {
  const buf = new ArrayBuffer(values.length * 8);
  const view = new DataView(buf);
  for (let i = 0; i < values.length; i++) {
    view.setFloat64(i * 8, values[i] ?? 0, true);
  }
  const u8 = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < u8.length; i++) {
    hex += (u8[i] ?? 0).toString(16).padStart(2, '0').toUpperCase();
  }
  return hex;
}
