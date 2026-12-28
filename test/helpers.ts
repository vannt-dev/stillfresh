import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { chromium } from 'playwright-core';
import { loadDemo, type Demo } from '../src/demo.ts';
import { findFfmpeg } from '../src/ffmpeg.ts';

export const FIXTURES = path.join(import.meta.dirname, 'fixtures');

/** Why the browser tests cannot run here, or false. CI sets DEMOKEEPER_BROWSER=1: there they must run. */
export const noBrowser = (() => {
  if (process.env.DEMOKEEPER_BROWSER === '1') return false;
  try { findFfmpeg(); } catch { return 'no ffmpeg: npm run browsers'; }
  return fs.existsSync(chromium.executablePath()) ? false : 'no browser: npm run browsers';
})();

export function tempFolder(t: TestContext): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'demokeeper-test-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return folder;
}

export function writeDemo(folder: string, demo: object, page?: string): Demo {
  const file = path.join(folder, 'demo.json');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(demo));
  if (page !== undefined) fs.writeFileSync(path.join(folder, 'page.html'), page);
  return loadDemo(file);
}
