import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import { mkdirSync, realpathSync } from 'node:fs';
import { access, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { Server } from 'node:http';
import { isExternalUrl, isInternalUrl, PREFERRED_PORT } from './protocol';
import { parseSecurityHeaders } from './security';
import { startSiteServer } from './server';

function runsFromNetwork(): boolean {
  if (process.platform !== 'win32') return false;
  try { return realpathSync.native(process.execPath).startsWith('\\\\'); } catch { return false; }
}

if (runsFromNetwork() && !process.argv.includes('--no-sandbox') && !app.commandLine.hasSwitch('no-sandbox')) {
  app.relaunch({ args: [...process.argv.slice(1), '--no-sandbox'] });
  app.exit(0);
}

app.setName('BentoPDF Desktop');
const profile = app.commandLine.getSwitchValue('user-data-dir');
if (profile) { mkdirSync(resolve(profile), { recursive: true }); app.setPath('userData', resolve(profile)); }
mkdirSync(app.getPath('userData'), { recursive: true });
let origin = '';
let server: Server | undefined;
const site = app.isPackaged ? join(process.resourcesPath, 'site') : join(__dirname, '../site');

function internal(value: string) { return isInternalUrl(value, origin); }
function openExternal(value: string) {
  if (isExternalUrl(value)) void shell.openExternal(value).catch(() => {});
}

async function createWindow(url = `${origin}/hu/`) {
  const window = new BrowserWindow({
    title: 'BentoPDF Desktop', width: 1360, height: 920, minWidth: 960, minHeight: 640,
    backgroundColor: '#111827', show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (internal(target)) void createWindow(target);
    else openExternal(target);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (!internal(target)) { event.preventDefault(); openExternal(target); }
  });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.on('did-finish-load', () => {
    if (!internal(window.webContents.getURL())) return;
    void window.webContents.executeJavaScript(`(() => {
      try {
        const key = 'bentopdf:wasm-providers';
        const value = JSON.parse(localStorage.getItem(key) || '{}');
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        value.pymupdf = ${JSON.stringify(`${origin}/desktop-engines/pymupdf/`)};
        value.ghostscript = ${JSON.stringify(`${origin}/desktop-engines/gs/`)};
        value.cpdf = ${JSON.stringify(`${origin}/desktop-engines/cpdf/`)};
        localStorage.setItem(key, JSON.stringify(value));
      } catch { /* Do not replace malformed settings. */ }
    })()`).catch(() => {});
  });
  await window.loadURL(url);
}

async function ready() {
  await access(join(site, 'index.html'));
  const rules = parseSecurityHeaders(await readFile(join(site, '_headers'), 'utf8'));
  const settingsPath = join(app.getPath('userData'), 'desktop-server.json');
  let port = PREFERRED_PORT;
  try {
    const saved = JSON.parse(await readFile(settingsPath, 'utf8'));
    if (Number.isInteger(saved.port) && saved.port > 1023 && saved.port <= 65535) port = saved.port;
  } catch { /* First launch uses a fixed preferred port. */ }
  let hosting;
  try { hosting = await startSiteServer(site, rules, port); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    hosting = await startSiteServer(site, rules, 0);
    console.warn('The saved local port is busy; a new loopback origin was selected and persisted.');
  }
  ({ server, origin } = hosting);
  await writeFile(settingsPath, JSON.stringify({ port: Number(new URL(origin).port) }) + '\n');
  const fontAccess = new Set<number>();
  session.defaultSession.setPermissionCheckHandler((contents, permission) => {
    if (!contents || !internal(contents.getURL())) return false;
    return permission === 'clipboard-sanitized-write' || permission === 'fullscreen' || (permission === 'local-fonts' && fontAccess.has(contents.id));
  });
  session.defaultSession.setPermissionRequestHandler((contents, permission, respond) => {
    if (!internal(contents.getURL())) { respond(false); return; }
    if (permission === 'clipboard-sanitized-write' || permission === 'fullscreen') { respond(true); return; }
    if (permission === 'local-fonts') {
      if (fontAccess.has(contents.id)) { respond(true); return; }
      const owner = BrowserWindow.fromWebContents(contents);
      if (!owner) { respond(false); return; }
      void dialog.showMessageBox(owner, {
        type: 'question', title: 'Helyi betűtípusok elérése',
        message: 'Engedélyezi, hogy a BentoPDF olvashassa a telepített betűtípusokat a PDF szerkesztéséhez?',
        buttons: ['Engedélyezés', 'Mégse'], defaultId: 1, cancelId: 1,
      }).then(result => { if (result.response === 0) fontAccess.add(contents.id); respond(result.response === 0); }, () => respond(false));
      return;
    }
    respond(false);
  });
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, respond) => {
    const request = new URL(details.url);
    respond({ cancel: ['http:', 'https:'].includes(request.protocol) && request.hostname !== '127.0.0.1' });
  });
  session.defaultSession.on('will-download', (event, item, contents) => {
    if (!internal(contents?.getURL() ?? '')) { event.preventDefault(); return; }
    item.setSaveDialogOptions({ title: 'Fájl mentése', defaultPath: basename(item.getFilename()) });
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: 'Fájl', submenu: [{ label: 'Vissza az eszközök főoldalára', accelerator: 'CmdOrCtrl+Shift+H', click: (_item, window) => { if (window instanceof BrowserWindow) void window.loadURL(`${origin}/hu/`); } }, { type: 'separator' }, { role: 'close', label: 'Bezárás' }, { role: 'quit', label: 'Kilépés' }] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { label: 'Súgó', submenu: [
      { id: 'source-code', label: 'Az asztali változat teljes forráskódja', click: () => openExternal('https://github.com/CherryYang05/bentopdf-desktop') },
      { label: 'BentoPDF eredeti projekt', click: () => openExternal('https://github.com/alam00000/bentopdf') },
      { label: 'Az asztali változatról', click: () => { void dialog.showMessageBox({
        type: 'info', title: 'BentoPDF Desktop', message: `BentoPDF Desktop ${app.getVersion()}`,
        detail: 'A BentoPDF nem hivatalos, nyílt forráskódú asztali csomagolása. Az eredeti felület és eszközök megőrizve, AGPL-3.0 licenc alatt.\nTeljes forráskód: https://github.com/CherryYang05/bentopdf-desktop',
      }); } },
    ] },
  ]));
  await createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const window = BrowserWindow.getAllWindows()[0]; if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(ready).catch(error => {
    dialog.showErrorBox('BentoPDF Desktop indítási hiba', `Ellenőrizze, hogy az oldal erőforrásai és a helyi port elérhetők-e.\n${error instanceof Error ? error.message : String(error)}`);
    app.quit();
  });
}
app.on('before-quit', () => { server?.closeAllConnections(); server?.close(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
