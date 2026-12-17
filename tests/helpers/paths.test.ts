import os from 'os';
import path from 'path';
import { expect, test } from 'vitest';
import { dirPluginFormats } from '../../src/helpers/file';
import { SystemType } from '../../src/types/SystemType';

test('Linux plugins use the standard per-format folders', () => {
  const dirs = dirPluginFormats(SystemType.Linux);
  expect(dirs.vst3).toEqual(path.join(os.homedir(), '.vst3'));
  expect(dirs.clap).toEqual(path.join(os.homedir(), '.clap'));
  expect(dirs.lv2).toEqual(path.join(os.homedir(), '.lv2'));
  expect(dirs.so).toEqual(path.join(os.homedir(), '.vst'));
});

test('Windows VST2 uses a VST2 folder, with separate folders for 32-bit plugins', () => {
  expect(path.basename(dirPluginFormats(SystemType.Win).dll)).toEqual('VST2');
  expect(dirPluginFormats(SystemType.Win, true).vst3).toContain('(x86)');
});

test('Mac keeps every format below the plugins folder', () => {
  expect(dirPluginFormats(SystemType.Mac)).toEqual({});
});
