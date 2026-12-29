import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "sendgrid-test",
  modules: {
    local: {
      source: { type: "local", path: "." },
      config: { apiKey: "set-by-each-suite" },
    },
  },
  test: {
    folder: "dist/test",
  },
});
