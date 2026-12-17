import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://captern.app",
  output: "static",
  trailingSlash: "never",
  build: {
    format: "file",
    inlineStylesheets: "always",
  },
});
