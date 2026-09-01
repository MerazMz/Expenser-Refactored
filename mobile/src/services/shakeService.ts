import { Accelerometer } from "expo-sensors";
import * as Haptics from "expo-haptics";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

const SHAKE_ENABLED_KEY = "@expenser_shake_to_add_enabled";
const SHAKE_THRESHOLD = 2.4; // Acceleration magnitude threshold (G-force)
const SHAKE_COOLDOWN_MS = 1500; // 1.5s cooldown between consecutive shakes

let subscription: any = null;
let lastShakeTime = 0;
let isCurrentlyEnabled = true;

/**
 * Check if Shake to Add Expense is enabled by the user (defaults to true)
 */
export async function isShakeToAddEnabled(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(SHAKE_ENABLED_KEY);
    if (val === null) return true; // Enabled by default
    return val === "true";
  } catch (e) {
    return true;
  }
}

/**
 * Update user preference for Shake to Add Expense
 */
export async function setShakeToAddEnabled(enabled: boolean): Promise<void> {
  try {
    isCurrentlyEnabled = enabled;
    await AsyncStorage.setItem(SHAKE_ENABLED_KEY, enabled ? "true" : "false");
    if (!enabled && subscription) {
      subscription.remove();
      subscription = null;
    }
  } catch (e) {
    console.error("Failed to save shake setting:", e);
  }
}

/**
 * Request sensor permissions where applicable (e.g. iOS / Web)
 */
export async function checkAndRequestSensorPermissions(): Promise<boolean> {
  if (Platform.OS === "web") return false;
  try {
    const isAvailable = await Accelerometer.isAvailableAsync();
    if (!isAvailable) {
      console.log("Accelerometer is not available on this device");
      return false;
    }

    if (Accelerometer.requestPermissionsAsync) {
      const { status } = await Accelerometer.requestPermissionsAsync();
      return status === "granted";
    }
    return true;
  } catch (e) {
    console.warn("Sensor permission check:", e);
    return true;
  }
}

/**
 * Initialize shake detection listener with battery-friendly sampling and debounce
 */
export function initShakeService(onShake: () => void): () => void {
  if (Platform.OS === "web") {
    return () => {};
  }

  isShakeToAddEnabled().then((enabled) => {
    isCurrentlyEnabled = enabled;
    if (!enabled) return;

    checkAndRequestSensorPermissions().then((granted) => {
      if (!granted) return;

      // Set sample interval to 100ms (10Hz - highly responsive & low battery usage)
      Accelerometer.setUpdateInterval(100);

      if (subscription) {
        subscription.remove();
      }

      subscription = Accelerometer.addListener(({ x, y, z }) => {
        if (!isCurrentlyEnabled) return;

        // Calculate dynamic 3D acceleration magnitude
        const acceleration = Math.sqrt(x * x + y * y + z * z);
        const now = Date.now();

        if (acceleration >= SHAKE_THRESHOLD && now - lastShakeTime > SHAKE_COOLDOWN_MS) {
          lastShakeTime = now;

          // Provide satisfying tactile vibration feedback
          try {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          } catch (e) {
            // Haptics fallback ignore
          }

          // Trigger expense modal
          try {
            onShake();
          } catch (e) {
            console.error("Error executing shake callback:", e);
          }
        }
      });
    });
  });

  return () => {
    if (subscription) {
      subscription.remove();
      subscription = null;
    }
  };
}
