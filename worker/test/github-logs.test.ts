import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { fetchFailedStageLogs } from "../src/agent-follow-ups/github-logs";
import { network } from "./network";

const token = "ghp_test_token_123456789";
const apiKey = "sk_test_key_987654321";
const source = "https://github.com/WrazyAI/launchloom/actions/runs/123/attempts/1";

const job = {
  id: 456,
  name: "focused_test / focused",
  conclusion: "failure",
  steps: [
    { name: "Set up job", conclusion: "success", number: 1 },
    { name: "Run focused profile", conclusion: "failure", number: 11 },
  ],
};

function logFixture() {
  return [
    "2026-11-26T15:28:01.1382505Z ##[group]Run focused profile",
    "2026-11-26T15:28:01.1383236Z \u001b[36;1mnode scripts/run-pipeline-test.mjs\u001b[0m",
    "2026-11-26T15:28:01.4646885Z   OPENCODE_GO_API_KEY: ***",
    `2026-11-26T15:28:01.4646885Z   LEAKED_TOKEN: ${token}`,
    "2026-11-26T18:19:20.5724528Z {\"profile\":\"full-preview\",\"verdict\":\"failed\",\"stages\":{\"creative\":\"failed\",\"technical\":\"failed\"}}",
    "2026-11-26T18:19:20.5931543Z ##[error]Process completed with exit code 1.",
    "2026-11-26T18:19:20.5931543Z Diagnostic URL: https://private.example.test/details?token=secret",
    `2026-11-26T18:19:20.5931543Z BODY: ${apiKey}`,
    "2026-11-26T18:19:20.5982840Z ##[endgroup]",
  ].join("\n");
}

describe("GitHub Actions failed-stage logs", () => {
  it("fetches a bounded, scrubbed excerpt from the failed job", async () => {
    network.use(
      http.get(
        "https://api.github.com/repos/WrazyAI/launchloom/actions/runs/123/attempts/1/jobs",
        () => HttpResponse.json({ total_count: 1, jobs: [job] }),
      ),
      http.get(
        "https://api.github.com/repos/WrazyAI/launchloom/actions/jobs/456/logs",
        () =>
          new HttpResponse(null, {
            status: 302,
            headers: { Location: "https://logs.example.test/job.log" },
          }),
      ),
      http.get("https://logs.example.test/job.log", () =>
        HttpResponse.text(logFixture()),
      ),
    );

    const result = await fetchFailedStageLogs({
      token,
      runId: "123",
      runAttempt: 1,
      stage: "creative",
      apiKey,
    });

    expect(result).toMatchObject({
      status: "fetched",
      source,
      job: "focused_test / focused",
      step: "Run focused profile",
    });
    expect(result.excerpt).toContain('"creative":"failed"');
    expect(result.excerpt).toContain("##[error]Process completed with exit code 1.");
    expect(result.excerpt).not.toContain(token);
    expect(result.excerpt).not.toContain(apiKey);
    expect(result.excerpt).not.toContain("private.example.test");
    expect(result.excerpt).not.toContain("LEAKED_TOKEN");
    expect(result.message).toContain("Fetched focused_test / focused");
  });

  it("falls back to the failed step when the stage marker is absent", async () => {
    network.use(
      http.get(
        "https://api.github.com/repos/WrazyAI/launchloom/actions/runs/124/attempts/1/jobs",
        () => HttpResponse.json({ total_count: 1, jobs: [job] }),
      ),
      http.get(
        "https://api.github.com/repos/WrazyAI/launchloom/actions/jobs/456/logs",
        () => HttpResponse.text(logFixture()),
      ),
    );

    const result = await fetchFailedStageLogs({
      token,
      runId: "124",
      runAttempt: 1,
      stage: "seo",
    });

    expect(result.status).toBe("fetched");
    expect(result.excerpt).toContain("##[error]Process completed with exit code 1.");
  });

  it("does not fetch when no run was recorded", async () => {
    const result = await fetchFailedStageLogs({
      token,
      runId: null,
      runAttempt: 1,
      stage: "creative",
    });
    expect(result).toMatchObject({
      status: "skipped",
      excerpt: null,
    });
  });

  it("reports unavailable when GitHub is not configured", async () => {
    const result = await fetchFailedStageLogs({
      runId: "123",
      runAttempt: 1,
      stage: "creative",
    });
    expect(result.status).toBe("unavailable");
    expect(result.message).toContain("not configured");
  });

  it("reports unavailable when the run jobs are missing", async () => {
    network.use(
      http.get(
        "https://api.github.com/repos/WrazyAI/launchloom/actions/runs/404/attempts/1/jobs",
        () => new HttpResponse(null, { status: 404 }),
      ),
    );
    const result = await fetchFailedStageLogs({
      token,
      runId: "404",
      runAttempt: 1,
      stage: "creative",
    });
    expect(result).toMatchObject({
      status: "unavailable",
      source: "https://github.com/WrazyAI/launchloom/actions/runs/404/attempts/1",
    });
    expect(result.message).toContain("not found");
  });
});
