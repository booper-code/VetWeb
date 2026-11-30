import type { InventoryLot, LotAllocation, LotExpiry } from './inventory-lots';
import type { DocumentData, Transaction } from 'firebase/firestore';

export type LotMovement = { itemCode: string; allocations: LotAllocation[] };
export type InventoryLotChange = {
  operationId: string;
  itemCode: string;
  expectedRevision: number;
} & (
  | { kind: 'receive'; quantity: number; purchasedOn?: string; expiry: LotExpiry }
  | { kind: 'reconcile'; lotId: string; quantity: number; expiry: LotExpiry; held: boolean; reason: string }
);

export type LotCommit = { item: DocumentData; lots: InventoryLot[] };
export type PreparedLotMove = {
  item: DocumentData;
  allocations: LotAllocation[];
  stage(): void;
};

export interface TrustedStock {
  authorize(tx: Transaction): Promise<void>;
  now(tx: Transaction): number;
  validateBalance(item: DocumentData): void;
  createVisitCharge(tx: Transaction, id: string, data: DocumentData): void;
  move(tx: Transaction, itemCode: string, item: DocumentData, delta: number, original?: LotMovement): Promise<PreparedLotMove>;
}
