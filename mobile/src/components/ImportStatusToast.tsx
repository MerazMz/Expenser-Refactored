import React from "react";
import { View, Text, TouchableOpacity, StyleSheet, Animated } from "react-native";
import { CheckCircle2, Copy, Undo2, XCircle } from "lucide-react-native";
import { useAppTheme } from "../theme/ThemeContext";
import type { Transaction } from "../transactions/types";

export type ImportToastState =
  | { kind: "saved"; transaction: Transaction }
  | { kind: "duplicate"; transaction: Transaction }
  | { kind: "removed" }
  | { kind: "unrecognized"; reason: string };

interface ImportStatusToastProps {
  toast: ImportToastState | null;
  onUndo: (transaction: Transaction) => void;
  onDismiss: () => void;
}

/**
 * Lightweight in-app banner for import outcomes (no toast dependency):
 * auto-save confirmations with Undo, duplicate notices, and failures.
 */
export const ImportStatusToast: React.FC<ImportStatusToastProps> = ({
  toast,
  onUndo,
  onDismiss,
}) => {
  const { colors, isDark } = useAppTheme();

  if (!toast) return null;

  const isSuccess = toast.kind === "saved";
  const isWarning = toast.kind === "duplicate";
  const isError = toast.kind === "unrecognized";

  const accent = isError ? colors.accentRed : isWarning ? "#eab308" : colors.accentGreen;

  const message =
    toast.kind === "saved"
      ? `Imported ${formatLabel(toast.transaction)}`
      : toast.kind === "duplicate"
      ? `Duplicate ignored — ${formatLabel(toast.transaction)} already recorded`
      : toast.kind === "removed"
      ? "Imported transaction removed"
      : toast.reason;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.wrapper]}
    >
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={onDismiss}
        style={[
          styles.container,
          {
            backgroundColor: isDark ? "#18181b" : "#ffffff",
            borderColor: isDark ? "rgba(39, 39, 42, 0.9)" : "#e4dfd3",
          },
        ]}
      >
        <View style={[styles.iconBox, { backgroundColor: `${accent}22` }]}>
          {isSuccess ? (
            <CheckCircle2 size={16} color={accent} />
          ) : isWarning ? (
            <Copy size={16} color={accent} />
          ) : (
            <XCircle size={16} color={accent} />
          )}
        </View>

        <Text
          style={[styles.message, { color: isDark ? "#f4f4f5" : "#18181b" }]}
          numberOfLines={2}
        >
          {message}
        </Text>

        {toast.kind === "saved" && (
          <TouchableOpacity
            onPress={() => onUndo(toast.transaction)}
            style={[styles.undoBtn, { borderColor: isDark ? "#3f3f46" : "#d4d4d8" }]}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          >
            <Undo2 size={13} color={accent} />
            <Text style={[styles.undoText, { color: accent }]}>Undo</Text>
          </TouchableOpacity>
        )}
      </TouchableOpacity>
    </Animated.View>
  );
};

function formatLabel(txn: Transaction): string {
  const amount = `₹${txn.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return txn.counterparty ? `${amount} to ${txn.counterparty}` : amount;
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 100,
  },
  container: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginHorizontal: 18,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 6,
  },
  iconBox: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  message: {
    fontFamily: "Outfit_600SemiBold",
    fontSize: 12.5,
    flex: 1,
    lineHeight: 17,
  },
  undoBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
    borderWidth: 1,
    marginLeft: 8,
  },
  undoText: {
    fontFamily: "Outfit_700Bold",
    fontSize: 11.5,
  },
});
