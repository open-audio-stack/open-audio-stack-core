import path from 'path';
import { expect, test } from 'vitest';
import { ManagerLocal } from '../../src/classes/ManagerLocal';
import { Package } from '../../src/classes/Package';
import { zipCreate } from '../../src/helpers/archive';
import { dirCreate, dirDelete, dirExists, fileCreate, fileHash } from '../../src/helpers/fs';
import { getSystem } from '../../src/helpers/utilsLocal';
import { Architecture } from '../../src/types/Architecture';
import { FileType } from '../../src/types/FileType';
import { PluginFormat } from '../../src/types/PluginFormat';
import { PluginType } from '../../src/types/PluginType';
import { RegistryType } from '../../src/types/Registry';
import { PLUGIN } from '../data/Plugin';

const APP_DIR = path.join('test', 'bundles-app');
const PLUGINS = path.join(APP_DIR, 'installed');
const SLUG = 'test-org/test-synth';

test.each([PLUGIN.type, PluginType.Sampler])('LV2 and Audio Unit install and uninstall (%s)', async type => {
  dirDelete(APP_DIR);
  const source = path.join(APP_DIR, 'source');
  dirCreate(path.join(source, 'synth.lv2'));
  fileCreate(path.join(source, 'synth.lv2', 'manifest.ttl'), '');
  dirCreate(path.join(source, 'synth.component', 'Contents'));
  fileCreate(path.join(source, 'synth.component', 'Contents', 'Info.plist'), '');

  const manager = new ManagerLocal(RegistryType.Plugins, { appDir: APP_DIR, pluginsDir: PLUGINS });
  const pkg = new Package(SLUG);
  for (const version of ['1.0.0', '2.0.0']) {
    const downloads = path.join(APP_DIR, 'downloads', RegistryType.Plugins, SLUG, version);
    dirCreate(downloads);
    const zipPath = path.join(downloads, 'synth.zip');
    zipCreate(`${source}/*`, zipPath);
    pkg.addVersion(version, {
      ...PLUGIN,
      type,
      files: [
        {
          architectures: [Architecture.X64, Architecture.Arm64],
          contains: [PluginFormat.LADSPAVersion2, PluginFormat.AudioUnits],
          sha256: await fileHash(zipPath),
          size: 1000,
          systems: [{ type: getSystem() }],
          type: FileType.Archive,
          url: 'https://example.com/synth.zip',
        },
      ],
    });
  }
  manager.addPackage(pkg);

  const lv2 = path.join(PLUGINS, 'Lv2', 'synth.lv2');
  const component = path.join(PLUGINS, 'Components', 'synth.component');
  await manager.install(SLUG, '1.0.0');
  expect(dirExists(lv2) && dirExists(component)).toEqual(true);
  expect(manager.isPackageInstalled(SLUG, '1.0.0')).toEqual(true);
  manager.scan();
  expect(manager.getPackage(SLUG)?.getVersion('1.0.0')?.installed).toEqual(true);

  // The newer version takes over the bundles, so the older one is no longer installed.
  await manager.install(SLUG, '2.0.0');
  expect(manager.isPackageInstalled(SLUG, '1.0.0')).toEqual(false);

  await manager.uninstall(SLUG, '2.0.0');
  expect(dirExists(lv2) || dirExists(component)).toEqual(false);
});
