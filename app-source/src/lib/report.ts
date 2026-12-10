import { jsPDF } from 'jspdf';
import notoSans from '../assets/fonts/NotoSans-Regular.ttf?url';
import { db, type Action, type Inspection, type InspectionItem, type InspectionSnapshot, type Photo, type ScoringConfig, type ScoringVersion } from '../db';
import { imageBlob, normalizePhoto } from './photo';
import { calculateInspectionScore } from './scoring';

type Labels = {
  report: string; site: string; rooms: string; date: string; template: string; score: string; unrated: string; na: string;
  notInspected: string; defect: string; action: string; status: Record<string, string>; item: string; method: string;
  legacyMethod: string; v2Method: string; completeness: string; critical: string; passed: string; failed: string; unassessed: string; room: string; weight: string;
  organization: string; reference: string; roomScores: string; acceptanceThreshold: string; defectThreshold: string;
};
const text: Record<string, Labels> = {
  de: { report: 'Prüfbericht', site: 'Objekt', rooms: 'Räume', date: 'Datum', template: 'Vorlage', score: 'Qualitätswert', unrated: 'Nicht bewertet', na: 'Nicht anwendbar', notInspected: 'Nicht geprüft', defect: 'Mangel', action: 'Maßnahme', status: { open: 'Offen', in_progress: 'In Bearbeitung', done: 'Erledigt' }, item: 'Prüfpunkt', method: 'Bewertungsmethode', legacyMethod: 'Historische 1–5-Bewertung', v2Method: 'Bewertung v2', completeness: 'Vollständigkeit', critical: 'Kritische Mängel', passed: 'Bestanden', failed: 'Nicht bestanden', unassessed: 'Nicht beurteilt', room: 'Raum', weight: 'Gewichtung', organization: 'Organisation', reference: 'Prüfungsreferenz', roomScores: 'Raumwerte', acceptanceThreshold: 'Annahmeschwelle', defectThreshold: 'Mängelschwelle' },
  en: { report: 'Inspection report', site: 'Site', rooms: 'Rooms', date: 'Date', template: 'Template', score: 'Quality score', unrated: 'Not rated', na: 'Not applicable', notInspected: 'Not inspected', defect: 'Defect', action: 'Action', status: { open: 'Open', in_progress: 'In progress', done: 'Done' }, item: 'Item', method: 'Scoring method', legacyMethod: 'Historical 1–5 scale', v2Method: 'Scoring v2', completeness: 'Completeness', critical: 'Critical defects', passed: 'Passed', failed: 'Failed', unassessed: 'Not assessed', room: 'Room', weight: 'Weight', organization: 'Organization', reference: 'Inspection reference', roomScores: 'Room scores', acceptanceThreshold: 'Acceptance threshold', defectThreshold: 'Defect threshold' },
  tr: { report: 'Denetim raporu', site: 'Tesis', rooms: 'Odalar', date: 'Tarih', template: 'Şablon', score: 'Kalite puanı', unrated: 'Değerlendirilmedi', na: 'Uygulanamaz', notInspected: 'İncelenmedi', defect: 'Kusur', action: 'Aksiyon', status: { open: 'Açık', in_progress: 'Devam ediyor', done: 'Tamamlandı' }, item: 'Kontrol maddesi', method: 'Puanlama yöntemi', legacyMethod: 'Tarihsel 1–5 ölçeği', v2Method: 'Puanlama v2', completeness: 'Tamamlanma', critical: 'Kritik kusurlar', passed: 'Başarılı', failed: 'Başarısız', unassessed: 'Değerlendirilmedi', room: 'Oda', weight: 'Ağırlık', organization: 'Kuruluş', reference: 'Denetim referansı', roomScores: 'Oda puanları', acceptanceThreshold: 'Kabul eşiği', defectThreshold: 'Kusur eşiği' },
  uk: { report: 'Звіт перевірки', site: 'Об’єкт', rooms: 'Кімнати', date: 'Дата', template: 'Шаблон', score: 'Оцінка якості', unrated: 'Не оцінено', na: 'Не застосовується', notInspected: 'Не перевірено', defect: 'Недолік', action: 'Дія', status: { open: 'Відкрито', in_progress: 'У процесі', done: 'Виконано' }, item: 'Пункт перевірки', method: 'Метод оцінювання', legacyMethod: 'Історична шкала 1–5', v2Method: 'Оцінювання v2', completeness: 'Повнота', critical: 'Критичні недоліки', passed: 'Пройдено', failed: 'Не пройдено', unassessed: 'Не оцінено', room: 'Кімната', weight: 'Вага', organization: 'Організація', reference: 'Номер перевірки', roomScores: 'Оцінки кімнат', acceptanceThreshold: 'Поріг прийняття', defectThreshold: 'Поріг недоліків' },
};


export async function createReport(inspection: Inspection, language: string, archived?: InspectionSnapshot): Promise<void> {
  const [items, photos, actions, settings] = await Promise.all([
    archived ? Promise.resolve(archived.items) : db.inspectionItems.where('inspectionId').equals(inspection.id).sortBy('order'),
    archived
      ? db.photos.bulkGet(archived.photoIds).then((rows) => rows.filter((photo): photo is Photo => photo !== undefined))
      : db.photos.where('inspectionId').equals(inspection.id).toArray(),
    archived ? Promise.resolve(archived.actions) : db.actions.where('inspectionId').equals(inspection.id).toArray(),
    db.settings.get('organization'),
  ]);
  const labels = text[language.slice(0, 2)] ?? text.en;
  const fontResponse = await fetch(notoSans);
  if (!fontResponse.ok) throw new Error('Unable to load PDF font');
  const fontBytes = new Uint8Array(await fontResponse.arrayBuffer());
  let base64 = '';
  for (let offset = 0; offset < fontBytes.length; offset += 0x8000) base64 += String.fromCharCode(...fontBytes.subarray(offset, offset + 0x8000));
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.addFileToVFS('NotoSans-Regular.ttf', btoa(base64));
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  doc.setFont('NotoSans');
  const top = 17;
  const bottom = 282;
  let y = top;
  const page = (needed: number): void => { if (y + needed > bottom) { doc.addPage(); y = top; } };
  const line = (value: string, indent = 14): void => {
    const height = doc.getFontSize() * 0.3528 + 1;
    const wrapped = doc.splitTextToSize(value, 182 - indent + 14) as string[];
    for (const part of wrapped) { page(height); doc.text(part, indent, y); y += height; }
  };
  const version: ScoringVersion = archived?.scoringVersion ?? inspection.scoringVersion ?? 1;
  const config: ScoringConfig = archived?.scoringConfig ?? inspection.scoringConfig ?? { version: 2, acceptanceThreshold: 90, defectThreshold: 6 };
  const calculated = calculateInspectionScore(items, config, version);
  const scoreSnapshot = archived?.scoreSnapshot ?? (inspection.completed ? inspection.scoreSnapshot : undefined);
  const result = scoreSnapshot ? { qualityScore: scoreSnapshot.qualityScore, completeness: scoreSnapshot.completeness, passed: scoreSnapshot.passed, criticalDefects: scoreSnapshot.criticalDefects ?? calculated.criticalDefects } : calculated;
  const roomNames = archived?.roomNames ?? inspection.roomNames ?? [inspection.roomName];
  const roomIds = archived?.roomIds ?? inspection.roomIds ?? [inspection.roomId];
  const siteName = archived?.siteName ?? inspection.siteName;
  const templateTitle = archived?.templateTitle ?? inspection.templateTitle;
  const reference = archived?.reference ?? inspection.reference ?? inspection.id;
  const reportDate = archived?.date ?? inspection.date;
  const roomNameById = new Map(roomIds.map((id, index) => [id, roomNames[index] ?? id]));
  const actionsByItem = new Map<string, Action[]>();
  const photosByItem = new Map<string, Photo[]>();
  for (const action of actions) { const list = actionsByItem.get(action.inspectionItemId); if (list) list.push(action); else actionsByItem.set(action.inspectionItemId, [action]); }
  for (const photo of photos) { const list = photosByItem.get(photo.inspectionItemId); if (list) list.push(photo); else photosByItem.set(photo.inspectionItemId, [photo]); }

  doc.setFontSize(18);
  if (settings?.logo) {
    const logo = await pdfImage(await normalizePhoto(imageBlob(settings.logo, 'image/jpeg')));
    const scale = Math.min(20 / logo.width, 20 / logo.height);
    doc.addImage(logo.data, 'JPEG', 14, y - 6, logo.width * scale, logo.height * scale, undefined, 'FAST');
    line(labels.report, 40);
    y += 8;
  } else line(labels.report);
  doc.setFontSize(10);
  if (settings?.organizationName) line(`${labels.organization}: ${settings.organizationName}`);
  line(`${labels.site}: ${siteName}`);
  line(`${labels.reference}: ${reference}`);
  line(`${labels.rooms}: ${roomNames.join(', ')}`);
  line(`${labels.date}: ${new Intl.DateTimeFormat(language).format(new Date(reportDate))}`);
  line(`${labels.template}: ${templateTitle}`);
  line(`${labels.method}: ${version === 2 ? labels.v2Method : labels.legacyMethod}`);
  line(`${labels.score}: ${result.qualityScore === null ? labels.unrated : `${Math.round(result.qualityScore)} / 100`}`);
  line(`${labels.completeness}: ${Math.round(result.completeness * 100)}%`);
  line(`${labels.critical}: ${result.criticalDefects}`);
  if (version === 2) line(`${labels.acceptanceThreshold}: ${config.acceptanceThreshold}% · ${labels.defectThreshold}: ≤ ${config.defectThreshold}`);
  line(`${labels.passed}: ${result.passed === null ? labels.unassessed : result.passed ? labels.passed : labels.failed}`);
  line(labels.roomScores);
  const itemsByRoom = new Map<string, InspectionItem[]>();
  for (const item of items) { const list = itemsByRoom.get(item.roomId ?? roomIds[0]); if (list) list.push(item); else itemsByRoom.set(item.roomId ?? roomIds[0], [item]); }
  for (const roomId of roomIds) {
    const roomResult = calculateInspectionScore(itemsByRoom.get(roomId) ?? [], config, version);
    line(`${roomNameById.get(roomId) ?? roomId}: ${roomResult.qualityScore === null ? labels.unrated : `${Math.round(roomResult.qualityScore)} / 100`} · ${labels.completeness}: ${Math.round(roomResult.completeness * 100)}%`);
  }
  for (const item of items) {
    const state = item.state ?? (item.notApplicable ? 'not_applicable' : item.rating === null ? 'not_inspected' : 'rated');
    const rating = state === 'not_applicable' ? labels.na : state === 'not_inspected' ? labels.notInspected : `${item.rating} / ${version === 2 ? 10 : 5}`;
    const roomName = item.roomId ? roomNameById.get(item.roomId) ?? item.roomId : roomNames.length === 1 ? roomNames[0] : '';
    page(8);
    if (roomName) line(`${labels.room}: ${roomName}`);
    line(`${labels.item}: ${item.label} — ${rating}${version === 2 ? ` (${labels.weight}: ${item.weight ?? 1})` : ''}`);
    if (item.criticalDefect) line(labels.critical, 19);
    if (item.defect) line(`${labels.defect}: ${item.defect}`, 19);
    for (const action of actionsByItem.get(item.id) ?? []) line(`${labels.action}: ${action.description} — ${labels.status[action.status]}${action.dueDate ? ` (${action.dueDate})` : ''}`, 19);
    for (const photo of photosByItem.get(item.id) ?? []) {
      try {
        const image = await pdfImage(imageBlob(photo.blob, photo.type));
        const scale = Math.min(175 / image.width, 220 / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        page(height + 7);
        doc.addImage(image.data, 'JPEG', 19, y, width, height, undefined, 'FAST');
        y += height + 5;
      } catch { line(photo.name); }
    }
    y += 2;
  }
  doc.save(`cleanaudit-${reportDate.slice(0, 10)}.pdf`);
}

async function pdfImage(blob: Blob): Promise<{ data: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close(); throw new Error('Canvas unavailable'); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { data: canvas.toDataURL('image/jpeg', 0.88), width: canvas.width, height: canvas.height };
}
