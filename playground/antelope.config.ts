import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "sendgrid-playground",
  logging: {
    channelFilter: {
      "*": "INFO",
    },
  },
  modules: {
    sendgrid: {
      source: {
        type: "local",
        path: "..",
        installCommand: ["pnpm install", "npx tsc"],
      },
      config: {
        apiKey: "",
        defaultSender: {
          email: "",
          name: "AntelopeJS",
        },
      },
    },
    playground: {
      source: {
        type: "local",
        path: ".",
        installCommand: ["pnpm install", "npx tsc"],
      },
    },
  },
  envOverrides: {
    SENDGRID_API_KEY: "modules.sendgrid.config.apiKey",
    SENDGRID_SENDER: "modules.sendgrid.config.defaultSender.email",
  },
});
