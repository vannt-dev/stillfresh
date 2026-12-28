import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Browser } from 'playwright-core';
import { record } from '../src/commands.ts';
import { SetupError } from '../src/demo.ts';
import type { Frame } from '../src/ffmpeg.ts';
import { convert } from '../src/formats.ts';
import { launchBrowser } from '../src/player.ts';
import { noBrowser, tempFolder, writeDemo } from './helpers.ts';

const size = { width: 640, height: 360 };

describe('another format', { skip: noBrowser }, () => {
  let browser: Browser;
  let frames: Frame[];
  before(async () => {
    browser = await launchBrowser();
    const page = await browser.newPage();
    const draw = async (paint: string) => Buffer.from(await page.evaluate(({ paint, width, height }) => {
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width, height });
      const g = canvas.getContext('2d')!;
      if (paint === 'many colours') {
        // More of them than a GIF can hold, all close to the white that comes next.
        for (let x = 0; x < width; x++) for (let y = 0; y < height; y += 40) {
          g.fillStyle = `rgb(${225 + (x % 30)} ${255 - (y / 40) * 3} ${255 - ((x * 7) % 25)})`;
          g.fillRect(x, y, 1, 40);
        }
      } else { g.fillStyle = paint; g.fillRect(0, 0, width, height); }
      return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
    }, { paint, ...size }), 'base64');
    frames = [{ jpeg: await draw('rgb(200 40 40)'), count: 30 }, { jpeg: await draw('many colours'), count: 15 }, { jpeg: await draw('rgb(255 255 255)'), count: 45 }];
    await page.close();
  });
  after(() => browser?.close());

  const near = (color: number[], wanted: number[], by: number) => assert.ok(color.every((c, i) => Math.abs(c - wanted[i]!) <= by), `${color} is not ${wanted}`);

  test('an MP4 plays for as long as the video, in its colours, and starts before it is all there', async () => {
    const file = await convert(browser, 'mp4', frames, size, 30);
    assert.equal(file.subarray(4, 8).toString(), 'ftyp');
    assert.ok(file.indexOf('moov') < file.indexOf('mdat'));
    const page = await browser.newPage();
    const seen = await page.evaluate(async (data) => {
      const video = document.createElement('video');
      video.src = `data:video/mp4;base64,${data}`;
      await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error(video.error!.message)); });
      const at = async (time: number) => {
        const seeked = new Promise((resolve) => { video.onseeked = resolve; });
        video.currentTime = time;
        await seeked;
        const g = new OffscreenCanvas(video.videoWidth, video.videoHeight).getContext('2d')!;
        // Nothing is drawn, which leaves the canvas transparent, until the picture is ready.
        for (let tries = 0; tries < 100; tries++) {
          g.drawImage(video, 0, 0);
          const [red, green, blue, alpha] = g.getImageData(300, 200, 1, 1).data as unknown as [number, number, number, number];
          if (alpha) return [red, green, blue];
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error(`no picture at ${time} s`);
      };
      return { size: [video.videoWidth, video.videoHeight], duration: video.duration, first: await at(0.5), last: await at(2.5) };
    }, file.toString('base64'));
    await page.close();
    assert.deepEqual(seen.size, [640, 360]);
    assert.ok(Math.abs(seen.duration - 3) < 0.01, `${seen.duration} s`);
    near(seen.first, [200, 40, 40], 8);
    near(seen.last, [255, 255, 255], 8);
  });

  test('a GIF shows each picture for its time, and nothing of the one before it', async () => {
    const file = await convert(browser, 'gif', frames, size, 30);
    const page = await browser.newPage();
    await page.route('http://localhost/', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
    await page.goto('http://localhost/');
    const seen = await page.evaluate(async (data) => {
      const decoder = new ImageDecoder({ type: 'image/gif', data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) });
      await Promise.all([decoder.completed, decoder.tracks.ready]);
      const pictures = [];
      for (let frameIndex = 0; frameIndex < decoder.tracks.selectedTrack!.frameCount; frameIndex++) {
        const { image } = await decoder.decode({ frameIndex });
        const g = new OffscreenCanvas(image.displayWidth, image.displayHeight).getContext('2d')!;
        g.drawImage(image, 0, 0);
        const { data } = g.getImageData(0, 0, image.displayWidth, image.displayHeight);
        let darkest = 255;
        for (let i = 0; i < data.length; i += 4) darkest = Math.min(darkest, data[i]!, data[i + 1]!, data[i + 2]!);
        pictures.push({ ms: image.duration! / 1000, first: [...data.slice(0, 3)], darkest });
      }
      return { pictures, again: decoder.tracks.selectedTrack!.repetitionCount };
    }, file.toString('base64'));
    await page.close();
    assert.deepEqual(seen.pictures.map((picture) => picture.ms), [1000, 500, 1500]);
    near(seen.pictures[0]!.first, [200, 40, 40], 4);
    assert.ok(seen.pictures[2]!.darkest >= 252, `a trace of ${seen.pictures[2]!.darkest} is left on the white`);
    assert.equal(seen.again, Infinity);
  });

  test('a size that MP4 cannot have is said, and leaves nothing behind', async (t) => {
    const folder = tempFolder(t);
    const demo = writeDemo(folder, { name: 'big', page: 'page.html', also: ['mp4'], viewport: size, size: { width: 4096, height: 4096 }, steps: [{ name: 'one', hold: 0 }] }, '<h1>Hi</h1>');
    await assert.rejects(record(demo, ''), (error) => error instanceof SetupError && /cannot write an MP4 of 4096x4096/.test(error.message));
    assert.deepEqual(fs.readdirSync(folder).sort(), ['.stillfresh', 'demo.json', 'page.html']);
    assert.deepEqual(fs.readdirSync(path.join(folder, '.stillfresh')), []);
  });
});
