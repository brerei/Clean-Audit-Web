import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { loadSafeZip, readZipEntry, ZIP_LIMITS } from './safe-zip';

const decoder = new TextDecoder();
function replaceZipName(bytes: Uint8Array, from: string, to: string): Uint8Array {
  const output = bytes.slice();
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const fromBytes = new TextEncoder().encode(from);
  const toBytes = new TextEncoder().encode(to);
  if (fromBytes.length !== toBytes.length) throw new Error('Replacement names must have equal byte lengths');
  let replaced = 0;
  for (let offset = 0; offset + 46 <= output.length; offset++) {
    const signature = view.getUint32(offset, true);
    if (signature !== 0x04034b50 && signature !== 0x02014b50) continue;
    const local = signature === 0x04034b50;
    const nameLength = view.getUint16(offset + (local ? 26 : 28), true);
    const nameOffset = offset + (local ? 30 : 46);
    if (nameLength === fromBytes.length && decoder.decode(output.subarray(nameOffset, nameOffset + nameLength)) === from) {
      output.set(toBytes, nameOffset);
      replaced++;
    }
  }
  if (replaced !== 2) throw new Error('Expected to replace local and central ZIP names');
  return output;
}
function underreportUncompressedSize(bytes: Uint8Array, name: string): Uint8Array {
  const output = bytes.slice();
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  let replaced = 0;
  for (let offset = 0; offset + 46 <= output.length; offset++) {
    const signature = view.getUint32(offset, true);
    if (signature !== 0x04034b50 && signature !== 0x02014b50) continue;
    const local = signature === 0x04034b50;
    const nameLength = view.getUint16(offset + (local ? 26 : 28), true);
    const nameOffset = offset + (local ? 30 : 46);
    if (decoder.decode(output.subarray(nameOffset, nameOffset + nameLength)) === name) {
      view.setUint32(offset + (local ? 22 : 24), 1, true);
      replaced++;
    }
  }
  if (replaced !== 2) throw new Error('Expected local and central uncompressed sizes');
  return output;
}

async function archive(photo?: Uint8Array): Promise<Blob> {
  const zip = new JSZip();
  zip.file('manifest.json', '{}');
  if (photo) zip.file('photos/aa', photo);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

describe('safe ZIP imports', () => {
  it('rejects malformed archives and unsafe names before loading entries', async () => {
    await expect(loadSafeZip(new Blob(['not a zip']))).rejects.toThrow();
    const zip = await archive(new Uint8Array([1]));
    const bytes = replaceZipName(new Uint8Array(await zip.arrayBuffer()), 'photos/aa', 'photos/..');
    await expect(loadSafeZip(new Blob([bytes]))).rejects.toThrow('unsafe entry name');
  });

  it('rejects entries whose declared expanded size exceeds the photo limit', async () => {
    const zip = await archive(new Uint8Array(ZIP_LIMITS.photoBytes + 1));
    await expect(loadSafeZip(zip)).rejects.toThrow('entry exceeds its size limit');
  });

  it('stops decompression when the actual output exceeds the entry limit', async () => {
    const zip = await archive(new Uint8Array(ZIP_LIMITS.photoBytes + 1));
    const forged = underreportUncompressedSize(new Uint8Array(await zip.arrayBuffer()), 'photos/aa');
    const { zip: parsed } = await loadSafeZip(new Blob([forged]));
    await expect(readZipEntry(parsed.file('photos/aa')!, ZIP_LIMITS.photoBytes)).rejects.toThrow('entry exceeds its size limit');
  });
});
