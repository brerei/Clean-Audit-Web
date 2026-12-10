import { db, newId, type Template, type TemplateItem } from '../db';

export type ExampleTemplate = { key: string; title: string; items: readonly string[] };
type ExampleLanguage = 'de' | 'en' | 'tr' | 'uk';

const loaders: Record<ExampleLanguage, () => Promise<{ examples: ExampleTemplate[] }>> = {
  de: () => import('../data/example-templates.de'),
  en: () => import('../data/example-templates.en'),
  tr: () => import('../data/example-templates.tr'),
  uk: () => import('../data/example-templates.uk'),
};

export async function loadExampleTemplates(language: string): Promise<ExampleTemplate[]> {
  const locale = language.slice(0, 2) as ExampleLanguage;
  return (await (loaders[locale] ?? loaders.en)()).examples;
}

export async function duplicateExampleTemplate(example: ExampleTemplate): Promise<Template> {
  const template = { id: newId(), title: example.title };
  const items: TemplateItem[] = example.items.map((label, order) => ({
    id: newId(),
    templateId: template.id,
    label,
    order,
    weight: 1,
    criticalDefect: false,
  }));
  await db.transaction('rw', [db.templates, db.templateItems], async () => {
    await db.templates.add(template);
    await db.templateItems.bulkAdd(items);
  });
  return template;
}
