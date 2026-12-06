import { expect, test } from 'vitest';
import os from 'os';
import path from 'path';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'fs';
import { isValidSlug } from '../../src/helpers/utils';
import { packageIsVerified } from '../../src/helpers/package';
import { dirRead } from '../../src/helpers/fs';
import { guardStream } from '../../src/helpers/api';
import { downloadFilename } from '../../src/classes/ManagerLocal';

test('isValidSlug accepts normal slugs', () => {
  expect(isValidSlug('surge-synthesizer/surge')).toBe(true);
  expect(isValidSlug('u-he/diva')).toBe(true);
  expect(isValidSlug('org/my_plugin.v2')).toBe(true);
});

test('isValidSlug rejects traversal, wildcards and malformed slugs', () => {
  for (const slug of ['../..', 'a/..', '*/*', 'a/b/c', 'a', 'A/b', 'a/b*', 'a/(b)', '../a', 'a/.b', 'a/b..c', '']) {
    expect(isValidSlug(slug)).toBe(false);
  }
});

function pkgWithUrl(url: string): any {
  return { files: [{ url }] };
}

test('packageIsVerified compares whole hostname labels', () => {
  expect(packageIsVerified('u-he/foo', pkgWithUrl('https://u-he.com/foo.zip'))).toBe(true);
  expect(packageIsVerified('u-he/foo', pkgWithUrl('https://www.u-he.com/foo.zip'))).toBe(true);
  expect(packageIsVerified('u-he/foo', pkgWithUrl('https://u-he.github.io/foo.zip'))).toBe(true);
  expect(packageIsVerified('u-he/foo', pkgWithUrl('https://u-he.attacker.com/foo.zip'))).toBe(false);
  expect(packageIsVerified('u-he/foo', pkgWithUrl('http://u-he.com/foo.zip'))).toBe(false);
  expect(packageIsVerified('u-he/foo', pkgWithUrl('https://github.com/u-he-evil/foo.zip'))).toBe(false);
});

// Creating directory symlinks on Windows needs elevated rights/junctions, so only run elsewhere.
test.skipIf(process.platform === 'win32')('dirRead works when the base directory is a symlink', () => {
  const real = mkdtempSync(path.join(os.tmpdir(), 'oas-real-'));
  mkdirSync(path.join(real, 'a'));
  writeFileSync(path.join(real, 'a', 'f.txt'), 'x');
  const link = path.join(mkdtempSync(path.join(os.tmpdir(), 'oas-link-')), 'link');
  symlinkSync(real, link);
  expect(dirRead(path.join(link, '**', '*.txt')).length).toBe(1);
});

test('guardStream errors when the byte cap is exceeded', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array(10));
      c.close();
    },
  });
  await expect(new Response(guardStream(body, { maxBytes: 5 })).arrayBuffer()).rejects.toThrow(/exceeded/);
});

test('guardStream errors when the body stalls', async () => {
  const body = new ReadableStream<Uint8Array>({ start() {} });
  await expect(new Response(guardStream(body, { idleMs: 20 })).arrayBuffer()).rejects.toThrow(/stalled/);
});

test('downloadFilename strips query strings and unsafe characters', () => {
  expect(downloadFilename('https://example.com/a/My%20Plugin.zip?raw=1#x')).toBe('My_Plugin.zip');
  expect(downloadFilename('https://example.com/a/b.zip')).toBe('b.zip');
});
