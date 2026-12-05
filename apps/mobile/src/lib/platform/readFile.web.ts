// Web: the picker returns a blob:/data: URI; read it with a size bound.
export async function readPickedFile(uri: string, maxBytes: number): Promise<Uint8Array> {
  if (!/^(blob:|data:)/.test(uri)) throw new Error('BAD_URI');
  const blob = await (await fetch(uri)).blob();
  if (blob.size > maxBytes) throw new Error('TOO_BIG');
  return new Uint8Array(await blob.arrayBuffer());
}
