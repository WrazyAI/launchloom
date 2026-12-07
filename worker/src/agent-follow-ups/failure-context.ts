import type { AttemptDetail } from "../../../src/lib/admin-contracts";
import type {
  AgentFailureContext,
  AgentGithubLogs,
  AgentRunEvidence,
} from "../../../src/lib/agent-follow-ups";
import {
  createPrivacyPolicy,
  projectTraceText,
  scrubContactText,
  scrubTraceText,
} from "../../../src/lib/generation-activity-contract.mjs";
import { buildWorkflowFailureEvidence } from "./workflow-summary";

export type FailureAttempt = Pick<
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
>;

function runUrl(attempt: Pick<AttemptDetail, "runId" | "runAttempt">) {
  if (!attempt.runId || !/^[1-9]\d{0,19}$/u.test(attempt.runId)) return null;
  return `https://github.com/WrazyAI/launchloom/actions/runs/${attempt.runId}${
    attempt.runAttempt ? `/attempts/${attempt.runAttempt}` : ""
  }`;
}

export function buildAgentFailureContext({
  attempt,
  repository,
  stage,
  evidence,
  cachedSummary,
  githubLogs = null,
  apiKey,
}: {
  attempt: FailureAttempt;
  repository: string;
  stage: string;
  evidence: AgentRunEvidence | null;
  cachedSummary: string | null;
  githubLogs?: AgentGithubLogs | null;
  apiKey?: string;
}): AgentFailureContext | null {
  const policy = createPrivacyPolicy({
    sensitiveValues: apiKey ? [apiKey] : [],
  });
  const scrub = (value: unknown) => {
    const projected = projectTraceText(value, policy, { mode: "error" });
    return projected.kind === "text" ? projected.text : null;
  };
  const scrubLogExcerpt = (value: string | null) => {
    if (!value) return null;
    return scrubContactText(
      scrubTraceText(value, policy, 12_000, { preserveWhitespace: true }),
    )
      .trim()
      .slice(0, 12_000);
  };
  const failure = buildWorkflowFailureEvidence({
    attempt,
    stage,
    evidence,
    apiKey,
  });
  if (!failure) return null;
  const stages = new Map<
    string,
    { stage: string; status: string; verified: boolean }
  >();
  for (const event of [
    ...(attempt.workflowEvents ?? []),
    ...attempt.events,
  ]) {
    if (
      ["execution", "delivery"].includes(event.stage) ||
      /(^|:)cost:/u.test(event.eventKey)
    )
      continue;
    const verified =
      event.source === "github-reconcile" &&
      event.eventKey === `github-step:${event.stage}`;
    const current = stages.get(event.stage);
    if (!current || verified || !current.verified)
      stages.set(event.stage, {
        stage: event.stage,
        status: scrub(event.status) ?? "unknown",
        verified,
      });
  }
  const attributed =
    attempt.executionStatus === "failed" && attempt.failure.stage === stage
      ? attempt.failure
      : null;
  const recordedFailure = evidence?.failures.find((item) => item.stage === stage);
  return {
    attemptId: attempt.attemptId,
    repository: scrub(repository),
    runId: attempt.runId ?? null,
    runAttempt: attempt.runAttempt ?? null,
    runUrl: runUrl(attempt),
    profile: attempt.profile,
    executionStatus: attempt.executionStatus,
    deliveryStatus: attempt.deliveryStatus,
    stage,
    hasPreview: ["preview_ready", "published"].includes(
      attempt.deliveryStatus,
    ),
    failure: {
      code: failure.code,
      detail: failure.excerpts[0] ?? null,
      summary: scrub(attributed?.summary ?? recordedFailure?.summary),
      nextStep: scrub(attributed?.nextStep),
      category: scrub(attributed?.category),
    },
    stages: [...stages.values()].slice(0, 40),
    runtime: {
      gates: failure.gates,
      routeChecks: (evidence?.routeChecks ?? []).slice(0, 12),
      assets: evidence?.assets ?? null,
      excerpt: failure.runtimeExcerpt,
    },
    githubLogs: githubLogs
      ? {
          ...githubLogs,
          job: githubLogs.job ? scrub(githubLogs.job) : null,
          step: githubLogs.step ? scrub(githubLogs.step) : null,
          excerpt: scrubLogExcerpt(githubLogs.excerpt),
          message: githubLogs.message ? scrub(githubLogs.message) : null,
        }
      : null,
    cachedSummary: scrub(cachedSummary),
  };
}
