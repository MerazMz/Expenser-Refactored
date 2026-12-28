/**
 * User preferences for Smart Transaction Import, persisted locally like the
 * shake-to-add and daily-reminder settings.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

const ENABLED_KEY = "@expenser_smart_import_enabled";
const AUTO_SAVE_KEY = "@expenser_smart_import_autosave";

export async function isSmartImportEnabled(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(ENABLED_KEY);
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export async function setSmartImportEnabled(enabled: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(ENABLED_KEY, enabled ? "true" : "false");
  } catch (e) {
    console.error("Failed to save smart import setting:", e);
  }
}

export async function isAutoSaveEnabled(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(AUTO_SAVE_KEY);
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export async function setAutoSaveEnabled(enabled: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(AUTO_SAVE_KEY, enabled ? "true" : "false");
  } catch (e) {
    console.error("Failed to save auto-save setting:", e);
  }
}
