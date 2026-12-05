// Media lifecycle: sanitize -> hash -> AI check -> store -> metadata; link to on-chain posts;
// delete after a "removed" moderation outcome; garbage-collect uploads never used by a post.
import { verifyVideoMetaSig } from '@ste/core';
import { ApiError, badRequest } from '../errors.js';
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
  /** the uploader's signature over (contentHash, caption, posterSha256): required with a caption or a poster */
  sig?: string;
}

/** true when a committed post already uses the file (checked against the chain itself, not a lagging index) */
export type PostedCheck = (contentHash: string) => Promise<boolean>;

export type LinkResult = 'linked' | 'missing' | 'size_mismatch' | 'type_mismatch';

export class MediaService {
  constructor(
    private readonly db: Db,
    readonly store: MediaStore,
    private readonly moderation: ModerationProvider,
    private readonly config: Pick<ServerConfig, 'limits' | 'unreferencedTtlMs'>,
    private readonly now: () => number,
  ) {}

  private postedCheck: PostedCheck | null = null;

  /** wired by the server to the oracle's catch-up scan of the chain */
  setPostedCheck(check: PostedCheck): void {
    this.postedCheck = check;
  }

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
      ...(processed.durationMs !== undefined ? { durationMs: processed.durationMs } : {}),
    };
    this.db.media.set(contentHash, meta);
    this.db.changed();
    return meta;
  }

  /**
   * Caption / poster of a video, set by its uploader, signed (the caption and the poster are one description, set
   * together), and only until a post uses the file: what voters saw can never be swapped or added afterwards.
   * Whether a post uses the file is asked of the chain at this moment (the oracle catches up to the tip first), so
   * there is no window between a post landing and the oracle linking it. The caption goes through the same moderation
   * as text uploads and the poster through the image moderation: a flagged description flags the file, so the oracle
   * flags its post. The duration is read from the file at upload; a client's value only fills it for older records.
   * An empty request changes nothing.
   */
  async setVideoMeta(contentHash: string, uploader: string, input: VideoMetaInput, uploaderPubKey?: string): Promise<MediaMeta> {
    const meta = this.db.media.get(contentHash);
    if (meta === undefined || meta.removed) throw new ApiError('NOT_FOUND', 'media not found');
    if (meta.uploadedBy !== uploader) throw new ApiError('FORBIDDEN', 'only the uploader can describe this file');
    if (meta.mediaType !== 'video') throw new ApiError('BAD_REQUEST', 'only videos carry a caption, poster and duration');
    const describes = input.caption !== undefined || input.poster !== undefined;
    if (!describes && input.durationMs === undefined) return meta;
    if (meta.posts.length > 0 || (this.postedCheck !== null && (await this.postedCheck(contentHash)))) {
      throw new ApiError('CONFLICT', 'the file is already used by a post; its description is final');
    }
    const durationMs = input.durationMs === undefined ? undefined : checkDurationMs(input.durationMs);
    if (meta.durationMs === undefined && durationMs !== undefined) meta.durationMs = durationMs;
    if (describes) {
      const caption = input.caption === undefined ? '' : cleanCaption(input.caption);
      const poster = input.poster === undefined ? undefined : await processPoster(input.poster);
      const posterSha256 = poster === undefined ? '' : sha256Hex(poster);
      if (input.sig === undefined || uploaderPubKey === undefined) throw badRequest('a caption or poster must be signed by the uploader', 'sig');
      if (!verifyVideoMetaSig({ contentHash, caption, posterSha256 }, input.sig, uploaderPubKey)) {
        throw badRequest('sig does not match the caption and poster', 'sig');
      }
      const same = meta.metaSig !== undefined && (meta.caption ?? '') === caption && (meta.posterHash ?? '') === posterSha256;
      if (!same) {
        // until a post uses the file the uploader may describe it again (a retried publish with an edited caption);
        // a moderation verdict is never lowered by it
        if (caption !== '') {
          const bytes = new TextEncoder().encode(caption);
          const verdict = await this.moderation.check({ mediaType: 'text', mime: 'text/plain', bytes, contentHash: sha256Hex(bytes), text: caption });
          if (verdict.score > meta.moderation.score) meta.moderation = verdict;
          meta.caption = caption;
        } else delete meta.caption;
        const oldPoster = meta.posterHash;
        if (poster !== undefined) {
          // the poster is what the feed and every grid show first: it is moderated like an image upload
          const verdict = await this.moderation.check({ mediaType: 'image', mime: 'image/jpeg', bytes: poster, contentHash: posterSha256 });
          if (verdict.score > meta.moderation.score) meta.moderation = verdict;
          meta.posterHash = await this.store.put(poster);
        } else delete meta.posterHash;
        if (oldPoster !== undefined && oldPoster !== meta.posterHash) await this.deletePoster(oldPoster, contentHash);
        meta.metaSig = { pubKey: uploaderPubKey, sig: input.sig };
      }
    }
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
