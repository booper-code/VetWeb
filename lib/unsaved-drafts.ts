type UnsavedDraft = {
  key: string;
  description: string;
  isDirty: () => boolean;
};

const drafts = new Map<string, UnsavedDraft>();
let registration = 0;

/** Register a page draft for unload and in-app navigation warnings. */
export function registerUnsavedDraft(draft: UnsavedDraft): () => void {
  const token = `${draft.key}#${++registration}`;
  drafts.set(token, draft);
  return () => { drafts.delete(token); };
}

export function dirtyDraftLabels(): string[] {
  return [...new Set([...drafts.values()]
    .filter(draft => draft.isDirty())
    .map(draft => draft.description))];
}

export function hasUnsavedDrafts(): boolean {
  return dirtyDraftLabels().length > 0;
}

/** Ask before an in-app navigation discards a registered page draft. */
export function confirmDiscardUnsavedDrafts(): boolean {
  const labels = dirtyDraftLabels();
  if (!labels.length) return true;
  if (typeof window === 'undefined') return true;
  return window.confirm(`Discard unsaved ${labels.join(' and ')}? Your changes will be lost.`);
}
