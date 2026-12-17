import fs from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("main validation workflow", () => {
  it("runs the application suite on the nightly schedule", async () => {
    const source = await fs.readFile(".github/workflows/validate.yml", "utf8");
    // A scheduled run must exercise the unit suite and type check. The old
    // condition excluded `schedule`, so nightly success only proved the
    // rendered route fixtures ran while unit regressions stayed invisible.
    expect(source).toMatch(
      /\n  validate:\n    needs: classify\n    if: needs\.classify\.outputs\.runtime == 'true'/u,
    );
    expect(source).not.toContain("github.event_name != 'schedule'");
  });

  it("still marks scheduled and manual runs as full validation", async () => {
    const source = await fs.readFile(".github/workflows/validate.yml", "utf8");
    expect(source).toContain('if [ "$GITHUB_EVENT_NAME" = "schedule" ]');
    expect(source).toContain('echo "runtime=true" >> "$GITHUB_OUTPUT"');
    expect(source).toContain('echo "routes=true" >> "$GITHUB_OUTPUT"');
  });

  it("cancels stale pull-request validation runs", async () => {
    const source = await fs.readFile(".github/workflows/validate.yml", "utf8");
    expect(source).toContain("concurrency:");
    expect(source).toContain(
      "group: validate-${{ github.event.pull_request.number || github.ref }}",
    );
    expect(source).toContain(
      "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    );
  });

  it("shards the application suite while preserving the existing check names", async () => {
    const source = await fs.readFile(".github/workflows/validate.yml", "utf8");
    for (let index = 1; index <= 12; index += 1) {
      expect(source).toContain(`shard: "${index}/12"`);
    }
    expect(source).toContain('suffix: ""');
    expect(source).toContain('suffix: "-shard-2"');
    expect(source).toContain("name: validate${{ matrix.suffix }}");
    expect(source).toContain(
      "npx vitest run --dir tests --shard=${{ matrix.shard }} --maxWorkers=2",
    );
    expect(source.match(/npx vitest run --dir tests --shard=/gu)).toHaveLength(1);
  });

  it("runs rendered-route scenarios in parallel behind the route-fixtures check", async () => {
    const source = await fs.readFile(".github/workflows/validate.yml", "utf8");
    expect(source).toContain(
      "scenario: [trades-static, care-static, trades-authored]",
    );
    expect(source).toContain(
      "node scripts/verify-site-route-fixtures.mjs ${{ matrix.scenario }}",
    );
    expect(source).toContain("needs: [classify, route_fixtures_matrix]");
    expect(source).toContain(
      "MATRIX_RESULT: ${{ needs.route_fixtures_matrix.result }}",
    );
  });
});
