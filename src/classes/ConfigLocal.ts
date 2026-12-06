import path from 'path';
import { Config } from './Config.js';
import {
  dirCreate,
  fileCreateJson,
  fileCreateYaml,
  fileDelete,
  fileExists,
  fileMove,
  fileReadJson,
} from '../helpers/fs.js';
import { ConfigInterface } from '../types/Config.js';
import { configDefaultsLocal } from '../helpers/configLocal.js';

export class ConfigLocal extends Config {
  path: string;

  constructor(config?: ConfigInterface) {
    super(config);
    const defaults = configDefaultsLocal();
    this.path = path.join(config?.appDir || defaults.appDir || '', 'config.json');
    let saved: Partial<ConfigInterface> = {};
    if (fileExists(this.path)) {
      try {
        saved = fileReadJson(this.path) || {};
      } catch (err) {
        // A truncated/hand-edited config must not make every launch fail - keep a copy and
        // start from defaults.
        fileMove(this.path, `${this.path}.corrupt-${Date.now()}`);
        this.log('config.json was unreadable and has been reset', err);
      }
    }
    // Explicit constructor arguments win over saved state, which wins over defaults.
    this.config = { ...defaults, ...saved, ...config };
    if (!fileExists(this.path)) this.save();
  }

  delete() {
    return fileDelete(this.path);
  }

  export(dir: string, ext = 'json') {
    // TODO improve the way this is handled.
    this.exportConfig(path.join(dir, 'architectures'), this.architectures(), ext);
    this.exportConfig(path.join(dir, 'file-formats'), this.fileFormats(), ext);
    this.exportConfig(path.join(dir, 'file-types'), this.fileTypes(), ext);
    this.exportConfig(path.join(dir, 'licenses'), this.licenses(), ext);
    this.exportConfig(path.join(dir, 'plugin-formats'), this.pluginFormats(), ext);
    this.exportConfig(path.join(dir, 'plugin-types'), this.pluginTypes(), ext);
    this.exportConfig(path.join(dir, 'preset-formats'), this.presetFormats(), ext);
    this.exportConfig(path.join(dir, 'preset-types'), this.presetTypes(), ext);
    this.exportConfig(path.join(dir, 'project-formats'), this.projectFormats(), ext);
    this.exportConfig(path.join(dir, 'project-types'), this.projectTypes(), ext);
    this.exportConfig(path.join(dir, 'systems'), this.systems(), ext);
    return true;
  }

  exportConfig(dirRoot: string, items: any, ext = 'json') {
    const saveFile = ext === 'yaml' ? fileCreateYaml : fileCreateJson;
    items.forEach((item: any) => {
      dirCreate(path.join(dirRoot, item.value));
      saveFile(path.join(dirRoot, item.value, `index.${ext}`), item);
    });
    saveFile(path.join(dirRoot, `index.${ext}`), items);
  }

  load() {
    return fileReadJson(this.path) as ConfigInterface;
  }

  save() {
    dirCreate(path.dirname(this.path));
    return fileCreateJson(this.path, this.getAll());
  }

  override set(key: keyof ConfigInterface, val: any) {
    super.set(key, val);
    this.save();
  }
}
