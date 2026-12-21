import { expect, test } from 'vitest';
import { createPackageVersionQuestions } from '../../src/helpers/createQuestions.js';
import { packageErrors } from '../../src/helpers/package.js';
import { AppType, appTypes } from '../../src/types/AppType.js';
import { PackageVersion } from '../../src/types/Package.js';
import { RegistryType } from '../../src/types/Registry.js';
import { PLUGIN } from '../data/Plugin';

// Apps ship standalone executables, so the plugin fixture's files are used without their plugin formats.
const appFiles = PLUGIN.files.map(file => ({ ...file, contains: undefined }));
const app = { ...PLUGIN, audio: undefined, files: appFiles, type: AppType.Daw } as unknown as PackageVersion;
const fields = (pkgVersion: PackageVersion, type?: RegistryType) =>
  packageErrors(pkgVersion, type).map(error => error.path.join('.'));

test('Every app type is valid for apps', () => {
  appTypes.forEach(option => expect(fields({ ...app, type: option.value }, RegistryType.Apps)).toEqual([]));
});

test('App types are not valid for plugins, and plugin types are not valid for apps', () => {
  expect(fields({ ...app, files: PLUGIN.files } as PackageVersion, RegistryType.Plugins)).toEqual(['type']);
  expect(fields({ ...app, type: 'instrument' } as unknown as PackageVersion, RegistryType.Apps)).toEqual(['type']);
});

test('Apps cannot have audio', () => {
  expect(fields({ ...app, audio: PLUGIN.audio }, RegistryType.Apps)).toEqual(['audio']);
  expect(fields(PLUGIN, RegistryType.Plugins)).toEqual([]);
});

test('Without a registry type every package type is accepted', () => {
  expect(fields(app)).toEqual([]);
});

test('App creation questions offer app types and no audio', () => {
  const questions = createPackageVersionQuestions(RegistryType.Apps, 'org', 'app');
  expect(questions.find(question => question.name === 'type')?.choices).toEqual(appTypes);
  expect(questions.find(question => question.name === 'audio')).toBeUndefined();
});
