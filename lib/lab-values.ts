import type { LabResult } from '@/types';

/**
 * Assign each saved panel a distinct identity when the editor opens. Reserve
 * existing ids before assigning replacements for missing or duplicate ids.
 */
export function normalizeLabPanels(panels: LabResult[] | undefined): LabResult[] | undefined {
  if (!panels) return undefined;
  const reservedIds = new Set(panels.map(panel => panel.id));
  const seenIds = new Set<string>();
  let nextLegacyId = 0;
  return panels.map(panel => {
    if (panel.id && !seenIds.has(panel.id)) {
      seenIds.add(panel.id);
      return panel;
    }
    let id: string;
    do {
      id = `legacy-lab-${nextLegacyId++}`;
    } while (reservedIds.has(id));
    reservedIds.add(id);
    return { ...panel, id };
  });
}

/**
 * Compare the normalized edit baseline with the draft. A panel added and
 * removed during the same edit is not a removal.
 */
export function removedLabPanels(saved: LabResult[] | undefined, draft: LabResult[] | undefined): LabResult[] {
  const remaining = new Set((draft ?? []).map(panel => panel.id));
  return (saved ?? []).filter(panel => !remaining.has(panel.id));
}
