import { createHash } from 'node:crypto';

const originalSha256 = 'c0d802220fb8428f81675fc0c8a68c36f043455247e3bccbf115505ea3c13928';
// This is appended to the pinned upstream ES module. Its converter class is m;
// a complete-file hash guards that private implementation detail on upgrades.
const recovery = `
// BentoPDF Desktop: bound a non-returning Office worker and retry once.
const desktopOfficeConvert = m.prototype.convertToPdf;
m.prototype.convertToPdf = async function(file) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer;
    const timeout = new Error(document.documentElement.lang.startsWith('zh')
      ? 'Office 转换长时间未响应，请重新打开工具后重试。'
      : 'Office conversion timed out. Please reopen the tool and try again.');
    try {
      return await Promise.race([
        desktopOfficeConvert.call(this, file),
        new Promise((_, reject) => { timer = setTimeout(() => reject(timeout), 90_000); }),
      ]);
    } catch (error) {
      if (error !== timeout) throw error;
      const abandoned = this.converter;
      // destroy() sends a message and waits. A blocked WASM worker cannot reply;
      // terminate it directly, then settle every outstanding parent request.
      abandoned?.worker?.terminate();
      for (const request of abandoned?.pendingRequests?.values() || []) request.reject(timeout);
      abandoned?.pendingRequests?.clear();
      for (const url of [abandoned?.options?.sofficeWasm, abandoned?.options?.sofficeData]) {
        if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      }
      this.converter = null;
      this.initialized = false;
      this.initializing = false;
      if (attempt === 1) throw timeout;
      console.warn('[Desktop Office recovery] Terminated an unresponsive worker; retrying once.');
      await this.initialize();
    } finally {
      clearTimeout(timer);
    }
  }
};
`;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function applyOfficeRecovery(bytes) {
  const text = bytes.toString('utf8');
  if (hash(bytes) !== originalSha256) {
    if (!text.endsWith(recovery) || hash(Buffer.from(text.slice(0, -recovery.length))) !== originalSha256) throw new Error('LibreOffice loader changed. Review the desktop worker recovery patch.');
    return { bytes, originalSha256, patchedSha256: hash(bytes) };
  }
  const patched = Buffer.concat([bytes, Buffer.from(recovery)]);
  return { bytes: patched, originalSha256, patchedSha256: hash(patched) };
}
