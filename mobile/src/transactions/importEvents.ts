/**
 * Minimal pub/sub bus for import pipeline results, following the same
 * listener-set pattern as `notificationService.ts`. UI layers subscribe and
 * render toasts/preview sheets without knowing about the pipeline internals.
 */

import type { ImportEvent } from "./types";

type ImportListener = (event: ImportEvent) => void;

const listeners = new Set<ImportListener>();

export function onImportEvent(listener: ImportListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitImportEvent(event: ImportEvent): void {
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch (e) {
      console.log("Error in import event listener:", e);
    }
  });
}
