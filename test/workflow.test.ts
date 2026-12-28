import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SetupError } from '../src/demo.ts';
import { version } from '../src/package.ts';
import { writeWorkflow } from '../src/workflow.ts';
import { tempFolder, writeDemo } from './helpers.ts';

const DEMO = { name: 'shop', page: 'page.html', steps: [{ name: 'open' }] };
const OURS = fs.readFileSync(path.join(import.meta.dirname, '..', '.github', 'workflows', 'demo-video.yml'), 'utf8').replaceAll('\r\n', '\n').split('\n');

test('the workflow is the one of this repo, with the demo and the package in it', async (t) => {
  const root = tempFolder(t);
  const demo = writeDemo(path.join(root, 'site', 'demo'), DEMO);
  await assert.rejects(writeWorkflow(demo), (error) => error instanceof SetupError && /not in a git repository/.test(error.message));
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { build: 'x' } }));
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{}');
  const lines = fs.readFileSync(await writeWorkflow(demo), 'utf8').split('\n');
  assert.deepEqual(lines.filter((line) => !OURS.includes(line)), [
    `  STILLFRESH: npx --yes @vannt-dev/stillfresh@${version()}`, '  DEMO: site/demo/demo.json',
  ]);
  assert.equal(lines.length, OURS.length);
  await assert.rejects(writeWorkflow(demo), (error) => error instanceof SetupError && /already there/.test(error.message));
});

test('without a build script the place for a build is left as a comment', async (t) => {
  const root = tempFolder(t);
  fs.mkdirSync(path.join(root, '.git'));
  const text = fs.readFileSync(await writeWorkflow(writeDemo(path.join(root, 'my demo'), DEMO)), 'utf8');
  assert.match(text, /^      # - run: npm ci && npm run build\n      - run: \$STILLFRESH browsers$/m);
  assert.match(text, /^  DEMO: "my demo\/demo\.json"$/m);
});
