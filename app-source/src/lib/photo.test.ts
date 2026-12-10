import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizePhoto } from './photo';
function png(width: number, height: number, trailing = ''): Blob {
  const header = new Uint8Array(24);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  header.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(header.buffer);
  view.setUint32(16, width); view.setUint32(20, height);
  return new Blob([header, trailing], { type: 'image/png' });
}
function jpeg(width: number, height: number): Blob {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 7, 8, 0, height, 0, width]);
  return new Blob([bytes], { type: 'image/jpeg' });
}
function encodedJpeg(scan = new TextEncoder().encode('pixels')): Blob {
  const segment = (marker: number, payload: Uint8Array): Uint8Array[] => {
    const length = payload.byteLength + 2;
    return [new Uint8Array([0xff, marker, length >> 8, length & 0xff]), payload];
  };
  return new Blob([
    new Uint8Array([0xff, 0xd8]),
    ...segment(0xe1, new TextEncoder().encode('Exif GPS=52')),
    ...segment(0xed, new TextEncoder().encode('Photoshop 3.0')),
    new Uint8Array([0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2]),
    scan,
    new Uint8Array([0xff, 0xd9]),
  ], { type: 'image/jpeg' });
}
function webp(width: number, height: number): Blob {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x58], 12);
  bytes[24] = width - 1; bytes[27] = height - 1;
  return new Blob([bytes], { type: 'image/webp' });
}

afterEach(() => vi.unstubAllGlobals());

describe('normalizePhoto', () => {
  it('resizes decoded pixels and emits metadata-free JPEG', async () => {
    const bitmap = { width: 3200, height: 2000, close: vi.fn() };
    const drawImage = vi.fn();
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toBlob: vi.fn((callback: BlobCallback, type?: string, quality?: number) => {
        expect(type).toBe('image/jpeg');
        expect(quality).toBe(0.82);
        callback(encodedJpeg());
      }),
    };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });

    const source = png(3200, 2000, 'GPS latitude=52 longitude=13');
    const normalized = await normalizePhoto(source);

    expect([canvas.width, canvas.height]).toEqual([1600, 1000]);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1600, 1000);
    expect(normalized.type).toBe('image/jpeg');
    expect(await normalized.text()).not.toContain('GPS');
    expect(await normalized.text()).not.toContain('Exif');
    expect(await normalized.text()).not.toContain('Photoshop');
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('recognizes supported JPEG and WebP headers', async () => {
    const bitmap = { width: 3, height: 2, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toBlob: (callback: BlobCallback) => callback(encodedJpeg()) }) });
    await expect(normalizePhoto(jpeg(3, 2))).resolves.toMatchObject({ type: 'image/jpeg' });
    await expect(normalizePhoto(webp(3, 2))).resolves.toMatchObject({ type: 'image/jpeg' });
    expect(bitmap.close).toHaveBeenCalledTimes(2);
  });
  it('rejects spoofed, oversized, and excessive-pixel images before decoding', async () => {
    const decoder = vi.fn();
    vi.stubGlobal('createImageBitmap', decoder);
    await expect(normalizePhoto(new Blob(['not PNG'], { type: 'image/png' }))).rejects.toThrow('declared type');
    await expect(normalizePhoto(png(5000, 5000))).rejects.toThrow('dimensions');
    const oversized = png(1, 1);
    Object.defineProperty(oversized, 'size', { value: 16 * 1024 * 1024 + 1 });
    await expect(normalizePhoto(oversized)).rejects.toThrow('size limit');
    expect(decoder).not.toHaveBeenCalled();
  });
  it('rejects normalized output that cannot fit in a restorable backup', async () => {
    const bitmap = { width: 100, height: 100, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    vi.stubGlobal('document', { createElement: () => ({
      width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (callback: BlobCallback) => callback(encodedJpeg(new Uint8Array(8 * 1024 * 1024 + 1))),
    }) });
    await expect(normalizePhoto(png(100, 100))).rejects.toThrow('size limit');
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
  it('closes decoded images when encoding fails', async () => {
    const bitmap = { width: 300, height: 200, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toBlob: (callback: BlobCallback) => callback(null) }) });
    await expect(normalizePhoto(png(300, 200))).rejects.toThrow('Photo encoding failed');
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
