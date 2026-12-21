import { expect, test } from 'vitest';
import { packageErrors } from '../../src/helpers/package.js';
import { AppType } from '../../src/types/AppType.js';
import { PackageVersion } from '../../src/types/Package.js';
import { RegistryType } from '../../src/types/Registry.js';
import { PLUGIN } from '../data/Plugin';
import { PRESET } from '../data/Preset';
import { PROJECT } from '../data/Project';

const fields = (pkgVersion: PackageVersion, type?: RegistryType) =>
  packageErrors(pkgVersion, type).map(error => error.path.join('.'));
const withContains = (pkgVersion: PackageVersion, contains?: string[]) =>
  ({ ...pkgVersion, files: [{ ...pkgVersion.files[0], contains }] }) as unknown as PackageVersion;
const app = { ...PLUGIN, audio: undefined, type: AppType.Daw } as unknown as PackageVersion;

test('Valid packages pass for their registry type', () => {
  expect(fields(PLUGIN, RegistryType.Plugins)).toEqual([]);
  expect(fields(PRESET, RegistryType.Presets)).toEqual([]);
  expect(fields(PROJECT, RegistryType.Projects)).toEqual([]);
});

test('Values which are not a format are rejected with or without a registry type', () => {
  for (const value of ['au', 'auv2', 'msi', 'deb']) {
    expect(fields(withContains(PLUGIN, [value]))).toEqual(['files.0.contains.0']);
    expect(fields(withContains(PLUGIN, [value]), RegistryType.Plugins)).toEqual(['files.0.contains.0']);
  }
});

test('Without a registry type, formats shared by name across registries are all accepted', () => {
  // PluginFormat.AudioUnits and PresetFormat.AudioUnits share a key but not a value.
  expect(fields(withContains(PLUGIN, ['component', 'vst3']))).toEqual([]);
  expect(fields(withContains(PRESET, ['aupreset', 'vstpreset']))).toEqual([]);
  expect(fields(withContains(PROJECT, ['als']))).toEqual([]);
});

test('Formats from another registry type are rejected for that registry', () => {
  expect(fields(withContains(PLUGIN, ['vstpreset']), RegistryType.Plugins)).toEqual(['files.0.contains.0']);
  expect(fields(withContains(PRESET, ['vst3']), RegistryType.Presets)).toEqual(['files.0.contains.0']);
  expect(fields(withContains(PROJECT, ['vst3']), RegistryType.Projects)).toEqual(['files.0.contains.0']);
});

test('Plugins, presets and projects must list what each file contains', () => {
  expect(fields(withContains(PLUGIN, undefined), RegistryType.Plugins)).toEqual(['files.0.contains']);
  expect(fields(withContains(PLUGIN, []), RegistryType.Plugins)).toEqual(['files.0.contains']);
  expect(fields(withContains(PRESET, undefined), RegistryType.Presets)).toEqual(['files.0.contains']);
  expect(fields(withContains(PROJECT, undefined), RegistryType.Projects)).toEqual(['files.0.contains']);
});

test('Apps may omit contains, and may only contain standalone executables', () => {
  expect(fields(withContains(app, undefined), RegistryType.Apps)).toEqual([]);
  expect(fields(withContains(app, ['elf', 'app', 'exe']), RegistryType.Apps)).toEqual([]);
  expect(fields(withContains(app, ['vst3']), RegistryType.Apps)).toEqual(['files.0.contains.0']);
});
