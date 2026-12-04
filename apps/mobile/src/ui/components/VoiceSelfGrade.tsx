import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, space } from "../theme";

type Props = {
  disabled?: boolean;
  onGrade: (choice: "hit" | "miss") => void;
};

export function VoiceSelfGrade({ disabled, onGrade }: Props) {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="I got it"
        disabled={disabled}
        onPress={() => onGrade("hit")}
        style={({ pressed }) => [
          styles.btn,
          styles.hit,
          (pressed || disabled) && styles.dim,
        ]}
      >
        <Text style={styles.btnText}>Got it</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="I missed it"
        disabled={disabled}
        onPress={() => onGrade("miss")}
        style={({ pressed }) => [
          styles.btn,
          styles.miss,
          (pressed || disabled) && styles.dim,
        ]}
      >
        <Text style={styles.btnText}>Missed</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: space.md,
  },
  btn: {
    flex: 1,
    paddingVertical: space.md,
    borderRadius: 12,
    alignItems: "center",
  },
  hit: {
    backgroundColor: colors.accentDim,
  },
  miss: {
    backgroundColor: "#4a2222",
  },
  dim: {
    opacity: 0.55,
  },
  btnText: {
    color: colors.text,
    fontSize: 17,
    fontWeight: "600",
  },
});
