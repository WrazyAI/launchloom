import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Slice wrappers are only collected during the split full-suite run.
    // Focused runs use the original test paths and keep every case in-file.
    exclude:
      process.env.LL_SPLIT_TESTS === "1"
        ? configDefaults.exclude
        : [...configDefaults.exclude, "tests/**/*-slice-*.test.ts"],
  },
});
