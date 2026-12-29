/**
 * Singleton intake point for OS share intents, wrapping `expo-share-intent`
 * behind a stable, UI-free interface so the transport can be swapped without
 * touching the pipeline.
 *
 * Responsibilities:
 *  - normalise raw share payloads into `SharedContent`
 *  - queue content that arrives before the user is signed in (persisted in
 *    AsyncStorage) and replay it once a consumer attaches
 *  - fan shares out to subscribers (the import coordinator)
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import type { SharedContent } from "./types";

const PENDING_SHARE_KEY = "@expenser_pending_share";
/** Debug aid: keeps the last received share so the UI can surface it. */
const LAST_SHARE_KEY = "@expenser_last_share_debug";

type ShareListener = (content: SharedContent) => void;

let listeners: Set<ShareListener> = new Set();
let pendingContent: SharedContent | null = null;

export function onSharedContent(listener: ShareListener): () => void {
  listeners.add(listener);

  // Replay anything that arrived before a consumer was ready (cold start
  // while logged out, or the app was backgrounded mid-flow).
  if (pendingContent) {
    const content = pendingContent;
    pendingContent = null;
    AsyncStorage.removeItem(PENDING_SHARE_KEY).catch(() => {});
    // Deliver asynchronously so subscribers can subscribe safely in effects.
    setTimeout(() => deliver(content), 0);
  }

  return () => {
    listeners.delete(listener);
  };
}

function deliver(content: SharedContent): void {
  listeners.forEach((listener) => {
    try {
      listener(content);
    } catch (e) {
      console.log("Error in share listener:", e);
    }
  });
}

/**
 * Entry point used by the React bridge around `useShareIntent`.
 * Returns true when the payload contained something we can process.
 */
export async function handleRawShareIntent(payload: {
  text?: string | null;
  files?: { path: string; mimeType: string }[] | null;
  meta?: Record<string, string | undefined> | null;
}): Promise<boolean> {
  if (Platform.OS === "web") return false;

  const images = (payload.files ?? []).filter((f) => f.mimeType?.startsWith("image/"));

  let content: SharedContent | null = null;
  if (payload.text && payload.text.trim()) {
    content = {
      source: "share_text",
      text: payload.text,
      sourceApp: payload.meta?.["packageName"] ?? payload.meta?.["sourceApp"],
    };
  } else if (images.length > 0) {
    content = {
      source: "screenshot",
      files: images.map((f) => f.path),
      sourceApp: payload.meta?.["packageName"] ?? payload.meta?.["sourceApp"],
    };
  }

  if (!content) return false;

  // Always record what arrived so misparses can be diagnosed from the app.
  AsyncStorage.setItem(
    LAST_SHARE_KEY,
    JSON.stringify({ ...content, text: content.text?.slice(0, 2000) })
  ).catch(() => {});

  const hasConsumer = listeners.size > 0;
  if (hasConsumer) {
    deliver(content);
  } else {
    // No consumer yet (login screen, onboarding) — persist for replay.
    pendingContent = content;
    try {
      await AsyncStorage.setItem(PENDING_SHARE_KEY, JSON.stringify(content));
    } catch (e) {
      console.log("Failed to persist pending share:", e);
    }
  }
  return true;
}

/** Restore a share that was persisted before any consumer attached. */
export async function restorePendingShare(): Promise<SharedContent | null> {  if (pendingContent) {
    const content = pendingContent;
    pendingContent = null;
    await AsyncStorage.removeItem(PENDING_SHARE_KEY).catch(() => {});
    return content;
  }
  try {
    const raw = await AsyncStorage.getItem(PENDING_SHARE_KEY);
    if (!raw) return null;
    await AsyncStorage.removeItem(PENDING_SHARE_KEY);
    return JSON.parse(raw) as SharedContent;
  } catch (e) {
    console.log("Failed to restore pending share:", e);
    return null;
  }
}

/** Debug: the most recent share payload the app received (may be null). */
export async function getLastSharedContent(): Promise<SharedContent | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_SHARE_KEY);
    return raw ? (JSON.parse(raw) as SharedContent) : null;
  } catch {
    return null;
  }
}

/** Debug: attach extra diagnostic detail to the stored last-share record. */
export async function annotateLastShare(extra: Record<string, unknown>): Promise<void> {
  try {
    const current = await getLastSharedContent();
    if (current) {
      await AsyncStorage.setItem(
        LAST_SHARE_KEY,
        JSON.stringify({ ...current, ...extra })
      );
    }
  } catch {
    // Debug aid only.
  }
}
