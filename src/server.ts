import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

/** Serves one folder on 127.0.0.1 while a demo plays. Nothing outside the folder is served. */
export async function serveFolder(root: string) {
  const base = await fs.realpath(root);
  const server = http.createServer(async (request, response) => {
    try {
      let file = path.join(base, decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
      if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const real = await fs.realpath(file);
      if (!real.startsWith(base + path.sep)) throw new Error('outside the folder');
      const body = await fs.readFile(real);
      response.writeHead(200, { 'content-type': TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
