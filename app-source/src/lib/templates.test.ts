import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { duplicateExampleTemplate, loadExampleTemplates } from './templates';

beforeEach(async () => {
  await db.transaction('rw', db.tables, async () => Promise.all(db.tables.map((table) => table.clear())));
});

describe('example inspection templates', () => {
  it('provides ten translated templates with 150 criteria in each supported language', async () => {
    for (const language of ['de', 'en', 'tr', 'uk']) {
      const examples = await loadExampleTemplates(language);
      expect(examples).toHaveLength(10);
      expect(examples.reduce((total, example) => total + example.items.length, 0)).toBe(150);
      expect(new Set(examples.map((example) => example.key)).size).toBe(10);
      expect(examples.every((example) => example.title.trim() && example.items.length === 15 && example.items.every((item) => item.trim()))).toBe(true);
    }
  });

  it('duplicates examples with fresh IDs without replacing user templates', async () => {
    await db.templates.add({ id: 'user-template', title: 'User-owned' });
    const example = (await loadExampleTemplates('uk'))[0];
    const duplicate = await duplicateExampleTemplate(example);
    expect(await db.templates.get('user-template')).toEqual({ id: 'user-template', title: 'User-owned' });
    expect(duplicate.id).not.toBe('user-template');
    const items = await db.templateItems.where('templateId').equals(duplicate.id).sortBy('order');
    expect(items).toHaveLength(15);
    expect(new Set(items.map((item) => item.id)).size).toBe(15);
    expect(items[0]).toMatchObject({ label: example.items[0], order: 0, weight: 1, criticalDefect: false });
  });
});
