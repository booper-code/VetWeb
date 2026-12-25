import test from 'node:test';
import assert from 'node:assert/strict';
import { productionBuildEnv } from '../scripts/build-static.mjs';

const origins = {
  VETCLOUD_PRODUCTION_NODE_ORIGIN: 'https://inventory.example.invalid',
  VETCLOUD_PRODUCTION_IMAGE_ORIGIN: 'https://images.example.invalid',
};

test('production build derives endpoints and forces receipt history off', () => {
  const env = productionBuildEnv({
    ...origins,
    NEXT_PUBLIC_CSV_IMPORT_RECEIPTS: '1',
    NEXT_PUBLIC_ASSISTANT_TOOLS_URL: 'https://assistant.example.invalid',
    NEXT_PUBLIC_AI_RELAY_URL: 'https://relay.example.invalid',
  });

  assert.deepEqual(env, {
    NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT: 'https://inventory.example.invalid/inventory-lots',
    NEXT_PUBLIC_PAYROLL_ENDPOINT: 'https://inventory.example.invalid/payroll',
    NEXT_PUBLIC_IMAGE_WORKER_URL: 'https://images.example.invalid',
    NEXT_PUBLIC_CSV_IMPORT_RECEIPTS: '0',
    NEXT_PUBLIC_VETCLOUD_AI_DISABLED: '1',
    NEXT_PUBLIC_VETCLOUD_SCHEDULING_DISABLED: '1',
    NEXT_PUBLIC_ASSISTANT_TOOLS_URL: '',
    NEXT_PUBLIC_AI_RELAY_URL: '',
  });
});

test('production build rejects insecure or non-origin endpoints', () => {
  assert.throws(
    () => productionBuildEnv({ ...origins, VETCLOUD_PRODUCTION_NODE_ORIGIN: 'http://inventory.example.invalid' }),
    /approved HTTPS origin/,
  );
  assert.throws(
    () => productionBuildEnv({ ...origins, VETCLOUD_PRODUCTION_IMAGE_ORIGIN: 'https://images.example.invalid/' }),
    /approved HTTPS origin/,
  );
});
