import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadDemo } from '../src/demo.ts';
import { tempFolder } from './helpers.ts';

const BIN = path.join(import.meta.dirname, '..', 'bin', 'stillfresh.ts');
const run = (cwd: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' });
  return { status, stdout, stderr };
};

test('init writes a demo that can be read, and never over one that is there', (t) => {
  const folder = tempFolder(t);
  assert.equal(run(folder, 'init').status, 0);
  assert.equal(loadDemo(path.join(folder, 'demo', 'demo.json')).name, 'orders');
  assert.match(fs.readFileSync(path.join(folder, 'demo', '.gitignore'), 'utf8'), /changed/);
  const again = run(folder, 'init');
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already there/);
});

test('exits with 2 when nothing can be said about the video', (t) => {
  const folder = tempFolder(t);
  for (const [args, message] of [
    [['check'], /cannot read/], [['chekc'], /unknown command "chekc"/], [['check', 'a', 'b'], /one demo at a time/], [['check', '--nope'], /--nope/],
  ] as const) {
    const { status, stderr } = run(folder, ...args);
    assert.equal(status, 2, args.join(' '));
    assert.match(stderr, message);
  }
  run(folder, 'init');
  const early = run(folder, 'check');
  assert.equal(early.status, 2);
  assert.match(early.stderr, /has not been recorded yet/);
  assert.match(run(folder, 'record', '--lang', 'fr').stderr, /no captions in "fr"/);
});
