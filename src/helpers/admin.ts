// Run when Electron needs elevated privileges
// npm run build && node ./build/helpers/admin.js --operation install --type plugins --id surge-synthesizer/surge
// npm run build && node ./build/helpers/admin.js --operation uninstall --type plugins --id surge-synthesizer/surge
//
// runCliAsAdmin() (helpers/file.ts) invokes this via `--payload <base64url JSON>` rather than
// individual flags, since the values it carries (appDir/id/version) originate from registry
// metadata or local project files and must never be interpolated into a shell command as text.
// The individual --flag form above is still accepted for manual/developer invocation only.

import { RegistryType } from '../types/Registry.js';
import { ManagerLocal } from '../classes/ManagerLocal.js';
import { dirApp } from './paths.js';

export interface Arguments {
  appDir: string;
  operation: string;
  type: RegistryType;
  id: string;
  version?: string;
  log?: boolean;
  nonce?: string;
}

export function adminArguments(): Arguments {
  const args: Arguments = {
    appDir: dirApp(),
    operation: 'install',
    type: RegistryType.Plugins,
    id: 'surge-synthesizer/surge',
  };
  const payloadIndex = process.argv.indexOf('--payload');
  if (payloadIndex !== -1 && process.argv[payloadIndex + 1]) {
    const decoded = JSON.parse(Buffer.from(process.argv[payloadIndex + 1], 'base64url').toString('utf8'));
    return { ...args, ...decoded };
  }
  for (let i = 0; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === '--appDir') {
      args.appDir = process.argv[i + 1];
    } else if (arg === '--operation') {
      args.operation = process.argv[i + 1];
    } else if (arg === '--type') {
      args.type = process.argv[i + 1] as RegistryType;
    } else if (arg === '--id') {
      args.id = process.argv[i + 1];
    } else if (arg === '--ver') {
      args.version = process.argv[i + 1];
    } else if (arg === '--log') {
      args.log = true;
    }
  }
  return args;
}

// The parent (runCliAsAdmin) only trusts result lines tagged with its per-call nonce.
function resultPrefix(args?: Arguments): string {
  return args?.nonce ? `OAS_RESULT:${args.nonce}:` : '';
}

export async function adminInit() {
  let args: Arguments | undefined;
  try {
    args = adminArguments();
    const manager = new ManagerLocal(args.type, { appDir: args.appDir });
    if (args.log) manager.logEnable();
    manager.log('adminInit', args);
    await manager.sync();
    manager.scan();
    if (args.operation === 'install') {
      await manager.install(args.id, args.version);
    } else if (args.operation === 'uninstall') {
      await manager.uninstall(args.id, args.version);
    } else if (args.operation === 'installAll') {
      await manager.installAll();
    }
    const result = { status: 'ok', code: 0 };
    process.stdout.write('\n');
    console.log(`${resultPrefix(args)}${JSON.stringify(result)}`);
    process.exit(0);
  } catch (err: any) {
    const message = err && err.message ? err.message : String(err);
    const errorResult = { status: 'error', code: err && err.code ? err.code : 1, message };
    process.stdout.write('\n');
    console.error(`${resultPrefix(args)}${JSON.stringify(errorResult)}`);
    process.exit(typeof errorResult.code === 'number' ? errorResult.code : 1);
  }
}

adminInit();
