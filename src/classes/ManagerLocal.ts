import path from 'path';
import { accessSync, constants, realpathSync } from 'fs';
import { Package } from './Package.js';
import { PackageVersion } from '../types/Package.js';
import { Manager } from './Manager.js';
import { Architecture } from '../types/Architecture.js';
import { archiveExtract, filesMove } from '../helpers/archive.js';
import {
  dirCreate,
  dirDelete,
  dirEmpty,
  dirExists,
  dirIs,
  dirMove,
  dirRead,
  dirContains,
  fileCreateFromStream,
  fileDelete,
  fileCreateJson,
  fileCreateYaml,
  fileExec,
  fileExists,
  fileHash,
  fileOpen,
  fileReadJson,
  fileReadYaml,
} from '../helpers/fs.js';
import { dirMissingLibraries } from '../helpers/dependencies.js';
import { fileInstall, isAdmin, runCliAsAdmin } from '../helpers/installer.js';
import { isValidGithubRepo, isValidSlug, isValidVersion, pathGetSlug, pathGetVersion } from '../helpers/utils.js';
import { commandExists, getArchitecture, getSystem, isTests } from '../helpers/utilsLocal.js';
import { apiStream, guardStream } from '../helpers/api.js';
import { CreateQuestion, createPackageQuestions, createPackageVersionQuestions } from '../helpers/createQuestions.js';
import { FileInterface } from '../types/File.js';
import { PluginFile } from '../types/Plugin.js';
import { FileType } from '../types/FileType.js';
import { RegistryType } from '../types/Registry.js';
import { InstallProgressCallback } from '../types/InstallProgress.js';
import { PluginFormat, pluginFormatDir } from '../types/PluginFormat.js';
import { ConfigInterface } from '../types/Config.js';
import { ConfigLocal } from './ConfigLocal.js';
import { packageCompatibleFiles, packageErrors, packageRecommendations } from '../helpers/package.js';
import { PresetInterface } from '../types/Preset.js';
import { presetFormatDir } from '../types/PresetFormat.js';
import { ProjectInterface } from '../types/Project.js';
import { projectFormatDir } from '../types/ProjectFormat.js';
import { FileFormat } from '../types/FileFormat.js';
import { PluginType } from '../types/PluginType.js';
import { SystemType } from '../types/SystemType.js';
import { packageLoadFile, packageSaveFile } from '../helpers/packageLocal.js';
import { dirPluginFormats, dirPlugins } from '../helpers/paths.js';
import { bundlesPaths, bundlesRead, bundlesReplace, bundlesWrite, FLAT_BUNDLE_EXTENSIONS } from '../helpers/bundles.js';

// Derive the cached download's filename from the URL path only (no query string/fragment, which
// would put "?" in the name - invalid on Windows - and hide the real extension from
// archiveExtract), percent-decoded and restricted to safe characters.
export function downloadFilename(url: string): string {
  let name: string;
  try {
    name = decodeURIComponent(path.posix.basename(new URL(url).pathname));
  } catch {
    name = path.basename(url.split(/[?#]/)[0]);
  }
  return name.replace(/[^\w.-]/g, '_') || 'download';
}

const PLUGIN_BINARY_FORMATS: string[] = [
  PluginFormat.AudioUnits,
  PluginFormat.AvidAudioExtension,
  PluginFormat.CleverAudioPlugin,
  PluginFormat.LADSPAVersion2,
  PluginFormat.VST3,
  PluginFormat.VSTLinux,
  PluginFormat.VSTMac,
  PluginFormat.VSTWin,
];

const isPluginBinary = (format: string) => PLUGIN_BINARY_FORMATS.includes(format);

export class ManagerLocal extends Manager {
  protected typeDir: string;
  protected unsupported: string[];

  constructor(type: RegistryType, config?: ConfigInterface) {
    super(type, config);
    this.config = new ConfigLocal(config);
    this.typeDir = this.config.get(`${type}Dir`) as string;
    this.unsupported = [];
  }

  protected isTypeDirWritable(): boolean {
    try {
      dirCreate(this.typeDir);
      accessSync(this.typeDir, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  // Standard per-format folders only apply to the default plugins directory - a directory chosen
  // by the user keeps every format inside it.
  protected usesStandardPluginDirs(): boolean {
    return this.type === RegistryType.Plugins && path.resolve(this.typeDir) === path.resolve(dirPlugins());
  }

  // Every folder which may hold installed packages. typeDir stays first so that packages installed
  // before per-format folders existed are still found.
  protected typeRoots(): string[] {
    if (!this.usesStandardPluginDirs()) return [this.typeDir];
    const system = getSystem();
    const formatRoots = [
      ...Object.values(dirPluginFormats(system)),
      ...Object.values(dirPluginFormats(system, true)),
    ].filter(dir => !dirContains(this.typeDir, dir));
    return [this.typeDir, ...new Set(formatRoots)];
  }

  // Glob below a root, skipping presets - on Linux they default to a folder inside ~/.vst3.
  protected findInRoot(root: string, ...segments: string[]): string[] {
    const found: string[] = dirRead(path.join(root, ...segments));
    const presetsDir = this.config.get('presetsDir') as string | undefined;
    if (root === this.typeDir || !presetsDir) return found;
    return found.filter(dir => !dirContains(presetsDir, dir));
  }

  // Glob for package folders (<org>/<package>/<version>) below a root. appsDir is the system's own
  // applications folder (e.g. /Applications), so walking all of it takes too long and could match
  // folders which other apps own - apps are only looked for where install() puts them.
  protected findPackageDirs(root: string, ...segments: string[]): string[] {
    const prefixes: string[][] = this.type === RegistryType.Apps ? [[], ['Installers']] : [['**']];
    return prefixes.flatMap(prefix => this.findInRoot(root, ...prefix, ...segments));
  }

  protected findDirs(...segments: string[]): string[] {
    return this.typeRoots().flatMap(root => this.findPackageDirs(root, ...segments));
  }

  isPackageInstalled(slug: string, version: string): boolean {
    const versionDirs: string[] = this.findDirs(slug, version);
    return versionDirs.length > 0;
  }

  // Desired Platform override (see specification.md "Platform and Architecture Detection") -
  // the runtime's auto-detected architecture doesn't always match what the user actually needs
  // (e.g. a native ARM64 manager running alongside a DAW under x64 emulation), so a configured
  // value always wins over auto-detection. Falls back to auto-detection if the configured value
  // isn't a recognized Architecture, rather than silently filtering out every package.
  getDesiredArchitecture(): Architecture {
    const configured = this.config.get('architecture') as Architecture | undefined;
    if (configured && Object.values(Architecture).includes(configured)) return configured;
    return getArchitecture();
  }

  getDesiredSystem(): SystemType {
    const configured = this.config.get('system') as SystemType | undefined;
    if (configured && Object.values(SystemType).includes(configured)) return configured;
    return getSystem();
  }

  async clone(slug: string, template: string) {
    this.log('clone', slug, template);
    if (!isValidSlug(slug)) throw new Error(`Invalid package slug: ${slug}`);
    if (!isValidGithubRepo(template)) throw new Error(`Invalid template repo: ${template}`);

    // "Package already installed" (per spec) doesn't apply to authoring a new package from a
    // template - there's no runtime install to check. The equivalent guard here is: don't
    // clobber a package that's already been scaffolded at the target directory.
    const dirTarget: string = path.join(this.config.get('templatesDir') as string, this.type, slug);
    if (dirExists(dirTarget)) throw new Error(`Package ${slug} already exists at ${dirTarget}`);

    // Download the template repo's default branch directly via GitHub's content-delivery
    // archive route - "HEAD" resolves to whatever the default branch is, the same trick tools
    // like degit use - rather than first resolving the branch name through the REST API
    // (api.github.com). That endpoint has a strict unauthenticated rate limit (60 requests/hour,
    // shared across a CI runner's IP pool), which a single clone() call has no business burning
    // just to look up a branch name; this route has no such limit.
    const templateUrl = `https://github.com/${template}/archive/HEAD.zip`;

    // Download to a template-scoped cache dir so repeat clones of the same template reuse it,
    // matching the download-caching pattern used by install().
    const dirDownloads: string = path.join(this.config.get('appDir') as string, 'downloads', 'templates', template);
    dirCreate(dirDownloads);
    const zipPath: string = path.join(dirDownloads, 'HEAD.zip');
    if (!fileExists(zipPath)) {
      let fileStream: ReadableStream<Uint8Array>;
      try {
        fileStream = await apiStream(templateUrl);
      } catch {
        throw new Error(`Template ${template} not found on GitHub`);
      }
      await fileCreateFromStream(zipPath, fileStream);
    }

    const dirExtract: string = path.join(this.config.get('appDir') as string, 'temp', 'templates', template);
    dirDelete(dirExtract);
    await archiveExtract(zipPath, dirExtract);

    // GitHub codeload zips always contain exactly one top-level folder (named "<repo>-<branch>"
    // for a branch/tag ref, or "<repo>-<short-sha>" for the "HEAD" ref used above) - found by
    // path rather than assumed by name, since the exact name isn't otherwise knowable here.
    const extractedDirs: string[] = dirRead(path.join(dirExtract, '*')).filter(dirIs);
    const dirSource: string = extractedDirs[0] || dirExtract;

    dirCreate(path.dirname(dirTarget));
    dirMove(dirSource, dirTarget);
    dirDelete(dirExtract);

    return dirTarget;
  }

  // Interactive prompting (previously driven by the `inquirer` package directly from this
  // method) doesn't belong in an isomorphic browser/server library - see review.md item 5. The
  // question metadata below is what a CLI needs to drive its own prompt library; createSave()
  // then persists whatever it collects. createQuestions() first, to obtain org/package (needed
  // to compute createVersionQuestions()'s own defaults), then createVersionQuestions(org, pkg).

  createQuestions(): CreateQuestion[] {
    return createPackageQuestions();
  }

  createVersionQuestions(org: string, pkg: string): CreateQuestion[] {
    return createPackageVersionQuestions(this.type, org, pkg);
  }

  // A freshly created package is expected to be incomplete - there is no built/published release
  // yet, so `files` (and, for Presets/Projects, `plugins`) default to empty rather than requiring
  // the caller to remember to set them - so, unlike Package.addVersion() which throws on any
  // validation error, this only logs errors/recommendations as a report and always persists - the
  // point of `create` is to scaffold the metadata file for a developer to fill in over time, not
  // to produce a fully valid, publishable package on the first pass.
  createSave(slug: string, pkgVersion: PackageVersion, dirPath?: string) {
    if (!isValidSlug(slug)) throw new Error(`Invalid package slug: ${slug}`);
    if (!pkgVersion.files) pkgVersion.files = [];
    if (this.type === RegistryType.Presets || this.type === RegistryType.Projects) {
      const pkgVersionWithPlugins = pkgVersion as PresetInterface | ProjectInterface;
      if (!pkgVersionWithPlugins.plugins) pkgVersionWithPlugins.plugins = {};
    }
    const errors = packageErrors(pkgVersion, this.type);
    const recs = packageRecommendations(pkgVersion);
    this.logReport(slug, errors, recs);

    const filePath: string = path.join(dirPath || '.', 'index.json');
    dirCreate(path.dirname(filePath));
    packageSaveFile(pkgVersion, filePath);
    return filePath;
  }

  scan(ext = 'json', installable = true) {
    // Reset on each call - a package that was unsupported on a previous scan may have since
    // been identified (e.g. after a sync()), and stale entries shouldn't linger.
    this.unsupported = [];

    // Walk every directory under typeDir (only the install layout for apps) rather than only globbing for existing index.$ext
    // files, so packages installed by another manager (or by hand, with no metadata file at
    // all) are still discovered instead of silently invisible to scan(). A directory is treated
    // as a package version directory purely by its basename being a valid semver version - the
    // same convention pathGetSlug()/pathGetVersion() already rely on - so this works regardless
    // of the format-specific subdirectory nesting used by install() (e.g. VST vs VST3, or no
    // format subdirectory at all for apps/presets/projects).
    const anyVersion: string[] = this.type === RegistryType.Apps ? ['*', '*', '*'] : [];
    const versionDirs = this.typeRoots().flatMap(root =>
      this.findPackageDirs(root, ...anyVersion)
        .filter(dirIs)
        .filter(dir => isValidVersion(path.basename(dir)))
        .map(versionDir => ({ root, versionDir })),
    );

    versionDirs.forEach(({ root, versionDir }) => {
      const subPath: string = versionDir.replace(`${root}${path.sep}`, '');
      const slug: string = pathGetSlug(subPath, path.sep);
      const version: string = pathGetVersion(subPath, path.sep);
      const filePath: string = path.join(versionDir, `index.${ext}`);

      try {
        if (fileExists(filePath)) {
          // Package Validation: check the file is structurally valid before trusting it, rather
          // than letting Package.addVersion() throw and abort the rest of the scan over one bad
          // package.
          const pkgJson =
            ext === 'yaml' ? (fileReadYaml(filePath) as PackageVersion) : (fileReadJson(filePath) as PackageVersion);
          if (packageErrors(pkgJson, this.type).length > 0) {
            this.unsupported.push(versionDir);
            return;
          }
          if (installable) pkgJson.installed = true;
          const pkg = new Package(slug);
          pkg.addVersion(version, pkgJson);
          this.addPackage(pkg);
          return;
        }

        // No metadata file - most likely installed by another manager, or by hand. Fall back to
        // whatever this manager already knows about the registry (from a prior sync()) to
        // identify the package, and write its metadata alongside the files for next time.
        const registryVersion: PackageVersion | undefined = this.getPackage(slug)?.getVersion(version);
        if (!registryVersion) {
          this.unsupported.push(versionDir);
          return;
        }
        const pkgJson: PackageVersion = { ...registryVersion, ...(installable && { installed: true }) };
        try {
          fileCreateJson(filePath, pkgJson);
        } catch (err) {
          // Caching the metadata is best-effort (e.g. EACCES in a root-owned directory).
          this.log(`Could not cache metadata for ${versionDir}`, err);
        }
        const pkg = new Package(slug);
        pkg.addVersion(version, pkgJson);
        this.addPackage(pkg);
      } catch (err) {
        // One malformed index file (truncated JSON/YAML, hand-edited) must not abort the scan.
        this.log(`Skipping ${versionDir}:`, err);
        this.unsupported.push(versionDir);
      }
    });
  }

  getUnsupported(): string[] {
    return this.unsupported;
  }

  export(dir: string, ext = 'json') {
    const packagesByOrg: any = {};
    const filename: string = `index.${ext}`;
    const saveFile = ext === 'yaml' ? fileCreateYaml : fileCreateJson;
    for (const [pkgSlug, pkg] of this.packages) {
      for (const [version, pkgVersion] of pkg.versions) {
        dirCreate(path.join(dir, pkgSlug, version));
        saveFile(path.join(dir, pkgSlug, version, filename), pkgVersion);
      }
      dirCreate(path.join(dir, pkgSlug));
      saveFile(path.join(dir, pkgSlug, filename), pkg.toJSON());

      // TODO find a more elegant way to handle org exports.
      const pkgOrg: string = pkgSlug.split('/')[0];
      if (!packagesByOrg[pkgOrg]) packagesByOrg[pkgOrg] = {};
      packagesByOrg[pkgOrg][pkgSlug] = pkg.toJSON();
    }
    for (const orgId in packagesByOrg) {
      dirCreate(path.join(dir, orgId));
      saveFile(path.join(dir, orgId, filename), packagesByOrg[orgId]);
    }
    dirCreate(dir);
    saveFile(path.join(dir, filename), this.toJSON());
    saveFile(path.join(dir, `report.${ext}`), this.getReport());
    return true;
  }

  private inflight: Map<string, Promise<PackageVersion>> = new Map();

  // A second install() of the same package@version (double-click, CLI + app) awaits the first
  // instead of racing it over the same files.
  // onProgress is only called for the install which does the work, not for one which joins it.
  install(slug: string, version?: string, onProgress?: InstallProgressCallback): Promise<PackageVersion> {
    const key = `${slug}@${version ?? 'latest'}`;
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const promise = this.installImpl(slug, version, onProgress).finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }

  private async installImpl(
    slug: string,
    version?: string,
    onProgress?: InstallProgressCallback,
  ): Promise<PackageVersion> {
    this.log('install', slug, version);
    // slug/version can originate from remote registry JSON (via sync(), e.g. through
    // installAll() iterating every synced package) or from a local project file - never from a
    // value the caller has already validated. Reject anything malformed before it can reach the
    // elevated command payload built below.
    if (!isValidSlug(slug)) throw new Error(`Invalid package slug: ${slug}`);
    if (version && !isValidVersion(version)) throw new Error(`Invalid package version: ${version}`);
    // Get package information from registry.
    const pkg: Package | undefined = this.getPackage(slug);
    if (!pkg) throw new Error(`Package ${slug} not found in registry`);
    const versionNum: string = version || pkg.latestVersion();
    const pkgVersion: PackageVersion | undefined = pkg?.getVersion(versionNum);
    if (!pkgVersion) throw new Error(`Package ${slug} version ${versionNum} not found in registry`);
    if (this.isPackageInstalled(slug, versionNum)) {
      this.log(`Package ${slug} version ${versionNum} already installed`);
      pkgVersion.installed = true;
      return pkgVersion;
    }

    // Check for compatible files before running admin command
    const excludedFormats: FileFormat[] = [];
    const system = this.getDesiredSystem();
    if (system === SystemType.Linux) {
      const hasDpkg = await commandExists('dpkg');
      const hasRpm = await commandExists('rpm');
      // If both exist, prefer DEB over RPM
      if (hasDpkg && hasRpm) {
        excludedFormats.push(FileFormat.RedHatPackage);
      } else if (!hasDpkg) {
        excludedFormats.push(FileFormat.DebianPackage);
      } else if (!hasRpm) {
        excludedFormats.push(FileFormat.RedHatPackage);
      }
    }
    let files: FileInterface[] = packageCompatibleFiles(
      pkgVersion,
      [this.getDesiredArchitecture()],
      [system],
      excludedFormats,
    );
    if (!files.length) throw new Error(`No compatible files found for ${slug}`);

    // Elevate permissions if not running as admin, unless a compatible archive is available -
    // archives install into a user-owned pluginsDir without elevation, so only fall back to
    // elevation when the only compatible files are installers.
    if (!isAdmin() && !isTests()) {
      const archiveFiles: FileInterface[] = files.filter(file => file.type === FileType.Archive);
      // Only skip elevation if the target directory is actually writable - on Windows the
      // default plugins directory is under Program Files and needs admin rights.
      if (archiveFiles.length > 0 && this.isTypeDirWritable()) {
        files = archiveFiles;
      } else {
        // Download first, as the elevated process cannot report progress back. It reuses the
        // downloaded files after checking their hashes again.
        try {
          for (const file of files) await this.downloadFile(slug, versionNum, file, onProgress);
        } catch (err: any) {
          // An earlier elevated run may own the downloads folder, so leave it to the elevated one.
          if (err?.code !== 'EACCES' && err?.code !== 'EPERM') throw err;
          this.log(`Could not download ${slug} before elevating`, err);
        }
        onProgress?.({ slug, version: versionNum, stage: 'install' });
        await runCliAsAdmin({
          appDir: this.config.get('appDir') as string,
          operation: 'install',
          type: this.type,
          id: slug,
          // The resolved version, never undefined: the elevated process runs its own sync() and
          // would otherwise re-resolve "latest" (TOCTOU if the registry publishes in between).
          version: versionNum,
          log: this.debug,
        });
        const returnedPkg = this.getPackage(slug)?.getVersion(versionNum);
        if (returnedPkg) {
          if (this.isPackageInstalled(slug, versionNum)) returnedPkg.installed = true;
          else delete returnedPkg.installed;
          return returnedPkg;
        }
      }
    }

    // Every directory this call populates under `this.typeDir` (the live, user-facing install
    // location that isPackageInstalled()/scan() look at) - tracked so that if a later file in
    // this loop fails (hash mismatch, extraction error, ...), everything already installed for
    // this call can be rolled back instead of leaving a partial install that looks installed but
    // is actually missing files. Downloads/extraction happen in scratch temp directories outside
    // typeDir and are deliberately left alone - see the download-caching note in
    // ManagerLocal.test.ts.
    const installedDirs = new Set<string>();
    const missingDependencies = new Set<string>();
    const extractDirs = new Set<string>();
    const restores: (() => void)[] = [];
    try {
      for (const key in files) {
        const file: FileInterface = files[key];
        const filePath: string = await this.downloadFile(slug, versionNum, file, onProgress);
        onProgress?.({ slug, version: versionNum, stage: 'install' });

        // If installer, run the installer headless (without the user interface).
        if (file.type === FileType.Installer) {
          // Test time out if installing during tests.
          if (isTests()) fileOpen(filePath);
          else fileInstall(filePath);
          // Currently we don't get a list of paths from the installer.
          // Create empty directory and save package version information.
          // Installers have to be manually uninstalled for now.
          const dirTarget: string = path.join(this.typeDir, 'Installers', slug, versionNum);
          dirCreate(dirTarget);
          fileCreateJson(path.join(dirTarget, 'index.json'), pkgVersion);
          installedDirs.add(dirTarget);
        }

        // If archive, extract the archive to temporary directory, then move individual files.
        if (file.type === FileType.Archive) {
          const dirSource: string = path.join(
            this.config.get('appDir') as string,
            file.type,
            this.type,
            slug,
            versionNum,
          );
          const dirSub: string = path.join(slug, versionNum);
          let formatDir: Record<string, string> = pluginFormatDir;
          if (this.type === RegistryType.Apps) formatDir = pluginFormatDir;
          else if (this.type === RegistryType.Presets) formatDir = presetFormatDir;
          else if (this.type === RegistryType.Projects) formatDir = projectFormatDir;
          // Start from an empty extraction dir so leftovers from a failed earlier attempt aren't
          // picked up, and clean it afterwards (see finally below).
          dirDelete(dirSource);
          extractDirs.add(dirSource);
          await archiveExtract(filePath, dirSource);

          // Warn about system libraries the extracted binaries need but this machine lacks.
          // Detected from the binaries themselves, so it works for any package without registry
          // metadata. Never blocks the install: the user may be installing for another machine.
          if (system === SystemType.Linux) {
            for (const library of await dirMissingLibraries(dirSource)) missingDependencies.add(library);
          }

          // Move entire directory, maintaining the same folder structure.
          // Sample libraries have their own folder, but a sampler which is a plugin goes with the
          // other plugins so hosts can find it.
          if (pkgVersion.type === PluginType.Sampler && !(files[key] as PluginFile).contains.some(isPluginBinary)) {
            const dirTarget: string = path.join(this.typeDir, 'Samplers', dirSub);
            dirCreate(dirTarget);
            dirMove(dirSource, dirTarget);
            fileCreateJson(path.join(dirTarget, 'index.json'), pkgVersion);
            installedDirs.add(dirTarget);
          } else {
            // Check if archive contains installer files (pkg, dmg) that should be run
            const allFiles = dirRead(`${dirSource}/**/*`).filter(f => !dirIs(f));
            const installerFiles = allFiles.filter(f => {
              const ext = path.extname(f).toLowerCase();
              return ext === '.pkg' || ext === '.dmg';
            });

            if (installerFiles.length > 0) {
              // Run installer files found in archive
              for (const installerFile of installerFiles) {
                if (isTests()) fileOpen(installerFile);
                else fileInstall(installerFile);
              }
              // Create directory and save package info for installer
              const dirTarget: string = path.join(this.typeDir, 'Installers', dirSub);
              dirCreate(dirTarget);
              fileCreateJson(path.join(dirTarget, 'index.json'), pkgVersion);
              installedDirs.add(dirTarget);
            } else if (this.type === RegistryType.Plugins) {
              // For plugins, move files into type-specific subdirectories
              const is32Bit = files[key].architectures.every(arch => arch === Architecture.X32);
              const formatRoots = this.usesStandardPluginDirs() ? dirPluginFormats(getSystem(), is32Bit) : {};
              const flatDirs: Record<string, string> = Object.fromEntries(
                FLAT_BUNDLE_EXTENSIONS.map(ext => [ext, formatRoots[ext] || path.join(this.typeDir, formatDir[ext])]),
              );
              const dirBackup = `${dirSource}-replaced`;
              extractDirs.add(dirBackup);
              restores.push(bundlesReplace(dirSource, flatDirs, slug, versionNum, dirBackup));
              const filesMoved: string[] = filesMove(
                dirSource,
                this.typeDir,
                dirSub,
                formatDir,
                formatRoots,
                FLAT_BUNDLE_EXTENSIONS,
              );
              if (filesMoved.length === 0) {
                throw new Error(`No compatible files found to install for ${slug}`);
              }
              filesMoved.forEach((fileMoved: string) => {
                let versionDir: string = path.dirname(fileMoved);
                const ext: string = path.extname(fileMoved).slice(1).toLowerCase();
                if (FLAT_BUNDLE_EXTENSIONS.includes(ext)) {
                  installedDirs.add(fileMoved);
                  versionDir = path.join(versionDir, dirSub);
                  bundlesWrite(versionDir, [...new Set([...bundlesRead(versionDir), path.basename(fileMoved)])]);
                }
                fileCreateJson(path.join(versionDir, 'index.json'), pkgVersion);
                // A single archive can contain multiple formats (e.g. VST3 and CLAP), moved into
                // different formatDir subdirectories - track each one, not just the first.
                installedDirs.add(versionDir);
              });
            } else {
              // For apps/projects/presets, move entire directory without type subdirectories
              const dirTarget: string = path.join(this.typeDir, dirSub);
              dirCreate(dirTarget);
              dirMove(dirSource, dirTarget);
              fileCreateJson(path.join(dirTarget, 'index.json'), pkgVersion);
              installedDirs.add(dirTarget);
              // Ensure executable permissions for likely executables inside moved app/project/preset
              try {
                const movedFiles = dirRead(path.join(dirTarget, '**', '*')).filter(f => !dirIs(f));
                movedFiles.forEach((movedFile: string) => {
                  const ext = path.extname(movedFile).slice(1).toLowerCase();
                  if (['', 'elf', 'exe'].includes(ext)) {
                    try {
                      fileExec(movedFile);
                    } catch (err) {
                      this.log(`Failed to set exec on ${movedFile}:`, err);
                    }
                  }
                });
              } catch (err) {
                this.log('Error while setting executable permissions:', err);
              }
              // Also handle macOS .app bundles: set exec on binaries in Contents/MacOS
              try {
                const appDirs = dirRead(path.join(dirTarget, '**', '*.app')).filter(d => dirIs(d));
                appDirs.forEach((appDir: string) => {
                  try {
                    const macosBinPattern = path.join(appDir, 'Contents', 'MacOS', '**', '*');
                    const macosFiles = dirRead(macosBinPattern).filter(f => !dirIs(f));
                    macosFiles.forEach((binFile: string) => {
                      try {
                        fileExec(binFile);
                      } catch (err) {
                        this.log(`Failed to set exec on app binary ${binFile}:`, err);
                      }
                    });
                  } catch (err) {
                    this.log(`Error scanning .app contents for ${appDir}:`, err);
                  }
                });
              } catch (err) {
                this.log(err);
              }
            }
          }
        }
      }
    } catch (err) {
      // Roll back everything this call already installed under typeDir before propagating -
      // otherwise a package that failed partway through would be left looking installed (its
      // version directory exists) while actually missing files, and neither isPackageInstalled()
      // nor scan() would have any way to tell the difference.
      for (const dir of installedDirs) dirDelete(dir);
      restores.reverse().forEach(restore => restore());
      throw err;
    } finally {
      for (const dir of extractDirs) dirDelete(dir);
    }
    pkgVersion.installed = true;
    if (missingDependencies.size) {
      pkgVersion.missingDependencies = Array.from(missingDependencies).sort();
      this.log(
        `Package ${slug} needs system libraries which are not installed: ${pkgVersion.missingDependencies.join(', ')}`,
      );
    } else {
      delete pkgVersion.missingDependencies;
    }
    return pkgVersion;
  }

  // Download a file into the app's cache, unless an intact copy is already there.
  protected async downloadFile(
    slug: string,
    version: string,
    file: FileInterface,
    onProgress?: InstallProgressCallback,
  ): Promise<string> {
    const dirDownloads: string = path.join(this.config.get('appDir') as string, 'downloads', this.type, slug, version);
    dirCreate(dirDownloads);
    const filePath: string = path.join(dirDownloads, downloadFilename(file.url));
    let hash: string = '';
    if (fileExists(filePath)) {
      onProgress?.({ slug, version, stage: 'verify' });
      hash = await fileHash(filePath);
    }
    if (hash !== file.sha256) {
      // Missing, stale or corrupt cache (e.g. the registry hash was corrected or the asset
      // re-uploaded): re-fetch once rather than failing forever on the old bytes.
      fileDelete(filePath);
      const body = guardStream(await apiStream(file.url), {
        maxBytes: file.size || Infinity,
        url: file.url,
        onData: received => onProgress?.({ slug, version, stage: 'download', received, total: file.size }),
      });
      await fileCreateFromStream(filePath, body);
      onProgress?.({ slug, version, stage: 'verify' });
      hash = await fileHash(filePath);
    }
    if (hash !== file.sha256) {
      fileDelete(filePath);
      throw new Error(`${file.url} hash mismatch (expected ${file.sha256}, got ${hash})`);
    }
    return filePath;
  }

  async installAll(onProgress?: InstallProgressCallback) {
    // Elevate permissions if not running as admin.
    if (!isAdmin() && !isTests()) {
      await runCliAsAdmin({
        appDir: this.config.get('appDir') as string,
        operation: 'installAll',
        type: this.type,
        id: '',
        log: this.debug,
      });
      return this.listPackages();
    }

    // Loop through all packages and install each one.
    for (const pkg of this.listPackages()) {
      const versionNum: string = pkg.latestVersion();
      await this.install(pkg.slug, versionNum, onProgress);
    }
    return this.listPackages();
  }

  async installDependency(
    slug: string,
    version?: string,
    filePath?: string,
    type = RegistryType.Plugins,
    onProgress?: InstallProgressCallback,
  ) {
    // Get dependency package information from registry.
    const manager = new ManagerLocal(type, this.config.config);
    await manager.sync();
    manager.scan();
    const pkg: Package | undefined = manager.getPackage(slug);
    if (!pkg) throw new Error(`Package ${slug} not found in registry`);
    const versionNum: string = version || pkg.latestVersion();
    const pkgVersion: PackageVersion | undefined = pkg?.getVersion(versionNum);
    if (!pkgVersion) throw new Error(`Package ${slug} version ${versionNum} not found in registry`);
    // Get local package file.
    const pkgFile = packageLoadFile(filePath) as any;
    if (pkgFile[type] && pkgFile[type][slug] && pkgFile[type][slug] === versionNum) {
      this.log(`Package ${slug} version ${versionNum} is already a dependency`);
      pkgFile.installed = true;
      return pkgFile;
    }
    // Install dependency.
    await manager.install(slug, version, onProgress);
    // Add dependency to local package file and save.
    if (!pkgFile[type]) pkgFile[type] = {};
    pkgFile[type][slug] = versionNum;
    packageSaveFile(pkgFile, filePath);
    pkgFile.installed = true;
    return pkgFile;
  }

  async installDependencies(filePath: string, type = RegistryType.Plugins, onProgress?: InstallProgressCallback) {
    // Loop through dependency packages and install each one.
    const pkgFile = packageLoadFile(filePath) as any;
    const manager = new ManagerLocal(type, this.config.config);
    await manager.sync();
    manager.scan();
    for (const slug in pkgFile[type]) {
      await manager.install(slug, pkgFile[type][slug], onProgress);
    }
    pkgFile.installed = true;
    return pkgFile;
  }

  open(slug: string, version?: string, options: string[] = []) {
    this.log('open', slug, version, options);

    // Get package information
    const pkg = this.getPackage(slug);
    if (!pkg) {
      throw new Error(`Package ${slug} not found`);
    }

    const versionNum = version || pkg.latestVersion();
    const pkgVersion = pkg.getVersion(versionNum);
    if (!pkgVersion) {
      throw new Error(`Package ${slug} version ${versionNum} not found`);
    }

    // Check if package is installed
    if (!this.isPackageInstalled(slug, versionNum)) {
      throw new Error(`Package ${slug} version ${versionNum} not installed`);
    }

    // Filter compatible files and find one with open field
    const files: FileInterface[] = packageCompatibleFiles(
      pkgVersion,
      [this.getDesiredArchitecture()],
      [this.getDesiredSystem()],
      [],
    );

    const openableFile = files.find(file => (file as any).open);
    if (!openableFile) {
      throw new Error(`Package ${slug} has no compatible file with open command defined`);
    }

    // Let fileOpen()/path errors propagate rather than catching them here - every other
    // mutating method on this class (install, uninstall, installDependency, ...) throws on
    // failure, and swallowing errors into a `false` return would be the only exception to that,
    // silently discarding the actual cause in the (default, debug logging disabled) case.
    const openPath = (openableFile as any).open;
    const fileExt: string = path.extname(openPath).slice(1).toLowerCase();
    let packageDir: string;

    if (this.type === RegistryType.Plugins) {
      // For plugins, use type-specific subdirectories
      const formatDir: string = pluginFormatDir[fileExt as PluginFormat] || 'Plugin';
      packageDir = path.join(this.typeDir, formatDir, slug, versionNum);
      if (this.usesStandardPluginDirs()) {
        const standardDirs = [false, true]
          .map(is32Bit => dirPluginFormats(getSystem(), is32Bit)[fileExt])
          .filter(Boolean)
          .map(root => path.join(root, slug, versionNum));
        packageDir = standardDirs.find(dirExists) || packageDir;
      }
    } else {
      // For apps/projects/presets, files are in direct package directory
      packageDir = path.join(this.typeDir, slug, versionNum);
    }
    // `open` comes from registry metadata. Only launch binaries inside the package's own
    // (hash-verified) install directory - never an absolute path or one that climbs out of it.
    if (typeof openPath !== 'string' || !openPath || path.isAbsolute(openPath)) {
      throw new Error(`Package ${slug} has an invalid open path`);
    }
    const fullPath: string =
      fileExt === 'app'
        ? // For .app bundles, construct path to executable inside Contents/MacOS/
          path.resolve(packageDir, openPath, 'Contents', 'MacOS', path.basename(openPath, '.app'))
        : path.resolve(packageDir, openPath);
    if (!dirContains(path.resolve(packageDir), fullPath)) {
      throw new Error(`Package ${slug} open path escapes its install directory`);
    }
    const command = `"${fullPath}" ${options.join(' ')}`;

    this.log(`Running: ${command}`);
    fileOpen(fullPath, options);
    return true;
  }

  async uninstall(slug: string, version?: string) {
    if (!isValidSlug(slug)) throw new Error(`Invalid package slug: ${slug}`);
    if (version && !isValidVersion(version)) throw new Error(`Invalid package version: ${version}`);
    // Get package information from registry.
    const pkg: Package | undefined = this.getPackage(slug);
    if (!pkg) throw new Error(`Package ${slug} not found in registry`);
    const versionNum: string = version || pkg.latestVersion();
    const pkgVersion: PackageVersion | undefined = pkg?.getVersion(versionNum);
    if (!pkgVersion) throw new Error(`Package ${slug} version ${versionNum} not found in registry`);
    if (!this.isPackageInstalled(slug, versionNum))
      throw new Error(`Package ${slug} version ${versionNum} not installed`);

    // Elevate permissions if not running as admin.
    if (!isAdmin() && !isTests()) {
      await runCliAsAdmin({
        appDir: this.config.get('appDir') as string,
        operation: 'uninstall',
        type: this.type,
        id: slug,
        version,
        log: this.debug,
      });
      const returnedPkg = this.getPackage(slug)?.getVersion(versionNum);
      if (returnedPkg) {
        if (this.isPackageInstalled(slug, versionNum)) returnedPkg.installed = true;
        else delete returnedPkg.installed;
        return returnedPkg;
      }
    }

    // Delete all directories for this package version.
    this.typeRoots().forEach(root => {
      this.findPackageDirs(root, slug, versionNum).forEach((versionDir: string) => {
        // Backstop: never delete anything outside the managed tree.
        if (!dirContains(root, versionDir) && !dirContains(realpathSync(root), versionDir)) return;
        if (this.type === RegistryType.Plugins) bundlesPaths(versionDir).forEach(bundle => dirDelete(bundle));
        dirDelete(versionDir);
      });
    });

    // Delete all empty directories for this package.
    const pkgDirs: string[] = this.findDirs(slug);
    pkgDirs.forEach((pkgDir: string) => {
      if (dirEmpty(pkgDir)) dirDelete(pkgDir);
    });

    // Delete all empty directories for the org.
    const orgDirs: string[] = this.findDirs(slug.split('/')[0]);
    orgDirs.forEach((orgDir: string) => {
      if (dirEmpty(orgDir)) dirDelete(orgDir);
    });

    delete pkgVersion.installed;
    return pkgVersion;
  }

  async uninstallDependency(slug: string, version?: string, filePath?: string, type = RegistryType.Plugins) {
    // Get local package file.
    const pkgFile = packageLoadFile(filePath) as any;
    if (!pkgFile[type] || !pkgFile[type][slug]) {
      // Mirrors installDependency()'s "already a dependency" no-op: the requested end state
      // (this dependency is gone) is already true, so this is idempotent success rather than an
      // error - matches how most package managers treat "already removed"/"already installed".
      this.log(`Package ${type} ${slug} is not a dependency`);
      pkgFile.installed = true;
      return pkgFile;
    }

    // Uninstall dependency.
    const manager = new ManagerLocal(type, this.config.config);
    await manager.sync();
    manager.scan();
    await manager.uninstall(slug, version || pkgFile[type][slug]);

    // Remove dependency from local package file and save.
    if (!pkgFile[type]) pkgFile[type] = {};
    delete pkgFile[type][slug];
    packageSaveFile(pkgFile, filePath);
    pkgFile.installed = true;
    return pkgFile;
  }

  async uninstallDependencies(filePath?: string, type = RegistryType.Plugins) {
    // Loop through dependency packages and uninstall each one.
    const pkgFile = packageLoadFile(filePath) as any;
    const manager = new ManagerLocal(type, this.config.config);
    await manager.sync();
    manager.scan();
    for (const slug in pkgFile[type]) {
      await manager.uninstall(slug, pkgFile[type][slug]);
    }
    pkgFile.installed = true;
    return pkgFile;
  }
}
