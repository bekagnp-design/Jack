// Media lifecycle: sanitize -> hash -> AI check -> store -> metadata; link to on-chain posts;
// delete after a "removed" moderation outcome; garbage-collect uploads never used by a post.
import { ApiError } from '../errors.js';
import type { AcceptedMime, ServerConfig } from '../config.js';
import type { Db, MediaMeta } from '../db.js';
import type { ModerationProvider } from '../moderation/provider.js';
import { processUpload } from './process.js';
import { sha256Hex, type MediaStore } from './store.js';

export type LinkResult = 'linked' | 'missing' | 'size_mismatch' | 'type_mismatch';

export class MediaService {
  constructor(
    private readonly db: Db,
    readonly store: MediaStore,
    private readonly moderation: ModerationProvider,
    private readonly config: Pick<ServerConfig, 'limits' | 'unreferencedTtlMs'>,
    private readonly now: () => number,
  ) {}

  async upload(raw: Uint8Array, mime: AcceptedMime, uploader: string): Promise<MediaMeta> {
    const processed = await processUpload(raw, mime, this.config.limits);
    const contentHash = sha256Hex(processed.bytes);
    const existing = this.db.media.get(contentHash);
    if (existing?.removed === true) {
      throw new ApiError('FORBIDDEN', 'this file was removed by a moderation decision', { contentHash });
    }
    if (existing !== undefined && (await this.store.has(contentHash))) return existing;

    const verdict = await this.moderation.check({
      mediaType: processed.mediaType,
      mime: processed.mime,
      bytes: processed.bytes,
      contentHash,
      ...(processed.text !== undefined ? { text: processed.text } : {}),
    });
    const stored = await this.store.put(processed.bytes);
    if (stored !== contentHash) throw new Error('media store returned a different hash');
    const meta: MediaMeta = {
      contentHash,
      size: processed.bytes.length,
      mediaType: processed.mediaType,
      mime: processed.mime,
      uploadedBy: uploader,
      createdAtMs: this.now(),
      moderation: verdict,
      posts: existing?.posts ?? [],
      removed: false,
    };
    this.db.media.set(contentHash, meta);
    this.db.changed();
    return meta;
  }

  getMeta(contentHash: string): MediaMeta | undefined {
    return this.db.media.get(contentHash);
  }

  /** bytes + meta, or null when unknown / removed / missing on disk */
  async read(contentHash: string): Promise<{ bytes: Uint8Array; meta: MediaMeta } | null> {
    const meta = this.db.media.get(contentHash);
    if (meta === undefined || meta.removed) return null;
    const bytes = await this.store.get(contentHash);
    if (bytes === null) return null;
    return { bytes, meta };
  }

  /** Called by the chain watcher for every on-chain post with a `srv:` mediaRef. */
  linkPost(contentHash: string, postId: string, size: number, mediaType: string): LinkResult {
    const meta = this.db.media.get(contentHash);
    if (meta === undefined) return 'missing';
    if (!meta.posts.includes(postId)) {
      meta.posts.push(postId);
      this.db.changed();
    }
    if (meta.size !== size) return 'size_mismatch';
    if (meta.mediaType !== mediaType) return 'type_mismatch';
    return 'linked';
  }

  /** Delete the bytes after a "removed" outcome; metadata stays (tombstone blocks re-upload). */
  async remove(contentHash: string): Promise<void> {
    const meta = this.db.media.get(contentHash);
    await this.store.delete(contentHash);
    if (meta !== undefined) {
      meta.removed = true;
      this.db.changed();
    }
  }

  /** Delete uploads that no post referenced within unreferencedTtlMs. Returns how many. */
  async gcUnreferenced(): Promise<number> {
    const cutoff = this.now() - this.config.unreferencedTtlMs;
    let n = 0;
    for (const [h, meta] of this.db.media) {
      if (meta.posts.length === 0 && !meta.removed && meta.createdAtMs <= cutoff) {
        await this.store.delete(h);
        this.db.media.delete(h);
        n++;
      }
    }
    if (n > 0) this.db.changed();
    return n;
  }
}
