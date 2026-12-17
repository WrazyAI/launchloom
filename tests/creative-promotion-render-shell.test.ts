export {};
if (process.env.LL_SPLIT_TESTS === "1") {
  process.env.LL_TEST_SLICE = "1/2";
} else {
  delete process.env.LL_TEST_SLICE;
}
await import("./creative-promotion-render-shell.suite");