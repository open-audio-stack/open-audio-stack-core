import os from 'os';
import path from 'path';
import * as tar from 'tar';
import { expect, test } from 'vitest';
import {
  archiveExtract,
  dirApp,
  dirCreate,
  dirContains,
  dirDelete,
  dirEmpty,
  dirExists,
  dirIs,
  dirMove,
  dirOpen,
  dirPackage,
  dirPlugins,
  dirPresets,
  dirProjects,
  dirRead,
  dirRename,
  dirTemplates,
  fileCreate,
  fileCreateFromStream,
  fileExists,
  fileHash,
  filesMove,
  fileReadString,
  isSafeArchiveEntryPath,
  // fileCreateJson,
  // fileDate,
  // fileDelete,
  // fileExec,
  // fileExists,
  // fileMove,
  // fileOpen,
  // fileRead,
  // fileReadJson,
  // fileReadString,
  // fileReadYaml,
  // fileSize,
  isAdmin,
  getPlatform,
} from '../../src/helpers/file.js';
import { PackageInterface } from '../../src/types/Package.js';
import { pluginFormatDir } from '../../src/types/PluginFormat.js';
import { apiText } from '../../src/helpers/api.js';

const DIR_APP: string = 'open-audio-stack';
const DIR_PATH: string = path.join('test', 'new-directory');
const DIR_PATH_GLOB: string = path.join('test', 'new-directory', '**', '*.txt');
const DIR_RENAME: string = path.join('test', 'new-directory-renamed');
const FILE_PATH: string = path.join('test', 'new-directory', 'file.txt');

test('Get directory app', () => {
  if (process.platform === 'win32') {
    expect(dirApp()).toEqual(path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), DIR_APP));
  } else if (process.platform === 'darwin') {
    expect(dirApp()).toEqual(`${os.homedir()}/Library/Preferences/${DIR_APP}`);
  } else {
    expect(dirApp()).toEqual(`${os.homedir()}/.local/share/${DIR_APP}`);
  }
});

test('Create new directory', () => {
  expect(dirCreate(DIR_PATH)).toEqual(DIR_PATH);
});

test('Create existing directory', () => {
  expect(dirCreate(DIR_PATH)).toEqual(false);
});

test('Directory contains', () => {
  expect(dirContains('test', DIR_PATH)).toEqual(true);
  expect(dirContains(dirApp(), DIR_PATH)).toEqual(false);
  // A sibling directory that merely shares a prefix must not count as contained.
  expect(dirContains(path.join('test', 'new'), path.join('test', 'new-directory'))).toEqual(false);
});

test('Archive entry path is safe', () => {
  const root = path.resolve('test', 'extract-root');
  expect(isSafeArchiveEntryPath('plugin.vst3', root)).toEqual(true);
  expect(isSafeArchiveEntryPath(path.join('nested', 'plugin.vst3'), root)).toEqual(true);
});

test('Archive entry path escapes extraction directory', () => {
  const root = path.resolve('test', 'extract-root');
  expect(isSafeArchiveEntryPath(path.join('..', '..', 'etc', 'passwd'), root)).toEqual(false);
  expect(isSafeArchiveEntryPath(path.resolve('/etc/passwd'), root)).toEqual(false);
});

test('Archive extract creates missing tar target directory', async () => {
  // Regression test for https://github.com/open-audio-stack/open-audio-stack-core/issues/85 -
  // node-tar requires cwd to already exist, unlike AdmZip/7zip-min which create it themselves.
  const sourceDir: string = path.join('test', 'tar-source');
  const archivePath: string = path.join('test', 'archive.tgz');
  const extractDir: string = path.join('test', 'nested', 'missing', 'target');
  dirCreate(sourceDir);
  fileCreate(path.join(sourceDir, 'plugin.vst3'), 'plugin contents');
  await tar.create({ file: archivePath, cwd: sourceDir }, ['plugin.vst3']);

  expect(dirExists(extractDir)).toEqual(false);
  await archiveExtract(archivePath, extractDir);
  expect(fileReadString(path.join(extractDir, 'plugin.vst3'))).toEqual('plugin contents');

  dirDelete(sourceDir);
  dirDelete(path.join('test', 'nested'));
});

test('Files move installs Linux VST3 bundle without Info.plist', () => {
  // Regression test for https://github.com/open-audio-stack/open-audio-stack-core/issues/82 -
  // Linux (and some Windows) VST3 bundles are directories without a macOS Info.plist, so they
  // must still be recognized and moved atomically rather than having their nested .so file
  // extracted independently.
  const sourceDir: string = path.join('test', 'vst3-source');
  const targetDir: string = path.join('test', 'vst3-target');
  const bundleDir: string = path.join(sourceDir, 'Dexed.vst3', 'Contents', 'x86_64-linux');
  dirCreate(bundleDir);
  fileCreate(path.join(bundleDir, 'Dexed.so'), 'fake shared library');

  filesMove(sourceDir, targetDir, path.join('asb2m10', 'dexed', '1.0.1'), pluginFormatDir);

  const installedSo: string = path.join(
    targetDir,
    'VST3',
    'asb2m10',
    'dexed',
    '1.0.1',
    'Dexed.vst3',
    'Contents',
    'x86_64-linux',
    'Dexed.so',
  );
  expect(fileExists(installedSo)).toEqual(true);

  dirDelete(sourceDir);
  dirDelete(targetDir);
});

test('Directory is empty', () => {
  expect(dirEmpty(DIR_PATH)).toEqual(true);
});

test('Directory exists', () => {
  expect(dirExists(DIR_PATH)).toEqual(true);
});

test('File create from stream', async () => {
  const streamPath: string = path.join(DIR_PATH, 'stream.bin');
  const body = new Response('streamed contents').body as ReadableStream<Uint8Array>;
  await fileCreateFromStream(streamPath, body);
  expect(fileReadString(streamPath)).toEqual('streamed contents');
  expect(fileExists(`${streamPath}.part`)).toEqual(false);
});

test('File create from stream leaves nothing behind if the stream fails part way through', async () => {
  const streamPath: string = path.join(DIR_PATH, 'stream-failed.bin');
  const body: ReadableStream<Uint8Array> = new ReadableStream({
    start(controller: ReadableStreamDefaultController<Uint8Array>) {
      controller.enqueue(new TextEncoder().encode('half a download'));
      controller.error(new Error('terminated'));
    },
  });
  await expect(fileCreateFromStream(streamPath, body)).rejects.toThrow('terminated');
  expect(fileExists(streamPath)).toEqual(false);
  expect(fileExists(`${streamPath}.part`)).toEqual(false);
});

test('Directory is', () => {
  fileCreate(FILE_PATH, 'file contents');
  expect(dirIs(DIR_PATH)).toEqual(true);
  expect(dirIs(FILE_PATH)).toEqual(false);
});

test('Directory move', () => {
  expect(dirMove(DIR_PATH, DIR_RENAME)).toBeUndefined();
  expect(dirMove(DIR_RENAME, DIR_PATH)).toBeUndefined();
});

test('Directory open', () => {
  expect(dirOpen(DIR_PATH)).toEqual(Buffer.from(''));
});

test('Directory package', () => {
  const PACKAGE: PackageInterface = {
    slug: 'surge-synthesizer/surge',
    version: '1.3.1',
    versions: {},
  };
  if (process.platform === 'win32') {
    expect(dirPackage(PACKAGE)).toEqual('surge-synthesizer\\surge\\1.3.1');
  } else {
    expect(dirPackage(PACKAGE)).toEqual('surge-synthesizer/surge/1.3.1');
  }
});

test('Directory plugins', () => {
  if (process.platform === 'win32') {
    expect(dirPlugins()).toEqual(process.env['CommonProgramFiles'] || 'C:\\Program Files\\Common Files');
  } else if (process.platform === 'darwin') {
    expect(dirPlugins()).toEqual(`${os.homedir()}/Library/Audio/Plug-ins`);
  } else {
    expect(dirPlugins()).toEqual(`${os.homedir()}/usr/local/lib`);
  }
});

test('Directory presets', () => {
  if (process.platform === 'win32') {
    expect(dirPresets()).toEqual(`${os.homedir()}\\Documents\\VST3 Presets`);
  } else if (process.platform === 'darwin') {
    expect(dirPresets()).toEqual(`${os.homedir()}/Library/Audio/Presets`);
  } else {
    expect(dirPresets()).toEqual(`${os.homedir()}/.vst3/presets`);
  }
});

test('Directory projects', () => {
  if (process.platform === 'win32') {
    expect(dirProjects()).toEqual(`${os.homedir()}\\Documents\\Audio`);
  } else if (process.platform === 'darwin') {
    expect(dirProjects()).toEqual(`${os.homedir()}/Documents/Audio`);
  } else {
    expect(dirProjects()).toEqual(`${os.homedir()}/Documents/Audio`);
  }
});

test('Directory templates', () => {
  if (process.platform === 'win32') {
    expect(dirTemplates()).toEqual(`${os.homedir()}\\Documents\\Audio Templates`);
  } else {
    expect(dirTemplates()).toEqual(`${os.homedir()}/Documents/Audio Templates`);
  }
});

test('Read directory', () => {
  expect(dirRead(DIR_PATH)).toEqual([DIR_PATH]);
});

test('Read directory glob', () => {
  expect(dirRead(DIR_PATH_GLOB)).toEqual([FILE_PATH]);
});

test('Create file', () => {
  expect(fileCreate(FILE_PATH, 'file contents')).toBeUndefined();
});

test('Rename directory', () => {
  expect(dirRename(DIR_PATH, DIR_RENAME)).toBeUndefined();
});

test('Delete existing directory', () => {
  expect(dirDelete(DIR_RENAME)).toBeUndefined();
});

test('Delete missing directory', () => {
  expect(dirDelete(DIR_RENAME)).toEqual(false);
});

test('File hash', async () => {
  // Hashing a file which has been checked out from git source will produce inconsistent hashes.
  // git checkout converts file line endings based on the system running.
  // Using a file downloaded outside of git will avoide this issue.
  const fileData: string = await apiText(
    'https://github.com/open-audio-stack/open-audio-stack-core/raw/refs/heads/main/LICENSE',
  );
  fileCreate('test/fileHash', fileData);
  expect(await fileHash('test/fileHash')).toEqual('a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499');
});

test('Get platform', () => {
  let currentPlatform: string = 'linux';
  if (process.platform === 'win32') {
    currentPlatform = 'win';
  } else if (process.platform === 'darwin') {
    currentPlatform = 'mac';
  }
  expect(getPlatform()).toEqual(currentPlatform);
});

test('Is Admin', () => {
  expect(isAdmin()).toEqual(process.platform === 'win32' ? true : false);
});
