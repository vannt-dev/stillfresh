import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SetupError } from './demo.ts';

export const INSTALL = 'stillfresh browsers';

/** A picture of the video, and for how many frames in a row it is shown. */
export interface Frame { jpeg: Buffer; count: number }

const playwright = () => path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));

/** Chromium and the small ffmpeg, in the versions that belong to the playwright-core used here. */
export function installBrowsers(): boolean {
  return spawnSync(process.execPath, [path.join(playwright(), 'cli.js'), 'install', '--no-shell', 'chromium', 'ffmpeg'], { stdio: 'inherit' }).status === 0;
}

function browsersFolder(): string {
  const set = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (set === '0') return path.join(playwright(), '.local-browsers');
  if (set) return set;
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  return path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'ms-playwright');
}

/** STILLFRESH_FFMPEG, else the small ffmpeg that Playwright installs (it writes WebM). */
export function findFfmpeg(): string {
  if (process.env.STILLFRESH_FFMPEG) return process.env.STILLFRESH_FFMPEG;
  const folder = browsersFolder();
  const file = { win32: 'ffmpeg-win64.exe', darwin: 'ffmpeg-mac' }[process.platform as string] ?? 'ffmpeg-linux';
  const found = (fs.existsSync(folder) ? fs.readdirSync(folder) : [])
    .filter((name) => /^ffmpeg-\d+$/.test(name))
    .sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)))
    .map((name) => path.join(folder, name, file))
    .find((candidate) => fs.existsSync(candidate));
  if (!found) throw new SetupError(`no ffmpeg found. Run: ${INSTALL}`);
  return found;
}

/** Writes JPEG pictures, one per frame, as a WebM video. */
export class VideoWriter {
  frames = 0;
  /** The pictures again, when another format is made from them. */
  kept: Frame[] = [];
  #keep: boolean;
  #process: ChildProcess;
  #done: Promise<void>;
  #errors = '';

  constructor(file: string, fps: number, keep = false) {
    this.#keep = keep;
    this.#process = spawn(findFfmpeg(), [
      '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(fps), '-i', 'pipe:0',
      '-c:v', 'libvpx-vp9', '-crf', '31', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1',
      '-pix_fmt', 'yuv420p', '-y', file,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    this.#process.stderr!.on('data', (chunk) => { this.#errors += chunk; });
    this.#process.stdin!.on('error', () => {});
    this.#done = new Promise((resolve, reject) => {
      this.#process.once('error', reject);
      this.#process.once('close', (code) => (code ? reject(new Error(`ffmpeg failed: ${this.#errors.trim() || code}`)) : resolve()));
    });
    this.#done.catch(() => {});
  }

  async add(jpeg: Buffer): Promise<void> {
    this.frames++;
    if (this.#keep) {
      const last = this.kept.at(-1);
      if (last?.jpeg.equals(jpeg)) last.count++;
      else this.kept.push({ jpeg, count: 1 });
    }
    const { stdin } = this.#process;
    if (stdin!.destroyed || !stdin!.writable) return this.#done;
    if (!stdin!.write(jpeg)) await Promise.race([new Promise<void>((resolve) => stdin!.once('drain', resolve)), this.#done]);
  }

  async finish(): Promise<void> { this.#process.stdin!.end(); await this.#done; }

  /** Asked to stop politely, ffmpeg on Linux first waits for the rest of its input, which never comes. */
  async abort(): Promise<void> {
    this.#process.stdin!.destroy();
    this.#process.kill('SIGKILL');
    await this.#done.catch(() => {});
  }
}
