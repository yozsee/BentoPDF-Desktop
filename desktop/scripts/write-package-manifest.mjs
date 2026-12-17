import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const directoryIndex = args.indexOf('--directory');
const directory = resolve(directoryIndex === -1 ? join(desktop, 'release') : args[directoryIndex + 1]);
const combined = args.includes('--combined');
const pkg = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
const upstream = JSON.parse(await readFile(join(desktop, 'upstream.lock.json'), 'utf8'));
const artifacts = [];
for (const name of (await readdir(directory)).sort()) {
  const match = name.match(/-(mac|win)-(arm64|x64)\.(dmg|zip|exe)$/);
  if (!match || !name.includes(`-${pkg.version}-`)) continue;
  const file = join(directory, name);
  const info = await stat(file);
  if (!info.isFile()) continue;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  artifacts.push({ name, platform: match[1] === 'mac' ? 'darwin' : 'win32', arch: match[2], bytes: info.size, sha256: hash.digest('hex') });
}
if (!artifacts.length) throw new Error(`No ${pkg.version} package artifacts found in ${directory}`);
if (combined) {
  const originals = (await readdir(directory)).filter(name => /^package-manifest-(darwin|win32)-(arm64|x64)\.json$/.test(name));
  if (!originals.length) throw new Error('Combined release requires the manifests from verified platform jobs');
  const verified = new Map();
  for (const name of originals) {
    const input = JSON.parse(await readFile(join(directory, name), 'utf8'));
    if (input.version !== pkg.version || (process.env.GITHUB_ACTIONS === 'true' && input.sourceCommit !== process.env.GITHUB_SHA)) throw new Error(`Build provenance mismatch: ${name}`);
    for (const artifact of input.artifacts) verified.set(artifact.name, artifact);
  }
  for (const artifact of artifacts) {
    const original = verified.get(artifact.name);
    if (!original || original.sha256 !== artifact.sha256 || original.bytes !== artifact.bytes) throw new Error(`Downloaded artifact checksum mismatch: ${artifact.name}`);
  }
}
const manifest = {
  schemaVersion: 1, version: pkg.version, generatedAt: new Date().toISOString(),
  sourceCommit: process.env.GITHUB_ACTIONS === 'true' ? process.env.GITHUB_SHA : null,
  workflowRun: process.env.GITHUB_ACTIONS === 'true' ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  upstream, artifacts,
};
const suffix = combined ? '' : `-${process.platform}-${process.arch}`;
const manifestPath = join(directory, `package-manifest${suffix}.json`);
const checksumPath = join(directory, `SHA256SUMS${suffix}.txt`);
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
await writeFile(checksumPath, artifacts.map(item => `${item.sha256}  ${item.name}`).join('\n') + '\n');
if (!combined) {
  const extension = process.platform === 'darwin' ? '.dmg' : '.exe';
  const primary = artifacts.find(item => item.platform === process.platform && item.arch === process.arch && item.name.endsWith(extension));
  if (!primary) throw new Error('No installer matches this runner platform and architecture');
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `installer=${join(directory, primary.name)}\nmanifest=${manifestPath}\nchecksums=${checksumPath}\n`);
}
console.log(JSON.stringify({ manifest: manifestPath, checksums: checksumPath, artifacts }, null, 2));
