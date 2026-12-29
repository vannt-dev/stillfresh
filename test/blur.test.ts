import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { record, videoFile } from '../src/commands.ts';
import { launchBrowser } from '../src/player.ts';
import { noBrowser, tempFolder, writeDemo } from './helpers.ts';

const PAGE = `<!doctype html><body style="margin:0;background:#fff;font:600 32px sans-serif"><div style="padding:40px">4111 1111 1111 1111</div>
<div style="position:absolute;left:30px;top:36px;width:400px;height:48px;background:rgba(100,116,139,.35);backdrop-filter:blur(18px)"></div>
<canvas width="140" height="140" style="position:absolute;left:40px;top:150px"></canvas><script>
  // Thin black lines on white, scaled down to 10x10 and up again: a mosaic, which has to be grey.
  const lines = new OffscreenCanvas(140, 140), small = new OffscreenCanvas(10, 10);
  const a = lines.getContext('2d'), b = small.getContext('2d'), c = document.querySelector('canvas').getContext('2d');
  a.fillStyle = '#fff'; a.fillRect(0, 0, 140, 140); a.fillStyle = '#000';
  for (let x = 0; x < 140; x += 14) a.fillRect(x, 0, 3, 140);
  b.imageSmoothingQuality = 'high'; b.drawImage(lines, 0, 0, 10, 10); c.imageSmoothingEnabled = false; c.drawImage(small, 0, 0, 140, 140);
</script>`;

// The blur went wrong only on a machine without a graphics card, so it is CI that proves it.
test('a blur and a mosaic on the page are the same in the video', { skip: noBrowser }, async (t) => {
  const size = { width: 640, height: 360 };
  const demo = writeDemo(tempFolder(t), { name: 'blur', page: 'page.html', viewport: size, size, steps: [{ name: 'covered', hold: 0 }] }, PAGE);
  await record(demo, '');
  const poster = fs.readFileSync(videoFile(demo, '').replace('webm', 'png')).toString('base64');
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const { edge, mosaic } = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const g = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    g.drawImage(image, 0, 0);
    // Letters have edges: two points near each other that differ. What is left of a blurred text has none.
    const width = 340, red = g.getImageData(60, 46, width, 28).data.filter((_, i) => i % 4 === 0);
    return { edge: Math.max(...red.map((value, i) => (i % width < 2 ? 0 : Math.abs(value - red[i - 2]!)))), mosaic: g.getImageData(110, 220, 1, 1).data[0]! };
  }, poster);
  assert.ok(edge < 12, `the covered text has an edge of ${edge} of 255; 3 is a blur, 34 can be read`);
  assert.ok(mosaic > 170 && mosaic < 235, `the mosaic is ${mosaic} of 255, and the lines are 200 on average`);
});
