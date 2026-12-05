// Low-level crash-safe file helpers: framed records (magic | length | crc32 | payload),
// fsync'd appends and atomic replace (write temp, fsync, rename, fsync directory).
import { closeSync, fsyncSync, openSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { crc32 } from 'node:zlib';

export const FRAME_HEADER_BYTES = 12;
/** hard cap of one record / snapshot payload */
export const MAX_FRAME_BYTES = 256 * 1024 * 1024;

export function frame(magic: number, payload: Uint8Array): Uint8Array {
  if (payload.length > MAX_FRAME_BYTES) throw new Error('record too large');
  const out = new Uint8Array(FRAME_HEADER_BYTES + payload.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, magic);
  dv.setUint32(4, payload.length);
  dv.setUint32(8, crc32(payload));
  out.set(payload, FRAME_HEADER_BYTES);
  return out;
}

export interface FrameHeader {
  magic: number;
  length: number;
  crc: number;
}

export function readFrameHeader(buf: Uint8Array): FrameHeader {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return { magic: dv.getUint32(0), length: dv.getUint32(4), crc: dv.getUint32(8) };
}

export function checkCrc(payload: Uint8Array, crc: number): boolean {
  return crc32(payload) === crc;
}

/** Write all bytes at the current file position. */
export function writeAll(fd: number, data: Uint8Array): void {
  let off = 0;
  while (off < data.length) off += writeSync(fd, data, off, data.length - off);
}

export function fsyncDir(dir: string): void {
  try {
    const fd = openSync(dir, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* some platforms cannot fsync a directory; the rename is still atomic */
  }
}

/** Atomically replace `path` with `data` (temp file + fsync + rename + directory fsync). */
export function writeFileAtomic(path: string, data: Uint8Array | string, mode = 0o600): void {
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w', mode);
  try {
    writeAll(fd, typeof data === 'string' ? new TextEncoder().encode(data) : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  fsyncDir(dirname(path));
}
