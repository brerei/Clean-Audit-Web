import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { completeInspection, db, newId } from '../db';
import { exportBackup, importBackup } from './backup';
import { imageBlob } from './photo';
import { ZIP_LIMITS } from './safe-zip';
function png(payload: string): Blob {
  const header = new Uint8Array(24);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  header.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(header.buffer);
  view.setUint32(16, 3); view.setUint32(20, 2);
  return new Blob([header, payload], { type: 'image/png' });
}
function jpeg(payload: string): Blob {
  const exif = new TextEncoder().encode('Exif GPS');
  return new Blob([
    new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, exif.byteLength + 2]), exif,
    new Uint8Array([0xff, 0xe0, 0, 4, 0, 0]),
    new Uint8Array([0xff, 0xc0, 0, 7, 8, 0, 2, 0, 3, 0xff, 0xda, 0, 2]),
    new TextEncoder().encode(payload),
    new Uint8Array([0xff, 0xd9]),
  ], { type: 'image/jpeg' });
}

beforeEach(async () => {
  await db.transaction('rw', db.tables, async () => Promise.all(db.tables.map((table) => table.clear())));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 3, height: 2, close: vi.fn() })));
  vi.stubGlobal('document', { createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ drawImage: vi.fn() }),
    toBlob: (callback: BlobCallback) => callback(jpeg('metadata-free')),
  }) });
});

describe('backup', () => {
  it('leaves existing records untouched when the archive is invalid', async () => {
    await db.sites.add({ id: 'existing', name: 'Keep', address: '' });
    await expect(importBackup(new Blob(['not a zip']))).rejects.toThrow();
    expect(await db.sites.toArray()).toEqual([{ id: 'existing', name: 'Keep', address: '' }]);
  });
  it('rejects invalid scoring weights before replacing local records', async () => {
    await db.sites.add({ id: 'existing', name: 'Keep', address: '' });
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'cleanaudit', version: 2, data: {
      sites: [{ id: 's', name: 'Site', address: '' }], rooms: [], templates: [{ id: 't', title: 'Checks' }],
      templateItems: [{ id: 'ti', templateId: 't', label: 'Floor', order: 0, weight: -1, criticalDefect: false }],
      inspections: [], inspectionItems: [], photos: [], actions: [], settings: [],
    } }));
    await expect(importBackup(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow();
    expect(await db.sites.toArray()).toEqual([{ id: 'existing', name: 'Keep', address: '' }]);
  });

  it('rolls back a failed database replacement', async () => {
    await db.sites.add({ id: 'existing', name: 'Keep', address: '' });
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'cleanaudit', version: 2, data: {
      sites: [{ id: 's', name: 'Site', address: '' }], rooms: [{ id: 'r', siteId: 's', name: 'Room' }], templates: [{ id: 't', title: 'Checks' }],
      templateItems: [], inspections: ['i1', 'i2'].map((id) => ({ id, siteId: 's', siteName: 'Site', roomId: 'r', roomName: 'Room', roomIds: ['r'], roomNames: ['Room'], templateId: 't', templateTitle: 'Checks', date: new Date().toISOString(), completed: true, reference: 'duplicate', scoringVersion: 2, scoringConfig: { version: 2, acceptanceThreshold: 90, defectThreshold: 6 } })),
      inspectionItems: [], photos: [], actions: [], settings: [],
    } }));
    await expect(importBackup(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow();
    expect(await db.sites.toArray()).toEqual([{ id: 'existing', name: 'Keep', address: '' }]);
  });

  it('imports v1 values without reinterpreting their historical ratings', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'cleanaudit', version: 1, data: {
      sites: [{ id: 's', name: 'Site', address: '' }], rooms: [{ id: 'r', siteId: 's', name: 'Room' }],
      templates: [{ id: 't', title: 'Checks' }], templateItems: [],
      inspections: [{ id: 'i', siteId: 's', siteName: 'Site', roomId: 'r', roomName: 'Room', templateId: 't', templateTitle: 'Checks', date: new Date().toISOString(), completed: true }],
      inspectionItems: [{ id: 'ii', inspectionId: 'i', templateItemId: 'ti', label: 'Floor', order: 0, rating: 1, notApplicable: false, defect: '' }],
      photos: [], actions: [],
    } }));
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    expect(await db.inspectionItems.get('ii')).toMatchObject({ rating: 1, notApplicable: false });
    expect((await db.inspections.get('i'))?.scoringVersion).toBeUndefined();
  });

  it('exports and restores v3 room, scoring, and historical snapshots', async () => {
    await db.sites.add({ id: 's', name: 'Site', address: '' });
    await db.rooms.add({ id: 'r', siteId: 's', name: 'Room' });
    await db.templates.add({ id: 't', title: 'Checks' });
    await db.inspections.add({ id: 'i', siteId: 's', siteName: 'Site', roomId: 'r', roomName: 'Room', roomIds: ['r'], roomNames: ['Room'], templateId: 't', templateTitle: 'Checks', date: new Date().toISOString(), completed: false, scoringVersion: 2, scoringConfig: { version: 2, acceptanceThreshold: 90, defectThreshold: 6 } });
    await db.inspectionItems.add({ id: 'ii', inspectionId: 'i', templateItemId: 'ti', label: 'Floor', order: 0, rating: 5, notApplicable: false, defect: '', state: 'rated', weight: 2, criticalDefect: true, roomId: 'r' });
    await completeInspection('i');
    const exported = await exportBackup();
    const archive = await JSZip.loadAsync(exported);
    const manifest = JSON.parse(await archive.file('manifest.json')!.async('text'));
    expect(manifest.version).toBe(3);
    expect(manifest.data.inspectionItems[0]).toMatchObject({ state: 'rated', weight: 2, criticalDefect: true, roomId: 'r' });
    expect(manifest.data.inspectionSnapshots).toHaveLength(1);
    await importBackup(exported);
    expect(await db.inspectionItems.get('ii')).toMatchObject({ state: 'rated', weight: 2, criticalDefect: true, roomId: 'r' });
    expect(await db.inspectionSnapshots.get(manifest.data.inspectionSnapshots[0].id)).toMatchObject({ items: [{ id: 'ii', rating: 5 }], scoreSnapshot: { methodologyVersion: 2, qualityScore: 50, criticalDefects: 1, passed: false } });
    expect((await db.inspections.get('i'))?.scoreSnapshot).toMatchObject({ methodologyVersion: 2, qualityScore: 50, criticalDefects: 1, passed: false });
  });
  it('rejects snapshot configuration and current score data that disagree', async () => {
    const date = new Date().toISOString();
    await db.sites.add({ id: 's', name: 'Site', address: '' });
    await db.rooms.add({ id: 'r', siteId: 's', name: 'Room' });
    await db.templates.add({ id: 't', title: 'Checks' });
    await db.inspections.add({ id: 'i', siteId: 's', siteName: 'Site', roomId: 'r', roomName: 'Room', roomIds: ['r'], roomNames: ['Room'], templateId: 't', templateTitle: 'Checks', date, completed: false, scoringVersion: 2, scoringConfig: { version: 2, acceptanceThreshold: 90, defectThreshold: 6 } });
    await db.inspectionItems.add({ id: 'ii', inspectionId: 'i', templateItemId: 'ti', label: 'Floor', order: 0, rating: 10, notApplicable: false, defect: '', state: 'rated', weight: 1, criticalDefect: false, roomId: 'r' });
    await completeInspection('i');
    const exported = await exportBackup();
    const zip = await JSZip.loadAsync(exported);
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('text'));
    manifest.data.inspectionSnapshots[0].scoringConfig.acceptanceThreshold = 80;
    zip.file('manifest.json', JSON.stringify(manifest));
    await db.sites.add({ id: 'keep', name: 'Keep', address: '' });
    await expect(importBackup(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow();
    expect(await db.sites.get('keep')).toEqual({ id: 'keep', name: 'Keep', address: '' });
    const scoreZip = await JSZip.loadAsync(exported);
    const scoreManifest = JSON.parse(await scoreZip.file('manifest.json')!.async('text'));
    scoreManifest.data.inspections[0].scoreSnapshot.qualityScore = 80;
    scoreZip.file('manifest.json', JSON.stringify(scoreManifest));
    await expect(importBackup(await scoreZip.generateAsync({ type: 'blob' }))).rejects.toThrow();
    expect(await db.sites.get('keep')).toEqual({ id: 'keep', name: 'Keep', address: '' });
  });
  it('refuses photo data larger than the restore limit when exporting', async () => {
    await db.photos.add({ id: 'large', inspectionId: 'i', inspectionItemId: 'ii', name: 'large.jpg', type: 'image/jpeg', blob: new Blob([new Uint8Array(ZIP_LIMITS.photoBytes + 1)], { type: 'image/jpeg' }), metadataStripped: true });
    await expect(exportBackup()).rejects.toThrow('exceeds supported limits');
  });

  it('restores legacy v2 photo archives as metadata-free JPEGs and keeps their filename', async () => {
    await db.sites.add({ id: 's', name: 'Site', address: '' });
    await db.rooms.add({ id: 'r', siteId: 's', name: 'Room' });
    await db.templates.add({ id: 't', title: 'Checks' });
    await db.inspections.add({ id: 'i', siteId: 's', siteName: 'Site', roomId: 'r', roomName: 'Room', templateId: 't', templateTitle: 'Checks', date: new Date().toISOString(), completed: true });
    const item = newId();
    await db.inspectionItems.add({ id: item, inspectionId: 'i', templateItemId: 'ti', label: 'Floor', order: 0, rating: 1, notApplicable: false, defect: 'Dirty' });
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'cleanaudit', version: 2, data: {
      sites: [{ id: 's', name: 'Site', address: '' }], rooms: [{ id: 'r', siteId: 's', name: 'Room' }], templates: [{ id: 't', title: 'Checks' }], templateItems: [],
      inspections: [{ id: 'i', siteId: 's', siteName: 'Site', roomId: 'r', roomName: 'Room', templateId: 't', templateTitle: 'Checks', date: new Date().toISOString(), completed: true }],
      inspectionItems: [{ id: item, inspectionId: 'i', templateItemId: 'ti', label: 'Floor', order: 0, rating: 1, notApplicable: false, defect: 'Dirty' }],
      photos: [{ id: 'p', inspectionId: 'i', inspectionItemId: item, name: 'proof.png', type: 'image/png' }], actions: [],
      settings: [{ id: 'organization', organizationName: 'CleanAudit', logoType: 'image/png' }],
    } }));
    zip.file('photos/p', png('GPS metadata'));
    zip.file('settings/organization-logo', png('logo bytes'));
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    const restored = await db.photos.get('p');
    expect(restored).toMatchObject({ name: 'proof.png', type: 'image/jpeg', metadataStripped: true });
    const restoredImage = restored ? imageBlob(restored.blob, restored.type) : undefined;
    expect(await restoredImage?.text()).toContain('metadata-free');
    expect(await restoredImage?.text()).not.toContain('GPS');
    const setting = await db.settings.get('organization');
    expect(setting).toMatchObject({ organizationName: 'CleanAudit', logo: expect.any(ArrayBuffer) });
    const restoredLogo = setting?.logo ? imageBlob(setting.logo, 'image/jpeg') : undefined;
    expect(restoredLogo?.type).toBe('image/jpeg');
    expect(await restoredLogo?.text()).toContain('metadata-free');
    const exported = await JSZip.loadAsync(await exportBackup());
    const manifest = JSON.parse(await exported.file('manifest.json')!.async('text'));
    expect(manifest.data.settings[0]).toMatchObject({ organizationName: 'CleanAudit', logoType: 'image/jpeg' });
    expect(await exported.file('settings/organization-logo')!.async('string')).toContain('metadata-free');
  });
});
