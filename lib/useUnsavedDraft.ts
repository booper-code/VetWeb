"use client";

import { useEffect, useRef } from 'react';
import { registerUnsavedDraft } from '@/lib/unsaved-drafts';

/**
 * Keep a page draft out of reach of reloads and module navigation until it is
 * either saved or deliberately discarded.
 */
export function useUnsavedDraftGuard(key: string, dirty: boolean, description: string) {
  const dirtyRef = useRef(dirty);

  useEffect(() => {
    dirtyRef.current = dirty;
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [dirty]);

  useEffect(() => registerUnsavedDraft({
    key,
    description,
    isDirty: () => dirtyRef.current,
  }), [key, description]);
}
