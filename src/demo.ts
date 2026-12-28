import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type Caption = string | Record<string, string>;
export interface Step {
  name: string;
  caption?: Caption;
  goto?: string;
  worker?: string;
  move?: string;
  click?: string;
  at?: [number, number];
  type?: string;
  press?: string;
  scroll?: string;
  waitFor?: string;
  zoom?: number;
  zoomOn?: string;
  download?: boolean;
  showDownload?: boolean;
  poster?: boolean;
  hold: number;
}
export interface Size { width: number; height: number }
/** What a video can be written as, next to the WebM file. */
export const FORMATS = ['mp4', 'gif'] as const;
export type Format = (typeof FORMATS)[number];
export interface Demo {
  file: string;
  dir: string;
  name: string;
  /** Folder served on 127.0.0.1 for `page`; null when the demo opens a `url`. */
  root: string | null;
  start: string;
  extension: string | null;
  viewport: Size;
  size: Size;
  mask: string[];
  /** Formats to write next to the WebM file. */
  also: Format[];
  /** Caption languages. One empty name when the captions are plain text. */
  langs: string[];
  steps: Step[];
  /** Changes with the content of the file, not with its layout. */
  hash: string;
}

/** The demo file or the machine is not ready: nothing can be said about the video. */
export class SetupError extends Error {}

const DEMO_KEYS = ['$schema', 'name', 'page', 'root', 'url', 'extension', 'viewport', 'size', 'also', 'mask', 'steps'];
const STEP_KEYS: Record<string, 'string' | 'number' | 'boolean' | 'point' | 'caption'> = {
  name: 'string', caption: 'caption', goto: 'string', worker: 'string', move: 'string', click: 'string', at: 'point',
  type: 'string', press: 'string', scroll: 'string', waitFor: 'string', zoom: 'number', zoomOn: 'string',
  download: 'boolean', showDownload: 'boolean', poster: 'boolean', hold: 'number',
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isPoint = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every((n) => Number.isFinite(n));

function sizeOf(value: unknown, fallback: Size, label: string, fail: (message: string) => never): Size {
  if (value === undefined) return fallback;
  if (!isObject(value)) fail(`"${label}" must be { "width": …, "height": … }`);
  const { width, height } = value as unknown as Size;
  for (const n of [width, height]) {
    if (!Number.isInteger(n) || n < 100 || n > 4096 || n % 2) fail(`"${label}" needs even whole numbers from 100 to 4096`);
  }
  return { width, height };
}

export function parseDemo(text: string, file: string): Demo {
  const fail = (message: string): never => { throw new SetupError(`${path.basename(file)}: ${message}`); };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (error) { return fail(`not valid JSON (${(error as Error).message})`); }
  if (!isObject(raw)) return fail('must hold one JSON object');
  for (const key of Object.keys(raw)) if (!DEMO_KEYS.includes(key)) fail(`unknown key "${key}"`);
  const { name, page, url, root, extension, also = [], mask = [], steps } = raw;
  if (typeof name !== 'string' || !/^[\w-]+$/.test(name)) return fail('"name" must be letters, digits, "-" or "_"; it names the video');
  if ((typeof page === 'string') === (typeof url === 'string')) fail('give either "page" (a file next to this one) or "url"');
  if (typeof url === 'string' && !/^https?:\/\//.test(url)) fail('"url" must start with http:// or https://');
  if (root !== undefined && (typeof root !== 'string' || url)) fail('"root" is the folder that holds "page"');
  if (extension !== undefined && typeof extension !== 'string') fail('"extension" must be the folder of an unpacked extension');
  if (!Array.isArray(also) || also.some((format) => !FORMATS.includes(format))) fail(`"also" must be a list with ${FORMATS.map((format) => `"${format}"`).join(' or ')}; the WebM file is always written`);
  if (!Array.isArray(mask) || mask.some((m) => typeof m !== 'string')) fail('"mask" must be a list of selectors');
  if (!Array.isArray(steps) || !steps.length) return fail('"steps" must be a list with at least one step');

  const names = new Set<string>();
  const langs: string[] = [];
  for (const [i, step] of steps.entries()) {
    const at = isObject(step) && typeof step.name === 'string' ? `step "${step.name}"` : `step ${i + 1}`;
    if (!isObject(step)) return fail(`${at} must be an object`);
    if (typeof step.name !== 'string' || !step.name.trim()) fail(`${at} needs a "name"; the check uses it to say what changed`);
    if (names.has(step.name as string)) fail(`two steps are called "${step.name}"`);
    names.add(step.name as string);
    for (const [key, value] of Object.entries(step)) {
      const kind = STEP_KEYS[key] ?? fail(`${at}: unknown key "${key}"`);
      const ok = kind === 'point' ? isPoint(value)
        : kind === 'caption' ? typeof value === 'string' || (isObject(value) && Object.values(value).every((v) => typeof v === 'string'))
        : typeof value === kind;
      if (!ok) fail(`${at}: "${key}" must be ${kind === 'point' ? '[x, y]' : kind === 'caption' ? 'text, or text per language' : `a ${kind}`}`);
    }
    if (step.move && step.click) fail(`${at}: "click" already moves the pointer; drop "move"`);
    if (step.at && !step.move && !step.click) fail(`${at}: "at" goes with "move" or "click"`);
    if (step.download && !step.click) fail(`${at}: "download" goes with the "click" that starts it`);
    if (step.zoomOn && step.zoom === undefined) fail(`${at}: "zoomOn" goes with "zoom"`);
    if (step.zoom !== undefined && !((step.zoom as number) >= 1 && (step.zoom as number) <= 4)) fail(`${at}: "zoom" goes from 1 to 4`);
    if (step.hold !== undefined && !((step.hold as number) >= 0 && (step.hold as number) <= 30)) fail(`${at}: "hold" goes from 0 to 30 seconds`);
    if (step.showDownload && !steps.slice(0, i).some((s) => isObject(s) && s.download)) fail(`${at}: no step before it has "download"`);
    if (isObject(step.caption)) for (const lang of Object.keys(step.caption)) {
      if (!/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(lang)) fail(`${at}: "${lang}" is not a language code`);
      if (!langs.includes(lang)) langs.push(lang);
    }
  }
  for (const step of steps as Step[]) {
    const missing = isObject(step.caption) ? langs.filter((lang) => !(lang in (step.caption as object))) : [];
    if (missing.length) fail(`step "${step.name}" has no caption in ${missing.join(', ')}`);
  }

  const dir = path.dirname(path.resolve(file));
  return {
    file: path.resolve(file), dir, name,
    root: typeof page === 'string' ? path.resolve(dir, (root as string) ?? '.') : null,
    start: (page ?? url) as string,
    extension: extension === undefined ? null : path.resolve(dir, extension as string),
    viewport: sizeOf(raw.viewport, { width: 1280, height: 720 }, 'viewport', fail),
    size: sizeOf(raw.size, { width: 1280, height: 720 }, 'size', fail),
    mask: mask as string[],
    also: [...new Set(also as Format[])],
    langs: langs.length ? langs : [''],
    steps: (steps as Step[]).map((step) => ({ ...step, hold: step.hold ?? 1.5 })),
    hash: createHash('sha256').update(JSON.stringify(raw)).digest('hex'),
  };
}

export function loadDemo(file: string): Demo {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { throw new SetupError(`cannot read ${file}; "stillfresh init" makes a first one`); }
  return parseDemo(text, file);
}

export const captionFor = (step: Step, lang: string): string | undefined =>
  typeof step.caption === 'object' ? step.caption[lang] : step.caption;
