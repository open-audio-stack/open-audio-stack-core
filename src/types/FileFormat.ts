// File formats have different advantages for users
// but some do not support headless automated installation
// which is required for a fully automated package manager.

export enum FileFormat {
  AppImage = 'appimage', // No headless automatic installation, avoid using
  AppleDiskImage = 'dmg', // Has to be mounted to access installer inside
  ApplePackage = 'pkg', // Installer
  DebianPackage = 'deb', // Installer
  ExecutableInstaller = 'exe', // Installer
  RedHatPackage = 'rpm', // Installer
  Tarball = 'tar.gz', // Archive
  TarballBz2 = 'tar.bz2', // Archive
  TarballLegacy = 'tgz', // Archive
  TarballUncompressed = 'tar', // Archive
  TarballXz = 'tar.xz', // Archive
  WindowsInstaller = 'msi', // Installer
  Zip = 'zip', // Archive
  Zip7 = '7z', // Archive
}

export interface FileFormatOption {
  description: string;
  value: FileFormat;
  name: string;
}

export const fileFormats: FileFormatOption[] = [
  {
    description: 'App package for Linux systems.',
    value: FileFormat.AppImage,
    name: 'AppImage',
  },
  {
    description: 'Disk image format used on macOS.',
    value: FileFormat.AppleDiskImage,
    name: 'Apple Disk Image',
  },
  {
    description: 'macOS and iOS software package installer.',
    value: FileFormat.ApplePackage,
    name: 'Apple package',
  },
  {
    description: 'Package for Debian-based Linux such as Ubuntu.',
    value: FileFormat.DebianPackage,
    name: 'Debian package',
  },
  {
    description: 'Executable file format used by Windows.',
    value: FileFormat.ExecutableInstaller,
    name: 'Executable installer',
  },
  {
    description: 'Originally developed for Red Hat, but is now used in many other Linux distributions.',
    value: FileFormat.RedHatPackage,
    name: 'Red Hat package',
  },
  {
    description: 'Compressed archive format common on Linux and Unix systems.',
    value: FileFormat.Tarball,
    name: 'Tarball',
  },
  {
    description: 'Compressed archive format using bzip2 compression.',
    value: FileFormat.TarballBz2,
    name: 'Tarball (bzip2)',
  },
  {
    description: 'Legacy compressed archive format similar to .tar.gz.',
    value: FileFormat.TarballLegacy,
    name: 'Tarball (alt)',
  },
  {
    description: 'Uncompressed archive format common on Linux and Unix systems.',
    value: FileFormat.TarballUncompressed,
    name: 'Tarball (uncompressed)',
  },
  {
    description: 'Compressed archive format using xz compression, common on Linux.',
    value: FileFormat.TarballXz,
    name: 'Tarball (xz)',
  },
  {
    description: 'Installer format for Windows.',
    value: FileFormat.WindowsInstaller,
    name: 'Windows installer',
  },
  {
    description: 'Widely-used compressed file format compatible with many operating systems.',
    value: FileFormat.Zip,
    name: 'Zip',
  },
  {
    description: 'Archive file format which compresses files and folders into a single file.',
    value: FileFormat.Zip7,
    name: '7-Zip',
  },
];
