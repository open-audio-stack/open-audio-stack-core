import path from 'path';
import { dirCreate, dirExists, dirRead, fileCreateJson, fileExists, fileMove, fileReadJson } from './fs.js';

// LV2 hosts and macOS Audio Unit registration only look directly inside their plugin folder, so
// these bundles are installed there. Each package version keeps a list of the bundles it owns in
// $formatDir/$org/$name/$version/, so they can be found again on uninstall.
export const FLAT_BUNDLE_EXTENSIONS: string[] = ['component', 'lv2'];

const BUNDLES_FILE = 'bundles.json';

function isBundleName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    path.basename(name) === name &&
    FLAT_BUNDLE_EXTENSIONS.includes(path.extname(name).slice(1).toLowerCase())
  );
}

// Names of the bundles owned by a version directory. Invalid entries are ignored, so an edited
// file can never point uninstall at anything other than a bundle in the format folder.
export function bundlesRead(versionDir: string): string[] {
  const filePath: string = path.join(versionDir, BUNDLES_FILE);
  if (!fileExists(filePath)) return [];
  const names: unknown = fileReadJson(filePath);
  return Array.isArray(names) ? names.filter(isBundleName) : [];
}

export function bundlesWrite(versionDir: string, names: string[]) {
  dirCreate(versionDir);
  fileCreateJson(path.join(versionDir, BUNDLES_FILE), names);
}

// Full paths of the bundles owned by a version directory, which is $formatDir/$org/$name/$version.
export function bundlesPaths(versionDir: string): string[] {
  const formatDir: string = path.resolve(versionDir, '..', '..', '..');
  return bundlesRead(versionDir).map(name => path.join(formatDir, name));
}

// Only one version of a bundle can live in the format folder. Before installing, move aside any
// bundle which another version of the same package owns. Bundles owned by anything else (another
// package, or installed by hand) are left in place, so they are never overwritten.
// Returns a function which puts everything back if the install fails.
export function bundlesReplace(
  dirSource: string,
  formatDirs: Record<string, string>,
  slug: string,
  version: string,
  dirBackup: string,
): () => void {
  const restores: (() => void)[] = [];
  dirRead(`${dirSource}/**/*`).forEach((source: string) => {
    const name: string = path.basename(source);
    const formatDir: string | undefined = formatDirs[path.extname(name).slice(1).toLowerCase()];
    if (!formatDir || !isBundleName(name)) return;
    const target: string = path.join(formatDir, name);
    if (!dirExists(target)) return;
    const owner: string | undefined = dirRead(path.join(formatDir, slug, '*')).find(
      versionDir => path.basename(versionDir) !== version && bundlesRead(versionDir).includes(name),
    );
    if (!owner) return;
    const names: string[] = bundlesRead(owner);
    const backup: string = path.join(dirBackup, `${restores.length}-${name}`);
    dirCreate(dirBackup);
    fileMove(target, backup);
    const remaining: string[] = names.filter(other => other !== name);
    // A version left with no bundles is no longer installed here, so its folder goes too.
    const ownerBackup = `${backup}.version`;
    if (remaining.length) bundlesWrite(owner, remaining);
    else fileMove(owner, ownerBackup);
    restores.push(() => {
      if (!remaining.length) fileMove(ownerBackup, owner);
      fileMove(backup, target);
      bundlesWrite(owner, names);
    });
  });
  return () => restores.reverse().forEach(restore => restore());
}
