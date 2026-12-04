const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  ...expoConfig,
  {
    ignores: ["dist/*", "coverage/*", "node_modules/*", ".expo/*"],
  },
  {
    files: ["src/domain/**/*.ts", "src/ports/**/*.ts"],
    rules: {
      // Domain and ports stay free of React Native / UI coupling.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react-native", "react-native/*", "expo", "expo-*"],
              message:
                "domain/ and ports/ must stay pure — no Expo or React Native imports.",
            },
          ],
        },
      ],
    },
  },
]);
