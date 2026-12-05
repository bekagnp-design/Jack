// Append-only block log. One framed record per committed block, appended and fsync'd before the
// node acts on the block. On open the log is scanned; a torn or corrupt tail (crash during a
// write, bit rot) is truncated back to the last complete record.
import { closeSync, existsSync, fstatSync, fsyncSync, ftruncateSync, openSync, readSync, writeSync } from 'node:fs';
import { checkCrc, frame, FRAME_HEADER_BYTES, MAX_FRAME_BYTES, readFrameHeader } from './files.js';

export const BLOCK_RECORD_MAGIC = 0x53544542; // 'STEB'

export interface BlockLogScan {
  /** payload of every complete record, in order */
  payloads: Uint8Array[];
  /** file offset of every record */
  offsets: number[];
  /** bytes removed from a torn/corrupt tail (0 = clean) */
  truncatedBytes: number;
  truncateReason: string | null;
}

export class BlockLog {
  private fd: number;
  private size: number;
  private closed = false;

  private constructor(
    readonly path: string,
    fd: number,
    size: number,
  ) {
    this.fd = fd;
    this.size = size;
  }

  /**
   * Open (or create) the log, scan it and truncate any invalid tail. `validate` may reject a
   * payload (e.g. undecodable or not the next height); the log is truncated at that record.
   */
  static open(path: string, validate?: (payload: Uint8Array, index: number) => string | null): { log: BlockLog; scan: BlockLogScan } {
    const fd = openSync(path, existsSync(path) ? 'r+' : 'w+', 0o600);
    const fileSize = fstatSync(fd).size;
    const payloads: Uint8Array[] = [];
    const offsets: number[] = [];
    let pos = 0;
    let reason: string | null = null;
    const header = new Uint8Array(FRAME_HEADER_BYTES);
    while (pos < fileSize) {
      if (fileSize - pos < FRAME_HEADER_BYTES) {
        reason = 'torn record header';
        break;
      }
      readExact(fd, header, pos);
      const h = readFrameHeader(header);
      if (h.magic !== BLOCK_RECORD_MAGIC) {
        reason = 'bad record magic';
        break;
      }
      if (h.length > MAX_FRAME_BYTES || pos + FRAME_HEADER_BYTES + h.length > fileSize) {
        reason = 'torn record payload';
        break;
      }
      const payload = new Uint8Array(h.length);
      readExact(fd, payload, pos + FRAME_HEADER_BYTES);
      if (!checkCrc(payload, h.crc)) {
        reason = 'record checksum mismatch';
        break;
      }
      const bad = validate ? validate(payload, payloads.length) : null;
      if (bad) {
        reason = `invalid record: ${bad}`;
        break;
      }
      payloads.push(payload);
      offsets.push(pos);
      pos += FRAME_HEADER_BYTES + h.length;
    }
    const truncatedBytes = fileSize - pos;
    if (truncatedBytes > 0) {
      ftruncateSync(fd, pos);
      fsyncSync(fd);
    }
    return { log: new BlockLog(path, fd, pos), scan: { payloads, offsets, truncatedBytes, truncateReason: reason } };
  }

  /** Append one record and fsync. Returns the record's offset. */
  append(payload: Uint8Array): number {
    if (this.closed) throw new Error('block log is closed');
    const rec = frame(BLOCK_RECORD_MAGIC, payload);
    const offset = this.size;
    // positioned write at the end: never overwrites earlier records
    let off = 0;
    while (off < rec.length) {
      off += writeAtPosition(this.fd, rec, off, offset + off);
    }
    fsyncSync(this.fd);
    this.size += rec.length;
    return offset;
  }

  /** Read the payload of the record at `offset` (verifies the checksum). */
  read(offset: number): Uint8Array {
    const header = new Uint8Array(FRAME_HEADER_BYTES);
    readExact(this.fd, header, offset);
    const h = readFrameHeader(header);
    if (h.magic !== BLOCK_RECORD_MAGIC || h.length > MAX_FRAME_BYTES) throw new Error(`bad record at ${offset}`);
    const payload = new Uint8Array(h.length);
    readExact(this.fd, payload, offset + FRAME_HEADER_BYTES);
    if (!checkCrc(payload, h.crc)) throw new Error(`checksum mismatch at ${offset}`);
    return payload;
  }

  get bytes(): number {
    return this.size;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    closeSync(this.fd);
  }
}

function writeAtPosition(fd: number, buf: Uint8Array, off: number, position: number): number {
  return writeSync(fd, buf, off, buf.length - off, position);
}

function readExact(fd: number, buf: Uint8Array, position: number): void {
  let off = 0;
  while (off < buf.length) {
    const n = readSync(fd, buf, off, buf.length - off, position + off);
    if (n === 0) throw new Error('unexpected end of file');
    off += n;
  }
}
