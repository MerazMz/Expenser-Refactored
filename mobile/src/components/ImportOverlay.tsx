/**
 * App-level surface for import results: subscribes to the import event bus
 * and renders either the review bottom sheet or a status toast with Undo.
 * Mounted once next to the navigator so results appear on any tab.
 */

import React, { useEffect, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { deleteLocalTransaction } from "../db/sqlite";
import { processOfflineSyncQueue } from "../services/syncManager";
import { onImportEvent, emitImportEvent } from "../transactions/importEvents";
import type { ParsedTransaction, SharedContent } from "../transactions/types";
import { TransactionPreviewSheet } from "./TransactionPreviewSheet";
import { ImportStatusToast, type ImportToastState } from "./ImportStatusToast";

const TOAST_AUTO_DISMISS_MS = 5000;
const TOAST_UNDO_DISMISS_MS = 7000;

export const ImportOverlay: React.FC = () => {
  const insets = useSafeAreaInsets();
  const [preview, setPreview] = useState<{
    parsed: ParsedTransaction;
    sharedContent: SharedContent;
  } | null>(null);
  const [toast, setToast] = useState<ImportToastState | null>(null);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (next: ImportToastState, withUndo: boolean) => {
    setToast(next);
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    dismissTimer.current = setTimeout(
      () => setToast(null),
      withUndo ? TOAST_UNDO_DISMISS_MS : TOAST_AUTO_DISMISS_MS
    );
  };

  useEffect(() => {
    const unsubscribe = onImportEvent((event) => {
      switch (event.type) {
        case "needs_review":
          setPreview({ parsed: event.parsed, sharedContent: event.sharedContent });
          break;
        case "auto_saved":
          showToast({ kind: "saved", transaction: event.transaction }, true);
          break;
        case "duplicate_ignored":
          showToast({ kind: "duplicate", transaction: event.transaction }, false);
          break;
        case "transaction_removed":
          showToast({ kind: "removed" }, false);
          break;
        case "unrecognized":
          showToast({ kind: "unrecognized", reason: event.reason }, false);
          break;
      }
    });
    return unsubscribe;
  }, []);

  useEffect(
    () => () => {
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
    },
    []
  );

  const handleUndo = async (transaction: Parameters<typeof deleteLocalTransaction>[0]) => {
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    setToast(null);
    try {
      await deleteLocalTransaction(transaction);
      emitImportEvent({ type: "transaction_removed" });
      processOfflineSyncQueue();
    } catch (e) {
      console.error("Failed to undo imported transaction:", e);
    }
  };

  return (
    <>
      <View
        pointerEvents="box-none"
        style={[styles.toastHost, { top: insets.top + 8 }]}
      >
        <ImportStatusToast
          toast={toast}
          onUndo={handleUndo}
          onDismiss={() => setToast(null)}
        />
      </View>

      <TransactionPreviewSheet
        visible={preview !== null}
        parsed={preview?.parsed ?? null}
        sharedContent={preview?.sharedContent ?? null}
        onClose={() => setPreview(null)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  toastHost: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 1000,
  },
});
