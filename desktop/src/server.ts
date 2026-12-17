import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { mimeType, resolveSiteFile } from './protocol';
import { securityHeadersFor, type HeaderRule } from './security';

export async function startSiteServer(root: string, rules: HeaderRule[], port: number): Promise<{ server: Server; origin: string }> {
  let origin = '';
  const server = createServer(async (request, response) => {
    // The server has no API or user-file access. Host validation also rejects DNS rebinding.
    if (request.headers.host !== new URL(origin).host) {
      response.writeHead(403); response.end('Forbidden host'); return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }); response.end('Method not allowed'); return;
    }
    try {
      const url = new URL(request.url ?? '/', origin);
      const file = await resolveSiteFile(root, url.href, origin);
      if (!file) { response.writeHead(404); response.end('Not found'); return; }
      const headers = Object.fromEntries(securityHeadersFor(rules, url.pathname));
      response.writeHead(200, { ...headers, 'Content-Type': mimeType(file), 'Content-Length': (await stat(file)).size });
      if (request.method === 'HEAD') { response.end(); return; }
      createReadStream(file).on('error', () => response.destroy()).pipe(response);
    } catch {
      if (!response.headersSent) response.writeHead(404);
      response.end('Not found');
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const address = server.address();
      if (!address || typeof address === 'string') { reject(new Error('Invalid loopback server address')); return; }
      origin = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
  return { server, origin };
}
