import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const production = process.argv.includes('--production');
const productionEnv = {};
if (production) {
  function approvedOrigin(name) {
    const value = process.env[name] ?? '';
    const url = URL.parse(value);
    if (url?.protocol !== 'https:' || value !== url.origin) {
      throw new Error(`Set ${name} to the approved HTTPS origin without a trailing slash.`);
    }
    return url.origin;
  }

  const nodeOrigin = approvedOrigin('VETCLOUD_PRODUCTION_NODE_ORIGIN');
  productionEnv.NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT = `${nodeOrigin}/inventory-lots`;
  productionEnv.NEXT_PUBLIC_PAYROLL_ENDPOINT = `${nodeOrigin}/payroll`;
  productionEnv.NEXT_PUBLIC_IMAGE_WORKER_URL = approvedOrigin('VETCLOUD_PRODUCTION_IMAGE_ORIGIN');
  productionEnv.NEXT_PUBLIC_VETCLOUD_AI_DISABLED = '1';
  productionEnv.NEXT_PUBLIC_ASSISTANT_TOOLS_URL = '';
}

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
