import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { record, videoFile } from '../src/commands.ts';
import { launchBrowser } from '../src/player.ts';
import { noBrowser, tempFolder, writeDemo } from './helpers.ts';

const PAGE = `<!doctype html><body style="margin:0;background:#fff;font:600 32px sans-serif"><div style="padding:40px">4111 1111 1111 1111</div>
<div style="position:absolute;left:30px;top:36px;width:400px;height:48px;background:rgba(100,116,139,.35);backdrop-filter:blur(18px)"></div>`;

// This went wrong only on a machine without a graphics card, so it is CI that proves it.
test('what a page blurs cannot be read in the video', { skip: noBrowser }, async (t) => {
  const size = { width: 640, height: 360 };
  const demo = writeDemo(tempFolder(t), { name: 'blur', page: 'page.html', viewport: size, size, steps: [{ name: 'covered', hold: 0 }] }, PAGE);
  await record(demo, '');
  const poster = fs.readFileSync(videoFile(demo, '').replace('webm', 'png')).toString('base64');
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const contrast = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const g = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    g.drawImage(image, 0, 0);
    const red = g.getImageData(60, 46, 340, 28).data.filter((_, i) => i % 4 === 0);
    return Math.max(...red) - Math.min(...red);
  }, poster);
  assert.ok(contrast < 35, `the text stands out by ${contrast} of 255`);
});
