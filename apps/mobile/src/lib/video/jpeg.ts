// A poster JPEG as the app stores it: metadata segments (APP1..APP15: EXIF / GPS / XMP / ICC, and COM) removed
// before the first scan, everything else byte for byte. Its SHA-256 is what the uploader signs, and the server stores
// exactly these bytes (it refuses a poster that still carries metadata).

/** null when the bytes are not a JPEG with a readable marker structure */
export function stripJpegMetadata(b: Uint8Array): Uint8Array | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1]!;
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m === 0xda) {
      parts.push(b.subarray(p));
      let n = 0;
      for (const x of parts) n += x.length;
      const out = new Uint8Array(n);
      let o = 0;
      for (const x of parts) {
        out.set(x, o);
        o += x.length;
      }
      return out;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      parts.push(b.subarray(p, p + 2));
      p += 2;
      continue;
    }
    const len = (b[p + 2]! << 8) | b[p + 3]!;
    if (len < 2 || p + 2 + len > b.length) return null;
    if (!((m >= 0xe1 && m <= 0xef) || m === 0xfe)) parts.push(b.subarray(p, p + 2 + len));
    p += 2 + len;
  }
  return null;
}
