import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { desktopRoot, exists, installPackage, launchInstalled, removePackage, sha256 } from '../scripts/install-check.mjs';

const supported = ['darwin', 'win32'].includes(process.platform);
const manifestPath = resolve(process.env.BENTOPDF_PACKAGE_MANIFEST ?? join(desktopRoot, `release/package-manifest-${process.platform}-${process.arch}.json`));

async function fixture(count, prefix, width) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < count; index++) pdf.addPage([width + index * 10, 450]).drawText(`${prefix} ${index + 1}`, { x: 25, y: 350, font });
  return Buffer.from(await pdf.save());
}

function nextDownload(cdp, timeout = 45_000) {
  let guid, filename;
  let timer;
  const dispose = () => { clearTimeout(timer); cdp.off('Browser.downloadWillBegin', begin); cdp.off('Browser.downloadProgress', progress); };
  let fulfill, reject;
  const begin = event => { guid = event.guid; filename = event.suggestedFilename; };
  const progress = event => {
    if (event.guid !== guid) return;
    if (event.state === 'completed') { dispose(); fulfill({ guid, filename, filePath: event.filePath }); }
    if (event.state === 'canceled') { dispose(); reject(new Error('Installed app download was canceled')); }
  };
  const promise = new Promise((resolve, fail) => { fulfill = resolve; reject = fail; timer = setTimeout(() => { dispose(); fail(new Error('Installed PDF export timed out')); }, timeout); });
  cdp.on('Browser.downloadWillBegin', begin);
  cdp.on('Browser.downloadProgress', progress);
  return { promise, dispose };
}

test('the real installer installs, runs the stock PDF tool, and is removed cleanly', { timeout: 240_000, skip: !supported }, async () => {
  if (process.platform === 'win32' && process.env.CI !== 'true' && process.env.BENTOPDF_ALLOW_LOCAL_INSTALL !== '1') {
    throw new Error('Windows installation verification is intended for a disposable CI runner; explicit BENTOPDF_ALLOW_LOCAL_INSTALL=1 is required elsewhere');
  }
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const extension = process.platform === 'darwin' ? '.dmg' : '.exe';
  const selected = process.env.BENTOPDF_INSTALLER
    ? manifest.artifacts.find(item => item.name === basename(process.env.BENTOPDF_INSTALLER))
    : manifest.artifacts.find(item => item.platform === process.platform && item.arch === process.arch && item.name.endsWith(extension));
  assert.ok(selected, 'The manifest must contain an installer matching this runner');
  assert.equal(selected.platform, process.platform);
  assert.equal(selected.arch, process.arch, 'Run each package on a runner with the same architecture');
  if (process.env.BENTOPDF_EXPECT_ARCH) assert.equal(process.arch, process.env.BENTOPDF_EXPECT_ARCH);
  if (process.env.BENTOPDF_EXPECT_PLATFORM) assert.equal(process.platform, process.env.BENTOPDF_EXPECT_PLATFORM);
  const installer = resolve(process.env.BENTOPDF_INSTALLER ?? join(resolve(manifestPath, '..'), selected.name));
  assert.equal(await sha256(installer), selected.sha256, 'Installer SHA256 must match the manifest before execution');
  const temporary = await mkdtemp(join(tmpdir(), 'bentopdf-install-'));
  const artifacts = join(desktopRoot, 'artifacts');
  await mkdir(artifacts, { recursive: true });
  const id = `installed-package-${process.platform}-${process.arch}`;
  const report = {
    schemaVersion: 1, outcome: 'running', platform: process.platform, arch: process.arch,
    package: selected, version: manifest.version, sourceCommit: manifest.sourceCommit,
    startedAt: new Date().toISOString(), checks: {},
    limitations: process.platform === 'darwin'
      ? ['CLI/CDP launch of a copied application is not a first Finder launch of a browser-quarantined download.', 'No quarantine metadata or OS security policy is changed.']
      : ['Silent CI installation does not exercise an interactive SmartScreen prompt from a browser download.', 'No Windows security or PowerShell execution policy is changed.'],
  };
  let installed, application, failure;
  try {
    installed = await installPackage(installer, temporary, report);
    assert.ok([manifest.version, `${manifest.version}.0`].includes(String(report.installedVersion)), 'Installed version must match the tested release');
    const receipt = JSON.parse(await readFile(join(installed.resources, 'site/desktop-upstream.json'), 'utf8'));
    assert.equal(receipt.version, manifest.upstream.version);
    assert.equal(receipt.sha256, manifest.upstream.sha256);
    assert.ok(await exists(join(installed.resources, 'licenses/BentoPDF-AGPL-3.0.txt')));
    assert.ok(await exists(join(installed.resources, 'site/desktop-engines/cpdf/coherentpdf.browser.min.js')));
    report.upstream = receipt;
    report.checks.installedResources = true;
    const profile = join(temporary, 'profile');
    application = await launchInstalled(installed.executable, profile);
    const { browser, context, page } = application;
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.waitForURL(/http:\/\/127\.0\.0\.1:\d+\/hu\//, { timeout: 30_000 });
    await page.waitForFunction(() => document.querySelector('#tool-grid')?.children.length > 0);
    await page.waitForFunction(() => document.documentElement.lang === 'hu' && document.body.innerText.includes('PDF egyesítése'));
    assert.equal(await page.evaluate(() => /[\u4e00-\u9fff]/.test(document.body.innerText)), false);
    await page.waitForFunction(() => {
      try { return JSON.parse(localStorage.getItem('bentopdf:wasm-providers') || '{}').cpdf === location.origin + '/desktop-engines/cpdf/'; }
      catch { return false; }
    });
    const origin = new URL(page.url()).origin;
    const state = await page.evaluate(() => ({ title: document.title, secure: isSecureContext, isolated: crossOriginIsolated, node: typeof globalThis.require, process: typeof globalThis.process }));
    assert.match(state.title, /BentoPDF/);
    assert.equal(state.secure, true);
    assert.equal(state.isolated, true);
    assert.equal(state.node, 'undefined');
    assert.equal(state.process, 'undefined');
    assert.equal(JSON.parse(await readFile(join(profile, 'desktop-server.json'), 'utf8')).port, Number(new URL(origin).port));
    report.checks.installedWindow = state;
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return ['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1' ? route.abort() : route.continue();
    });
    assert.equal((await page.request.get(origin + '/desktop-engines/cpdf/coherentpdf.browser.min.js')).status(), 200);
    await page.goto(`${origin}/hu/merge-pdf`);
    await page.waitForFunction(() => document.documentElement.lang === 'hu' && document.querySelector('h1')?.innerText.includes('PDF egyesítése'));
    await page.locator('#file-input').setInputFiles([
      { name: 'installed-a.pdf', mimeType: 'application/pdf', buffer: await fixture(3, 'Installed A', 300) },
      { name: 'installed-b.pdf', mimeType: 'application/pdf', buffer: await fixture(2, 'Installed B', 400) },
    ]);
    await page.waitForFunction(() => document.querySelector('#file-list')?.children.length === 2 && !document.querySelector('#process-btn')?.disabled);
    const downloads = join(temporary, 'downloads');
    await mkdir(downloads);
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
    const pending = nextDownload(cdp);
    let download;
    try { await page.locator('#process-btn').click(); download = await pending.promise; }
    finally { pending.dispose(); }
    const output = join(downloads, basename(download.filename));
    const bytes = await readFile(output);
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 5);
    assert.deepEqual(pdf.getPages().map(page => page.getWidth()), [300, 310, 320, 400, 410]);
    assert.deepEqual(pdf.getPages().map(page => page.getRotation().angle), [0, 0, 0, 0, 0]);
    assert.deepEqual(pageErrors, []);
    report.checks.pdfProcessing = { externalHttpBlocked: true, inputPages: [3, 2], outputPages: 5, sourceOrderPreserved: true, bytes: bytes.length, sha256: await sha256(output) };
    await writeFile(join(artifacts, `${id}-merged.pdf`), bytes);
    await page.screenshot({ path: join(artifacts, `${id}.png`) });
    await application.close(); application = undefined;
    await removePackage(installed, report); installed = undefined;
    report.outcome = 'passed';
  } catch (error) {
    installed ??= error.installedPackage;
    failure = error;
    report.outcome = 'failed'; report.error = error instanceof Error ? error.message : String(error);
    await application?.page.screenshot({ path: join(artifacts, `${id}-failure.png`) }).catch(() => {});
  } finally {
    const cleanupErrors = [];
    try { await application?.close(); } catch (error) { cleanupErrors.push(String(error)); }
    try { await removePackage(installed, report); } catch (error) { cleanupErrors.push(String(error)); }
    if (!cleanupErrors.length) {
      try { await rm(temporary, { recursive: true, force: true }); }
      catch (error) { cleanupErrors.push(String(error)); }
    }
    report.cleanupErrors = cleanupErrors;
    report.temporaryDirectoryRemoved = !await exists(temporary);
    if (cleanupErrors.length) { report.outcome = 'failed'; failure ??= new Error(cleanupErrors.join('\n')); }
    report.finishedAt = new Date().toISOString();
    await writeFile(join(artifacts, `${id}.json`), JSON.stringify(report, null, 2) + '\n');
  }
  if (failure) throw failure;
  console.log(`Verified ${selected.name}: installed native app, bundled engine, actual 3+2 PDF merge, and removal.`);
});
