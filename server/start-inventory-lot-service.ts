import { startInventoryLotService } from './inventory-lot-service';

const { GOOGLE_CLOUD_PROJECT, INVENTORY_LOT_APP_ORIGIN, PORT = '8081' } = process.env;
if (!GOOGLE_CLOUD_PROJECT || !INVENTORY_LOT_APP_ORIGIN) throw new Error('Set the project and approved application origin.');
startInventoryLotService(GOOGLE_CLOUD_PROJECT, INVENTORY_LOT_APP_ORIGIN, Number(PORT));
