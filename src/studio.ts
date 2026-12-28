import type { Browser, Page } from 'playwright-core';
import type { Size } from './demo.ts';

export interface View {
  pointer: { x: number; y: number } | null;
  /** 1 right after a click, fading to 0. */
  press: number;
  camera: { zoom: number; x: number; y: number };
  caption: string;
}
export interface Box { x: number; y: number; width: number; height: number }
export interface Difference { pixels: number; share: number; box: Box | null }

/**
 * Draws the frames of the video: the page in a window, pointer, zoom, and the caption below it.
 * It lives in a browser of its own, so nothing it draws is ever in the page that is shown, or in
 * a picture that an extension takes of that page.
 */
export class Studio {
  #page: Page;
  #size: Size;
  #viewport: Size;
  #captions: boolean;

  private constructor(page: Page, size: Size, viewport: Size, captions: boolean) {
    this.#page = page; this.#size = size; this.#viewport = viewport; this.#captions = captions;
  }

  static async open(browser: Browser, size: Size, viewport: Size, captions: boolean): Promise<Studio> {
    const page = await browser.newPage({ viewport: size });
    await page.setContent(`<canvas width="${size.width}" height="${size.height}"></canvas>`);
    return new Studio(page, size, viewport, captions);
  }

  async show(jpeg: string): Promise<void> {
    await this.#page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${data}`;
      await image.decode();
      (window as any).shown = image;
    }, jpeg);
  }

  async draw(view: View, type: 'image/jpeg' | 'image/png' = 'image/jpeg'): Promise<Buffer> {
    const url = await this.#page.evaluate(({ view, size, viewport, captions, type }) => {
      const canvas = document.querySelector('canvas')!;
      const g = canvas.getContext('2d')!;
      const image = (window as any).shown as HTMLImageElement;
      g.imageSmoothingQuality = 'high';
      // With captions the page is a window above the caption line; without them it fills the video.
      const band = captions ? Math.round(size.height * 0.125) : 0;
      const pad = captions ? Math.round(size.height * 0.022) : 0;
      const fit = Math.min((size.width - pad * 2) / viewport.width, (size.height - band - pad) / viewport.height);
      const w = viewport.width * fit, h = viewport.height * fit;
      const left = (size.width - w) / 2, top = captions ? pad + (size.height - band - pad - h) / 2 : (size.height - h) / 2;
      g.fillStyle = '#dfe7f2';
      g.fillRect(0, 0, size.width, size.height);
      g.save();
      if (captions) {
        g.shadowColor = 'rgba(30,41,59,.35)'; g.shadowBlur = 22; g.shadowOffsetY = 6;
        g.fillStyle = '#fff'; g.beginPath(); g.roundRect(left, top, w, h, 10); g.fill();
        g.shadowColor = 'transparent'; g.beginPath(); g.roundRect(left, top, w, h, 10); g.clip();
      }
      const { zoom } = view.camera;
      const seenW = viewport.width / zoom, seenH = viewport.height / zoom;
      const x = Math.min(Math.max(view.camera.x - seenW / 2, 0), viewport.width - seenW);
      const y = Math.min(Math.max(view.camera.y - seenH / 2, 0), viewport.height - seenH);
      const density = image.width / viewport.width;
      g.drawImage(image, x * density, y * density, seenW * density, seenH * density, left, top, w, h);
      if (view.pointer) {
        const px = left + (view.pointer.x - x) * zoom * fit, py = top + (view.pointer.y - y) * zoom * fit;
        if (view.press > 0) {
          g.beginPath(); g.arc(px, py, 10 + 22 * (1 - view.press), 0, Math.PI * 2);
          g.strokeStyle = `rgba(37,99,235,${view.press})`; g.lineWidth = 4; g.stroke();
        }
        g.translate(px, py); g.scale(1.35, 1.35); g.beginPath();
        for (const [a, b] of [[0, 0], [0, 17], [4, 13.4], [6.7, 19.6], [9.6, 18.3], [7, 12.3], [12.3, 12.3]] as const) g.lineTo(a, b);
        g.closePath();
        g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = 4; g.shadowOffsetY = 1; g.fillStyle = '#111'; g.fill();
        g.shadowColor = 'transparent'; g.lineWidth = 1.3; g.strokeStyle = '#fff'; g.stroke();
      }
      g.restore();
      if (captions && view.caption) {
        let px = Math.round(size.height * 0.038);
        const font = () => { g.font = `600 ${px}px "Segoe UI", "Helvetica Neue", "Noto Sans", Arial, sans-serif`; };
        for (font(); g.measureText(view.caption).width > size.width * 0.94 && px > 10; font()) px--;
        g.fillStyle = '#0f172a'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(view.caption, size.width / 2, size.height - band / 2);
      }
      return canvas.toDataURL(type, 0.94);
    }, { view, size: this.#size, viewport: this.#viewport, captions: this.#captions, type });
    return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  }

  async close(): Promise<void> { await this.#page.close(); }
}

/**
 * How two pictures of a page differ outside the `ignored` boxes. A channel may be 12 of 255 off,
 * which hides rounding only.
 */
export async function compare(page: Page, before: Buffer, after: Buffer, ignored: Box[] = []): Promise<Difference> {
  return page.evaluate(async ({ pictures, ignored }) => {
    const [a, b] = await Promise.all(pictures.map(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const g = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      g.drawImage(image, 0, 0);
      return g.getImageData(0, 0, image.width, image.height);
    })) as [ImageData, ImageData];
    if (a.width !== b.width || a.height !== b.height) {
      return { pixels: b.width * b.height, share: 1, box: { x: 0, y: 0, width: b.width, height: b.height } };
    }
    let pixels = 0, left = a.width, top = a.height, right = -1, bottom = -1;
    for (let i = 0; i < a.data.length; i += 4) {
      if ([0, 1, 2].every((c) => Math.abs(a.data[i + c]! - b.data[i + c]!) <= 12)) continue;
      const x = (i / 4) % a.width, y = Math.floor(i / 4 / a.width);
      if (ignored.some((box) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height)) continue;
      pixels++;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return {
      pixels, share: pixels / (a.width * a.height),
      box: pixels ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null,
    };
  }, { pictures: [before.toString('base64'), after.toString('base64')], ignored });
}
