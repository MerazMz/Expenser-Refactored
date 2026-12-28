/**
 * React bridge between `expo-share-intent`'s hook API and the singleton
 * `shareIntakeService`. Mount once near the app root; the hook handles both
 * warm (onNewIntent) and cold-start intent delivery.
 */

import React, { useEffect, useRef } from "react";
import { useShareIntent } from "expo-share-intent";
import { handleRawShareIntent } from "./shareIntakeService";

export const ShareIntentBridge: React.FC = () => {
  const { shareIntent, hasShareIntent, resetShareIntent, error } = useShareIntent({
    resetOnBackground: false, // we consume + reset explicitly after processing
  });
  const processingRef = useRef(false);

  useEffect(() => {
    if (!hasShareIntent || processingRef.current) return;
    if (!shareIntent?.text && !shareIntent?.files?.length) return;

    processingRef.current = true;
    handleRawShareIntent({
      text: shareIntent.text ?? undefined,
      files: shareIntent.files ?? undefined,
      meta: shareIntent.meta ?? undefined,
    })
      .then((handled) => {
        if (handled) {
          // Clear the native intent so a later foreground refresh doesn't
          // re-deliver the same share.
          resetShareIntent(true);
        }
      })
      .finally(() => {
        processingRef.current = false;
      });
  }, [hasShareIntent, shareIntent, resetShareIntent]);

  if (error) {
    console.log("Share intent error:", error);
  }

  return null;
};
