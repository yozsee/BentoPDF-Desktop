import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

export const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export async function exists(path) {
  try { await lstat(path); return true; }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; }
}
export async function sha256(path) { const hash = createHash('sha256'); for await (const chunk of createReadStream(path)) hash.update(chunk); return hash.digest('hex'); }
export function run(file, args, { timeout = 120_000, allowFailure = false } = {}) {
  return new Promise((resolve, reject) => execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
    const result = { exitCode: error ? (typeof error.code === 'number' ? error.code : null) : 0, stdout: stdout.trim(), stderr: stderr.trim() };
    if (error && !allowFailure) reject(new Error(`${basename(file)} failed: ${result.stderr || result.stdout || error.message}`));
    else resolve(result);
  }));
}
export async function waitUntil(check, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 200)); }
  throw new Error('Timed out waiting for the installed application state');
}
async function closeBrowser(browser) {
  if (!browser) return;
  let timer;
  try {
    await Promise.race([browser.close().catch(() => {}), new Promise(resolve => { timer = setTimeout(resolve, 5000); })]);
  } finally { clearTimeout(timer); }
}
// Keep the PowerShell host consistent with the runner's PSModulePath. Launching
// Windows PowerShell 5 from a pwsh 7 job can load incompatible module manifests.
const powershell = (action, file, destination) => run(process.env.BENTOPDF_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', join(desktopRoot, 'scripts/windows-package-check.ps1'), '-Action', action, '-File', file, ...(destination ? ['-Destination', destination] : [])]);

export async function installPackage(installer, temporary, report) {
  const destination = join(temporary, 'installed');
  await mkdir(destination);
  if (process.platform === 'darwin') {
    report.imageIntegrity = await run('hdiutil', ['verify', installer]);
    const mountpoint = join(temporary, 'mounted-dmg');
    await mkdir(mountpoint);
    let mounted = false;
    try {
      await run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mountpoint, installer]);
      mounted = true;
      const names = (await readdir(mountpoint)).filter(name => name.endsWith('.app'));
      assert.equal(names.length, 1, 'The image must contain exactly one application');
      const application = join(destination, names[0]);
      await run('ditto', [join(mountpoint, names[0]), application]);
      report.installation = { method: 'read-only DMG mount and ditto copy', mountedReadOnly: true };
      const plist = join(application, 'Contents/Info.plist');
      const executableName = (await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', plist])).stdout;
      const version = (await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', plist])).stdout;
      report.installedVersion = version;
      const executable = join(application, 'Contents/MacOS', executableName);
      report.binaryArchitecture = (await run('lipo', ['-archs', executable])).stdout;
      assert.ok(report.binaryArchitecture.split(/\s+/).includes(process.arch === 'x64' ? 'x86_64' : process.arch), 'The installed binary must match the runner architecture');
      report.signing = {
        verification: await run('codesign', ['--verify', '--deep', '--strict', application], { allowFailure: true }),
        details: await run('codesign', ['--display', '--verbose=4', application], { allowFailure: true }),
        gatekeeperAssessment: await run('spctl', ['--assess', '--type', 'execute', '--verbose=4', application], { allowFailure: true, timeout: 30_000 }),
        quarantine: await run('xattr', ['-p', 'com.apple.quarantine', application], { allowFailure: true }),
      };
      assert.equal(report.signing.verification.exitCode, 0, 'The application bundle signature must verify; a complete ad-hoc signature is sufficient without Developer ID');
      return { executable, resources: join(application, 'Contents/Resources'), destination };
    } finally {
      if (mounted) { await run('hdiutil', ['detach', mountpoint]); report.imageDetached = true; }
    }
  }
  const installed = { executable: join(destination, 'BentoPDF Desktop.exe'), resources: join(destination, 'resources'), destination };
  try {
    await powershell('Install', installer, destination);
    report.installation = { method: 'NSIS /S /currentuser with explicit temporary /D destination' };
    const executable = join(destination, 'BentoPDF Desktop.exe');
    assert.ok(await exists(executable), 'The NSIS-installed executable must exist at the requested destination');
    const bytes = await readFile(executable);
    const offset = bytes.readUInt32LE(0x3c);
    const machine = bytes.readUInt16LE(offset + 4);
    report.binaryArchitecture = machine === 0x8664 ? 'x64' : machine === 0xaa64 ? 'arm64' : `PE-${machine.toString(16)}`;
    assert.equal(report.binaryArchitecture, process.arch);
    report.signing = { installer: JSON.parse((await powershell('Inspect', installer)).stdout), executable: JSON.parse((await powershell('Inspect', executable)).stdout) };
    report.installedVersion = report.signing.executable.productVersion;
    return installed;
  } catch (error) {
    // Let the caller run the NSIS uninstaller even when post-install metadata
    // inspection fails before this function can return the installed location.
    if (await exists(installed.executable)) error.installedPackage = installed;
    throw error;
  }
}

export async function removePackage(installed, report) {
  if (!installed) return;
  if (process.platform === 'win32') {
    const uninstaller = (await readdir(installed.destination)).find(name => /^uninstall.*\.exe$/i.test(name));
    assert.ok(uninstaller, 'NSIS must provide an uninstaller');
    await powershell('Uninstall', join(installed.destination, uninstaller));
    await waitUntil(async () => !await exists(installed.destination), 60_000);
    report.uninstall = { method: 'NSIS /S', destinationRemoved: true };
  } else {
    await rm(installed.destination, { recursive: true });
    report.uninstall = { method: 'remove the temporary copied application', destinationRemoved: !await exists(installed.destination) };
  }
}

/** Launch the installed binary without Playwright's Electron loader or product-code changes. */
export async function launchInstalled(executable, profile) {
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, ['--remote-debugging-port=0', `--user-data-dir=${profile}`], { env: environment, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: false });
  let browser;
  let output = '';
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Installed app did not start within 30 seconds. ${output.slice(-1500)}`)), 30_000);
      child.stderr.on('data', chunk => {
        output = (output + chunk.toString()).slice(-12_000);
        const match = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Installed app exited before startup (${code}). ${output.slice(-1500)}`)); });
    });
    browser = await chromium.connectOverCDP(endpoint, { timeout: 20_000 });
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 20_000 });
    return { browser, context, page, close: async () => {
      await closeBrowser(browser);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await waitUntil(() => child.exitCode !== null || child.signalCode !== null, 15_000);
    } };
  } catch (error) { await closeBrowser(browser); child.kill('SIGTERM'); throw error; }
}
