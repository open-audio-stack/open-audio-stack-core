import path from 'path';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { PLUGIN, PLUGIN_INSTALLED, PLUGIN_PACKAGE, PLUGIN_PACKAGE_INSTALLED } from '../data/Plugin';
import { PRESET, PRESET_INSTALLED, PRESET_PACKAGE } from '../data/Preset';
import {
  PROJECT,
  PROJECT_INSTALLED,
  PROJECT_DEPS,
  PROJECT_PACKAGE,
  PROJECT_NO_DEPS,
  PROJECT_PATH,
} from '../data/Project';
import { REGISTRY_PACKAGE_TYPES } from '../data/Registry';
import { CONFIG_LOCAL_TEST } from '../data/Config';
import { ManagerLocal } from '../../src/classes/ManagerLocal';
import { Package } from '../../src/classes/Package';
import {
  dirCreate,
  dirDelete,
  dirEmpty,
  dirExists,
  fileCreateJson,
  fileExists,
  fileReadJson,
} from '../../src/helpers/file';
import * as archiveHelpers from '../../src/helpers/archive';
import * as fsHelpers from '../../src/helpers/fs';
import * as installerHelpers from '../../src/helpers/installer';
import * as utilsLocalHelpers from '../../src/helpers/utilsLocal';
import { RegistryType } from '../../src/types/Registry';
import { InstallProgress } from '../../src/types/InstallProgress';
import { ConfigInterface } from '../../src/types/Config';
import { PackageVersion } from '../../src/types/Package';
import { Architecture } from '../../src/types/Architecture';
import { SystemType } from '../../src/types/SystemType';
import { FileType } from '../../src/types/FileType';
import { mockRegistrySync, omitDownloads } from '../testUtils';
import * as apiHelpers from '../../src/helpers/api';

const APP_DIR: string = 'test';
// Explicitly test-scoped rather than relying on Config.test.ts/ConfigLocal.test.ts to have
// already persisted these overrides into the shared test/config.json - appDir alone does not
// redirect pluginsDir/presetsDir/projectsDir, which otherwise default to real OS directories
// (see configDefaultsLocal in src/helpers/configLocal.ts) regardless of cross-file test order.
const CONFIG: ConfigInterface = CONFIG_LOCAL_TEST;

afterEach(() => {
  vi.restoreAllMocks();
});

beforeAll(() => {
  dirDelete(path.join(APP_DIR, 'archive'));
  // Retain existing downloads to speed-up subsequent test runs.
  // dirDelete(path.join(APP_DIR, 'downloads'));
  dirDelete(path.join(APP_DIR, 'export'));
  dirDelete(path.join(APP_DIR, 'installed'));
  dirDelete(path.join(APP_DIR, 'plugins'));
  dirDelete(path.join(APP_DIR, 'create'));
  dirDelete(path.join(APP_DIR, 'templates'));
});

test('Manager Local scan local directory', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  manager.scan();
  expect(manager.toJSON()).toEqual({});
});

test('Scan reports a package with invalid metadata as unsupported instead of throwing', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const dirTarget: string = path.join(APP_DIR, 'installed', 'plugins', 'VST3', 'scan-org', 'invalid-plugin', '1.0.0');
  dirCreate(dirTarget);
  fileCreateJson(path.join(dirTarget, 'index.json'), { name: 'Missing required fields' });

  expect(() => manager.scan()).not.toThrow();
  expect(manager.getPackage('scan-org/invalid-plugin')).toBeUndefined();
  expect(manager.getUnsupported()).toContain(dirTarget);
});

test('Scan reports a package with no metadata and no registry match as unsupported', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const dirTarget: string = path.join(APP_DIR, 'installed', 'plugins', 'VST3', 'scan-org', 'unknown-plugin', '2.0.0');
  dirCreate(dirTarget);

  manager.scan();
  expect(manager.getPackage('scan-org/unknown-plugin')).toBeUndefined();
  expect(manager.getUnsupported()).toContain(dirTarget);
});

test('Scan identifies a package with no metadata via a prior sync', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await manager.sync();
  const dirTarget: string = path.join(
    APP_DIR,
    'installed',
    'plugins',
    'VST3',
    PLUGIN_PACKAGE.slug,
    PLUGIN_PACKAGE.version,
  );
  dirCreate(dirTarget);

  manager.scan();
  expect(fileExists(path.join(dirTarget, 'index.json'))).toEqual(true);
  const pkgVersion = manager.getPackage(PLUGIN_PACKAGE.slug)?.getVersion(PLUGIN_PACKAGE.version);
  expect(pkgVersion?.installed).toEqual(true);
  expect(manager.getUnsupported()).not.toContain(dirTarget);

  // Clean up - this directory was created directly on disk (not through install()/uninstall()),
  // so it must be removed explicitly or later tests that check isPackageInstalled() for this
  // same slug/version would incorrectly see it as already installed.
  dirDelete(dirTarget);
});

test('Apps are only looked for where install puts them', () => {
  const appsDir = path.join(APP_DIR, 'installed', 'apps-depth');
  dirDelete(appsDir);
  const versionDirs = [
    path.join(appsDir, 'org', 'direct', '1.0.0'),
    path.join(appsDir, 'Installers', 'org', 'installer', '1.0.0'),
    // Belongs to some other application, so is left alone.
    path.join(appsDir, 'Other.app', 'Contents', 'org', 'nested', '1.0.0'),
  ];
  versionDirs.forEach(dir => dirCreate(dir));
  const manager = new ManagerLocal(RegistryType.Apps, { ...CONFIG, appsDir });
  manager.scan();
  expect(manager.getUnsupported().sort()).toEqual(
    versionDirs
      .slice(0, 2)

      .sort(),
  );
  expect(manager.isPackageInstalled('org/direct', '1.0.0')).toBe(true);
  expect(manager.isPackageInstalled('org/installer', '1.0.0')).toBe(true);
  expect(manager.isPackageInstalled('org/nested', '1.0.0')).toBe(false);
});

test('Manager Local export', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await manager.sync();
  manager.export(`test/export/${RegistryType.Plugins}`);
  const pkg = fileReadJson('test/export/plugins/surge-synthesizer/surge/index.json');
  expect(pkg).toEqual(manager.getPackage('surge-synthesizer/surge')?.toJSON());
  const pkgVersion = fileReadJson('test/export/plugins/surge-synthesizer/surge/1.3.1/index.json');
  expect(pkgVersion).toEqual(manager.getPackage('surge-synthesizer/surge')?.getVersion('1.3.1'));
});

test('Desired architecture and system use a configured override', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, {
    ...CONFIG,
    architecture: Architecture.Arm64,
    system: SystemType.Win,
  });
  expect(manager.getDesiredArchitecture()).toEqual(Architecture.Arm64);
  expect(manager.getDesiredSystem()).toEqual(SystemType.Win);
});

test('Desired architecture and system fall back to auto-detection when not configured', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  expect(manager.getDesiredArchitecture()).toEqual(utilsLocalHelpers.getArchitecture());
  expect(manager.getDesiredSystem()).toEqual(utilsLocalHelpers.getSystem());
});

test('Desired architecture and system fall back to auto-detection for an unrecognized override', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, {
    ...CONFIG,
    architecture: 'bogus-arch' as Architecture,
    system: 'bogus-system' as SystemType,
  });
  expect(manager.getDesiredArchitecture()).toEqual(utilsLocalHelpers.getArchitecture());
  expect(manager.getDesiredSystem()).toEqual(utilsLocalHelpers.getSystem());
});

test('Install throws when the desired architecture has no compatible files', async () => {
  // PLUGIN's files never target arm32 on any system, so forcing this architecture guarantees
  // zero compatible files regardless of which platform actually runs this test.
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Plugins, { ...CONFIG, architecture: Architecture.Arm32 });
  await manager.sync();
  await expect(manager.install(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version)).rejects.toThrow(
    'No compatible files found',
  );
});

test('Plugin sync, install, rescan, uninstall', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await manager.sync();

  const pkgReturned: PackageVersion | void = await manager.install(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version);
  const pkgGet = manager.getPackage(PLUGIN_PACKAGE.slug);
  expect(omitDownloads(pkgReturned)).toEqual(omitDownloads(PLUGIN_INSTALLED));
  expect(omitDownloads(pkgGet?.getVersion(PLUGIN_PACKAGE.version))).toEqual(omitDownloads(PLUGIN_INSTALLED));

  manager.scan();
  const pkgGet2 = manager.getPackage(PLUGIN_PACKAGE.slug);
  expect(omitDownloads(pkgGet2?.getVersion(PLUGIN_PACKAGE.version))).toEqual(omitDownloads(PLUGIN_INSTALLED));

  const pkgReturned2: PackageVersion | void = await manager.uninstall(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version);
  expect(omitDownloads(pkgReturned2)).toEqual(omitDownloads(PLUGIN));
});

test('Preset sync, install, rescan, uninstall', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Presets, CONFIG);
  await manager.sync();

  const pkgReturned: PackageVersion | void = await manager.install(PRESET_PACKAGE.slug, PRESET_PACKAGE.version);
  const pkgGet = manager.getPackage(PRESET_PACKAGE.slug);
  expect(pkgReturned).toEqual(PRESET_INSTALLED);
  expect(pkgGet?.getVersion(PRESET_PACKAGE.version)).toEqual(PRESET_INSTALLED);

  manager.scan();
  const pkgGet2 = manager.getPackage(PRESET_PACKAGE.slug);
  expect(pkgGet2?.getVersion(PRESET_PACKAGE.version)).toEqual(PRESET_INSTALLED);

  const pkgReturned2: PackageVersion | void = await manager.uninstall(PRESET_PACKAGE.slug, PRESET_PACKAGE.version);
  expect(pkgReturned2).toEqual(PRESET);
});

test('Project sync, install, rescan, uninstall', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  await manager.sync();

  const pkgReturned: PackageVersion | void = await manager.install(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);
  const pkgGet = manager.getPackage(PROJECT_PACKAGE.slug);
  expect(omitDownloads(pkgReturned)).toEqual(omitDownloads(PROJECT_INSTALLED));
  expect(omitDownloads(pkgGet?.getVersion(PROJECT_PACKAGE.version))).toEqual(omitDownloads(PROJECT_INSTALLED));

  manager.scan();
  const pkgGet2 = manager.getPackage(PROJECT_PACKAGE.slug);
  expect(omitDownloads(pkgGet2?.getVersion(PROJECT_PACKAGE.version))).toEqual(omitDownloads(PROJECT_INSTALLED));

  const pkgReturned2: PackageVersion | void = await manager.uninstall(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);
  expect(omitDownloads(pkgReturned2)).toEqual(omitDownloads(PROJECT));
});

test('Install archive package does not elevate when unprivileged', async () => {
  // Regression test for https://github.com/open-audio-stack/open-audio-stack-core/issues/83 -
  // a package whose only compatible file is an archive must install without admin elevation,
  // even in a headless environment with no polkit agent.
  //
  // isAdmin/runCliAsAdmin/fileOpen below are spied on the specific module ManagerLocal.ts
  // actually imports them from (installer.js/fs.js), not the helpers/file.js barrel - vi.spyOn
  // patches a property on the exact namespace object you give it, and a re-exporting barrel is a
  // *different* namespace object even though `export *` makes the same underlying binding
  // reachable through it. Spying on the barrel here would silently fail to intercept the call,
  // letting a real, unmocked elevation/admin-prompt flow run during tests.
  const isAdminSpy = vi.spyOn(installerHelpers, 'isAdmin').mockReturnValue(false);
  const isTestsSpy = vi.spyOn(utilsLocalHelpers, 'isTests').mockReturnValue(false);
  const runCliAsAdminSpy = vi.spyOn(installerHelpers, 'runCliAsAdmin').mockResolvedValue(undefined);
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);

  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  await manager.sync();
  const pkgReturned: PackageVersion | void = await manager.install(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);
  expect(runCliAsAdminSpy).not.toHaveBeenCalled();
  expect(omitDownloads(pkgReturned)).toEqual(omitDownloads(PROJECT_INSTALLED));

  isAdminSpy.mockRestore();
  isTestsSpy.mockRestore();
  runCliAsAdminSpy.mockRestore();

  await manager.uninstall(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);
});

test('Install installer-only package still elevates when unprivileged', async () => {
  // Regression guard alongside the above - a package with no compatible archive (only
  // installers) must still elevate, since there is no unprivileged install path available.
  const isAdminSpy = vi.spyOn(installerHelpers, 'isAdmin').mockReturnValue(false);
  const isTestsSpy = vi.spyOn(utilsLocalHelpers, 'isTests').mockReturnValue(false);
  const runCliAsAdminSpy = vi.spyOn(installerHelpers, 'runCliAsAdmin').mockResolvedValue(undefined);
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);

  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await manager.sync();
  await manager.install(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version);
  expect(runCliAsAdminSpy).toHaveBeenCalledTimes(1);

  isAdminSpy.mockRestore();
  isTestsSpy.mockRestore();
  runCliAsAdminSpy.mockRestore();
});

test('Install reports download, verify and install progress', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await manager.sync();
  manager.scan();
  await manager.uninstall(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version).catch(() => {});
  dirDelete(path.join(APP_DIR, 'downloads', RegistryType.Plugins, PLUGIN_PACKAGE.slug));

  const events: InstallProgress[] = [];
  await manager.install(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version, progress => events.push(progress));
  const downloads = events.filter(event => event.stage === 'download');
  expect(downloads.at(-1)?.received).toEqual(downloads.at(-1)?.total);
  expect([...new Set(events.map(event => event.stage))]).toEqual(['download', 'verify', 'install']);
  await manager.uninstall(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version);
});

test('Install downloads before elevating', async () => {
  vi.spyOn(installerHelpers, 'isAdmin').mockReturnValue(false);
  vi.spyOn(utilsLocalHelpers, 'isTests').mockReturnValue(false);
  const stages: string[] = [];
  vi.spyOn(installerHelpers, 'runCliAsAdmin').mockImplementation(async () => {
    stages.push('elevate');
  });
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await manager.sync();
  await manager.install(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version, progress => stages.push(progress.stage));
  expect(stages.at(-1)).toEqual('elevate');
  expect(stages).toContain('verify');
});

test('Install rolls back already-installed files when a later file in the same version fails', async () => {
  // Regression test for the "partial install" failure mode identified in review.md: a package
  // version with two files, where the first installs successfully (creating and populating its
  // target directory under typeDir) before the second fails its hash check. Without rollback,
  // the first file's directory would be left behind, and isPackageInstalled()/scan() would treat
  // this version as installed despite it actually being incomplete.
  const slug = 'test-org/rollback-project';
  const versionNum = '1.0.0';
  const compatibleFile = {
    architectures: [Architecture.Arm32, Architecture.Arm64, Architecture.X32, Architecture.X64],
    size: 10,
    systems: [{ type: SystemType.Linux }, { type: SystemType.Mac }, { type: SystemType.Win }],
    type: FileType.Archive,
  };
  const pkgVersion: PackageVersion = {
    ...PROJECT,
    files: [
      { ...compatibleFile, sha256: 'a'.repeat(64), url: 'https://example.invalid/rollback/file-one.zip' },
      { ...compatibleFile, sha256: 'b'.repeat(64), url: 'https://example.invalid/rollback/file-two.zip' },
    ],
  };
  const pkg = new Package(slug);
  pkg.addVersion(versionNum, pkgVersion);

  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  manager.addPackage(pkg);

  const apiStreamSpy = vi.spyOn(apiHelpers, 'apiStream').mockImplementation(async () => {
    return new Response(new Uint8Array([1, 2, 3])).body as ReadableStream<Uint8Array>;
  });
  // The first file's hash matches what's configured above, so it clears the check and proceeds
  // to install; the second never will, regardless of content - this forces the failure to land
  // on the *second* file, after the first has already been fully installed.
  const fileHashSpy = vi
    .spyOn(fsHelpers, 'fileHash')
    .mockResolvedValueOnce('a'.repeat(64))
    .mockResolvedValueOnce('mismatched-hash');
  // archiveExtract() itself isn't under test here - stub it to just produce a small real
  // directory, so the real (unmocked) dirMove()/dirRead() logic downstream has something genuine
  // to move for the first file.
  const archiveExtractSpy = vi
    .spyOn(archiveHelpers, 'archiveExtract')
    .mockImplementation(async (_filePath: string, dirPath: string) => {
      dirCreate(dirPath);
      fileCreateJson(path.join(dirPath, 'dummy.json'), { ok: true });
    });

  const dirTarget: string = path.join(CONFIG.projectsDir as string, slug, versionNum);

  try {
    await expect(manager.install(slug, versionNum)).rejects.toThrow('hash mismatch');

    expect(dirExists(dirTarget)).toEqual(false);
    expect(manager.isPackageInstalled(slug, versionNum)).toEqual(false);
  } finally {
    apiStreamSpy.mockRestore();
    fileHashSpy.mockRestore();
    archiveExtractSpy.mockRestore();
  }
});

test('Install all installs every listed package', async () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  // Seed a single known package directly rather than sync()'ing the live registry - installAll()
  // only cares about whatever's already in listPackages(), and this keeps the test's network
  // footprint fixed regardless of how many packages the real registry happens to have.
  const pkg = new Package(PLUGIN_PACKAGE.slug);
  pkg.addVersion(PLUGIN_PACKAGE.version, PLUGIN);
  manager.addPackage(pkg);

  const packages = await manager.installAll();
  expect(packages).toHaveLength(1);
  expect(packages[0].getVersion(PLUGIN_PACKAGE.version)?.installed).toEqual(true);

  await manager.uninstall(PLUGIN_PACKAGE.slug, PLUGIN_PACKAGE.version);
});

test('Install all elevates when unprivileged', async () => {
  const isAdminSpy = vi.spyOn(installerHelpers, 'isAdmin').mockReturnValue(false);
  const isTestsSpy = vi.spyOn(utilsLocalHelpers, 'isTests').mockReturnValue(false);
  const runCliAsAdminSpy = vi.spyOn(installerHelpers, 'runCliAsAdmin').mockResolvedValue(undefined);

  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await manager.installAll();
  expect(runCliAsAdminSpy).toHaveBeenCalledTimes(1);
  expect(runCliAsAdminSpy).toHaveBeenCalledWith(expect.objectContaining({ operation: 'installAll' }));

  isAdminSpy.mockRestore();
  isTestsSpy.mockRestore();
  runCliAsAdminSpy.mockRestore();
});

test('Project sync, install project, install dependencies, uninstall dependencies', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  await manager.sync();
  await manager.install(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);

  const pluginManager = new ManagerLocal(RegistryType.Plugins, CONFIG);

  await manager.installDependencies(PROJECT_PATH);
  await pluginManager.scan();
  expect(omitDownloads(pluginManager.toJSON())).toEqual({
    [PLUGIN_PACKAGE.slug]: omitDownloads(PLUGIN_PACKAGE_INSTALLED),
  });
  await manager.uninstallDependencies(PROJECT_PATH);
  await pluginManager.scan();
  // TODO update when headless installation is working.
  expect(omitDownloads(pluginManager.toJSON())).toEqual({
    [PLUGIN_PACKAGE.slug]: omitDownloads(PLUGIN_PACKAGE_INSTALLED),
  });
});

test('Project sync, install project, add new dependency, remove new dependency', async () => {
  // Deliberately not mocked (unlike the other sync()-driving tests in this file): this test adds
  // a dependency on surge-synthesizer/surge@1.3.4, a second real published version beyond the
  // 1.3.1 covered by the static Plugin fixture/REGISTRY_PACKAGE_TYPES. installDependency() then
  // downloads and sha256-verifies a real file for that version regardless of where the version
  // metadata came from, so mocking just the registry JSON here wouldn't remove the live-network
  // dependency, only relocate it - this stays a genuine end-to-end integration test.
  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  await manager.sync();
  await manager.install(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);
  const pkgDeps = await manager.installDependency(PLUGIN_PACKAGE.slug, '1.3.4', PROJECT_PATH);
  expect(omitDownloads(pkgDeps)).toEqual(omitDownloads(PROJECT_DEPS));

  // Adding the same dependency again is idempotent success, not an error - the requested end
  // state (dependency present at this version) already holds.
  const pkgDepsAgain = await manager.installDependency(PLUGIN_PACKAGE.slug, '1.3.4', PROJECT_PATH);
  expect(omitDownloads(pkgDepsAgain)).toEqual(omitDownloads(PROJECT_DEPS));

  const pkgNoDeps = await manager.uninstallDependency(PLUGIN_PACKAGE.slug, '1.3.4', PROJECT_PATH);
  expect(omitDownloads(pkgNoDeps)).toEqual(omitDownloads(PROJECT_NO_DEPS));

  // Removing a dependency that's already gone is likewise idempotent success, mirroring
  // installDependency() above, rather than throwing "not a dependency".
  const pkgNoDepsAgain = await manager.uninstallDependency(PLUGIN_PACKAGE.slug, '1.3.4', PROJECT_PATH);
  expect(omitDownloads(pkgNoDepsAgain)).toEqual(omitDownloads(PROJECT_NO_DEPS));
});

test('createQuestions returns the org/package/version questions needed before createVersionQuestions', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const questions = manager.createQuestions();
  expect(questions.map(q => q.name)).toEqual(['org', 'package', 'version']);
});

test('createVersionQuestions returns type-appropriate choices and org/package-derived defaults', () => {
  const pluginManager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const pluginQuestions = pluginManager.createVersionQuestions('test-org', 'test-plugin');
  const pluginUrlQuestion = pluginQuestions.find(q => q.name === 'url');
  expect(pluginUrlQuestion?.default).toEqual('https://github.com/test-org/test-plugin');
  const pluginTypeQuestion = pluginQuestions.find(q => q.name === 'type');
  expect(pluginTypeQuestion?.choices?.length).toBeGreaterThan(0);

  const presetManager = new ManagerLocal(RegistryType.Presets, CONFIG);
  const presetQuestions = presetManager.createVersionQuestions('test-org', 'test-preset');
  const presetTypeQuestion = presetQuestions.find(q => q.name === 'type');
  // Preset and Plugin types are different enums - a Presets manager must offer preset-specific
  // choices, not fall through to the Plugins default.
  expect(presetTypeQuestion?.choices).not.toEqual(pluginTypeQuestion?.choices);
});

test('Create save defaults files to an empty array and, for Presets/Projects, plugins to an empty object', () => {
  const presetManager = new ManagerLocal(RegistryType.Presets, CONFIG);
  const dirTarget: string = path.join(APP_DIR, 'create', 'test-org', 'test-preset-defaults');
  // Deliberately omit `files`/`plugins` entirely, as a CLI assembling answers from
  // createQuestions()/createVersionQuestions() would - createSave() must fill both in rather
  // than requiring every caller to remember this.
  const pkgVersion = { ...PRESET } as Partial<PackageVersion> as PackageVersion;
  delete (pkgVersion as any).files;
  delete (pkgVersion as any).plugins;

  const filePath: string = presetManager.createSave('test-org/test-preset-defaults', pkgVersion, dirTarget);

  const saved = fileReadJson(filePath);
  expect(saved.files).toEqual([]);
  expect(saved.plugins).toEqual({});
});

test('Create save persists an incomplete package without throwing', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const pkgVersion: PackageVersion = { ...PLUGIN, files: [] };
  const dirTarget: string = path.join(APP_DIR, 'create', 'test-org', 'test-plugin');

  const filePath: string = manager.createSave('test-org/test-plugin', pkgVersion, dirTarget);

  expect(filePath).toEqual(path.join(dirTarget, 'index.json'));
  expect(fileExists(filePath)).toEqual(true);
  const saved = fileReadJson(filePath);
  expect(saved.files).toEqual([]);
  expect(saved.name).toEqual(PLUGIN.name);
});

test('Create save defaults to index.json in the given directory root', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const pkgVersion: PackageVersion = { ...PLUGIN, files: [] };
  const dirTarget: string = path.join(APP_DIR, 'create', 'no-nested-version');

  const filePath: string = manager.createSave('test-org/no-nested-version', pkgVersion, dirTarget);

  expect(filePath).toEqual(path.join(dirTarget, 'index.json'));
  expect(fileExists(filePath)).toEqual(true);
});

test('Create save throws for invalid package slug', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const pkgVersion: PackageVersion = { ...PLUGIN, files: [] };
  expect(() => manager.createSave('Invalid Slug', pkgVersion, path.join(APP_DIR, 'create', 'invalid'))).toThrow(
    'Invalid package slug',
  );
});

test('Clone package from GitHub template', async () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  const dirTarget: string = await manager.clone('template-org/template-plugin', 'octocat/Hello-World');
  expect(dirExists(dirTarget)).toEqual(true);
  expect(dirEmpty(dirTarget)).toEqual(false);
});

test('Clone throws when target directory already exists', async () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await expect(manager.clone('template-org/template-plugin', 'octocat/Hello-World')).rejects.toThrow('already exists');
});

test('Clone throws for invalid package slug', async () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await expect(manager.clone('Invalid Slug', 'octocat/Hello-World')).rejects.toThrow('Invalid package slug');
});

test('Clone throws for invalid template repo', async () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await expect(manager.clone('template-org/template-plugin-2', 'not a repo')).rejects.toThrow('Invalid template repo');
});

test('Clone throws for nonexistent template repo', async () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  await expect(
    manager.clone('template-org/template-plugin-3', 'open-audio-stack/this-repo-does-not-exist-xyz123'),
  ).rejects.toThrow('not found on GitHub');
});

test('Open throws for a package not found in the registry', () => {
  const manager = new ManagerLocal(RegistryType.Plugins, CONFIG);
  expect(() => manager.open('nonexistent-org/nonexistent-plugin')).toThrow('not found');
});

test('Open throws for a package version not found in the registry', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  await manager.sync();
  expect(() => manager.open(PROJECT_PACKAGE.slug, '99.99.99')).toThrow('version 99.99.99 not found');
});

test('Open throws for a package that is not installed', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  await manager.sync();
  // Earlier tests in this file install PROJECT_PACKAGE and don't always uninstall it
  // afterward (they're only exercising dependency install/uninstall) - don't assume a fresh
  // not-installed state, ensure it here regardless of file execution order.
  if (manager.isPackageInstalled(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version)) {
    await manager.uninstall(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);
  }
  expect(() => manager.open(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version)).toThrow('not installed');
});

test('Open runs the compatible file and propagates errors instead of swallowing them', async () => {
  mockRegistrySync(REGISTRY_PACKAGE_TYPES);
  const manager = new ManagerLocal(RegistryType.Projects, CONFIG);
  await manager.sync();
  await manager.install(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);

  const fileOpenSpy = vi.spyOn(fsHelpers, 'fileOpen').mockReturnValue(undefined as any);
  expect(manager.open(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version)).toEqual(true);
  expect(fileOpenSpy).toHaveBeenCalled();

  // Regression check for the swallowed-error bug: open() must throw the underlying failure
  // rather than catching it and returning false.
  fileOpenSpy.mockImplementation(() => {
    throw new Error('boom');
  });
  expect(() => manager.open(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version)).toThrow('boom');

  fileOpenSpy.mockRestore();
  await manager.uninstall(PROJECT_PACKAGE.slug, PROJECT_PACKAGE.version);
});
