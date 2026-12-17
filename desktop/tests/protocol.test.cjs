const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, symlink, rm, realpath } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { isInternalUrl, isExternalUrl, mimeType, resolveSiteFile } = require('../dist/protocol');
const { parseSecurityHeaders, securityHeadersFor } = require('../dist/security');

test('only the persistent app origin and its Blob previews stay inside Electron', () => {
  assert.ok(isInternalUrl('http://127.0.0.1:47863/merge-pdf'));
  assert.ok(isInternalUrl('blob:http://127.0.0.1:47863/preview-id'));
  for (const url of ['file:///etc/passwd', 'http://127.0.0.1:47864/', 'http://127.0.0.1.evil:47863/', 'http://user@127.0.0.1:47863/', 'http://127.0.0.1:80/', 'blob:null/id']) assert.equal(isInternalUrl(url), false);
  assert.ok(isExternalUrl('https://github.com/alam00000/bentopdf'));
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'ms-settings:privacy', 'https://user:pass@evil.test']) assert.equal(isExternalUrl(url), false);
});

test('clean page routes work without enabling directory traversal or symlink escapes', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'bentopdf-routes-'));
  const site = join(await realpath(temporary), 'site');
  try {
    await mkdir(join(site, 'hu'), { recursive: true });
    await writeFile(join(site, 'index.html'), 'root');
    await writeFile(join(site, 'merge-pdf.html'), 'merge');
    await writeFile(join(site, 'hu', 'index.html'), 'oldal');
    await writeFile(join(temporary, 'secret.txt'), 'outside');
    assert.equal(await resolveSiteFile(site, 'http://127.0.0.1:47863/'), join(site, 'index.html'));
    assert.equal(await resolveSiteFile(site, 'http://127.0.0.1:47863/merge-pdf?x=1'), join(site, 'merge-pdf.html'));
    assert.equal(await resolveSiteFile(site, 'http://127.0.0.1:47863/hu/'), join(site, 'hu', 'index.html'));
    for (const path of ['/%2e%2e%2fsecret.txt', '/%2e%2e%5csecret.txt', '/%00', '/missing.js']) assert.equal(await resolveSiteFile(site, `http://127.0.0.1:47863${path}`), null);
    try {
      await symlink(join(temporary, 'secret.txt'), join(site, 'escape.txt'));
      assert.equal(await resolveSiteFile(site, 'http://127.0.0.1:47863/escape.txt'), null);
    } catch (error) { if (process.platform !== 'win32' || error.code !== 'EPERM') throw error; }
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('upstream security policy and per-path docs CSP are preserved', () => {
  const rules = parseSecurityHeaders(`/*\n  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-eval' https://cdn.jsdelivr.net\n  Cross-Origin-Embedder-Policy: credentialless\n/docs/*\n  ! Content-Security-Policy\n  Content-Security-Policy: script-src 'self' 'sha256-example'\n`);
  assert.match(securityHeadersFor(rules, '/merge-pdf').get('Content-Security-Policy'), /unsafe-eval/);
  assert.equal(securityHeadersFor(rules, '/docs/test').get('Content-Security-Policy'), "script-src 'self' 'sha256-example'");
  assert.equal(securityHeadersFor(rules, '/').get('Cross-Origin-Embedder-Policy'), 'credentialless');
  assert.equal(securityHeadersFor(rules, '/').get('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.equal(mimeType('qpdf.wasm'), 'application/wasm');
  assert.equal(mimeType('worker.mjs'), 'text/javascript; charset=utf-8');
});


test('loopback server serves upstream headers and rejects wrong Hosts and writes', async () => {
  const { startSiteServer } = require('../dist/server');
  const { request } = require('node:http');
  const temporary = await mkdtemp(join(tmpdir(), 'bentopdf-http-'));
  let server;
  try {
    await writeFile(join(temporary, 'index.html'), 'BentoPDF');
    await writeFile(join(temporary, 'worker.js'), 'self.postMessage("ready")');
    const hosted = await startSiteServer(temporary, [], 0); server = hosted.server;
    const page = await fetch(hosted.origin + '/');
    assert.equal(page.status, 200);
    assert.equal(await page.text(), 'BentoPDF');
    assert.equal(page.headers.get('Cross-Origin-Embedder-Policy'), 'credentialless');
    const worker = await fetch(hosted.origin + '/worker.js');
    assert.equal(worker.headers.get('Content-Type'), 'text/javascript; charset=utf-8');
    assert.equal((await fetch(hosted.origin + '/', { method: 'HEAD' })).status, 200);
    assert.equal((await fetch(hosted.origin + '/', { method: 'POST' })).status, 405);
    assert.equal((await fetch(hosted.origin + '/%2e%2e%2foutside')).status, 404);
    const reboundStatus = await new Promise((resolve, reject) => {
      const req = request(hosted.origin, { headers: { Host: 'evil.example' } }, response => { response.resume(); resolve(response.statusCode); });
      req.on('error', reject); req.end();
    });
    assert.equal(reboundStatus, 403);
  } finally { server?.closeAllConnections(); await new Promise(resolve => server ? server.close(resolve) : resolve()); await rm(temporary, { recursive: true, force: true }); }
});
