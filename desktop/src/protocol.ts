import { realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';

export const PREFERRED_PORT = 47863;
export const APP_ORIGIN = `http://127.0.0.1:${PREFERRED_PORT}`;

export function isInternalUrl(value: string, origin = APP_ORIGIN): boolean {
  try {
    const url = new URL(value.startsWith('blob:') ? value.slice(5) : value);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.origin === origin && !url.username && !url.password;
  } catch { return false; }
}

export function isExternalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

function inside(root: string, target: string): boolean {
  const location = relative(root, target);
  return !isAbsolute(location) && location !== '..' && !location.startsWith('../') && !location.startsWith('..\\');
}

/** Resolve static assets and clean multi-page URLs, never a filesystem path outside site/. */
export async function resolveSiteFile(root: string, requestUrl: string, origin = APP_ORIGIN): Promise<string | null> {
  if (!isInternalUrl(requestUrl, origin) || requestUrl.startsWith('blob:')) return null;
  try {
    const url = new URL(requestUrl);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.includes('\0') || pathname.includes('\\')) return null;
    const base = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!inside(root, base)) return null;
    const candidates = [base];
    if (!extname(base)) candidates.push(`${base}.html`);
    candidates.push(resolve(base, 'index.html'));
    const canonicalRoot = await realpath(root);
    for (const candidate of candidates) {
      if (!inside(root, candidate)) continue;
      try {
        if (!(await stat(candidate)).isFile()) continue;
        const canonical = await realpath(candidate);
        if (inside(canonicalRoot, canonical)) return canonical;
      } catch { /* Try the next clean route candidate. */ }
    }
  } catch { /* Malformed URL or missing site directory. */ }
  return null;
}

export function mimeType(path: string): string {
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
    '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.gz': 'application/gzip', '.zip': 'application/zip',
    '.webmanifest': 'application/manifest+json',
  };
  return types[extname(path).toLowerCase()] ?? 'application/octet-stream';
}
