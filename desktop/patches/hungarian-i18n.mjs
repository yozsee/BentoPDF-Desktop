import { createHash } from 'node:crypto';

const originalSha256 = '39b28c5dba7bf5807cc18ce4a59e63a82aa39b608a45ed15f2da9a9db42e879b';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function applyHungarianI18n(bytes) {
  const text = bytes.toString('utf8');
  if (hash(bytes) !== originalSha256) {
    const restored = text.replace(',`hu`]', ']').replace(',hu:`Magyar`', '');
    if (hash(Buffer.from(restored)) !== originalSha256) {
      throw new Error('Hungarian i18n patch source changed.');
    }
    return { bytes, originalSha256, patchedSha256: hash(bytes) };
  }
  const arrayStart = text.indexOf('X=[`en`');
  const arrayEnd = text.indexOf(']', arrayStart);
  const mapStart = text.indexOf('Le={en:`English`');
  const mapEnd = text.indexOf('}', mapStart);
  if (arrayStart < 0 || arrayEnd < 0 || mapStart < 0 || mapEnd < 0) {
    throw new Error('Hungarian i18n anchors missing.');
  }
  if (!text.slice(arrayStart, arrayEnd).endsWith('`fa`')) {
    throw new Error('Hungarian i18n language list changed.');
  }
  let patched = text.slice(0, arrayEnd) + ',`hu`' + text.slice(arrayEnd);
  const newMapStart = patched.indexOf('Le={en:`English`');
  const newMapEnd = patched.indexOf('}', newMapStart);
  patched = patched.slice(0, newMapEnd) + ',hu:`Magyar`' + patched.slice(newMapEnd);
  const result = Buffer.from(patched);
  return { bytes: result, originalSha256, patchedSha256: hash(result) };
}
