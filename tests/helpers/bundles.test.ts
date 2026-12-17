import path from 'path';
import { beforeEach, expect, test } from 'vitest';
import { filesMove } from '../../src/helpers/archive';
import { bundlesPaths, bundlesReplace, bundlesWrite, FLAT_BUNDLE_EXTENSIONS } from '../../src/helpers/bundles';
import { dirCreate, dirDelete, fileCreate, fileExists, fileReadString } from '../../src/helpers/fs';
import { pluginFormatDir } from '../../src/types/PluginFormat';

const ROOT = path.join('test', 'bundles');
const SOURCE = path.join(ROOT, 'source');
const TARGET = path.join(ROOT, 'plugins');
const LV2 = path.join(TARGET, 'Lv2');
const FORMAT_DIRS = { lv2: LV2 };

function extract(content: string) {
  dirCreate(path.join(SOURCE, 'synth.lv2'));
  fileCreate(path.join(SOURCE, 'synth.lv2', 'manifest.ttl'), content);
}

function install(version: string) {
  return filesMove(SOURCE, TARGET, path.join('org', 'synth', version), pluginFormatDir, {}, FLAT_BUNDLE_EXTENSIONS);
}

const installed = () => fileReadString(path.join(LV2, 'synth.lv2', 'manifest.ttl'));
const versionDir = (version: string) => path.join(LV2, 'org', 'synth', version);

beforeEach(() => dirDelete(ROOT));

test('LV2 and Audio Unit bundles are placed directly in the format folder', () => {
  extract('one');
  dirCreate(path.join(SOURCE, 'synth.component', 'Contents'));
  fileCreate(path.join(SOURCE, 'synth.component', 'Contents', 'Info.plist'), '');
  install('1.0.0');
  expect(installed()).toEqual('one');
  expect(fileExists(path.join(TARGET, 'Components', 'synth.component', 'Contents', 'Info.plist'))).toEqual(true);
});

test('A version keeps track of the bundles it owns', () => {
  bundlesWrite(versionDir('1.0.0'), ['synth.lv2', '../outside.lv2', 'notes.txt']);
  expect(bundlesPaths(versionDir('1.0.0'))).toEqual([path.resolve(LV2, 'synth.lv2')]);
});

test('A newer version replaces the bundle, and can be rolled back', () => {
  extract('one');
  install('1.0.0');
  bundlesWrite(versionDir('1.0.0'), ['synth.lv2']);
  extract('two');
  const restore = bundlesReplace(SOURCE, FORMAT_DIRS, 'org/synth', '2.0.0', path.join(ROOT, 'backup'));
  expect(fileExists(versionDir('1.0.0'))).toEqual(false);
  restore();
  expect(installed()).toEqual('one');
  expect(bundlesPaths(versionDir('1.0.0'))).toHaveLength(1);

  bundlesReplace(SOURCE, FORMAT_DIRS, 'org/synth', '2.0.0', path.join(ROOT, 'backup'));
  install('2.0.0');
  expect(installed()).toEqual('two');
});

test('A bundle which this package does not own is never overwritten', () => {
  extract('by hand');
  install('1.0.0');
  extract('two');
  bundlesReplace(SOURCE, FORMAT_DIRS, 'org/synth', '2.0.0', path.join(ROOT, 'backup'));
  expect(install('2.0.0')).toEqual([]);
  expect(installed()).toEqual('by hand');
});
