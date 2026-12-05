// WEB: a plain <input type=file accept=video/*>; `capture` opens the camera recorder on phones (iPhone Safari:
// "Take Video"). The input is clicked synchronously inside the button's press handler (browsers only open file
// pickers from a user gesture). The poster is the first frame drawn to a canvas.
import { POSTER_MAX_BYTES } from '@/lib/video/policy';
import type { PickedVideo, PickResult } from './pickVideo';

export type { PickedVideo, PickResult };

export function pickVideo(from: 'camera' | 'library'): Promise<PickResult> {
  if (typeof document === 'undefined') return Promise.resolve({ kind: 'canceled' });
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'video/mp4,video/quicktime,video/*';
  if (from === 'camera') input.setAttribute('capture', 'environment');
  input.style.position = 'fixed';
  input.style.left = '-1000px';
  input.style.opacity = '0';
  document.body.appendChild(input);
  const p = new Promise<PickResult>((resolve) => {
    const done = (r: PickResult) => {
      input.remove();
      resolve(r);
    };
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f) return done({ kind: 'canceled' });
      done({
        kind: 'picked',
        video: {
          uri: URL.createObjectURL(f),
          mime: f.type || null,
          sizeBytes: f.size,
          durationMs: null,
          width: null,
          height: null,
          name: f.name || 'video.mp4',
          type: f.type.startsWith('video/') ? 'video' : f.type.startsWith('image/') ? 'image' : null,
        },
      });
    });
    input.addEventListener('cancel', () => done({ kind: 'canceled' }));
  });
  input.click();
  return p;
}

function once(el: HTMLElement, ev: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      el.removeEventListener(ev, on);
      resolve(false);
    }, ms);
    const on = () => {
      clearTimeout(t);
      resolve(true);
    };
    el.addEventListener(ev, on, { once: true });
  });
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality));
}

/**
 * First frame of a picked video as a small JPEG (9:16, center-cropped, <= POSTER_MAX_BYTES) plus its duration.
 * null when the browser cannot decode the file (the post still works, without a poster).
 */
export async function videoPoster(uri: string): Promise<{ jpeg: Uint8Array; uri: string; durationMs: number | null } | null> {
  if (typeof document === 'undefined') return null;
  const v = document.createElement('video');
  v.muted = true;
  v.setAttribute('muted', '');
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.preload = 'auto';
  v.src = uri;
  try {
    v.load();
    if (!(await once(v, 'loadeddata', 8000))) return null;
    const durationMs = Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : null;
    // iOS decodes a frame only after playback started once
    try {
      await v.play();
      v.pause();
    } catch {
      // fine: desktop browsers draw the loaded frame anyway
    }
    v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
    await once(v, 'seeked', 3000);
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh) return null;
    for (const [w, q] of [
      [360, 0.78],
      [300, 0.68],
      [240, 0.6],
    ] as const) {
      const h = Math.round((w * 16) / 9);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      // cover: crop the source to 9:16 around its center
      const scale = Math.max(w / vw, h / vh);
      const sw = w / scale;
      const sh = h / scale;
      ctx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
      const blob = await toJpeg(canvas, q);
      if (!blob) return null;
      if (blob.size <= POSTER_MAX_BYTES) {
        const jpeg = new Uint8Array(await blob.arrayBuffer());
        return { jpeg, uri: URL.createObjectURL(blob), durationMs };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    v.pause();
    v.removeAttribute('src');
    v.load();
  }
}
