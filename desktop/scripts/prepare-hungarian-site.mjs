import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(desktop, 'site');

const decodeEntity = (body) => {
  const key = body.toLowerCase();
  if (key === 'amp') return '&';
  if (key === 'lt') return '<';
  if (key === 'gt') return '>';
  if (key === 'quot') return '"';
  if (key === 'apos') return "'";
  if (key === 'nbsp') return ' ';
  if (key.startsWith('#x')) return String.fromCodePoint(parseInt(key.slice(2), 16));
  if (key.startsWith('#')) return String.fromCodePoint(parseInt(key.slice(1), 10));
  return '';
};
const decodeEntities = (value) => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, body) => decodeEntity(body));
const escapeText = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (value) => escapeText(value).replace(/"/g, '&quot;');

function makeTranslator(map) {
  return (raw, escape) => {
    const leading = raw.match(/^\s*/)[0];
    const trailing = raw.match(/\s*$/)[0];
    const core = raw.slice(leading.length, raw.length - trailing.length);
    if (!core) return raw;
    const decoded = decodeEntities(core);
      const candidates = [decoded, core, decoded.replace(/\s+/g, ' ')];
    for (const key of candidates) {
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        return leading + escape(map[key]) + trailing;
      }
    }
    return raw;
  };
}

function rewriteHref(value, slugs) {
  if (!value.startsWith('/') || value.startsWith('//')) return value;
  const match = value.match(/^([^?#]*)([?#].*)?$/);
  const pathPart = match[1];
  const suffix = match[2] || '';
  if (pathPart === '/') return '/hu/' + suffix;
  if (/^\/(assets|images|lucide|favicon|site\.webmanifest|locales|workers|libreoffice-wasm|pdfjs-viewer|pdfjs-annotation-viewer|desktop-engines|blog|docs)(\/|$)/.test(pathPart)) return value;
  const slug = pathPart.slice(1).replace(/\.html$/, '');
  if (slugs.has(slug)) return '/hu' + pathPart + suffix;
  return value;
}

function translateTag(tag, name, translate, slugs) {
  let result = tag;
  if (name === 'html') result = result.replace(/lang="en"/, 'lang="hu"');
  result = result.replace(/(\s+)([A-Za-z_:][-A-Za-z0-9_:.]*)(\s*=\s*)("([^"]*)"|'([^']*)')/g, (match, space, attr, eq, quoted, dq, sq) => {
    const value = dq !== undefined ? dq : sq;
    let next = value;
    if (attr === 'href') next = rewriteHref(value, slugs);
    else if (attr === 'alt' || attr === 'title' || attr === 'placeholder' || attr === 'aria-label') next = translate(value, escapeAttr);
    else if (attr === 'content' && name === 'meta') next = translate(value, escapeAttr);
    if (next === value) return match;
    return space + attr + eq + '"' + next + '"';
  });
  return result;
}

const tokenRegex = /<!--[\s\S]*?-->|<![^>]*>|<\/?[A-Za-z][^>]*>|[^<]+/g;

function transformPage(html, translate, slugs) {
  html = html.replace(/<script[^>]*data-language-redirect[^>]*><\/script>\s*/g, '');
  let rawTag = null;
  let output = '';
  for (const token of html.match(tokenRegex) || []) {
    if (token.startsWith('<!--') || token.startsWith('<!')) {
      output += token;
      continue;
    }
    if (token.startsWith('</')) {
      const nameMatch = token.slice(2).match(/^([A-Za-z0-9-]+)/);
      const name = nameMatch ? nameMatch[1].toLowerCase() : '';
      if (rawTag === name) rawTag = null;
      output += token;
      continue;
    }
    if (token.startsWith('<')) {
      if (rawTag) {
        output += token;
        continue;
      }
      const nameMatch = token.slice(1).match(/^([A-Za-z][A-Za-z0-9-]*)/);
      const name = nameMatch ? nameMatch[1].toLowerCase() : '';
      if (name === 'script' || name === 'style' || name === 'textarea') {
        rawTag = name;
        output += token;
      } else {
        output += translateTag(token, name, translate, slugs);
      }
      continue;
    }
    output += rawTag ? token : translate(token, escapeText);
  }
  return output;
}

const KEEP_LANGUAGES = new Set(['en', 'hu']);

export async function prepareHungarianSite() {
  const huDir = join(desktop, 'locales', 'hu');
  const htmlMap = JSON.parse(await readFile(join(huDir, 'html.json'), 'utf8'));
  const translate = makeTranslator(htmlMap);
  const localeRoot = join(site, 'locales');
  const languageDirs = (await readdir(localeRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const prunedLanguages = languageDirs.filter((code) => !KEEP_LANGUAGES.has(code));
  const files = (await readdir(site)).filter((name) => name.endsWith('.html')).sort();
  const slugs = new Set(files.map((name) => name.slice(0, -5)));
  for (const name of files) {
    const path = join(site, name);
    const html = await readFile(path, 'utf8');
    const rewritten = html.replace(/data-languages="[^"]*"/g, 'data-languages="hu"');
    if (rewritten !== html) await writeFile(path, rewritten);
  }
  const outDir = join(site, 'hu');
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  for (const name of files) {
    const html = await readFile(join(site, name), 'utf8');
    let transformed = transformPage(html, translate, slugs);
    transformed = transformed.replace('</body>', '  <script src="/assets/hu-navigation.js"></script>\n</body>');
    await writeFile(join(outDir, name), transformed);
  }
  const localeDir = join(site, 'locales', 'hu');
  await mkdir(localeDir, { recursive: true });
  for (const name of ['common.json', 'tools.json', 'ui.json']) {
    await cp(join(huDir, name), join(localeDir, name));
  }
  await cp(join(huDir, 'hungarian-navigation.js'), join(site, 'assets', 'hu-navigation.js'));
  for (const code of prunedLanguages) {
    await rm(join(localeRoot, code), { recursive: true, force: true });
  }
  for (const code of languageDirs) {
    if (code !== 'en' && !KEEP_LANGUAGES.has(code)) {
      await rm(join(site, code), { recursive: true, force: true });
    }
  }
  return { pages: files.length, localeFiles: 3, navigation: true, languages: [...KEEP_LANGUAGES], prunedLanguages };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await prepareHungarianSite()));
}



