import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { serveFolder } from '../src/server.ts';
import { tempFolder } from './helpers.ts';

/** fetch() tidies "..", so the raw path is sent with http. */
const status = (origin: string, raw: string) => new Promise<number>((resolve, reject) => {
  const { hostname, port } = new URL(origin);
  http.get({ hostname, port, path: raw }, (response) => { response.resume(); resolve(response.statusCode!); }).on('error', reject);
});

test('serves the folder and nothing outside it', async (t) => {
  const folder = tempFolder(t), site = path.join(folder, 'site');
  fs.mkdirSync(path.join(site, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(folder, 'site-private'));
  fs.writeFileSync(path.join(site, 'sub', 'index.html'), 'hello');
  fs.writeFileSync(path.join(folder, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(folder, 'site-private', 'a.txt'), 'secret');
  const server = await serveFolder(site);
  t.after(server.close);
  assert.equal(await status(server.origin, '/sub/'), 200);
  for (const raw of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/../site-private/a.txt', '/%E0', '/none']) {
    assert.equal(await status(server.origin, raw), 404, raw);
  }
});
