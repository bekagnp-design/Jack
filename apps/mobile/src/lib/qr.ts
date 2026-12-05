// QR matrix -> one SVG path of the dark modules (pure, unit tested). Uses qrcode's matrix encoder only.
import { create } from 'qrcode';

export function qrPath(text: string): { size: number; d: string; dark: number } {
  const qr = create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  let d = '';
  let dark = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.modules.get(y, x)) {
        d += `M${x} ${y}h1v1h-1z`;
        dark++;
      }
    }
  }
  return { size: n, d, dark };
}

/** Payment URI shown in the QR (address only; amount is chosen by the sender). */
export function receiveUri(address: string): string {
  return 'ste:' + address;
}
