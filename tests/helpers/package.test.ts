import { expect, test } from 'vitest';
import {
  packageCompatibleFiles,
  packageDownloadsTotal,
  packageIsVerified,
  packageRecommendations,
  packageVersionLatest,
  PackageVersionValidator,
} from '../../src/helpers/package.js';
import { PLUGIN, PLUGIN_PACKAGE_MULTIPLE } from '../data/Plugin';
import { PackageVersion } from '../../src/types/Package';
import { Architecture } from '../../src/types/Architecture.js';
import { SystemType } from '../../src/types/SystemType.js';
import { FileFormat } from '../../src/types/FileFormat.js';

test('Package version latest', () => {
  expect(packageVersionLatest(PLUGIN_PACKAGE_MULTIPLE)).toEqual('1.3.2');
});

test('Package downloads total sums across files', () => {
  const pluginWithDownloads: PackageVersion = {
    ...PLUGIN,
    files: PLUGIN.files.map((file, index) => ({ ...file, downloads: index === 0 ? undefined : (index + 1) * 10 })),
  };
  // files[0].downloads left undefined - missing/not-yet-fetched data must count as 0, not NaN.
  expect(packageDownloadsTotal(pluginWithDownloads)).toEqual(20 + 30 + 40 + 50);
});

test('Package downloads total is zero when no files have downloads', () => {
  expect(packageDownloadsTotal(PLUGIN)).toEqual(0);
});

test('Package recommendations pass', () => {
  expect(packageRecommendations(PLUGIN)).toEqual([
    {
      field: 'url',
      rec: 'requires mounting step, consider .pkg instead',
    },
  ]);
});

test('Package recommendations fail', () => {
  const PLUGIN_BAD: PackageVersion = structuredClone(PLUGIN);
  PLUGIN_BAD.url = 'http://www.github.com';
  expect(packageRecommendations(PLUGIN_BAD)).toEqual([
    {
      field: 'url',
      rec: 'should use https url',
    },
    {
      field: 'url',
      rec: 'requires mounting step, consider .pkg instead',
    },
  ]);
});

test('Package validate pass', () => {
  expect(PackageVersionValidator.safeParse(PLUGIN).success).toEqual(true);
});

test('Package validate missing field', () => {
  const PLUGIN_BAD: PackageVersion = structuredClone(PLUGIN);
  // @ts-expect-error this is intentionally bad data.
  delete PLUGIN_BAD['image'];
  expect(PackageVersionValidator.safeParse(PLUGIN_BAD).error?.issues).toEqual([
    {
      code: 'invalid_type',
      expected: 'string',
      message: 'Invalid input: expected string, received undefined',
      path: ['image'],
    },
  ]);
});

test('Package validate invalid type', () => {
  const PLUGIN_BAD: PackageVersion = structuredClone(PLUGIN);
  // @ts-expect-error this is intentionally bad data.
  PLUGIN_BAD['image'] = 123;
  expect(PackageVersionValidator.safeParse(PLUGIN_BAD).error?.issues).toEqual([
    {
      code: 'invalid_type',
      expected: 'string',
      message: 'Invalid input: expected string, received number',
      path: ['image'],
    },
  ]);
});

test('Package recommendations does not flag mixed-case extensions as unsupported', () => {
  const PLUGIN_MIXED_CASE: PackageVersion = structuredClone(PLUGIN);
  PLUGIN_MIXED_CASE.files = [
    {
      ...PLUGIN.files[0],
      url: 'https://github.com/surge-synthesizer/releases-xt/releases/download/1.3.1/surge-xt-linux-x64-1.3.1.AppImage',
    },
  ];
  const recs = packageRecommendations(PLUGIN_MIXED_CASE);
  expect(recs).not.toContainEqual({ field: 'url', rec: 'not a supported format' });
  expect(recs).toContainEqual({
    field: 'url',
    rec: 'requires manual installation steps, consider .deb and .rpm instead',
  });
});

test('Package recommendations does not flag .tar.xz archives as unsupported', () => {
  const PLUGIN_TAR_XZ: PackageVersion = structuredClone(PLUGIN);
  PLUGIN_TAR_XZ.files = [
    {
      ...PLUGIN.files[0],
      url: 'https://github.com/brummer10/NeuralRack/releases/download/v0.4.1/NeuralRack-v0.4.1-linux-x86_64.tar.xz',
    },
  ];
  const recs = packageRecommendations(PLUGIN_TAR_XZ);
  expect(recs).not.toContainEqual({ field: 'url', rec: 'not a supported format' });
});

test('Package compatible files excludes formats regardless of extension case', () => {
  const mixedCasePackage: PackageVersion = {
    ...PLUGIN,
    files: [
      { ...PLUGIN.files[0] },
      {
        ...PLUGIN.files[1],
        url: 'https://github.com/surge-synthesizer/releases-xt/releases/download/1.3.1/surge-xt-x86_64-1.3.1.RPM',
      },
    ],
  };
  const result = packageCompatibleFiles(
    mixedCasePackage,
    [Architecture.X64],
    [SystemType.Linux],
    [FileFormat.RedHatPackage],
  );
  expect(result).toHaveLength(1);
  expect(result[0].url).toContain('.deb');
});

test('Package compatible files returns empty when only unsupported formats exist', () => {
  const rpmOnlyPackage: PackageVersion = {
    ...PLUGIN,
    files: [PLUGIN.files[1]], // Only the RPM file
  };
  const excludedResult = packageCompatibleFiles(
    rpmOnlyPackage,
    [Architecture.X64],
    [SystemType.Linux],
    [FileFormat.RedHatPackage],
  );
  expect(excludedResult).toHaveLength(0);
});

test('Package is verified when every file url matches the org', () => {
  expect(packageIsVerified('surge-synthesizer/surge', PLUGIN)).toEqual(true);
});

test('Package is not verified when any file url does not match the org', () => {
  const pluginWithForeignFile: PackageVersion = {
    ...PLUGIN,
    files: [
      ...PLUGIN.files,
      {
        ...PLUGIN.files[0],
        url: 'https://github.com/someone-else/unrelated/releases/download/1.0.0/file.deb',
      },
    ],
  };
  expect(packageIsVerified('surge-synthesizer/surge', pluginWithForeignFile)).toEqual(false);
});

test('Package compatible files respects exclusions when alternatives exist', () => {
  const bothFormatsPackage: PackageVersion = {
    ...PLUGIN,
    files: [PLUGIN.files[0], PLUGIN.files[1]], // DEB and RPM files
  };
  const result = packageCompatibleFiles(
    bothFormatsPackage,
    [Architecture.X64],
    [SystemType.Linux],
    [FileFormat.RedHatPackage],
  );
  expect(result).toHaveLength(1);
  expect(result[0].url).toContain('.deb');
});

test('Package recommendations accept every tarball format', () => {
  for (const ext of ['tar.gz', 'tar.xz', 'tar.bz2', 'tgz', 'tar']) {
    const pkg: PackageVersion = structuredClone(PLUGIN);
    pkg.files = [{ ...PLUGIN.files[0], url: `https://github.com/org/repo/releases/download/1.0.0/plugin.${ext}` }];
    expect(packageRecommendations(pkg)).not.toContainEqual({ field: 'url', rec: 'not a supported format' });
  }
});

test('Package compatible files can exclude tarballs by their full format', () => {
  const pkg: PackageVersion = structuredClone(PLUGIN);
  pkg.files = [{ ...PLUGIN.files[0], url: 'https://github.com/org/repo/releases/download/1.0.0/plugin.tar.xz' }];
  const { architectures, systems } = pkg.files[0];
  const systemTypes = systems.map(system => system.type);
  expect(packageCompatibleFiles(pkg, architectures, systemTypes, [FileFormat.TarballXz])).toEqual([]);
  expect(packageCompatibleFiles(pkg, architectures, systemTypes, [FileFormat.Zip])).toHaveLength(1);
});
