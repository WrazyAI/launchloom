import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import type { RevisionRequestInput } from "../src/revision-coordinator";
import { network } from "./network";

let commentId = 100;
let dispatchCount = 0;
let failureEmails: Array<Record<string, unknown>> = [];
let failureEmailIdempotencyKeys: string[] = [];

function request(
  requestId: string,
  feedback: string,
  stage: "developer" | "client" = "developer",
): RevisionRequestInput {
  return {
    requestId,
    fingerprint: `fingerprint-${requestId}`,
    stage,
    repo: "WrazyAI/example-client",
    pr: 2,
    feedbackIssue: 8,
    siteId: "example-client",
    clientEmail: "client@example.com",
    reviewedPage: "https://review.example.pages.dev/",
    category: "Wording",
    feedback,
  };
}

describe("RevisionCoordinator", () => {
  beforeEach(() => {
    commentId = 100;
    dispatchCount = 0;
    failureEmails = [];
    failureEmailIdempotencyKeys = [];
    network.use(
      http.get(
        "https://api.github.com/repos/:owner/:repo/issues/:issue/comments",
        () => HttpResponse.json([]),
      ),
      http.post(
        "https://api.github.com/repos/:owner/:repo/issues/:issue/comments",
        () => HttpResponse.json({ id: ++commentId }, { status: 201 }),
      ),
      http.post(
        "https://api.github.com/repos/WrazyAI/launchloom/dispatches",
        () => {
          dispatchCount += 1;
          return new HttpResponse(null, { status: 204 });
        },
      ),
      http.post("https://api.resend.com/emails", async ({ request }) => {
        failureEmails.push((await request.json()) as Record<string, unknown>);
        failureEmailIdempotencyKeys.push(
          request.headers.get("Idempotency-Key") || "",
        );
        return HttpResponse.json({ id: "email-1" });
      }),
    );
  });

  it("allows one active and one queued request, then rejects a third", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("capacity-test");
    const results = await Promise.all([
      coordinator.enqueue(
        request("request-0001", "Make the headline clearer."),
      ),
      coordinator.enqueue(request("request-0002", "Add the service area.")),
      coordinator.enqueue(request("request-0003", "Change the photo.")),
    ]);

    expect(
      results.map((result) => (result.ok ? result.queueStatus : result.code)),
    ).toEqual(["started", "queued", "revision_queue_full"]);
    expect(dispatchCount).toBe(1);
  });

  it("does not redispatch after GitHub accepted the request", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("single-dispatch-test");
    await coordinator.enqueue(request("request-single-dispatch", "Tighten the heading."));
    expect(dispatchCount).toBe(1);

    await runInDurableObject(coordinator, async (instance, state) => {
      await instance.alarm!();
      const row = state.storage.sql.exec<{ status: string; dispatch_attempts: number }>(
        "SELECT status, dispatch_attempts FROM revision_requests WHERE request_id = ?",
        "request-single-dispatch",
      ).toArray()[0];
      expect(row).toEqual({ status: "dispatched", dispatch_attempts: 1 });
    });
    expect(dispatchCount).toBe(1);
  });

  it("promotes exactly one queued request after completion", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("promotion-test");
    await coordinator.enqueue(request("request-1001", "Refine the headline."));
    await coordinator.enqueue(
      request("request-1002", "Use a warmer palette.", "client"),
    );
    await expect(coordinator.claim("request-1001")).resolves.toEqual({
      run: true,
      status: "running",
    });

    const completed = await coordinator.complete("request-1001");
    expect(completed.promoted).toMatchObject({
      requestId: "request-1002",
      stage: "client",
      feedback: "Use a warmer palette.",
    });
    await expect(coordinator.complete("request-1001")).resolves.toEqual(
      completed,
    );
    expect(dispatchCount).toBe(2);
    await expect(coordinator.claim("request-1002")).resolves.toEqual({
      run: true,
      status: "running",
    });
    await coordinator.complete("request-1002");
    await expect(coordinator.complete("request-1001")).resolves.toEqual({
      ok: true,
      promoted: null,
    });
    expect(dispatchCount).toBe(2);
  });

  it("deduplicates retries and blocks approval while work is pending", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("duplicate-test");
    const input = request("request-2001", "Increase contrast.");
    await coordinator.enqueue(input);

    await expect(coordinator.enqueue(input)).resolves.toMatchObject({
      ok: true,
      queueStatus: "duplicate",
      requestId: "request-2001",
    });
    await expect(coordinator.approvalState()).resolves.toEqual({
      allowed: false,
      code: "revision_in_progress",
    });
    expect(dispatchCount).toBe(1);
  });

  it("rejects a changed payload that reuses an accepted submission id", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName(
      "changed-retry-test",
    );
    const input = request("request-changed-retry", "Original wording.");
    await coordinator.enqueue(input);

    await expect(
      coordinator.enqueue({
        ...input,
        fingerprint: "different-fingerprint",
        feedback: "Edited wording after an ambiguous retry.",
      }),
    ).resolves.toMatchObject({
      ok: false,
      code: "revision_request_mismatch",
      error: expect.stringContaining("Refresh the review page"),
    });
    expect(dispatchCount).toBe(1);
  });

  it("lets feedback proceed after a creative-release dispatch lock goes stale", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName(
      "stale-creative-release-test",
    );
    const session = {
      sessionId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      repo: "WrazyAI/example-client",
      pr: 2,
      siteId: "example-client",
      headSha: "a".repeat(40),
      candidateId: "candidate-a",
      repairAvailable: false,
      previewUrl: "https://creative-diagnostic.example.pages.dev",
      findings: [],
    };
    await coordinator.registerCreativeRepair(session);
    await expect(
      coordinator.beginCreativeOverride({
        sessionId: session.sessionId,
        repo: session.repo,
        pr: session.pr,
        headSha: session.headSha,
        candidateId: session.candidateId,
        reviewerEmail: "developer@example.com",
      }),
    ).resolves.toEqual({ started: true, status: "dispatching" });

    await runInDurableObject(coordinator, async (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE creative_override_publications SET updated_at = ? WHERE session_id = ?",
        Date.now() - 2 * 60_000 - 1,
        session.sessionId,
      );
    });

    await expect(
      coordinator.enqueue(
        request("request-stale-release", "Update the field preview."),
      ),
    ).resolves.toMatchObject({
      ok: true,
      queueStatus: "started",
    });
    expect(dispatchCount).toBe(1);
  });

  it("surfaces terminal dispatch failure only after bounded retries", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("dispatch-exhaustion-test");
    network.use(
      http.post(
        "https://api.github.com/repos/WrazyAI/launchloom/dispatches",
        () => {
          dispatchCount += 1;
          return HttpResponse.json({ message: "dispatch unavailable" }, { status: 503 });
        },
      ),
    );

    await expect(
      coordinator.enqueue(request("request-dispatch-fail", "Keep this draft safe.")),
    ).resolves.toMatchObject({
      ok: true,
      queueStatus: "started",
    });
    expect(dispatchCount).toBe(1);
    expect(failureEmails).toHaveLength(0);

    await runInDurableObject(coordinator, async (instance, state) => {
      await instance.alarm!();
      await instance.alarm!();
      let row = state.storage.sql.exec<{ status: string; dispatch_attempts: number }>(
        "SELECT status, dispatch_attempts FROM revision_requests WHERE request_id = ?",
        "request-dispatch-fail",
      ).toArray()[0];
      expect(row).toEqual({ status: "dispatching", dispatch_attempts: 3 });

      await instance.alarm!();
      row = state.storage.sql.exec<{ status: string; dispatch_attempts: number }>(
        "SELECT status, dispatch_attempts FROM revision_requests WHERE request_id = ?",
        "request-dispatch-fail",
      ).toArray()[0];
      expect(row).toEqual({ status: "failed", dispatch_attempts: 3 });
    });

    expect(dispatchCount).toBe(3);
    expect(failureEmails).toHaveLength(1);
    expect(failureEmailIdempotencyKeys).toEqual([
      "revision-failed-coordinator-request-dispatch-fail",
    ]);
    expect(String(failureEmails[0].text)).toContain("Revision workflow could not be started.");
    expect(String(failureEmails[0].text)).toContain("Open reviewed website: https://review.example.pages.dev/");
    await expect(
      coordinator.enqueue(
        request("request-dispatch-fail", "Keep this draft safe."),
      ),
    ).resolves.toMatchObject({
      ok: false,
      code: "revision_request_failed",
      error: expect.stringContaining("feedback was preserved"),
    });
  });

  it("promotes the waiting request when dispatch retries are exhausted", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName(
      "dispatch-exhaustion-promotion-test",
    );
    network.use(
      http.post(
        "https://api.github.com/repos/WrazyAI/launchloom/dispatches",
        () => {
          dispatchCount += 1;
          return HttpResponse.json(
            { message: "dispatch unavailable" },
            { status: 503 },
          );
        },
      ),
    );

    await coordinator.enqueue(
      request("request-exhaust-active", "First request."),
    );
    await coordinator.enqueue(
      request("request-exhaust-queued", "Second request."),
    );

    await runInDurableObject(coordinator, async (instance, state) => {
      await instance.alarm!();
      await instance.alarm!();
      await instance.alarm!();

      const rows = state.storage.sql
        .exec<{ request_id: string; status: string; dispatch_attempts: number }>(
          "SELECT request_id, status, dispatch_attempts FROM revision_requests WHERE request_id IN (?, ?) ORDER BY request_id",
          "request-exhaust-active",
          "request-exhaust-queued",
        )
        .toArray();
      expect(rows).toEqual([
        {
          request_id: "request-exhaust-active",
          status: "failed",
          dispatch_attempts: 3,
        },
        {
          request_id: "request-exhaust-queued",
          status: "dispatching",
          dispatch_attempts: 1,
        },
      ]);
      expect(await state.storage.getAlarm()).not.toBeNull();
    });
  });

  it("migrates a pending legacy failure-email notice without dropping it", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName(
      "legacy-failure-notice-test",
    );
    await coordinator.enqueue(
      request("request-legacy-notice", "Preserve this request."),
    );
    await coordinator.claim("request-legacy-notice");
    await coordinator.fail("request-legacy-notice", "Build failed.");
    expect(failureEmails).toHaveLength(1);

    await runInDurableObject(coordinator, async (instance, state) => {
      await state.storage.put("pending-failure-notice", {
        requestId: "request-legacy-notice",
        reason: "Retry the original failure notification.",
        attempts: 1,
      });
      await instance.alarm!();
      expect(
        await state.storage.get("pending-failure-notice"),
      ).toBeUndefined();
      expect(
        (await state.storage.list({ prefix: "pending-failure-notice:" })).size,
      ).toBe(0);
    });
    expect(failureEmails).toHaveLength(2);
  });

  it("keeps the promoted revision alarm while retrying a failed failure-email notice", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName(
      "failure-notice-and-promotion-test",
    );
    let resendAttempts = 0;
    network.use(
      http.post("https://api.resend.com/emails", async ({ request }) => {
        failureEmails.push((await request.json()) as Record<string, unknown>);
        resendAttempts += 1;
        return resendAttempts === 1
          ? HttpResponse.json({ message: "temporary email failure" }, { status: 503 })
          : HttpResponse.json({ id: "email-retry-ok" });
      }),
    );

    await coordinator.enqueue(
      request("request-notice-fail", "First request fails."),
    );
    await coordinator.enqueue(
      request("request-notice-promoted", "Second request continues."),
    );
    await coordinator.claim("request-notice-fail");
    await coordinator.fail("request-notice-fail", "Build failed.");

    expect(dispatchCount).toBe(2);
    expect(resendAttempts).toBe(1);

    await runInDurableObject(coordinator, async (instance, state) => {
      const notices = await state.storage.list<{
        nextAttemptAt: number;
      }>({ prefix: "pending-failure-notice:" });
      expect(notices.size).toBe(1);
      for (const [key, notice] of notices)
        await state.storage.put(key, { ...notice, nextAttemptAt: 0 });

      await instance.alarm!();

      const promoted = state.storage.sql
        .exec<{ status: string }>(
          "SELECT status FROM revision_requests WHERE request_id = ?",
          "request-notice-promoted",
        )
        .toArray()[0];
      expect(promoted.status).toBe("dispatched");
      expect(await state.storage.getAlarm()).not.toBeNull();
      expect(
        (await state.storage.list({ prefix: "pending-failure-notice:" })).size,
      ).toBe(0);
    });
    expect(resendAttempts).toBe(2);
  });

  it("rate limits AI chat per visitor and resets the window", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("ai-rate-test");
    for (let count = 0; count < 12; count += 1)
      await expect(coordinator.allowAiChat("visitor", 1_000)).resolves.toEqual({
        allowed: true,
        retryAfterSeconds: 0,
      });
    await expect(coordinator.allowAiChat("visitor", 1_000)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 600,
    });
    await expect(
      coordinator.allowAiChat("visitor", 10 * 60_000 + 1_000),
    ).resolves.toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  it("uses a validated deployed preview for downstream failure notification and strips tokens", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("failure-preview-test");
    await coordinator.enqueue(request("request-preview-failure", "Keep the revised preview reachable."));
    await coordinator.claim("request-preview-failure");
    await coordinator.fail(
      "request-preview-failure",
      "Email delivery failed after deploy.",
      "https://review-revision-123.example.pages.dev/services/?review=signed-secret#section",
      "https://github.com/WrazyAI/launchloom/actions/runs/123456?check_suite_focus=true#logs",
    );

    expect(failureEmails).toHaveLength(1);
    const text = String(failureEmails[0].text);
    expect(text).toContain(
      "Open reviewed website: https://review-revision-123.example.pages.dev/services/",
    );
    expect(text).not.toContain("signed-secret");
    expect(text).toContain(
      "Actions run: https://github.com/WrazyAI/launchloom/actions/runs/123456",
    );
    expect(text).not.toContain("check_suite_focus");
    const primaryHref = String(failureEmails[0].html).match(/href="([^"]+)"/)?.[1];
    expect(primaryHref).toBe(
      "https://review-revision-123.example.pages.dev/services/",
    );
  });

  it("preserves failures without blocking the next queued request", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("failure-test");
    await coordinator.enqueue(request("request-3001", "Update the offer."));
    await coordinator.enqueue(request("request-3002", "Add an FAQ."));
    await coordinator.claim("request-3001");
    await coordinator.fail("request-3001", "Build failed.");

    expect(failureEmails).toHaveLength(1);
    expect(failureEmails[0]).toMatchObject({
      to: ["developer@example.com"],
      subject: expect.stringContaining("Revision needs attention"),
      text: expect.stringContaining("Update the offer."),
    });
    expect(String(failureEmails[0].text)).toContain(
      "Open reviewed website: https://review.example.pages.dev/",
    );
    expect(String(failureEmails[0].text)).toContain(
      "Pull request: https://github.com/WrazyAI/example-client/pull/2",
    );
    const primaryHref = String(failureEmails[0].html).match(/href="([^"]+)"/)?.[1];
    expect(primaryHref).toBe("https://review.example.pages.dev/");

    expect(dispatchCount).toBe(2);
    await expect(coordinator.claim("request-3002")).resolves.toEqual({
      run: true,
      status: "running",
    });
    await expect(
      coordinator.enqueue(request("request-3003", "Change the CTA.")),
    ).resolves.toMatchObject({
      ok: true,
      queueStatus: "queued",
    });
    await runInDurableObject(coordinator, async (_instance, state) => {
      const rows = state.storage.sql
        .exec<{ request_id: string; status: string }>(
          "SELECT request_id, status FROM revision_requests WHERE request_id IN (?, ?, ?) ORDER BY request_id",
          "request-3001",
          "request-3002",
          "request-3003",
        )
        .toArray();
      expect(rows).toEqual([
        { request_id: "request-3001", status: "failed" },
        { request_id: "request-3002", status: "running" },
        { request_id: "request-3003", status: "queued" },
      ]);
    });

    await expect(
      coordinator.dismiss("request-3001", "Handled manually."),
    ).resolves.toEqual({
      ok: true,
    });
    await expect(coordinator.approvalState()).resolves.toEqual({
      allowed: false,
      code: "revision_in_progress",
    });
    const completed = await coordinator.complete("request-3002");
    expect(completed.promoted).toMatchObject({ requestId: "request-3003" });
    expect(dispatchCount).toBe(3);
  });
});

describe("lead rate limiting", () => {
  it("applies a sliding hourly window per visitor with an accurate Retry-After", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("lead-limit-visitor");
    const hour = 60 * 60_000;
    const start = 5_000_000;
    for (let i = 0; i < 10; i += 1)
      expect(await coordinator.allowLead("visitor-a", start + i * 1000)).toEqual({
        allowed: true,
        retryAfterSeconds: 0,
      });
    const blocked = await coordinator.allowLead("visitor-a", start + 20_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(3580);
    // A different visitor is unaffected.
    expect((await coordinator.allowLead("visitor-b", start + 20_000)).allowed).toBe(true);
    // No boundary burst: the window slides one slot at a time.
    expect((await coordinator.allowLead("visitor-a", start + hour)).allowed).toBe(true);
    expect((await coordinator.allowLead("visitor-a", start + hour + 500)).allowed).toBe(false);
    expect((await coordinator.allowLead("visitor-a", start + hour + 1001)).allowed).toBe(true);
  });

  it("enforces the project ceiling without charging blocked requests", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("lead-limit-project");
    const start = 9_000_000;
    for (let i = 0; i < 50; i += 1)
      expect((await coordinator.allowLead(`visitor-${i}`, start + i)).allowed).toBe(true);
    const blocked = await coordinator.allowLead("visitor-new", start + 100);
    expect(blocked.allowed).toBe(false);
    // The blocked visitor was not recorded, so it can lead once a slot frees.
    expect((await coordinator.allowLead("visitor-new", start + 60 * 60_000)).allowed).toBe(true);
  });
});

describe("agent follow-up thread", () => {
  const preview = {
    repository: "WrazyAI/site-a",
    attemptId: "attempt-a",
    project: "site-a",
    pr: 9,
    sha: "a".repeat(40),
    deploymentId: "4c1e9a2b",
    previewUrl: "https://4c1e9a2b.site-a.pages.dev",
  };

  it("keeps one thread per repository and separates sites", async () => {
    const first = env.REVISION_COORDINATOR.getByName("wrazyai/site-a");
    const second = env.REVISION_COORDINATOR.getByName("wrazyai/site-b");
    await first.recordPreviewDelivery(preview);
    await first.recordAgentRunEvidence({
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
      preview,
      recordedAt: 1_700_000_000_000,
    });
    await first.appendAgentExchange({
      repo: "WrazyAI/site-a",
      attemptId: "attempt-a",
      adminText: "Why did the mobile check fail?",
      agentText: "The contact action fell below the fold.",
      intent: "question",
      suggestions: [],
    });
    const thread = await first.readAgentThread("WrazyAI/site-a");
    expect(thread.messages).toHaveLength(2);
    expect(thread.writable).toBe(true);
    expect((await second.readAgentThread("WrazyAI/site-b")).messages).toHaveLength(0);
  });

  it("reads a question thread for a failed attempt without a preview", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("wrazyai/failed-site");
    await coordinator.appendAgentExchange({
      repo: "WrazyAI/failed-site",
      attemptId: "attempt-failed",
      adminText: "Why did the run fail?",
      agentText: "The render gate failed before deployment.",
      intent: "question",
      suggestions: [],
    });
    const thread = await coordinator.readAgentThread("WrazyAI/failed-site");
    expect(thread.latestPreview).toBeNull();
    expect(thread.writable).toBe(false);
    expect(thread.messages[0]?.text).toContain("Why did the run fail?");
  });
});

describe("agent follow-up apply", () => {
  let dispatchPayloads: Array<Record<string, any>> = [];
  beforeEach(() => {
    dispatchPayloads = [];
    network.use(
      http.post(
        "https://api.github.com/repos/WrazyAI/launchloom/dispatches",
        async ({ request }) => {
          dispatchPayloads.push((await request.json()) as Record<string, any>);
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
  });
  const preview = {
    repository: "WrazyAI/apply-site",
    attemptId: "attempt-apply",
    project: "apply-site",
    pr: 9,
    sha: "c".repeat(40),
    deploymentId: "4c1e9a2b",
    previewUrl: "https://4c1e9a2b.apply-site.pages.dev",
  };
  const suggestion = {
    issue: "The contact action falls below the fold",
    probableCause: "The hero keeps its desktop height.",
    causeStatus: "probable" as const,
    suggestedFix: "Move the action and reduce the image height.",
    edits: [{ page: "home", section: "hero", instruction: "Move the action." }],
    checks: ["Render at 390px"],
    evidence: [{ label: "Mobile check", source: "route-report" }],
    guardrails: ["Preserve verified facts."],
    brief: "Issue\nThe contact action falls below the fold",
    baseDeploymentId: preview.deploymentId,
    baseSha: preview.sha,
  };

  it("starts one revision from the pinned preview and rejects a moved base", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("wrazyai/apply-site");
    await coordinator.recordPreviewDelivery(preview);
    await coordinator.recordAgentRunEvidence({
      attemptId: "attempt-apply",
      repository: "WrazyAI/apply-site",
      siteId: "apply-site",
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
      preview,
      recordedAt: 1,
    });
    const exchange = await coordinator.appendAgentExchange({
      repo: "WrazyAI/apply-site",
      attemptId: "attempt-apply",
      adminText: "The button is hidden.",
      agentText: "Here is a fix.",
      intent: "improvement",
      suggestions: [suggestion],
    });
    const suggestionId = exchange.message.suggestions[0].id;
    const storedSuggestion = (
      await coordinator.readAgentThread("WrazyAI/apply-site")
    ).messages
      .flatMap((message) => message.suggestions)
      .find((item) => item.id === suggestionId);
    expect(storedSuggestion?.baseDeploymentId).toBe(preview.deploymentId);
    expect(storedSuggestion?.baseSha).toBe(preview.sha);

    const accepted = await coordinator.enqueueAgentFollowUp({
      requestId: "agent-1",
      repo: "WrazyAI/apply-site",
      baseSha: preview.sha,
      baseDeploymentId: preview.deploymentId,
      brief: suggestion.brief,
      feedbackText: "Move the action.",
      suggestionId,
    });
    expect(accepted).toMatchObject({ ok: true, queueStatus: "started" });
    expect(dispatchPayloads[0]?.client_payload.pr).toBe(9);
    expect(Object.keys(dispatchPayloads[0]?.client_payload || {}).length).toBeLessThanOrEqual(10);

    const duplicate = await coordinator.enqueueAgentFollowUp({
      requestId: "agent-1",
      repo: "WrazyAI/apply-site",
      baseSha: preview.sha,
      baseDeploymentId: preview.deploymentId,
      brief: suggestion.brief,
      feedbackText: "Move the action.",
      suggestionId,
    });
    expect(duplicate).toMatchObject({ ok: true, queueStatus: "duplicate" });

    const stale = await coordinator.enqueueAgentFollowUp({
      requestId: "agent-2",
      repo: "WrazyAI/apply-site",
      baseSha: "d".repeat(40),
      baseDeploymentId: "old",
      brief: suggestion.brief,
      feedbackText: "Move the action.",
      suggestionId,
    });
    expect(stale).toMatchObject({ ok: false, code: "preview_base_moved" });
  });
});

describe("agent follow-up completion atomicity", () => {
  it("rolls back the receipt, evidence and card when the terminal commit fails", async () => {
    const coordinator = env.REVISION_COORDINATOR.getByName("wrazyai/atomic-site");
    const basePreview = {
      repository: "WrazyAI/atomic-site",
      attemptId: "attempt-atomic",
      project: "atomic-site",
      pr: 9,
      sha: "e".repeat(40),
      deploymentId: "4c1e9a2b",
      previewUrl: "https://4c1e9a2b.atomic-site.pages.dev",
    };
    const nextPreview = {
      ...basePreview,
      attemptId: "agent:atomic-1",
      sha: "f".repeat(40),
      deploymentId: "5d2f0b3c",
      previewUrl: "https://5d2f0b3c.atomic-site.pages.dev",
    };
    await coordinator.recordPreviewDelivery(basePreview);
    await coordinator.recordAgentRunEvidence({
      attemptId: "attempt-atomic",
      repository: "WrazyAI/atomic-site",
      siteId: "atomic-site",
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
      preview: basePreview,
      recordedAt: 1,
    });
    const exchange = await coordinator.appendAgentExchange({
      repo: "WrazyAI/atomic-site",
      attemptId: "attempt-atomic",
      adminText: "Move the action.",
      agentText: "Here is a fix.",
      intent: "improvement",
      suggestions: [{
        issue: "The action is hidden.",
        probableCause: "The hero is too tall.",
        causeStatus: "probable",
        suggestedFix: "Move the action and reduce the height.",
        edits: [{ page: "home", section: "hero", instruction: "Move it." }],
        checks: ["Render at 390px"],
        evidence: [{ label: "Mobile check", source: "route-report" }],
        guardrails: ["Preserve verified facts."],
        brief: "Issue\nThe action is hidden.",
        baseDeploymentId: basePreview.deploymentId,
        baseSha: basePreview.sha,
      }],
    });
    const suggestionId = exchange.message.suggestions[0].id;
    await coordinator.enqueueAgentFollowUp({
      requestId: "atomic-1",
      repo: "WrazyAI/atomic-site",
      baseSha: basePreview.sha,
      baseDeploymentId: basePreview.deploymentId,
      brief: "Issue\nThe action is hidden.",
      feedbackText: "Move the action.",
      suggestionId,
    });
    await coordinator.claim("atomic-1");

    await runInDurableObject(coordinator, async (instance, state) => {
      const typed = instance as unknown as {
        complete(
          requestId: string,
          result: { baseSha: string; preview: typeof nextPreview },
        ): Promise<unknown>;
        latestPreviewDelivery(repo: string): Promise<{ deploymentId: string } | null>;
        readAgentThread(repo: string): Promise<{
          messages: Array<{
            suggestions: Array<{ id: string; status: string }>;
          }>;
        }>;
      };
      const original = state.storage.sql.exec.bind(state.storage.sql);
      state.storage.sql.exec = ((query: string, ...args: unknown[]) => {
        if (query.includes("SET status = 'completed'"))
          throw new Error("forced terminal failure");
        return original(query, ...args);
      }) as typeof state.storage.sql.exec;
      try {
        await expect(
          typed.complete("atomic-1", {
            baseSha: basePreview.sha,
            preview: nextPreview,
          }),
        ).rejects.toThrow("forced terminal failure");
      } finally {
        state.storage.sql.exec = original as typeof state.storage.sql.exec;
      }
      expect(
        await typed.latestPreviewDelivery("WrazyAI/atomic-site"),
      ).toMatchObject({ deploymentId: basePreview.deploymentId });
      const thread = await typed.readAgentThread("WrazyAI/atomic-site");
      const stored = thread.messages
        .flatMap((message) => message.suggestions)
        .find((item) => item.id === suggestionId);
      expect(stored?.status).toBe("started");
    });
  });
});
