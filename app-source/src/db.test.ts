import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { CleanAuditDB, db, addInspectionPhoto, completeInspection, removeRoom, removeSite, reopenInspection, saveInspection, updateInspectionItem, type Inspection, type InspectionItem } from './db';
import { imageBlob } from './lib/photo';

const databaseName = 'cleanaudit-v1-migration-test';
const schema = {
  sites: 'id,name', rooms: 'id,siteId,name', templates: 'id,title', templateItems: 'id,templateId,order',
  inspections: 'id,siteId,roomId,templateId,date,completed', inspectionItems: 'id,inspectionId,templateItemId,order',
  photos: 'id,inspectionId,inspectionItemId', actions: 'id,inspectionId,inspectionItemId,status',
};

describe('Dexie v3 migration', () => {
  it('marks existing records as v1, adds defaults, and snapshots completed data without dropping blobs or actions', async () => {
    await Dexie.delete(databaseName);
    const legacy = new Dexie(databaseName);
    legacy.version(1).stores(schema);
    await legacy.open();
    await legacy.table('inspections').add({ id: 'inspection', siteId: 'site', siteName: 'Site', roomId: 'room', roomName: 'Room', templateId: 'template', templateTitle: 'Checks', date: '2026-01-01', completed: true });
    await legacy.table('inspections').add({ id: 'inspection-without-reference', siteId: 'site', siteName: 'Site', roomId: 'room', roomName: 'Room', templateId: 'template', templateTitle: 'Checks', date: '2026-01-02', completed: true });
    await legacy.table('templateItems').add({ id: 't1', templateId: 'template', label: 'Legacy criterion', order: 0 });
    await legacy.table('inspectionItems').bulkAdd([
      { id: 'rated', inspectionId: 'inspection', templateItemId: 't1', label: 'Rated', order: 0, rating: 5, notApplicable: false, defect: '' },
      { id: 'na', inspectionId: 'inspection', templateItemId: 't2', label: 'N/A', order: 1, rating: null, notApplicable: true, defect: '' },
      { id: 'uninspected', inspectionId: 'inspection', templateItemId: 't3', label: 'Uninspected', order: 2, rating: null, notApplicable: false, defect: '' },
    ]);
    await legacy.table('photos').add({ id: 'photo', inspectionId: 'inspection', inspectionItemId: 'rated', name: 'proof.jpg', type: 'image/jpeg', blob: new Blob(['jpeg']) });
    await legacy.table('actions').add({ id: 'action', inspectionId: 'inspection', inspectionItemId: 'rated', description: 'Clean again', dueDate: '', status: 'open' });
    legacy.close();

    const migrated = new CleanAuditDB(databaseName);
    try {
      await migrated.open();
      expect(await migrated.inspections.get('inspection')).toMatchObject({ scoringVersion: 1, roomIds: ['room'], roomNames: ['Room'] });
      expect((await migrated.inspections.get('inspection'))?.reference).toBeUndefined();
      expect((await migrated.inspections.get('inspection-without-reference'))?.reference).toBeUndefined();
      expect((await migrated.inspections.get('inspection'))?.scoringConfig).toBeUndefined();
      expect(await migrated.settings.toArray()).toEqual([]);
      expect(await migrated.templateItems.get('t1')).toMatchObject({ weight: 1, criticalDefect: false });
      expect(await migrated.inspectionItems.toArray()).toMatchObject([
        { id: 'na', rating: null, state: 'not_applicable', weight: 1, criticalDefect: false, roomId: 'room' },
        { id: 'rated', rating: 5, state: 'rated', weight: 1, criticalDefect: false, roomId: 'room' },
        { id: 'uninspected', rating: null, state: 'not_inspected', weight: 1, criticalDefect: false, roomId: 'room' },
      ]);
      expect(await migrated.inspectionSnapshots.count()).toBe(2);
      expect((await migrated.inspections.get('inspection'))?.scoreSnapshot).toMatchObject({ methodologyVersion: 1, qualityScore: 100, passed: null });
      expect(await migrated.inspectionSnapshots.get('m3-inspection')).toMatchObject({
        scoringVersion: 1,
        items: [{ id: 'rated', rating: 5 }, { id: 'na', state: 'not_applicable' }, { id: 'uninspected', state: 'not_inspected' }],
        actions: [{ id: 'action', status: 'open' }],
        photoIds: ['photo'],
      });
      expect(await migrated.photos.get('photo')).toMatchObject({ name: 'proof.jpg' });
      const migratedPhoto = await migrated.photos.get('photo');
      expect(migratedPhoto && await imageBlob(migratedPhoto.blob, migratedPhoto.type).text()).toBe('jpeg');
    } finally {
      migrated.close();
      await Dexie.delete(databaseName);
    }
  });
});
describe('inspection references', () => {
  it('serializes room/site deletion with inspection creation and rejects stale room selections', async () => {
    await db.transaction('rw', db.tables, async () => Promise.all(db.tables.map((table) => table.clear())));
    await db.sites.add({ id: 'site', name: 'Site', address: '' });
    await db.rooms.add({ id: 'room', siteId: 'site', name: 'Room' });
    await db.templates.add({ id: 'template', title: 'Checks' });
    await db.templateItems.add({ id: 'template-item', templateId: 'template', label: 'Floor', order: 0 });
    const inspection = {
      id: 'inspection', siteId: 'site', siteName: 'Site', roomId: 'room', roomName: 'Room',
      roomIds: ['room'], roomNames: ['Room'], templateId: 'template', templateTitle: 'Checks',
      date: new Date().toISOString(), completed: false, scoringVersion: 2 as const,
      scoringConfig: { version: 2 as const, acceptanceThreshold: 90, defectThreshold: 6 },
    };
    await saveInspection(inspection, [{ id: 'item', inspectionId: 'inspection', templateItemId: 'template-item', label: 'Floor', order: 0, rating: null, notApplicable: false, defect: '', state: 'not_inspected', weight: 1, criticalDefect: false, roomId: 'room' }]);
    await expect(removeRoom('room')).resolves.toBe(false);
    await expect(removeSite('site')).resolves.toBe(false);
    expect(await db.inspections.count()).toBe(1);

    await db.inspections.clear();
    await db.inspectionItems.clear();
    await db.rooms.delete('room');
    await expect(saveInspection(inspection, [])).rejects.toThrow('no longer exists');
    expect(await db.inspectionItems.count()).toBe(0);
  });
  it('stores image bytes in an IndexedDB-compatible form and recreates previews', async () => {
    await db.transaction('rw', db.tables, async () => Promise.all(db.tables.map((table) => table.clear())));
    await db.inspections.add({
      id: 'image-inspection', siteId: 'site', siteName: 'Site', roomId: 'room', roomName: 'Room',
      templateId: 'template', templateTitle: 'Checks', date: new Date().toISOString(), completed: false, scoringVersion: 1,
    });
    await db.inspectionItems.add({
      id: 'image-item', inspectionId: 'image-inspection', templateItemId: 'criterion', label: 'Floor', order: 0,
      rating: null, defect: '', roomId: 'room',
    });
    await addInspectionPhoto({
      id: 'image', inspectionId: 'image-inspection', inspectionItemId: 'image-item',
      name: 'proof.jpg', type: 'image/jpeg', blob: new Blob(['normalized jpeg'], { type: 'image/jpeg' }), metadataStripped: true,
    });
    const stored = await db.photos.get('image');
    expect(stored?.blob).toBeInstanceOf(ArrayBuffer);
    expect(stored && await imageBlob(stored.blob, stored.type).text()).toBe('normalized jpeg');
  });
  it('keeps completed inspection records immutable across reopening and later completion', async () => {
    await db.transaction('rw', db.tables, async () => Promise.all(db.tables.map((table) => table.clear())));
    await db.sites.add({ id: 'site', name: 'Site', address: '' });
    await db.rooms.add({ id: 'room', siteId: 'site', name: 'Room' });
    const inspection: Inspection = {
      id: 'history', siteId: 'site', siteName: 'Site', roomId: 'room', roomName: 'Room',
      roomIds: ['room'], roomNames: ['Room'], templateId: 'template', templateTitle: 'Checks',
      date: '2026-01-01T00:00:00.000Z', completed: false, scoringVersion: 2,
      scoringConfig: { version: 2, acceptanceThreshold: 90, defectThreshold: 6 },
    };
    const item: InspectionItem = {
      id: 'item', inspectionId: 'history', templateItemId: 'criterion', label: 'Floor', order: 0,
      rating: 5, notApplicable: false, defect: '', state: 'rated', weight: 1, criticalDefect: false, roomId: 'room',
    };
    await db.inspections.add(inspection);
    await db.inspectionItems.add(item);
    await completeInspection('history');
    const first = (await db.inspectionSnapshots.where('inspectionId').equals('history').toArray())[0];
    await expect(updateInspectionItem(item, { rating: 8 })).rejects.toThrow('not editable');
    await reopenInspection('history');
    await updateInspectionItem(item, { rating: 8 });
    await completeInspection('history');
    const snapshots = await db.inspectionSnapshots.where('inspectionId').equals('history').toArray();
    const second = snapshots.find((snapshot) => snapshot.id !== first.id);
    expect(snapshots).toHaveLength(2);
    expect(first.items[0].rating).toBe(5);
    expect(second?.items[0].rating).toBe(8);
    expect((await db.inspections.get('history'))?.scoreHistory).toHaveLength(1);
  });
});
