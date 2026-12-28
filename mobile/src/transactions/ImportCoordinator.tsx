/**
 * Glue between authentication/account state and the import pipeline.
 * Mounted once inside the providers; subscribes to OS shares while a user
 * with an active account is available, and replays a share that arrived
 * before sign-in (e.g. cold start from the share sheet).
 *
 * No UI of its own — results surface through the import event bus.
 */

import React, { useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useAccount } from "../context/AccountContext";
import { processOfflineSyncQueue } from "../services/syncManager";
import { onSharedContent, restorePendingShare } from "./shareIntakeService";
import { processSharedContent } from "./importPipeline";
import { isSmartImportEnabled } from "./importSettings";

export const ImportCoordinator: React.FC = () => {
  const { user } = useAuth();
  const { activeAccount } = useAccount();
  const userId = user?.uid;
  const accountId = activeAccount?.id;

  useEffect(() => {
    if (!userId || !accountId) return;
    let cancelled = false;

    const runPipeline = async (content: Parameters<typeof processSharedContent>[0]) => {
      if (cancelled) return;
      if (!(await isSmartImportEnabled())) return;
      await processSharedContent(content, { userId, accountId });
      processOfflineSyncQueue();
    };

    const unsubscribe = onSharedContent(runPipeline);

    // A share that cold-started the app before sign-in/account load.
    restorePendingShare().then((pending) => {
      if (pending) runPipeline(pending);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [userId, accountId]);

  return null;
};
