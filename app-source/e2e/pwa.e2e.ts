import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { expect, test } from '@playwright/test';

const appOrigin = 'http://127.0.0.1:4173';

test('cached app shell and all interface translations work without external requests', async ({ page, context }) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== appOrigin) externalRequests.push(url.href);
  });

  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'CleanAudit' })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => new URL((await navigator.serviceWorker.getRegistration())?.scope ?? 'about:blank').pathname)).toBe('/app/');
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)).toBe('activated');
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'CleanAudit' })).toBeVisible();

  const language = page.getByTestId('language-select');
  await language.selectOption('en');
  const manageNavigation = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Manage' });
  await expect(manageNavigation).toBeVisible();
  await manageNavigation.click();
  await language.selectOption('tr');
  await expect(page.getByRole('heading', { name: 'Tesisler' })).toBeVisible();
  await language.selectOption('uk');
  await expect(page.getByRole('heading', { name: 'Об’єкти' })).toBeVisible();
  await language.selectOption('de');
  await expect(page.getByRole('heading', { name: 'Objekte' })).toBeVisible();
  await language.selectOption('en');
  await page.evaluate(() => window.dispatchEvent(new Event('cleanaudit:update-available')));
  await expect(page.getByRole('button', { name: 'Update' })).toBeVisible();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Update' }).click();
  expect(externalRequests).toEqual([]);
});
test('loading synthetic sample preserves existing local sites', async ({ page }) => {
  await page.goto('/app/');
  await page.getByTestId('language-select').selectOption('en');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Manage' }).click();
  await page.getByTestId('site-name').fill('User-created site');
  await page.getByTestId('site-submit').click();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Dashboard' }).click();
  await page.getByRole('button', { name: 'Load demo data' }).click();
  await expect(page.getByText('Demo Office / North Wing, South Wing', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Manage' }).click();
  await expect(page.locator('ul').getByText('User-created site', { exact: true })).toBeVisible();
  await expect(page.locator('ul').getByText('Demo Office', { exact: true })).toBeVisible();
});


test('mobile navigation and synthetic inspection dashboard fit a narrow viewport', async ({ page }) => {
  test.skip(!test.info().project.name.endsWith('mobile'), 'Narrow layout is covered by mobile device projects');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/');
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('heading', { name: 'CleanAudit' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dashboard' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Load demo data' }).click();
  await expect(page.getByText('Demo Office / North Wing, South Wing', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.locator('img:not([alt])').count()).toBe(0);
  expect(await page.locator('button').evaluateAll((buttons) =>
    buttons.filter((button) => !button.textContent?.trim() && !button.getAttribute('aria-label') && !button.getAttribute('title')).length,
  )).toBe(0);
  await mkdir('artifacts', { recursive: true });
  if (test.info().project.name === 'chromium-mobile') await page.screenshot({ path: 'artifacts/cleanaudit-mobile.png', fullPage: true });
});

test('multi-room scoring, snapshots, photo sanitization, transfers, persistence and offline PDFs', async ({ page, context }) => {
  test.setTimeout(90_000);
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== appOrigin) externalRequests.push(url.href);
  });
  await page.goto('/app/');
  await page.getByTestId('language-select').selectOption('en');
  await page.getByRole('button', { name: 'Load demo data' }).click();
  await expect(page.getByText('Demo Office / North Wing, South Wing', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Manage' }).click();
  const templateCard = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Daily cleaning quality' }) }).first();
  const [templateDownload] = await Promise.all([
    page.waitForEvent('download'),
    templateCard.locator('[data-testid^="template-export-"]').click(),
  ]);
  const templateBuffer = await readFile((await templateDownload.path())!);
  await page.getByTestId('template-import').setInputFiles({ name: 'template.json', mimeType: 'application/json', buffer: templateBuffer });
  await expect(page.locator('article').filter({ has: page.getByRole('heading', { name: 'Daily cleaning quality' }) })).toHaveCount(2);

  const sourceTemplate = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Daily cleaning quality' }) }).first();
  const floorCriterion = sourceTemplate.locator('li').filter({ hasText: 'Floors and edges' });
  page.once('dialog', (dialog) => dialog.accept('Changed template label'));
  await floorCriterion.getByRole('button', { name: 'Edit' }).click();
  await expect(sourceTemplate.getByText('Changed template label')).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Organization name').fill('Synthetic Pilot Organization');
  const logoBuffer = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 128; canvas.height = 48;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#165b4d'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#fff'; context.font = 'bold 22px sans-serif'; context.fillText('CA', 12, 32);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((image) => image ? resolve(image) : reject(new Error('PNG fixture encoding failed')), 'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }));
  await page.getByLabel('Organization logo').setInputFiles({
    name: 'synthetic-logo.png',
    mimeType: 'image/png',
    buffer: logoBuffer,
  });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic Pilot Organization' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Organization logo preview' }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Dashboard' }).click();
  await mkdir('artifacts', { recursive: true });
  if (test.info().project.name === 'chromium-desktop') {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: 'artifacts/cleanaudit-desktop.png', fullPage: true });
  }
  const inspectionCard = page.locator('article').filter({ hasText: 'Demo Office / North Wing, South Wing' }).first();
  await inspectionCard.getByRole('button', { name: 'Start inspection' }).click();
  const floorHeadings = page.getByRole('heading', { name: 'Floors and edges', exact: true });
  await expect(floorHeadings).toHaveCount(2);
  await expect(floorHeadings.first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Changed template label' })).toHaveCount(0);
  await expect(page.getByText('1 · Insufficient', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('10 · Excellent', { exact: true }).first()).toBeVisible();

  const defectCard = page.locator('.inspection article').filter({ hasText: 'Restrooms sanitized' }).first();
  const photoInput = defectCard.locator('input[type="file"]');
  await photoInput.setInputFiles({ name: 'not-an-image.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await expect(page.getByRole('alert')).toContainText('Please fill in required fields.');
  const plainJpeg = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 2400; canvas.height = 1600;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ddd'; context.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error('JPEG fixture encoding failed')), 'image/jpeg');
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }));
  const tiff = Buffer.alloc(128);
  tiff.write('II', 0, 'ascii'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x8825, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(4, 26);
  tiff.writeUInt16LE(1, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(2, 32); tiff.write('N\0', 36, 'ascii');
  tiff.writeUInt16LE(2, 40); tiff.writeUInt16LE(5, 42); tiff.writeUInt32LE(3, 44); tiff.writeUInt32LE(80, 48);
  tiff.writeUInt16LE(3, 52); tiff.writeUInt16LE(2, 54); tiff.writeUInt32LE(2, 56); tiff.write('E\0', 60, 'ascii');
  tiff.writeUInt16LE(4, 64); tiff.writeUInt16LE(5, 66); tiff.writeUInt32LE(3, 68); tiff.writeUInt32LE(104, 72);
  for (const [offset, value] of [[80, 52], [88, 31], [96, 12], [104, 13], [112, 24], [120, 0]]) {
    tiff.writeUInt32LE(value, offset); tiff.writeUInt32LE(1, offset + 4);
  }
  const exif = Buffer.from('Exif\0\0', 'binary');
  const payload = Buffer.concat([exif, tiff]);
  const length = payload.length + 2;
  const sourcePhoto = Buffer.concat([plainJpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, length >> 8, length & 0xff]), payload, plainJpeg.subarray(2)]);
  expect(sourcePhoto.includes(exif)).toBe(true);
  expect(sourcePhoto.includes(Buffer.from([0x25, 0x88]))).toBe(true);
  await photoInput.setInputFiles({ name: 'gps-photo.jpg', mimeType: 'image/jpeg', buffer: sourcePhoto });
  await expect(defectCard.getByRole('img', { name: 'gps-photo.jpg' })).toBeVisible();

  const ratingGroups = page.locator('fieldset[data-testid^="rating-"]');
  await expect(ratingGroups).toHaveCount(6);
  for (let index = 0; index < await ratingGroups.count(); index++) {
    await ratingGroups.nth(index).getByRole('button', { name: 'Rating 10 of 10' }).click();
  }
  await expect(page.getByTestId('inspection-quality-score')).toHaveText('100 / 100');
  await expect(page.getByTestId('inspection-completeness')).toHaveText('100%');
  await expect(page.getByTestId('inspection-pass')).toHaveText('Passed');
  await expect(page.locator('[data-testid^="per-room-score-"]')).toHaveCount(2);
  await expect(page.locator('[data-testid^="per-room-score-"]').nth(0)).toContainText('100 / 100');
  await expect(page.locator('[data-testid^="per-room-score-"]').nth(1)).toContainText('100 / 100');

  await page.getByTestId('inspection-complete').click();
  await page.getByRole('button', { name: 'Dashboard' }).click();
  await expect(page.locator('article').filter({ hasText: 'Demo Office / North Wing, South Wing' }).first()).toContainText('100 / 100');
  await page.locator('article').filter({ hasText: 'Demo Office / North Wing, South Wing' }).first().getByRole('button', { name: 'Edit' }).click();
  await page.getByTestId('inspection-reopen').click();
  await expect(page.getByRole('heading', { name: 'Previous results' })).toBeVisible();
  const previousResults = page.getByRole('heading', { name: 'Previous results' }).locator('xpath=..');
  await expect(previousResults.getByText(/Result 1 on .*100 \/ 100.*Passed/)).toBeVisible();
  await page.locator('fieldset[data-testid^="rating-"]').first().getByRole('button', { name: 'Rating 8 of 10' }).click();
  await expect(page.getByTestId('inspection-quality-score')).toHaveText('97 / 100');
  await page.getByTestId('inspection-complete').click();
  await page.getByRole('button', { name: 'Dashboard' }).click();
  await page.locator('article').filter({ hasText: 'Demo Office / North Wing, South Wing' }).first().getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { name: 'Completed snapshots' })).toBeVisible();
  const [historicalDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Report this snapshot' }).first().click(),
  ]);
  const historicalBytes = await readFile((await historicalDownload.path())!);
  const historicalTask = getDocument({ data: new Uint8Array(historicalBytes.buffer, historicalBytes.byteOffset, historicalBytes.byteLength) });
  const historicalDocument = await historicalTask.promise;
  const historicalText = (await Promise.all(Array.from({ length: historicalDocument.numPages }, async (_, index) =>
    (await (await historicalDocument.getPage(index + 1)).getTextContent()).items.map((item) => 'str' in item ? item.str : '').join(' '),
  ))).join(' ');
  expect(historicalText).toContain('100 / 100');
  await historicalTask.destroy();
  await page.locator('.inspection').getByRole('button', { name: 'Cancel' }).last().click();

  await page.getByRole('button', { name: 'Settings' }).click();
  const [csvDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('csv-export').click()]);
  expect(await readFile((await csvDownload.path())!, 'utf8')).toContain('Demo Office');
  const [backupDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-export').click()]);
  const backupBytes = await readFile((await backupDownload.path())!);
  if (test.info().project.name === 'chromium-desktop') await writeFile('artifacts/cleanaudit-example-backup.zip', backupBytes);
  const archive = await JSZip.loadAsync(backupBytes);
  const manifest = JSON.parse(await archive.file('manifest.json')!.async('text'));
  expect(manifest.data.photos[0]).toMatchObject({ type: 'image/jpeg', metadataStripped: true });
  const photoBytes = await archive.file(`photos/${manifest.data.photos[0].id}`)!.async('uint8array');
  const photoText = new TextDecoder().decode(photoBytes);
  expect(photoText).not.toContain('Exif');
  expect(Buffer.from(photoBytes).includes(Buffer.from('Exif\0\0', 'binary'))).toBe(false);

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('backup-import').setInputFiles({ name: 'invalid.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await expect(page.getByRole('alert')).toContainText('The backup is invalid or could not be restored.');
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.getByTestId('site-name').fill('Temporary restore marker');
  await page.getByTestId('site-submit').click();
  await expect(page.locator('ul').getByText('Temporary restore marker', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('backup-import').setInputFiles({ name: 'cleanaudit-backup.zip', mimeType: 'application/zip', buffer: backupBytes });
  await page.getByRole('button', { name: 'Manage' }).click();
  await expect(page.locator('ul').getByText('Temporary restore marker', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Synthetic Pilot Organization' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Organization logo preview' })).toBeVisible();
  await expect(page.locator('article').filter({ hasText: 'Demo Office / North Wing, South Wing' }).first()).toContainText('97 / 100');
  await page.getByRole('button', { name: 'Dashboard' }).click();
  await page.locator('article').filter({ hasText: 'Demo Office / North Wing, South Wing' }).first().getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByTestId('inspection-quality-score')).toHaveText('97 / 100');
  await expect(page.getByRole('img', { name: 'gps-photo.jpg' })).toBeVisible();

  await context.setOffline(true);
  const reports = {
    de: { button: 'PDF-Bericht', title: 'Prüfbericht' },
    en: { button: 'PDF report', title: 'Inspection report' },
    tr: { button: 'PDF raporu', title: 'Denetim raporu' },
    uk: { button: 'PDF-звіт', title: 'Звіт перевірки' },
  };
  for (const [language, report] of Object.entries(reports)) {
    await page.getByTestId('language-select').selectOption(language);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: report.button }).click(),
    ]);
    const pdfBytes = await readFile((await download.path())!);
    if (test.info().project.name === 'chromium-desktop') {
      await mkdir('artifacts', { recursive: true });
      await writeFile(`artifacts/cleanaudit-example-${language}.pdf`, pdfBytes);
    }
    const data = new Uint8Array(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
    const loadingTask = getDocument({ data });
    const document = await loadingTask.promise;
    const pages = await Promise.all(Array.from({ length: document.numPages }, async (_, index) => {
      const content = await (await document.getPage(index + 1)).getTextContent();
      return content.items.map((item) => 'str' in item ? item.str : '').join(' ');
    }));
    expect(pages.join(' ')).toContain(report.title);
    expect(pages.join(' ')).toContain('Synthetic Pilot Organization');
    expect(pages.join(' ')).toContain('North Wing');
    expect(pages.join(' ')).toContain('97 / 100');
    await loadingTask.destroy();
  }
  expect(externalRequests).toEqual([]);
});
test('empty-state keyboard navigation and accessible control names', async ({ page }) => {
  await page.goto('/app/');
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('heading', { name: 'CleanAudit' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await page.getByLabel('Language').focus();
  await page.keyboard.press(process.platform === 'darwin' && test.info().project.name.startsWith('webkit') ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('button', { name: 'Dashboard' })).toBeFocused();
  expect(await page.locator('img:not([alt])').count()).toBe(0);
  expect(await page.locator('button').evaluateAll((buttons) =>
    buttons.filter((button) => !button.textContent?.trim() && !button.getAttribute('aria-label') && !button.getAttribute('title')).length,
  )).toBe(0);
});

test('large synthetic inspection dataset renders dashboard defect cards', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium-desktop', 'Large-data timing is measured in Chromium desktop');
  test.setTimeout(60_000);
  await page.goto('/app/');
  await page.getByTestId('language-select').selectOption('en');
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('cleanaudit');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = database.transaction(['sites', 'rooms', 'templates', 'inspections', 'inspectionItems', 'actions'], 'readwrite');
    const put = (store: string, value: unknown): void => { tx.objectStore(store).put(value); };
    const siteId = 'stress-site';
    const roomId = 'stress-room';
    const templateId = 'stress-template';
    put('sites', { id: siteId, name: 'Synthetic stress site', address: '' });
    put('rooms', { id: roomId, siteId, name: 'Synthetic room' });
    put('templates', { id: templateId, title: 'Synthetic stress template' });
    for (let index = 0; index < 1000; index++) {
      const inspectionId = `stress-inspection-${index}`;
      put('inspections', {
        id: inspectionId, siteId, siteName: 'Synthetic stress site', roomId, roomName: 'Synthetic room',
        roomIds: [roomId], roomNames: ['Synthetic room'], templateId, templateTitle: 'Synthetic stress template',
        date: new Date(Date.now() - index * 1000).toISOString(), completed: false, scoringVersion: 2,
        scoringConfig: { version: 2, acceptanceThreshold: 90, defectThreshold: 6 },
      });
      for (let item = 0; item < 15; item++) {
        const itemId = `${inspectionId}-item-${item}`;
        put('inspectionItems', {
          id: itemId, inspectionId, templateItemId: `criterion-${item}`, label: `Synthetic criterion ${item}`,
          order: item, rating: item === 0 ? 5 : 10, notApplicable: false, state: 'rated', weight: 1,
          criticalDefect: false, roomId, defect: item === 0 ? 'Synthetic defect' : '',
        });
        if (item === 0) put('actions', {
          id: `${inspectionId}-action`, inspectionId, inspectionItemId: itemId,
          description: 'Synthetic corrective action', dueDate: '', status: 'open',
        });
      }
    }
    const complete = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    await complete;
    database.close();
  });
  const started = Date.now();
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const defects = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Open defects' }) });
  await expect(defects.locator('article')).toHaveCount(1000, { timeout: 15_000 });
  const elapsed = Date.now() - started;
  console.log(`Synthetic dashboard: 1,000 inspections, 15,000 criteria, 1,000 actions in ${elapsed} ms`);
  expect(elapsed).toBeLessThan(8_000);
  const serviceWorkerPath = new URL('../dist/sw.js', import.meta.url);
  const originalWorker = await readFile(serviceWorkerPath, 'utf8');
  try {
    await writeFile(serviceWorkerPath, `${originalWorker}\n// simulated version update`);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) throw new Error('Service worker is not registered');
      await registration.update();
    });
    await expect(page.getByRole('button', { name: 'Update' })).toBeVisible({ timeout: 15_000 });
    page.once('dialog', (dialog) => dialog.accept());
    const navigation = page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame());
    await page.getByRole('button', { name: 'Update' }).click();
    await navigation;
    await expect(defects.locator('article')).toHaveCount(1000, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'CleanAudit' })).toBeVisible();
  } finally {
    await writeFile(serviceWorkerPath, originalWorker);
  }
});
