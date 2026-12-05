// Native: read a picked file (file:// or content:// URI) with a size bound before loading it into memory.
import { File } from 'expo-file-system';

export async function readPickedFile(uri: string, maxBytes: number): Promise<Uint8Array> {
  const f = new File(uri);
  if (f.size > maxBytes) throw new Error('TOO_BIG');
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (bytes.length > maxBytes) throw new Error('TOO_BIG');
  return bytes;
}
