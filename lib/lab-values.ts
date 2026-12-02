import type { LabResult } from '@/types';

/**
 * Lab panels present in the saved record but absent from the draft. A panel
 * added and removed during the same edit is not a removal.
 */
export function removedLabPanels(saved: LabResult[] | undefined, draft: LabResult[] | undefined): LabResult[] {
  const remaining = [...(draft ?? [])];
  return (saved ?? []).filter(savedLab => {
    const index = remaining.findIndex(candidate =>
      savedLab.id && candidate.id
        ? candidate.id === savedLab.id
        : JSON.stringify(candidate) === JSON.stringify(savedLab));
    if (index < 0) return true;
    remaining.splice(index, 1);
    return false;
  });
}
