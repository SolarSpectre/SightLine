import { StyleSheet, Text, View } from "react-native";
import type { Attempt } from "../../domain";
import { colors, space } from "../theme";

const LABEL: Record<Attempt["result"], string> = {
  hit: "Hit",
  miss: "Miss",
  partial: "Partial",
};

const TONE: Record<Attempt["result"], string> = {
  hit: colors.hit,
  miss: colors.miss,
  partial: colors.partial,
};

export function FeedbackBanner({ result }: { result: Attempt["result"] }) {
  return (
    <View
      style={[styles.banner, { borderColor: TONE[result] }]}
      accessibilityRole="summary"
    >
      <Text style={[styles.label, { color: TONE[result] }]}>
        {LABEL[result]}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    backgroundColor: colors.bgElevated,
    alignItems: "center",
  },
  label: {
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
});
