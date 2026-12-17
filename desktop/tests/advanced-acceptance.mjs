import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, stat, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { _electron as electron } from '@playwright/test';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(desktop, 'tests/fixtures');
const output = join(desktop, 'artifacts/advanced');
await mkdir(output, { recursive: true });
const python = process.env.BENTOPDF_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const openssl = process.env.BENTOPDF_OPENSSL || (process.platform === 'win32' ? join(process.env.ProgramFiles || 'C:/Program Files', 'Git/usr/bin/openssl.exe') : 'openssl');
process.env.BENTOPDF_OPENSSL = openssl;
const filter = process.env.BENTOPDF_ADVANCED_CASES?.split(',');
const report = { date: new Date().toISOString(), platform: process.platform, architecture: process.arch, cases: [] };
const expected = JSON.parse(await readFile(join(fixtures, 'expected.json'), 'utf8'));
const fixtureHashes = JSON.parse(await readFile(join(fixtures, 'checksums.json'), 'utf8'));
for (const [name, expectedHash] of Object.entries(fixtureHashes)) {
  const actual = createHash('sha256').update(await readFile(join(fixtures, name))).digest('hex');
  assert.equal(actual, expectedHash, `Fixture bytes changed: ${name}. Check binary Git attributes and regenerate checksums only after reviewing the fixture.`);
}
const inspect = (path, password) => JSON.parse(execFileSync(python, [join(desktop, 'tests/pdf-inspect.py'), path, ...(password ? [password] : [])], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
const file = name => join(fixtures, name);
const normalizeOcr = text => text.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
function editDistance(left, right) {
  const a = [...left], b = [...right];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
let application, window, origin;
let diagnostics = [];
let downloads = [];

async function boot() {
  const profile = await mkdtemp(join(tmpdir(), 'bentopdf-advanced-'));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ args: [desktop, `--user-data-dir=${profile}`], cwd: desktop, env, timeout: 30_000 });
  window = await application.firstWindow();
  window.setDefaultTimeout(25_000);
  await window.waitForURL(/http:\/\/127\.0\.0\.1:\d+\/hu\//);
  origin = new URL(window.url()).origin;
  await window.waitForFunction(() => !!JSON.parse(localStorage.getItem('bentopdf:wasm-providers') || '{}').cpdf);
  window.on('pageerror', e => diagnostics.push({ type: 'pageerror', message: e.message }));
  window.on('console', m => { if (['error', 'warning'].includes(m.type())) diagnostics.push({ type: m.type(), message: m.text() }); });
  window.on('requestfailed', r => diagnostics.push({ type: 'requestfailed', url: r.url().split('?')[0], message: r.failure()?.errorText }));
  return profile;
}
async function go(tool, name, input = '#file-input') {
  await window.goto(`${origin}/hu/${tool}`);
  await window.waitForLoadState('networkidle', { timeout: 25_000 });
  if (name) await window.locator(input).setInputFiles(file(name));
}
async function captureDownload(name, click, timeout = 120_000) {
  const destination = join(output, name);
  await application.evaluate(({ session }, { destination, timeout }) => {
    globalThis.advancedDownload = new Promise(resolve => {
      const timer = setTimeout(() => { session.defaultSession.removeListener('will-download', listener); resolve({ state: 'timeout' }); }, timeout);
      const listener = (_event, item) => {
        item.setSavePath(destination);
        item.once('done', (_done, state) => { clearTimeout(timer); resolve({ state, suggested: item.getFilename() }); });
      };
      session.defaultSession.once('will-download', listener);
    });
  }, { destination, timeout });
  await click();
  const result = await application.evaluate(() => globalThis.advancedDownload);
  assert.equal(result.state, 'completed', `Download did not complete: ${JSON.stringify(result)}; ${await window.locator('body').innerText()}`);
  assert.ok((await stat(destination)).size > 0);
  downloads.push(destination);
  return destination;
}
async function processPdf(name, timeout) {
  await window.locator('#process-btn').waitFor({ state: 'visible' });
  return captureDownload(name, () => window.locator('#process-btn').click(), timeout);
}
async function run(name, action) {
  if (filter && !filter.includes(name)) return;
  diagnostics = []; downloads = [];
  const start = Date.now();
  console.log(`RUN ${name}`);
  let profile;
  try {
    profile = await boot();
    const evidence = await action();
    await window.screenshot({ path: join(output, `${name}.png`) });
    report.cases.push({ name, status: 'passed', milliseconds: Date.now() - start, evidence, downloads, diagnostics });
    console.log(`PASS ${name}: ${JSON.stringify(evidence)}`);
  } catch (error) {
    const body = await window?.locator('body').innerText().catch(() => '');
    await window?.screenshot({ path: join(output, `${name}-failure.png`) }).catch(() => {});
    report.cases.push({ name, status: 'failed', milliseconds: Date.now() - start, error: error.message, body, downloads, diagnostics });
    console.log(`FAIL ${name}: ${error.message.slice(0, 250)}`);
  } finally {
    const child = application?.process();
    if (application) await Promise.race([application.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 5000))]);
    if (child && child.exitCode === null) child.kill('SIGKILL');
    if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
    application = undefined; window = undefined;
    await writeFile(join(output, `report-${process.platform}-${filter ? filter.join('-') : 'all'}.json`), JSON.stringify(report, null, 2) + '\n');
  }
}

await run('compress', async () => {
  await go('compress-pdf', 'compression.pdf');
  await window.locator('#compression-level').waitFor({ state: 'visible' });
  await window.locator('#compression-level').selectOption('high');
  const path = await processPdf('compressed.pdf');
  const pdf = inspect(path);
  assert.equal(pdf.pages, 1); assert.match(pdf.text, /COMPRESS KEEP TEXT 7429/);
  const before = (await stat(file('compression.pdf'))).size, after = (await stat(path)).size;
  assert.ok(after < before, `Not smaller: ${before} -> ${after}`);
  return { before, after, reduction: 1 - after / before, textPreserved: true };
});

await run('encrypt-unlock', async () => {
  await go('protect-pdf', 'text.pdf');
  await window.locator('#user-password-input').fill('AUDIT-7429');
  await window.locator('#owner-password-input').fill('OWNER-5318');
  const protectedPath = await processPdf('protected.pdf');
  assert.equal(inspect(protectedPath).encrypted, true); assert.equal(inspect(protectedPath).unlocked, false);
  assert.equal(inspect(protectedPath, 'WRONG').unlocked, false);
  const unlockedView = inspect(protectedPath, 'AUDIT-7429'); assert.equal(unlockedView.pages, 2); assert.match(unlockedView.text, /PUBLIC-KEEP-5318/);
  await go('unlock-pdf');
  await window.locator('#file-input').setInputFiles(protectedPath);
  await window.locator('#password-input').fill('AUDIT-7429');
  const plain = await processPdf('unlocked.pdf');
  const result = inspect(plain); assert.equal(result.encrypted, false); assert.equal(result.pages, 2); assert.match(result.text, /AUDIT ORIGINAL PAGE 2/);
  return { encryption: 'AES-256', rejectsWrongPassword: true, pages: result.pages, decryptTextPreserved: true };
});

await run('form-fill-flatten', async () => {
  await go('form-filler', 'form.pdf');
  const frame = window.frameLocator('#pdf-viewer-container iframe');
  await frame.locator('input[name="full_name"]').fill('Bento Acceptance');
  await frame.locator('input[name="project"]').fill('Release 7429');
  await frame.locator('input[name="approved"]').check();
  const filled = await processPdf('filled-form.pdf');
  const pdf = inspect(filled);
  assert.equal(pdf.fields.full_name.value, 'Bento Acceptance'); assert.equal(pdf.fields.project.value, 'Release 7429');
  assert.ok(pdf.widgets.length >= 3); assert.ok(pdf.widgets.every(w => w.appearance));
  await go('flatten-pdf'); await window.locator('#file-input').setInputFiles(filled);
  const flattened = await processPdf('flattened-form.pdf');
  const flat = inspect(flattened); assert.equal(Object.keys(flat.fields).length, 0); assert.equal(flat.widgets.length, 0);
  assert.match(flat.text, /Bento Acceptance/);
  return { interactiveFields: pdf.fields, widgetsWithAppearances: pdf.widgets.length, flatFields: 0, flatWidgets: 0 };
});

for (const [name, tool, input, markers, pages] of [
  ['word', 'word-to-pdf', 'office.docx', ['BENTO OFFICE AUDIT', 'Word conversion text 7429', '中文文档转换验收', '123.45', '678.90'], 1],
  ['excel', 'excel-to-pdf', 'office.xlsx', ['BENTO SHEET AUDIT', 'Alpha', 'Beta', '802.35'], 1],
  ['powerpoint', 'powerpoint-to-pdf', 'office.pptx', ['BENTO SLIDE AUDIT 1', 'BENTO SLIDE AUDIT 2', 'PowerPoint conversion text 7429'], 2],
]) await run(name, async () => {
  await go(tool, input);
  const path = await processPdf(`${name}.pdf`, 240_000);
  const result = inspect(path); assert.equal(result.pages, pages);
  const normalized = result.text.replace(/\s/g, '');
  for (const marker of markers) assert.ok(normalized.includes(marker.replace(/\s/g, '')), `Missing output text: ${marker}`);
  return { pages: result.pages, preserved: markers };
});

await run('office-recovery', async () => {
  await window.addInitScript(() => {
    const WorkerOriginal = window.Worker;
    globalThis.__officeFault = { blocked: 0, terminated: 0, created: 0 };
    window.Worker = class extends WorkerOriginal {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          if (event.data?.type === 'desktop-acceptance-blocked') globalThis.__officeFault.blocked++;
        });
      }
      postMessage(message, ...options) {
        if (message?.type === 'init' && String(message.sofficeJs).includes('/libreoffice-wasm/')) {
          this.officeAcceptanceWorker = true; globalThis.__officeFault.created++;
        }
        return super.postMessage(message, ...options);
      }
      terminate() {
        if (this.officeAcceptanceWorker) globalThis.__officeFault.terminated++;
        return super.terminate();
      }
    };
    const timerOriginal = window.setTimeout;
    let first = true;
    window.setTimeout = function(callback, delay, ...args) {
      // Accelerate only the first recovery deadline; the retry has its real 90s budget.
      if (delay === 90_000 && first) { first = false; delay = 1200; }
      return timerOriginal.call(this, callback, delay, ...args);
    };
  });
  let firstWorker = true;
  await window.route('**/libreoffice-wasm/browser.worker.global.js', async route => {
    if (!firstWorker) return route.continue();
    firstWorker = false;
    const response = await route.fetch();
    const block = 'self.addEventListener("message",event=>{if(event.data?.type==="convert"){event.stopImmediatePropagation();self.postMessage({type:"desktop-acceptance-blocked"});while(true){}}});\n';
    const headers = { ...response.headers() }; delete headers['content-length'];
    await route.fulfill({ response, headers, body: block + await response.text() });
  });
  await go('word-to-pdf', 'office.docx');
  const path = await processPdf('office-recovered.pdf', 180_000);
  const pdf = inspect(path);
  assert.match(pdf.text, /BENTO OFFICE AUDIT/); assert.ok(pdf.text.includes('中文文档转换验收'));
  const state = await window.evaluate(() => globalThis.__officeFault);
  assert.equal(state.blocked, 1); assert.equal(state.created, 2); assert.equal(state.terminated, 1);
  assert.ok(diagnostics.some(item => item.message?.includes('[Desktop Office recovery]')));
  return { faultInjection: 'infinite loop in the first Office worker on convert', firstDeadlineAcceleratedMs: 1200, ...state, realPdfAfterWorkerRestart: true };
});

for (const [name, input, lang, expectedKey] of [
  ['ocr-english', 'scan-english.pdf', 'eng', 'english_ocr'],
  ['ocr-hungarian', 'scan-hungarian.pdf', 'hun', 'hungarian_ocr'],
  ['ocr-chinese', 'scan-chinese.pdf', 'chi_sim', 'chinese_ocr'],
]) await run(name, async () => {
  if (!expected[expectedKey]?.length) return { skipped: 'No controlled fixture for this optional OCR language.' };
  assert.equal(inspect(file(input)).text.trim(), '', 'OCR input must be an image-only PDF');
  await go('ocr-pdf', input);
  await window.locator(`.lang-checkbox[value="${lang}"]`).check();
  await window.locator('#process-btn').click();
  await window.locator('#ocr-results').waitFor({ state: 'visible', timeout: 240_000 });
  const text = await window.locator('#ocr-text-output').inputValue();
  const reference = normalizeOcr(expected[expectedKey].join(''));
  const recognised = normalizeOcr(text);
  const characterErrorRate = editDistance(reference, recognised) / [...reference].length;
  assert.ok(characterErrorRate <= 0.1, `Controlled OCR character error rate ${(characterErrorRate * 100).toFixed(2)}% exceeds 10%: ${text}`);
  const path = await captureDownload(`${name}-searchable.pdf`, () => window.locator('#download-searchable-pdf').click());
  const result = inspect(path); assert.equal(result.pages, 1); assert.equal(normalizeOcr(result.text), recognised, 'Exported searchable text must preserve the recognised result');
  assert.ok(result.embeddedFonts.length > 0); assert.ok(result.embeddedFonts.every(font => font.validHeader), `Invalid embedded font structure: ${JSON.stringify(result.embeddedFonts)}`);
  return { inputHadText: false, language: lang, recognisedText: text, searchableText: result.text, characterErrorRate, acceptanceThreshold: 0.1, fontPrograms: result.embeddedFonts };
});

await run('original-text-edit', async () => {
  await go('edit-pdf-text', 'cjk-embedded.pdf');
  await window.locator('#pageWrap').waitFor({ state: 'visible', timeout: 60_000 });
  await window.locator('#find').click();
  await window.locator('#findText').fill('AUDIT ORIGINAL TITLE');
  await window.locator('#replText').fill('AUDIT EDITED TITLE');
  await window.locator('#findNext').click();
  await window.locator('#replAll').click();
  await window.locator('#findText').fill('嵌入字体保持清晰');
  await window.locator('#replText').fill('字体嵌入保持清晰');
  await window.locator('#findNext').click();
  await window.locator('#replAll').click();
  const path = await captureDownload('original-text-edited.pdf', () => window.locator('#save').click());
  const result = inspect(path);
  assert.match(result.text, /AUDIT EDITED TITLE/); assert.ok(!result.text.includes('AUDIT ORIGINAL TITLE'));
  assert.ok(result.text.replace(/\s/g, '').includes('中文验收：字体嵌入保持清晰。'));
  return { latinTextReplaced: true, chineseTextReplaced: true, pages: result.pages };
});

await run('digital-signature', async () => {
  await go('digital-sign-pdf', 'text.pdf');
  const certificate = join(output, 'test-cert.p12');
  // Disposable synthetic identity. Never commit a real private key or certificate.
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(output, 'test-key.pem'), '-out', join(output, 'test-cert.pem'), '-days', '2', '-subj', '/CN=BentoPDF Synthetic Acceptance/O=TEST ONLY NOT TRUSTED'], { stdio: 'ignore' });
  execFileSync(openssl, ['pkcs12', '-export', '-out', certificate, '-inkey', join(output, 'test-key.pem'), '-in', join(output, 'test-cert.pem'), '-passout', 'pass:AUDIT-ONLY'], { stdio: 'ignore' });
  await window.locator('#cert-input').setInputFiles(certificate);
  await window.locator('#cert-password').fill('AUDIT-ONLY');
  await window.locator('#sign-reason').fill('Synthetic acceptance only');
  const path = await processPdf('digitally-signed.pdf');
  const bytes = await readFile(path); assert.ok(bytes.includes(Buffer.from('/ByteRange')));
  const evidence = JSON.parse(execFileSync(python, [join(desktop, 'tests/verify-signature.py'), path, output], { encoding: 'utf8' }));
  assert.equal(evidence.integrityVerified, true); assert.equal(evidence.tamperedRejected, true);
  return evidence;
});

await run('workflow-redaction', async () => {
  await go('pdf-workflow');
  const workflow = {
    version: 1,
    nodes: [
      { id: 'source', type: 'PDFInputNode', position: { x: 40, y: 120 }, controls: {} },
      { id: 'redact', type: 'RedactNode', position: { x: 350, y: 120 }, controls: { redactMode: 'text', text: expected.redact_remove } },
      { id: 'rotate', type: 'RotateNode', position: { x: 650, y: 120 }, controls: { angle: '90' } },
      { id: 'save', type: 'DownloadNode', position: { x: 950, y: 120 }, controls: { filename: 'workflow-redacted' } },
    ],
    connections: [
      { id: 'a', source: 'source', sourceOutput: 'pdf', target: 'redact', targetInput: 'pdf' },
      { id: 'b', source: 'redact', sourceOutput: 'pdf', target: 'rotate', targetInput: 'pdf' },
      { id: 'c', source: 'rotate', sourceOutput: 'pdf', target: 'save', targetInput: 'pdf' },
    ],
  };
  const workflowPath = join(output, 'workflow.json');
  await writeFile(workflowPath, JSON.stringify(workflow));
  const chooser = window.waitForEvent('filechooser');
  await window.locator('#import-btn').click();
  await (await chooser).setFiles(workflowPath);
  const source = window.locator('wf-node').filter({ hasText: 'PDF 输入' });
  await source.click();
  await window.locator('#settings-content input[type="file"]').setInputFiles(file('text.pdf'));
  await window.locator('#settings-content').getByText('text.pdf', { exact: true }).waitFor();
  const exported = await captureDownload('workflow-export.json', () => window.locator('#export-btn').click());
  const saved = JSON.parse(await readFile(exported, 'utf8'));
  assert.equal(saved.nodes.length, 4); assert.equal(saved.connections.length, 3);
  const path = await captureDownload('workflow-redacted.pdf', () => window.locator('#run-btn').click(), 180_000);
  const result = inspect(path); assert.equal(result.pages, 2);
  assert.ok(!result.text.includes(expected.redact_remove));
  assert.ok(result.text.includes(expected.redact_keep));
  assert.ok(result.rotations.every(angle => angle === 90));
  assert.equal(result.residualMarkers[expected.redact_remove], false, 'Redacted term remains in a decoded PDF object');
  return { importedAndExportedNodes: 4, connectedSteps: 3, pages: result.pages, rotation: 90, redactedTextAndDecodedObjects: true, unrelatedTextPreserved: true };
});

console.log(JSON.stringify({ passed: report.cases.filter(c => c.status === 'passed').length, failed: report.cases.filter(c => c.status === 'failed').length }));
process.exitCode = report.cases.some(c => c.status !== 'passed') ? 1 : 0;
