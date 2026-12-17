import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { _electron as electron } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

test('Hungarian UI, isolation headers and Blob exports work in Electron', { timeout: 60_000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'bentopdf-desktop-'));
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  let application;
  try {
    application = await electron.launch({
      args: [resolve('.'), `--user-data-dir=${join(temporary, 'profile')}`],
      env: environment,
      timeout: 30_000,
    });
    const window = await application.firstWindow();
    const pageErrors = [];
    window.on('pageerror', error => pageErrors.push(error.message));
    await window.waitForURL(/http:\/\/127\.0\.0\.1:\d+\/hu\//);
    const origin = new URL(window.url()).origin;
    await window.waitForFunction(() => document.body?.innerText.includes('BentoPDF'));
    await window.waitForFunction(() => document.querySelector('#tool-grid')?.children.length > 0);
    await window.waitForFunction(() => document.documentElement.lang === 'hu' && document.body.innerText.includes('PDF egyesítése'));
    assert.equal(await window.evaluate(() => /[\u4e00-\u9fff]/.test(document.body.innerText)), false);
    await window.evaluate(() => localStorage.setItem('desktop-smoke-persistence', 'same-origin'));
    // Re-test the stock page with external network requests blocked at the desktop session.
    await application.evaluate(({ session }) => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, respond) => { const url = new URL(details.url); respond({ cancel: ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1' }); });
    });
    await window.reload();
    await window.waitForFunction(() => document.body?.innerText.includes('BentoPDF'));
    await window.waitForFunction(() => document.querySelector('#tool-grid')?.children.length > 0);
    assert.equal(await window.evaluate(() => localStorage.getItem('desktop-smoke-persistence')), 'same-origin');
    await window.waitForFunction(() => {
      const value = JSON.parse(localStorage.getItem('bentopdf:wasm-providers') || '{}');
      return value.pymupdf === location.origin + '/desktop-engines/pymupdf/' && value.ghostscript === location.origin + '/desktop-engines/gs/' && value.cpdf === location.origin + '/desktop-engines/cpdf/';
    });
    for (const path of ['/desktop-engines/pymupdf/dist/index.js', '/desktop-engines/gs/gs.js', '/desktop-engines/cpdf/coherentpdf.browser.min.js', '/desktop-engines/ocr/worker.min.js', '/desktop-engines/ocr/core/tesseract-core-lstm.js', '/desktop-engines/ocr/lang-data/eng.traineddata.gz', '/desktop-engines/ocr/lang-data/hun.traineddata.gz', '/desktop-engines/fonts/NotoSans-Regular.ttf']) assert.equal((await window.request.get(origin + path)).status(), 200, path);
    const externalBlocked = await window.evaluate(async () => {
      try { await fetch('https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/package.json'); return false; } catch { return true; }
    });
    assert.equal(externalBlocked, true);
    const state = await window.evaluate(() => ({
      node: typeof globalThis.require,
      process: typeof globalThis.process,
      bridge: typeof window.folioDesktop,
      secure: window.isSecureContext,
      isolated: window.crossOriginIsolated,
      sharedMemory: typeof SharedArrayBuffer,
      title: document.title,
    }));
    assert.equal(state.node, 'undefined');
    assert.equal(state.process, 'undefined');
    assert.equal(state.bridge, 'undefined');
    assert.equal(state.secure, true);
    assert.equal(state.isolated, true);
    assert.equal(state.sharedMemory, 'function');
    assert.match(state.title, /BentoPDF/i);
    const pdfWorker = (await readdir('site/assets')).find(name => /^pdf\.worker.*\.js$/.test(name));
    assert.ok(pdfWorker, 'The upstream PDF.js worker asset is bundled');
    for (const blobWrapper of [false, true]) {
      const action = await window.evaluate(({ path, blobWrapper }) => new Promise((resolve, reject) => {
        const target = new URL(path, location.href).href;
        const url = blobWrapper ? URL.createObjectURL(new Blob([`await import(${JSON.stringify(target)});`], { type: 'text/javascript' })) : target;
        const worker = new Worker(url, { type: 'module' });
        const finish = () => { clearTimeout(timer); worker.terminate(); if (blobWrapper) URL.revokeObjectURL(url); };
        const timer = setTimeout(() => { finish(); reject(new Error('Bundled PDF worker did not initialize')); }, 10_000);
        worker.onmessage = event => { finish(); resolve(event.data?.action); };
        worker.onerror = event => { finish(); reject(new Error(event.message || 'PDF worker load failed')); };
      }), { path: `/assets/${pdfWorker}`, blobWrapper });
      assert.equal(action, 'ready');
    }
    assert.equal(await application.evaluate(({ Menu }) => Boolean(Menu.getApplicationMenu()?.getMenuItemById('source-code'))), true);
    assert.equal(await window.evaluate(async () => (await fetch('/%2e%2e%2fpackage.json')).status), 404);

    const pdf = await PDFDocument.create();
    pdf.addPage([300, 400]);
    const bytes = await pdf.save();
    const destination = join(temporary, 'export.pdf');
    await application.evaluate(({ session }, filePath) => {
      globalThis.desktopSmokeDownload = new Promise(resolve => {
        session.defaultSession.once('will-download', (_event, item) => {
          item.setSavePath(filePath);
          item.once('done', (_doneEvent, state) => resolve(state));
        });
      });
    }, destination);
    await window.evaluate(data => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'application/pdf' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'export.pdf';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }, Array.from(bytes));
    assert.equal(await application.evaluate(() => globalThis.desktopSmokeDownload), 'completed');
    assert.deepEqual(new Uint8Array(await readFile(destination)), bytes);
    assert.equal((await PDFDocument.load(await readFile(destination))).getPageCount(), 1);
    assert.deepEqual(pageErrors, []);
    await window.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.allSettled(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished));
    });
    await mkdir('artifacts', { recursive: true });
    await window.screenshot({ path: 'artifacts/desktop-smoke.png' });
  } finally {
    await application?.close();
    await rm(temporary, { recursive: true, force: true });
  }
});
