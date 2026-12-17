type VitestIt = typeof import("vitest")["it"];

/**
 * Optionally runs a deterministic slice of a test file's registrations.
 *
 * Heavy browser suites can be collected by several tiny wrapper files so
 * Vitest (and CI shards) can run their independent cases in parallel without
 * duplicating the shared harness. LL_TEST_SLICE is set by those wrappers only
 * in split mode; direct, focused test runs keep the full suite in one file.
 */
export function sliceTestIt(baseIt: VitestIt): VitestIt {
  const setting = process.env.LL_TEST_SLICE?.trim();
  if (!setting) return baseIt;

  const [indexText, countText] = setting.split("/");
  const index = Number(indexText);
  const count = Number(countText);
  if (
    !Number.isInteger(index) ||
    !Number.isInteger(count) ||
    index < 1 ||
    index > count
  )
    throw new Error(`Invalid LL_TEST_SLICE value: ${setting}`);

  let seen = 0;
  function claim() {
    seen += 1;
    return (seen - 1) % count === index - 1;
  }

  const wrapped = ((...args: unknown[]) => {
    if (!claim()) return undefined;
    return (baseIt as (...inner: unknown[]) => unknown)(...args);
  }) as VitestIt;

  for (const key of Object.keys(baseIt) as Array<keyof VitestIt>) {
    if (key === "each") continue;
    try {
      (wrapped as unknown as Record<string, unknown>)[key as string] = (
        baseIt as unknown as Record<string, unknown>
      )[key as string];
    } catch {
      // Read-only helper properties are not needed by sliced suites.
    }
  }

  (wrapped as unknown as Record<string, unknown>).each = (
    cases: unknown,
  ) => {
    const entries = Array.isArray(cases)
      ? cases
      : Object.entries(cases as Record<string, unknown>).map(
          ([key, value]) => ({ [key]: value }),
        );
    return (name: string, fn: (...args: unknown[]) => unknown, timeout?: number) => {
      for (const entry of entries) {
        if (!claim()) continue;
        (
          baseIt as unknown as {
            each: (items: unknown[]) => (
              title: string,
              body: (...args: unknown[]) => unknown,
              ms?: number,
            ) => unknown;
          }
        ).each([entry])(name, fn, timeout);
      }
    };
  };

  return wrapped;
}
