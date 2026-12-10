import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { db, newId, saveInspection, addInspectionAction, addInspectionPhoto, completeInspection as completeInspectionRecord, deleteInspectionAction, reopenInspection as reopenInspectionRecord, removeRoom, removeSite, updateInspectionAction, updateInspectionItem as persistInspectionItem, type Action, type Inspection, type InspectionItem, type InspectionSnapshot, type Photo, type RatingState, type Room, type ScoringConfig, type Settings, type Site, type Template, type TemplateItem } from './db';
import { exportBackup, importBackup } from './lib/backup';
import { exportInspectionsCsv, exportTemplate, importTemplate } from './lib/transfer';
import { calculateInspectionScore } from './lib/scoring';
import { imageBlob, normalizePhoto } from './lib/photo';
import { duplicateExampleTemplate, loadExampleTemplates, type ExampleTemplate } from './lib/templates';
import { updateSW } from './lib/service-worker';

type Rows = { sites: Site[]; rooms: Room[]; templates: Template[]; templateItems: TemplateItem[]; inspections: Inspection[]; inspectionItems: InspectionItem[]; photos: Photo[]; actions: Action[] };
const empty: Rows = { sites: [], rooms: [], templates: [], templateItems: [], inspections: [], inspectionItems: [], photos: [], actions: [] };
const defaultConfig: ScoringConfig = { version: 2, acceptanceThreshold: 90, defectThreshold: 6 };
type View = 'dashboard' | 'manage' | 'settings';

export default function App() {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<Rows>(empty);
  const [error, setError] = useState('');
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [historySnapshots, setHistorySnapshots] = useState<InspectionSnapshot[]>([]);
  const [view, setView] = useState<View>('dashboard');
  const [siteName, setSiteName] = useState(''); const [address, setAddress] = useState('');
  const [roomName, setRoomName] = useState(''); const [roomSite, setRoomSite] = useState('');
  const [templateTitle, setTemplateTitle] = useState(''); const [itemLabels, setItemLabels] = useState<Record<string, string>>({});
  const [examples, setExamples] = useState<ExampleTemplate[]>([]);
  const [startSite, setStartSite] = useState(''); const [startRooms, setStartRooms] = useState<string[]>([]); const [startTemplate, setStartTemplate] = useState('');
  const [acceptanceThreshold, setAcceptanceThreshold] = useState('90'); const [defectThreshold, setDefectThreshold] = useState('6');
  const [actionText, setActionText] = useState<Record<string, string>>({}); const [actionDue, setActionDue] = useState<Record<string, string>>({});
  const [organizationName, setOrganizationName] = useState('');
  const [organizationLogo, setOrganizationLogo] = useState<Blob | ArrayBuffer | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [lastBackup, setLastBackup] = useState(() => localStorage.getItem('cleanaudit-last-backup') ?? '');
  const [storagePersistent, setStoragePersistent] = useState<boolean | null>(null);
  const message = useCallback((e: unknown): string => e instanceof DOMException && e.name === 'QuotaExceededError' ? t('storageError') : e instanceof Error ? e.message : t('storageError'), [t]);
  const refresh = useCallback(async (): Promise<void> => {
    try { const photos = active ? db.photos.where('inspectionId').equals(active).toArray() : Promise.resolve([]); const snapshots = active ? db.inspectionSnapshots.where('inspectionId').equals(active).sortBy('completedAt') : Promise.resolve([]); const values = await Promise.all([db.sites.toArray(), db.rooms.toArray(), db.templates.toArray(), db.templateItems.toArray(), db.inspections.orderBy('date').reverse().toArray(), db.inspectionItems.toArray(), photos, db.actions.toArray(), db.settings.get('organization'), snapshots]); if (!settingsLoaded) { setOrganizationName(values[8]?.organizationName ?? ''); setOrganizationLogo(values[8]?.logo ?? null); setSettingsLoaded(true); } setHistorySnapshots(values[9]); setData({ sites: values[0], rooms: values[1], templates: values[2], templateItems: values[3], inspections: values[4], inspectionItems: values[5], photos: values[6], actions: values[7] }); }
    catch (e) { setError(message(e)); }
  }, [active, message, settingsLoaded]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const showUpdate = (): void => setUpdateAvailable(true);
    window.addEventListener('cleanaudit:update-available', showUpdate);
    return () => window.removeEventListener('cleanaudit:update-available', showUpdate);
  }, []);
  useEffect(() => {
    if (view !== 'manage') return;
    let activeEffect = true;
    void loadExampleTemplates(i18n.language).then((value) => { if (activeEffect) setExamples(value); }).catch((e) => { if (activeEffect) setError(message(e)); });
    return () => { activeEffect = false; };
  }, [view, i18n.language, message]);
  useEffect(() => { if (navigator.storage?.persisted) void navigator.storage.persisted().then(setStoragePersistent).catch(() => setStoragePersistent(false)); }, []);
  const current = data.inspections.find((inspection) => inspection.id === active);
  const currentItems = useMemo(() => data.inspectionItems.filter((item) => item.inspectionId === active).sort((a, b) => (a.roomId ?? '').localeCompare(b.roomId ?? '') || a.order - b.order), [data.inspectionItems, active]);
  const currentItemsByRoom = useMemo(() => {
    const grouped = new Map<string, InspectionItem[]>();
    for (const item of currentItems) {
      const roomId = item.roomId ?? current?.roomId;
      if (!roomId) continue;
      const roomItems = grouped.get(roomId);
      if (roomItems) roomItems.push(item); else grouped.set(roomId, [item]);
    }
    return grouped;
  }, [currentItems, current?.roomId]);
  const currentVersion = current?.scoringVersion ?? 1;
  const currentConfig = current?.scoringVersion === 2 ? current.scoringConfig : defaultConfig;
  const currentScore = current ? current.completed && current.scoreSnapshot
    ? { qualityScore: current.scoreSnapshot.qualityScore, completeness: current.scoreSnapshot.completeness, passed: current.scoreSnapshot.passed, criticalDefects: current.scoreSnapshot.criticalDefects ?? calculateInspectionScore(currentItems, currentConfig, currentVersion).criticalDefects }
    : calculateInspectionScore(currentItems, currentConfig, currentVersion) : null;
  const messageRun = async (work: () => Promise<void>): Promise<void> => { setError(''); try { await work(); await refresh(); } catch (e) { setError(`${t('error')}: ${message(e)}`); } };
  async function addSite(event: React.FormEvent): Promise<void> { event.preventDefault(); if (!siteName.trim()) return setError(t('invalid')); await messageRun(async () => { await db.sites.add({ id: newId(), name: siteName.trim(), address: address.trim() }); setSiteName(''); setAddress(''); }); }
  async function addRoom(event: React.FormEvent): Promise<void> { event.preventDefault(); if (!roomName.trim() || !roomSite) return setError(t('invalid')); await messageRun(async () => { await db.rooms.add({ id: newId(), name: roomName.trim(), siteId: roomSite }); setRoomName(''); }); }
  async function addTemplate(event: React.FormEvent): Promise<void> { event.preventDefault(); if (!templateTitle.trim()) return setError(t('invalid')); await messageRun(async () => { await db.templates.add({ id: newId(), title: templateTitle.trim() }); setTemplateTitle(''); }); }
  async function deleteSite(site: Site): Promise<void> { if (!window.confirm(t('confirmDelete'))) return; await messageRun(async () => { if (!await removeSite(site.id)) throw new Error(t('used')); }); }
  async function deleteRoom(room: Room): Promise<void> { if (!window.confirm(t('confirmDelete'))) return; await messageRun(async () => { if (!await removeRoom(room.id)) throw new Error(t('used')); }); }
  async function deleteTemplate(template: Template): Promise<void> { if (!window.confirm(t('confirmDelete'))) return; await messageRun(async () => { await db.transaction('rw', db.templates, db.templateItems, async () => { await db.templateItems.where('templateId').equals(template.id).delete(); await db.templates.delete(template.id); }); }); }
  async function addTemplateItem(template: Template, event: React.FormEvent): Promise<void> { event.preventDefault(); const label = (itemLabels[template.id] ?? '').trim(); if (!label) return setError(t('invalid')); await messageRun(async () => { const count = await db.templateItems.where('templateId').equals(template.id).count(); await db.templateItems.add({ id: newId(), templateId: template.id, label, order: count, weight: 1, criticalDefect: false }); setItemLabels({ ...itemLabels, [template.id]: '' }); }); }
  async function reorder(item: TemplateItem, offset: number): Promise<void> { await messageRun(async () => { const items = await db.templateItems.where('templateId').equals(item.templateId).sortBy('order'); const index = items.findIndex((entry) => entry.id === item.id); const next = index + offset; if (next < 0 || next >= items.length) return; [items[index].order, items[next].order] = [items[next].order, items[index].order]; await db.templateItems.bulkPut(items); }); }
  async function beginInspection(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    const site = data.sites.find((entry) => entry.id === startSite);
    const rooms = data.rooms.filter((room) => startRooms.includes(room.id) && room.siteId === startSite);
    const template = data.templates.find((entry) => entry.id === startTemplate);
    const acceptance = Number(acceptanceThreshold); const defect = Number(defectThreshold);
    if (!site || !rooms.length || rooms.length !== startRooms.length || !template || !acceptanceThreshold.trim() || !defectThreshold.trim() || !Number.isFinite(acceptance) || acceptance < 0 || acceptance > 100 || !Number.isFinite(defect) || defect < 1 || defect > 10) return setError(t('invalid'));
    await messageRun(async () => {
      const source = await db.templateItems.where('templateId').equals(template.id).sortBy('order');
      if (!source.length) throw new Error(t('noCriteria'));
      const date = new Date().toISOString();
      const reference = `CA-${date.slice(0, 10).replaceAll('-', '')}-${newId().slice(0, 8).toUpperCase()}`;
      const inspection: Inspection = { id: newId(), siteId: site.id, siteName: site.name, roomId: rooms[0].id, roomName: rooms.map((room) => room.name).join(', '), roomIds: rooms.map((room) => room.id), roomNames: rooms.map((room) => room.name), templateId: template.id, templateTitle: template.title, date, completed: false, reference, scoringVersion: 2, scoringConfig: { version: 2, acceptanceThreshold: acceptance, defectThreshold: defect } };
      const snapshots = rooms.flatMap((room) => source.map((item, order) => ({ id: newId(), inspectionId: inspection.id, templateItemId: item.id, label: item.label, order, rating: null, notApplicable: false, defect: '', state: 'not_inspected' as RatingState, weight: item.weight ?? 1, criticalDefect: item.criticalDefect ?? false, roomId: room.id })));
      await saveInspection(inspection, snapshots);
      setActive(inspection.id); setView('manage');
    });
  }
  async function updateItem(item: InspectionItem, change: Partial<InspectionItem>): Promise<void> { if (current?.completed) return; await messageRun(async () => { await persistInspectionItem(item, change); }); }
  async function addPhoto(item: InspectionItem, file?: File): Promise<void> {
    if (!file) return;
    if (!file.type.startsWith('image/')) return setError(t('invalid'));
    await messageRun(async () => {
      let blob: Blob;
      try { blob = await normalizePhoto(file); } catch { throw new Error(t('photoError')); }
      await addInspectionPhoto({ id: newId(), inspectionId: item.inspectionId, inspectionItemId: item.id, name: file.name, type: blob.type, blob, metadataStripped: true });
    });
  }
  async function addAction(item: InspectionItem): Promise<void> { const description = (actionText[item.id] ?? '').trim(); if (!description) return setError(t('invalid')); await messageRun(async () => { await addInspectionAction({ id: newId(), inspectionId: item.inspectionId, inspectionItemId: item.id, description, dueDate: actionDue[item.id] ?? '', status: 'open' }); setActionText({ ...actionText, [item.id]: '' }); }); }
  async function completeInspection(): Promise<void> {
    if (!current) return;
    await messageRun(async () => { await completeInspectionRecord(current.id); setActive(null); });
  }
  async function reopenInspection(): Promise<void> {
    if (!current) return;
    await messageRun(async () => { await reopenInspectionRecord(current.id); });
  }
  async function saveOrganization(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    await messageRun(async () => {
      const settings: Settings = { id: 'organization', organizationName: organizationName.trim() };
      if (organizationLogo) {
        try { settings.logo = await (await normalizePhoto(imageBlob(organizationLogo, 'image/jpeg'))).arrayBuffer(); }
        catch { throw new Error(t('logoError')); }
      }
      await db.settings.put(settings);
    });
  }
  function chooseLogo(file?: File): void { if (!file) return; if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return setError(t('logoError')); setOrganizationLogo(file); }
  async function persistStorage(): Promise<void> { try { const persisted = await navigator.storage?.persist?.(); setStoragePersistent(Boolean(persisted)); } catch (e) { setError(message(e)); } }
  async function backup(): Promise<void> { await messageRun(async () => { const file = await exportBackup(); downloadFile(file, `cleanaudit-backup-${new Date().toISOString().slice(0, 10)}.zip`); const stamp = new Date().toISOString(); localStorage.setItem('cleanaudit-last-backup', stamp); setLastBackup(stamp); }); }
  async function restore(file?: File): Promise<void> { if (!file || !window.confirm(t('confirm'))) return; await messageRun(async () => { try { await importBackup(file); } catch { throw new Error(t('invalidBackup')); } localStorage.removeItem('cleanaudit-last-backup'); setLastBackup(''); setActive(null); setSettingsLoaded(false); }); }
  async function createInspectionReport(inspection: Inspection, snapshotId?: string): Promise<void> {
    await messageRun(async () => {
      const snapshot = snapshotId
        ? await db.inspectionSnapshots.get(snapshotId)
        : inspection.completed
          ? (await db.inspectionSnapshots.where('inspectionId').equals(inspection.id).sortBy('completedAt')).at(-1)
          : undefined;
      if (snapshotId && (!snapshot || snapshot.inspectionId !== inspection.id)) throw new Error(t('invalid'));
      // Keep PDF code off startup; Vite's precache retains the chunk for offline reports.
      const { createReport } = await import('./lib/report');
      await createReport(inspection, i18n.language, snapshot);
    });
  }
  async function loadDemo(): Promise<void> {
    await messageRun(async () => {
      const siteId = newId(); const siteLabel = t('demoSite'); const roomNames = [t('demoRoomNorth'), t('demoRoomSouth')]; const rooms = roomNames.map((name) => ({ id: newId(), siteId, name }));
      const templateId = newId(); const templateTitle = t('demoTemplate'); const source = [t('demoFloor'), t('demoRestroom'), t('demoWaste')].map((label, order) => ({ id: newId(), templateId, label, order, weight: 1, criticalDefect: order === 1 }));
      const inspectionId = newId(); const date = new Date().toISOString();
      const inspection: Inspection = { id: inspectionId, siteId, siteName: siteLabel, roomId: rooms[0].id, roomName: roomNames.join(', '), roomIds: rooms.map((room) => room.id), roomNames, templateId, templateTitle, date, completed: false, reference: `CA-DEMO-${newId().slice(0, 8).toUpperCase()}`, scoringVersion: 2, scoringConfig: defaultConfig };
      const inspectionItems: InspectionItem[] = rooms.flatMap((room, roomIndex) => source.map((item, order) => { const rated = roomIndex === 0 && order === 0 || roomIndex === 1 && order === 1; return { id: newId(), inspectionId, templateItemId: item.id, label: item.label, order, rating: roomIndex === 0 && order === 0 ? 5 : roomIndex === 1 && order === 1 ? 4 : null, notApplicable: false, defect: roomIndex === 1 && order === 1 ? t('demoDefect') : '', state: rated ? 'rated' as RatingState : 'not_inspected' as RatingState, weight: item.weight, criticalDefect: item.criticalDefect, roomId: room.id }; }));
      await db.transaction('rw', [db.sites, db.rooms, db.templates, db.templateItems, db.inspections, db.inspectionItems, db.actions], async () => { await db.sites.add({ id: siteId, name: siteLabel, address: t('demoAddress') }); await db.rooms.bulkAdd(rooms); await db.templates.add({ id: templateId, title: templateTitle }); await db.templateItems.bulkAdd(source); await db.inspections.add(inspection); await db.inspectionItems.bulkAdd(inspectionItems); await db.actions.add({ id: newId(), inspectionId, inspectionItemId: inspectionItems.find((item) => item.defect)!.id, description: t('demoAction'), dueDate: '', status: 'open' }); });
    });
  }
  function setLanguage(language: string): void { localStorage.setItem('cleanaudit-language', language); void i18n.changeLanguage(language); }

  const dateLabel = (date: string): string => new Intl.DateTimeFormat(i18n.language).format(new Date(date));
  const getScore = (inspection: Inspection, items: InspectionItem[]) => inspection.completed && inspection.scoreSnapshot
    ? { qualityScore: inspection.scoreSnapshot.qualityScore, completeness: inspection.scoreSnapshot.completeness, passed: inspection.scoreSnapshot.passed, criticalDefects: inspection.scoreSnapshot.criticalDefects ?? calculateInspectionScore(items, inspection.scoringVersion === 2 ? inspection.scoringConfig : defaultConfig, inspection.scoringVersion ?? 1).criticalDefects }
    : calculateInspectionScore(items, inspection.scoringVersion === 2 ? inspection.scoringConfig : defaultConfig, inspection.scoringVersion ?? 1);
  const unresolvedActions = data.actions.filter((action) => action.status !== 'done');
  const inspectionsById = new Map(data.inspections.map((inspection) => [inspection.id, inspection]));
  const actionsByItem = new Map<string, Action[]>();
  for (const action of data.actions) { const actions = actionsByItem.get(action.inspectionItemId); if (actions) actions.push(action); else actionsByItem.set(action.inspectionItemId, [action]); }
  const roomsById = new Map(data.rooms.map((room) => [room.id, room]));
  const photosByItem = new Map<string, Photo[]>();
  for (const photo of data.photos) { const photos = photosByItem.get(photo.inspectionItemId); if (photos) photos.push(photo); else photosByItem.set(photo.inspectionItemId, [photo]); }
  const openDefectRows = data.inspectionItems.flatMap((item) => { const inspection = inspectionsById.get(item.inspectionId); if (!inspection) return []; const allActions = actionsByItem.get(item.id) ?? []; const actions = allActions.filter((action) => action.status !== 'done'); const issue = Boolean(item.defect) || item.rating !== null && item.rating <= (inspection.scoringVersion === 2 ? inspection.scoringConfig.defectThreshold : 2); return (allActions.length ? actions.length > 0 : issue) ? [{ item, inspection, actions }] : []; });
  const saveLastBackupLabel = lastBackup ? dateLabel(lastBackup) : '';

  return <main className="shell">
    <header><div className="settings-row">{organizationLogo && <BlobPreview blob={organizationLogo} className="organization-logo" alt={t('logoPreview')}/>}<div><h1>{organizationName || t('app')}</h1><p>{t('offline')}</p></div></div><label className="language">{t('language')} <select data-testid="language-select" aria-label={t('language')} value={i18n.language.slice(0, 2)} onChange={(event) => setLanguage(event.target.value)}><option value="de">Deutsch</option><option value="en">English</option><option value="tr">Türkçe</option><option value="uk">Українська</option></select></label></header>
    <nav className="primary-nav" aria-label={t('nav')}>{(['dashboard', 'manage', 'settings'] as const).map((tab) => <button key={tab} aria-current={view === tab ? 'page' : undefined} disabled={Boolean(active)} onClick={() => setView(tab)}>{t(tab)}</button>)}</nav>
    {error && <p className="error" role="alert">{error}<button onClick={() => setError('')}>×</button></p>}
    {updateAvailable && <p className="update-notice" role="status">{t('updateAvailable')} <button onClick={() => { if (window.confirm(t('updateConfirm'))) void updateSW(true).catch((e) => setError(message(e))); }}>{t('applyUpdate')}</button></p>}
    {active && current && <section className="inspection">
      <div className="row"><div><h2>{current.siteName} / {(current.roomNames ?? [current.roomName]).join(', ')}</h2><p>{current.reference && `${t('reference')}: ${current.reference} · `}{current.templateTitle} · {dateLabel(current.date)}</p><p>{t(currentVersion === 1 ? 'version1' : 'version2')}</p></div><div><button onClick={() => void createInspectionReport(current)}>{t('report')}</button><button onClick={() => setActive(null)}>{t('cancel')}</button></div></div>
      <div className="dashboard-grid">
        <div className="stat-card"><span>{t('buildingScore')}</span><strong data-testid="inspection-quality-score">{currentScore?.qualityScore == null ? t('unrated') : `${Math.round(currentScore.qualityScore)} / 100`}</strong><span data-testid="inspection-pass" className="score-status">{currentVersion === 1 ? t('notAssessed') : currentScore?.passed ? t('passed') : t('notPassed')}</span></div>
        <div className="stat-card"><span>{t('completeness')}</span><strong data-testid="inspection-completeness">{Math.round((currentScore?.completeness ?? 0) * 100)}%</strong><div className="progress-track" role="progressbar" data-testid="inspection-progress" aria-label={t('progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((currentScore?.completeness ?? 0) * 100)}><span style={{ width: `${Math.round((currentScore?.completeness ?? 0) * 100)}%` }}/></div><small>{t('defectCount', { count: currentScore?.criticalDefects ?? 0 })}</small></div>
      </div>
      <h3>{t('roomScores')}</h3>
      {(current.roomIds ?? [current.roomId]).map((roomId) => { const room = roomsById.get(roomId); const items = currentItemsByRoom.get(roomId) ?? []; const result = calculateInspectionScore(items, currentConfig, currentVersion); return <article key={roomId}><div className="row"><strong>{room?.name ?? current.roomNames?.[current.roomIds?.indexOf(roomId) ?? 0] ?? current.roomName}</strong><span data-testid={`per-room-score-${roomId}`}>{result.qualityScore == null ? t('unrated') : `${Math.round(result.qualityScore)} / 100`} · {t('completeness')}: {Math.round(result.completeness * 100)}%</span></div></article>; })}
      {current.scoreHistory?.length ? <section><h3>{t('scoreHistory')}</h3>{current.scoreHistory.map((snapshot, index) => <p key={`${snapshot.computedAt}-${index}`}>{t('historicalScore', { number: index + 1, date: dateLabel(snapshot.computedAt), score: snapshot.qualityScore == null ? t('unrated') : `${Math.round(snapshot.qualityScore)} / 100`, status: snapshot.passed === null ? t('notAssessed') : snapshot.passed ? t('passed') : t('notPassed') })}</p>)}</section> : null}
      {historySnapshots.length > 0 && <section><h3>{t('inspectionHistory')}</h3>{historySnapshots.map((snapshot, index) => <article key={snapshot.id}><div className="row"><span>{t('historicalScore', { number: index + 1, date: dateLabel(snapshot.completedAt), score: snapshot.scoreSnapshot.qualityScore == null ? t('unrated') : `${Math.round(snapshot.scoreSnapshot.qualityScore)} / 100`, status: snapshot.scoreSnapshot.passed === null ? t('notAssessed') : snapshot.scoreSnapshot.passed ? t('passed') : t('notPassed') })}</span><button onClick={() => void createInspectionReport(current, snapshot.id)}>{t('historicalReport')}</button></div></article>)}</section>}
      {currentItems.length === 0 && <p className="empty-state">{t('noCriteria')}</p>}
      {currentItems.map((item) => {
        const state = item.state ?? (item.notApplicable ? 'not_applicable' : item.rating === null ? 'not_inspected' : 'rated');
        const legacy = currentVersion === 1;
        const locked = current.completed;
        const hasDefect = Boolean(item.defect) || item.rating !== null && (legacy ? item.rating <= 2 : item.rating <= currentConfig.defectThreshold) || item.criticalDefect || actionsByItem.has(item.id) || photosByItem.has(item.id);
        return <article key={item.id}>
          <div className="row"><div><h3>{item.label}</h3><small>{roomsById.get(item.roomId ?? current.roomId)?.name ?? current.roomName}</small></div>{currentVersion === 2 && <label className="critical"><input type="checkbox" checked={Boolean(item.criticalDefect)} disabled={locked} onChange={(event) => void updateItem(item, { criticalDefect: event.target.checked })}/>{t('criticalDefect')}</label>}</div>
          {legacy ? <label>{t('rating')} <select disabled={locked} value={item.notApplicable ? 'na' : item.rating ?? ''} onChange={(event) => void updateItem(item, event.target.value === 'na' ? { notApplicable: true, rating: null, state: 'not_applicable' } : { notApplicable: false, rating: Number(event.target.value), state: 'rated' })}><option value="">—</option>{[1, 2, 3, 4, 5].map((number) => <option key={number} value={number}>{number}</option>)}<option value="na">{t('na')}</option></select></label> : <>
            <fieldset className="rating-fieldset" data-testid={`rating-${item.id}`}><legend>{t('rating')}: {item.label}</legend><div className="rating-grid">{Array.from({ length: 10 }, (_, index) => index + 1).map((number) => <button type="button" key={number} aria-label={t('ratingValue', { value: number })} aria-pressed={state === 'rated' && item.rating === number} disabled={locked} onClick={() => void updateItem(item, { state: 'rated', rating: number, notApplicable: false })}>{number}</button>)}</div><div className="rating-scale-labels"><span>1 · {t('scaleLow')}</span><span>10 · {t('scaleHigh')}</span></div></fieldset>
            <div className="state-buttons"><button type="button" aria-pressed={state === 'not_applicable'} disabled={locked} onClick={() => void updateItem(item, { state: 'not_applicable', rating: null, notApplicable: true })}>{t('na')}</button><button type="button" aria-pressed={state === 'not_inspected'} disabled={locked} onClick={() => void updateItem(item, { state: 'not_inspected', rating: null, notApplicable: false })}>{t('notInspected')}</button></div>
            <label>{t('weight')} <input type="number" min="0.01" step="0.1" defaultValue={item.weight ?? 1} aria-label={`${t('weight')}: ${item.label}`} disabled={locked} onBlur={(event) => { const weight = Number(event.currentTarget.value); if (!Number.isFinite(weight) || weight <= 0) { event.currentTarget.value = String(item.weight ?? 1); return; } if (weight !== item.weight) void updateItem(item, { weight }); }}/></label>
          </>}
          {hasDefect && <>
            <textarea aria-label={t('defect')} placeholder={t('defect')} value={item.defect} disabled={locked} onChange={(event) => void updateItem(item, { defect: event.target.value })}/>
            <label className="file-button">{t('photo')}<input type="file" accept="image/*" disabled={locked} onChange={(event) => { void addPhoto(item, event.target.files?.[0]); event.currentTarget.value = ''; }}/></label>
            <div className="photos">{(photosByItem.get(item.id) ?? []).map((photo) => <PhotoPreview key={photo.id} photo={photo}/>)}</div>
            {!locked && <div className="action-form"><input aria-label={t('action')} placeholder={t('action')} value={actionText[item.id] ?? ''} onChange={(event) => setActionText({ ...actionText, [item.id]: event.target.value })}/><input type="date" aria-label={t('due')} value={actionDue[item.id] ?? ''} onChange={(event) => setActionDue({ ...actionDue, [item.id]: event.target.value })}/><button onClick={() => void addAction(item)}>{t('add')}</button></div>}
            {(actionsByItem.get(item.id) ?? []).map((action) => <div className="row" key={action.id}><span>{action.description}{action.dueDate && ` · ${action.dueDate}`}</span>{!locked && <><button onClick={() => void messageRun(async () => { const description = window.prompt(t('action'), action.description); if (description?.trim()) await updateInspectionAction(action.id, { description: description.trim() }); })}>{t('edit')}</button><select aria-label={t('status')} value={action.status} onChange={(event) => void messageRun(async () => { await updateInspectionAction(action.id, { status: event.target.value as Action['status'] }); })}><option value="open">{t('open')}</option><option value="in_progress">{t('in_progress')}</option><option value="done">{t('done')}</option></select><button className="danger" onClick={() => { if (window.confirm(t('confirmDelete'))) void messageRun(async () => { await deleteInspectionAction(action.id); }); }}>{t('delete')}</button></>}</div>)}
          </>}
        </article>;
      })}
      {current.completed ? <button data-testid="inspection-reopen" onClick={() => void reopenInspection()}>{t('reopen')}</button> : <button data-testid="inspection-complete" onClick={() => void completeInspection()}>{t('complete')}</button>}
      <button onClick={() => setActive(null)}>{t('cancel')}</button>
    </section>}
    {!active && view === 'dashboard' && <>
      <section><h2>{t('dashboard')}</h2><div className="dashboard-grid"><div className="stat-card"><span>{t('inspections')}</span><strong>{data.inspections.length}</strong></div><div className="stat-card"><span>{t('actionsOpen')}</span><strong>{unresolvedActions.length}</strong></div><div className="stat-card"><span>{t('progress')}</span><strong>{data.inspections.filter((inspection) => inspection.completed).length} / {data.inspections.length}</strong></div></div></section>
      {data.inspections.length === 0 && <section className="empty-state"><p>{t('onboarding')}</p><button onClick={() => setView('manage')}>{t('manage')}</button></section>}
      <section><h2>{t('recent')}</h2>{data.inspections.length === 0 ? <div className="empty-state"><p>{t('noInspections')}</p><button onClick={() => void loadDemo()}>{t('demo')}</button></div> : data.inspections.slice(0, 5).map((inspection) => { const items = data.inspectionItems.filter((item) => item.inspectionId === inspection.id); const result = getScore(inspection, items); return <article key={inspection.id}><div className="row"><strong>{inspection.siteName} / {(inspection.roomNames ?? [inspection.roomName]).join(', ')}</strong><span>{dateLabel(inspection.date)} · {inspection.templateTitle} · {t('score')}: {result.qualityScore == null ? t('unrated') : `${Math.round(result.qualityScore)} / 100`}</span><button onClick={() => { setActive(inspection.id); setView('manage'); }}>{inspection.completed ? t('edit') : t('start')}</button><button onClick={() => void createInspectionReport(inspection)}>{t('report')}</button></div><div className="progress-track" role="progressbar" aria-label={t('progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(result.completeness * 100)}><span style={{ width: `${Math.round(result.completeness * 100)}%` }}/></div></article>; })}</section>
      <section><h2>{t('openDefects')}</h2>{openDefectRows.length === 0 ? <p className="empty-state">{t('noOpenDefects')}</p> : openDefectRows.map(({ item, inspection, actions }) => <article key={item.id}><div className="row"><strong>{inspection.siteName} / {item.label}</strong><span>{item.defect || (item.rating !== null ? `${t('rating')} ${item.rating}` : t('criticalDefect'))}{actions.length > 0 && ` · ${actions.map((action) => action.description).join(' · ')}`}</span><button onClick={() => { setActive(inspection.id); setView('manage'); }}>{t('edit')}</button></div></article>)}</section>
    </>}
    {!active && view === 'manage' && <>
      <section><h2>{t('sites')}</h2><form onSubmit={(event) => void addSite(event)}><input data-testid="site-name" required aria-label={t('name')} placeholder={t('name')} value={siteName} onChange={(event) => setSiteName(event.target.value)}/><input aria-label={t('address')} placeholder={t('address')} value={address} onChange={(event) => setAddress(event.target.value)}/><button data-testid="site-submit">{t('add')}</button></form>{data.sites.length === 0 && <p className="empty-state">{t('noSites')}</p>}<ul>{data.sites.map((site) => <li key={site.id}><b>{site.name}</b> {site.address && <span>— {site.address}</span>} <button onClick={() => void messageRun(async () => { const name = window.prompt(t('name'), site.name); if (name?.trim()) await db.sites.update(site.id, { name: name.trim() }); })}>{t('edit')}</button> <button className="danger" onClick={() => void deleteSite(site)}>{t('delete')}</button></li>)}</ul></section>
      <section><h2>{t('rooms')}</h2><form onSubmit={(event) => void addRoom(event)}><select required aria-label={t('site')} value={roomSite} onChange={(event) => setRoomSite(event.target.value)}><option value="">{t('site')}</option>{data.sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</select><input data-testid="room-name" required aria-label={t('name')} placeholder={t('name')} value={roomName} onChange={(event) => setRoomName(event.target.value)}/><button data-testid="room-submit">{t('add')}</button></form>{data.rooms.map((room) => <article key={room.id}>{data.sites.find((site) => site.id === room.siteId)?.name} / {room.name} <button onClick={() => void messageRun(async () => { const name = window.prompt(t('name'), room.name); if (name?.trim()) await db.rooms.update(room.id, { name: name.trim() }); })}>{t('edit')}</button> <button className="danger" onClick={() => void deleteRoom(room)}>{t('delete')}</button></article>)}</section>
      <section>
        <h2>{t('templates')}</h2>
        <form onSubmit={(event) => void addTemplate(event)}><input data-testid="template-title" required aria-label={t('title')} placeholder={t('title')} value={templateTitle} onChange={(event) => setTemplateTitle(event.target.value)}/><button data-testid="template-submit">{t('add')}</button></form>
        <label className="file-button">{t('importTemplate')}<input data-testid="template-import" type="file" accept="application/json,.json" onChange={(event) => { const file = event.target.files?.[0]; event.currentTarget.value = ''; if (file) void messageRun(async () => { try { await importTemplate(file); } catch { throw new Error(t('invalidTemplate')); } }); }}/></label>
        {data.templates.length === 0 && <p className="empty-state">{t('noTemplates')}</p>}
        <details className="template-library"><summary>{t('exampleTemplates')}</summary><p>{t('exampleTemplateNotice')}</p>{examples.map((example) => <article key={example.key}><h3>{example.title}</h3><p>{t('criteriaCount', { count: example.items.length })}</p><button onClick={() => void messageRun(async () => { await duplicateExampleTemplate(example); })}>{t('duplicate')}</button></article>)}</details>
        {data.templates.map((template) => <article key={template.id}>
          <div className="row"><h3>{template.title}</h3><button data-testid={`template-export-${template.id}`} onClick={() => void messageRun(async () => { downloadFile(await exportTemplate(template.id), `${template.title}.json`); })}>{t('exportTemplate')}</button><button onClick={() => void messageRun(async () => { const title = window.prompt(t('title'), template.title); if (title?.trim()) await db.templates.update(template.id, { title: title.trim() }); })}>{t('edit')}</button><button className="danger" onClick={() => void deleteTemplate(template)}>{t('delete')}</button></div>
          <ol>{data.templateItems.filter((item) => item.templateId === template.id).sort((a, b) => a.order - b.order).map((item) => <li key={item.id}>
            {item.label} <label>{t('weight')} <input type="number" min="0.01" step="0.1" defaultValue={item.weight ?? 1} aria-label={`${t('weight')}: ${item.label}`} onBlur={(event) => { const weight = Number(event.currentTarget.value); if (!Number.isFinite(weight) || weight <= 0) { event.currentTarget.value = String(item.weight ?? 1); return; } if (weight !== item.weight) void messageRun(async () => { await db.templateItems.update(item.id, { weight }); }); }}/></label>
            <label className="critical"><input type="checkbox" checked={Boolean(item.criticalDefect)} aria-label={`${t('criticalDefect')}: ${item.label}`} onChange={(event) => void messageRun(async () => { await db.templateItems.update(item.id, { criticalDefect: event.target.checked }); })}/>{t('criticalDefect')}</label>
            <button aria-label={t('moveUp')} onClick={() => void reorder(item, -1)}>↑</button><button aria-label={t('moveDown')} onClick={() => void reorder(item, 1)}>↓</button>
            <button onClick={() => void messageRun(async () => { const label = window.prompt(t('item'), item.label); if (label?.trim()) await db.templateItems.update(item.id, { label: label.trim() }); })}>{t('edit')}</button>
            <button className="danger" onClick={() => { if (window.confirm(t('confirmDelete'))) void messageRun(async () => { await db.templateItems.delete(item.id); const siblings = await db.templateItems.where('templateId').equals(template.id).sortBy('order'); await db.templateItems.bulkPut(siblings.map((entry, order) => ({ ...entry, order }))); }); }}>{t('delete')}</button>
          </li>)}</ol>
          <form onSubmit={(event) => void addTemplateItem(template, event)}><input data-testid="template-item-label" required aria-label={t('item')} placeholder={t('item')} value={itemLabels[template.id] ?? ''} onChange={(event) => setItemLabels({ ...itemLabels, [template.id]: event.target.value })}/><button data-testid="template-item-submit">{t('add')}</button></form>
        </article>)}
      </section>
      <section><h2>{t('start')}</h2><form onSubmit={(event) => void beginInspection(event)}><select required aria-label={t('site')} value={startSite} onChange={(event) => { setStartSite(event.target.value); setStartRooms([]); }}><option value="">{t('site')}</option>{data.sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</select><label>{t('selectedRooms')}<select data-testid="inspection-room" className="room-select" required multiple value={startRooms} onChange={(event) => setStartRooms(Array.from(event.target.selectedOptions, (option) => option.value))}>{data.rooms.filter((room) => room.siteId === startSite).map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}</select></label><small>{t('roomHint')}</small><select data-testid="inspection-template" required aria-label={t('template')} value={startTemplate} onChange={(event) => setStartTemplate(event.target.value)}><option value="">{t('template')}</option>{data.templates.map((template) => <option key={template.id} value={template.id}>{template.title}</option>)}</select><label>{t('threshold')}<input type="number" min="0" max="100" step="1" required value={acceptanceThreshold} onChange={(event) => setAcceptanceThreshold(event.target.value)}/></label><label>{t('defectThreshold')}<input type="number" min="1" max="10" step="1" required value={defectThreshold} onChange={(event) => setDefectThreshold(event.target.value)}/></label><button data-testid="inspection-start">{t('start')}</button></form></section>
    </>}
    {!active && view === 'settings' && <>
      <section><h2>{t('settings')}</h2><form onSubmit={(event) => void saveOrganization(event)}><input aria-label={t('organizationName')} placeholder={t('organizationName')} value={organizationName} onChange={(event) => setOrganizationName(event.target.value)}/><label className="file-button">{t('organizationLogo')}<input type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('organizationLogo')} onChange={(event) => { chooseLogo(event.target.files?.[0]); event.currentTarget.value = ''; }}/></label>{organizationLogo && <><BlobPreview blob={organizationLogo} className="organization-logo" alt={t('logoPreview')}/><button type="button" onClick={() => setOrganizationLogo(null)}>{t('removeLogo')}</button></>}<button>{t('save')}</button></form><button data-testid="csv-export" onClick={() => void messageRun(async () => { downloadFile(await exportInspectionsCsv(), `cleanaudit-${new Date().toISOString().slice(0, 10)}.csv`); })}>{t('exportCsv')}</button></section>
      <section><h2>{t('backup')}</h2>{!lastBackup && <p role="status">{t('backupReminder')}</p>}{lastBackup && <p>{t('lastBackup')}: {saveLastBackupLabel} · {t('localOnly')}</p>}<button data-testid="backup-export" onClick={() => void backup()}>{t('export')}</button> <label className="file-button">{t('restore')}<input data-testid="backup-import" type="file" accept=".zip,application/zip" onChange={(event) => { void restore(event.target.files?.[0]); event.currentTarget.value = ''; }}/></label>{storagePersistent === false && <p role="status">{t('storagePersistence')} <button onClick={() => void persistStorage()}>{t('requestPersistence')}</button></p>}{storagePersistent === true && <p>{t('storagePersistent')}</p>}</section>
    </>}
  </main>;
}
function PhotoPreview({ photo }: { photo: Photo }) {
  const url = useMemo(() => URL.createObjectURL(imageBlob(photo.blob, photo.type)), [photo.blob, photo.type]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img alt={photo.name} src={url}/>;
}
function BlobPreview({ blob, className, alt }: { blob: Blob | ArrayBuffer; className: string; alt: string }) {
  const url = useMemo(() => URL.createObjectURL(imageBlob(blob, 'image/jpeg')), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img className={className} alt={alt} src={url}/>;
}
function downloadFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
