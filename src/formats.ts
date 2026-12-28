import type { Browser, Page } from 'playwright-core';
import gifenc from 'gifenc';
import { SetupError, type Format, type Size } from './demo.ts';
import type { Frame } from './ffmpeg.ts';
import { mp4, type Color, type Sample } from './mp4.ts';

const GIF_FPS = 10, GIF_WIDTH = 800;

/** Writes the frames of a finished video in another format. The browser does the work: no other program is needed. */
export async function convert(browser: Browser, format: Format, frames: Frame[], size: Size, fps: number): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    // A browser has its video encoder only on a page that counts as secure, and localhost does.
    await page.route('http://localhost/', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('http://localhost/');
    return await (format === 'mp4' ? toMp4 : toGif)(page, frames, size, fps);
  } finally { await page.close(); }
}

/** The lowest H.264 level that allows a picture of this size at 30 frames a second. */
function level({ width, height }: Size): string {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  return blocks <= 3600 ? '1f' : blocks <= 8192 ? '28' : '34';
}

async function toMp4(page: Page, frames: Frame[], size: Size, fps: number): Promise<Buffer> {
  const ready = await page.evaluate(async (config) => {
    const w = window as any;
    if (!(await VideoEncoder.isConfigSupported(config)).supported) return false;
    w.canvas = new OffscreenCanvas(config.width, config.height);
    w.parts = []; w.samples = []; w.at = 0;
    w.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        w.parts.push(bytes);
        w.samples.push({ size: bytes.length, key: chunk.type === 'key' });
        if (meta?.decoderConfig?.description) w.config = meta.decoderConfig;
      },
      error: (error) => { w.failed ??= error; },
    });
    w.encoder.configure(config);
    return true;
  }, {
    codec: `avc1.6400${level(size)}`, ...size, framerate: fps, bitrate: Math.round(size.width * size.height * fps * 0.15),
    hardwareAcceleration: 'prefer-software' as const, avc: { format: 'avc' as const },
  });
  if (!ready) throw new SetupError(`this browser cannot write an MP4 of ${size.width}x${size.height}; make "size" smaller, or leave "mp4" out of "also"`);
  for (const { jpeg, count } of frames) {
    await page.evaluate(async ({ data, count, fps }) => {
      const w = window as any;
      const image = new Image();
      image.src = `data:image/jpeg;base64,${data}`;
      await image.decode();
      w.canvas.getContext('2d').drawImage(image, 0, 0);
      for (let i = 0; i < count; i++, w.at++) {
        if (w.failed) throw w.failed;
        const frame = new VideoFrame(w.canvas, { timestamp: Math.round((w.at * 1e6) / fps), duration: Math.round(1e6 / fps) });
        w.encoder.encode(frame, { keyFrame: w.at % (fps * 2) === 0 });
        frame.close();
        while (w.encoder.encodeQueueSize > 8) await new Promise((resolve) => w.encoder.addEventListener('dequeue', resolve, { once: true }));
      }
    }, { data: jpeg.toString('base64'), count, fps });
  }
  const { data, samples, avcC, color } = await page.evaluate(async () => {
    const w = window as any;
    await w.encoder.flush().catch((error: unknown) => { throw w.failed ?? error; });
    w.encoder.close();
    const base64 = (bytes: Uint8Array) => (bytes as any).toBase64() as string;
    const { description, colorSpace } = w.config;
    return {
      data: base64(new Uint8Array(await new Blob(w.parts).arrayBuffer())), samples: w.samples as Sample[],
      avcC: base64(new Uint8Array(description.buffer ?? description, description.byteOffset ?? 0, description.byteLength)),
      color: colorSpace as { primaries?: string; transfer?: string; matrix?: string; fullRange?: boolean } | undefined,
    };
  });
  return mp4({ ...size, fps, samples, data: Buffer.from(data, 'base64'), avcC: Buffer.from(avcC, 'base64'), color: colorCodes(color) });
}

/** The numbers MP4 uses for the names of WebCodecs, or nothing when the encoder did not say. */
function colorCodes(space?: { primaries?: string; transfer?: string; matrix?: string; fullRange?: boolean }): Color | undefined {
  const primaries = { bt709: 1, bt470bg: 5, smpte170m: 6 }[space?.primaries ?? ''];
  const transfer = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }[space?.transfer ?? ''];
  const matrix = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 }[space?.matrix ?? ''];
  if (primaries === undefined || transfer === undefined || matrix === undefined) return undefined;
  return { primaries, transfer, matrix, fullRange: space?.fullRange ?? false };
}

/** Ten pictures a second, at most 800 wide, and in each picture only what changed since the one before. */
async function toGif(page: Page, frames: Frame[], size: Size, fps: number): Promise<Buffer> {
  const width = Math.min(GIF_WIDTH, size.width), height = Math.round((size.height * width) / size.width);
  const gif = gifenc.GIFEncoder();
  // The colours the GIF shows, not the ones it was given: with 255 for a picture they differ a little,
  // and what is left alone must be near the real colour now, or a trace of the last picture stays.
  const shown = new Uint8Array(width * height * 4);
  let waiting: { index: Uint8Array; palette: number[][] } | null = null, pictures = 0;
  const write = () => {
    if (!waiting) return;
    const { index, palette } = waiting;
    gif.writeFrame(index, width, height, { palette, delay: (pictures * 1000) / GIF_FPS, transparent: true, transparentIndex: palette.length - 1, dispose: 1 });
    pictures = 0;
  };
  let at = 0;
  for (const { jpeg, count } of frames) {
    // The moments to show that fall into this run of equal frames.
    const step = fps / GIF_FPS, moments = Math.ceil((at + count) / step) - Math.ceil(at / step);
    at += count;
    if (!moments) continue;
    const pixels = await page.evaluate(async ({ data, width, height }) => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${data}`;
      await image.decode();
      const g = new OffscreenCanvas(width, height).getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(image, 0, 0, width, height);
      return (new Uint8Array(g.getImageData(0, 0, width, height).data.buffer) as any).toBase64() as string;
    }, { data: jpeg.toString('base64'), width, height }).then((data) => new Uint8Array(Buffer.from(data, 'base64')));
    const changed: number[] = [];
    for (let i = 0; i < pixels.length; i += 4) {
      if (!shown[i + 3] || [0, 1, 2].some((c) => Math.abs(pixels[i + c]! - shown[i + c]!) > 3)) changed.push(i);
    }
    if (changed.length) {
      write();
      const colors = new Uint8Array(changed.length * 4);
      changed.forEach((from, to) => colors.set(pixels.subarray(from, from + 4), to * 4));
      const palette = gifenc.quantize(colors, 255);
      const index = new Uint8Array(width * height).fill(palette.length);
      const nearest = new Map<number, number>();
      for (const i of changed) {
        const color = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!;
        let best = nearest.get(color);
        if (best === undefined) {
          best = 0;
          for (let least = Infinity, n = 0; n < palette.length; n++) {
            const [r, g, b] = palette[n] as [number, number, number];
            const far = (r - pixels[i]!) ** 2 + (g - pixels[i + 1]!) ** 2 + (b - pixels[i + 2]!) ** 2;
            if (far < least) { least = far; best = n; }
          }
          nearest.set(color, best);
        }
        index[i / 4] = best;
        shown.set(palette[best]!, i);
        shown[i + 3] = 255;
      }
      waiting = { index, palette: [...palette, [0, 0, 0]] };
    }
    pictures += moments;
  }
  write();
  gif.finish();
  return Buffer.from(gif.bytes());
}
