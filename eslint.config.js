const { defineConfig } = require("eslint/config");
const expo = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expo,
  { ignores: ["dist/**", "_spikes/**"] },
  { settings: { "import/resolver": { typescript: { project: "./tsconfig.json" } } } },
]);
