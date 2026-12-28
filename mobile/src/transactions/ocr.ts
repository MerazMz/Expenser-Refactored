/**
 * On-device OCR for shared images, backed by the official `expo-text-recognition`
 * module (Google ML Kit on Android). Screenshots never leave the device.
 *
 * Kept as a thin isolated module so the text-import path never depends on
 * ML Kit availability.
 */

import { getTextFromFrame } from "expo-text-recognition";
import { Platform } from "react-native";

/**
 * Extract text blocks from a local image file URI.
 * Returns an empty string when OCR is unavailable or finds nothing.
 */
export async function extractTextFromImage(fileUri: string): Promise<string> {
  if (Platform.OS === "web") return "";
  try {
    const blocks = await getTextFromFrame(fileUri, false);
    if (!Array.isArray(blocks)) return "";
    return blocks.filter(Boolean).join("\n").trim();
  } catch (e) {
    console.log("OCR failed for shared image:", e);
    return "";
  }
}
