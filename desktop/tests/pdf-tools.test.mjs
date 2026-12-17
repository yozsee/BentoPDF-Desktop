import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { _electron as electron } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

async function fixture(count, prefix) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) pdf.addPage([300 + i * 10, 450]).drawText(`${prefix} ${i + 1}`, { x: 25, y: 350, font });
  return Buffer.from(await pdf.save());
}

test('stock BentoPDF merge tool processes actual local files with external network blocked and exports five pages', { timeout: 90_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bentopdf-tool-'));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  let application; let window;
  const diagnostics = [];
  try {
    application = await electron.launch({ args: [resolve('.'), `--user-data-dir=${join(directory, 'profile')}`], env, timeout: 30_000 });
    window = await application.firstWindow();
    window.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') diagnostics.push(message.text()); });
    window.on('pageerror', error => diagnostics.push(error.message));
    window.on('requestfailed', request => diagnostics.push(`${request.url().split('?')[0]} ${request.failure()?.errorText}`));
    await window.waitForURL(url => (url.hostname === '127.0.0.1' || url.hostname === 'bentopdf') && url.pathname === '/hu/');
    const startUrl = new URL(window.url());
    const origin = `${startUrl.protocol}//${startUrl.host}`;
    await window.waitForFunction(() => { try { return JSON.parse(localStorage.getItem('bentopdf:wasm-providers') || '{}').cpdf?.startsWith(location.origin + '/desktop-engines/'); } catch { return false; } });
    await application.evaluate(({ session }) => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, respond) => {
        const url = new URL(details.url);
        respond({ cancel: ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1' });
      });
    });
    await window.goto(`${origin}/hu/merge-pdf`);
    await window.waitForLoadState('networkidle');
    await window.waitForFunction(() => document.documentElement.lang === 'hu' && document.querySelector('h1')?.innerText.includes('PDF egyesítése'));
    assert.equal(await window.evaluate(() => /[\u4e00-\u9fff]/.test(document.body.innerText)), false);
    for (const slug of ['merge-pdf', 'split-pdf', 'compress-pdf']) {
      await window.goto(`${origin}/hu/${slug}`);
      await window.waitForLoadState('networkidle');
      await window.waitForFunction(() => document.documentElement.lang === 'hu');
      await window.locator('#back-to-tools').click();
      await window.waitForURL(url => url.pathname === '/hu/');
      await window.waitForFunction(() => document.documentElement.lang === 'hu' && document.body.innerText.includes('PDF egyesítése'));
    }
    await window.goto(`${origin}/hu/merge-pdf`);
    await window.waitForLoadState('networkidle');
    await window.waitForFunction(() => document.documentElement.lang === 'hu' && document.querySelector('h1')?.innerText.includes('PDF egyesítése'));

    await window.locator('#file-input').setInputFiles([
      { name: 'sample-a.pdf', mimeType: 'application/pdf', buffer: await fixture(3, 'Sample A') },
      { name: 'sample-b.pdf', mimeType: 'application/pdf', buffer: await fixture(2, 'Sample B') },
    ]);
    await window.waitForFunction(() => document.querySelector('#file-list')?.children.length === 2 && !document.querySelector('#process-btn')?.disabled);
    const destination = join(directory, 'merged.pdf');
    await application.evaluate(({ session }, path) => {
      globalThis.mergedDownload = new Promise(resolve => {
        setTimeout(() => resolve('download timeout'), 20_000);
        session.defaultSession.once('will-download', (_event, item) => {
          item.setSavePath(path);
          item.once('done', (_done, state) => resolve(state));
        });
      });
    }, destination);
    await window.locator('#process-btn').click();
    assert.equal(await application.evaluate(() => globalThis.mergedDownload), 'completed');
    const pdf = await PDFDocument.load(await readFile(destination));
    assert.equal(pdf.getPageCount(), 5);
    assert.deepEqual(pdf.getPages().map(page => page.getWidth()), [300, 310, 320, 300, 310]);
    assert.deepEqual(pdf.getPages().map(page => page.getRotation().angle), [0, 0, 0, 0, 0]);
    console.log('Verified original merge tool: 3 + 2 -> 5 pages; source order and page dimensions preserved.');
  } catch (error) {
    await mkdir('artifacts', { recursive: true });
    await window?.screenshot({ path: 'artifacts/merge-failure.png' }).catch(() => {});
    console.error(JSON.stringify({ diagnostics, body: await window?.locator('body').innerText().catch(() => '') }, null, 2));
    throw error;
  } finally {
    await application?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
