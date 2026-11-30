import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { deleteApp, getApp } from 'firebase-admin/app';

export async function openInventoryLotService(projectId, origin) {
  const [{ text }] = (await build({
    entryPoints: ['server/inventory-lot-service.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  })).outputFiles;
  const service = { exports: {} };
  new Function('require', 'module', 'exports', text)(createRequire(import.meta.url), service, service.exports);
  const server = service.exports.startInventoryLotService(projectId, origin, 0);
  return {
    server,
    async close() {
      await new Promise(resolve => server.close(resolve));
      await deleteApp(getApp('inventory-lot-service'));
    },
  };
}
