/**
 * On-device OCR for shared images, backed by the official `expo-text-recognition`
 * module (Google ML Kit on Android). Screenshots never leave the device.
 *
 * Kept as a thin isolated module so the text-import path never depends on
 * ML Kit availability.
 *
 * Share payloads arrive in several shapes:
 *  - `file:///…` or `/data/…` — a real file, OCR reads it directly
 *  - `content://…` — a provider URI (Photos/Gallery shares); the native OCR
 *    module can only decode real files, so the image is copied into the app
 *    cache first (with a base64 fallback if copying is refused).
 */

import { getTextFromFrame } from "expo-text-recognition";
import * as FileSystem from "expo-file-system/legacy";
import { Platform } from "react-native";

export interface OcrResult {
  text: string;
  /** What the OCR stage did, for the Settings → "View Last Share" debug view. */
  debug: string;
}

export async function extractTextFromImage(fileUri: string): Promise<OcrResult> {
  if (Platform.OS === "web") {
    return { text: "", debug: "OCR unavailable on web" };
  }

  try {
    const { input, isBase64, debug } = await resolveImageInput(fileUri);
    const blocks = await getTextFromFrame(input, isBase64);
    const text = Array.isArray(blocks) ? blocks.filter(Boolean).join("\n").trim() : "";

    if (!text) {
      return {
        text: "",
        debug: `${debug} → ML Kit returned no text blocks`,
      };
    }
    return { text, debug: `${debug} → ${blocks.length} text block(s)` };
  } catch (e: any) {
    return {
      text: "",
      debug: `OCR failed: ${e?.message ?? e}`,
    };
  }
}

/** Turn any shared image reference into something the native module can decode. */
async function resolveImageInput(
  fileUri: string
): Promise<{ input: string; isBase64: boolean; debug: string }> {
  // Real file path (file:// URI or plain path) — decode directly.
  if (!fileUri.startsWith("content://")) {
    const plainPath = fileUri.replace(/^file:\/\//, "");
    return { input: plainPath, isBase64: false, debug: "file share" };
  }

  // content:// provider URI — try copying into our own cache first.
  const cacheDir = FileSystem.cacheDirectory ?? "";
  const ext = fileUri.includes(".") ? fileUri.split(".").pop()?.slice(0, 5) : undefined;
  const target = `${cacheDir}ocr_${Date.now()}.${ext && /^[a-z0-9]{1,5}$/i.test(ext) ? ext : "png"}`;
  try {
    await FileSystem.copyAsync({ from: fileUri, to: target });
    const info = await FileSystem.getInfoAsync(target);
    if (info.exists && (info as any).size > 0) {
      return {
        input: target.replace(/^file:\/\//, ""),
        isBase64: false,
        debug: `content URI → copied to cache (${formatSize((info as any).size)})`,
      };
    }
    return { input: "", isBase64: false, debug: "content URI → cache copy produced an empty file" };
  } catch (copyError: any) {
    // Fallback: stream the provider content as base64 into the OCR module.
    try {
      const base64 = await FileSystem.readAsStringAsync(fileUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (!base64) {
        return { input: "", isBase64: false, debug: "content URI unreadable (empty base64)" };
      }
      return {
        input: base64,
        isBase64: true,
        debug: `content URI → base64 stream (${formatSize(Math.round((base64.length * 3) / 4))})`,
      };
    } catch (readError: any) {
      return {
        input: "",
        isBase64: false,
        debug: `content URI unreadable (copy: ${copyError?.message ?? copyError}; read: ${
          readError?.message ?? readError
        })`,
      };
    }
  }
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

/** Remove OCR temp files copied into the app cache by the share listener. */
export async function cleanupOcrFiles(files: string[]): Promise<void> {
  const cacheDir = FileSystem.cacheDirectory ?? "";
  for (const uri of files) {
    try {
      if (uri.startsWith(cacheDir)) {
        await FileSystem.deleteAsync(uri, { idempotent: true });
      }
    } catch (e) {
      // Temp cleanup is best-effort.
    }
  }
}
