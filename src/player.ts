import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page, type Worker } from 'playwright-core';
import { captionFor, SetupError, type Demo, type Step } from './demo.ts';
import { INSTALL, type VideoWriter } from './ffmpeg.ts';
import { serveFolder } from './server.ts';
import { Studio, type Box, type View } from './studio.ts';

export const FPS = 30;
const WAIT = 10_000;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** A step that cannot be played: for a check, the clearest sign that the video is out of date. */
export class StepError extends Error {
  step: Step;
  constructor(step: Step, message: string) { super(message); this.step = step; }
}

export async function launchBrowser(): Promise<Browser> {
  try { return await chromium.launch({ channel: 'chromium' }); } catch (error) { throw browserError(error); }
}
const browserError = (error: unknown) =>
  /Executable doesn't exist|is not found at|playwright install/i.test(String(error)) ? new SetupError(`no browser found. Run: ${INSTALL}`) : error;

/**
 * A copy of the extension that may read every site. Pressing its toolbar button is what grants an
 * extension the current tab (activeTab), and automation cannot press that button. Only the copy in
 * the temporary folder is changed, and only this browser with its empty profile loads it.
 */
async function copyExtension(from: string, to: string, lang: string): Promise<string> {
  if (!existsSync(path.join(from, 'manifest.json'))) throw new SetupError(`no manifest.json in ${from}; build the extension first`);
  await fs.cp(from, to, { recursive: true });
  const file = path.join(to, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  await fs.writeFile(file, JSON.stringify(manifest));
  // Chromium on macOS speaks the language of the system, whatever --lang says.
  if (process.platform === 'darwin' && lang && manifest.default_locale) await speakOnly(to, manifest.default_locale, lang);
  return to;
}

/** Leaves an extension one language to speak: `lang`, with the default for what is not translated. */
export async function speakOnly(extension: string, byDefault: string, lang: string): Promise<void> {
  const locales = path.join(extension, '_locales');
  const texts = (locale: string) => fs.readFile(path.join(locales, locale, 'messages.json'), 'utf8').then(JSON.parse, () => ({}));
  const messages = { ...await texts(byDefault), ...await texts(lang.split('-')[0]!), ...await texts(lang.replace('-', '_')) };
  await fs.rm(locales, { recursive: true });
  await fs.mkdir(path.join(locales, byDefault), { recursive: true });
  await fs.writeFile(path.join(locales, byDefault, 'messages.json'), JSON.stringify(messages));
}

export interface Shot { step: Step; index: number; png: Buffer; masked: Box[]; poster: () => Promise<Buffer> }
export interface PlayOptions {
  /** Both when recording; a check needs neither. */
  studio?: Studio;
  video?: VideoWriter;
  onShot: (shot: Shot) => Promise<void>;
}

/**
 * Plays the steps in real time: a glide and a hold take as long as they take in the video, so that a
 * page which changes by itself (a message that goes away after two seconds) is met in the same state
 * on every play without a video.
 */
export async function play(demo: Demo, lang: string, { studio, video, onShot }: PlayOptions): Promise<void> {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'stillfresh-'));
  const closing: (() => Promise<unknown>)[] = [() => fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})];
  try {
    // Drawn by Chromium's own software renderer on every machine. Left to choose, a machine without a
    // graphics card, which a CI runner is, draws a CSS blur at this density with the sharp text on top.
    // The canvases of a page stay out of that renderer: it loses detail when it scales one down, and
    // the mosaic over a text gets colours that no visitor of the page sees.
    const args: string[] = ['--use-angle=swiftshader', '--disable-accelerated-2d-canvas', ...(lang ? [`--lang=${lang}`] : [])];
    if (demo.extension) {
      const copy = await copyExtension(demo.extension, path.join(temp, 'extension'), lang);
      args.push(`--disable-extensions-except=${copy}`, `--load-extension=${copy}`);
    }
    let origin = '';
    if (demo.root) {
      if (!existsSync(demo.root)) throw new SetupError(`the folder ${demo.root} does not exist`);
      const server = await serveFolder(demo.root);
      closing.push(server.close);
      origin = server.origin;
    }
    let context: BrowserContext;
    try {
      context = await chromium.launchPersistentContext(path.join(temp, 'profile'), {
        channel: 'chromium', viewport: demo.viewport, deviceScaleFactor: 2, locale: lang || 'en-US', args,
        env: { ...process.env, ...(lang ? { LANGUAGE: lang } : {}) } as Record<string, string>,
      });
    } catch (error) { throw browserError(error); }
    closing.push(() => context.close());
    await new Player(demo, lang, context, origin, temp, { studio, video, onShot }).run();
  } finally {
    for (const close of closing.reverse()) await close();
  }
}

class Player {
  #demo: Demo; #lang: string; #context: BrowserContext; #origin: string; #temp: string; #options: PlayOptions;
  #page!: Page;
  #worker: Worker | null = null;
  #view: View;
  #saved = '';

  constructor(demo: Demo, lang: string, context: BrowserContext, origin: string, temp: string, options: PlayOptions) {
    this.#demo = demo; this.#lang = lang; this.#context = context; this.#origin = origin; this.#temp = temp; this.#options = options;
    const { width, height } = demo.viewport;
    this.#view = { pointer: { x: width * 0.72, y: height * 0.86 }, press: 0, camera: { zoom: 1, x: width / 2, y: height / 2 }, caption: '' };
  }

  async run(): Promise<void> {
    this.#page = this.#context.pages()[0] ?? (await this.#context.newPage());
    if (this.#demo.extension) {
      this.#worker = this.#context.serviceWorkers()[0] ?? (await this.#context.waitForEvent('serviceworker', { timeout: 15_000 })
        .catch(() => { throw new SetupError('the extension did not start; it needs a background service worker'); }));
    }
    const start = this.#address(this.#demo.start);
    const response = await this.#page.goto(start).catch((error) => { throw new SetupError(`cannot open ${start}: ${String(error.message).split('\n')[0]}`); });
    if (response && !response.ok()) throw new SetupError(`cannot open ${start}: ${response.status()}`);
    for (const [index, step] of this.#demo.steps.entries()) {
      try { await this.#act(step); } catch (error) {
        if (error instanceof SetupError) throw error;
        throw new StepError(step, plain(error));
      }
      const png = await this.#settled();
      const taken = Date.now(), masked = await this.#masked();
      await this.#options.onShot({ step, index, png, masked, poster: () => this.#frame(true).then(() => this.#options.studio!.draw(this.#view, 'image/png')) });
      if (this.#options.video) {
        await this.#frame(true);
        for (let n = 1; n < step.hold * FPS; n++) await this.#frame(false);
      }
      await wait(taken + step.hold * 1000 - Date.now());
    }
  }

  #address(to: string): string {
    if (to.startsWith('extension:')) {
      if (!this.#worker) throw new Error('"extension:" addresses need "extension" in the demo file');
      return new URL(to.slice('extension:'.length).replace(/^\/*/, '/'), this.#worker.url()).href;
    }
    return new URL(to, `${this.#origin || this.#demo.start}/`).href;
  }

  async #act(step: Step): Promise<void> {
    this.#view.caption = captionFor(step, this.#lang) ?? '';
    const page = this.#page;
    page.setDefaultTimeout(WAIT);
    if (step.goto) await page.goto(this.#address(step.goto));
    if (step.worker) {
      if (!this.#worker) throw new Error('"worker" needs "extension" in the demo file');
      await this.#worker.evaluate(`(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        await (${step.worker});
      })()`);
    }
    if (step.scroll) {
      await page.locator(step.scroll).first().scrollIntoViewIfNeeded();
      await this.#frame(true);
    }
    const target = step.move ?? step.click;
    let pointer = this.#view.pointer ?? { x: this.#demo.viewport.width / 2, y: this.#demo.viewport.height / 2 };
    if (target) {
      const locator = page.locator(target).first();
      await locator.waitFor();
      await locator.scrollIntoViewIfNeeded();
      const box = (await locator.boundingBox())!;
      const [dx, dy] = step.at ?? [box.width / 2, box.height / 2];
      pointer = { x: box.x + dx, y: box.y + dy };
    }
    // What a click opens cannot be zoomed on before the click: the camera then moves after it.
    const camera = await this.#camera(step);
    await this.#glide(pointer, camera ?? this.#view.camera);
    if (step.click) {
      const download = step.download ? page.waitForEvent('download') : null;
      download?.catch(() => {});
      this.#view.press = 1;
      await page.mouse.down();
      await this.#frame(true);
      await page.mouse.up();
      if (download) {
        const file = await download;
        this.#saved = path.join(this.#temp, `download${path.extname(file.suggestedFilename())}`);
        await file.saveAs(this.#saved);
      }
    }
    if (step.type) for (const letter of step.type) {
      const next = Date.now() + 55;
      await page.keyboard.type(letter);
      await this.#frame(true);
      await wait(next - Date.now());
    }
    if (step.press) await page.keyboard.press(step.press);
    if (step.waitFor) await page.locator(step.waitFor).first().waitFor();
    if (step.showDownload) await this.#showDownload();
    if (!camera) {
      await page.locator(step.zoomOn!).first().waitFor();
      await this.#glide(this.#view.pointer ?? pointer, (await this.#camera(step))!);
    }
  }

  async #camera(step: Step): Promise<View['camera'] | null> {
    const { width, height } = this.#demo.viewport;
    if (step.zoom === undefined) return { zoom: 1, x: width / 2, y: height / 2 };
    const { pointer } = this.#view;
    const target = step.zoomOn ? this.#page.locator(step.zoomOn).first() : null;
    if (target && !(await target.isVisible())) return null;
    const box = target ? (await target.boundingBox())! : { x: pointer?.x ?? width / 2, y: pointer?.y ?? height / 2, width: 0, height: 0 };
    return { zoom: step.zoom, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  async #glide(to: { x: number; y: number }, camera: View['camera']): Promise<void> {
    const from = this.#view.pointer ?? to, was = this.#view.camera;
    const far = Math.hypot(to.x - from.x, to.y - from.y);
    if (!far && camera.zoom === was.zoom) return;
    const frames = Math.max(10, Math.min(30, Math.round(far / 24))), start = Date.now();
    if (this.#options.video) for (let i = 1; i < frames; i++) {
      const e = ease(i / frames), mix = (a: number, b: number) => a + (b - a) * e;
      this.#view.pointer = { x: mix(from.x, to.x), y: mix(from.y, to.y) };
      this.#view.camera = { zoom: mix(was.zoom, camera.zoom), x: mix(was.x, camera.x), y: mix(was.y, camera.y) };
      await this.#page.mouse.move(this.#view.pointer.x, this.#view.pointer.y);
      await this.#frame(true);
    }
    this.#view.pointer = to; this.#view.camera = camera;
    await this.#page.mouse.move(to.x, to.y);
    await wait(start + (frames / FPS) * 1000 - Date.now());
  }

  async #showDownload(): Promise<void> {
    const type = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp' }[path.extname(this.#saved).toLowerCase()];
    if (!type) throw new Error('"showDownload" can show a picture only');
    const data = (await fs.readFile(this.#saved)).toString('base64');
    await this.#page.setContent(`<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#eef2f7}
      img{max-width:80vw;max-height:84vh;border-radius:10px;box-shadow:0 20px 50px rgba(30,41,59,.3)}</style><img src="data:image/${type};base64,${data}">`);
    await this.#page.locator('img').evaluate((image) => (image as HTMLImageElement).decode());
    this.#view.pointer = null;
  }

  /** The picture of a step: taken again until two in a row are the same. */
  async #settled(): Promise<Buffer> {
    const take = () => this.#page.screenshot({
      animations: 'disabled', caret: 'hide', scale: 'css', mask: this.#demo.mask.map((m) => this.#page.locator(m)), maskColor: '#94a3b8',
    });
    let last = await take();
    for (let i = 0; i < 20; i++) {
      await wait(60);
      const now = await take();
      if (now.equals(last)) break;
      last = now;
    }
    return last;
  }

  /** Where the masks are. They grow and shrink with what they cover, so a check leaves out both places. */
  async #masked(): Promise<Box[]> {
    const boxes: Box[] = [];
    for (const selector of this.#demo.mask) for (const element of await this.#page.locator(selector).all()) {
      const box = await element.boundingBox();
      if (!box) continue;
      const x = Math.floor(box.x) - 1, y = Math.floor(box.y) - 1;
      boxes.push({ x, y, width: Math.ceil(box.x + box.width) + 1 - x, height: Math.ceil(box.y + box.height) + 1 - y });
    }
    return boxes;
  }

  async #frame(fresh: boolean): Promise<void> {
    const { studio, video } = this.#options;
    if (!studio || !video) return;
    if (fresh) await studio.show((await this.#page.screenshot({ type: 'jpeg', quality: 92, scale: 'device' })).toString('base64'));
    await video.add(await studio.draw(this.#view));
    this.#view.press = Math.max(0, this.#view.press - 0.09);
  }
}

/** Playwright's errors in one line: what was waited for, without the call log. */
function plain(error: unknown): string {
  const text = String((error as Error)?.message ?? error).replace(/\u001b\[\d+m/g, '');
  const waited = /waiting for (?:locator\((.+?)\)\.first\(\)|event "(\w+)")/.exec(text);
  if (/Timeout \d+ms exceeded/.test(text) && waited) {
    return waited[1] ? `nothing visible matches ${waited[1]} after ${WAIT / 1000} s` : `no ${waited[2]} after ${WAIT / 1000} s`;
  }
  return text.split('\n')[0]!;
}
