import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { check, record } from '../src/commands.ts';
import { noBrowser, tempFolder, writeDemo } from './helpers.ts';

test('one odd play is not a change, and an unsteady recording is said at once', { skip: noBrowser }, async (t) => {
  // A page that is red on the visits listed in `odd`. Visits: one per play of the steps.
  let visit = 0, odd: number[] = [];
  const server = http.createServer((request, response) => {
    if (request.url !== '/') { response.writeHead(404).end(); return; }
    visit++;
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><body style="background:${odd.includes(visit) ? 'red' : 'white'}"><h1>Page</h1>`);
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const demo = writeDemo(tempFolder(t), {
    name: 'odd', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, viewport: { width: 320, height: 200 },
    size: { width: 320, height: 200 }, steps: [{ name: 'open', hold: 0.1 }],
  });
  const next = (...plays: number[]) => { odd = plays.map((n) => visit + n); };

  next(3);
  assert.deepEqual((await record(demo, '')).unsteady, ['open']);
  assert.equal(visit, 3);
  assert.deepEqual((await record(demo, '')).unsteady, []);

  next(1);
  const once = await check(demo, '');
  assert.deepEqual([once.upToDate, once.steps], [true, [{ step: 'open', state: 'same' }]]);
  assert.match(once.notes.join(), /not steady.*open/);

  next(1, 2);
  const twice = await check(demo, '');
  assert.deepEqual([twice.upToDate, twice.steps[0]!.state, twice.notes], [false, 'changed', []]);

  const before = visit;
  assert.equal((await check(demo, '')).upToDate, true);
  assert.equal(visit, before + 1, 'a page that is the same is played once');
});
