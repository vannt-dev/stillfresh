import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SetupError, type Demo } from './demo.ts';
import { packageFolder, version } from './package.ts';

const FILE = path.join('.github', 'workflows', 'demo-video.yml');

/**
 * Writes the GitHub workflow that records the demo and checks it. It is the file this repo uses for
 * its own example, so what is written is what runs here; only three places in it differ.
 */
export async function writeWorkflow(demo: Demo): Promise<string> {
  let root = demo.dir;
  while (!existsSync(path.join(root, '.git'))) {
    if (path.dirname(root) === root) throw new SetupError(`${demo.dir} is not in a git repository`);
    root = path.dirname(root);
  }
  const target = path.join(root, FILE);
  if (existsSync(target)) throw new SetupError(`${FILE.replaceAll('\\', '/')} is already there`);

  const file = path.relative(root, demo.file).replaceAll('\\', '/');
  const scripts = existsSync(path.join(root, 'package-lock.json')) ? JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).scripts ?? {} : null;
  const build = [...(scripts ? ['- run: npm ci'] : []), ...(scripts?.build ? ['- run: npm run build'] : [])];
  const places: [string, string][] = [
    ['STILLFRESH: node dist/bin/stillfresh.js', `STILLFRESH: npx --yes @vannt-dev/stillfresh@${version()}`],
    ['DEMO: examples/orders/demo.json', `DEMO: ${/^[\w./-]+$/.test(file) ? file : JSON.stringify(file)}`],
    ['- run: npm ci\n      - run: npm run build\n', `${(build.length ? build : ['# - run: npm ci && npm run build']).join('\n      ')}\n`],
  ];
  let text = (await fs.readFile(path.join(packageFolder(), FILE), 'utf8')).replaceAll('\r\n', '\n');
  for (const [here, there] of places) {
    if (!text.includes(here)) throw new Error(`the workflow of this package has no "${here}"`);
    text = text.replace(here, () => there);
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, text);
  return target;
}
