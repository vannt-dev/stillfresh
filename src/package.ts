import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The package folder, from src/ in the repo and from dist/src/ in the package. */
export function packageFolder(): string {
  let folder = path.dirname(fileURLToPath(import.meta.url));
  while (!existsSync(path.join(folder, 'package.json'))) folder = path.dirname(folder);
  return folder;
}
export const version = () => JSON.parse(readFileSync(path.join(packageFolder(), 'package.json'), 'utf8')).version as string;
