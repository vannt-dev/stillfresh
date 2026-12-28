import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { captionFor, parseDemo, SetupError } from '../src/demo.ts';

const base = { name: 'd', page: 'page.html', steps: [{ name: 'one' }] };
const parse = (demo: object) => parseDemo(JSON.stringify(demo), 'demo/demo.json');
const refuses = (demo: object, message: RegExp) => assert.throws(() => parse(demo), (error) => error instanceof SetupError && message.test(error.message));

test('fills in what a demo file leaves out', () => {
  const demo = parse(base);
  assert.equal(demo.root, path.resolve('demo'));
  assert.deepEqual([demo.viewport, demo.size], [{ width: 1280, height: 720 }, { width: 1280, height: 720 }]);
  assert.deepEqual(demo.langs, ['']);
  assert.equal(demo.steps[0]!.hold, 1.5);
});

test('takes the languages from the captions', () => {
  const demo = parse({ ...base, steps: [{ name: 'one', caption: { en: 'Hello', vi: 'Xin chào' } }, { name: 'two' }] });
  assert.deepEqual(demo.langs, ['en', 'vi']);
  assert.equal(captionFor(demo.steps[0]!, 'vi'), 'Xin chào');
  assert.equal(captionFor(demo.steps[1]!, 'vi'), undefined);
});

test('the hash follows the content and not the layout of the file', () => {
  const same = parseDemo(JSON.stringify(base, null, 4), 'demo/demo.json');
  assert.equal(same.hash, parse(base).hash);
  assert.notEqual(parse({ ...base, steps: [{ name: 'one', hold: 2 }] }).hash, same.hash);
});

test('says what is wrong with a demo file', () => {
  assert.throws(() => parseDemo('{', 'demo.json'), /not valid JSON/);
  refuses({ ...base, stepz: [] }, /unknown key "stepz"/);
  refuses({ ...base, name: '../up' }, /"name" must be/);
  refuses({ ...base, url: 'http://localhost:3000' }, /either "page".*or "url"/);
  refuses({ name: 'd', url: 'file:///etc/passwd', steps: base.steps }, /must start with http/);
  refuses({ ...base, viewport: { width: 1281, height: 720 } }, /even whole numbers/);
  refuses({ ...base, also: ['avi'] }, /"also" must be a list with "mp4" or "gif"/);
  refuses({ ...base, steps: [] }, /at least one step/);
  refuses({ ...base, steps: [{ click: '#a' }] }, /step 1 needs a "name"/);
  refuses({ ...base, steps: [{ name: 'a' }, { name: 'a' }] }, /two steps are called "a"/);
  refuses({ ...base, steps: [{ name: 'a', clik: '#a' }] }, /step "a": unknown key "clik"/);
  refuses({ ...base, steps: [{ name: 'a', click: 3 }] }, /"click" must be a string/);
  refuses({ ...base, steps: [{ name: 'a', click: '#a', at: [1] }] }, /"at" must be \[x, y\]/);
  refuses({ ...base, steps: [{ name: 'a', at: [1, 2] }] }, /"at" goes with/);
  refuses({ ...base, steps: [{ name: 'a', zoom: 9 }] }, /from 1 to 4/);
  refuses({ ...base, steps: [{ name: 'a', showDownload: true }] }, /no step before it has "download"/);
  refuses({ ...base, steps: [{ name: 'a', caption: { en: 'x', vi: 'y' } }, { name: 'b', caption: { en: 'x' } }] }, /"b" has no caption in vi/);
});
