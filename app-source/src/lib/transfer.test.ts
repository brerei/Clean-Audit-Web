import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { exportInspectionsCsv, exportTemplate, importTemplate } from './transfer';

beforeEach(async () => {
  await db.transaction('rw', [db.templates, db.templateItems, db.inspections, db.inspectionItems, db.actions, db.photos], async () => {
    await Promise.all([db.templates.clear(), db.templateItems.clear(), db.inspections.clear(), db.inspectionItems.clear(), db.actions.clear(), db.photos.clear()]);
  });
});

describe('template and CSV transfer', () => {
  it('exports and imports a template as a fresh editable copy', async () => {
    await db.templates.add({ id: 'template', title: 'Room check' });
    await db.templateItems.add({ id: 'item', templateId: 'template', label: 'Floor', order: 0, weight: 2.5, criticalDefect: true });
    const imported = await importTemplate(await exportTemplate('template'));
    expect(imported).toMatchObject({ title: 'Room check' });
    expect(imported.id).not.toBe('template');
    expect(await db.templateItems.where('templateId').equals(imported.id).toArray()).toMatchObject([{ label: 'Floor', order: 0, weight: 2.5, criticalDefect: true }]);
  });
  it('imports pre-weighted v1 templates with default scoring fields', async () => {
    const imported = await importTemplate(new Blob([JSON.stringify({ format: 'cleanaudit-template', version: 1, template: { title: 'Legacy', items: [{ label: 'Floor', order: 0 }] } })]));
    expect(await db.templateItems.where('templateId').equals(imported.id).toArray()).toMatchObject([{ label: 'Floor', weight: 1, criticalDefect: false }]);
  });

  it('rejects invalid template files without writing records', async () => {
    await expect(importTemplate(new Blob(['{}']))).rejects.toThrow();
    expect(await db.templates.count()).toBe(0);
  });
  it('rejects oversized template imports before parsing or writing', async () => {
    await expect(importTemplate(new Blob(['x'.repeat(8 * 1024 * 1024 + 1)]))).rejects.toThrow('size limit');
    const data = { format: 'cleanaudit-template', version: 2, template: { title: 'Large', items: Array.from({ length: 5_001 }, (_, order) => ({ label: `Item ${order}`, order })) } };
    await expect(importTemplate(new Blob([JSON.stringify(data)]))).rejects.toThrow('Invalid template data');
    expect(await db.templates.count()).toBe(0);
  });

  it('exports a CSV row per criterion and neutralizes spreadsheet formulas after leading controls', async () => {
    const controlPrefix = `${String.fromCharCode(0, 9)}=IMPORTXML(1)`;
    await db.inspections.add({ id: 'inspection', siteId: 's', siteName: controlPrefix, roomId: 'r', roomName: 'Room', templateId: 't', templateTitle: 'Template', date: '2026-01-01', completed: true });
    await db.inspectionItems.add({ id: 'item', inspectionId: 'inspection', templateItemId: 'ti', label: 'Floor', order: 0, rating: 5, notApplicable: false, defect: '' });
    await db.actions.add({ id: 'action', inspectionId: 'inspection', inspectionItemId: 'item', description: 'Repair', dueDate: '', status: 'open' });
    await db.photos.add({ id: 'photo', inspectionId: 'inspection', inspectionItemId: 'item', name: 'proof.png', type: 'image/png', blob: new Blob(['image']) });
    const formulas = ['=1+1', '+1', '-1', '@SUM(1)', `${String.fromCharCode(9)}=1`, `${String.fromCharCode(13)}+1`, `${String.fromCharCode(10)}-1`, `${String.fromCharCode(32, 9)}@SUM(1)`, `${String.fromCharCode(0xfeff)}=1`];
    for (const [index, siteName] of formulas.entries()) {
      await db.inspections.add({ id: `formula-${index}`, siteId: 's', siteName, roomId: 'r', roomName: 'Room', templateId: 't', templateTitle: 'Template', date: '2026-01-01', completed: true });
    }
    const csv = await (await exportInspectionsCsv()).text();
    expect(csv).toContain(`'${controlPrefix}`);
    for (const formula of formulas) expect(csv).toContain(`"'${formula}"`);
    expect(csv).toContain('"Floor"');
    expect(csv).toContain('"Repair — open"');
    expect(csv).toContain('"proof.png"');
    expect(csv.split(String.fromCharCode(13, 10)).length - 1).toBe(10);
  });
});
