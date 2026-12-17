export {};
if (process.env.LL_SPLIT_TESTS === "1") {
  process.env.LL_TEST_SLICE = "1/3";
} else {
  delete process.env.LL_TEST_SLICE;
}
await import("./pipeline-test-companion-routes.suite");