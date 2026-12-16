import { afterAll, beforeAll, expect, test } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { dirMissingLibraries, elfLibraries, librariesMissing } from '../../src/helpers/dependencies';

// Builds a minimal little-endian 64-bit ELF file whose dynamic section lists the given libraries.
function elfBuild(libraries: string[]): Buffer {
  const names = Buffer.from('\0' + libraries.join('\0') + '\0');
  const offsets: number[] = [];
  let position = 1;
  for (const library of libraries) {
    offsets.push(position);
    position += library.length + 1;
  }
  const dynamic = Buffer.alloc((libraries.length + 1) * 16);
  offsets.forEach((offset, i) => {
    dynamic.writeBigInt64LE(1n, i * 16); // DT_NEEDED
    dynamic.writeBigUInt64LE(BigInt(offset), i * 16 + 8);
  });
  const dynamicOffset = 64;
  const namesOffset = dynamicOffset + dynamic.length;
  const sectionsOffset = namesOffset + names.length;
  const sections = Buffer.alloc(64 * 3); // null, dynamic (type 6, link 2), dynstr (type 3)
  sections.writeUInt32LE(6, 64 + 4);
  sections.writeBigUInt64LE(BigInt(dynamicOffset), 64 + 24);
  sections.writeBigUInt64LE(BigInt(dynamic.length), 64 + 32);
  sections.writeUInt32LE(2, 64 + 40);
  sections.writeUInt32LE(3, 128 + 4);
  sections.writeBigUInt64LE(BigInt(namesOffset), 128 + 24);
  sections.writeBigUInt64LE(BigInt(names.length), 128 + 32);
  const header = Buffer.alloc(64);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(header);
  header.writeBigUInt64LE(BigInt(sectionsOffset), 0x28);
  header.writeUInt16LE(64, 0x3a);
  header.writeUInt16LE(3, 0x3c);
  return Buffer.concat([header, dynamic, names, sections]);
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'oas-deps-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('Read libraries from an ELF file', () => {
  const file = path.join(dir, 'plugin.so');
  writeFileSync(file, elfBuild(['libfreetype.so.6', 'libc.so.6']));
  expect(elfLibraries(file)).toEqual(['libfreetype.so.6', 'libc.so.6']);
});

test('Ignore files which are not ELF', () => {
  const file = path.join(dir, 'readme.so');
  writeFileSync(file, 'not a binary');
  expect(elfLibraries(file)).toEqual([]);
  expect(elfLibraries(path.join(dir, 'does-not-exist.so'))).toEqual([]);
});

test('Find missing libraries', () => {
  const needed = {
    'a.so': ['libc.so.6', 'libfoo.so.1', 'ld-linux-x86-64.so.2'],
    'b.so': ['libfoo.so.1', 'libbar.so.2', 'libbundled.so.1'],
  };
  const host = new Set(['libc.so.6']);
  const bundled = new Set(['libbundled.so.1']);
  expect(librariesMissing(needed, host, bundled)).toEqual({
    'libfoo.so.1': ['a.so', 'b.so'],
    'libbar.so.2': ['b.so'],
  });
});

test('Directory check reports an impossible library on Linux only', async () => {
  const sub = path.join(dir, 'pkg');
  rmSync(sub, { recursive: true, force: true });
  const { mkdirSync } = await import('fs');
  mkdirSync(sub);
  writeFileSync(path.join(sub, 'plugin.so'), elfBuild(['libthis-library-does-not-exist-xyz.so.9']));
  const missing = await dirMissingLibraries(sub);
  if (process.platform === 'linux') expect(missing).toContain('libthis-library-does-not-exist-xyz.so.9');
  else expect(missing).toEqual([]);
});
