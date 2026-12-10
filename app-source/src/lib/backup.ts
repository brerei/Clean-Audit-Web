import JSZip from 'jszip';
import { db, type Action, type Inspection, type InspectionItem, type InspectionScoreSnapshot, type InspectionSnapshot, type Photo, type Room, type ScoringVersion, type Settings, type Site, type Template, type TemplateItem } from '../db';
import { imageBlob, normalizePhoto } from './photo';
import { makeInspectionSnapshot } from './snapshots';
import { loadSafeZip, readZipEntry, ZIP_LIMITS } from './safe-zip';
import { calculateInspectionScore } from './scoring';

const tables = ['sites', 'rooms', 'templates', 'templateItems', 'inspections', 'inspectionItems', 'photos', 'actions', 'settings', 'inspectionSnapshots'] as const;
type BackupPhoto = Omit<Photo, 'blob'>;
type BackupSettings = Omit<Settings, 'logo'> & { logoType?: string };
export async function exportBackup(): Promise<Blob> {
  const zip = new JSZip();
  const values = await db.transaction('r', [db.sites, db.rooms, db.templates, db.templateItems, db.inspections, db.inspectionItems, db.photos, db.actions, db.settings, db.inspectionSnapshots], async () => Promise.all(tables.map((name) => db.table(name).toArray())));
  let expandedSize = 0;
  const photos: BackupPhoto[] = [];
  for (const photo of values[6] as Photo[]) {
    const data = imageBlob(photo.blob, photo.type);
    const blob = photo.metadataStripped ? data : await normalizePhoto(data);
    const type = blob.type || photo.type;
    if (!blob.size || blob.size > ZIP_LIMITS.photoBytes || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
      throw new Error('Backup photo is invalid or exceeds supported limits');
    }
    expandedSize += blob.size;
    if (expandedSize > ZIP_LIMITS.expandedBytes) throw new Error('Backup expands beyond supported limits');
    zip.file(`photos/${photo.id}`, blob, { createFolders: false });
    photos.push({ id: photo.id, inspectionId: photo.inspectionId, inspectionItemId: photo.inspectionItemId, name: photo.name, type, metadataStripped: true });
  }
  const settings: BackupSettings[] = [];
  for (const { logo, ...setting } of values[8] as Settings[]) {
    if (!logo) { settings.push(setting); continue; }
    const image = await normalizePhoto(imageBlob(logo, 'image/jpeg'));
    if (image.size > ZIP_LIMITS.photoBytes) throw new Error('Organization logo exceeds backup size limit');
    expandedSize += image.size;
    if (expandedSize > ZIP_LIMITS.expandedBytes) throw new Error('Backup expands beyond supported limits');
    zip.file('settings/organization-logo', image, { createFolders: false });
    settings.push({ ...setting, logoType: image.type });
  }
  const data = Object.fromEntries(tables.map((name, index) => [name, name === 'photos' ? photos : name === 'settings' ? settings : values[index]]));
  const manifest = JSON.stringify({ format: 'cleanaudit', version: 3, data });
  const manifestSize = new Blob([manifest]).size;
  expandedSize += manifestSize;
  const entryCount = 1 + photos.length + (settings.some((setting) => setting.logoType !== undefined) ? 1 : 0);
  if (expandedSize > ZIP_LIMITS.expandedBytes || manifestSize > ZIP_LIMITS.manifestBytes || entryCount > ZIP_LIMITS.entries) {
    throw new Error('Backup exceeds supported size limits');
  }
  zip.file('manifest.json', manifest);
  const archive = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  if (archive.size > ZIP_LIMITS.archiveBytes) throw new Error('Backup archive exceeds supported size limit');
  return archive;
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function rows<T>(data: Record<string, unknown>, key: string, strings: string[] = [], numbers: string[] = [], booleans: string[] = []): T[] {
  const value = data[key];
  if (!Array.isArray(value) || value.length > 200_000 || value.some((row) => !isRecord(row) || typeof row.id !== 'string' ||
      strings.some((field) => typeof row[field] !== 'string') ||
      numbers.some((field) => typeof row[field] !== 'number' || !Number.isFinite(row[field])) ||
      booleans.some((field) => typeof row[field] !== 'boolean'))) throw new Error('Invalid backup data');
  return value as T[];
}
function validId(value: unknown): value is string { return typeof value === 'string' && value.length > 0; }
function validScoreSnapshot(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return [1, 2].includes(value.methodologyVersion as number) &&
    (value.qualityScore === null || (typeof value.qualityScore === 'number' && Number.isFinite(value.qualityScore) && value.qualityScore >= 0 && value.qualityScore <= 100)) &&
    typeof value.completeness === 'number' && Number.isFinite(value.completeness) && value.completeness >= 0 && value.completeness <= 1 &&
    (value.passed === null || typeof value.passed === 'boolean') &&
    (value.criticalDefects === undefined || Number.isInteger(value.criticalDefects) && (value.criticalDefects as number) >= 0) &&
    (value.passed !== true || value.qualityScore !== null && value.completeness === 1 && (value.criticalDefects === undefined || value.criticalDefects === 0)) &&
    (value.acceptanceThreshold === null || (typeof value.acceptanceThreshold === 'number' && Number.isFinite(value.acceptanceThreshold))) &&
    (value.defectThreshold === null || (typeof value.defectThreshold === 'number' && Number.isFinite(value.defectThreshold))) &&
    typeof value.computedAt === 'string' && Number.isFinite(Date.parse(value.computedAt)) &&
    (value.methodologyVersion === 1
      ? value.passed === null && value.acceptanceThreshold === null && value.defectThreshold === null
      : typeof value.passed === 'boolean' && value.acceptanceThreshold !== null && (value.acceptanceThreshold as number) >= 0 && (value.acceptanceThreshold as number) <= 100 && value.defectThreshold !== null && (value.defectThreshold as number) >= 1 && (value.defectThreshold as number) <= 10);
}
function sameScoreSnapshot(left: InspectionScoreSnapshot | undefined, right: InspectionScoreSnapshot): boolean {
  if (!left) return false;
  return left.methodologyVersion === right.methodologyVersion &&
    left.qualityScore === right.qualityScore && left.completeness === right.completeness &&
    left.passed === right.passed && left.criticalDefects === right.criticalDefects &&
    left.acceptanceThreshold === right.acceptanceThreshold && left.defectThreshold === right.defectThreshold &&
    left.computedAt === right.computedAt;
}
function validInspectionItem(value: unknown, inspectionId: string, version: ScoringVersion, roomIds: string[]): value is InspectionItem {
  if (!isRecord(value) || !validId(value.id) || value.inspectionId !== inspectionId || !validId(value.templateItemId) ||
      typeof value.label !== 'string' || typeof value.defect !== 'string' || !Number.isInteger(value.order)) return false;
  const rating = value.rating;
  if (rating !== null && (!Number.isInteger(rating) || (rating as number) < 1 || (rating as number) > (version === 2 ? 10 : 5))) return false;
  if (value.weight !== undefined && (typeof value.weight !== 'number' || !Number.isFinite(value.weight) || value.weight <= 0)) return false;
  if (value.criticalDefect !== undefined && typeof value.criticalDefect !== 'boolean') return false;
  if (version === 1) {
    if (typeof value.notApplicable !== 'boolean' || value.notApplicable && rating !== null) return false;
    if (value.state !== undefined && (!['rated', 'not_applicable', 'not_inspected'].includes(value.state as string) ||
        (value.state === 'rated' ? rating === null : rating !== null) ||
        (value.state === 'not_applicable') !== value.notApplicable)) return false;
    return true;
  }
  return ['rated', 'not_applicable', 'not_inspected'].includes(value.state as string) &&
    typeof value.weight === 'number' && Number.isFinite(value.weight) && value.weight > 0 &&
    typeof value.criticalDefect === 'boolean' && validId(value.roomId) && roomIds.includes(value.roomId) &&
    (value.state === 'rated' ? rating !== null : rating === null) &&
    (value.notApplicable === undefined || typeof value.notApplicable === 'boolean' && value.notApplicable === (value.state === 'not_applicable'));
}
function validAction(value: unknown, inspectionId: string, itemIds: Set<string>): value is Action {
  return isRecord(value) && validId(value.id) && value.inspectionId === inspectionId &&
    typeof value.inspectionItemId === 'string' && itemIds.has(value.inspectionItemId) &&
    typeof value.description === 'string' && typeof value.dueDate === 'string' &&
    ['open', 'in_progress', 'done'].includes(value.status as string);
}
function validSnapshot(snapshot: InspectionSnapshot, inspections: Map<string, Inspection>, photos: Map<string, BackupPhoto>, rooms: Map<string, string>): boolean {
  const inspection = inspections.get(snapshot.inspectionId);
  const inspectionRoomIds = inspection?.roomIds ?? (inspection ? [inspection.roomId] : []);
  const inspectionRoomNames = inspection?.roomNames ?? (inspection ? [inspection.roomName] : []);
  if (!inspection || !Array.isArray(snapshot.items) || !Array.isArray(snapshot.actions) || !Array.isArray(snapshot.photoIds) ||
      !validId(snapshot.id) || snapshot.siteId !== inspection.siteId || snapshot.siteName !== inspection.siteName ||
      snapshot.roomName !== inspection.roomName || snapshot.templateId !== inspection.templateId || snapshot.templateTitle !== inspection.templateTitle ||
      snapshot.date !== inspection.date || snapshot.reference !== inspection.reference || snapshot.scoringVersion !== (inspection.scoringVersion ?? 1) ||
      !Number.isFinite(Date.parse(snapshot.date)) || !Number.isFinite(Date.parse(snapshot.completedAt)) ||
      !Array.isArray(snapshot.roomIds) || !snapshot.roomIds.length || !Array.isArray(snapshot.roomNames) ||
      snapshot.roomId !== snapshot.roomIds[0] || snapshot.roomIds.length !== snapshot.roomNames.length ||
      snapshot.roomIds.length !== inspectionRoomIds.length ||
      snapshot.roomIds.some((id, index) => !validId(id) || rooms.get(id) !== snapshot.siteId ||
        id !== inspectionRoomIds[index] || snapshot.roomNames[index] !== inspectionRoomNames[index]) ||
      ![1, 2].includes(snapshot.scoringVersion) || !validScoreSnapshot(snapshot.scoreSnapshot) ||
      snapshot.scoreSnapshot.methodologyVersion !== snapshot.scoringVersion || snapshot.scoreSnapshot.computedAt !== snapshot.completedAt) return false;
  if (snapshot.scoringVersion === 1 ? snapshot.scoringConfig !== null :
      !snapshot.scoringConfig || snapshot.scoringConfig.version !== 2 ||
      !Number.isFinite(snapshot.scoringConfig.acceptanceThreshold) || snapshot.scoringConfig.acceptanceThreshold < 0 || snapshot.scoringConfig.acceptanceThreshold > 100 ||
      !Number.isFinite(snapshot.scoringConfig.defectThreshold) || snapshot.scoringConfig.defectThreshold < 1 || snapshot.scoringConfig.defectThreshold > 10 ||
      inspection.scoringVersion !== 2 ||
      snapshot.scoringConfig.acceptanceThreshold !== inspection.scoringConfig.acceptanceThreshold ||
      snapshot.scoringConfig.defectThreshold !== inspection.scoringConfig.defectThreshold ||
      snapshot.scoreSnapshot.acceptanceThreshold !== snapshot.scoringConfig.acceptanceThreshold ||
      snapshot.scoreSnapshot.defectThreshold !== snapshot.scoringConfig.defectThreshold) return false;
  const validItems = snapshot.items.filter((item): item is InspectionItem =>
    validInspectionItem(item, snapshot.inspectionId, snapshot.scoringVersion, snapshot.roomIds));
  if (validItems.length !== snapshot.items.length || new Set(validItems.map((item) => item.id)).size !== validItems.length) return false;
  const itemIds = new Set(validItems.map((item) => item.id));
  if (snapshot.actions.some((action) => !validAction(action, snapshot.inspectionId, itemIds)) ||
      new Set(snapshot.actions.map((action) => action.id)).size !== snapshot.actions.length ||
      new Set(snapshot.photoIds).size !== snapshot.photoIds.length ||
      snapshot.photoIds.some((id) => {
        const photo = photos.get(id);
        return !photo || photo.inspectionId !== snapshot.inspectionId || !itemIds.has(photo.inspectionItemId);
      })) return false;
  const score = calculateInspectionScore(snapshot.items, snapshot.scoringConfig ?? { version: 2, acceptanceThreshold: 90, defectThreshold: 6 }, snapshot.scoringVersion);
  return score.qualityScore === snapshot.scoreSnapshot.qualityScore && score.completeness === snapshot.scoreSnapshot.completeness &&
    (snapshot.scoringVersion === 1 ? null : score.passed) === snapshot.scoreSnapshot.passed &&
    (snapshot.scoreSnapshot.criticalDefects === undefined || score.criticalDefects === snapshot.scoreSnapshot.criticalDefects);
}

export async function importBackup(file: Blob): Promise<void> {
  const { zip, entries } = await loadSafeZip(file);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) throw new Error('Invalid backup: manifest missing');
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(await readZipEntry(manifestFile, ZIP_LIMITS.manifestBytes))); } catch { throw new Error('Invalid backup: manifest unreadable'); }
  if (!isRecord(parsed) || parsed.format !== 'cleanaudit' || ![1, 2, 3].includes(parsed.version as number) || !isRecord(parsed.data)) throw new Error('Unsupported or invalid backup');
  const version = parsed.version as 1 | 2 | 3;
  const source = parsed.data;
  const backup = {
    sites: rows<Site>(source, 'sites', ['name', 'address']),
    rooms: rows<Room>(source, 'rooms', ['siteId', 'name']),
    templates: rows<Template>(source, 'templates', ['title']),
    templateItems: rows<TemplateItem>(source, 'templateItems', ['templateId', 'label'], ['order']),
    inspections: rows<Inspection>(source, 'inspections', ['siteId', 'siteName', 'roomId', 'roomName', 'templateId', 'templateTitle', 'date'], [], ['completed']),
    inspectionItems: rows<InspectionItem>(source, 'inspectionItems', ['inspectionId', 'templateItemId', 'label'], ['order']),
    photos: rows<BackupPhoto>(source, 'photos', ['inspectionId', 'inspectionItemId', 'name', 'type']),
    actions: rows<Action>(source, 'actions', ['inspectionId', 'inspectionItemId', 'description', 'dueDate', 'status']),
    settings: version === 1 && source.settings === undefined ? [] : rows<BackupSettings>(source, 'settings', ['organizationName']),
    inspectionSnapshots: version === 3 ? rows<InspectionSnapshot>(source, 'inspectionSnapshots', ['inspectionId', 'completedAt', 'siteId', 'siteName', 'roomId', 'roomName', 'templateId', 'templateTitle', 'date']) : [],
  };
  if (version < 3) {
    const groupBy = <T extends { inspectionId: string }>(rows: T[]): Map<string, T[]> => {
      const groups = new Map<string, T[]>();
      for (const row of rows) { const group = groups.get(row.inspectionId) ?? []; group.push(row); groups.set(row.inspectionId, group); }
      return groups;
    };
    const itemsByInspection = groupBy(backup.inspectionItems);
    const actionsByInspection = groupBy(backup.actions);
    const photosByInspection = groupBy(backup.photos);
    backup.inspectionSnapshots = backup.inspections.filter((inspection) => inspection.completed).map((inspection) => {
      const snapshot = makeInspectionSnapshot(
        inspection, itemsByInspection.get(inspection.id) ?? [], actionsByInspection.get(inspection.id) ?? [],
        (photosByInspection.get(inspection.id) ?? []).map((photo) => photo.id), `m3-restore-${inspection.id}`,
        inspection.scoreSnapshot?.computedAt ?? inspection.date,
      );
      if (inspection.scoreSnapshot) snapshot.scoreSnapshot = inspection.scoreSnapshot;
      else inspection.scoreSnapshot = snapshot.scoreSnapshot;
      return snapshot;
    });
  }
  const unique = (values: { id: string }[]): boolean => new Set(values.map((row) => row.id)).size === values.length && values.every((row) => validId(row.id));
  const siteIds = new Set(backup.sites.map((row) => row.id));
  const templateIds = new Set(backup.templates.map((row) => row.id));
  const inspectionIds = new Set(backup.inspections.map((row) => row.id));
  const inspectionById = new Map(backup.inspections.map((row) => [row.id, row]));
  const roomsForInspection = new Map(backup.rooms.map(({ id, siteId }) => [id, siteId]));
  const itemInspection = new Map(backup.inspectionItems.map(({ id, inspectionId }) => [id, inspectionId]));
  const photosById = new Map(backup.photos.map((photo) => [photo.id, photo]));
  const latestSnapshotByInspection = new Map<string, InspectionSnapshot>();
  for (const snapshot of backup.inspectionSnapshots) {
    const latest = latestSnapshotByInspection.get(snapshot.inspectionId);
    if (!latest || Date.parse(snapshot.completedAt) > Date.parse(latest.completedAt)) latestSnapshotByInspection.set(snapshot.inspectionId, snapshot);
  }
  const invalidInspection = backup.inspections.some((row) => {
    const inspection = row as Inspection & Record<string, unknown>;
    const roomIds = inspection.roomIds ?? [inspection.roomId];
    const scoreSnapshot = inspection.scoreSnapshot;
    const scoreHistory = inspection.scoreHistory;
    return !Array.isArray(roomIds) || !roomIds.length || roomIds.some((id) => !validId(id)) ||
      new Set(roomIds).size !== roomIds.length || !validId(inspection.roomId) || roomIds[0] !== inspection.roomId ||
      roomIds.some((id) => roomsForInspection.get(id as string) !== inspection.siteId) ||
      inspection.roomNames !== undefined && (!Array.isArray(inspection.roomNames) || inspection.roomNames.length !== roomIds.length || inspection.roomNames.some((name) => typeof name !== 'string')) ||
      inspection.scoringVersion !== undefined && ![1, 2].includes(inspection.scoringVersion as number) ||
      version === 1 && inspection.scoringVersion === 2 || !templateIds.has(inspection.templateId) ||
      !Number.isFinite(Date.parse(inspection.date)) || inspection.reference !== undefined && typeof inspection.reference !== 'string' ||
      scoreSnapshot !== undefined && (!validScoreSnapshot(scoreSnapshot) || !isRecord(scoreSnapshot) || scoreSnapshot.methodologyVersion !== (inspection.scoringVersion ?? 1)) ||
      scoreHistory !== undefined && (!Array.isArray(scoreHistory) || scoreHistory.some((snapshot) => !validScoreSnapshot(snapshot))) ||
      (inspection.scoringVersion === 2 && (!isRecord(inspection.scoringConfig) || inspection.scoringConfig.version !== 2 ||
        typeof inspection.scoringConfig.acceptanceThreshold !== 'number' || !Number.isFinite(inspection.scoringConfig.acceptanceThreshold) ||
        inspection.scoringConfig.acceptanceThreshold < 0 || inspection.scoringConfig.acceptanceThreshold > 100 ||
        typeof inspection.scoringConfig.defectThreshold !== 'number' || !Number.isFinite(inspection.scoringConfig.defectThreshold) ||
        inspection.scoringConfig.defectThreshold < 1 || inspection.scoringConfig.defectThreshold > 10)) ||
      version === 3 && inspection.completed &&
        (!latestSnapshotByInspection.has(inspection.id) || !scoreSnapshot ||
          !sameScoreSnapshot(scoreSnapshot, latestSnapshotByInspection.get(inspection.id)!.scoreSnapshot));
  });
  if (!tables.every((name) => unique(backup[name])) || backup.settings.length > 1 ||
      backup.settings.some((setting) => setting.id !== 'organization' ||
        (setting.logoType !== undefined && (typeof setting.logoType !== 'string' || !setting.logoType.startsWith('image/')))) ||
      backup.rooms.some((row) => !siteIds.has(row.siteId)) ||
      backup.templateItems.some((row) => !templateIds.has(row.templateId) || !Number.isInteger(row.order) ||
        (row.weight !== undefined && (typeof row.weight !== 'number' || !Number.isFinite(row.weight) || row.weight <= 0)) ||
        (row.criticalDefect !== undefined && typeof row.criticalDefect !== 'boolean')) ||
      invalidInspection ||
      backup.inspectionItems.some((row) => {
        const inspection = inspectionById.get(row.inspectionId);
        const versionForInspection = inspection?.scoringVersion ?? 1;
        const roomIds = inspection?.roomIds ?? [inspection?.roomId];
        return !inspectionIds.has(row.inspectionId) || !Number.isInteger(row.order) ||
          !validInspectionItem(row, row.inspectionId, versionForInspection, roomIds as string[]);
      }) ||
      backup.photos.some((photo) => !inspectionIds.has(photo.inspectionId) || itemInspection.get(photo.inspectionItemId) !== photo.inspectionId ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,255}$/.test(photo.id) || photo.id === '.' || photo.id === '..') ||
      backup.actions.some((row) => !inspectionIds.has(row.inspectionId) ||
        itemInspection.get(row.inspectionItemId) !== row.inspectionId ||
        !['open', 'in_progress', 'done'].includes(row.status)) ||
      backup.inspectionSnapshots.some((snapshot) => !validSnapshot(snapshot, inspectionById, photosById, roomsForInspection))) {
    throw new Error('Invalid backup references or values');
  }
  const expectedEntries = new Set(['manifest.json', ...backup.photos.map((photo) => `photos/${photo.id}`)]);
  const expectedDirectories = new Set<string>();
  if (backup.photos.length) expectedDirectories.add('photos/');
  if (backup.settings.some((setting) => setting.logoType !== undefined)) {
    expectedEntries.add('settings/organization-logo');
    expectedDirectories.add('settings/');
  }
  const files = [...entries.keys()].filter((name) => !name.endsWith('/'));
  if (files.length !== expectedEntries.size || files.some((name) => !expectedEntries.has(name)) ||
      [...entries.keys()].some((name) => name.endsWith('/') && !expectedDirectories.has(name))) {
    throw new Error('Backup archive contents do not match its manifest');
  }
  let expandedSize = 0;
  const readEntry = async (entry: JSZip.JSZipObject, limit: number): Promise<Uint8Array> => {
    const bytes = await readZipEntry(entry, limit);
    expandedSize += bytes.byteLength;
    if (expandedSize > ZIP_LIMITS.expandedBytes) throw new Error('Backup expands beyond supported limits');
    return bytes;
  };
  const photos: Photo[] = [];
  for (const photo of backup.photos) {
    const entry = zip.file(`photos/${photo.id}`);
    if (!entry) throw new Error('Invalid backup photo');
    const blob = await normalizePhoto(new Blob([await readEntry(entry, ZIP_LIMITS.photoBytes)], { type: photo.type }));
    photos.push({ ...photo, type: blob.type, metadataStripped: true, blob: await blob.arrayBuffer() });
  }
  const settings: Settings[] = [];
  for (const { logoType, ...setting } of backup.settings) {
    if (logoType === undefined) { settings.push(setting); continue; }
    const entry = zip.file('settings/organization-logo');
    if (!entry) throw new Error('Invalid backup logo');
    const logo = await normalizePhoto(new Blob([await readEntry(entry, ZIP_LIMITS.photoBytes)], { type: logoType }));
    settings.push({ ...setting, logo: await logo.arrayBuffer() });
  }
  await db.transaction('rw', [db.sites, db.rooms, db.templates, db.templateItems, db.inspections, db.inspectionItems, db.photos, db.actions, db.settings, db.inspectionSnapshots], async () => {
    await Promise.all(tables.map((name) => db.table(name).clear()));
    await db.sites.bulkAdd(backup.sites); await db.rooms.bulkAdd(backup.rooms); await db.templates.bulkAdd(backup.templates);
    await db.templateItems.bulkAdd(backup.templateItems); await db.inspections.bulkAdd(backup.inspections);
    await db.inspectionItems.bulkAdd(backup.inspectionItems); await db.photos.bulkAdd(photos); await db.actions.bulkAdd(backup.actions);
    await db.settings.bulkAdd(settings); await db.inspectionSnapshots.bulkAdd(backup.inspectionSnapshots);
  });
}
