import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "sendgrid-test",
  cacheFolder: ".antelope/cache",
  logging: {
    channelFilter: {
      "*": "INFO",
    },
  },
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
