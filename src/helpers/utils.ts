import * as semver from 'semver';
import slugify from 'slugify';

let DEBUG = false;
const URLSAFE_REGEX: RegExp = /[^\w\s$*_+~.()'"!\-:@/]+/g;

export function inputGetParts(input: string): string[] {
  return input.split('@');
}

export function log(...args: any) {
  if (DEBUG) console.log(...args);
}

export function logEnable() {
  return (DEBUG = true);
}

export function logDisable() {
  return (DEBUG = false);
}

export function pathGetDirectory(path: string, sep: string = '/') {
  return path.substring(0, path.lastIndexOf(sep));
}

export function pathGetExt(path: string, sep: string = '.') {
  return path.substring(path.lastIndexOf(sep) + 1);
}

// Extension of a URL's last path segment only (no hostname, query string or fragment).
// Returns '' when there is none.
export function urlGetExt(url: string): string {
  let pathname: string = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    /* not an absolute URL */
  }
  const name: string = pathname.substring(pathname.lastIndexOf('/') + 1);
  const dot: number = name.lastIndexOf('.');
  return dot > 0 ? name.substring(dot + 1) : '';
}

// Formats whose extension has two parts. Checked before the last extension alone.
const COMPOUND_EXTENSIONS: string[] = ['tar.gz', 'tar.xz', 'tar.bz2'];

// File format of a URL's last path segment, lowercased: a two-part extension such as `tar.gz`
// when the name ends with one, otherwise the last extension. Returns '' when there is none.
export function urlGetFormat(url: string): string {
  const ext: string = urlGetExt(url).toLowerCase();
  if (!ext) return '';
  let pathname: string = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    /* not an absolute URL */
  }
  const name: string = pathname.substring(pathname.lastIndexOf('/') + 1).toLowerCase();
  return COMPOUND_EXTENSIONS.find(compound => name.endsWith(`.${compound}`)) || ext;
}

export function pathGetFilename(path: string, sep: string = '/') {
  return path.substring(path.lastIndexOf(sep) + 1);
}

export function pathGetSlug(path: string, sep: string = '/') {
  const parts: string[] = path.split(sep);
  const index: number = parts.findIndex(part => semver.valid(part));
  return parts[index - 2] + '/' + parts[index - 1];
}

export function pathGetVersion(path: string, sep: string = '/') {
  const parts: string[] = path.split(sep);
  const index: number = parts.findIndex(part => semver.valid(part));
  return parts[index];
}

export function toSlug(val: string): string {
  return slugify(val, { lower: true, remove: URLSAFE_REGEX });
}

// One path segment of a slug: lowercase alphanumerics plus ".", "_" and "-" internally. Strict
// allow-list on purpose - slugs are joined into filesystem paths and glob patterns (install,
// uninstall, isPackageInstalled), so ".." / "*" / "(" etc. must never be accepted.
const SLUG_SEGMENT_REGEX: RegExp = /^[a-z0-9](?:[a-z0-9._-]{0,98}[a-z0-9])?$/;

export function isValidSlug(slug: string): boolean {
  if (typeof slug !== 'string') return false;
  // Must be exactly "org/package".
  const parts: string[] = slug.split('/');
  if (parts.length !== 2) return false;
  return parts.every(part => SLUG_SEGMENT_REGEX.test(part) && !part.includes('..'));
}

export function isValidVersion(version: string): boolean {
  return semver.valid(version) !== null;
}

// Matches a GitHub "owner/repo" slug, e.g. as used by clone() to identify a template repo to
// download. Deliberately stricter than GitHub's own username rules (which allow leading/
// trailing/consecutive hyphens in some legacy cases) since this value is used to build a
// download URL - reject anything ambiguous rather than pass it through.
export function isValidGithubRepo(repo: string): boolean {
  return /^[\w.-]+\/[\w.-]+$/.test(repo);
}
