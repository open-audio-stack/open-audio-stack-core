import { execFile } from 'child_process';
import { closeSync, openSync, readSync, readdirSync, statSync } from 'fs';
import path from 'path';

// Detects system libraries that a downloaded plugin needs but the host does not have, using only
// the plugin's own binaries - no extra registry metadata. Currently Linux (ELF) only: Windows and
// macOS plugins rarely depend on libraries the OS does not ship, and have no equivalent of the
// "which package provides this" problem. Libraries a plugin loads at runtime with dlopen() do not
// appear in the binary's headers and cannot be detected this way.

// Always provided by the C library or kernel; never reported as missing.
const IGNORED_LIBRARIES = /^(ld-linux.*|linux-vdso.*|ld64\.so.*)$/;

// Names of files which may be ELF binaries: shared objects, plugin bundles and extensionless executables.
const ELF_CANDIDATE = /(\.so(\.\d+)*|\.clap)$/i;

function readBytes(fd: number, position: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  readSync(fd, buffer, 0, length, position);
  return buffer;
}

// Returns the shared libraries listed in an ELF file's dynamic section (DT_NEEDED).
// Returns an empty list for anything which is not a little-endian ELF file.
export function elfLibraries(filePath: string): string[] {
  let fd: number | undefined;
  try {
    fd = openSync(filePath, 'r');
    const header = readBytes(fd, 0, 64);
    if (header.readUInt32BE(0) !== 0x7f454c46 || header[5] !== 1) return [];
    const is64 = header[4] === 2;
    if (header[4] !== 1 && !is64) return [];
    const shoff = is64 ? Number(header.readBigUInt64LE(0x28)) : header.readUInt32LE(0x20);
    const shentsize = header.readUInt16LE(is64 ? 0x3a : 0x2e);
    const shnum = header.readUInt16LE(is64 ? 0x3c : 0x30);
    if (!shoff || !shnum) return [];
    const table = readBytes(fd, shoff, shentsize * shnum);
    const section = (index: number) => {
      const o = index * shentsize;
      return is64
        ? {
            type: table.readUInt32LE(o + 4),
            offset: Number(table.readBigUInt64LE(o + 24)),
            size: Number(table.readBigUInt64LE(o + 32)),
            link: table.readUInt32LE(o + 40),
          }
        : {
            type: table.readUInt32LE(o + 4),
            offset: table.readUInt32LE(o + 16),
            size: table.readUInt32LE(o + 20),
            link: table.readUInt32LE(o + 24),
          };
    };
    const libraries: string[] = [];
    for (let i = 0; i < shnum; i++) {
      const dynamic = section(i);
      if (dynamic.type !== 6) continue; // SHT_DYNAMIC
      const strings = section(dynamic.link);
      const names = readBytes(fd, strings.offset, strings.size);
      const entries = readBytes(fd, dynamic.offset, dynamic.size);
      const step = is64 ? 16 : 8;
      for (let o = 0; o + step <= entries.length; o += step) {
        const tag = is64 ? Number(entries.readBigInt64LE(o)) : entries.readInt32LE(o);
        if (tag === 0) break; // DT_NULL
        if (tag !== 1) continue; // DT_NEEDED
        const nameOffset = is64 ? Number(entries.readBigUInt64LE(o + 8)) : entries.readUInt32LE(o + 4);
        const end = names.indexOf(0, nameOffset);
        libraries.push(names.toString('utf8', nameOffset, end === -1 ? names.length : end));
      }
    }
    return libraries;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Lists the library names the host's dynamic linker knows about, or undefined when it cannot be
// determined (no ldconfig, or a distro without a standard library cache such as NixOS) - callers
// should then skip the check rather than report every library as missing.
export function hostLibraries(): Promise<Set<string> | undefined> {
  const attempt = (cmd: string) =>
    new Promise<string | undefined>(resolve => {
      execFile(cmd, ['-p'], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolve(error ? undefined : stdout));
    });
  return (async () => {
    const output = (await attempt('ldconfig')) ?? (await attempt('/sbin/ldconfig'));
    if (!output) return undefined;
    const libraries = new Set<string>();
    for (const line of output.split('\n')) {
      const match = line.match(/^\s*(\S+)\s+\(/);
      if (match) libraries.add(match[1]);
    }
    return libraries.size ? libraries : undefined;
  })();
}

// Pure comparison, separated out so it can be tested without a Linux host.
// Returns a map of missing library name to the (relative) files which need it.
export function librariesMissing(
  needed: Record<string, string[]>,
  host: Set<string>,
  bundled: Set<string> = new Set(),
): Record<string, string[]> {
  const missing: Record<string, string[]> = {};
  for (const file in needed) {
    for (const library of needed[file]) {
      if (IGNORED_LIBRARIES.test(library) || host.has(library) || bundled.has(library)) continue;
      (missing[library] = missing[library] || []).push(file);
    }
  }
  return missing;
}

function filesWalk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) filesWalk(entryPath, found);
    else if (entry.isFile()) found.push(entryPath);
  }
  return found;
}

// Checks every ELF binary inside an extracted directory against the libraries installed on this
// machine. Libraries shipped inside the same directory count as available. Returns the sorted
// names of missing libraries, or an empty list if none are missing or the check could not run.
export async function dirMissingLibraries(dir: string): Promise<string[]> {
  if (process.platform !== 'linux') return [];
  const host = await hostLibraries();
  if (!host) return [];
  const files = filesWalk(dir);
  const bundled = new Set(files.map(file => path.basename(file)));
  const needed: Record<string, string[]> = {};
  for (const file of files) {
    const name = path.basename(file);
    if (!ELF_CANDIDATE.test(name) && path.extname(name) !== '') continue;
    // Skip large data files cheaply; plugin binaries are rarely this big.
    if (statSync(file).size > 1024 * 1024 * 1024) continue;
    const libraries = elfLibraries(file);
    if (libraries.length) needed[path.relative(dir, file)] = libraries;
  }
  return Object.keys(librariesMissing(needed, host, bundled)).sort();
}
