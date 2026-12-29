import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, after, describe, mock, test } from 'node:test';
import os from 'node:os';
import { check, record, videoFile } from '../src/commands.ts';
import { loadDemo, SetupError } from '../src/demo.ts';
import { VideoWriter } from '../src/ffmpeg.ts';
import { StepError } from '../src/player.ts';
import { noBrowser, writeDemo } from './helpers.ts';

const PAGE = `<!doctype html><style>body{font:20px sans-serif;background:#fff}button{background:#2563eb;color:#fff}#note{color:#555}</style>
<h1>Shop</h1><button id="buy">Buy</button><p id="note" hidden>Bought</p><input id="name"><time id="clock"></time>
<script>clock.textContent = performance.timeOrigin + performance.now();
buy.onclick = () => { note.hidden = false; setTimeout(() => { note.hidden = true; }, 3000); };</script>`;
const DEMO = { name: 'shop', page: 'page.html', also: ['gif', 'mp4'], viewport: { width: 640, height: 360 }, size: { width: 640, height: 360 }, mask: ['#clock'], steps: [
  { name: 'open', caption: 'The shop', hold: 0.2 },
  { name: 'buy', click: '#buy', waitFor: '#note', zoom: 1.5, zoomOn: '#note', caption: 'Buy it', hold: 0.3 },
  { name: 'later', hold: 2.5 },
  { name: 'name', click: '#name', type: 'Kim', press: 'Tab', caption: 'Say who you are', hold: 0.2 },
] };

describe('a recorded page', { skip: noBrowser }, () => {
  let root: string;
  let count = 0;
  const copy = () => { const to = path.join(root, `copy${count++}`); fs.cpSync(path.join(root, 'shop'), to, { recursive: true }); return to; };
  const states = async (folder: string) => {
    const result = await check(loadDemo(path.join(folder, 'demo.json')), '');
    return { ...result, states: Object.fromEntries(result.steps.map(({ step, state }) => [step, state])) };
  };
  const same = { open: 'same', buy: 'same', later: 'same', name: 'same' };

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'stillfresh-test-'));
    // A slow machine: the frames of the pointer and the camera take longer than they last in the video,
    // and the passing message is gone from the page before the video gets to the next step.
    const add = VideoWriter.prototype.add;
    let last: Buffer = Buffer.alloc(0);
    const slow = mock.method(VideoWriter.prototype, 'add', async function (this: VideoWriter, jpeg: Buffer) {
      if (!jpeg.equals(last)) await new Promise((resolve) => setTimeout(resolve, 150));
      last = jpeg;
      return add.call(this, jpeg);
    });
    const demo = writeDemo(path.join(root, 'shop'), DEMO, PAGE);
    const { files, seconds, unsteady } = await record(demo, '');
    const video = videoFile(demo, '');
    assert.deepEqual(files.map(({ file }) => file), [video, video.replace('webm', 'gif'), video.replace('webm', 'mp4')]);
    slow.mock.restore();
    // The holds alone are 3.2 s; the pointer and the typing come on top.
    assert.ok(seconds > 3.5 && seconds < 8, `${seconds} s`);
    assert.deepEqual(unsteady, []);
    for (const { file, bytes } of files) assert.ok(bytes > 5000 && fs.statSync(file).size === bytes, file);
    assert.equal(fs.readFileSync(video).subarray(0, 4).toString('hex'), '1a45dfa3');
    assert.equal(fs.readFileSync(video.replace('.webm', '.png')).subarray(1, 4).toString(), 'PNG');
    assert.deepEqual(fs.readdirSync(path.join(root, 'shop')).sort(), ['.stillfresh', 'demo.json', 'page.html', 'shop.gif', 'shop.mp4', 'shop.png', 'shop.webm']);
  });
  after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  describe('is checked', { concurrency: 2 }, () => {
    test('an unchanged page is up to date, clock and passing message included', async () => {
      const result = await states(copy());
      assert.deepEqual([result.upToDate, result.states, result.notes], [true, same, []]);
    });

    test('a colour is reported at the steps that show it, and is fine again when it is put back', async () => {
      const folder = copy(), page = path.join(folder, 'page.html');
      fs.writeFileSync(page, PAGE.replace('#note{color:#555}', '#note{color:#b00}'));
      const result = await states(folder);
      assert.deepEqual([result.upToDate, result.states], [false, { ...same, buy: 'changed', later: 'changed' }]);
      const { picture, difference } = result.steps[1]!;
      assert.ok(fs.existsSync(picture!));
      assert.ok(difference!.pixels > 0 && difference!.share < 0.05);
      fs.writeFileSync(page, PAGE);
      assert.equal((await states(folder)).upToDate, true);
      assert.equal(fs.existsSync(picture!), false);
    });

    test('a step that cannot be played any more ends the check there', async () => {
      const folder = copy();
      const file = path.join(folder, 'page.html');
      fs.writeFileSync(file, PAGE.replace('<input id="name">', '<input id="who">'));
      const result = await states(folder);
      assert.equal(result.upToDate, false);
      assert.deepEqual(result.states, { ...same, name: 'broken' });
      assert.match(result.steps.at(-1)!.reason!, /nothing visible matches '#name'/);
    });

    test('edited steps and a swapped video are out of date even when the page looks the same', async () => {
      const folder = copy();
      writeDemo(folder, { ...DEMO, steps: DEMO.steps.map((step) => (step.name === 'open' ? { ...step, caption: 'Our shop' } : step)) });
      for (const file of ['shop.webm', 'shop.gif']) fs.appendFileSync(path.join(folder, file), 'x');
      const note = path.join(folder, '.stillfresh', `shop.${process.platform}`, 'recording.json');
      const recording = JSON.parse(fs.readFileSync(note, 'utf8'));
      fs.writeFileSync(note, JSON.stringify({ ...recording, ci: !recording.ci }));
      const result = await states(folder);
      assert.deepEqual([result.upToDate, result.states], [false, same]);
      assert.match(result.notes.join('\n'), /demo\.json was edited after the recording[^]*shop\.webm is not the video[^]*shop\.gif is not the video[^]*a difference may come from that/);
    });

    test('a video kept elsewhere is noted and does not fail the check', async () => {
      const folder = copy();
      for (const file of ['shop.webm', 'shop.mp4']) fs.rmSync(path.join(folder, file));
      const result = await states(folder);
      assert.equal(result.upToDate, true);
      assert.match(result.notes.join('\n'), /shop\.webm is not here[^]*shop\.mp4 is not here/);
    });

    test('a recording from another system is refused, not compared', async () => {
      const folder = copy(), store = path.join(folder, '.stillfresh');
      const other = process.platform === 'linux' ? 'win32' : 'linux';
      fs.renameSync(path.join(store, `shop.${process.platform}`), path.join(store, `shop.${other}`));
      await assert.rejects(states(folder), (error) => error instanceof SetupError && error.message.includes(`recorded on ${other}`));
    });

    test('a recording that fails leaves the one before it alone', async () => {
      const folder = copy();
      const listing = () => fs.readdirSync(folder, { recursive: true }).sort();
      const files = listing(), video = fs.readFileSync(path.join(folder, 'shop.webm'));
      const demo = writeDemo(folder, { ...DEMO, steps: [...DEMO.steps, { name: 'gone', worker: 'x' }] });
      await assert.rejects(record(demo, ''), (error) => error instanceof StepError && error.step.name === 'gone');
      assert.deepEqual(listing(), files);
      assert.ok(fs.readFileSync(path.join(folder, 'shop.webm')).equals(video));
    });
  });
});
