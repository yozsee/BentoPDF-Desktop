import { createHash } from 'node:crypto';

const originalSha256 = '39b28c5dba7bf5807cc18ce4a59e63a82aa39b608a45ed15f2da9a9db42e879b';
const previousPatchedSha256 = 'e3a2c2adb79e2e1aeb162aa99f02cc51dcf06df2cb2a0fcc15607b34fcab513a';
const patchedSha256 = 'ec74f8fa43fa771c8f3102500abfb24d3a9135b7d0bc15e36cea9244ae72ed62';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const languageListBlock = /X=\[`en`[^\]]*\],Le=\{en:`English`[^}]*\}/;
const supportedLanguages = 'X=[`en`,`hu`],Le={en:`English`,hu:`Magyar`}';

export function applyHungarianI18n(bytes) {
  if (hash(bytes) === patchedSha256) {
    return { bytes, originalSha256, patchedSha256 };
  }
  const currentHash = hash(bytes);
  if (currentHash !== originalSha256 && currentHash !== previousPatchedSha256) {
    throw new Error('Hungarian i18n patch source changed.');
  }
  const text = bytes.toString('utf8');
  if (!languageListBlock.test(text)) {
    throw new Error('Hungarian i18n language list anchors missing.');
  }
  const patched = Buffer.from(text.replace(languageListBlock, supportedLanguages));
  if (hash(patched) !== patchedSha256) {
    throw new Error('Hungarian i18n patch result changed.');
  }
  return { bytes: patched, originalSha256, patchedSha256 };
}
