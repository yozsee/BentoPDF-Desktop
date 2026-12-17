import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Build-only rasterizer. Generated PNG/ICO/ICNS files ship; the native canvas module does not.
const image = await loadImage(await readFile(process.env.BENTOPDF_ICON_SOURCE ?? '../public/images/favicon.svg'));
function png(size) {
  const canvas = createCanvas(size, size);
  canvas.getContext('2d').drawImage(image, 0, 0, size, size);
  return canvas.toBuffer('image/png');
}
await mkdir('build', { recursive: true });
await writeFile('build/icon.png', png(1024));

const icoImage = png(256);
const icoHeader = Buffer.alloc(22);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);
icoHeader.writeUInt16LE(1, 10);
icoHeader.writeUInt16LE(32, 12);
icoHeader.writeUInt32LE(icoImage.length, 14);
icoHeader.writeUInt32LE(22, 18);
await writeFile('build/icon.ico', Buffer.concat([icoHeader, icoImage]));

const chunks = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(([type, size]) => {
  const data = png(size);
  const header = Buffer.alloc(8);
  header.write(type, 0, 4, 'ascii');
  header.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([header, data]);
});
const icnsHeader = Buffer.alloc(8);
icnsHeader.write('icns', 0, 4, 'ascii');
icnsHeader.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4);
await writeFile('build/icon.icns', Buffer.concat([icnsHeader, ...chunks]));
console.log('Generated build/icon.png, build/icon.ico, build/icon.icns');
