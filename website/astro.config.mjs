import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://ringops.link",
  output: "static",
  trailingSlash: "never",
  build: {
    format: "file",
    inlineStylesheets: "always",
  },
});
