import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Instrument } from "../../domain";
import { colors, space } from "../theme";

type Props = {
  onChoose: (instrument: Instrument) => void;
};

export function OnboardingScreen({ onChoose }: Props) {
  return (
    <View style={styles.screen}>
      <Text style={styles.brand}>Sightline</Text>
      <Text style={styles.headline}>Choose how you practice</Text>
      <Text style={styles.sub}>
        Sight reading first. Piano taps or voice self-grade for this MVP.
      </Text>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Practice piano"
        onPress={() => onChoose("piano")}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <Text style={styles.cardTitle}>Piano</Text>
        <Text style={styles.cardBody}>Tap pitches on a pad</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Practice voice"
        onPress={() => onChoose("voice")}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <Text style={styles.cardTitle}>Voice</Text>
        <Text style={styles.cardBody}>Self-grade each phrase</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: space.lg,
    paddingTop: 72,
    gap: space.md,
  },
  brand: {
    color: colors.accent,
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  headline: {
    color: colors.text,
    fontSize: 32,
    fontWeight: "700",
    lineHeight: 38,
  },
  sub: {
    color: colors.textMuted,
    fontSize: 16,
    lineHeight: 22,
    marginBottom: space.md,
  },
  card: {
    backgroundColor: colors.bgElevated,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: space.lg,
  },
  pressed: {
    borderColor: colors.accent,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 4,
  },
  cardBody: {
    color: colors.textMuted,
    fontSize: 15,
  },
});
