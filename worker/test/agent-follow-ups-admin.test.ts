import { env as bindings } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { agentFollowUpsAdmin } from "../src/agent-follow-ups/http";
import {
  buildWorkflowFailureEvidence,
  workflowFailureEvidenceHash,
} from "../src/agent-follow-ups/workflow-summary";

const path = "/api/admin/onboarding-invites/workspace/attempts/attempt-a/agent-follow-ups";
const thread = {
  repository: "WrazyAI/site-a",
  messages: [],
  nextCursor: null,
  latestPreview: null,
  latestEvidence: null,
  activeRequestId: null,
  writable: false,
};

function env(enabled = true) {
  return {
    AGENT_FOLLOW_UPS_ENABLED: enabled ? "true" : "false",
    GENERATION_LEDGER: {
      getByName: () => ({
        getAttempt: async () => ({
          attemptId: "attempt-a",
          repository: "WrazyAI/site-a",
          issueNumber: 9,
          deliveryStatus: "preview_ready",
        }),
        issueRepository: async () => null,
      }),
    },
    REVISION_COORDINATOR: {
      getByName: () => ({
        readAgentThread: async () => thread,
        agentRunEvidence: async () => thread.latestEvidence,
      }),
    },
  } as never;
}

describe("agent follow-up admin API", () => {
  it("requires an admin and the capability", async () => {
    const forbidden = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`),
      env(),
      { role: "client" },
      path,
    );
    expect(forbidden?.status).toBe(403);

    const disabled = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`),
      env(false),
      { role: "admin" },
      path,
    );
    expect(disabled?.status).toBe(503);
  });

  it("resolves the thread from the attempt repository", async () => {
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`),
      env(),
      { role: "admin" },
      path,
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ thread });
  });
});

import { http, HttpResponse } from "msw";
import { network } from "./network";

describe("Workflow AI summary", () => {
  const summaryPath = path.replace("agent-follow-ups", "workflow-failures/preview_deploy/summary");
  const attempt = {
    attemptId: "attempt-a",
    repository: "WrazyAI/site-a",
    executionStatus: "failed",
    failure: {
      stage: "preview_deploy",
      detail: "Upload returned 503. https://private.example.test/?token=secret",
      code: "LL_PREVIEW_UPLOAD_FAILED",
    },
    events: [{ stage: "build", status: "completed", detail: "Unrelated build evidence" }],
  };
  function summaryEnv(
    value: unknown,
    options: {
      cached?: { evidenceHash: string; summary: string; createdAt: number } | null;
      evidence?: unknown;
    } = {},
  ) {
    const writes: Array<{
      attemptId: string;
      stage: string;
      evidenceHash: string;
      summary: string;
    }> = [];
    return {
      writes,
      bindings: {
        AGENT_FOLLOW_UPS_ENABLED: "true",
        OPENCODE_GO_API_KEY: "test-key",
        GENERATION_LEDGER: {
          getByName: () => ({
            getAttempt: async () => value,
            issueRepository: async () => "WrazyAI/site-a",
            readWorkflowFailureSummary: async () => options.cached ?? null,
            recordWorkflowFailureSummary: async (input: {
              attemptId: string;
              stage: string;
              evidenceHash: string;
              summary: string;
            }) => {
              writes.push(input);
            },
          }),
        },
        REVISION_COORDINATOR: {
          getByName: () => ({
            agentRunEvidence: async () => options.evidence ?? null,
          }),
        },
      } as never,
    };
  }

  async function request(
    role = "admin",
    target = summaryPath,
    value: unknown = attempt,
    options: Parameters<typeof summaryEnv>[1] = {},
  ) {
    return agentFollowUpsAdmin(
      new Request(`https://api.test${target}`, { method: "POST" }),
      summaryEnv(value, options).bindings,
      { role },
      target,
    );
  }

  it("explains only scrubbed evidence from the selected failure", async () => {
    let prompt = "";
    const summary = "The preview upload returned 503. The cause was not recorded. Check the upload service before retrying.";
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      prompt = JSON.stringify(await request.json());
      return HttpResponse.json({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: summary }] }],
      });
    }));
    const response = await request();
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({
      summary,
      cached: false,
      evidenceHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(prompt).toContain("Upload returned 503.");
    expect(prompt).toContain("LL_PREVIEW_UPLOAD_FAILED");
    expect(prompt).not.toContain("private.example.test");
    expect(prompt).not.toContain("Unrelated build evidence");
  });

  it("keeps another stage's gates out of the selected stage summary", async () => {
    let prompt = "";
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      const body = await request.json() as { input: Array<{ content: Array<{ text: string }> }> };
      prompt = body.input[1].content[0].text;
      return HttpResponse.json({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: "The upload failed." }] }],
      });
    }));
    const response = await request("admin", summaryPath, {
      ...attempt,
      repository: "WrazyAI/site-a",
      issueNumber: 9,
    }, {
      evidence: {
        attemptId: "attempt-a",
        repository: "WrazyAI/site-a",
        siteId: "site-a",
        issueNumber: 9,
        profile: "full-preview",
        renderer: "creative",
        verdict: "failed",
        selectedCandidateId: null,
        candidates: [],
        gates: [
          { name: "preview_deploy", status: "failed", summary: "Upload returned 503." },
          { name: "technical", status: "failed", summary: "Contrast 2.8:1." },
        ],
        failures: [{ stage: "preview_deploy", code: null, summary: "Upload returned 503." }],
        routeChecks: [],
        assets: null,
        runtimeExcerpt: "Upload returned 503.",
        preview: null,
        recordedAt: 1,
      },
    });
    expect(response?.status).toBe(200);
    expect(prompt).toContain("Upload returned 503.");
    expect(prompt).not.toContain("Contrast 2.8:1.");
  });

  it("keeps gate evidence scoped to the selected stage", async () => {
    let prompt = "";
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      const body = await request.json() as { input: Array<{ content: Array<{ text: string }> }> };
      prompt = body.input[1].content[0].text;
      return HttpResponse.json({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: "The upload failed." }] }],
      });
    }));
    const response = await request("admin", summaryPath, {
      ...attempt,
      repository: "WrazyAI/site-a",
      issueNumber: 9,
    }, {
      evidence: {
        attemptId: "attempt-a",
        repository: "WrazyAI/site-a",
        siteId: "site-a",
        issueNumber: 9,
        profile: "full-preview",
        renderer: "creative",
        verdict: "failed",
        selectedCandidateId: null,
        candidates: [],
        gates: [
          { name: "preview_deploy", status: "failed", summary: "Upload failed." },
          { name: "technical", status: "failed", summary: "Unrelated technical gate." },
        ],
        failures: [],
        routeChecks: [],
        assets: null,
        runtimeExcerpt: null,
        preview: null,
        recordedAt: 1,
      },
    });
    expect(response?.status).toBe(200);
    expect(prompt).toContain("Upload failed.");
    expect(prompt).not.toContain("Unrelated technical gate.");
  });

  it("uses the terminal failure when the stage event stopped at started", async () => {
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", () =>
      HttpResponse.json({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: "The stage failed." }] }],
      }),
    ));
    const response = await request("admin", summaryPath, {
      ...attempt,
      events: [{
        stage: "preview_deploy",
        status: "started",
        eventKey: "stage:preview_deploy:started",
      }],
    });
    expect(response?.status).toBe(200);
  });

  it("reuses a cached summary for the same evidence", async () => {
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", () =>
      HttpResponse.json({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: "First explanation." }] }],
      }),
    ));
    const first = summaryEnv(attempt);
    const firstResponse = await agentFollowUpsAdmin(
      new Request(`https://api.test${summaryPath}`, { method: "POST" }),
      first.bindings,
      { role: "admin" },
      summaryPath,
    );
    expect(firstResponse?.status).toBe(200);
    const written = first.writes[0];
    expect(written?.evidenceHash).toMatch(/^[a-f0-9]{64}$/u);
    let calls = 0;
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", () => {
      calls += 1;
      return HttpResponse.json({ status: "failed" });
    }));
    const second = summaryEnv(attempt, {
      cached: {
        evidenceHash: written.evidenceHash,
        summary: "Cached explanation.",
        createdAt: 1,
      },
    });
    const secondResponse = await agentFollowUpsAdmin(
      new Request(`https://api.test${summaryPath}`, { method: "POST" }),
      second.bindings,
      { role: "admin" },
      summaryPath,
    );
    expect(secondResponse?.status).toBe(200);
    await expect(secondResponse?.json()).resolves.toEqual({
      summary: "Cached explanation.",
      evidenceHash: written.evidenceHash,
      cached: true,
    });
    expect(calls).toBe(0);
  });

  it("rejects unauthorized requests and completed stages", async () => {
    expect((await request("client"))?.status).toBe(403);
    expect((await request("admin", summaryPath.replace("preview_deploy", "build")))?.status).toBe(404);
  });

  it("reports provider failure without leaking the provider error", async () => {
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", () =>
      HttpResponse.json({ error: "private provider diagnostic" }, { status: 503 }),
    ));
    const response = await request();
    expect(response?.status).toBe(503);
    expect(await response?.text()).not.toContain("private provider diagnostic");
  });

  it.each([
    ["structured", JSON.stringify({
      errorCode: "LL_STAGE_PREVIEW_DEPLOY_FAILED",
      diagnosticExcerpt: "Deployment gateway returned 503.",
    })],
    ["legacy plain text", "Deployment gateway returned 503."],
  ])("uses %s evidence from a verified stage outside the attempt failure attribution", async (_, detail) => {
    const gateway = {
      stage: "preview_deploy", eventKey: "github-step:preview_deploy",
      source: "github-reconcile", status: "failed", detail,
    };
    const ledger = {
      ...attempt,
      failure: { stage: "build", detail: "Different failure from another stage" },
      workflowEvents: [gateway],
    };
    let evidence = "";
    let calls = 0;
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      calls += 1;
      const body = await request.json() as { input: Array<{ content: Array<{ text: string }> }> };
      evidence = body.input[1].content[0].text;
      return HttpResponse.json({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: "The deployment gateway returned 503." }] }],
      });
    }));
    expect((await request("admin", summaryPath, ledger))?.status).toBe(200);
    expect(JSON.parse(evidence)).toMatchObject({
      stage: "preview_deploy",
      code: detail.startsWith("{") ? "LL_STAGE_PREVIEW_DEPLOY_FAILED" : null,
      excerpts: expect.arrayContaining(["Deployment gateway returned 503."]),
      runtimeExcerpt: "Deployment gateway returned 503.",
    });

    expect((await request("admin", summaryPath, {
      ...attempt,
      workflowEvents: [{ ...gateway, status: "completed" }],
    }))?.status).toBe(404);
    expect(calls).toBe(1);
  });
});

describe("failed-run diagnosis", () => {
  const failedAttempt = {
    attemptId: "attempt-a",
    repository: "WrazyAI/site-a",
    runId: "123456",
    runAttempt: 1,
    profile: "full-preview",
    executionStatus: "failed",
    deliveryStatus: "none",
    failure: {
      stage: "technical",
      code: null,
      detail: "Rendered quality checks did not pass.",
      summary: "The technical stage failed.",
      nextStep: "Inspect the rendered gate findings.",
      category: "pipeline",
      evidenceUrl: null,
    },
    events: [{
      stage: "technical",
      status: "failed",
      eventKey: "stage:technical:failed",
      source: "callback",
      detail: "Rendered quality checks did not pass.",
    }],
    workflowEvents: [],
  };
  const diagnosisThread = {
    ...thread,
    latestPreview: null,
    writable: false,
  };
  const recommendationPreview = {
    repository: "WrazyAI/site-a",
    attemptId: "attempt-preview",
    project: "site-a",
    pr: 9,
    sha: "a".repeat(40),
    deploymentId: "4c1e9a2b",
    previewUrl: "https://4c1e9a2b.site-a.pages.dev",
  };
  const recommendationThread = {
    ...diagnosisThread,
    latestPreview: recommendationPreview,
  };

  const diagnosisEvidence = {
    attemptId: "attempt-a",
    repository: "WrazyAI/site-a",
    siteId: "site-a",
    issueNumber: 9,
    profile: "full-preview",
    renderer: "creative",
    verdict: "failed",
    selectedCandidateId: null,
    candidates: [],
    gates: [{ name: "rendered", status: "failed", summary: "Contrast failed." }],
    failures: [{ stage: "technical", code: null, summary: "Rendered quality checks did not pass." }],
    routeChecks: [],
    assets: null,
    runtimeExcerpt: "Rendered quality checks did not pass: contrast 2.8:1.",
    preview: null,
    recordedAt: 1,
  };

  function diagnosisEnv(
    appended: Array<Record<string, unknown>>,
    cachedHash = "hash",
    evidence: unknown = diagnosisEvidence,
    threadOverride: unknown = diagnosisThread,
    options: {
      token?: string;
      readWorkflowFailureLog?: (
        attemptId: string,
        stage: string,
      ) => Promise<Record<string, unknown> | null>;
      recordWorkflowFailureLog?: (
        input: Record<string, unknown>,
      ) => Promise<void>;
    } = {},
  ) {
    return {
      AGENT_FOLLOW_UPS_ENABLED: "true",
      OPENCODE_GO_API_KEY: "test-key",
      GITHUB_ORG_TOKEN: options.token,
      GENERATION_LEDGER: {
        getByName: () => ({
          getAttempt: async () => failedAttempt,
          issueRepository: async () => "WrazyAI/site-a",
          readWorkflowFailureSummary: async () => ({
            evidenceHash: cachedHash,
            summary: "Cached explanation from the failed run.",
            createdAt: 1,
          }),
          recordWorkflowFailureSummary: async () => {},
          ...(options.readWorkflowFailureLog
            ? { readWorkflowFailureLog: options.readWorkflowFailureLog }
            : {}),
          ...(options.recordWorkflowFailureLog
            ? { recordWorkflowFailureLog: options.recordWorkflowFailureLog }
            : {}),
        }),
      },
      REVISION_COORDINATOR: {
        getByName: () => ({
          readAgentThread: async () => threadOverride,
          agentRunEvidence: async () => evidence,
          reserveAgentCommand: async () => ({ duplicate: false, reservedAt: 1 }),
          releaseAgentCommand: async () => {},
          appendAgentExchange: async (input: Record<string, unknown>) => {
            appended.push(input);
            return { message: { id: "agent-1" } };
          },
        }),
      },
    } as never;
  }

  it("uses the cached summary and runtime evidence for a diagnosis", async () => {
    const appended: Array<Record<string, unknown>> = [];
    const hash = await workflowFailureEvidenceHash(
      buildWorkflowFailureEvidence({
        attempt: failedAttempt as never,
        stage: "technical",
        evidence: diagnosisEvidence as never,
      })!,
    );
    let prompt = "";
    let systemPrompt = "";
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      const body = await request.json() as { input: Array<{ content: Array<{ text: string }> }> };
      systemPrompt = body.input[0].content[0].text;
      prompt = body.input[1].content[0].text;
      return HttpResponse.json({
        status: "completed",
        output: [{
          content: [{
            type: "output_text",
            text: JSON.stringify({
              answer: "Confirmed: the technical gate failed. Missing: the exact gate output. Recommendation: inspect the rendered gate findings before retrying. Next checks: inspect the rendered gate findings.",
            }),
          }],
        }],
      });
    }));
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000004",
          text: "Diagnose this failed run.",
          mode: "diagnose",
          stage: "technical",
        }),
      }),
      diagnosisEnv(appended, hash),
      { role: "admin" },
      path,
    );
    expect(response?.status).toBe(200);
    expect(systemPrompt).toContain("Recommendation");
    expect(prompt).toContain("Cached explanation from the failed run.");
    expect(prompt).toContain("Rendered quality checks did not pass: contrast 2.8:1.");
    expect(prompt).toContain('"stage":"technical"');
    expect(appended[0]).toMatchObject({ intent: "diagnose", suggestions: [] });
  });

  it("fetches the failed GitHub Actions job log for diagnosis", async () => {
    const appended: Array<Record<string, unknown>> = [];
    let prompt = "";
    network.use(
      http.get(
        "https://api.github.com/repos/WrazyAI/launchloom/actions/runs/123456/attempts/1/jobs",
        () =>
          HttpResponse.json({
            total_count: 1,
            jobs: [{
              id: 456,
              name: "focused_test / focused",
              conclusion: "failure",
              steps: [
                { name: "Set up job", conclusion: "success", number: 1 },
                { name: "Run focused profile", conclusion: "failure", number: 11 },
              ],
            }],
          }),
      ),
      http.get(
        "https://api.github.com/repos/WrazyAI/launchloom/actions/jobs/456/logs",
        () =>
          HttpResponse.text([
            "2026-11-26T15:28:01.1382505Z ##[group]Run focused profile",
            "2026-11-26T15:28:01.4646885Z   LEAKED_TOKEN: ghp_test_token_123456789",
            "2026-11-26T18:19:20.5724528Z {\"profile\":\"full-preview\",\"verdict\":\"failed\",\"stages\":{\"creative\":\"failed\",\"technical\":\"failed\"}}",
            "2026-11-26T18:19:20.5931543Z ##[error]Process completed with exit code 1.",
            "2026-11-26T18:19:20.5982840Z ##[endgroup]",
          ].join("\n")),
      ),
      http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
        const body = await request.json() as { input: Array<{ content: Array<{ text: string }> }> };
        prompt = body.input[1].content[0].text;
        return HttpResponse.json({
          status: "completed",
          output: [{
            content: [{
              type: "output_text",
              text: JSON.stringify({
                answer: "Confirmed: the GitHub Actions log shows the technical stage failed. Missing: the exact gate output. Recommendation: inspect the failed step before retrying. Next checks: open the job log.",
              }),
            }],
          }],
        });
      }),
    );
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000010",
          text: "Diagnose this failed run.",
          mode: "diagnose",
          stage: "technical",
        }),
      }),
      diagnosisEnv(appended, "hash", diagnosisEvidence, diagnosisThread, {
        token: "ghp_test_token_123456789",
      }),
      { role: "admin" },
      path,
    );
    expect(response?.status).toBe(200);
    expect(prompt).toContain("githubLogs");
    expect(prompt).toContain("GitHub Actions log excerpt");
    expect(prompt).toContain('\\"technical\\":\\"failed\\"');
    expect(prompt).toContain("focused_test / focused");
    expect(prompt).not.toContain("ghp_test_token_123456789");
  });

  it("recommends a fix for a failed run without forcing diagnosis", async () => {
    const appended: Array<Record<string, unknown>> = [];
    let prompt = "";
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      prompt = JSON.stringify(await request.json());
      return HttpResponse.json({
        status: "completed",
        output: [{
          content: [{
            type: "output_text",
            text: JSON.stringify({
              answer: "Confirmed: the technical stage failed. Missing: the exact gate output. Recommendation: inspect the rendered gate findings, then retry the technical stage.",
              suggestions: [],
            }),
          }],
        }],
      });
    }));
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000006",
          text: "What should I do to fix it?",
          mode: "improvement",
        }),
      }),
      diagnosisEnv(appended),
      { role: "admin" },
      path,
    );
    expect(response?.status).toBe(200);
    expect(prompt).toContain("FAILURE CONTEXT");
    expect(prompt).toContain("Rendered quality checks did not pass.");
    expect(appended[0]).toMatchObject({
      intent: "improvement",
      suggestions: [],
    });
  });

  it("keeps a failed-run suggestion pinned to a verified preview", async () => {
    const appended: Array<Record<string, unknown>> = [];
    let prompt = "";
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      prompt = JSON.stringify(await request.json());
      return HttpResponse.json({
        status: "completed",
        output: [{
          content: [{
            type: "output_text",
            text: JSON.stringify({
              answer: "Confirmed: the technical stage failed. Missing: the exact gate output. Recommendation: inspect the rendered gate findings, then apply the pinned preview fix.",
              suggestions: [{
                issue: "The technical stage did not record its gate output.",
                probableCause: "The rendered gate result was not persisted.",
                causeStatus: "not_recorded",
                suggestedFix: "Capture the rendered gate output before the next retry.",
                edits: [{ page: "Home", section: "Hero", instruction: "Keep the current hero and verify contrast." }],
                checks: ["Confirm the next run records the gate result."],
                evidence: [{ label: "Recorded failure", source: "attempt event" }],
                guardrails: ["Preserve verified facts and client assets."],
              }],
            }),
          }],
        }],
      });
    }));
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000007",
          text: "Recommend a fix.",
          mode: "improvement",
          baseDeploymentId: recommendationPreview.deploymentId,
        }),
      }),
      diagnosisEnv(
        appended,
        "hash",
        diagnosisEvidence,
        recommendationThread,
      ),
      { role: "admin" },
      path,
    );
    expect(response?.status).toBe(200);
    expect(prompt).toContain("A verified preview is available for page fixes.");
    expect(appended[0]).toMatchObject({
      intent: "improvement",
      suggestions: [{
        baseDeploymentId: recommendationPreview.deploymentId,
        baseSha: recommendationPreview.sha,
      }],
    });
  });

  it("drops page suggestions when the attempt has no verified preview", async () => {
    const appended: Array<Record<string, unknown>> = [];
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", () =>
      HttpResponse.json({
        status: "completed",
        output: [{
          content: [{
            type: "output_text",
            text: JSON.stringify({
              answer: "The run failed before a preview.",
              suggestions: [{
                issue: "Invented page issue",
                probableCause: "Unknown",
                causeStatus: "not_recorded",
                suggestedFix: "Change the hero.",
                edits: [{ page: "Home", section: "Hero", instruction: "Change it." }],
                checks: [],
                evidence: [],
                guardrails: [],
              }],
            }),
          }],
        }],
      }),
    ));
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000005",
          text: "What should I change?",
          mode: "question",
        }),
      }),
      diagnosisEnv(appended),
      { role: "admin" },
      path,
    );
    expect(response?.status).toBe(200);
    expect(appended[0]).toMatchObject({
      intent: "question",
      suggestions: [],
    });
  });

  it("applies a failed-run suggestion to a verified preview", async () => {
    const suggestion = {
      id: "suggestion-1",
      baseSha: recommendationPreview.sha,
      baseDeploymentId: recommendationPreview.deploymentId,
      brief: "Apply the pinned fix.",
    };
    const applyThread = {
      ...recommendationThread,
      messages: [{
        id: "agent-1",
        role: "agent",
        text: "One fix is available.",
        intent: "improvement",
        attemptId: "attempt-a",
        createdAt: 1,
        suggestions: [suggestion],
      }],
    };
    let enqueued: Record<string, unknown> | null = null;
    const applyPath = `${path}/suggestion-1/apply`;
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${applyPath}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000008",
          baseDeploymentId: recommendationPreview.deploymentId,
        }),
      }),
      {
        AGENT_FOLLOW_UPS_ENABLED: "true",
        OPENCODE_GO_API_KEY: "test-key",
        GENERATION_LEDGER: {
          getByName: () => ({
            getAttempt: async (id: string) =>
              id === "attempt-a"
                ? failedAttempt
                : { ...failedAttempt, attemptId: "attempt-preview", deliveryStatus: "preview_ready" },
            issueRepository: async () => "WrazyAI/site-a",
          }),
        },
        REVISION_COORDINATOR: {
          getByName: () => ({
            readAgentThread: async () => applyThread,
            enqueueAgentFollowUp: async (input: Record<string, unknown>) => {
              enqueued = input;
              return { ok: true, requestId: "request-1", queueStatus: "queued" };
            },
          }),
        },
      } as never,
      { role: "admin" },
      applyPath,
    );
    expect(response?.status).toBe(202);
    expect(enqueued).toMatchObject({
      repo: "WrazyAI/site-a",
      baseSha: recommendationPreview.sha,
      baseDeploymentId: recommendationPreview.deploymentId,
      suggestionId: "suggestion-1",
    });
  });

  it("rejects a failed-run suggestion without a verified preview", async () => {
    const suggestion = {
      id: "suggestion-1",
      baseSha: null,
      baseDeploymentId: null,
      brief: "No pinned preview.",
    };
    const applyPath = `${path}/suggestion-1/apply`;
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${applyPath}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000009",
          baseDeploymentId: "4c1e9a2b",
        }),
      }),
      {
        AGENT_FOLLOW_UPS_ENABLED: "true",
        OPENCODE_GO_API_KEY: "test-key",
        GENERATION_LEDGER: {
          getByName: () => ({
            getAttempt: async () => failedAttempt,
            issueRepository: async () => "WrazyAI/site-a",
          }),
        },
        REVISION_COORDINATOR: {
          getByName: () => ({
            readAgentThread: async () => ({
              ...diagnosisThread,
              messages: [{
                id: "agent-1",
                role: "agent",
                text: "No pinned fix.",
                intent: "improvement",
                attemptId: "attempt-a",
                createdAt: 1,
                suggestions: [suggestion],
              }],
            }),
          }),
        },
      } as never,
      { role: "admin" },
      applyPath,
    );
    expect(response?.status).toBe(409);
    await expect(response?.json()).resolves.toMatchObject({
      error: {
        code: "preview_not_writable",
        message: "A verified preview is required before a fix can be applied.",
      },
    });
  });
});

function modelThread() {
  return {
    repository: "WrazyAI/site-a",
    messages: [] as Array<{ role: string; text: string; suggestions: unknown[] }>,
    nextCursor: null,
    latestPreview: {
      repository: "WrazyAI/site-a",
      attemptId: "attempt-a",
      project: "site-a",
      pr: 9,
      sha: "a".repeat(40),
      deploymentId: "4c1e9a2b",
      previewUrl: "https://4c1e9a2b.site-a.pages.dev",
    },
    latestEvidence: {
      attemptId: "attempt-a",
      repository: "WrazyAI/site-a",
      siteId: "site-a",
      issueNumber: 9,
      profile: "full-preview",
      renderer: "creative",
      verdict: "passed",
      selectedCandidateId: "candidate-b",
      candidates: [],
      gates: [],
      failures: [],
      routeChecks: [],
      assets: null,
      runtimeExcerpt: null,
      preview: null,
      recordedAt: 1,
    },
    activeRequestId: null,
    writable: true,
  };
}

function modelEnv() {
  const thread = modelThread();
  const commands = new Set<string>();
  return {
    thread,
    env: {
      AGENT_FOLLOW_UPS_ENABLED: "true",
      OPENCODE_GO_API_KEY: "test",
      GENERATION_LEDGER: {
        getByName: () => ({
          getAttempt: async () => ({
            attemptId: "attempt-a",
            repository: "WrazyAI/site-a",
            issueNumber: 9,
            deliveryStatus: "preview_ready",
          }),
          issueRepository: async () => null,
        }),
      },
      REVISION_COORDINATOR: {
        getByName: () => ({
          readAgentThread: async () => thread,
          agentRunEvidence: async () => thread.latestEvidence,
          reserveAgentCommand: async (_repo: string, id: string) => {
            if (commands.has(id)) return { duplicate: true, outcome: "answered" };
            commands.add(id);
            return { duplicate: false, reservedAt: 1 };
          },
          releaseAgentCommand: async (_repo: string, id: string) => {
            commands.delete(id);
          },
          appendAgentExchange: async (input: {
            adminText: string;
            agentText: string;
            intent: string;
            suggestions: Array<Record<string, unknown>>;
          }) => {
            thread.messages.push(
              { role: "admin", text: input.adminText, suggestions: [] },
              {
                role: "agent",
                text: input.agentText,
                suggestions: input.suggestions,
              },
            );
            return { message: { id: "agent-1" } };
          },
        }),
      },
    } as never,
  };
}

describe("agent follow-up POST", () => {
  it("streams only answer text before saving the completed exchange", async () => {
    const { env: modelTestEnv, thread } = modelEnv();
    const encoder = new TextEncoder();
    const body = new TransformStream<Uint8Array, Uint8Array>();
    const writer = body.writable.getWriter();
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", async ({ request }) => {
      const input = await request.json() as { stream?: boolean };
      if (!input.stream) return HttpResponse.json({ status: "failed" });
      return new HttpResponse(body.readable, {
        headers: { "Content-Type": "text/event-stream" },
      });
    }));
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        headers: { Accept: "application/x-ndjson" },
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000003",
          text: "Was mobile checked?",
          mode: "question",
        }),
      }),
      modelTestEnv,
      { role: "admin" },
      path,
    );
    expect(response?.headers.get("content-type")).toContain("application/x-ndjson");
    const reader = response!.body!.getReader();
    const decoder = new TextDecoder();
    const send = (event: object) => writer.write(
      encoder.encode(`data: ${JSON.stringify(event)}\r\n\r\n`),
    );
    const initial = await reader.read();
    expect(decoder.decode(initial.value)).toContain('"type":"started"');
    await send({ type: "response.reasoning_text.delta", delta: "PRIVATE" });
    await send({ type: "response.output_text.delta", delta: '{"suggestions":[{"answer":"NESTED"}],"answer":"Desktop only.\\u26' });
    expect(decoder.decode((await reader.read()).value)).toContain('"text":"Desktop only."');
    expect(thread.messages).toHaveLength(0);
    await send({ type: "response.output_text.delta", delta: '03"}' });
    const remaining = decoder.decode((await reader.read()).value);
    expect(remaining).toContain("☃");
    expect(remaining).not.toContain("suggestions");
    const encoded = JSON.stringify({ answer: "Desktop only.☃", suggestions: [] });
    await send({
      type: "response.completed",
      response: {
        status: "completed",
        output: [{ content: [{ type: "output_text", text: encoded }] }],
      },
    });
    await writer.close();
    const final = await reader.read();
    expect(decoder.decode(final.value)).toContain('"type":"complete"');
    expect(thread.messages.at(-1)?.text).toBe("Desktop only.☃");
  });

  it("does not save a partial answer when the provider stream stops", async () => {
    const { env: modelTestEnv, thread } = modelEnv();
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", () =>
      new HttpResponse(
        `data: ${JSON.stringify({ type: "response.output_text.delta", delta: '{"answer":"Unfinished' })}\n\n`,
        { headers: { "Content-Type": "text/event-stream" } },
      ),
    ));
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        headers: { Accept: "application/x-ndjson" },
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000004",
          text: "What happened?",
          mode: "question",
        }),
      }),
      modelTestEnv,
      { role: "admin" },
      path,
    );
    const text = new TextDecoder().decode(await response!.arrayBuffer());
    const events = text.trim().split("\n").map((line) => JSON.parse(line));
    expect(events).toEqual([
      { type: "started" },
      { type: "delta", text: "Unfinished" },
      { type: "error" },
    ]);
    expect(thread.messages).toEqual([]);
  });

  it("keeps an already saved command reserved after losing the completion response", async () => {
    const coordinator = bindings.REVISION_COORDINATOR.getByName("wrazyai/retry-agent");
    const repo = "WrazyAI/retry-agent";
    const requestId = "00000000-0000-4000-8000-000000000005";
    const reservation = await coordinator.reserveAgentCommand(repo, requestId);
    if (reservation.duplicate) throw new Error("Expected a new reservation.");
    await coordinator.appendAgentExchange({
      repo,
      attemptId: "attempt-a",
      adminText: "What happened?",
      agentText: "Only desktop was recorded.",
      intent: "question",
      suggestions: [],
      command: { requestId, reservedAt: reservation.reservedAt },
    });
    await coordinator.releaseAgentCommand(repo, requestId, reservation.reservedAt);
    expect(await coordinator.reserveAgentCommand(repo, requestId)).toMatchObject({
      duplicate: true,
      outcome: "answered",
    });
    expect((await coordinator.readAgentThread(repo)).messages).toHaveLength(2);
  }, 15_000);

  it("releases a cancelled stream so the same command can be retried", async () => {
    const { env: modelTestEnv, thread } = modelEnv();
    const provider = new TransformStream<Uint8Array, Uint8Array>();
    const writer = provider.writable.getWriter();
    const jobs: Promise<unknown>[] = [];
    let calls = 0;
    network.use(http.post("https://opencode.ai/inference/go/v1/responses", () => {
      if (++calls === 1)
        return new HttpResponse(provider.readable, {
          headers: { "Content-Type": "text/event-stream" },
        });
      return HttpResponse.json({
        status: "completed",
        output: [{ content: [{
          type: "output_text",
          text: JSON.stringify({ answer: "Only desktop was recorded.", suggestions: [] }),
        }] }],
      });
    }));
    const post = () => agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        headers: { Accept: "application/x-ndjson" },
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000006",
          text: "Was mobile checked?",
          mode: "question",
        }),
      }),
      modelTestEnv,
      { role: "admin" },
      path,
      { waitUntil: (job) => { jobs.push(job); } },
    );
    const response = await post();
    const reader = response!.body!.getReader();
    await reader.read();
    const delta = JSON.stringify({ type: "response.output_text.delta", delta: '{"answer":"Only' });
    await writer.write(new TextEncoder().encode(`data: ${delta}\n\n`));
    await reader.read();
    await reader.cancel();
    await writer.close().catch(() => {});
    expect(jobs).toHaveLength(1);
    await jobs[0];
    expect(thread.messages).toHaveLength(0);
    const retry = await post();
    expect(retry?.status).toBe(200);
    await retry!.arrayBuffer();
    expect(thread.messages.at(-1)?.text).toBe("Only desktop was recorded.");
  }, 15_000);

  it("stores validated cards once and returns a fallback on classifier failure", async () => {
    const { env: modelTestEnv, thread } = modelEnv();
    network.use(
      http.post("https://opencode.ai/inference/go/v1/responses", () =>
        HttpResponse.json({
          status: "completed",
          output: [
            {
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({
                    intent: "question",
                    confidence: "high",
                    edits: [],
                    reason: "Asks for evidence.",
                  }),
                },
              ],
            },
          ],
        }),
      ),
    );
    const first = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000001",
          text: "Why did mobile fail?",
          mode: "auto",
        }),
      }),
      modelTestEnv,
      { role: "admin" },
      path,
    );
    expect(first?.status).toBe(200);
    expect(thread.messages).toHaveLength(2);

    const duplicate = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000001",
          text: "Why did mobile fail?",
          mode: "auto",
        }),
      }),
      modelTestEnv,
      { role: "admin" },
      path,
    );
    expect(duplicate?.status).toBe(200);
    expect(thread.messages).toHaveLength(2);
  });
});

describe("agent follow-up fallback", () => {
  it("returns choose_mode when classification is unavailable", async () => {
    const { env: modelTestEnv } = modelEnv();
    network.use(
      http.post("https://opencode.ai/inference/go/v1/responses", () =>
        new HttpResponse(null, { status: 503 }),
      ),
    );
    const response = await agentFollowUpsAdmin(
      new Request(`https://api.test${path}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: "00000000-0000-4000-8000-000000000002",
          text: "Could the headline be clearer?",
          mode: "auto",
        }),
      }),
      modelTestEnv,
      { role: "admin" },
      path,
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({
      fallback: "choose_mode",
    });
  });
});
