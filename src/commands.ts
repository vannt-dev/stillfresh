import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { SetupError, type Demo } from './demo.ts';
import { VideoWriter } from './ffmpeg.ts';
import { convert } from './formats.ts';
import { FPS, launchBrowser, play, StepError } from './player.ts';
import { compare, Studio, type Box, type Difference } from './studio.ts';

/** Written next to the pictures of a recording. */
interface Recording { steps: string; video: string; sha256: string; also?: Record<string, string>; browser: string; ci?: boolean; masked?: Record<string, Box[]> }
export interface StepResult { step: string; state: 'same' | 'changed' | 'broken'; difference?: Difference; picture?: string; reason?: string }
export interface CheckResult { lang: string; upToDate: boolean; notes: string[]; steps: StepResult[] }

export const STEADY = 'Mask what changes by itself, or give the step before it a longer hold';
const inCi = Boolean(process.env.CI);
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const store = (demo: Demo) => path.join(demo.dir, '.stillfresh');
const folderName = (demo: Demo, lang: string, platform: string = process.platform) => [demo.name, platform, lang].filter(Boolean).join('.');
const pictureName = (index: number, step: string) => `${String(index + 1).padStart(2, '0')}-${step.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.png`;
export const videoFile = (demo: Demo, lang: string) => path.join(demo.dir, `${[demo.name, lang].filter(Boolean).join('.')}.webm`);

async function recordings(demo: Demo, lang: string): Promise<string[]> {
  const names = await fs.readdir(store(demo)).catch(() => [] as string[]);
  return ['win32', 'darwin', 'linux'].filter((platform) => names.includes(folderName(demo, lang, platform)));
}

export async function record(demo: Demo, lang: string): Promise<{ files: { file: string; bytes: number }[]; seconds: number; unsteady: string[] }> {
  const file = videoFile(demo, lang), poster = file.replace(/webm$/, 'png');
  const target = path.join(store(demo), folderName(demo, lang)), fresh = `${target}.new`;
  const partial = file.replace(/webm$/, 'new.webm');
  await fs.rm(fresh, { recursive: true, force: true });
  await fs.mkdir(fresh, { recursive: true });
  const browser = await launchBrowser();
  const video = new VideoWriter(partial, FPS, demo.also.length > 0);
  const files: { file: string; bytes: number }[] = [];
  try {
    const studio = await Studio.open(browser, demo.size, demo.viewport, demo.steps.some((step) => step.caption));
    const cover = demo.steps.find((step) => step.poster) ?? demo.steps.at(-1);
    let picture: Buffer | undefined;
    await play(demo, lang, { studio, video, onShot: async (shot) => { if (shot.step === cover) picture = await shot.poster(); } });
    await video.finish();
    const also: { file: string; data: Buffer }[] = [];
    for (const format of demo.also) also.push({ file: file.replace(/webm$/, format), data: await convert(browser, format, video.kept, demo.size, FPS) });
    // The pictures come from a second play, without a video, which is what a check does. Taking the
    // frames of a video slows the steps down, on a slow machine by seconds, and a message that goes
    // away by itself would be gone in the pictures and still there in every check.
    const masked: Record<string, Box[]> = {};
    await play(demo, lang, { onShot: async (shot) => {
      await fs.writeFile(path.join(fresh, pictureName(shot.index, shot.step.name)), shot.png);
      if (shot.masked.length) masked[shot.step.name] = shot.masked;
    } });
    const bytes = await fs.readFile(partial);
    const note: Recording = { steps: demo.hash, video: path.basename(file), sha256: sha256(bytes), also: Object.fromEntries(also.map(({ file, data }) => [path.basename(file), sha256(data)])), browser: browser.version(), ci: inCi, masked };
    await fs.writeFile(path.join(fresh, 'recording.json'), `${JSON.stringify(note, null, 2)}\n`);
    // Pictures taken on another system belong to the video that is replaced here.
    for (const platform of await recordings(demo, lang)) await fs.rm(path.join(store(demo), folderName(demo, lang, platform)), { recursive: true });
    await fs.rename(fresh, target);
    await fs.rename(partial, file);
    await fs.writeFile(poster, picture!);
    for (const { file, data } of also) await fs.writeFile(file, data);
    files.push({ file, bytes: bytes.length }, ...also.map(({ file, data }) => ({ file, bytes: data.length })));
  } catch (error) {
    await video.abort();
    await fs.rm(fresh, { recursive: true, force: true });
    await fs.rm(partial, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    throw error;
  } finally { await browser.close(); }
  // Played once more: a step that differs right after the recording would fail every check to come.
  const again = await openRecording(demo, lang);
  const pictures = await launchBrowser();
  try {
    const found = await compareSteps(demo, lang, again.folder, again.recording, await pictures.newPage());
    return { files, seconds: video.frames / FPS, unsteady: found.filter((step) => step.state !== 'same').map((step) => step.step) };
  } finally { await pictures.close(); }
}

async function openRecording(demo: Demo, lang: string): Promise<{ folder: string; recording: Recording }> {
  const folder = path.join(store(demo), folderName(demo, lang));
  if (!existsSync(path.join(folder, 'recording.json'))) {
    const others = await recordings(demo, lang);
    throw new SetupError(others.length
      ? `${demo.name}${lang && ` (${lang})`} was recorded on ${others.join(' and ')}, and this is ${process.platform}: systems draw text differently, so check it where it was recorded, or record it here`
      : `${demo.name}${lang && ` (${lang})`} has not been recorded yet; run "stillfresh record"`);
  }
  return { folder, recording: JSON.parse(await fs.readFile(path.join(folder, 'recording.json'), 'utf8')) };
}

export async function check(demo: Demo, lang: string): Promise<CheckResult> {
  const { folder, recording } = await openRecording(demo, lang);
  const result: CheckResult = { lang, upToDate: true, notes: [], steps: [] };
  const outdated = (note: string) => { result.upToDate = false; result.notes.push(note); };
  if (recording.steps !== demo.hash) outdated(`${path.basename(demo.file)} was edited after the recording`);
  for (const [name, expected] of Object.entries({ [recording.video]: recording.sha256, ...recording.also })) {
    const video = await fs.readFile(path.join(demo.dir, name)).catch(() => null);
    if (!video) result.notes.push(`${name} is not here, so only the page was checked`);
    else if (sha256(video) !== expected) outdated(`${name} is not the video that was recorded with these pictures`);
  }

  const browser = await launchBrowser();
  let plays: Found[][];
  try {
    if (browser.version() !== recording.browser) result.notes.push(`recorded with Chromium ${recording.browser}, checked with ${browser.version()}: a difference may come from that`);
    if (recording.ci !== undefined && recording.ci !== inCi) {
      const [there, here] = inCi ? ['on a computer', 'in CI'] : ['in CI', 'on a computer'];
      result.notes.push(`recorded ${there}, checked ${here}: these draw a page a little differently, so record it where it is checked`);
    }
    const page = await browser.newPage();
    plays = [await compareSteps(demo, lang, folder, recording, page)];
    // A slow moment of the machine can change a step once. What really changed is there again.
    if (plays[0]!.some((found) => found.state !== 'same')) plays.push(await compareSteps(demo, lang, folder, recording, page));
  } finally { await browser.close(); }

  const changed = path.join(store(demo), 'changed', folderName(demo, lang));
  await fs.rm(changed, { recursive: true, force: true });
  const unsteady: string[] = [];
  for (const { name } of demo.steps) {
    const found = plays.map((play) => play.find((step) => step.step === name)).filter((step) => step !== undefined);
    if (!found.length) break;
    if (found.some((step) => step.state === 'same')) {
      if (found.some((step) => step.state !== 'same')) unsteady.push(name);
      result.steps.push({ step: name, state: 'same' });
      continue;
    }
    const { png, ...step } = found.at(-1)!;
    if (png) {
      await fs.mkdir(changed, { recursive: true });
      step.picture = path.join(changed, pictureName(demo.steps.findIndex((s) => s.name === name), name));
      await fs.writeFile(step.picture, png);
    }
    result.steps.push(step);
    result.upToDate = false;
  }
  if (unsteady.length) result.notes.push(`not steady, different in one of two plays: ${unsteady.join(', ')}. ${STEADY}`);
  return result;
}

type Found = StepResult & { png?: Buffer };

/** One play of the steps against the pictures of a recording. It ends at a step that cannot be played. */
async function compareSteps(demo: Demo, lang: string, folder: string, recording: Recording, page: Page): Promise<Found[]> {
  const found: Found[] = [];
  try {
    await play(demo, lang, { onShot: async ({ step, index, png, masked }) => {
      const before = await fs.readFile(path.join(folder, pictureName(index, step.name))).catch(() => null);
      if (!before) { found.push({ step: step.name, state: 'changed', reason: 'not in the recording', png }); return; }
      const difference = await compare(page, before, png, [...masked, ...(recording.masked?.[step.name] ?? [])]);
      found.push(difference.pixels ? { step: step.name, state: 'changed', difference, png } : { step: step.name, state: 'same' });
    } });
  } catch (error) {
    if (!(error instanceof StepError)) throw error;
    found.push({ step: error.step.name, state: 'broken', reason: error.message });
  }
  return found;
}
