import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { extract } from '@electron-internal/extract-zip';
import { execFileSync } from 'node:child_process';
import { applyCjkFontPatch, applyLocalCjkMapping } from '../patches/libreoffice-cjk-font.mjs';
import { applyOfficeRecovery } from '../patches/office-recovery.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(await readFile(join(desktop, 'upstream.lock.json'), 'utf8'));
const cache = join(desktop, '.cache');
const site = join(desktop, 'site');
async function prepareCjkFont() {
  const fonts = JSON.parse(await readFile(join(desktop, 'fonts.lock.json'), 'utf8'));
  await mkdir(cache, { recursive: true });
  for (const asset of [fonts.font, fonts.notice]) {
    const path = join(cache, asset.name);
    let bytes = await readFile(path).catch(() => undefined);
    const valid = value => value && (!asset.bytes || value.length === asset.bytes) && createHash('sha256').update(value).digest('hex') === asset.sha256;
    if (!valid(bytes)) {
      const response = await fetch(`https://api.github.com/repos/${fonts.repository}/git/blobs/${asset.blob}`, { headers: { Accept: 'application/vnd.github+json', ...(process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) } });
      if (!response.ok) throw new Error(`CJK font download failed: HTTP ${response.status}`);
      const blob = await response.json();
      if (blob.encoding !== 'base64' || blob.sha !== asset.blob) throw new Error('Unexpected CJK font Git blob.');
      bytes = Buffer.from(blob.content, 'base64');
      if (!valid(bytes)) throw new Error('CJK font checksum mismatch.');
      await writeFile(path, bytes);
    }
  }
  const destination = join(site, 'desktop-engines/fonts');
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  await cp(join(cache, fonts.font.name), join(destination, fonts.font.name));
  await cp(join(cache, fonts.notice.name), join(destination, 'OFL.txt'));
  const worker = join(site, 'libreoffice-wasm/browser.worker.global.js');
  const patch = applyCjkFontPatch(await readFile(worker));
  await writeFile(worker, patch.bytes);
  const loaders = (await readdir(join(site, 'assets'))).filter(name => /^font-loader-.*\.js$/.test(name));
  if (loaders.length !== 1) throw new Error('Expected one upstream font-loader chunk. Review CJK mapping.');
  const loader = join(site, 'assets', loaders[0]);
  const mapping = applyLocalCjkMapping(await readFile(loader));
  await writeFile(loader, mapping.bytes);
  const officeLoaders = (await readdir(join(site, 'assets'))).filter(name => /^libreoffice-loader-.*\.js$/.test(name));
  if (officeLoaders.length !== 1) throw new Error('Expected one LibreOffice loader. Review worker recovery patch.');
  const officePath = join(site, 'assets', officeLoaders[0]);
  const office = applyOfficeRecovery(await readFile(officePath));
  await writeFile(officePath, office.bytes);
  return { ...fonts, compatibilityPatches: [
    { file: 'libreoffice-wasm/browser.worker.global.js', originalSha256: patch.originalSha256, patchedSha256: patch.patchedSha256 },
    { file: `assets/${loaders[0]}`, originalSha256: mapping.originalSha256, patchedSha256: mapping.patchedSha256 },
    { file: `assets/${officeLoaders[0]}`, originalSha256: office.originalSha256, patchedSha256: office.patchedSha256 },
  ] };
}
async function prepareDesktopEngines() {
  const root = join(desktop, 'node_modules/coherentpdf');
  const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  if (metadata.version !== '2.5.5') throw new Error('Desktop CoherentPDF must match the upstream-pinned 2.5.5 version.');
  const destination = join(site, 'desktop-engines/cpdf');
  await mkdir(destination, { recursive: true });
  await cp(join(root, 'dist'), destination, { recursive: true });
  const notices = join(site, 'desktop-engines/licenses/coherentpdf');
  await mkdir(notices, { recursive: true });
  for (const file of await readdir(root)) {
    if (/^(LICENSE|LICENCE|COPYING|NOTICE|README)([.-]|$)/i.test(file) && (await stat(join(root, file))).isFile()) {
      await cp(join(root, file), join(notices, file));
    }
  }
  const file = await readFile(join(destination, 'coherentpdf.browser.min.js'));
  const receiptPath = join(site, 'desktop-upstream.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  receipt.desktopEngines = { coherentpdf: { version: metadata.version, license: metadata.license, browserFileSha256: createHash('sha256').update(file).digest('hex'), source: metadata.repository }, cjkFont: await prepareCjkFont() };
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  console.log('Prepared local CoherentPDF, pinned CJK font and licence notices; applied the checked font compatibility patches.');
}

const sourceBuild = process.env.BENTOPDF_SITE_DIR;
if (sourceBuild) {
  const source = resolve(sourceBuild);
  const contains = (parent, child) => { const path = relative(parent, child); return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('../') && !path.startsWith('..\\')); };
  if (contains(source, site) || contains(site, source)) throw new Error('Source build must be separate from generated desktop/site.');
  await stat(join(source, 'index.html'));
  const staging = join(cache, `source-site-${process.pid}`);
  await mkdir(cache, { recursive: true });
  await rm(staging, { recursive: true, force: true });
  await cp(source, staging, { recursive: true });
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: resolve(desktop, '..'), encoding: 'utf8' }).trim();
  await writeFile(join(staging, 'desktop-upstream.json'), JSON.stringify({ variant: 'source-build', commit, dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: resolve(desktop, '..'), encoding: 'utf8' }).trim()), source: 'local build' }, null, 2) + '\n');
  await rm(site, { recursive: true, force: true }); await rename(staging, site);
  await prepareDesktopEngines();
  console.log(`Prepared local source build at commit ${commit}.`); process.exit(0);
}
const supplied = process.env.BENTOPDF_RELEASE_ZIP;
const archive = supplied ? resolve(supplied) : join(cache, lock.asset);
await mkdir(cache, { recursive: true });

async function digest(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), new Transform({ transform(chunk, _encoding, next) { hash.update(chunk); next(); } }));
  return hash.digest('hex');
}
let present = await stat(archive).then(() => true, () => false);
if (!present && supplied) throw new Error(`Release archive not found: ${archive}`);
if (!present) {
  console.log(`Downloading upstream ${lock.tag} ${lock.variant} (${(lock.bytes / 1e6).toFixed(1)} MB)…`);
  const response = await fetch(lock.url);
  if (!response.ok || !response.body) throw new Error(`Release download failed: HTTP ${response.status}`);
  const temporary = `${archive}.partial`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
    if ((await stat(temporary)).size !== lock.bytes || await digest(temporary) !== lock.sha256) throw new Error('Release checksum mismatch. Refusing to extract.');
    await rename(temporary, archive); present = true;
  } catch (error) { await rm(temporary, { force: true }); throw error; }
}
if (!present || (await stat(archive)).size !== lock.bytes || await digest(archive) !== lock.sha256) throw new Error('Release archive does not match upstream.lock.json. Refusing to extract.');
const receipt = { ...lock, preparedBy: 'BentoPDF Desktop' };
const current = await readFile(join(site, 'desktop-upstream.json'), 'utf8').then(JSON.parse, () => undefined);
if (current?.sha256 === lock.sha256 && await stat(join(site, 'index.html')).then(() => true, () => false)) {
  await prepareDesktopEngines();
  console.log(`Upstream ${lock.tag} already prepared and archive verified.`); process.exit(0);
}
const staging = join(cache, `site-${process.pid}`);
await rm(staging, { recursive: true, force: true });
await mkdir(staging);
try {
  await extract(archive, { dir: staging });
  let content = staging;
  if (!await stat(join(content, 'index.html')).then(() => true, () => false)) {
    content = join(staging, 'dist');
    if (!await stat(join(content, 'index.html')).then(() => true, () => false)) throw new Error('Upstream archive has no index.html. Layout requires review.');
  }
  await writeFile(join(content, 'desktop-upstream.json'), JSON.stringify(receipt, null, 2) + '\n');
  // Only generated site output is replaced. Application data lives in Electron userData.
  await rm(site, { recursive: true, force: true });
  await rename(content, site);
  await prepareDesktopEngines();
  console.log(`Prepared upstream ${lock.tag} ${lock.variant} UI with recorded desktop engine resources and compatibility patch.`);
} finally { await rm(staging, { recursive: true, force: true }); }
