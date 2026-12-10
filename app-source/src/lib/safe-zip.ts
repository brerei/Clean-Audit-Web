import JSZip from 'jszip';

export const ZIP_LIMITS = {
  archiveBytes: 64 * 1024 * 1024,
  centralDirectoryBytes: 8 * 1024 * 1024,
  entries: 10_000,
  expandedBytes: 128 * 1024 * 1024,
  manifestBytes: 16 * 1024 * 1024,
  photoBytes: 8 * 1024 * 1024,
} as const;

type ArchiveEntry = { name: string; compressedSize: number; uncompressedSize: number };
type StreamableZipObject = JSZip.JSZipObject & {
  internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
};

export async function loadSafeZip(file: Blob): Promise<{ zip: JSZip; entries: Map<string, ArchiveEntry> }> {
  const entries = await preflight(file);
  return { zip: await JSZip.loadAsync(file, { createFolders: false }), entries };
}

export async function readZipEntry(entry: JSZip.JSZipObject, limit: number): Promise<Uint8Array> {
  // JSZip's public async() buffers without a caller-controlled output limit.
  const stream = (entry as StreamableZipObject).internalStream('uint8array');
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let settled = false;
    stream.on('data', (chunk) => {
      if (settled) return;
      size += chunk.byteLength;
      if (size > limit) {
        settled = true;
        stream.pause();
        reject(new Error('ZIP entry exceeds its size limit'));
        return;
      }
      chunks.push(chunk);
    }).on('error', (error) => {
      if (!settled) { settled = true; reject(error); }
    }).on('end', () => {
      if (settled) return;
      const output = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
      settled = true;
      resolve(output);
    });
    stream.resume();
  });
}

async function preflight(file: Blob): Promise<Map<string, ArchiveEntry>> {
  if (file.size < 22 || file.size > ZIP_LIMITS.archiveBytes) throw new Error('ZIP archive size is outside supported limits');
  const tailOffset = Math.max(0, file.size - 22 - 0xffff);
  const tail = new DataView(await file.slice(tailOffset).arrayBuffer());
  let endOffset = -1;
  for (let offset = tail.byteLength - 22; offset >= Math.max(0, tail.byteLength - 22 - 0xffff); offset--) {
    if (tail.getUint32(offset, true) === 0x06054b50 && offset + 22 + tail.getUint16(offset + 20, true) === tail.byteLength) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new Error('ZIP end record is missing or malformed');
  const end = tail.byteOffset + endOffset;
  const disk = tail.getUint16(endOffset + 4, true);
  const directoryDisk = tail.getUint16(endOffset + 6, true);
  const diskEntries = tail.getUint16(endOffset + 8, true);
  const entryCount = tail.getUint16(endOffset + 10, true);
  const directorySize = tail.getUint32(endOffset + 12, true);
  const directoryOffset = tail.getUint32(endOffset + 16, true);
  if (disk || directoryDisk || diskEntries !== entryCount || !entryCount || entryCount > ZIP_LIMITS.entries ||
      entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff ||
      directorySize > ZIP_LIMITS.centralDirectoryBytes || directoryOffset + directorySize !== end) {
    throw new Error('ZIP directory is malformed or outside supported limits');
  }
  const directory = new DataView(await file.slice(directoryOffset, end).arrayBuffer());
  const entries = new Map<string, ArchiveEntry>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let offset = 0;
  let expandedSize = 0;
  for (let index = 0; index < entryCount; index++) {
    if (offset + 46 > directory.byteLength || directory.getUint32(offset, true) !== 0x02014b50) throw new Error('ZIP entry is malformed');
    const flags = directory.getUint16(offset + 8, true);
    const method = directory.getUint16(offset + 10, true);
    const compressedSize = directory.getUint32(offset + 20, true);
    const uncompressedSize = directory.getUint32(offset + 24, true);
    const nameLength = directory.getUint16(offset + 28, true);
    const extraLength = directory.getUint16(offset + 30, true);
    const commentLength = directory.getUint16(offset + 32, true);
    const diskStart = directory.getUint16(offset + 34, true);
    const localOffset = directory.getUint32(offset + 42, true);
    const recordEnd = offset + 46 + nameLength + extraLength + commentLength;
    if (recordEnd > directory.byteLength || flags & 0x41 || (method !== 0 && method !== 8) || diskStart !== 0 ||
        compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff || localOffset >= directoryOffset) {
      throw new Error('ZIP entry uses unsupported or malformed features');
    }
    const name = decoder.decode(new Uint8Array(directory.buffer, directory.byteOffset + offset + 46, nameLength));
    if (entries.has(name) || !safeName(name)) throw new Error('ZIP contains a duplicate or unsafe entry name');
    if (name.endsWith('/') && (compressedSize !== 0 || uncompressedSize !== 0 || method !== 0)) throw new Error('ZIP directory entries must be empty');
    if (name === 'manifest.json' && uncompressedSize > ZIP_LIMITS.manifestBytes ||
        name.startsWith('photos/') && uncompressedSize > ZIP_LIMITS.photoBytes ||
        name === 'settings/organization-logo' && uncompressedSize > ZIP_LIMITS.photoBytes) {
      throw new Error('ZIP entry exceeds its size limit');
    }
    expandedSize += uncompressedSize;
    if (!Number.isSafeInteger(expandedSize) || expandedSize > ZIP_LIMITS.expandedBytes) throw new Error('ZIP expands beyond supported limits');
    entries.set(name, { name, compressedSize, uncompressedSize });
    offset = recordEnd;
  }
  if (offset !== directory.byteLength || !entries.has('manifest.json')) throw new Error('ZIP directory does not match its entries');
  return entries;
}

function safeName(name: string): boolean {
  return name === 'manifest.json' || name === 'settings/organization-logo' ||
    name === 'photos/' || name === 'settings/' ||
    /^photos\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,255}$/.test(name) && !name.split('/').some((part) => part === '.' || part === '..');
}
