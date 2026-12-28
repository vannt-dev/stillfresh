import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { check, record, STEADY, type CheckResult } from './commands.ts';
import { loadDemo, SetupError, type Demo } from './demo.ts';
import { StepError } from './player.ts';

const HELP = `stillfresh: demo videos from a steps file, and a check that says when they are out of date

  stillfresh init [folder]         write a first demo (page and steps) to change; default: demo
  stillfresh record [demo.json]    play the steps, write the video, its poster and the pictures of the steps
  stillfresh check [demo.json]     play the steps again and compare; no video is written

  --lang LANG    one caption language instead of all
  --json         check: print the result as JSON

demo.json defaults to demo/demo.json. check exits with 0 when the video is up to date, 1 when it is
out of date, and 2 when that cannot be told (not recorded yet, no browser, another system).`;

const relative = (file: string) => path.relative(process.cwd(), file).replaceAll('\\', '/') || '.';

function describe(demo: Demo, result: CheckResult): string {
  const lines = [`${demo.name}${result.lang && ` (${result.lang})`}`];
  for (const { step, state, difference, picture, reason } of result.steps) {
    const { x, y, width, height } = difference?.box ?? {};
    const share = difference ? `${(difference.share * 100).toFixed(2)}% of the picture, ${width}x${height} at ${x},${y}` : reason;
    lines.push(state === 'same' ? `  same     ${step}` : `  ${state.toUpperCase()}  ${state === 'broken' ? ' ' : ''}${step}: ${share}${picture ? ` -> ${relative(picture)}` : ''}`);
  }
  for (const note of result.notes) lines.push(`  note     ${note}`);
  lines.push(result.upToDate ? '  The video is up to date.' : `  The video is out of date. Record it again: stillfresh record ${relative(demo.file)}`);
  return lines.join('\n');
}

export async function main(argv: string[]): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      lang: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    } });
    const [command, target, ...extra] = positionals;
    if (values.version) { console.log(await version()); return 0; }
    if (values.help || !command) { console.log(HELP); return values.help ? 0 : 2; }
    if (extra.length) throw new SetupError(`one demo at a time; not expected: ${extra.join(' ')}`);
    if (command === 'init') return await init(target ?? 'demo');
    if (command !== 'record' && command !== 'check') throw new SetupError(`unknown command "${command}"; see stillfresh --help`);

    const demo = loadDemo(target ?? path.join('demo', 'demo.json'));
    if (values.lang !== undefined && !demo.langs.includes(values.lang)) throw new SetupError(`no captions in "${values.lang}"; the demo has: ${demo.langs.join(', ') || 'one language'}`);
    const langs = values.lang === undefined ? demo.langs : [values.lang];
    if (command === 'record') {
      for (const lang of langs) {
        const { video, seconds, bytes, unsteady } = await record(demo, lang);
        console.log(`${relative(video)}: ${seconds.toFixed(1)} s, ${Math.round(bytes / 1024)} KB, ${demo.steps.length} steps`);
        if (unsteady.length) console.log(`  note     not steady, different when played again: ${unsteady.join(', ')}. ${STEADY}`);
      }
      return 0;
    }
    const results: CheckResult[] = [];
    for (const lang of langs) {
      const result = await check(demo, lang);
      results.push(result);
      if (values.json) continue;
      console.log(describe(demo, result));
      if (!result.upToDate && process.env.GITHUB_ACTIONS) {
        const steps = result.steps.filter((step) => step.state !== 'same').map((step) => step.step);
        console.log(`::error file=${relative(demo.file)},title=Demo video out of date::${demo.name}${lang && ` (${lang})`}: ${[...steps, ...(steps.length ? [] : result.notes)].join(', ')}`);
      }
    }
    if (values.json) console.log(JSON.stringify(results, null, 2));
    return results.every((result) => result.upToDate) ? 0 : 1;
  } catch (error) {
    if (error instanceof StepError) console.error(`stillfresh: step "${error.step.name}": ${error.message}`);
    else if (error instanceof SetupError || (error as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS')) console.error(`stillfresh: ${(error as Error).message}`);
    else console.error(error);
    return 2;
  }
}

/** The package folder, from src/ in the repo and from dist/src/ in the package. */
function packageFolder(): string {
  let folder = path.dirname(fileURLToPath(import.meta.url));
  while (!existsSync(path.join(folder, 'package.json'))) folder = path.dirname(folder);
  return folder;
}
const version = async () => JSON.parse(await fs.readFile(path.join(packageFolder(), 'package.json'), 'utf8')).version as string;

async function init(folder: string): Promise<number> {
  if (existsSync(path.join(folder, 'demo.json'))) throw new SetupError(`${folder}/demo.json is already there`);
  await fs.mkdir(folder, { recursive: true });
  for (const name of ['demo.json', 'page.html']) await fs.copyFile(path.join(packageFolder(), 'examples', 'orders', name), path.join(folder, name), fs.constants.COPYFILE_EXCL);
  await fs.writeFile(path.join(folder, '.gitignore'), '.stillfresh/changed/\n', { flag: 'a' });
  console.log(`Wrote ${folder}/demo.json and ${folder}/page.html. Next: stillfresh record ${folder}/demo.json`);
  return 0;
}
