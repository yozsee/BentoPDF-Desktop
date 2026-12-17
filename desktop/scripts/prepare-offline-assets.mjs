import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { applyCjkFontPatch, applyLocalCjkMapping } from '../patches/libreoffice-cjk-font.mjs';
import { applyOfficeRecovery } from '../patches/office-recovery.mjs';
import { applyHungarianI18n } from '../patches/hungarian-i18n.mjs';
import { prepareHungarianSite } from './prepare-hungarian-site.mjs';

const execFileAsync = promisify(execFile);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(desktop, '..');
const lock = JSON.parse(await readFile(join(desktop, 'offline-assets.lock.json'), 'utf8'));
const upstream = JSON.parse(await readFile(join(desktop, 'upstream.lock.json'), 'utf8'));
const cache = join(desktop, '.cache', 'offline-assets');
const site = join(desktop, 'site');
const assets = process.env.BENTOPDF_ASSET_DIR ? resolve(process.env.BENTOPDF_ASSET_DIR) : cache;
const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';

if (upstream.commit !== lock.upstreamCommit || upstream.version !== lock.bentopdfVersion) throw new Error('Offline asset lock does not match the pinned BentoPDF release.');

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function runTar(args) {
  await execFileAsync(isWindows ? 'tar.exe' : 'tar', args, { cwd: desktop, windowsHide: true });
}

async function resolveArchive(name, version, spec) {
  let path = join(assets, spec.file);
  if (!await access(path).then(() => true, () => false)) path = join(cache, spec.file);
  if (!await access(path).then(() => true, () => false)) {
    if (process.env.BENTOPDF_SKIP_ASSET_DOWNLOAD === '1') throw new Error(`Missing offline asset: ${path}`);
    await mkdir(cache, { recursive: true });
    console.log(`Downloading ${name}@${version}...`);
    await execFileAsync(npm, ['pack', `${name}@${version}`, '--pack-destination', cache], { cwd: desktop, windowsHide: true });
    path = join(cache, spec.file);
  }
  if (!await access(path).then(() => true, () => false)) throw new Error(`Expected asset archive was not created: ${path}`);
  const actual = await digest(path);
  if (actual !== spec.sha256) throw new Error(`SHA-256 mismatch for ${spec.file}: ${actual}`);
  if (path !== join(cache, spec.file)) await copyFile(path, join(cache, spec.file));
  return join(cache, spec.file);
}

async function extract(archive, folder) {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await runTar(['-xzf', archive, '-C', folder]);
  return join(folder, 'package');
}

await mkdir(cache, { recursive: true });
await access(join(site, 'index.html'));

const specs = [
  ['@bentopdf/pymupdf-wasm', lock.engines.pymupdf.version, lock.engines.pymupdf],
  ['@bentopdf/gs-wasm', lock.engines.ghostscript.version, lock.engines.ghostscript],
  ['tesseract.js', lock.ocr.tesseract.version, lock.ocr.tesseract],
  ['tesseract.js-core', lock.ocr.core.version, lock.ocr.core],
  ...Object.entries(lock.ocr.languages).map(([lang, spec]) => [`@tesseract.js-data/${lang}`, '1.0.0', spec]),
];
const archives = new Map();
for (const [name, version, spec] of specs) archives.set(spec.file, await resolveArchive(name, version, spec));

const engines = join(site, 'desktop-engines');
await rm(engines, { recursive: true, force: true });
const pymupdfStage = await extract(archives.get(lock.engines.pymupdf.file), join(cache, 'unpack-pymupdf'));
await rm(join(engines, 'pymupdf'), { recursive: true, force: true });
await cp(pymupdfStage, join(engines, 'pymupdf'), { recursive: true });
const ghostscriptStage = await extract(archives.get(lock.engines.ghostscript.file), join(cache, 'unpack-ghostscript'));
await rm(join(engines, 'gs'), { recursive: true, force: true });
await cp(join(ghostscriptStage, 'assets'), join(engines, 'gs'), { recursive: true });

const cpdfSource = join(desktop, 'node_modules', 'coherentpdf');
const cpdfMetadata = JSON.parse(await readFile(join(cpdfSource, 'package.json'), 'utf8'));
if (cpdfMetadata.version !== lock.engines.coherentpdf) throw new Error('CoherentPDF version does not match the offline asset lock.');
await rm(join(engines, 'cpdf'), { recursive: true, force: true });
await mkdir(join(engines, 'cpdf'), { recursive: true });
await copyFile(join(cpdfSource, 'dist', 'coherentpdf.browser.min.js'), join(engines, 'cpdf', 'coherentpdf.browser.min.js'));

const workerStage = await extract(archives.get(lock.ocr.tesseract.file), join(cache, 'unpack-tesseract-worker'));
const coreStage = await extract(archives.get(lock.ocr.core.file), join(cache, 'unpack-tesseract-core'));
const ocr = join(engines, 'ocr');
await rm(ocr, { recursive: true, force: true });
await mkdir(join(ocr, 'core'), { recursive: true });
await mkdir(join(ocr, 'lang-data'), { recursive: true });
await copyFile(join(workerStage, 'dist', 'worker.min.js'), join(ocr, 'worker.min.js'));
for (const file of await readdir(coreStage)) if (/\.(?:js|wasm)$/.test(file)) await copyFile(join(coreStage, file), join(ocr, 'core', file));
for (const [language, spec] of Object.entries(lock.ocr.languages)) {
  const packageRoot = await extract(archives.get(spec.file), join(cache, `unpack-tesseract-${language}`));
  await copyFile(join(packageRoot, lock.ocr.trainedDataVersion, `${language}.traineddata.gz`), join(ocr, 'lang-data', `${language}.traineddata.gz`));
}

const font = join(engines, 'fonts', 'NotoSans-Regular.ttf');
await mkdir(dirname(font), { recursive: true });
const cachedFont = join(cache, 'NotoSans-Regular.ttf');
if (!await access(cachedFont).then(() => true, () => false)) {
  if (process.env.BENTOPDF_SKIP_ASSET_DOWNLOAD === '1') throw new Error(`Missing OCR font: ${cachedFont}`);
  const url = 'https://raw.githubusercontent.com/googlefonts/noto-fonts/ffebf8c1ee449e544955a7e813c54f9b73848eac/hinted/ttf/NotoSans/NotoSans-Regular.ttf';
  const response = await fetch(url);
  if (!response.ok) throw new Error(`OCR font download failed: HTTP ${response.status}`);
  await writeFile(cachedFont, Buffer.from(await response.arrayBuffer()));
}
if (await digest(cachedFont) !== lock.ocrFont.sha256) throw new Error('OCR font SHA-256 mismatch.');
await copyFile(cachedFont, font);
const notices = join(engines, 'licenses');
await mkdir(notices, { recursive: true });
for (const [name, packageRoot] of [['tesseract.js', workerStage], ['tesseract.js-core', coreStage], ['pymupdf', pymupdfStage], ['ghostscript', ghostscriptStage], ['coherentpdf', cpdfSource]]) {
  const target = join(notices, name);
  await mkdir(target, { recursive: true });
  for (const file of await readdir(packageRoot)) if (/^(LICENSE|LICENCE|COPYING|NOTICE)([.-]|$)/i.test(file)) await cp(join(packageRoot, file), join(target, file), { recursive: true });
}
for (const [language, spec] of Object.entries(lock.ocr.languages)) {
  const packageRoot = await extract(archives.get(spec.file), join(cache, `unpack-tesseract-${language}`));
  const target = join(notices, `tesseract-data-${language}`);
  await mkdir(target, { recursive: true });
  for (const file of await readdir(packageRoot)) if (/^(LICENSE|LICENCE|COPYING|NOTICE|README|package)([.-]|$)/i.test(file)) await cp(join(packageRoot, file), join(target, file), { recursive: true });
}
await copyFile(join(root, 'desktop', 'tests', 'fixtures', 'NOTO-LICENSE.txt'), join(engines, 'fonts', 'OFL-1.1.txt'));

const patchedWorker = join(site, 'libreoffice-wasm', 'browser.worker.global.js');
const workerPatch = applyCjkFontPatch(await readFile(patchedWorker));
await writeFile(patchedWorker, workerPatch.bytes);
const fontLoaders = (await readdir(join(site, 'assets'))).filter(name => /^font-loader-.*\.js$/.test(name));
if (fontLoaders.length !== 1) throw new Error('Expected one upstream font-loader chunk.');
const fontLoader = join(site, 'assets', fontLoaders[0]);
const fontMapping = applyLocalCjkMapping(await readFile(fontLoader));
const notoFontUrl = 'https://rawcdn.githack.com/googlefonts/noto-fonts/ffebf8c1ee449e544955a7e813c54f9b73848eac/hinted/ttf/NotoSans/NotoSans-Regular.ttf';
const localOcrFontUrl = '/desktop-engines/fonts/NotoSans-Regular.ttf';
let fontLoaderText = fontMapping.bytes.toString('utf8');
if (fontLoaderText.includes(notoFontUrl)) {
  if (fontLoaderText.split(notoFontUrl).length !== 2) throw new Error('Expected one upstream Noto Sans URL in font loader.');
  fontLoaderText = fontLoaderText.replace(notoFontUrl, localOcrFontUrl);
  await writeFile(fontLoader, fontLoaderText);
} else if (!fontLoaderText.includes(localOcrFontUrl)) throw new Error('Local OCR font mapping is missing.');
const officeLoaders = (await readdir(join(site, 'assets'))).filter(name => /^libreoffice-loader-.*\.js$/.test(name));
if (officeLoaders.length !== 1) throw new Error('Expected one LibreOffice loader chunk.');
const officeLoader = join(site, 'assets', officeLoaders[0]);
const officePatch = applyOfficeRecovery(await readFile(officeLoader));
await writeFile(officeLoader, officePatch.bytes);

const wasmChunk = join(site, 'assets', 'wasm-provider-gi2S8VDx.js');
const wasmOriginalHash = 'bfd3cee10021a14612b44fb17d93ea62fe8fa0c4c003bca43b0a420913e78119';
const wasmPatchedHash = '0db04e6a2aa2c5e8c592366fcfd551b40299691991a7060fb1f2782a9f9596ba';
let wasmText = await readFile(wasmChunk, 'utf8');
const wasmHash = await digest(wasmChunk);
if (wasmHash === wasmOriginalHash) {
  for (const [remote, local] of [
    ['https://cdn.jsdelivr.net/npm/@bentopdf/pymupdf-wasm@0.11.16/', '/desktop-engines/pymupdf/'],
    ['https://cdn.jsdelivr.net/npm/@bentopdf/gs-wasm@0.1.1/assets/', '/desktop-engines/gs/'],
    ['https://cdn.jsdelivr.net/npm/coherentpdf@2.5.5/dist/', '/desktop-engines/cpdf/'],
  ]) {
    if (wasmText.split(remote).length !== 2) throw new Error(`Expected one pinned URL: ${remote}`);
    wasmText = wasmText.replace(remote, local);
  }
  await writeFile(wasmChunk, wasmText);
} else if (wasmHash !== wasmPatchedHash) throw new Error('WASM provider chunk changed; review the offline defaults patch.');

const fontLoaderPatchedHash = await digest(fontLoader);
const tesseractChunk = join(site, 'assets', 'tesseract-runtime-BFCY0uWC.js');
const tesseractOriginalHash = 'ec563bdf9cc8011f0a2bbd9d6bad432da734d699b639afda41b21a371b751840';
const tesseractIntermediateHash = 'aae13761aa6d38a5a7fec3e16e39a7626f216a68d5cc69e75bf200d00e425583';
const tesseractPatchedHash = '896c3d3fde10f0c9429265b1dc76f9a31d19842aff314424ac6a98bdf5a44c4f';
let tesseractText = await readFile(tesseractChunk, 'utf8');
let tesseractHash = await digest(tesseractChunk);
if (tesseractHash === tesseractOriginalHash) {
  for (const [remote, local] of [
    ['workerPath:`https://cdn.jsdelivr.net/npm/tesseract.js@v${r}/dist/worker.min.js`', 'workerPath:`/desktop-engines/ocr/worker.min.js`'],
    ['function Q(){return{BASE_URL:`/`,DEV:!1,MODE:`production`,PROD:!0,SSR:!1}}', 'function Q(){return{BASE_URL:`/`,DEV:!1,MODE:`production`,PROD:!0,SSR:!1,VITE_TESSERACT_WORKER_URL:`/desktop-engines/ocr/worker.min.js`,VITE_TESSERACT_CORE_URL:`/desktop-engines/ocr/core`,VITE_TESSERACT_LANG_URL:`/desktop-engines/ocr/lang-data`,VITE_TESSERACT_AVAILABLE_LANGUAGES:`eng,hun`,VITE_OCR_FONT_BASE_URL:`/desktop-engines/fonts`}}'],
  ]) {
    if (tesseractText.split(remote).length !== 2) throw new Error(`Expected one Tesseract runtime anchor: ${remote.slice(0, 80)}`);
    tesseractText = tesseractText.replace(remote, local);
  }
  tesseractHash = 'intermediate';
}
if (tesseractHash === 'intermediate' || tesseractHash === tesseractIntermediateHash) {
  const uOriginal = 'function u(){return{BASE_URL:`/`,DEV:!1,MODE:`production`,PROD:!0,SSR:!1}}';
  const uPatched = 'function u(){return{BASE_URL:`/`,DEV:!1,MODE:`production`,PROD:!0,SSR:!1,VITE_TESSERACT_AVAILABLE_LANGUAGES:`eng,hun`}}';
  if (tesseractText.split(uOriginal).length !== 2) throw new Error('Expected one Tesseract language environment anchor.');
  tesseractText = tesseractText.replace(uOriginal, uPatched);
  await writeFile(tesseractChunk, tesseractText);
  tesseractHash = await digest(tesseractChunk);
}
if (tesseractHash !== tesseractPatchedHash) throw new Error('Tesseract runtime chunk changed; review the offline configuration patch.');

const i18nChunk = join(site, 'assets', 'i18n-Bv2o0ELK.js');
const i18nPatch = applyHungarianI18n(await readFile(i18nChunk));
await writeFile(i18nChunk, i18nPatch.bytes);
const hungarianSite = await prepareHungarianSite();

const receiptPath = join(site, 'desktop-upstream.json');
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
receipt.desktopEngines = {
  ...receipt.desktopEngines,
  offline: {
    engines: { pymupdf: lock.engines.pymupdf.version, ghostscript: lock.engines.ghostscript.version, coherentpdf: lock.engines.coherentpdf },
    ocr: { tesseract: lock.ocr.tesseract.version, core: lock.ocr.core.version, languages: Object.keys(lock.ocr.languages) },
    assets: Object.fromEntries(await Promise.all([...archives].map(async ([name, path]) => [name, await digest(path)]))),
    hungarianSite,
    patches: {
      wasmProvider: { originalSha256: wasmOriginalHash, patchedSha256: await digest(wasmChunk) },
      tesseractRuntime: { originalSha256: tesseractOriginalHash, patchedSha256: await digest(tesseractChunk) },
      cjkWorker: { originalSha256: workerPatch.originalSha256, patchedSha256: workerPatch.patchedSha256 },
      fontLoader: { originalSha256: fontMapping.originalSha256, patchedSha256: await digest(fontLoader) },
      officeLoader: { originalSha256: officePatch.originalSha256, patchedSha256: officePatch.patchedSha256 },
      hungarianI18n: { originalSha256: i18nPatch.originalSha256, patchedSha256: i18nPatch.patchedSha256 },
    },
  },
};
await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
console.log('Prepared offline WASM engines, English/Hungarian OCR data and local fonts with pinned checksums.');
