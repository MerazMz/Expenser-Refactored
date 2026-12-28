import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Modal,
  Platform,
  ActivityIndicator,
} from "react-native";
import { AlertTriangle, Camera, FileText, X } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useAppTheme } from "../theme/ThemeContext";
import { useAuth } from "../context/AuthContext";
import { useAccount } from "../context/AccountContext";
import { TRANSACTION_CATEGORIES } from "../transactions/types";
import { checkDuplicateForParsed, commitTransaction } from "../transactions/importPipeline";
import type { ParsedTransaction, SharedContent, TransactionDirection } from "../transactions/types";

interface TransactionPreviewSheetProps {
  visible: boolean;
  parsed: ParsedTransaction | null;
  sharedContent: SharedContent | null;
  onClose: () => void;
}

/**
 * Bottom sheet for reviewing an extracted transaction before saving.
 * Any field the user corrects is recorded as a learning signal on save.
 */
export const TransactionPreviewSheet: React.FC<TransactionPreviewSheetProps> = ({
  visible,
  parsed,
  sharedContent,
  onClose,
}) => {
  const { colors, isDark } = useAppTheme();
  const { user } = useAuth();
  const { activeAccount } = useAccount();

  const [amountText, setAmountText] = useState("");
  const [direction, setDirection] = useState<TransactionDirection>("spent");
  const [counterparty, setCounterparty] = useState("");
  const [category, setCategory] = useState<string>("Other");
  const [duplicateOf, setDuplicateOf] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const currency = activeAccount?.currency === "USD" ? "$" : activeAccount?.currency === "EUR" ? "€" : "₹";

  // Seed the form whenever a new preview arrives.
  useEffect(() => {
    if (visible && parsed) {
      setAmountText(parsed.amount ? String(parsed.amount) : "");
      setDirection(parsed.direction ?? "spent");
      setCounterparty(parsed.counterparty ?? "");
      setCategory(parsed.category ?? "Other");
      setDuplicateOf(null);

      if (user?.uid) {
        checkDuplicateForParsed(
          { userId: user.uid, accountId: activeAccount?.id ?? "" },
          parsed
        )
          .then((dup) => {
            if (dup) {
              setDuplicateOf(`${dup.counterparty || "Unknown"} · ${currency}${dup.amount}`);
            }
          })
          .catch(() => {});
      }
    }
  }, [visible, parsed]);

  if (!parsed) return null;

  const parsedAmount = parseFloat(amountText.replace(/[^0-9.]/g, "")) || 0;

  const handleSave = async () => {
    if (!user?.uid || !activeAccount || !sharedContent) return;
    if (parsedAmount <= 0) return;

    setIsSaving(true);
    try {
      if (Platform.OS !== "web") {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      }
      const edited = {
        ...parsed,
        amount: parsedAmount,
        direction,
        counterparty: counterparty.trim(),
        category,
      };
      await commitTransaction(
        { userId: user.uid, accountId: activeAccount.id },
        edited,
        sharedContent
      );
      onClose();
    } catch (e) {
      console.error("Failed to save imported transaction:", e);
    } finally {
      setIsSaving(false);
    }
  };

  const SourceBadge = () => (
    <View
      style={[
        styles.sourceBadge,
        {
          backgroundColor: isDark ? "rgba(39, 39, 42, 0.8)" : "#f4f4f5",
          borderColor: isDark ? "rgba(63, 63, 70, 0.6)" : "#e4e4e7",
        },
      ]}
    >
      {sharedContent?.source === "screenshot" ? (
        <Camera size={11} color={isDark ? "#a1a1aa" : "#71717a"} />
      ) : (
        <FileText size={11} color={isDark ? "#a1a1aa" : "#71717a"} />
      )}
      <Text style={[styles.sourceBadgeText, { color: isDark ? "#a1a1aa" : "#71717a" }]}>
        {sharedContent?.source === "screenshot" ? "Screenshot" : sharedContent?.sourceApp || "Shared text"}
      </Text>
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheetOverlay}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View
          style={[
            styles.sheetContent,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" bounces={false}>
            <View style={[styles.dragHandle, { backgroundColor: colors.cardBorder }]} />

            {/* Header */}
            <View style={styles.sheetHeader}>
              <View>
                <View
                  style={[
                    styles.titleBadge,
                    { backgroundColor: isDark ? "rgba(5, 46, 22, 0.5)" : "#e8f6ed" },
                  ]}
                >
                  <Text style={styles.titleBadgeText}>REVIEW IMPORT</Text>
                </View>
                <Text style={[styles.sheetTitle, { color: colors.text }]}>
                  Confirm Transaction
                </Text>
              </View>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <X size={18} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <SourceBadge />

            {/* Duplicate warning */}
            {duplicateOf && (
              <View
                style={[
                  styles.duplicateBanner,
                  {
                    backgroundColor: isDark ? "rgba(234, 179, 8, 0.12)" : "#fefce8",
                    borderColor: isDark ? "rgba(234, 179, 8, 0.4)" : "#fde047",
                  },
                ]}
              >
                <AlertTriangle size={14} color="#ca8a04" />
                <Text style={[styles.duplicateText, { color: isDark ? "#fde047" : "#854d0e" }]} numberOfLines={2}>
                  Possible duplicate of {duplicateOf}. Save anyway only if it's a different payment.
                </Text>
              </View>
            )}

            {/* Amount */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.text }]}>Amount</Text>
              <View
                style={[
                  styles.amountInputRow,
                  { backgroundColor: colors.inputBg, borderColor: colors.inputBorder },
                ]}
              >
                <Text style={[styles.currencyPrefix, { color: colors.textMuted }]}>{currency}</Text>
                <TextInput
                  style={[styles.amountInput, { color: colors.text }]}
                  placeholder="0"
                  placeholderTextColor={colors.textSubtle}
                  keyboardType="decimal-pad"
                  value={amountText}
                  onChangeText={(v) => setAmountText(v.replace(/[^0-9.]/g, ""))}
                  autoFocus
                />
              </View>
            </View>

            {/* Direction toggle */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.text }]}>Type</Text>
              <View style={styles.directionRow}>
                {(["spent", "received"] as TransactionDirection[]).map((dir) => {
                  const selected = direction === dir;
                  return (
                    <TouchableOpacity
                      key={dir}
                      onPress={() => setDirection(dir)}
                      activeOpacity={0.8}
                      style={[
                        styles.directionChip,
                        {
                          backgroundColor: selected
                            ? dir === "spent"
                              ? colors.primary
                              : "#3b82f6"
                            : colors.inputBg,
                          borderColor: selected
                            ? "transparent"
                            : colors.inputBorder,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.directionChipText,
                          { color: selected ? "#ffffff" : colors.text },
                        ]}
                      >
                        {dir === "spent" ? "Money Spent" : "Money Received"}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Counterparty */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.text }]}>
                {direction === "spent" ? "Paid To" : "Received From"}
              </Text>
              <TextInput
                style={[
                  styles.textInput,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: colors.inputBorder,
                    color: colors.text,
                  },
                ]}
                placeholder={direction === "spent" ? "Merchant or person" : "Sender"}
                placeholderTextColor={colors.textSubtle}
                value={counterparty}
                onChangeText={setCounterparty}
              />
            </View>

            {/* Category chips */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.text }]}>Category</Text>
              <View style={styles.categoryWrap}>
                {TRANSACTION_CATEGORIES.map((cat) => {
                  const selected = category === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      onPress={() => setCategory(cat)}
                      activeOpacity={0.7}
                      style={[
                        styles.categoryChip,
                        {
                          backgroundColor: selected ? colors.primary : colors.inputBg,
                          borderColor: selected ? "transparent" : colors.inputBorder,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.categoryChipText,
                          { color: selected ? "#ffffff" : colors.text },
                        ]}
                      >
                        {cat}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Target account (read-only summary) */}
            <View
              style={[
                styles.accountRow,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.inputBorder,
                },
              ]}
            >
              <View
                style={[styles.accountDot, { backgroundColor: activeAccount?.color || "#10b981" }]}
              />
              <Text style={[styles.accountName, { color: colors.text }]} numberOfLines={1}>
                {activeAccount?.name || "Default Account"}
              </Text>
              <Text style={[styles.accountHint, { color: colors.textMuted }]}>Active account</Text>
            </View>

            {/* Actions */}
            <View style={styles.sheetActions}>
              <TouchableOpacity
                onPress={onClose}
                style={[styles.sheetCancelBtn, { borderColor: colors.cardBorder }]}
              >
                <Text style={[styles.sheetCancelText, { color: colors.text }]}>Discard</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleSave}
                disabled={isSaving || parsedAmount <= 0}
                style={[styles.sheetSaveBtn, { backgroundColor: colors.primary, opacity: parsedAmount > 0 ? 1 : 0.5 }]}
              >
                {isSaving ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <Text style={styles.sheetSaveText}>Save Transaction</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  sheetOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    justifyContent: "flex-end",
  },
  sheetContent: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    maxHeight: "88%",
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: Platform.OS === "ios" ? 40 : 24,
  },
  dragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  titleBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginBottom: 4,
  },
  titleBadgeText: {
    fontFamily: "Outfit_700Bold",
    fontSize: 9.5,
    color: "#15803d",
    textTransform: "uppercase",
  },
  sheetTitle: {
    fontFamily: "Outfit_800ExtraBold",
    fontSize: 20,
  },
  closeBtn: {
    padding: 4,
  },
  sourceBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 12,
  },
  sourceBadgeText: {
    fontFamily: "Outfit_600SemiBold",
    fontSize: 10.5,
  },
  duplicateBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
  },
  duplicateText: {
    fontFamily: "Outfit_500Medium",
    fontSize: 11.5,
    flex: 1,
    lineHeight: 16,
  },
  inputGroup: {
    marginBottom: 14,
  },
  inputLabel: {
    fontFamily: "Outfit_700Bold",
    fontSize: 12,
    marginBottom: 6,
  },
  amountInputRow: {
    flexDirection: "row",
    alignItems: "center",
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  currencyPrefix: {
    fontFamily: "Outfit_800ExtraBold",
    fontSize: 18,
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    height: "100%",
    fontFamily: "Outfit_800ExtraBold",
    fontSize: 18,
  },
  directionRow: {
    flexDirection: "row",
    gap: 8,
  },
  directionChip: {
    flex: 1,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  directionChipText: {
    fontFamily: "Outfit_700Bold",
    fontSize: 12.5,
  },
  textInput: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  categoryWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  categoryChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
  },
  categoryChipText: {
    fontFamily: "Outfit_600SemiBold",
    fontSize: 11.5,
  },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 14,
  },
  accountDot: {
    width: 18,
    height: 18,
    borderRadius: 6,
    marginRight: 9,
  },
  accountName: {
    fontFamily: "Outfit_600SemiBold",
    fontSize: 13,
    flexShrink: 1,
    flex: 1,
  },
  accountHint: {
    fontFamily: "Outfit_400Regular",
    fontSize: 10.5,
  },
  sheetActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
    marginBottom: 10,
  },
  sheetCancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetCancelText: {
    fontFamily: "Outfit_700Bold",
    fontSize: 13,
  },
  sheetSaveBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetSaveText: {
    fontFamily: "Outfit_700Bold",
    fontSize: 13,
    color: "#ffffff",
  },
});
