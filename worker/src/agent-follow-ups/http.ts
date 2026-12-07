import {
  AGENT_FOLLOW_UP_STREAM,
  type AgentCommandReservation,
  type AgentExchangeInput,
  type AgentFollowUpEvent,
  type AgentFollowUpResponse,
  type AgentGithubLogs,
  type AgentRunEvidence,
  type AgentSuggestion,
  type AgentThreadPage,
  type PreviewDelivery,
} from "../../../src/lib/agent-follow-ups";
import { buildRevisionBrief } from "./brief";
import { classifyFollowUp } from "./classify";
import { answerFollowUp } from "./answer";
import type { AttemptDetail } from "../../../src/lib/admin-contracts";
import { authAttemptRateLimit } from "../admin/neon-auth";
import {
  buildWorkflowFailureEvidence,
  explainWorkflowFailure,
  workflowFailureEvidenceHash,
} from "./workflow-summary";
import { buildAgentFailureContext } from "./failure-context";
import { fetchFailedStageLogs } from "./github-logs";

const PREVIEW_PATH = "/api/internal/agent-follow-ups/preview-deliveries";
const EVIDENCE_PATH = "/api/internal/agent-follow-ups/run-evidence";
const ADMIN_PREFIX = "/api/admin/onboarding-invites/workspace";
const ADMIN_THREAD = /^\/attempts\/([^/]+)\/agent-follow-ups$/u;
const ADMIN_APPLY = /^\/attempts\/([^/]+)\/agent-follow-ups\/([^/]+)\/apply$/u;
const WORKFLOW_SUMMARY = /^\/attempts\/([^/]+)\/workflow-failures\/([a-z0-9_-]{1,80})\/summary$/u;
const REPO = /^WrazyAI\/[a-z0-9][a-z0-9-]{0,100}$/u;
const ATTEMPT = /^[A-Za-z0-9:_-]{1,160}$/u;
const PROJECT = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const DEPLOYMENT = /^[a-z0-9]{6,32}$/u;

type InternalEnv = {
  REVISION_COORDINATOR_SECRET: string;
  REVISION_COORDINATOR: {
    getByName(name: string): {
      recordPreviewDelivery(input: PreviewDelivery): Promise<{ ok: true }>;
      recordAgentRunEvidence(input: AgentRunEvidence): Promise<{ ok: true }>;
    };
  };
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function streamFollowUp(
  run: (
    onText: (text: string) => void,
    signal: AbortSignal,
  ) => Promise<AgentFollowUpResponse>,
  requestSignal: AbortSignal,
  context?: Pick<ExecutionContext, "waitUntil">,
) {
  const abort = new AbortController();
  const signal = AbortSignal.any([requestSignal, abort.signal]);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: AgentFollowUpEvent) => {
        if (!signal.aborted)
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      send({ type: "started" });
      const work = run((text) => send({ type: "delta", text }), signal)
        .then(
          (result) => send({ type: "complete", result }),
          () => send({ type: "error" }),
        )
        .finally(() => {
          if (!abort.signal.aborted) controller.close();
        });
      // Preserve reservation cleanup if the client disconnects mid-answer.
      context?.waitUntil(work);
      return work;
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": `${AGENT_FOLLOW_UP_STREAM}; charset=utf-8`,
      "Cache-Control": "no-store, no-transform",
    },
  });
}

function sameSecret(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1)
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

function boundedString(value: unknown, pattern: RegExp): string | null {
  if (typeof value !== "string" || !pattern.test(value)) return null;
  return value;
}

export function parsePreviewDelivery(
  value: unknown,
): PreviewDelivery | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const repository = boundedString(body.repository, REPO);
  const attemptId = boundedString(body.attemptId, ATTEMPT);
  const project = boundedString(body.project, PROJECT);
  const sha = boundedString(body.sha, SHA);
  const deploymentId = boundedString(body.deploymentId, DEPLOYMENT);
  const pr = body.pr;
  if (
    !repository ||
    !attemptId ||
    !project ||
    !sha ||
    !deploymentId ||
    !Number.isSafeInteger(pr) ||
    Number(pr) < 1
  )
    return null;
  if (typeof body.previewUrl !== "string") return null;
  let preview: URL;
  try {
    preview = new URL(body.previewUrl);
  } catch {
    return null;
  }
  if (
    preview.protocol !== "https:" ||
    preview.search ||
    preview.hash ||
    preview.hostname !== `${deploymentId}.${project}.pages.dev`
  )
    return null;
  return {
    repository,
    attemptId,
    project,
    pr: Number(pr),
    sha,
    deploymentId,
    previewUrl: preview.href.replace(/\/$/u, ""),
  };
}

export function parseRunEvidence(value: unknown): AgentRunEvidence | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const repository = boundedString(body.repository, REPO);
  const attemptId = boundedString(body.attemptId, ATTEMPT);
  const profile = boundedString(body.profile, /^[a-z-]{1,60}$/u);
  const verdict = boundedString(body.verdict, /^(passed|failed|unknown)$/u);
  if (
    !repository ||
    !attemptId ||
    !profile ||
    !verdict ||
    !Array.isArray(body.candidates) ||
    !Array.isArray(body.gates) ||
    !Array.isArray(body.failures) ||
    !Array.isArray(body.routeChecks) ||
    !Number.isSafeInteger(body.recordedAt)
  )
    return null;
  const preview = body.preview === null ? null : parsePreviewDelivery(body.preview);
  if (body.preview !== null && !preview) return null;
  if (
    preview &&
    (preview.repository !== repository || preview.attemptId !== attemptId)
  )
    return null;
  return {
    attemptId,
    repository,
    siteId: typeof body.siteId === "string" ? body.siteId.slice(0, 80) : null,
    issueNumber: Number.isSafeInteger(body.issueNumber)
      ? Number(body.issueNumber)
      : null,
    profile,
    renderer: typeof body.renderer === "string" ? body.renderer.slice(0, 60) : null,
    verdict,
    selectedCandidateId:
      typeof body.selectedCandidateId === "string"
        ? body.selectedCandidateId.slice(0, 80)
        : null,
    candidates: body.candidates
      .slice(0, 12)
      .flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const row = item as Record<string, unknown>;
        if (typeof row.id !== "string") return [];
        return [{
          id: row.id.slice(0, 80),
          score:
            typeof row.score === "number" && Number.isFinite(row.score)
              ? row.score
              : null,
          selected: row.selected === true,
        }];
      }),
    gates: body.gates
      .slice(0, 20)
      .flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const row = item as Record<string, unknown>;
        if (typeof row.name !== "string") return [];
        return [{
          name: row.name.slice(0, 80),
          status:
            typeof row.status === "string" ? row.status.slice(0, 40) : "unknown",
          summary:
            typeof row.summary === "string" ? row.summary.slice(0, 240) : null,
        }];
      }),
    failures: body.failures
      .slice(0, 8)
      .flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const row = item as Record<string, unknown>;
        if (typeof row.stage !== "string") return [];
        return [{
          stage: row.stage.slice(0, 80),
          code: typeof row.code === "string" ? row.code.slice(0, 80) : null,
          summary:
            typeof row.summary === "string" ? row.summary.slice(0, 240) : null,
        }];
      }),
    routeChecks: body.routeChecks
      .slice(0, 20)
      .flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const row = item as Record<string, unknown>;
        if (typeof row.route !== "string") return [];
        return [{
          route: row.route.slice(0, 160),
          viewport:
            typeof row.viewport === "string" ? row.viewport.slice(0, 40) : "unknown",
          status:
            typeof row.status === "string" ? row.status.slice(0, 40) : "unknown",
          issues: Array.isArray(row.issues)
            ? row.issues
                .slice(0, 8)
                .flatMap((issue) =>
                  typeof issue === "string" ? [issue.slice(0, 160)] : [],
                )
            : [],
        }];
      }),
    assets:
      body.assets && typeof body.assets === "object" && !Array.isArray(body.assets)
        ? {
            requested: Math.max(0, Number((body.assets as Record<string, unknown>).requested) || 0),
            placed: Math.max(0, Number((body.assets as Record<string, unknown>).placed) || 0),
            skipped: Math.max(0, Number((body.assets as Record<string, unknown>).skipped) || 0),
            providerFailure:
              typeof (body.assets as Record<string, unknown>).providerFailure === "string"
                ? String((body.assets as Record<string, unknown>).providerFailure).slice(0, 240)
                : null,
          }
        : null,
    runtimeExcerpt:
      typeof body.runtimeExcerpt === "string"
        ? body.runtimeExcerpt.slice(0, 2_000)
        : null,
    preview,
    recordedAt: Number(body.recordedAt),
  };
}

export async function agentFollowUpInternal(
  request: Request,
  env: InternalEnv,
  pathname: string,
): Promise<Response | null> {
  if (pathname !== PREVIEW_PATH && pathname !== EVIDENCE_PATH) return null;
  if (request.method !== "POST")
    return json({ error: "Use POST." }, 405);
  const authorization = request.headers.get("Authorization") || "";
  const supplied = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  if (!sameSecret(supplied, env.REVISION_COORDINATOR_SECRET))
    return json({ error: "Unauthorized" }, 401);
  let value: unknown;
  const length = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(length) && length > 200_000)
    return json({ error: "Payload too large." }, 413);
  try {
    value = await request.json();
  } catch {
    return json({ error: "Invalid JSON." }, 400);
  }
  if (pathname === EVIDENCE_PATH) {
    const evidence = parseRunEvidence(value);
    if (!evidence) return json({ error: "Invalid run evidence." }, 400);
    await env.REVISION_COORDINATOR.getByName(
      evidence.repository.toLowerCase(),
    ).recordAgentRunEvidence(evidence);
    return json({ ok: true });
  }
  const delivery = parsePreviewDelivery(value);
  if (!delivery) return json({ error: "Invalid preview delivery." }, 400);
  await env.REVISION_COORDINATOR.getByName(
    delivery.repository.toLowerCase(),
  ).recordPreviewDelivery(delivery);
  return json({ ok: true });
}

type FailureLogCacheEntry = {
  status: AgentGithubLogs["status"];
  source: string | null;
  job: string | null;
  step: string | null;
  excerpt: string | null;
  message: string | null;
  fetchedAt: number;
};

type AdminFollowUpEnv = {
  AGENT_FOLLOW_UPS_ENABLED?: string;
  OPENCODE_GO_API_KEY?: string;
  GITHUB_ORG_TOKEN?: string;
  GENERATION_LEDGER: {
    getByName(name: string): {
      getAttempt(id: string): Promise<
        | (Pick<
            AttemptDetail,
            | "attemptId"
            | "repository"
            | "runId"
            | "runAttempt"
            | "profile"
            | "executionStatus"
            | "deliveryStatus"
            | "failure"
            | "events"
            | "workflowEvents"
          > & {
            issueNumber?: number | null;
            previewUrl?: string | null;
          })
        | null
      >;
      issueRepository(issueNumber: number): Promise<string | null>;
      readWorkflowFailureSummary(
        attemptId: string,
        stage: string,
      ): Promise<{
        evidenceHash: string;
        summary: string;
        createdAt: number;
      } | null>;
      recordWorkflowFailureSummary(input: {
        attemptId: string;
        stage: string;
        evidenceHash: string;
        summary: string;
      }): Promise<void>;
      readWorkflowFailureLog?(
        attemptId: string,
        stage: string,
      ): Promise<FailureLogCacheEntry | null>;
      recordWorkflowFailureLog?(input: {
        attemptId: string;
        stage: string;
        runAttempt: number;
        status: AgentGithubLogs["status"];
        source: string | null;
        job: string | null;
        step: string | null;
        excerpt: string | null;
        message: string | null;
      }): Promise<void>;
    };
  };
  REVISION_COORDINATOR: {
    getByName(name: string): {
      readAgentThread(repo: string): Promise<AgentThreadPage>;
      agentRunEvidence(
        repo: string,
        attemptId: string,
      ): Promise<AgentRunEvidence | null>;
      reserveAgentCommand(
        repo: string,
        requestId: string,
      ): Promise<AgentCommandReservation>;
      releaseAgentCommand(
        repo: string,
        requestId: string,
        reservedAt: number,
      ): Promise<void>;
      appendAgentExchange(
        input: AgentExchangeInput,
      ): Promise<{ message: { id: string } }>;
      enqueueAgentFollowUp(input: {
        requestId: string;
        repo: string;
        baseSha: string;
        baseDeploymentId: string;
        brief: string;
        feedbackText: string;
        suggestionId: string;
      }): Promise<
        | { ok: true; requestId: string; queueStatus: string }
        | { ok: false; code: string; error: string }
      >;
    };
  };
};

function adminTextForSuggestion(
  thread: AgentThreadPage,
  suggestionId: string,
): string {
  const index = thread.messages.findIndex((message) =>
    message.suggestions.some((item) => item.id === suggestionId),
  );
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const message = thread.messages[cursor];
    if (message.role === "admin" && message.text.trim())
      return message.text.trim().slice(0, 2_000);
  }
  return "Apply the suggested fix.";
}

async function applyAgentSuggestion(
  request: Request,
  env: AdminFollowUpEnv,
  attemptId: string,
  suggestionId: string,
): Promise<Response> {
  if (request.method !== "POST")
    return json({ error: { code: "method_not_allowed", message: "Use POST." } }, 405);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: { code: "invalid_input", message: "Invalid JSON." } }, 400);
  }
  const requestId = String(body.requestId || "");
  const baseDeploymentId = String(body.baseDeploymentId || "");
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
      requestId,
    ) ||
    !DEPLOYMENT.test(baseDeploymentId)
  )
    return json(
      { error: { code: "invalid_input", message: "Invalid apply request." } },
      400,
    );
  const ledger = env.GENERATION_LEDGER.getByName("launchloom-generations");
  const attempt = await ledger.getAttempt(attemptId);
  if (!attempt)
    return json({ error: { code: "not_found", message: "Attempt not found." } }, 404);
  const siteRepository =
    (attempt.issueNumber
      ? await ledger.issueRepository(attempt.issueNumber)
      : null) || attempt.repository;
  if (!siteRepository)
    return json(
      { error: { code: "unavailable", message: "This attempt has no client site." } },
      409,
    );
  if (
    attempt.executionStatus !== "failed" &&
    !["preview_ready", "published"].includes(String(attempt.deliveryStatus))
  )
    return json(
      {
        error: {
          code: "preview_not_writable",
          message: "Only a verified preview can be revised.",
        },
      },
      409,
    );
  const coordinator = env.REVISION_COORDINATOR.getByName(
    siteRepository.toLowerCase(),
  );
  const thread = await coordinator.readAgentThread(siteRepository);
  if (attempt.executionStatus === "failed" && !thread.latestPreview)
    return json(
      {
        error: {
          code: "preview_not_writable",
          message: "A verified preview is required before a fix can be applied.",
        },
      },
      409,
    );
  const ownerId = thread.latestPreview?.attemptId;
  if (
    ownerId &&
    !ownerId.startsWith("agent:") &&
    (ownerId !== attemptId || attempt.executionStatus === "failed")
  ) {
    const owner = await env.GENERATION_LEDGER.getByName(
      "launchloom-generations",
    ).getAttempt(ownerId);
    if (
      !owner ||
      !["preview_ready", "published"].includes(String(owner.deliveryStatus))
    )
      return json(
        {
          error: {
            code: "preview_not_writable",
            message: "The pinned preview is not a verified delivery.",
          },
        },
        409,
      );
  }
  const suggestion = thread.messages
    .flatMap((message) => message.suggestions)
    .find((item) => item.id === suggestionId);
  if (!suggestion)
    return json(
      { error: { code: "not_found", message: "Suggestion not found." } },
      404,
    );
  if (!suggestion.baseSha || !suggestion.baseDeploymentId)
    return json(
      {
        error: {
          code: "preview_base_missing",
          message: "This suggestion has no pinned preview. Ask for a new suggestion.",
        },
      },
      409,
    );
  if (baseDeploymentId !== suggestion.baseDeploymentId)
    return json(
      {
        error: {
          code: "preview_base_moved",
          message: "The preview moved. Open the latest preview before applying this fix.",
        },
      },
      409,
    );
  const result = await coordinator.enqueueAgentFollowUp({
    requestId,
    repo: siteRepository,
    baseSha: suggestion.baseSha,
    baseDeploymentId: suggestion.baseDeploymentId,
    brief: suggestion.brief,
    feedbackText: adminTextForSuggestion(thread, suggestion.id),
    suggestionId,
  });
  if (!result.ok) {
    const status = result.code === "preview_base_moved" ? 409 : 409;
    return json({ error: { code: result.code, message: result.error } }, status);
  }
  return json(
    {
      ok: true,
      requestId: result.requestId,
      queueStatus: result.queueStatus,
    },
    202,
  );
}

async function readAttemptEvidence(
  env: AdminFollowUpEnv,
  siteRepository: string,
  attemptRepository: string | null,
  attemptId: string,
): Promise<AgentRunEvidence | null> {
  const primary = await env.REVISION_COORDINATOR.getByName(
    siteRepository.toLowerCase(),
  ).agentRunEvidence(siteRepository, attemptId);
  if (primary || !attemptRepository) return primary;
  if (attemptRepository.toLowerCase() === siteRepository.toLowerCase())
    return primary;
  return env.REVISION_COORDINATOR.getByName(
    attemptRepository.toLowerCase(),
  ).agentRunEvidence(attemptRepository, attemptId);
}

async function loadFailureLogs({
  ledger,
  attemptId,
  stage,
  runId,
  runAttempt,
  token,
  apiKey,
  signal,
}: {
  ledger: {
    readWorkflowFailureLog?(
      attemptId: string,
      stage: string,
    ): Promise<FailureLogCacheEntry | null>;
    recordWorkflowFailureLog?(input: {
      attemptId: string;
      stage: string;
      runAttempt: number;
      status: AgentGithubLogs["status"];
      source: string | null;
      job: string | null;
      step: string | null;
      excerpt: string | null;
      message: string | null;
    }): Promise<void>;
  };
  attemptId: string;
  stage: string;
  runId: string | null;
  runAttempt: number | null;
  token?: string;
  apiKey?: string;
  signal?: AbortSignal;
}): Promise<AgentGithubLogs> {
  let cached: FailureLogCacheEntry | null = null;
  try {
    cached = (await ledger.readWorkflowFailureLog?.(attemptId, stage)) ?? null;
  } catch {
    cached = null;
  }
  if (
    cached &&
    (cached.status !== "unavailable" ||
      Date.now() - cached.fetchedAt < 5 * 60_000)
  ) {
    return {
      status: cached.status,
      source: cached.source,
      job: cached.job,
      step: cached.step,
      excerpt: cached.excerpt,
      message: cached.message,
    };
  }

  let logs: AgentGithubLogs;
  try {
    logs = await fetchFailedStageLogs({
      token,
      runId,
      runAttempt,
      stage,
      apiKey,
      signal,
    });
  } catch {
    logs = {
      status: "unavailable",
      source: null,
      job: null,
      step: null,
      excerpt: null,
      message: "The GitHub Actions log could not be fetched.",
    };
  }
  try {
    await ledger.recordWorkflowFailureLog?.({
      attemptId,
      stage,
      runAttempt: runAttempt ?? 1,
      ...logs,
    });
  } catch {
    // The cache is best effort; a failed write must not block the answer.
  }
  return logs;
}

async function projectAgentThread(
  thread: AgentThreadPage,
  attempt: { attemptId: string; deliveryStatus?: string },
  coordinator: {
    agentRunEvidence(
      repo: string,
      attemptId: string,
    ): Promise<AgentRunEvidence | null>;
  },
  repository: string,
): Promise<AgentThreadPage> {
  thread.latestEvidence = await coordinator.agentRunEvidence(
    repository,
    attempt.attemptId,
  );
  if (
    !["preview_ready", "published"].includes(
      String(attempt.deliveryStatus),
    ) ||
    thread.latestPreview?.attemptId !== attempt.attemptId
  )
    thread.writable = false;
  return thread;
}

export async function agentFollowUpsAdmin(
  request: Request,
  env: AdminFollowUpEnv,
  principal: { role?: string } | null | undefined,
  pathname: string,
  context?: Pick<ExecutionContext, "waitUntil">,
): Promise<Response | null> {
  const suffix = pathname.startsWith(ADMIN_PREFIX)
    ? pathname.slice(ADMIN_PREFIX.length)
    : pathname;
  const summaryMatch = WORKFLOW_SUMMARY.exec(suffix);
  if (summaryMatch) {
    const reject = (code: string, message: string, status: number) =>
      json({ error: { code, message } }, status);
    if (!principal?.role || !["admin", "owner"].includes(principal.role))
      return reject("forbidden", "Admin access required.", 403);
    if (request.method !== "POST")
      return reject("method_not_allowed", "Use POST.", 405);
    if (env.AGENT_FOLLOW_UPS_ENABLED !== "true" || !env.OPENCODE_GO_API_KEY)
      return reject("unavailable", "AI summary unavailable.", 503);
    let attemptId: string;
    try {
      attemptId = decodeURIComponent(summaryMatch[1]);
    } catch {
      return reject("invalid_input", "Invalid attempt.", 400);
    }
    if (!ATTEMPT.test(attemptId))
      return reject("invalid_input", "Invalid attempt.", 400);
    if (authAttemptRateLimit("workflow-failure-summary", request) !== null)
      return reject("rate_limited", "Too many summary requests. Try again in a minute.", 429);
    try {
      const ledger = env.GENERATION_LEDGER.getByName("launchloom-generations");
      const attempt = await ledger.getAttempt(attemptId);
      if (!attempt)
        return reject("not_found", "Attempt not found.", 404);
      const siteRepository =
        (attempt.issueNumber
          ? await ledger.issueRepository(attempt.issueNumber)
          : null) || attempt.repository;
      const evidence = siteRepository
        ? await readAttemptEvidence(
            env,
            siteRepository,
            attempt.repository,
            attemptId,
          )
        : null;
      const failure = buildWorkflowFailureEvidence({
        attempt,
        stage: summaryMatch[2],
        evidence,
        apiKey: env.OPENCODE_GO_API_KEY,
      });
      if (!failure)
        return reject("not_found", "No failure was recorded for this stage.", 404);
      const evidenceHash = await workflowFailureEvidenceHash(failure);
      const cached = await ledger.readWorkflowFailureSummary(
        attemptId,
        summaryMatch[2],
      );
      if (cached?.evidenceHash === evidenceHash) {
        const response = json({
          summary: cached.summary,
          evidenceHash,
          cached: true,
        });
        response.headers.set("Cache-Control", "no-store");
        return response;
      }
      const summary = await explainWorkflowFailure({
        apiKey: env.OPENCODE_GO_API_KEY,
        evidence: failure,
        signal: request.signal,
      });
      try {
        await ledger.recordWorkflowFailureSummary({
          attemptId,
          stage: summaryMatch[2],
          evidenceHash,
          summary,
        });
      } catch {
        // The summary is still useful even when its cache write fails.
      }
      const response = json({ summary, evidenceHash, cached: false });
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch {
      return reject("unavailable", "AI summary unavailable.", 503);
    }
  }
  const applyMatch = ADMIN_APPLY.exec(suffix);
  if (applyMatch) {
    if (!principal?.role || !["admin", "owner"].includes(principal.role))
      return json({ error: { code: "forbidden", message: "Admin access required." } }, 403);
    if (env.AGENT_FOLLOW_UPS_ENABLED !== "true")
      return json(
        { error: { code: "not_enabled", message: "Agent follow-ups are not enabled." } },
        503,
      );
    let attemptId: string;
    let suggestionId: string;
    try {
      attemptId = decodeURIComponent(applyMatch[1]);
      suggestionId = decodeURIComponent(applyMatch[2]);
    } catch {
      return json({ error: { code: "invalid_input", message: "Invalid request." } }, 400);
    }
    return applyAgentSuggestion(request, env, attemptId, suggestionId);
  }
  const match = ADMIN_THREAD.exec(suffix);
  if (!match) return null;
  if (!principal?.role || !["admin", "owner"].includes(principal.role))
    return json({ error: { code: "forbidden", message: "Admin access required." } }, 403);
  if (request.method !== "GET" && request.method !== "POST")
    return json(
      { error: { code: "method_not_allowed", message: "Use GET or POST." } },
      405,
    );
  if (env.AGENT_FOLLOW_UPS_ENABLED !== "true")
    return json(
      { error: { code: "not_enabled", message: "Agent follow-ups are not enabled." } },
      503,
    );
  let attemptId: string;
  try {
    attemptId = decodeURIComponent(match[1]);
  } catch {
    return json({ error: { code: "invalid_input", message: "Invalid attempt." } }, 400);
  }
  const ledger = env.GENERATION_LEDGER.getByName("launchloom-generations");
  const attempt = await ledger.getAttempt(attemptId);
  if (!attempt)
    return json({ error: { code: "not_found", message: "Attempt not found." } }, 404);
  const siteRepository =
    (attempt.issueNumber
      ? await ledger.issueRepository(attempt.issueNumber)
      : null) || attempt.repository;
  if (!siteRepository)
    return json(
      { error: { code: "unavailable", message: "This attempt has no client site." } },
      409,
    );
  const coordinator = env.REVISION_COORDINATOR.getByName(
    siteRepository.toLowerCase(),
  );
  if (request.method === "GET") {
    const thread = await coordinator.readAgentThread(siteRepository);
    return json({
      thread: await projectAgentThread(
        thread,
        attempt,
        coordinator,
        siteRepository,
      ),
    });
  }
  const apiKey = env.OPENCODE_GO_API_KEY;
  if (!apiKey)
    return json(
      { error: { code: "unavailable", message: "The follow-up agent is unavailable." } },
      503,
    );
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: { code: "invalid_input", message: "Invalid JSON." } }, 400);
  }
  const requestId = String(body.requestId || "");
  const text = String(body.text || "").trim().slice(0, 2_000);
  let mode = String(body.mode || "auto");
  const requestedStage = String(body.stage || "").trim();
  const wantsStream = request.headers.get("Accept") === AGENT_FOLLOW_UP_STREAM;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(requestId) ||
    !text ||
    !["auto", "question", "improvement", "diagnose"].includes(mode) ||
    (requestedStage && !/^[a-z0-9_]{1,80}$/u.test(requestedStage))
  )
    return json(
      { error: { code: "invalid_input", message: "Invalid follow-up request." } },
      400,
    );
  const reservation = await coordinator.reserveAgentCommand(
    siteRepository,
    requestId,
  );
  const readThread = async () =>
    projectAgentThread(
      await coordinator.readAgentThread(siteRepository),
      attempt,
      coordinator,
      siteRepository,
    );
  if (reservation.duplicate) {
    if (!reservation.outcome) {
      return json(
        {
          error: {
            code: "reply_pending",
            message: "The original reply is still finishing. Try again shortly.",
          },
        },
        409,
      );
    }
    if (reservation.outcome === "choose_mode")
      return json({ ok: true, fallback: "choose_mode" });
    if (reservation.outcome === "legacy" && wantsStream)
      return json({
        error: { code: "historical_reply", message: "Check the conversation for the original reply before sending again." },
      }, 409);
    return json({ ok: true, thread: await readThread() });
  }
  const command = { requestId, reservedAt: reservation.reservedAt };
  const release = () =>
    coordinator.releaseAgentCommand(siteRepository, requestId, command.reservedAt);
  let current: AgentThreadPage;
  let selectedEvidence: AgentRunEvidence | null;
  try {
    [current, selectedEvidence] = await Promise.all([
      coordinator.readAgentThread(siteRepository),
      readAttemptEvidence(
        env,
        siteRepository,
        attempt.repository,
        attemptId,
      ),
    ]);
  } catch (error) {
    await release();
    throw error;
  }
  const failedRun = attempt.executionStatus === "failed";
  if (!current.writable && mode === "improvement" && !failedRun) {
    await release();
    return json(
      {
        error: {
          code: "preview_not_writable",
          message: "Only a verified preview can receive an improvement request.",
        },
      },
      409,
    );
  }
  const diagnosisStage =
    failedRun || mode === "diagnose"
      ? requestedStage || attempt.failure.stage || ""
      : "";
  if (mode === "diagnose" && !/^[a-z0-9_]{1,80}$/u.test(diagnosisStage)) {
    await release();
    return json(
      {
        error: {
          code: "invalid_input",
          message: "Choose a failed stage to diagnose.",
        },
      },
      400,
    );
  }
  let diagnosisHash: string | null = null;
  let cachedSummary: Awaited<
    ReturnType<typeof ledger.readWorkflowFailureSummary>
  > = null;
  const wantsFailureContext = mode === "diagnose" || failedRun;
  try {
    const diagnosisEvidence =
      wantsFailureContext && diagnosisStage
        ? buildWorkflowFailureEvidence({
            attempt,
            stage: diagnosisStage,
            evidence: selectedEvidence,
            apiKey,
          })
        : null;
    diagnosisHash = diagnosisEvidence
      ? await workflowFailureEvidenceHash(diagnosisEvidence)
      : null;
    cachedSummary =
      wantsFailureContext && diagnosisStage
        ? await ledger.readWorkflowFailureSummary(attemptId, diagnosisStage)
        : null;
  } catch (error) {
    await release();
    throw error;
  }
  const diagnosis =
    wantsFailureContext && diagnosisStage
      ? buildAgentFailureContext({
          attempt,
          repository: siteRepository,
          stage: diagnosisStage,
          evidence: selectedEvidence,
          apiKey,
          cachedSummary:
            cachedSummary?.evidenceHash === diagnosisHash
              ? cachedSummary.summary
              : null,
        })
      : null;
  if (mode === "diagnose" && !diagnosis) {
    await release();
    return json(
      {
        error: {
          code: "not_found",
          message: "No failure was recorded for this stage.",
        },
      },
      404,
    );
  }
  if (diagnosis && failedRun && diagnosisStage) {
    diagnosis.githubLogs = await loadFailureLogs({
      ledger,
      attemptId,
      stage: diagnosisStage,
      runId: attempt.runId ?? null,
      runAttempt: attempt.runAttempt ?? null,
      token: env.GITHUB_ORG_TOKEN,
      apiKey,
      signal: request.signal,
    });
  }
  if (
    mode === "improvement" &&
    String(body.baseDeploymentId || "") !==
      String(current.latestPreview?.deploymentId || "")
  ) {
    await release();
    return json(
      {
        error: {
          code: "preview_base_moved",
          message: "Open the latest preview before requesting this change.",
        },
      },
      409,
    );
  }
  const history = current.messages
    .filter((message) => message.attemptId === attemptId)
    .slice(-12)
    .map((message) => `${message.role}: ${message.text}`)
    .join("\n");
  const run = async (
    onText?: (text: string) => void,
    signal?: AbortSignal,
  ): Promise<AgentFollowUpResponse> => {
    const timeout = (ms: number) => {
      const deadline = AbortSignal.timeout(ms);
      return signal ? AbortSignal.any([signal, deadline]) : deadline;
    };
    let intent: "question" | "improvement" | "mixed" | "unsupported" | "diagnose" =
      mode === "improvement"
        ? "improvement"
        : mode === "diagnose"
          ? "diagnose"
          : "question";
    if (mode === "auto") {
      try {
        const classified = await classifyFollowUp({
          apiKey,
          text,
          evidence: selectedEvidence,
          signal: timeout(20_000),
        });
        intent = classified.intent;
      } catch {
        signal?.throwIfAborted();
        await coordinator.appendAgentExchange({
          repo: siteRepository,
          attemptId,
          adminText: text,
          agentText: failedRun
            ? "Please choose Diagnose failure, Ask about this run, or Suggest a fix."
            : "Please choose Ask about this run or Request an improvement.",
          intent: "unsupported",
          suggestions: [],
          command: { ...command, chooseMode: true },
        });
        return { ok: true, fallback: "choose_mode" };
      }
    }
    if (!current.writable && mode !== "diagnose" && !failedRun)
      intent = "question";
    let answer: string;
    let rawSuggestions: Awaited<ReturnType<typeof answerFollowUp>>["suggestions"];
    try {
      const result = await answerFollowUp({
        apiKey,
        text,
        intent,
        evidence: selectedEvidence,
        diagnosis,
        previewAvailable: Boolean(current.latestPreview),
        history,
        signal: timeout(45_000),
        onText,
      });
      answer = result.answer;
      rawSuggestions = result.suggestions;
    } catch (error) {
      if (onText) throw error;
      answer = "The agent could not answer this request. Retry in a moment.";
      rawSuggestions = [];
    }
    const preview = current.latestPreview;
    const canSuggest =
      mode !== "diagnose" &&
      Boolean(preview) &&
      (failedRun
        ? intent === "improvement" || intent === "mixed"
        : current.writable &&
          ["preview_ready", "published"].includes(attempt.deliveryStatus));
    const suggestions = (canSuggest ? rawSuggestions : []).map((suggestion) => ({
      ...suggestion,
      baseDeploymentId: preview?.deploymentId || null,
      baseSha: preview?.sha || null,
      brief: buildRevisionBrief({ suggestion, adminText: text, preview }),
    }));
    signal?.throwIfAborted();
    await coordinator.appendAgentExchange({
      repo: siteRepository,
      attemptId,
      adminText: text,
      agentText: answer,
      intent,
      suggestions,
      command,
    });
    return { ok: true, thread: await readThread() };
  };
  const runReserved = async (
    onText?: (text: string) => void,
    signal?: AbortSignal,
  ) => {
    try {
      return await run(onText, signal);
    } catch (error) {
      await release();
      throw error;
    }
  };
  return wantsStream
    ? streamFollowUp(runReserved, request.signal, context)
    : json(await runReserved());
}
