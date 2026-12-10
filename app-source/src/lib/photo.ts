const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 16_000_000;
const MAX_IMAGE_DIMENSION = 10_000;
const MAX_HEADER_BYTES = 1024 * 1024;
const MAX_NORMALIZED_IMAGE_BYTES = 8 * 1024 * 1024;
export function imageBlob(data: Blob | ArrayBuffer, type: string): Blob {
  return data instanceof Blob ? data : new Blob([data], { type });
}
type Dimensions = { width: number; height: number };

export async function normalizePhoto(file: Blob): Promise<Blob> {
  const { width, height } = await imageDimensions(file);
  validateDimensions(width, height);
  const bitmap = await createImageBitmap(file);
  try {
    validateDimensions(bitmap.width, bitmap.height);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new DOMException('Canvas unavailable', 'OperationError');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const normalized = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new DOMException('Photo encoding failed', 'OperationError')), 'image/jpeg', 0.82);
    });
    if (normalized.size > MAX_NORMALIZED_IMAGE_BYTES) throw new RangeError('Normalized photo exceeds the supported size limit');
    const bytes = new Uint8Array(await normalized.arrayBuffer());
    return new Blob([stripJpegMetadata(bytes)], { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}
// Some encoders retain application/comment segments after canvas re-encoding.
function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new TypeError('Normalized photo is not a JPEG');
  const kept = [bytes.subarray(0, 2)];
  let stripped = false;
  let offset = 2;
  while (offset + 1 < bytes.length) {
    const start = offset;
    if (bytes[offset++] !== 0xff) throw new TypeError('Normalized photo has an invalid JPEG marker');
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda) return stripped ? joinSegments([...kept, bytes.subarray(start)]) : bytes;
    if (marker === 0xd9) return stripped ? joinSegments([...kept, bytes.subarray(start, offset)]) : bytes;
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) {
      kept.push(bytes.subarray(start, offset));
      continue;
    }
    if (offset + 2 > bytes.length) throw new TypeError('Normalized photo has a truncated JPEG segment');
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) throw new TypeError('Normalized photo has an invalid JPEG segment');
    const end = offset + length;
    if (marker === 0xe0 || marker < 0xe1 || marker > 0xef && marker !== 0xfe) kept.push(bytes.subarray(start, end));
    else stripped = true;
    offset = end;
  }
  throw new TypeError('Normalized photo has no JPEG image data');
}

function joinSegments(parts: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((size, part) => size + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.byteLength; }
  return output;
}


function validateDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION || width * height > MAX_IMAGE_PIXELS) {
    throw new RangeError('Image dimensions exceed the supported limit');
  }
}

async function imageDimensions(file: Blob): Promise<Dimensions> {
  if (file.size > MAX_IMAGE_BYTES) throw new RangeError('Image file exceeds the supported size limit');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new TypeError('Unsupported image type');
  const bytes = new DataView(await file.slice(0, MAX_HEADER_BYTES).arrayBuffer());
  let dimensions: Dimensions | undefined;
  if (file.type === 'image/png') dimensions = pngDimensions(bytes);
  else if (file.type === 'image/jpeg') dimensions = jpegDimensions(bytes);
  else dimensions = webpDimensions(bytes);
  if (!dimensions) throw new TypeError('Image data does not match its declared type');
  return dimensions;
}

function pngDimensions(bytes: DataView): Dimensions | undefined {
  if (bytes.byteLength < 24 || bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(4) !== 0x0d0a1a0a ||
      bytes.getUint32(12) !== 0x49484452) return undefined;
  return { width: bytes.getUint32(16), height: bytes.getUint32(20) };
}

function jpegDimensions(bytes: DataView): Dimensions | undefined {
  if (bytes.byteLength < 4 || bytes.getUint16(0) !== 0xffd8) return undefined;
  let offset = 2;
  while (offset + 4 <= bytes.byteLength) {
    if (bytes.getUint8(offset) !== 0xff) { offset++; continue; }
    while (offset < bytes.byteLength && bytes.getUint8(offset) === 0xff) offset++;
    if (offset >= bytes.byteLength) return undefined;
    const marker = bytes.getUint8(offset++);
    if (marker === 0xda || marker === 0xd9) return undefined;
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 2 > bytes.byteLength) return undefined;
    const length = bytes.getUint16(offset);
    if (length < 2 || offset + length > bytes.byteLength) return undefined;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (length < 7) return undefined;
      return { height: bytes.getUint16(offset + 3), width: bytes.getUint16(offset + 5) };
    }
    offset += length;
  }
  return undefined;
}

function webpDimensions(bytes: DataView): Dimensions | undefined {
  if (bytes.byteLength < 25 || bytes.getUint32(0) !== 0x52494646 || bytes.getUint32(8) !== 0x57454250) return undefined;
  const chunk = bytes.getUint32(12);
  if (chunk === 0x56503858 && bytes.byteLength >= 30) {
    return { width: 1 + readUint24LE(bytes, 24), height: 1 + readUint24LE(bytes, 27) };
  }
  if (chunk === 0x5650384c && bytes.getUint8(20) === 0x2f && bytes.byteLength >= 25) {
    const bits = bytes.getUint32(21, true);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (chunk === 0x56503820 && bytes.byteLength >= 30 &&
      bytes.getUint8(23) === 0x9d && bytes.getUint8(24) === 0x01 && bytes.getUint8(25) === 0x2a) {
    return { width: bytes.getUint16(26, true) & 0x3fff, height: bytes.getUint16(28, true) & 0x3fff };
  }
  return undefined;
}

function readUint24LE(bytes: DataView, offset: number): number {
  return bytes.getUint8(offset) | bytes.getUint8(offset + 1) << 8 | bytes.getUint8(offset + 2) << 16;
}
