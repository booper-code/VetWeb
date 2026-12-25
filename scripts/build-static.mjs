import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

export function productionBuildEnv(env = process.env) {
  function approvedOrigin(name) {
    const value = env[name] ?? '';
    const url = URL.parse(value);
    if (url?.protocol !== 'https:' || value !== url.origin) {
      throw new Error(`Set ${name} to the approved HTTPS origin without a trailing slash.`);
    }
    return url.origin;
  }

  const nodeOrigin = approvedOrigin('VETCLOUD_PRODUCTION_NODE_ORIGIN');
  return {
    NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT: `${nodeOrigin}/inventory-lots`,
    NEXT_PUBLIC_PAYROLL_ENDPOINT: `${nodeOrigin}/payroll`,
    NEXT_PUBLIC_IMAGE_WORKER_URL: approvedOrigin('VETCLOUD_PRODUCTION_IMAGE_ORIGIN'),
    // Receipt history is not approved for production; do not inherit a set value.
    NEXT_PUBLIC_CSV_IMPORT_RECEIPTS: '0',
    NEXT_PUBLIC_VETCLOUD_AI_DISABLED: '1',
    NEXT_PUBLIC_VETCLOUD_SCHEDULING_DISABLED: '1',
    NEXT_PUBLIC_ASSISTANT_TOOLS_URL: '',
    NEXT_PUBLIC_AI_RELAY_URL: ''
  };
}

function main() {
  const production = process.argv.includes('--production');
  const productionEnv = production ? productionBuildEnv(process.env) : {};

  const build = spawnSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      VETCLOUD_STATIC_EXPORT: '1',
      VETCLOUD_PRODUCTION_STATIC: production ? '1' : '0',
      ...productionEnv
    }
  });
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);

  // Both static profiles need these headers for the offline shell.
  const directory = production ? 'out-production' : 'out';
  writeFileSync(new URL(`../${directory}/_headers`, import.meta.url), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  X-Robots-Tag: noindex, nofollow, noarchive
/
  Cache-Control: no-cache
/sw.js
  Cache-Control: no-cache
  Service-Worker-Allowed: /
/manifest.webmanifest
  Cache-Control: no-cache
`, { flag: 'w' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
