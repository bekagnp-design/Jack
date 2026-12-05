// Media storage behind an interface so IPFS (or S3) can replace the local disk later.
// Keys are the SHA-256 hex of the stored bytes (content addressing): a store never accepts bytes
// under a key that is not their hash, and the disk store re-checks the hash on read.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface MediaStore {
  readonly kind: string;
  /** store bytes under their SHA-256; returns the hash */
  put(bytes: Uint8Array): Promise<string>;
  /** null if missing (or corrupted) */
  get(contentHash: string): Promise<Uint8Array | null>;
  has(contentHash: string): Promise<boolean>;
  delete(contentHash: string): Promise<void>;
}

const HEX64 = /^[0-9a-f]{64}$/;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertHash(h: string): void {
  if (!HEX64.test(h)) throw new Error('invalid content hash');
}

/** Files at <root>/<aa>/<bb>/<hash>; written to a temp file then renamed (atomic). */
export class LocalDiskMediaStore implements MediaStore {
  readonly kind = 'local-disk';
  constructor(
    private readonly root: string,
    private readonly onCorrupt: (hash: string) => void = () => {},
  ) {}

  private pathOf(h: string): string {
    assertHash(h);
    return join(this.root, h.slice(0, 2), h.slice(2, 4), h);
  }

  async put(bytes: Uint8Array): Promise<string> {
    const h = sha256Hex(bytes);
    const p = this.pathOf(h);
    if (await this.has(h)) return h;
    await mkdir(join(this.root, h.slice(0, 2), h.slice(2, 4)), { recursive: true });
    const tmp = `${p}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, bytes, { mode: 0o644 });
    await rename(tmp, p);
    return h;
  }

  async get(h: string): Promise<Uint8Array | null> {
    const path = this.pathOf(h);
    let bytes: Buffer;
    try {
      bytes = await readFile(path);
    } catch {
      return null;
    }
    if (sha256Hex(bytes) !== h) {
      this.onCorrupt(h);
      return null;
    }
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  async has(h: string): Promise<boolean> {
    try {
      return (await stat(this.pathOf(h))).isFile();
    } catch {
      return false;
    }
  }

  async delete(h: string): Promise<void> {
    await rm(this.pathOf(h), { force: true });
  }
}

/** In-memory store (tests, `--sim` demo). */
export class MemoryMediaStore implements MediaStore {
  readonly kind = 'memory';
  private readonly files = new Map<string, Uint8Array>();

  async put(bytes: Uint8Array): Promise<string> {
    const h = sha256Hex(bytes);
    this.files.set(h, bytes.slice());
    return h;
  }
  async get(h: string): Promise<Uint8Array | null> {
    assertHash(h);
    return this.files.get(h)?.slice() ?? null;
  }
  async has(h: string): Promise<boolean> {
    assertHash(h);
    return this.files.has(h);
  }
  async delete(h: string): Promise<void> {
    this.files.delete(h);
  }
}

/**
 * IPFS adapter: STUB. Planned: pin via an IPFS HTTP API (kubo `/api/v0/add?cid-version=1&raw-leaves=true`),
 * mediaRef `ipfs:<cid>`, and keep the SHA-256 contentHash on chain (the CID's multihash for raw leaves of
 * small files is the same SHA-256). Not wired in v0.1.
 */
export class IpfsMediaStore implements MediaStore {
  readonly kind = 'ipfs';
  constructor(readonly apiUrl: string) {}
  async put(_bytes: Uint8Array): Promise<string> {
    throw new Error('IpfsMediaStore is not implemented in v0.1');
  }
  async get(_h: string): Promise<Uint8Array | null> {
    throw new Error('IpfsMediaStore is not implemented in v0.1');
  }
  async has(_h: string): Promise<boolean> {
    throw new Error('IpfsMediaStore is not implemented in v0.1');
  }
  async delete(_h: string): Promise<void> {
    throw new Error('IpfsMediaStore is not implemented in v0.1');
  }
}
