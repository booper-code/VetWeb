import type { LabResult } from '@/types';

const legacyLabId = (index: number) => `legacy-lab-${index}`;

/**
 * Give legacy panels without ids a stable identity for the duration of an edit
 * session, so changing a panel is not mistaken for deleting it.
 */
export function normalizeLabPanels(panels: LabResult[] | undefined): LabResult[] | undefined {
  return panels?.map((panel, index) => panel.id ? panel : { ...panel, id: legacyLabId(index) });
}

/**
 * Lab panels present in the saved record but absent from the draft. A panel
 * added and removed during the same edit is not a removal.
 */
export function removedLabPanels(saved: LabResult[] | undefined, draft: LabResult[] | undefined): LabResult[] {
  const originals = normalizeLabPanels(saved) ?? [];
  const remaining = new Set((draft ?? []).map(panel => panel.id));
  return originals.filter(panel => !remaining.has(panel.id));
}
