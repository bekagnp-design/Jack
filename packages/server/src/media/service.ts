// Media lifecycle: sanitize -> hash -> AI check -> store -> metadata; link to on-chain posts;
// delete after a "removed" moderation outcome; garbage-collect uploads never used by a post.
import { ApiError } from '../errors.js';
import type { AcceptedMime, ServerConfig } from '../config.js';
import type { Db, MediaMeta } from '../db.js';
import type { ModerationProvider } from '../moderation/provider.js';
import { checkDurationMs, cleanCaption, processPoster } from './caption.js';
import { processUpload } from './process.js';
import { sha256Hex, type MediaStore } from './store.js';

export interface VideoMetaInput {
  caption?: string;
  durationMs?: number;
  /** raw JPEG bytes (decoded from base64) */
  poster?: Uint8Array;
}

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

  /**
   * Caption / poster / duration of a video, set by its uploader. Write-once: before any post references the file
   * (the caption a voter saw can never be swapped afterwards), and a value already set cannot change (sending the
   * same values again is fine). The caption goes through the same moderation as text uploads: a flagged caption
   * flags the file, so the oracle flags its post.
   */
  async setVideoMeta(contentHash: string, uploader: string, input: VideoMetaInput): Promise<MediaMeta> {
    const meta = this.db.media.get(contentHash);
    if (meta === undefined || meta.removed) throw new ApiError('NOT_FOUND', 'media not found');
    if (meta.uploadedBy !== uploader) throw new ApiError('FORBIDDEN', 'only the uploader can describe this file');
    if (meta.mediaType !== 'video') throw new ApiError('BAD_REQUEST', 'only videos carry a caption, poster and duration');
    if (meta.posts.length > 0) throw new ApiError('CONFLICT', 'the file is already used by a post; its description is final');
    const caption = input.caption === undefined ? undefined : cleanCaption(input.caption);
    const durationMs = input.durationMs === undefined ? undefined : checkDurationMs(input.durationMs);
    if (caption !== undefined && caption !== '' && meta.caption !== undefined && meta.caption !== caption) {
      throw new ApiError('CONFLICT', 'caption already set');
    }
    if (durationMs !== undefined && meta.durationMs !== undefined && meta.durationMs !== durationMs) {
      throw new ApiError('CONFLICT', 'duration already set');
    }
    const poster = input.poster === undefined || meta.posterHash !== undefined ? undefined : await processPoster(input.poster);
    if (caption !== undefined && caption !== '' && meta.caption === undefined) {
      const bytes = new TextEncoder().encode(caption);
      const verdict = await this.moderation.check({ mediaType: 'text', mime: 'text/plain', bytes, contentHash: sha256Hex(bytes), text: caption });
      if (verdict.score > meta.moderation.score) meta.moderation = verdict;
      meta.caption = caption;
    }
    if (durationMs !== undefined) meta.durationMs = durationMs;
    if (poster !== undefined) meta.posterHash = await this.store.put(poster);
    this.db.changed();
    return meta;
  }

  /** the stored poster JPEG of a video, or null */
  async readPoster(contentHash: string): Promise<Uint8Array | null> {
    const meta = this.db.media.get(contentHash);
    if (meta === undefined || meta.removed || meta.posterHash === undefined) return null;
    return this.store.get(meta.posterHash);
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
      if (meta.posterHash !== undefined) await this.deletePoster(meta.posterHash, contentHash);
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
        if (meta.posterHash !== undefined) await this.deletePoster(meta.posterHash, h);
        this.db.media.delete(h);
        n++;
      }
    }
    if (n > 0) this.db.changed();
    return n;
  }

  /** a poster blob is shared only if two videos had byte-identical first frames: keep it while another uses it */
  private async deletePoster(posterHash: string, owner: string): Promise<void> {
    for (const [h, m] of this.db.media) if (h !== owner && !m.removed && m.posterHash === posterHash) return;
    // never delete a poster that is itself an uploaded file
    if (this.db.media.has(posterHash)) return;
    await this.store.delete(posterHash);
  }
}
