import { createHash } from 'node:crypto';

// @matbee/libreoffice-converter 2.5.0 does not ship a CJK font. Install the
// separately pinned OFL font before LibreOfficeKit's first fontconfig scan.
// Fail closed on upstream changes so this compatibility patch gets reviewed.
const originalSha256 = '9fffabd06765f4915ff20e2a659bd7d47db26c11509ceb3291d801502576c86e';
// Fetch before importScripts: awaiting network after onRuntimeInitialized can
// yield to LibreOffice's blocking main loop and deadlock worker initialization.
const initialization = 'try{console.log("[Worker] Setting up Module with explicit paths:",';
const prefetch = 'try{const desktopFontResponse=await fetch(new URL("/desktop-engines/fonts/NotoSansSC-VF.ttf",self.location.origin));if(!desktopFontResponse.ok)throw new Error("Desktop CJK font unavailable: "+desktopFontResponse.status);const desktopFontBytes=new Uint8Array(await desktopFontResponse.arrayBuffer());console.log("[Worker] Setting up Module with explicit paths:",';
const moduleConfig = 'self.Module={mainScriptUrlOrBlob:e,';
const withFont = 'self.Module={preRun:[()=>{self.Module.FS.mkdirTree("/instdir/share/fonts/truetype");self.Module.FS.writeFile("/instdir/share/fonts/truetype/NotoSansSC-VF.ttf",desktopFontBytes);}],mainScriptUrlOrBlob:e,';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function applyCjkFontPatch(bytes) {
  const text = bytes.toString('utf8');
  if (hash(bytes) !== originalSha256) {
    // Idempotence still verifies the complete original, not just a marker.
    const restored = text.replace(withFont, moduleConfig).replace(prefetch, initialization);
    if (restored === text || hash(Buffer.from(restored)) !== originalSha256) {
      throw new Error('LibreOffice worker changed. Review the desktop CJK compatibility patch before packaging.');
    }
    return { bytes, originalSha256, patchedSha256: hash(bytes) };
  }
  if (text.split(moduleConfig).length !== 2 || text.split(initialization).length !== 2) throw new Error('LibreOffice CJK patch anchor must occur exactly once.');
  const patched = Buffer.from(text.replace(initialization, prefetch).replace(moduleConfig, withFont));
  return { bytes: patched, originalSha256, patchedSha256: hash(patched) };
}

export function applyLocalCjkMapping(bytes) {
  const originalSha256 = '30be9be33cb2a8a39192ed5558dfa73189f3692ed3a2e93bdcb7784a4d12d956';
  const remote = 'https://rawcdn.githack.com/googlefonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf';
  const local = '/desktop-engines/fonts/NotoSansSC-VF.ttf';
  const remoteNoto = 'https://rawcdn.githack.com/googlefonts/noto-fonts/ffebf8c1ee449e544955a7e813c54f9b73848eac/hinted/ttf/NotoSans/NotoSans-Regular.ttf';
  const localNoto = '/desktop-engines/fonts/NotoSans-Regular.ttf';
  const text = bytes.toString('utf8');
  if (hash(bytes) !== originalSha256) {
    let restored = text.replace(local, remote);
    if (restored.includes(localNoto)) {
      if (restored.split(localNoto).length !== 2) throw new Error('Local OCR font mapping must occur exactly once.');
      restored = restored.replace(localNoto, remoteNoto);
    }
    if (hash(Buffer.from(restored)) !== originalSha256) throw new Error('Upstream font loader changed. Review the local CJK mapping before packaging.');
    return { bytes, originalSha256, patchedSha256: hash(bytes) };
  }
  if (text.split(remote).length !== 2) throw new Error('CJK font URL must occur exactly once.');
  const patched = Buffer.from(text.replace(remote, local));
  return { bytes: patched, originalSha256, patchedSha256: hash(patched) };
}
