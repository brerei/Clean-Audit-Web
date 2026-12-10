import Dexie, { type EntityTable } from 'dexie';
import { makeInspectionSnapshot } from './lib/snapshots';

export type ScoringVersion = 1 | 2;
export type RatingState = 'rated' | 'not_applicable' | 'not_inspected';
export type ScoringConfig = { version: 2; acceptanceThreshold: number; defectThreshold: number };
export type InspectionScore = { qualityScore: number | null; completeness: number; passed: boolean | null; criticalDefects: number };
export type InspectionScoreSnapshot = { methodologyVersion: ScoringVersion; qualityScore: number | null; completeness: number; passed: boolean | null; criticalDefects?: number; acceptanceThreshold: number | null; defectThreshold: number | null; computedAt: string };
export type Site = { id: string; name: string; address: string };
export type Room = { id: string; siteId: string; name: string };
export type Template = { id: string; title: string };
export type TemplateItem = { id: string; templateId: string; label: string; order: number; weight?: number; criticalDefect?: boolean };
type InspectionFields = { id: string; siteId: string; siteName: string; roomId: string; roomName: string; templateId: string; templateTitle: string; date: string; completed: boolean; reference?: string; roomIds?: string[]; roomNames?: string[]; scoreSnapshot?: InspectionScoreSnapshot; scoreHistory?: InspectionScoreSnapshot[] };
export type Inspection = InspectionFields & ({ scoringVersion: 2; scoringConfig: ScoringConfig } | { scoringVersion?: 1; scoringConfig?: never });
export type InspectionItem = { id: string; inspectionId: string; templateItemId: string; label: string; order: number; rating: number | null; notApplicable?: boolean; defect: string; state?: RatingState; weight?: number; criticalDefect?: boolean; roomId?: string };
export type Photo = { id: string; inspectionId: string; inspectionItemId: string; name: string; type: string; blob: Blob | ArrayBuffer; metadataStripped?: boolean };
export type Action = { id: string; inspectionId: string; inspectionItemId: string; description: string; dueDate: string; status: 'open' | 'in_progress' | 'done' };
export type InspectionSnapshot = {
  id: string; inspectionId: string; completedAt: string; siteId: string; siteName: string; roomId: string; roomName: string;
  roomIds: string[]; roomNames: string[]; templateId: string; templateTitle: string; date: string; reference?: string;
  scoringVersion: ScoringVersion; scoringConfig: ScoringConfig | null; scoreSnapshot: InspectionScoreSnapshot;
  items: InspectionItem[]; actions: Action[]; photoIds: string[];
};
export type Settings = { id: string; organizationName: string; logo?: Blob | ArrayBuffer };

export class CleanAuditDB extends Dexie {
  sites!: EntityTable<Site, 'id'>; rooms!: EntityTable<Room, 'id'>; templates!: EntityTable<Template, 'id'>;
  templateItems!: EntityTable<TemplateItem, 'id'>; inspections!: EntityTable<Inspection, 'id'>;
  inspectionItems!: EntityTable<InspectionItem, 'id'>; photos!: EntityTable<Photo, 'id'>; actions!: EntityTable<Action, 'id'>; settings!: EntityTable<Settings, 'id'>; inspectionSnapshots!: EntityTable<InspectionSnapshot, 'id'>;
  constructor(name = 'cleanaudit') {
    super(name);
    this.version(1).stores({ sites: 'id,name', rooms: 'id,siteId,name', templates: 'id,title', templateItems: 'id,templateId,order', inspections: 'id,siteId,roomId,templateId,date,completed', inspectionItems: 'id,inspectionId,templateItemId,order', photos: 'id,inspectionId,inspectionItemId', actions: 'id,inspectionId,inspectionItemId,status' });
    this.version(2).stores({ sites: 'id,name', rooms: 'id,siteId,name', templates: 'id,title', templateItems: 'id,templateId,order', inspections: 'id,siteId,roomId,*roomIds,&reference,templateId,date,completed', inspectionItems: 'id,inspectionId,roomId,templateItemId,order', photos: 'id,inspectionId,inspectionItemId', actions: 'id,inspectionId,inspectionItemId,status', settings: 'id' }).upgrade(async (tx) => {
      const inspections = tx.table('inspections');
      const roomByInspection = new Map((await inspections.toArray()).map((inspection) => [inspection.id, inspection.roomId] as const));
      await inspections.toCollection().modify((inspection) => {
        inspection.scoringVersion = 1;
        inspection.roomIds ??= [inspection.roomId];
        inspection.roomNames ??= [inspection.roomName];
      });
      await tx.table('inspectionItems').toCollection().modify((item) => {
        item.state = item.notApplicable ? 'not_applicable' : item.rating == null ? 'not_inspected' : 'rated';
        item.weight ??= 1;
        item.criticalDefect ??= false;
        const roomId = roomByInspection.get(item.inspectionId);
        if (roomId !== undefined) item.roomId = roomId;
      });
      await tx.table('templateItems').toCollection().modify((item) => {
        item.weight ??= 1;
        item.criticalDefect ??= false;
      });
    });
    this.version(3).stores({ sites: 'id,name', rooms: 'id,siteId,name', templates: 'id,title', templateItems: 'id,templateId,order', inspections: 'id,siteId,roomId,*roomIds,&reference,templateId,date,completed', inspectionItems: 'id,inspectionId,roomId,templateItemId,order', photos: 'id,inspectionId,inspectionItemId', actions: 'id,inspectionId,inspectionItemId,status', settings: 'id', inspectionSnapshots: 'id,inspectionId,completedAt' }).upgrade(async (tx) => {
      const [inspections, items, actions, photos] = await Promise.all([
        tx.table('inspections').toArray(), tx.table('inspectionItems').toArray(), tx.table('actions').toArray(), tx.table('photos').toArray(),
      ]) as [Inspection[], InspectionItem[], Action[], Photo[]];
      const groupByInspection = <T extends { inspectionId: string }>(rows: T[]): Map<string, T[]> => {
        const grouped = new Map<string, T[]>();
        for (const row of rows) {
          const group = grouped.get(row.inspectionId) ?? [];
          group.push(row);
          grouped.set(row.inspectionId, group);
        }
        return grouped;
      };
      const itemsByInspection = groupByInspection(items);
      const actionsByInspection = groupByInspection(actions);
      const photosByInspection = groupByInspection(photos);
      const snapshots = await Promise.all(inspections.filter((inspection) => inspection.completed).map(async (inspection) => {
        const snapshot = makeInspectionSnapshot(
          inspection, itemsByInspection.get(inspection.id) ?? [], actionsByInspection.get(inspection.id) ?? [],
          (photosByInspection.get(inspection.id) ?? []).map((photo) => photo.id), `m3-${inspection.id}`,
          inspection.scoreSnapshot?.computedAt ?? inspection.date,
        );
        if (inspection.scoreSnapshot) snapshot.scoreSnapshot = inspection.scoreSnapshot;
        else await tx.table('inspections').update(inspection.id, { scoreSnapshot: snapshot.scoreSnapshot });
        return snapshot;
      }));
      if (snapshots.length) await tx.table('inspectionSnapshots').bulkAdd(snapshots);
    });
  }
}
export const db = new CleanAuditDB();
export const newId = (): string => crypto.randomUUID();
export async function saveInspection(inspection: Inspection, items: InspectionItem[]): Promise<void> {
  const roomIds = inspection.roomIds ?? [inspection.roomId];
  if (!roomIds.length || new Set(roomIds).size !== roomIds.length ||
      items.some((item) => item.inspectionId !== inspection.id || !roomIds.includes(item.roomId ?? inspection.roomId))) {
    throw new Error('Invalid inspection references');
  }
  await db.transaction('rw', [db.sites, db.rooms, db.templates, db.templateItems, db.inspections, db.inspectionItems], async () => {
    const [site, rooms, template, templateItems] = await Promise.all([
      db.sites.get(inspection.siteId), db.rooms.bulkGet(roomIds), db.templates.get(inspection.templateId),
      db.templateItems.bulkGet(items.map((item) => item.templateItemId)),
    ]);
    if (!site || rooms.some((room) => !room || room.siteId !== site.id) ||
        !template || template.title !== inspection.templateTitle ||
        templateItems.some((item) => !item || item.templateId !== inspection.templateId)) {
      throw new Error('Inspection site, room, or template no longer exists');
    }
    await db.inspections.add(inspection);
    await db.inspectionItems.bulkAdd(items);
  });
}
export async function removeSite(siteId: string): Promise<boolean> {
  return db.transaction('rw', [db.sites, db.rooms, db.inspections], async () => {
    if (await db.inspections.where('siteId').equals(siteId).count()) return false;
    await db.rooms.where('siteId').equals(siteId).delete();
    await db.sites.delete(siteId);
    return true;
  });
}
export async function removeRoom(roomId: string): Promise<boolean> {
  return db.transaction('rw', [db.rooms, db.inspections], async () => {
    if (await db.inspections.where('roomIds').equals(roomId).count()) return false;
    await db.rooms.delete(roomId);
    return true;
  });
}
async function editableItem(inspectionId: string, itemId: string): Promise<InspectionItem> {
  const [inspection, item] = await Promise.all([db.inspections.get(inspectionId), db.inspectionItems.get(itemId)]);
  if (!inspection || inspection.completed || !item || item.inspectionId !== inspectionId) throw new Error('Inspection is not editable');
  return item;
}

export async function updateInspectionItem(item: InspectionItem, changes: Partial<Pick<InspectionItem, 'rating' | 'notApplicable' | 'defect' | 'state' | 'weight' | 'criticalDefect'>>): Promise<void> {
  await db.transaction('rw', [db.inspections, db.inspectionItems], async () => {
    const current = await editableItem(item.inspectionId, item.id);
    await db.inspectionItems.put({ ...current, ...changes });
  });
}

export async function addInspectionPhoto(photo: Photo): Promise<void> {
  const storedPhoto = photo.blob instanceof Blob ? { ...photo, blob: await photo.blob.arrayBuffer() } : photo;
  await db.transaction('rw', [db.inspections, db.inspectionItems, db.photos], async () => {
    await editableItem(photo.inspectionId, photo.inspectionItemId);
    await db.photos.add(storedPhoto);
  });
}

export async function addInspectionAction(action: Action): Promise<void> {
  await db.transaction('rw', [db.inspections, db.inspectionItems, db.actions], async () => {
    await editableItem(action.inspectionId, action.inspectionItemId);
    await db.actions.add(action);
  });
}

export async function updateInspectionAction(actionId: string, changes: Partial<Pick<Action, 'description' | 'dueDate' | 'status'>>): Promise<void> {
  await db.transaction('rw', [db.inspections, db.inspectionItems, db.actions], async () => {
    const action = await db.actions.get(actionId);
    if (!action) throw new Error('Inspection action no longer exists');
    await editableItem(action.inspectionId, action.inspectionItemId);
    await db.actions.update(actionId, changes);
  });
}

export async function completeInspection(inspectionId: string): Promise<void> {
  await db.transaction('rw', [db.inspections, db.inspectionItems, db.actions, db.photos, db.inspectionSnapshots], async () => {
    const inspection = await db.inspections.get(inspectionId);
    if (!inspection || inspection.completed) throw new Error('Inspection is missing or already completed');
    const [items, actions, photos] = await Promise.all([
      db.inspectionItems.where('inspectionId').equals(inspectionId).toArray(),
      db.actions.where('inspectionId').equals(inspectionId).toArray(),
      db.photos.where('inspectionId').equals(inspectionId).toArray(),
    ]);
    const completedAt = new Date().toISOString();
    const snapshot = makeInspectionSnapshot(inspection, items, actions, photos.map((photo) => photo.id), newId(), completedAt);
    await db.inspectionSnapshots.add(snapshot);
    await db.inspections.put({ ...inspection, completed: true, scoreSnapshot: snapshot.scoreSnapshot });
  });
}

export async function reopenInspection(inspectionId: string): Promise<void> {
  await db.transaction('rw', [db.inspections, db.inspectionSnapshots], async () => {
    const inspection = await db.inspections.get(inspectionId);
    if (!inspection || !inspection.completed) throw new Error('Inspection is missing or not completed');
    const previous = inspection.scoreSnapshot ??
      (await db.inspectionSnapshots.where('inspectionId').equals(inspectionId).sortBy('completedAt')).at(-1)?.scoreSnapshot;
    const reopened: Inspection = {
      ...inspection,
      completed: false,
      scoreHistory: previous ? [...(inspection.scoreHistory ?? []), previous] : inspection.scoreHistory,
    };
    delete reopened.scoreSnapshot;
    await db.inspections.put(reopened);
  });
}
export async function deleteInspectionAction(actionId: string): Promise<void> {
  await db.transaction('rw', [db.inspections, db.inspectionItems, db.actions], async () => {
    const action = await db.actions.get(actionId);
    if (!action) throw new Error('Inspection action no longer exists');
    await editableItem(action.inspectionId, action.inspectionItemId);
    await db.actions.delete(actionId);
  });
}
