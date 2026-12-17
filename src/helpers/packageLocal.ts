import path from 'path';
import { fileCreateJson, fileReadJson } from './fs.js';
import { Logger } from '../classes/Logger.js';
import { packageErrors, packageRecommendations } from './package.js';
import { log } from './utils.js';
import { PackageVersion } from '../index-browser.js';

export function packageLoadFile(filePath?: string) {
  // Read the file path and parse as json.
  if (!filePath) filePath = path.join('.', 'index.json');
  const pkgFile: PackageVersion = fileReadJson(filePath);
  if (!pkgFile) log(filePath, `not a valid json file`);

  // Validate package json file structure, fields and values. A local package which is still being
  // developed has no release yet, so unlike a published one its `files` may be empty.
  const errors = packageErrors(pkgFile).filter(
    error => !(error.code === 'too_small' && error.path.length === 1 && error.path[0] === 'files'),
  );
  // Recommendations expect a well formed file, so are only worked out when there are no errors.
  Logger.logReport(filePath, errors, errors.length > 0 ? undefined : packageRecommendations(pkgFile));
  if (errors.length > 0) throw new Error(`Package file ${filePath} has validation errors: ${JSON.stringify(errors)}`);

  return pkgFile;
}

export function packageSaveFile(pkgFile: PackageVersion, filePath?: string) {
  // Read the file path and parse as json.
  if (!filePath) filePath = path.join('.', 'index.json');
  fileCreateJson(filePath, pkgFile);
  return pkgFile;
}
