import { DurableObject } from "cloudflare:workers";
import {PublicationStore, type PublicationInput, type PublicationCommand} from "./publication";
import { renderLifecycleEmail } from "../../emails/render-email.mjs";
import {
  encodeFeedbackStructureMarker,
  feedbackStructureIsEmpty,
  feedbackStructureSummary,
  parseFeedbackStructure,
} from "./feedback-structure";
import type {
  AgentCommandReservation,
  AgentExchangeInput,
  AgentMessage,
  AgentRunEvidence,
  AgentSuggestion,
  AgentThreadPage,
  PreviewDelivery,
} from "../../src/lib/agent-follow-ups";

export type RevisionStage = "developer" | "client";
export type QueueStatus =
  "dispatching" | "dispatched" | "running" | "queued" | "completed" | "failed";

export interface RevisionCoordinatorEnv {
  GITHUB_ORG_TOKEN: string;
  RESEND_API_KEY?: string;
  LAUNCHLOOM_FROM_EMAIL?: string;
  LAUNCHLOOM_FEEDBACK_EMAIL?: string;
}

export interface RevisionRequestInput {
  requestId: string;
  fingerprint: string;
  stage: RevisionStage;
  repo: string;
  pr?: number;
  feedbackIssue?: number;
  siteId: string;
  clientEmail: string;
  reviewedPage: string;
  reviewedSha?: string;
  category: string;
  feedback: string;
  structure?: string;
  creativeRepairSessionId?: string;
  source?: "feedback" | "agent_follow_up";
  brief?: string;
  baseSha?: string;
  baseDeploymentId?: string;
  suggestionId?: string;
}

export const MAX_FEEDBACK_STRUCTURE_LENGTH = 6_000;
export const FEEDBACK_IMAGE_DAILY_LIMIT = 12;

type RevisionRow = {
  request_id: string;
  fingerprint: string;
  stage: RevisionStage;
  repo: string;
  pr: number | null;
  feedback_issue: number | null;
  site_id: string;
  client_email: string;
  reviewed_page: string;
  category: string;
  feedback: string;
  structure: string | null;
  comment_id: number | null;
  status: QueueStatus;
  created_at: number;
  started_at: number | null;
  completed_at: number | null;
  dispatch_attempts: number;
  promoted_request_id: string | null;
  failure: string | null;
  publication_id: string | null;
  base_sha: string | null;
  reviewed_sha: string | null;
  source: "feedback" | "agent_follow_up";
  brief: string | null;
  base_deployment_id: string | null;
  suggestion_id: string | null;
};

type FailureNotice = {
  requestId: string;
  reason: string;
  attempts: number;
  siteUrl?: string;
  runUrl?: string;
  nextAttemptAt: number;
};

export type AgentFollowUpRequest = {
  requestId: string;
  repo: string;
  baseSha: string;
  baseDeploymentId: string;
  brief: string;
  feedbackText: string;
  suggestionId: string;
};

export type EnqueueResult =
  | {
      ok: true;
      requestId: string;
      queueStatus: "started" | "queued" | "duplicate";
    }
  | {
      ok: false;
      code:
        | "revision_queue_full"
        | "creative_override_started"
        | "revision_request_mismatch"
        | "revision_request_failed"
        | "preview_base_moved"
        | "suggestion_missing"
        | "suggestion_already_started"
        | "revision_in_progress";
      error: string;
    };

export type ClaimResult = {
  run: boolean;
  status: QueueStatus | "missing";
  request?: {
    source: "feedback" | "agent_follow_up";
    brief: string | null;
    feedback: string;
    baseSha: string | null;
    baseDeploymentId: string | null;
    suggestionId: string | null;
    repo: string;
    pr: number | null;
  };
};

export type CompletionResult = {
  ok: true;
  promoted: null | {
    requestId: string;
    stage: RevisionStage;
    category: string;
    feedback: string;
  };
};

export type CreativeRepairStatus =
  "available" | "dispatching" | "queued" | "running" | "completed" | "failed";

export type CreativeRepairFinding = {
  category: string;
  severity: "critical" | "major" | "minor" | "info";
  evidence: string;
  recommendation?: string;
};

export type CreativeHumanDisposition =
  "accepted-with-feedback" | "override-publish";

export type CreativeRepairSessionInput = {
  sessionId: string;
  repo: string;
  pr: number;
  siteId: string;
  headSha: string;
  candidateId: string;
  repairAvailable: boolean;
  previewUrl?: string | null;
  findings: CreativeRepairFinding[];
};

type CreativeRepairRow = {
  session_id: string;
  repo: string;
  pr: number;
  site_id: string;
  head_sha: string;
  candidate_id: string;
  repair_available: number;
  preview_url: string | null;
  findings_json: string;
  status: CreativeRepairStatus;
  attempt_consumed: number;
  created_at: number;
  updated_at: number;
  result_preview_url: string | null;
  result_review_url: string | null;
  outcome: string | null;
  failure: string | null;
};

export type CreativeRepairSessionView = {
  sessionId: string;
  status: CreativeRepairStatus;
  attemptConsumed: boolean;
  candidateId: string;
  repairAvailable: boolean;
  previewUrl: string | null;
  findings: CreativeRepairFinding[];
  resultPreviewUrl: string | null;
  resultReviewUrl: string | null;
  outcome: string | null;
  failure: string | null;
  humanDisposition: CreativeHumanDisposition | null;
  overrideStatus: "dispatching" | "failed" | "published" | null;
  overrideFailure: string | null;
};

type CreativeDecisionInput = {
  decisionId: string;
  sessionId: string;
  repo: string;
  pr: number;
  headSha: string;
  candidateId: string;
  disposition: CreativeHumanDisposition;
  reviewerEmail: string;
  feedbackRequestId?: string;
};

type CreativeOverrideStart =
  | { started: true; status: "dispatching" }
  | {
      started: false;
      status:
        | "missing"
        | "stale"
        | "ineligible"
        | "revision_in_progress"
        | "revision_queue_halted"
        | "dispatching"
        | "published";
      approvedSha?: string;
    };

export type CreativeRepairClaim = {
  run: boolean;
  status: CreativeRepairStatus | "missing" | "stale" | "publication_in_progress";
  session?: CreativeRepairSessionInput;
};

const ACTIVE = "('dispatching','dispatched','running')";
const DISPATCH_RETRY_MS = 15 * 60_000;
const RUN_TIMEOUT_MS = 50 * 60_000;
const CREATIVE_OVERRIDE_STALE_MS = 2 * 60_000;
const RETENTION_MS = 30 * 24 * 60 * 60_000;
const LEGACY_FAILURE_NOTICE_KEY = "pending-failure-notice";
const FAILURE_NOTICE_PREFIX = "pending-failure-notice:";

function failureNoticeKey(requestId: string) {
  return `${FAILURE_NOTICE_PREFIX}${requestId}`;
}

function cleanError(error: unknown) {
  return (
    error instanceof Error ? error.message : String(error || "Unknown error")
  )
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 500);
}

function safeReviewedPage(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

function safeDiagnosticRunUrl(value: string) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "github.com" ||
      url.username ||
      url.password ||
      !/^\/WrazyAI\/launchloom\/actions\/runs\/[1-9][0-9]*\/?$/u.test(
        url.pathname,
      )
    )
      return "";
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

async function github(
  env: RevisionCoordinatorEnv,
  path: string,
  init: RequestInit = {},
) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env.GITHUB_ORG_TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "LaunchLoom-Revision-Coordinator",
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers,
    },
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`GitHub ${response.status}: ${detail}`);
  }
  return response;
}

async function notifyFailure(
  env: RevisionCoordinatorEnv,
  row: RevisionRow,
  reason: string,
  failureSiteUrl = "",
  failureRunUrl = "",
) {
  if (
    !env.RESEND_API_KEY ||
    !env.LAUNCHLOOM_FROM_EMAIL ||
    !env.LAUNCHLOOM_FEEDBACK_EMAIL
  )
    return true;
  const diagnosticTarget = row.pr
    ? `https://github.com/${row.repo}/pull/${row.pr}`
    : `https://github.com/${row.repo}/issues/${row.feedback_issue}`;
  const reviewedPage = safeReviewedPage(failureSiteUrl || row.reviewed_page);
  if (!reviewedPage) {
    console.error(
      JSON.stringify({
        event: "revision.failure_email_missing_reviewed_page",
        repo: row.repo,
        requestId: row.request_id,
      }),
    );
    return false;
  }
  const rendered = renderLifecycleEmail({
    audience: "manual-attention",
    kind: "revision-failed",
    clientName: row.site_id,
    previewUrl: reviewedPage,
    reviewUrl: reviewedPage,
    diagnosticPrUrl: diagnosticTarget,
    diagnosticRunUrl: safeDiagnosticRunUrl(failureRunUrl),
    clientFeedback: `${row.category ? `[${row.category}] ` : ""}${row.feedback}`,
    revisionOutcome: `${reason}\n\nRequest ID: ${row.request_id}`,
  });
  let response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `revision-failed-coordinator-${row.request_id}`,
      },
      body: JSON.stringify({
        from: env.LAUNCHLOOM_FROM_EMAIL,
        to: [env.LAUNCHLOOM_FEEDBACK_EMAIL],
        ...rendered,
        tags: [{ name: "launchloom_kind", value: "revision-queue-failed" }],
      }),
    });
  } catch {
    return false;
  }
  if (!response.ok)
    console.error(
      JSON.stringify({
        event: "revision.failure_email_failed",
        repo: row.repo,
        requestId: row.request_id,
        status: response.status,
      }),
    );
  else {
    const receipt = (await response.json().catch(() => ({}))) as {
      id?: string;
    };
    console.log(
      JSON.stringify({
        event: "revision.failure_email_sent",
        repo: row.repo,
        requestId: row.request_id,
        emailId: receipt.id || null,
      }),
    );
  }
  return response.ok;
}

export class RevisionCoordinator extends DurableObject<RevisionCoordinatorEnv> {
  private publications: PublicationStore;
  constructor(ctx: DurableObjectState, env: RevisionCoordinatorEnv) {
    super(ctx, env);
    this.publications = new PublicationStore(ctx.storage, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS revision_requests (
          request_id TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL,
          stage TEXT NOT NULL CHECK(stage IN ('developer','client')),
          repo TEXT NOT NULL,
          pr INTEGER,
          feedback_issue INTEGER,
          site_id TEXT NOT NULL,
          client_email TEXT NOT NULL,
          reviewed_page TEXT NOT NULL,
          category TEXT NOT NULL,
          feedback TEXT NOT NULL,
          structure TEXT,
          comment_id INTEGER,
          status TEXT NOT NULL CHECK(status IN ('dispatching','dispatched','running','queued','completed','failed')),
          created_at INTEGER NOT NULL,
          started_at INTEGER,
          completed_at INTEGER,
          dispatch_attempts INTEGER NOT NULL DEFAULT 0,
          promoted_request_id TEXT,
          failure TEXT
        );
        CREATE INDEX IF NOT EXISTS revision_requests_status ON revision_requests(status, created_at);
        CREATE INDEX IF NOT EXISTS revision_requests_fingerprint ON revision_requests(fingerprint, created_at);
        CREATE TABLE IF NOT EXISTS preview_deliveries (
          repo TEXT NOT NULL,
          attempt_id TEXT NOT NULL,
          project TEXT NOT NULL,
          pr INTEGER NOT NULL,
          sha TEXT NOT NULL,
          deployment_id TEXT NOT NULL,
          preview_url TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (repo, attempt_id)
        );
        CREATE INDEX IF NOT EXISTS preview_deliveries_repo_created ON preview_deliveries(repo, created_at DESC);
        CREATE TABLE IF NOT EXISTS agent_run_evidence (
          repo TEXT NOT NULL,
          attempt_id TEXT NOT NULL,
          evidence_json TEXT NOT NULL,
          recorded_at INTEGER NOT NULL,
          PRIMARY KEY (repo, attempt_id)
        );
        CREATE TABLE IF NOT EXISTS agent_threads (
          repo TEXT PRIMARY KEY,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS agent_messages (
          message_id TEXT PRIMARY KEY,
          repo TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin','agent')),
          text TEXT NOT NULL,
          intent TEXT,
          attempt_id TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS agent_messages_repo_created ON agent_messages(repo, created_at);
        CREATE TABLE IF NOT EXISTS agent_suggestions (
          suggestion_id TEXT PRIMARY KEY,
          message_id TEXT NOT NULL,
          repo TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL,
          request_id TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS agent_suggestions_message ON agent_suggestions(message_id);
        CREATE TABLE IF NOT EXISTS agent_commands (
          repo TEXT NOT NULL,
          request_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          outcome TEXT,
          PRIMARY KEY (repo, request_id)
        );
        CREATE TABLE IF NOT EXISTS ai_chat_limits (
          visitor_key TEXT PRIMARY KEY,
          window_started_at INTEGER NOT NULL,
          request_count INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS lead_events (
          scope TEXT NOT NULL,
          at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS lead_events_scope_at ON lead_events (scope, at);
        CREATE INDEX IF NOT EXISTS lead_events_at ON lead_events (at);
        CREATE TABLE IF NOT EXISTS feedback_image_usage (
          scope TEXT PRIMARY KEY,
          window_started_at INTEGER NOT NULL,
          image_count INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS creative_repair_sessions (
          session_id TEXT PRIMARY KEY,
          repo TEXT NOT NULL,
          pr INTEGER NOT NULL,
          site_id TEXT NOT NULL,
          head_sha TEXT NOT NULL,
          candidate_id TEXT NOT NULL,
          repair_available INTEGER NOT NULL,
          preview_url TEXT,
          findings_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('available','dispatching','queued','running','completed','failed')),
          attempt_consumed INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          result_preview_url TEXT,
          result_review_url TEXT,
          outcome TEXT,
          failure TEXT
        );
        CREATE INDEX IF NOT EXISTS creative_repair_sessions_created
          ON creative_repair_sessions(created_at);
        CREATE TABLE IF NOT EXISTS creative_review_decisions (
          decision_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          repo TEXT NOT NULL,
          pr INTEGER NOT NULL,
          head_sha TEXT NOT NULL,
          candidate_id TEXT NOT NULL,
          disposition TEXT NOT NULL CHECK(disposition IN ('accepted-with-feedback','override-publish')),
          reviewer_email TEXT NOT NULL,
          feedback_request_id TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS creative_review_decisions_session
          ON creative_review_decisions(session_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS creative_override_publications (
          session_id TEXT PRIMARY KEY,
          repo TEXT NOT NULL,
          pr INTEGER NOT NULL,
          head_sha TEXT NOT NULL,
          candidate_id TEXT NOT NULL,
          reviewer_email TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('dispatching','failed','published')),
          approved_sha TEXT,
          failure TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
      try {
        this.ctx.storage.sql.exec(
          "ALTER TABLE revision_requests ADD COLUMN structure TEXT",
        );
      } catch {
        // Existing Durable Objects already have the structure column.
      }
      this.publications.initialize();
      const commandColumns = this.ctx.storage.sql
        .exec<{ name: string }>("PRAGMA table_info(agent_commands)")
        .toArray();
      if (!commandColumns.some((column) => column.name === "outcome")) {
        // Historical reservations do not say whether an exchange was saved.
        this.ctx.storage.sql.exec(
          "ALTER TABLE agent_commands ADD COLUMN outcome TEXT DEFAULT 'legacy'",
        );
      }
      for (const name of ["publication_id", "base_sha", "reviewed_sha"]) {
        const columns = this.ctx.storage.sql.exec<{name:string}>("PRAGMA table_info(revision_requests)").toArray();
        if (!columns.some(column=>column.name===name))this.ctx.storage.sql.exec(`ALTER TABLE revision_requests ADD COLUMN ${name} TEXT`);
      }
      for (const [name, type] of [
        ["source", "TEXT NOT NULL DEFAULT 'feedback'"],
        ["brief", "TEXT"],
        ["base_deployment_id", "TEXT"],
        ["suggestion_id", "TEXT"],
      ] as const) {
        const columns = this.ctx.storage.sql
          .exec<{ name: string }>("PRAGMA table_info(revision_requests)")
          .toArray();
        if (!columns.some((column) => column.name === name))
          this.ctx.storage.sql.exec(
            `ALTER TABLE revision_requests ADD COLUMN ${name} ${type}`,
          );
      }
      await this.migrateLegacyFailureNotice();
    });
  }

  private creativeRepairRow(sessionId: string) {
    return this.ctx.storage.sql
      .exec<CreativeRepairRow>(
        "SELECT * FROM creative_repair_sessions WHERE session_id = ? LIMIT 1",
        sessionId,
      )
      .toArray()[0];
  }

  private creativeRepairView(
    row: CreativeRepairRow,
  ): CreativeRepairSessionView {
    let findings: CreativeRepairFinding[] = [];
    try {
      const parsed = JSON.parse(row.findings_json);
      if (Array.isArray(parsed)) findings = parsed;
    } catch {
      findings = [];
    }
    const decision = this.ctx.storage.sql
      .exec<{ disposition: CreativeHumanDisposition }>(
        "SELECT disposition FROM creative_review_decisions WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
        row.session_id,
      )
      .toArray()[0];
    const override = this.ctx.storage.sql
      .exec<{
        status: "dispatching" | "failed" | "published";
        failure: string | null;
      }>(
        "SELECT status, failure FROM creative_override_publications WHERE session_id = ? LIMIT 1",
        row.session_id,
      )
      .toArray()[0];
    return {
      sessionId: row.session_id,
      status: row.status,
      attemptConsumed: row.attempt_consumed > 0,
      candidateId: row.candidate_id,
      repairAvailable: row.repair_available === 1 && row.attempt_consumed === 0,
      previewUrl: row.preview_url,
      findings,
      resultPreviewUrl: row.result_preview_url,
      resultReviewUrl: row.result_review_url,
      outcome: row.outcome,
      failure: row.failure,
      humanDisposition: decision?.disposition || null,
      overrideStatus: override?.status || null,
      overrideFailure: override?.failure || null,
    };
  }

  async recordCreativeDisposition(input: CreativeDecisionInput): Promise<void> {
    const row = this.creativeRepairRow(input.sessionId);
    if (
      !row ||
      row.repo.toLowerCase() !== input.repo.toLowerCase() ||
      row.pr !== input.pr ||
      row.head_sha !== input.headSha ||
      row.candidate_id !== input.candidateId
    )
      throw new Error("Creative review session does not match the decision.");
    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO creative_review_decisions (
        decision_id, session_id, repo, pr, head_sha, candidate_id,
        disposition, reviewer_email, feedback_request_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.decisionId,
      input.sessionId,
      input.repo,
      input.pr,
      input.headSha,
      input.candidateId,
      input.disposition,
      input.reviewerEmail.toLowerCase(),
      input.feedbackRequestId || null,
      Date.now(),
    );
    if (input.disposition === "accepted-with-feedback")
      this.ctx.storage.sql.exec(
        `UPDATE creative_repair_sessions
         SET status = 'completed', repair_available = 0,
             outcome = 'developer-accepted-with-feedback', updated_at = ?
         WHERE session_id = ? AND status = 'available'`,
        Date.now(),
        input.sessionId,
      );
  }

  beginCreativeOverride(
    input: Omit<
      CreativeDecisionInput,
      "decisionId" | "disposition" | "feedbackRequestId"
    >,
  ): CreativeOverrideStart {
    const row = this.creativeRepairRow(input.sessionId);
    if (!row) return { started: false, status: "missing" };
    if (
      row.repo.toLowerCase() !== input.repo.toLowerCase() ||
      row.pr !== input.pr ||
      row.head_sha !== input.headSha ||
      row.candidate_id !== input.candidateId
    )
      return { started: false, status: "stale" };
    if (row.outcome === "developer-accepted-with-feedback")
      return { started: false, status: "ineligible" };
    if (
      !row.preview_url ||
      ["dispatching", "queued", "running"].includes(row.status)
    )
      return { started: false, status: "ineligible" };

    const existing = this.ctx.storage.sql
      .exec<{
        status: string;
        approved_sha: string | null;
        updated_at: number;
      }>(
        "SELECT status, approved_sha, updated_at FROM creative_override_publications WHERE session_id = ? LIMIT 1",
        input.sessionId,
      )
      .toArray()[0];
    if (existing?.status === "published")
      return {
        started: false,
        status: "published",
        approvedSha: existing.approved_sha || undefined,
      };
    if (
      existing?.status === "dispatching" &&
      Date.now() - existing.updated_at < CREATIVE_OVERRIDE_STALE_MS
    )
      return { started: false, status: "dispatching" };

    if (
      this.ctx.storage.sql
        .exec(
          "SELECT request_id FROM revision_requests WHERE status = 'failed' AND source != 'agent_follow_up' LIMIT 1",
        )
        .toArray().length
    )
      return { started: false, status: "revision_queue_halted" };
    if (
      this.ctx.storage.sql
        .exec(
          `SELECT request_id FROM revision_requests WHERE status IN ${ACTIVE} OR status = 'queued' LIMIT 1`,
        )
        .toArray().length
    )
      return { started: false, status: "revision_in_progress" };

    const now = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO creative_override_publications (
        session_id, repo, pr, head_sha, candidate_id, reviewer_email,
        status, approved_sha, failure, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'dispatching', NULL, NULL, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        reviewer_email = excluded.reviewer_email,
        status = 'dispatching', approved_sha = NULL, failure = NULL,
        updated_at = excluded.updated_at`,
      input.sessionId,
      input.repo,
      input.pr,
      input.headSha,
      input.candidateId,
      input.reviewerEmail.toLowerCase(),
      now,
      now,
    );
    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO creative_review_decisions (
        decision_id, session_id, repo, pr, head_sha, candidate_id,
        disposition, reviewer_email, feedback_request_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'override-publish', ?, NULL, ?)`,
      `override-${input.sessionId}`,
      input.sessionId,
      input.repo,
      input.pr,
      input.headSha,
      input.candidateId,
      input.reviewerEmail.toLowerCase(),
      now,
    );
    return { started: true, status: "dispatching" };
  }

  completeCreativeOverride(sessionId: string, approvedSha: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE creative_override_publications SET status = 'published', approved_sha = ?, failure = NULL, updated_at = ? WHERE session_id = ? AND status = 'dispatching'",
      approvedSha,
      Date.now(),
      sessionId,
    );
    this.ctx.storage.sql.exec(
      `UPDATE creative_repair_sessions
       SET status = 'completed', repair_available = 0,
           outcome = 'developer-override-publish', updated_at = ?
       WHERE session_id = ? AND status IN ('available','completed','failed')`,
      Date.now(),
      sessionId,
    );
  }

  failCreativeOverride(sessionId: string, reason: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE creative_override_publications SET status = 'failed', failure = ?, updated_at = ? WHERE session_id = ? AND status = 'dispatching'",
      cleanError(reason),
      Date.now(),
      sessionId,
    );
  }

  private creativeRepairInput(
    row: CreativeRepairRow,
  ): CreativeRepairSessionInput {
    let findings: CreativeRepairFinding[] = [];
    try {
      const parsed = JSON.parse(row.findings_json);
      if (Array.isArray(parsed)) findings = parsed;
    } catch {
      findings = [];
    }
    return {
      sessionId: row.session_id,
      repo: row.repo,
      pr: row.pr,
      siteId: row.site_id,
      headSha: row.head_sha,
      candidateId: row.candidate_id,
      repairAvailable: row.repair_available === 1,
      previewUrl: row.preview_url,
      findings,
    };
  }

  async registerCreativeRepair(
    input: CreativeRepairSessionInput,
  ): Promise<CreativeRepairSessionView> {
    const existing = this.creativeRepairRow(input.sessionId);
    if (existing) {
      const exactMatch =
        existing.repo === input.repo &&
        existing.pr === input.pr &&
        existing.site_id === input.siteId &&
        existing.head_sha === input.headSha &&
        existing.candidate_id === input.candidateId;
      if (!exactMatch)
        throw new Error("Creative repair session ID is already bound.");
      return this.creativeRepairView(existing);
    }
    const now = Date.now();
    const retentionCutoff = now - 90 * 24 * 60 * 60_000;
    this.ctx.storage.sql.exec(
      `DELETE FROM creative_review_decisions WHERE session_id IN (
        SELECT session_id FROM creative_repair_sessions
        WHERE created_at < ? AND status IN ('completed','failed')
      )`,
      retentionCutoff,
    );
    this.ctx.storage.sql.exec(
      `DELETE FROM creative_override_publications WHERE session_id IN (
        SELECT session_id FROM creative_repair_sessions
        WHERE created_at < ? AND status IN ('completed','failed')
      )`,
      retentionCutoff,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM creative_repair_sessions WHERE created_at < ? AND status IN ('completed','failed')",
      retentionCutoff,
    );
    this.ctx.storage.sql.exec(
      `INSERT INTO creative_repair_sessions (
        session_id, repo, pr, site_id, head_sha, candidate_id,
        repair_available, preview_url, findings_json, status,
        attempt_consumed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', 0, ?, ?)`,
      input.sessionId,
      input.repo,
      input.pr,
      input.siteId,
      input.headSha,
      input.candidateId,
      input.repairAvailable ? 1 : 0,
      input.previewUrl || null,
      JSON.stringify(input.findings.slice(0, 20)),
      now,
      now,
    );
    return this.creativeRepairView(this.creativeRepairRow(input.sessionId)!);
  }

  async getCreativeRepair(
    sessionId: string,
    repo: string,
    pr: number,
    headSha: string,
  ): Promise<CreativeRepairSessionView | null> {
    const row = this.creativeRepairRow(sessionId);
    if (
      !row ||
      row.repo.toLowerCase() !== repo.toLowerCase() ||
      row.pr !== pr ||
      row.head_sha !== headSha
    )
      return null;
    return this.creativeRepairView(row);
  }

  beginCreativeRepair(
    sessionId: string,
    repo: string,
    pr: number,
    headSha: string,
  ): { started: boolean; status: CreativeRepairStatus | "missing" | "publication_in_progress" } {
    if(this.publications.held())return {started:false,status:"publication_in_progress"};
    const row = this.creativeRepairRow(sessionId);
    if (!row) return { started: false, status: "missing" };
    if (
      row.repo.toLowerCase() !== repo.toLowerCase() ||
      row.pr !== pr ||
      row.head_sha !== headSha
    )
      return { started: false, status: "failed" };
    if (row.status !== "available" || row.attempt_consumed !== 0)
      return { started: false, status: row.status };
    if (row.repair_available !== 1) return { started: false, status: "failed" };
    this.ctx.storage.sql.exec(
      "UPDATE creative_repair_sessions SET status = 'dispatching', attempt_consumed = 1, updated_at = ? WHERE session_id = ? AND status = 'available' AND attempt_consumed = 0",
      Date.now(),
      sessionId,
    );
    return { started: true, status: "dispatching" };
  }

  async creativeRepairDispatched(sessionId: string): Promise<void> {
    this.ctx.storage.sql.exec(
      "UPDATE creative_repair_sessions SET status = 'queued', updated_at = ? WHERE session_id = ? AND status = 'dispatching'",
      Date.now(),
      sessionId,
    );
  }

  async claimCreativeRepair(sessionId: string): Promise<CreativeRepairClaim> {
    if(this.publications.held())return {run:false,status:"publication_in_progress"};
    const row = this.creativeRepairRow(sessionId);
    if (!row) return { run: false, status: "missing" };
    if (row.status !== "queued" && row.status !== "dispatching")
      return { run: false, status: row.status };
    this.ctx.storage.sql.exec(
      "UPDATE creative_repair_sessions SET status = 'running', updated_at = ? WHERE session_id = ? AND status IN ('dispatching','queued')",
      Date.now(),
      sessionId,
    );
    return {
      run: true,
      status: "running",
      session: this.creativeRepairInput(this.creativeRepairRow(sessionId)!),
    };
  }

  async completeCreativeRepair(
    sessionId: string,
    result: {
      outcome: string;
      previewUrl?: string | null;
      reviewUrl?: string | null;
      findings?: CreativeRepairFinding[];
    },
  ): Promise<void> {
    const row = this.creativeRepairRow(sessionId);
    if (!row || row.status !== "running")
      throw new Error("Creative repair is not running.");
    this.ctx.storage.sql.exec(
      `UPDATE creative_repair_sessions
       SET status = 'completed', updated_at = ?, result_preview_url = ?,
           result_review_url = ?, outcome = ?, findings_json = ?, failure = NULL
       WHERE session_id = ? AND status = 'running'`,
      Date.now(),
      result.previewUrl || null,
      result.reviewUrl || null,
      result.outcome.slice(0, 80),
      JSON.stringify(
        (result.findings || JSON.parse(row.findings_json)).slice(0, 20),
      ),
      sessionId,
    );
  }

  async failCreativeRepair(sessionId: string, reason: string): Promise<void> {
    this.ctx.storage.sql.exec(
      `UPDATE creative_repair_sessions
       SET status = 'failed', updated_at = ?, failure = ?
       WHERE session_id = ? AND status IN ('dispatching','queued','running')`,
      Date.now(),
      cleanError(reason),
      sessionId,
    );
  }

  private row(requestId: string) {
    return this.ctx.storage.sql
      .exec<RevisionRow>(
        "SELECT * FROM revision_requests WHERE request_id = ? LIMIT 1",
        requestId,
      )
      .toArray()[0];
  }

  private writePreviewDelivery(input: PreviewDelivery) {
    this.ctx.storage.sql.exec(
      `INSERT INTO preview_deliveries (
        repo, attempt_id, project, pr, sha, deployment_id, preview_url, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(repo, attempt_id) DO UPDATE SET
        project = excluded.project,
        pr = excluded.pr,
        sha = excluded.sha,
        deployment_id = excluded.deployment_id,
        preview_url = excluded.preview_url,
        created_at = CASE
          WHEN preview_deliveries.preview_url = excluded.preview_url
          THEN preview_deliveries.created_at
          ELSE excluded.created_at
        END`,
      input.repository,
      input.attemptId,
      input.project,
      input.pr,
      input.sha,
      input.deploymentId,
      input.previewUrl,
      Date.now(),
    );
  }

  /** Read-only timeline for the authenticated admin workspace. */
  async recordPreviewDelivery(input: PreviewDelivery): Promise<{ ok: true }> {
    this.writePreviewDelivery(input);
    return { ok: true };
  }

  async latestPreviewDelivery(repo: string): Promise<PreviewDelivery | null> {
    const row = this.ctx.storage.sql
      .exec<{
        repo: string;
        attempt_id: string;
        project: string;
        pr: number;
        sha: string;
        deployment_id: string;
        preview_url: string;
      }>(
        "SELECT repo, attempt_id, project, pr, sha, deployment_id, preview_url FROM preview_deliveries WHERE repo = ? ORDER BY created_at DESC LIMIT 1",
        repo,
      )
      .toArray()[0];
    if (!row) return null;
    return {
      repository: row.repo,
      attemptId: row.attempt_id,
      project: row.project,
      pr: row.pr,
      sha: row.sha,
      deploymentId: row.deployment_id,
      previewUrl: row.preview_url,
    };
  }

  private writeAgentRunEvidence(evidence: AgentRunEvidence) {
    this.ctx.storage.sql.exec(
      `INSERT INTO agent_run_evidence (repo, attempt_id, evidence_json, recorded_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(repo, attempt_id) DO UPDATE SET
         evidence_json = excluded.evidence_json,
         recorded_at = excluded.recorded_at`,
      evidence.repository,
      evidence.attemptId,
      JSON.stringify(evidence),
      evidence.recordedAt,
    );
  }

  async recordAgentRunEvidence(
    evidence: AgentRunEvidence,
  ): Promise<{ ok: true }> {
    this.writeAgentRunEvidence(evidence);
    return { ok: true };
  }

  async latestAgentRunEvidence(repo: string): Promise<AgentRunEvidence | null> {
    const row = this.ctx.storage.sql
      .exec<{ evidence_json: string }>(
        "SELECT evidence_json FROM agent_run_evidence WHERE repo = ? ORDER BY recorded_at DESC LIMIT 1",
        repo,
      )
      .toArray()[0];
    if (!row) return null;
    try {
      return JSON.parse(row.evidence_json) as AgentRunEvidence;
    } catch {
      return null;
    }
  }

  async agentRunEvidence(
    repo: string,
    attemptId: string,
  ): Promise<AgentRunEvidence | null> {
    const row = this.ctx.storage.sql
      .exec<{ evidence_json: string }>(
        "SELECT evidence_json FROM agent_run_evidence WHERE repo = ? AND attempt_id = ? LIMIT 1",
        repo,
        attemptId,
      )
      .toArray()[0];
    if (!row) return null;
    try {
      return JSON.parse(row.evidence_json) as AgentRunEvidence;
    } catch {
      return null;
    }
  }

  private setSuggestionStatusByRequest(
    requestId: string,
    status: AgentSuggestion["status"],
    failure: string | null = null,
  ) {
    const rows = this.ctx.storage.sql
      .exec<{ suggestion_id: string; payload_json: string }>(
        "SELECT suggestion_id, payload_json FROM agent_suggestions WHERE request_id = ?",
        requestId,
      )
      .toArray();
    for (const row of rows) {
      try {
        const suggestion = JSON.parse(row.payload_json) as AgentSuggestion;
        suggestion.status = status;
        suggestion.failure = failure;
        this.ctx.storage.sql.exec(
          "UPDATE agent_suggestions SET status = ?, payload_json = ? WHERE suggestion_id = ?",
          status,
          JSON.stringify(suggestion),
          row.suggestion_id,
        );
      } catch {
        // A malformed historical suggestion cannot block the queue.
      }
    }
  }

  async reserveAgentCommand(
    repo: string,
    requestId: string,
  ): Promise<AgentCommandReservation> {
    const reservedAt = Date.now();
    const lease = this.ctx.storage.sql.exec(
      `INSERT INTO agent_commands (repo, request_id, created_at, outcome) VALUES (?, ?, ?, NULL)
       ON CONFLICT(repo, request_id) DO UPDATE SET created_at = excluded.created_at
       WHERE agent_commands.outcome IS NULL AND agent_commands.created_at <= ?`,
      repo,
      requestId,
      reservedAt,
      reservedAt - 120_000,
    );
    if (lease.rowsWritten) return { duplicate: false, reservedAt };
    const existing = this.ctx.storage.sql
      .exec<{ outcome: "answered" | "choose_mode" | "legacy" | null }>(
        "SELECT outcome FROM agent_commands WHERE repo = ? AND request_id = ?",
        repo,
        requestId,
      )
      .one();
    return { duplicate: true, outcome: existing.outcome };
  }

  async releaseAgentCommand(repo: string, requestId: string, reservedAt: number) {
    this.ctx.storage.sql.exec(
      "DELETE FROM agent_commands WHERE repo = ? AND request_id = ? AND created_at = ? AND outcome IS NULL",
      repo,
      requestId,
      reservedAt,
    );
  }

  async appendAgentExchange(
    input: AgentExchangeInput,
  ): Promise<{ message: AgentMessage }> {
    const now = Date.now();
    const adminId = crypto.randomUUID();
    const agentId = crypto.randomUUID();
    let suggestions: AgentSuggestion[] = [];
    this.ctx.storage.transactionSync(() => {
      if (input.command) {
        const { requestId, reservedAt, chooseMode } = input.command;
        const completion = this.ctx.storage.sql.exec(
          `UPDATE agent_commands SET outcome = ?
           WHERE repo = ? AND request_id = ? AND created_at = ? AND outcome IS NULL`,
          chooseMode ? "choose_mode" : "answered",
          input.repo,
          requestId,
          reservedAt,
        );
        if (completion.rowsWritten !== 1)
          throw new Error("The follow-up command is no longer reserved.");
      }
      this.ctx.storage.sql.exec(
        `INSERT INTO agent_threads (repo, created_at, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(repo) DO UPDATE SET updated_at = excluded.updated_at`,
        input.repo,
        now,
        now,
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO agent_messages (message_id, repo, role, text, intent, attempt_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        adminId,
        input.repo,
        "admin",
        input.adminText,
        null,
        input.attemptId,
        now,
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO agent_messages (message_id, repo, role, text, intent, attempt_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        agentId,
        input.repo,
        "agent",
        input.agentText,
        input.intent,
        input.attemptId,
        now + 1,
      );
      suggestions = input.suggestions.map((suggestion) => {
        const id = crypto.randomUUID();
        const stored: AgentSuggestion = {
          ...suggestion,
          baseDeploymentId: suggestion.baseDeploymentId ?? null,
          baseSha: suggestion.baseSha ?? null,
          id,
          messageId: agentId,
          status: "suggested",
          requestId: null,
        };
        this.ctx.storage.sql.exec(
          "INSERT INTO agent_suggestions (suggestion_id, message_id, repo, payload_json, status, request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          id,
          agentId,
          input.repo,
          JSON.stringify(stored),
          stored.status,
          null,
          now + 1,
        );
        return stored;
      });
    });
    return {
      message: {
        id: agentId,
        role: "agent",
        text: input.agentText,
        intent: input.intent,
        attemptId: input.attemptId,
        createdAt: now + 1,
        suggestions,
      },
    };
  }

  async readAgentThread(
    repo: string,
    options: { cursor?: string | null; limit?: number } = {},
  ): Promise<AgentThreadPage> {
    const limit = Math.max(1, Math.min(100, options.limit ?? 100));
    const rows = this.ctx.storage.sql
      .exec<{
        message_id: string;
        role: "admin" | "agent";
        text: string;
        intent: AgentMessage["intent"];
        attempt_id: string;
        created_at: number;
      }>(
        "SELECT message_id, role, text, intent, attempt_id, created_at FROM agent_messages WHERE repo = ? ORDER BY created_at DESC LIMIT ?",
        repo,
        limit,
      )
      .toArray()
      .reverse();
    const suggestions = this.ctx.storage.sql
      .exec<{ message_id: string; payload_json: string }>(
        "SELECT message_id, payload_json FROM agent_suggestions WHERE repo = ? ORDER BY created_at ASC",
        repo,
      )
      .toArray();
    const byMessage = new Map<string, AgentSuggestion[]>();
    for (const row of suggestions) {
      try {
        const parsed = JSON.parse(row.payload_json) as AgentSuggestion;
        const list = byMessage.get(row.message_id) || [];
        list.push(parsed);
        byMessage.set(row.message_id, list);
      } catch {
        // A malformed stored suggestion is ignored rather than rendered.
      }
    }
    const latestPreview = await this.latestPreviewDelivery(repo);
    const latestEvidence = await this.latestAgentRunEvidence(repo);
    const active = this.ctx.storage.sql
      .exec<{ request_id: string }>(
        `SELECT request_id FROM revision_requests WHERE status IN ${ACTIVE} ORDER BY created_at LIMIT 1`,
      )
      .toArray()[0];
    const writable =
      latestPreview !== null &&
      latestEvidence?.preview?.deploymentId === latestPreview.deploymentId &&
      latestEvidence?.preview?.previewUrl === latestPreview.previewUrl &&
      latestEvidence?.preview?.sha === latestPreview.sha;
    return {
      repository: repo,
      messages: rows.map((row) => ({
        id: row.message_id,
        role: row.role,
        text: row.text,
        intent: row.intent,
        attemptId: row.attempt_id,
        createdAt: row.created_at,
        suggestions: byMessage.get(row.message_id) || [],
      })),
      nextCursor: null,
      latestPreview,
      latestEvidence,
      activeRequestId: active?.request_id ?? null,
      writable,
    };
  }

  async list(limit = 20) {
    const rows = this.ctx.storage.sql
      .exec<RevisionRow>(
        "SELECT * FROM revision_requests ORDER BY created_at DESC LIMIT ?",
        Math.min(Math.max(Number(limit) || 20, 1), 50),
      )
      .toArray();
    return {
      version: 1,
      requests: rows.map((row) => ({
        requestId: row.request_id,
        stage: row.stage,
        status: row.status,
        category: row.category,
        feedback: String(row.feedback || "").slice(0, 500),
        reviewedPage: row.reviewed_page,
        pr: row.pr,
        createdAt: row.created_at,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        failure: row.failure ? String(row.failure).slice(0, 300) : null,
      })),
    };
  }

  async allowAiChat(
    visitorKey: string,
    now = Date.now(),
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const windowMs = 10 * 60_000;
    const limit = 12;
    const key = visitorKey.slice(0, 160);
    const existing = this.ctx.storage.sql
      .exec<{
        window_started_at: number;
        request_count: number;
      }>(
        "SELECT window_started_at, request_count FROM ai_chat_limits WHERE visitor_key = ?",
        key,
      )
      .toArray()[0];
    if (!existing || now - existing.window_started_at >= windowMs) {
      this.ctx.storage.sql.exec(
        "INSERT INTO ai_chat_limits (visitor_key, window_started_at, request_count) VALUES (?, ?, 1) ON CONFLICT(visitor_key) DO UPDATE SET window_started_at = excluded.window_started_at, request_count = 1",
        key,
        now,
      );
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (existing.request_count >= limit)
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((windowMs - (now - existing.window_started_at)) / 1000),
        ),
      };
    this.ctx.storage.sql.exec(
      "UPDATE ai_chat_limits SET request_count = request_count + 1 WHERE visitor_key = ?",
      key,
    );
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /**
   * Sliding-window lead limiter backed by an event log. Each accepted lead
   * records a timestamp; expired events are pruned on every call, so storage
   * stays bounded without an alarm. Rejected requests record nothing.
   */
  async allowLead(
    visitorKey: string,
    now = Date.now(),
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const windowMs = 60 * 60_000;
    const visitorLimit = 10;
    const projectLimit = 50;
    const vKey = `visitor:${visitorKey.slice(0, 160)}`;
    const pKey = "project";
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM lead_events WHERE at <= ?", now - windowMs);

    const oldestIn = (scope: string, limit: number) => {
      const rows = sql
        .exec<{ at: number }>(
          "SELECT at FROM lead_events WHERE scope = ? ORDER BY at ASC LIMIT ?",
          scope,
          limit,
        )
        .toArray();
      return rows.length >= limit ? rows[0].at : undefined;
    };
    const blockedUntil = [
      oldestIn(pKey, projectLimit),
      oldestIn(vKey, visitorLimit),
    ].filter((at): at is number => at !== undefined);
    if (blockedUntil.length)
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((Math.max(...blockedUntil) + windowMs - now) / 1000),
        ),
      };

    sql.exec(
      "INSERT INTO lead_events (scope, at) VALUES (?, ?), (?, ?)",
      pKey,
      now,
      vKey,
      now,
    );
    return { allowed: true, retryAfterSeconds: 0 };
  }

  async resetLeadLimits() {
    this.ctx.storage.sql.exec("DELETE FROM lead_events");
  }

  async allowFeedbackImage(
    count = 1,
    now = Date.now(),
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const windowMs = 24 * 60 * 60_000;
    const limit = FEEDBACK_IMAGE_DAILY_LIMIT;
    const scope = "feedback-image";
    const existing = this.ctx.storage.sql
      .exec<{
        window_started_at: number;
        image_count: number;
      }>(
        "SELECT window_started_at, image_count FROM feedback_image_usage WHERE scope = ?",
        scope,
      )
      .toArray()[0];
    if (!existing || now - existing.window_started_at >= windowMs) {
      this.ctx.storage.sql.exec(
        "INSERT INTO feedback_image_usage (scope, window_started_at, image_count) VALUES (?, ?, ?) ON CONFLICT(scope) DO UPDATE SET window_started_at = excluded.window_started_at, image_count = excluded.image_count",
        scope,
        now,
        Math.max(1, count),
      );
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (existing.image_count + count > limit)
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((windowMs - (now - existing.window_started_at)) / 1000),
        ),
      };
    this.ctx.storage.sql.exec(
      "UPDATE feedback_image_usage SET image_count = image_count + ? WHERE scope = ?",
      Math.max(1, count),
      scope,
    );
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private async migrateLegacyFailureNotice() {
    const legacy = await this.ctx.storage.get<
      Omit<FailureNotice, "nextAttemptAt" | "runUrl"> & {
        runUrl?: string;
        nextAttemptAt?: number;
      }
    >(LEGACY_FAILURE_NOTICE_KEY);
    if (!legacy?.requestId) return;
    const key = failureNoticeKey(legacy.requestId);
    if (!(await this.ctx.storage.get(key)))
      await this.ctx.storage.put<FailureNotice>(key, {
        ...legacy,
        nextAttemptAt: Number(legacy.nextAttemptAt) || Date.now(),
      });
    await this.ctx.storage.delete(LEGACY_FAILURE_NOTICE_KEY);
  }

  private activeRevisionRow() {
    return this.ctx.storage.sql
      .exec<RevisionRow>(
        `SELECT * FROM revision_requests WHERE status IN ${ACTIVE} ORDER BY created_at LIMIT 1`,
      )
      .toArray()[0];
  }

  allowsPublicationFeedback(pr: number, headSha: string) {
    const held=this.publications.held()||this.publications.feedbackContext(pr,headSha);
    return !!held&&held.pr===pr&&held.head_sha===headSha;
  }

  async reservePublication(input: PublicationInput) {
    const result = this.publications.reserve(input);
    await this.scheduleCoordinatorAlarm();
    return result;
  }
  async queuePublication(id: string, approvedSha: string, payload: Record<string, unknown>, approvalToken?: string) {
    const result = await this.publications.queue(id, approvedSha, payload, approvalToken);
    await this.scheduleCoordinatorAlarm();return result;
  }
  async publicationCommand(input: PublicationCommand) {
    const result = this.publications.command(input);
    if ("allowed" in result && result.allowed && (input.action === "published" || input.action === "dismiss")) {
      const status = this.publications.status(input.publicationId);
      if ("approvedSha" in status && status.approvedSha)
        this.ctx.storage.sql.exec("UPDATE revision_requests SET base_sha = ? WHERE publication_id = ? AND status = 'queued'", status.approvedSha, input.publicationId);
      await this.promoteQueued();
    }
    await this.scheduleCoordinatorAlarm();return result;
  }

  private async scheduleCoordinatorAlarm() {
    await this.migrateLegacyFailureNotice();
    const now = Date.now();
    const due: number[] = [];
    const publicationDue = this.publications.nextAlarm();
    if (publicationDue !== null) due.push(publicationDue);
    const notices = await this.ctx.storage.list<FailureNotice>({
      prefix: FAILURE_NOTICE_PREFIX,
    });
    for (const notice of notices.values())
      due.push(Number(notice.nextAttemptAt) || now + 5 * 60_000);

    const active = this.activeRevisionRow();
    if (active) {
      if (active.status === "dispatching")
        due.push(
          active.dispatch_attempts >= 3
            ? now + 1_000
            : now + DISPATCH_RETRY_MS,
        );
      else
        due.push(
          (active.started_at || active.created_at) + RUN_TIMEOUT_MS,
        );
    }

    if (!due.length) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(
      Math.max(now + 1_000, Math.min(...due)),
    );
  }

  private async promoteQueued(): Promise<RevisionRow | undefined> {
    if (this.publications.held()) return undefined;
    const promoted = this.ctx.storage.sql
      .exec<RevisionRow>(
        "SELECT * FROM revision_requests WHERE status = 'queued' ORDER BY created_at LIMIT 1",
      )
      .toArray()[0];
    if (!promoted) return undefined;
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET status = 'dispatching' WHERE request_id = ?",
      promoted.request_id,
    );
    const next = this.row(promoted.request_id)!;
    try {
      await this.prepareAndDispatchRow(next);
    } catch (error) {
      await this.ctx.storage.setAlarm(Date.now() + DISPATCH_RETRY_MS);
      console.error(
        JSON.stringify({
          event: "revision.promoted_dispatch_failed",
          repo: next.repo,
          requestId: next.request_id,
          reason: cleanError(error),
        }),
      );
    }
    return this.row(promoted.request_id)!;
  }

  private async createFeedbackComment(row: RevisionRow) {
    const issue = row.stage === "developer" ? row.pr : row.feedback_issue;
    if (!issue) throw new Error("Feedback target is missing.");
    const existing = await github(
      this.env,
      `/repos/${row.repo}/issues/${issue}/comments?per_page=100`,
    ).then(
      (response) =>
        response.json() as Promise<Array<{ id: number; body?: string }>>,
    );
    const marker = `<!-- launchloom-request:${row.request_id} -->`;
    const duplicate = existing.find((comment) =>
      comment.body?.includes(marker),
    );
    if (duplicate) return duplicate.id;
    const category = row.category ? ` · ${row.category}` : "";
    const structure = parseFeedbackStructure(row.structure);
    const structureMarker = feedbackStructureIsEmpty(structure)
      ? ""
      : `<!-- launchloom-feedback-structure:${encodeFeedbackStructureMarker(JSON.stringify(structure))} -->\n`;
    const structureLines = feedbackStructureSummary(structure);
    const structureSummary = structureLines.length
      ? `\n\n_Requested changes:_\n${structureLines.join("\n")}`
      : "";
    return github(this.env, `/repos/${row.repo}/issues/${issue}/comments`, {
      method: "POST",
      body: JSON.stringify({
        body: `<!-- launchloom-feedback:${row.stage} -->\n${structureMarker}${marker}\n**${row.stage === "developer" ? "Developer" : "Client"} feedback${category}**\n\n${row.feedback}${structureSummary}\n\n_Page: ${row.reviewed_page}_`,
      }),
    })
      .then((response) => response.json() as Promise<{ id: number }>)
      .then((comment) => comment.id);
  }

  private async prepareAndDispatchRow(row: RevisionRow) {
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET dispatch_attempts = dispatch_attempts + 1 WHERE request_id = ?",
      row.request_id,
    );
    let pending = this.row(row.request_id)!;
    if (pending.source !== "agent_follow_up" && !pending.comment_id) {
      const commentId = await this.createFeedbackComment(pending);
      this.ctx.storage.sql.exec(
        "UPDATE revision_requests SET comment_id = ? WHERE request_id = ?",
        commentId,
        pending.request_id,
      );
      pending = this.row(pending.request_id)!;
    }
    await this.dispatchRow(pending);
  }

  private async dispatchRow(row: RevisionRow) {
    const agentFollowUp = row.source === "agent_follow_up";
    if (!agentFollowUp && !row.comment_id)
      throw new Error("Feedback comment was not persisted.");
    await github(this.env, "/repos/WrazyAI/launchloom/dispatches", {
      method: "POST",
      body: JSON.stringify({
        event_type: agentFollowUp
          ? "process-agent-follow-up"
          : row.stage === "developer" && !row.base_sha
            ? "process-developer-feedback"
            : "process-client-feedback",
        client_payload: {
          requestId: row.request_id,
          ...(agentFollowUp ? {} : { feedbackComment: row.comment_id }),
          repo: row.repo,
          pr: row.pr,
          feedbackIssue: row.feedback_issue,
          reviewedPage: row.reviewed_page,
          ...(agentFollowUp
            ? {
                agentFollowUp: true,
                agent: {
                  brief: row.brief,
                  baseSha: row.base_sha,
                  baseDeploymentId: row.base_deployment_id,
                  suggestionId: row.suggestion_id,
                },
              }
            : {}),
          ...(row.base_sha && !agentFollowUp
            ? {
                baseSha: row.base_sha,
                originalStage: row.stage,
                reviewedSha: row.reviewed_sha,
                publicationId: row.publication_id,
              }
            : {}),
        },
      }),
    });
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET status = 'dispatched', started_at = ?, failure = NULL WHERE request_id = ?",
      now,
      row.request_id,
    );
    await this.ctx.storage.setAlarm(now + DISPATCH_RETRY_MS);
    console.log(
      JSON.stringify({
        event: "revision.dispatched",
        repo: row.repo,
        requestId: row.request_id,
        stage: row.stage,
      }),
    );
  }

  private async markFailed(
    row: RevisionRow,
    error: unknown,
    failureSiteUrl = "",
    failureRunUrl = "",
  ) {
    const reason = cleanError(error);
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET status = 'failed', failure = ?, completed_at = ? WHERE request_id = ?",
      reason,
      Date.now(),
      row.request_id,
    );
    console.error(
      JSON.stringify({
        event: "revision.failed",
        repo: row.repo,
        requestId: row.request_id,
        reason,
      }),
    );
    if (row.source === "agent_follow_up") {
      this.ctx.storage.sql.exec(
        "UPDATE agent_suggestions SET status = 'failed' WHERE request_id = ?",
        row.request_id,
      );
      this.setSuggestionStatusByRequest(row.request_id, "failed", reason);
      await this.scheduleCoordinatorAlarm();
      return;
    }
    const noticeKey = failureNoticeKey(row.request_id);
    if (
      await notifyFailure(
        this.env,
        row,
        reason,
        failureSiteUrl,
        failureRunUrl,
      )
    )
      await this.ctx.storage.delete(noticeKey);
    else
      await this.ctx.storage.put<FailureNotice>(noticeKey, {
        requestId: row.request_id,
        reason,
        attempts: 1,
        ...(failureSiteUrl ? { siteUrl: safeReviewedPage(failureSiteUrl) } : {}),
        ...(failureRunUrl
          ? { runUrl: safeDiagnosticRunUrl(failureRunUrl) }
          : {}),
        nextAttemptAt: Date.now() + 5 * 60_000,
      });
    await this.scheduleCoordinatorAlarm();
  }

  async enqueueAgentFollowUp(
    input: AgentFollowUpRequest,
  ): Promise<EnqueueResult> {
    const existing = this.row(input.requestId);
    if (existing)
      return {
        ok: true,
        requestId: input.requestId,
        queueStatus: "duplicate",
      };
    const preview = await this.latestPreviewDelivery(input.repo);
    if (
      !preview ||
      preview.sha !== input.baseSha ||
      preview.deploymentId !== input.baseDeploymentId
    )
      return {
        ok: false,
        code: "preview_base_moved",
        error: "The preview moved. Open the latest preview before applying this fix.",
      };
    const busy = this.ctx.storage.sql
      .exec<{ request_id: string }>(
        `SELECT request_id FROM revision_requests WHERE status IN ${ACTIVE} OR status = 'queued' LIMIT 1`,
      )
      .toArray()[0];
    if (busy)
      return {
        ok: false,
        code: "revision_in_progress",
        error: "A revision is already running for this site.",
      };
    if (this.publications.held())
      return {
        ok: false,
        code: "revision_in_progress",
        error: "A publication is already in progress for this site.",
      };
    const suggestion = this.ctx.storage.sql
      .exec<{ payload_json: string; status: string }>(
        "SELECT payload_json, status FROM agent_suggestions WHERE suggestion_id = ? AND repo = ? LIMIT 1",
        input.suggestionId,
        input.repo,
      )
      .toArray()[0];
    if (!suggestion)
      return {
        ok: false,
        code: "suggestion_missing",
        error: "This suggestion is no longer available.",
      };
    if (suggestion.status !== "suggested")
      return {
        ok: false,
        code: "suggestion_already_started",
        error: "This suggestion already has a revision.",
      };
    const result = await this.enqueue({
      requestId: input.requestId,
      fingerprint: `agent:${input.suggestionId}:${input.baseSha}`,
      stage: "developer",
      repo: input.repo,
      pr: preview.pr,
      siteId: preview.project,
      clientEmail: "",
      reviewedPage: preview.previewUrl,
      reviewedSha: input.baseSha,
      category: "Agent follow-up",
      feedback: input.feedbackText,
      source: "agent_follow_up",
      brief: input.brief,
      baseSha: input.baseSha,
      baseDeploymentId: input.baseDeploymentId,
      suggestionId: input.suggestionId,
    });
    if (result.ok && result.queueStatus !== "duplicate") {
      this.ctx.storage.sql.exec(
        "UPDATE agent_suggestions SET status = 'started', request_id = ? WHERE suggestion_id = ?",
        input.requestId,
        input.suggestionId,
      );
      this.setSuggestionStatusByRequest(input.requestId, "started");
    }
    return result;
  }

  async enqueue(input: RevisionRequestInput): Promise<EnqueueResult> {
    const releasing = this.ctx.storage.sql
      .exec<{ session_id: string }>(
        "SELECT session_id FROM creative_override_publications WHERE repo = ? AND status = 'dispatching' AND updated_at > ? LIMIT 1",
        input.repo,
        Date.now() - CREATIVE_OVERRIDE_STALE_MS,
      )
      .toArray()[0];
    if (releasing && !this.publications.held())
      return {
        ok: false,
        code: "creative_override_started",
        error:
          "A developer-confirmed client release is already being processed.",
      };
    if (input.creativeRepairSessionId) {
      const override = this.ctx.storage.sql
        .exec<{ status: string }>(
          "SELECT status FROM creative_override_publications WHERE session_id = ? LIMIT 1",
          input.creativeRepairSessionId,
        )
        .toArray()[0];
      if (override && ["dispatching", "published"].includes(override.status) && !this.publications.held())
        return {
          ok: false,
          code: "creative_override_started",
          error: "This preview is already being sent to the client.",
        };
    }
    const duplicate = this.ctx.storage.sql
      .exec<RevisionRow>(
        `SELECT * FROM revision_requests WHERE request_id = ? OR (fingerprint = ? AND status IN ${ACTIVE}) OR (fingerprint = ? AND status = 'queued') ORDER BY created_at DESC LIMIT 1`,
        input.requestId,
        input.fingerprint,
        input.fingerprint,
      )
      .toArray()[0];
    if (duplicate) {
      if (duplicate.request_id === input.requestId) {
        if (duplicate.fingerprint !== input.fingerprint)
          return {
            ok: false,
            code: "revision_request_mismatch",
            error:
              "This feedback retry no longer matches the request already recorded. Refresh the review page before sending another version.",
          };
        if (duplicate.status === "failed")
          return {
            ok: false,
            code: "revision_request_failed",
            error:
              "This feedback was preserved, but its revision workflow could not start. The developer recovery queue must be cleared before it can continue.",
          };
      }
      return {
        ok: true,
        requestId: duplicate.request_id,
        queueStatus: "duplicate",
      };
    }

    const active = this.ctx.storage.sql
      .exec<RevisionRow>(
        `SELECT * FROM revision_requests WHERE status IN ${ACTIVE} ORDER BY created_at LIMIT 1`,
      )
      .toArray()[0];
    const queued = this.ctx.storage.sql
      .exec<RevisionRow>(
        "SELECT * FROM revision_requests WHERE status = 'queued' ORDER BY created_at LIMIT 1",
      )
      .toArray()[0];
    const publication = this.publications.held();
    const context =
      input.source === "agent_follow_up"
        ? null
        : publication ||
          this.publications.feedbackContext(input.pr, input.reviewedSha);
    if (active && queued && !context)
      return {
        ok: false,
        code: "revision_queue_full",
        error: "One request is already waiting. Try again when it starts.",
      };

    const status: QueueStatus = active || publication ? "queued" : "dispatching";
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO revision_requests (
        request_id, fingerprint, stage, repo, pr, feedback_issue, site_id,
        client_email, reviewed_page, category, feedback, structure, status,
        created_at, source, brief, base_deployment_id, suggestion_id, base_sha
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.requestId,
      input.fingerprint,
      input.stage,
      input.repo,
      input.pr || null,
      input.feedbackIssue || null,
      input.siteId,
      input.clientEmail,
      input.reviewedPage,
      input.category,
      input.feedback,
      input.structure || null,
      status,
      now,
      input.source || "feedback",
      input.brief || null,
      input.baseDeploymentId || null,
      input.suggestionId || null,
      input.baseSha || null,
    );
    if (context)this.ctx.storage.sql.exec("UPDATE revision_requests SET publication_id = ?, reviewed_sha = ?, base_sha = ? WHERE request_id = ?",context.id,input.reviewedSha||(input.stage==='developer'?context.head_sha:null),context.state==='published'?context.approved_sha:null,input.requestId);
    else if(input.reviewedSha)this.ctx.storage.sql.exec('UPDATE revision_requests SET reviewed_sha = ? WHERE request_id = ?',input.reviewedSha,input.requestId);
    const row = this.row(input.requestId)!;
    try {
      if (status === "dispatching") await this.prepareAndDispatchRow(row);
      else if (row.source !== "agent_follow_up") {
        const commentId = await this.createFeedbackComment(row);
        this.ctx.storage.sql.exec(
          "UPDATE revision_requests SET comment_id = ? WHERE request_id = ?",
          commentId,
          input.requestId,
        );
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "revision.initial_dispatch_failed",
          repo: input.repo,
          requestId: input.requestId,
          reason: cleanError(error),
        }),
      );
      if (status === "dispatching")
        await this.ctx.storage.setAlarm(Date.now() + DISPATCH_RETRY_MS);
    }
    console.log(
      JSON.stringify({
        event: status === "queued" ? "revision.queued" : "revision.started",
        repo: input.repo,
        requestId: input.requestId,
        stage: input.stage,
      }),
    );
    return {
      ok: true,
      requestId: input.requestId,
      queueStatus: status === "queued" ? "queued" : "started",
    };
  }

  async claim(requestId: string): Promise<ClaimResult> {
    const row = this.row(requestId);
    if (!row) return { run: false, status: "missing" };
    if (row.status !== "dispatched" && row.status !== "dispatching")
      return { run: false, status: row.status };
    if (row.source === "agent_follow_up") {
      const preview = await this.latestPreviewDelivery(row.repo);
      if (
        !preview ||
        preview.sha !== row.base_sha ||
        preview.deploymentId !== row.base_deployment_id
      ) {
        await this.markFailed(row, "The preview moved before the revision started.");
        await this.promoteQueued();
        await this.scheduleCoordinatorAlarm();
        return { run: false, status: "failed" };
      }
    }
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET status = 'running', started_at = ? WHERE request_id = ?",
      now,
      requestId,
    );
    await this.scheduleCoordinatorAlarm();
    console.log(
      JSON.stringify({ event: "revision.claimed", repo: row.repo, requestId }),
    );
    return {
      run: true,
      status: "running",
      ...(row.source === "agent_follow_up"
        ? {
            request: {
              source: row.source,
              brief: row.brief,
              feedback: row.feedback,
              baseSha: row.base_sha,
              baseDeploymentId: row.base_deployment_id,
              suggestionId: row.suggestion_id,
              repo: row.repo,
              pr: row.pr,
            },
          }
        : {}),
    };
  }

  async complete(
    requestId: string,
    result?: { baseSha: string; preview: PreviewDelivery },
  ): Promise<CompletionResult> {
    const row = this.row(requestId);
    if (!row) throw new Error("Revision request was not found.");
    if (row.status === "failed") throw new Error("Revision queue is halted.");
    if (row.source === "agent_follow_up") {
      if (!result)
        throw new Error("An agent revision requires a preview receipt.");
      if (row.status === "completed")
        return { ok: true, promoted: null };
      if (
        result.preview.repository !== row.repo ||
        result.preview.project !== row.site_id ||
        result.preview.pr !== row.pr
      )
        throw new Error("Revision receipt does not match the claimed site.");
    }
    if (result) {
      if (row.source !== "agent_follow_up")
        throw new Error("Only an agent follow-up can record a preview result.");
      if (row.base_sha && row.base_sha !== result.baseSha)
        throw new Error("Revision result does not match the pinned base.");
      const currentPreview = await this.latestPreviewDelivery(row.repo);
      if (
        currentPreview &&
        (currentPreview.sha !== row.base_sha ||
          currentPreview.deploymentId !== row.base_deployment_id)
      )
        throw new Error("A newer preview exists for this site.");
    }
    let promoted = row.promoted_request_id
      ? this.row(row.promoted_request_id)
      : undefined;
    if (
      promoted &&
      !["dispatching", "dispatched", "running"].includes(promoted.status)
    )
      promoted = undefined;
    const terminal = row.status !== "completed";
    if (terminal) {
      promoted = this.ctx.storage.sql
        .exec<RevisionRow>(
          "SELECT * FROM revision_requests WHERE status = 'queued' ORDER BY created_at LIMIT 1",
        )
        .toArray()[0];
    }
    this.ctx.storage.transactionSync(() => {
      if (result) {
        this.writePreviewDelivery(result.preview);
        this.writeAgentRunEvidence({
          attemptId: `agent:${requestId}`,
          repository: row.repo,
          siteId: row.site_id,
          issueNumber: null,
          profile: "revision",
          renderer: null,
          verdict: "unknown",
          selectedCandidateId: null,
          candidates: [],
          gates: [],
          failures: [],
          routeChecks: [],
          assets: null,
          runtimeExcerpt: null,
          preview: result.preview,
          recordedAt: Date.now(),
        });
        this.ctx.storage.sql.exec(
          "UPDATE agent_suggestions SET status = 'delivered' WHERE request_id = ?",
          requestId,
        );
        this.setSuggestionStatusByRequest(requestId, "delivered");
      }
      if (terminal) {
        this.ctx.storage.sql.exec(
          "UPDATE revision_requests SET status = 'completed', completed_at = ?, failure = NULL, promoted_request_id = ? WHERE request_id = ?",
          Date.now(),
          promoted?.request_id || null,
          requestId,
        );
        if (promoted)
          this.ctx.storage.sql.exec(
            "UPDATE revision_requests SET status = 'dispatching' WHERE request_id = ?",
            promoted.request_id,
          );
      }
    });
    if (terminal) {
      console.log(
        JSON.stringify({
          event: "revision.completed",
          repo: row.repo,
          requestId,
        }),
      );
      if (promoted) {
        promoted = this.row(promoted.request_id)!;
        try {
          await this.prepareAndDispatchRow(promoted);
        } catch (error) {
          await this.ctx.storage.setAlarm(Date.now() + DISPATCH_RETRY_MS);
          console.error(
            JSON.stringify({
              event: "revision.promoted_dispatch_failed",
              repo: promoted.repo,
              requestId: promoted.request_id,
              reason: cleanError(error),
            }),
          );
        }
      }
    }
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET feedback = '', category = '', structure = NULL WHERE status = 'completed' AND completed_at < ?",
      Date.now() - RETENTION_MS,
    );
    await this.scheduleCoordinatorAlarm();
    return {
      ok: true,
      promoted: promoted
        ? {
            requestId: promoted.request_id,
            stage: promoted.stage,
            category: promoted.category,
            feedback: promoted.feedback,
          }
        : null,
    };
  }

  async fail(
    requestId: string,
    reason: string,
    failureSiteUrl = "",
    failureRunUrl = "",
  ): Promise<{ ok: true }> {
    const row = this.row(requestId);
    if (!row || row.status === "completed" || row.status === "failed")
      return { ok: true };
    await this.markFailed(
      row,
      reason || "Revision workflow failed.",
      failureSiteUrl,
      failureRunUrl,
    );
    await this.promoteQueued();
    await this.scheduleCoordinatorAlarm();
    return { ok: true };
  }

  async dismiss(requestId: string, reason: string): Promise<{ ok: true }> {
    const row = this.row(requestId);
    if (!row || row.status === "completed") return { ok: true };
    if (row.status !== "failed")
      throw new Error("Only a failed revision request can be dismissed.");
    await this.ctx.storage.delete(failureNoticeKey(requestId));
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET status = 'completed', completed_at = ?, failure = ? WHERE request_id = ?",
      Date.now(),
      `Manually resolved: ${cleanError(reason || "No resolution note supplied.")}`,
      requestId,
    );
    const active = this.ctx.storage.sql
      .exec(
        `SELECT request_id FROM revision_requests WHERE status IN ${ACTIVE} LIMIT 1`,
      )
      .toArray()[0];
    if (!active) await this.promoteQueued();
    await this.scheduleCoordinatorAlarm();
    console.log(
      JSON.stringify({
        event: "revision.dismissed",
        repo: row.repo,
        requestId,
      }),
    );
    return { ok: true };
  }

  async resume(
    requestId: string,
  ): Promise<{ ok: true; requestId: string | null }> {
    let failed = this.row(requestId);
    if (!failed || failed.status !== "failed")
      return { ok: true, requestId: null };
    const active = this.ctx.storage.sql
      .exec(
        `SELECT request_id FROM revision_requests WHERE status IN ${ACTIVE} LIMIT 1`,
      )
      .toArray()[0];
    if (active) {
      const queued = this.ctx.storage.sql
        .exec(
          "SELECT request_id FROM revision_requests WHERE status = 'queued' LIMIT 1",
        )
        .toArray()[0];
      if (queued)
        throw new Error("The revision queue already has one waiting request.");
      this.ctx.storage.sql.exec(
        "UPDATE revision_requests SET status = 'queued', failure = NULL, completed_at = NULL WHERE request_id = ?",
        failed.request_id,
      );
      await this.scheduleCoordinatorAlarm();
      return { ok: true, requestId: failed.request_id };
    }
    await this.ctx.storage.delete(failureNoticeKey(requestId));
    this.ctx.storage.sql.exec(
      "UPDATE revision_requests SET status = 'dispatching', failure = NULL WHERE request_id = ?",
      failed.request_id,
    );
    try {
      await this.prepareAndDispatchRow(failed);
    } catch (error) {
      await this.markFailed(failed, error);
      await this.promoteQueued();
      await this.scheduleCoordinatorAlarm();
      throw error;
    }
    await this.scheduleCoordinatorAlarm();
    return { ok: true, requestId: failed.request_id };
  }

  async approvalState(): Promise<{
    allowed: boolean;
    code?: "revision_in_progress" | "revision_queue_halted";
  }> {
    if (this.publications.held()) return {allowed:false,code:"revision_in_progress"};
    const failed = this.ctx.storage.sql
      .exec(
        "SELECT request_id FROM revision_requests WHERE status = 'failed' AND source != 'agent_follow_up' LIMIT 1",
      )
      .toArray()[0];
    if (failed) return { allowed: false, code: "revision_queue_halted" };
    const pending = this.ctx.storage.sql
      .exec(
        `SELECT request_id FROM revision_requests WHERE status IN ${ACTIVE} OR status = 'queued' LIMIT 1`,
      )
      .toArray()[0];
    return pending
      ? { allowed: false, code: "revision_in_progress" }
      : { allowed: true };
  }

  async alarm() {
    await this.migrateLegacyFailureNotice();
    await this.publications.alarm();
    const now = Date.now();
    const notices = await this.ctx.storage.list<FailureNotice>({
      prefix: FAILURE_NOTICE_PREFIX,
    });
    for (const [key, notice] of notices) {
      if ((Number(notice.nextAttemptAt) || 0) > now) continue;
      const failed = this.row(notice.requestId);
      if (
        !failed ||
        (await notifyFailure(
          this.env,
          failed,
          notice.reason,
          notice.siteUrl || "",
          notice.runUrl || "",
        ))
      ) {
        await this.ctx.storage.delete(key);
        continue;
      }
      const attempts = notice.attempts + 1;
      await this.ctx.storage.put<FailureNotice>(key, {
        ...notice,
        attempts,
        nextAttemptAt:
          now + Math.min(60, 5 * 2 ** (attempts - 1)) * 60_000,
      });
    }

    const active = this.activeRevisionRow();
    if (!active) {
      await this.promoteQueued();
      await this.scheduleCoordinatorAlarm();
      return;
    }

    const age = now - (active.started_at || active.created_at);
    if (active.status === "running") {
      if (age >= RUN_TIMEOUT_MS) {
        await this.markFailed(active, "Revision workflow timed out.");
        await this.promoteQueued();
      }
      await this.scheduleCoordinatorAlarm();
      return;
    }
    if (active.status === "dispatched") {
      if (age >= RUN_TIMEOUT_MS) {
        await this.markFailed(
          active,
          "Revision workflow did not claim the dispatched request.",
        );
        await this.promoteQueued();
      }
      await this.scheduleCoordinatorAlarm();
      return;
    }
    if (active.dispatch_attempts >= 3) {
      await this.markFailed(active, "Revision workflow could not be started.");
      await this.promoteQueued();
      await this.scheduleCoordinatorAlarm();
      return;
    }
    try {
      await this.prepareAndDispatchRow(active);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "revision.dispatch_retry_failed",
          repo: active.repo,
          requestId: active.request_id,
          reason: cleanError(error),
        }),
      );
    }
    await this.scheduleCoordinatorAlarm();
  }
}
