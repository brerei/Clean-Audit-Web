import { db, newId, type ScoringConfig, type ScoringVersion, type Template, type TemplateItem } from '../db';
import { calculateInspectionScore } from './scoring';
const MAX_TEMPLATE_BYTES = 8 * 1024 * 1024;
const MAX_TEMPLATE_ITEMS = 5_000;

export async function exportTemplate(templateId: string): Promise<Blob> {
  const [template, items] = await db.transaction('r', [db.templates, db.templateItems], async () => Promise.all([
    db.templates.get(templateId), db.templateItems.where('templateId').equals(templateId).sortBy('order'),
  ]));
  if (!template) throw new Error('Template not found');
  const file = new Blob([JSON.stringify({ format: 'cleanaudit-template', version: 2, template: { title: template.title, items: items.map(({ label, order, weight, criticalDefect }) => ({ label, order, weight: weight ?? 1, criticalDefect: criticalDefect ?? false })) } })], { type: 'application/json' });
  if (file.size > MAX_TEMPLATE_BYTES) throw new Error('Template exceeds supported size limit');
  return file;
}

export async function importTemplate(file: Blob): Promise<Template> {
  if (file.size > MAX_TEMPLATE_BYTES) throw new Error('Template exceeds supported size limit');
  let value: unknown;
  try { value = JSON.parse(await file.text()); } catch { throw new Error('Invalid template file'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('format' in value) || !('version' in value) || !('template' in value)) throw new Error('Invalid template file');
  if (value.format !== 'cleanaudit-template' || ![1, 2].includes(value.version as number) || !value.template || typeof value.template !== 'object' || Array.isArray(value.template)) throw new Error('Unsupported or invalid template file');
  const source = value.template;
  if (!('title' in source) || typeof source.title !== 'string' || !source.title.trim() || !('items' in source) || !Array.isArray(source.items) || source.items.length > MAX_TEMPLATE_ITEMS) throw new Error('Invalid template data');
  const importedItems: Array<{ label: string; order: number; weight: number; criticalDefect: boolean }> = [];
  for (const item of source.items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !('label' in item) || typeof item.label !== 'string' ||
        !item.label.trim() || !('order' in item) || typeof item.order !== 'number' || !Number.isInteger(item.order) ||
        ('weight' in item && (typeof item.weight !== 'number' || !Number.isFinite(item.weight) || item.weight <= 0)) ||
        ('criticalDefect' in item && typeof item.criticalDefect !== 'boolean')) throw new Error('Invalid template data');
    importedItems.push({ label: item.label.trim(), order: item.order, weight: 'weight' in item ? item.weight as number : 1, criticalDefect: 'criticalDefect' in item ? item.criticalDefect as boolean : false });
  }
  const template: Template = { id: newId(), title: source.title.trim() };
  const items: TemplateItem[] = importedItems.map((item) => ({ id: newId(), templateId: template.id, ...item }));
  await db.transaction('rw', [db.templates, db.templateItems], async () => {
    await db.templates.add(template);
    await db.templateItems.bulkAdd(items);
  });
  return template;
}

export async function exportInspectionsCsv(): Promise<Blob> {
  const [inspections, items, actions, photos] = await db.transaction('r', [db.inspections, db.inspectionItems, db.actions, db.photos], async () => Promise.all([
    db.inspections.orderBy('date').toArray(), db.inspectionItems.toArray(), db.actions.toArray(), db.photos.toArray(),
  ]));
  const escape = (value: unknown): string => {
    let text = String(value ?? '');
    let index = 0;
    while (index < text.length && (text.charCodeAt(index) <= 0x20 || !text[index].trim())) index++;
    if (index < text.length && '=+@-'.includes(text[index])) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const header = ['inspectionId', 'date', 'site', 'rooms', 'template', 'reference', 'scoringVersion', 'criterion', 'state', 'rating', 'ratingScale', 'weight', 'criticalDefect', 'defect', 'actions', 'photoNames', 'qualityScore', 'completeness', 'passed', 'criticalDefects'];
  const itemsByInspection = new Map<string, typeof items>();
  for (const item of items) {
    const children = itemsByInspection.get(item.inspectionId) ?? [];
    children.push(item);
    itemsByInspection.set(item.inspectionId, children);
  }
  const actionsByItem = new Map<string, string[]>();
  const photosByItem = new Map<string, string[]>();
  for (const action of actions) {
    const values = actionsByItem.get(action.inspectionItemId) ?? [];
    values.push(`${action.description} — ${action.status}${action.dueDate ? ` (${action.dueDate})` : ''}`);
    actionsByItem.set(action.inspectionItemId, values);
  }
  for (const photo of photos) {
    const values = photosByItem.get(photo.inspectionItemId) ?? [];
    values.push(photo.name);
    photosByItem.set(photo.inspectionItemId, values);
  }
  const rows = inspections.flatMap((inspection) => {
    const children = itemsByInspection.get(inspection.id) ?? [];
    const version: ScoringVersion = inspection.scoringVersion ?? 1;
    const config: ScoringConfig = inspection.scoringConfig ?? { version: 2, acceptanceThreshold: 90, defectThreshold: 6 };
    const result = calculateInspectionScore(children, config, version);
    const common = [inspection.id, inspection.date, inspection.siteName, inspection.roomNames?.join('; ') ?? inspection.roomName,
      inspection.templateTitle, inspection.reference, version, '', '', '', '', '', '', '', '', '', result.qualityScore ?? '', result.completeness,
      result.passed ?? '', result.criticalDefects];
    return children.length ? children.map((item) => [inspection.id, inspection.date, inspection.siteName, inspection.roomNames?.join('; ') ?? inspection.roomName,
      inspection.templateTitle, inspection.reference, version, item.label, item.state ?? (item.notApplicable ? 'not_applicable' : item.rating === null ? 'not_inspected' : 'rated'),
      item.rating, version === 2 ? 10 : 5, item.weight ?? 1, item.criticalDefect ?? false, item.defect, (actionsByItem.get(item.id) ?? []).join('; '),
      (photosByItem.get(item.id) ?? []).join('; '), result.qualityScore ?? '', result.completeness, result.passed ?? '', result.criticalDefects].map(escape).join(','))
      : [common.map(escape).join(',')];
  });
  return new Blob(['\ufeff', [header.map(escape).join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
}
