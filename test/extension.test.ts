import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { check, record } from '../src/commands.ts';
import { SetupError } from '../src/demo.ts';
import { play, speakOnly } from '../src/player.ts';
import { FIXTURES, noBrowser, tempFolder, writeDemo } from './helpers.ts';

const PAGE = '<!doctype html><body style="font:24px sans-serif;background:#fff"><h1>A page</h1>';
const demo = (extension: string) => ({
  name: 'camera', page: 'page.html', extension, viewport: { width: 640, height: 360 }, steps: [
    { name: 'open', worker: 'openCamera(tab)', waitFor: '#camera', caption: { en: 'Open it', vi: 'Mở lên' }, hold: 0.1 },
    { name: 'save', click: '#camera', download: true, hold: 0.1 },
    { name: 'picture', showDownload: true, hold: 0.1 },
    { name: 'popup', goto: 'extension:popup.html', waitFor: '#popup', hold: 0.1 },
  ],
});

test('an extension is recorded and checked in each language, and stays as it was built', { skip: noBrowser }, async (t) => {
  const folder = tempFolder(t), extension = path.join(folder, 'extension');
  fs.cpSync(path.join(FIXTURES, 'extension'), extension, { recursive: true });
  const manifest = fs.readFileSync(path.join(extension, 'manifest.json'), 'utf8');
  const parsed = writeDemo(path.join(folder, 'demo'), demo('../extension'), PAGE);
  await Promise.all(['en', 'vi'].map(async (lang) => {
    await record(parsed, lang);
    assert.deepEqual((await check(parsed, lang)).steps.map(({ state }) => state), ['same', 'same', 'same', 'same'], lang);
  }));
  const picture = (lang: string) => fs.readFileSync(path.join(parsed.dir, '.stillfresh', `camera.${process.platform}.${lang}`, '01-open.png'));
  assert.ok(!picture('en').equals(picture('vi')), 'the button is in the language of the demo');
  assert.equal(fs.readFileSync(path.join(extension, 'manifest.json'), 'utf8'), manifest);
});

// Only macOS needs this, and pull requests are not tested there.
test('an extension can be left one language, with the default for what is not translated', async (t) => {
  const extension = tempFolder(t);
  const write = (locale: string, texts: Record<string, string>) => {
    fs.mkdirSync(path.join(extension, '_locales', locale), { recursive: true });
    fs.writeFileSync(path.join(extension, '_locales', locale, 'messages.json'), JSON.stringify(Object.fromEntries(Object.entries(texts).map(([name, message]) => [name, { message }]))));
  };
  write('en', { save: 'Save', open: 'Open', close: 'Close' });
  write('pt', { save: 'Guardar', open: 'Abrir' });
  write('pt_BR', { save: 'Salvar' });
  await speakOnly(extension, 'en', 'pt-BR');
  assert.deepEqual(fs.readdirSync(path.join(extension, '_locales')), ['en']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(extension, '_locales', 'en', 'messages.json'), 'utf8')),
    { save: { message: 'Salvar' }, open: { message: 'Abrir' }, close: { message: 'Close' } });
});

test('a folder without an extension in it is named', async (t) => {
  const folder = tempFolder(t);
  const parsed = writeDemo(folder, demo('dist'), PAGE);
  await assert.rejects(play(parsed, 'en', { onShot: async () => {} }), (error) => error instanceof SetupError && /no manifest\.json in .*dist/.test(error.message));
});
