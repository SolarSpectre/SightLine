import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";

/**
 * Placeholder shell only — no practice UI yet.
 * Screens will live under src/ui and call application use-cases only.
 */
export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Sightline</Text>
      <Text style={styles.subtitle}>Practice-Core Hub scaffold</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f1419",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  title: {
    color: "#f4f7fb",
    fontSize: 32,
    fontWeight: "700",
    marginBottom: 8,
  },
  subtitle: {
    color: "#9aa7b5",
    fontSize: 16,
  },
});
