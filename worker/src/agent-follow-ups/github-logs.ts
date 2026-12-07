import type { AgentGithubLogs } from "../../../src/lib/agent-follow-ups";
import {
  createPrivacyPolicy,
  scrubContactText,
  scrubTraceText,
} from "../../../src/lib/generation-activity-contract.mjs";

const GITHUB_API = "https://api.github.com";
const ACTIONS_REPOSITORY = "WrazyAI/launchloom";
const MAX_JOBS = 3;
const MAX_DOWNLOAD_BYTES = 4_000_000;
const MAX_LOG_CHARS = 1_500_000;
const MAX_EXCERPT_CHARS = 12_000;
const MAX_LINES = 180;
const REQUEST_TIMEOUT_MS = 10_000;

type GitHubStep = {
  name?: string;
  conclusion?: string | null;
  number?: number;
};

type GitHubJob = {
  id?: number;
  name?: string;
  conclusion?: string | null;
  steps?: GitHubStep[];
};

function unavailable(message: string, source: string | null = null): AgentGithubLogs {
  return {
    status: "unavailable",
    source,
    job: null,
    step: null,
    excerpt: null,
    message,
  };
}

function skipped(message: string): AgentGithubLogs {
  return {
    status: "skipped",
    source: null,
    job: null,
    step: null,
    excerpt: null,
    message,
  };
}

async function githubJson(
  token: string,
  path: string,
  signal?: AbortSignal,
): Promise<
  | { ok: true; value: unknown }
  | { ok: false; status: number }
> {
  try {
    const response = await fetch(`${GITHUB_API}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "LaunchLoom-Cloudflare-Worker",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      redirect: "manual",
      signal,
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, value: await response.json() };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function readLog(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return (await response.text()).slice(-MAX_LOG_CHARS);
  }
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    while (bytes < MAX_DOWNLOAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  text += decoder.decode();
  return text.length > MAX_LOG_CHARS ? text.slice(-MAX_LOG_CHARS) : text;
}

async function fetchJobLog(
  token: string,
  jobId: number,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const response = await fetch(
      `${GITHUB_API}/repos/${ACTIONS_REPOSITORY}/actions/jobs/${jobId}/logs`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "LaunchLoom-Cloudflare-Worker",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        redirect: "manual",
        signal,
      },
    );
    let logResponse = response;
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) return null;
      logResponse = await fetch(location, {
        headers: { Range: `bytes=-${MAX_LOG_CHARS}` },
        redirect: "follow",
        signal,
      });
    }
    if (!logResponse.ok && logResponse.status !== 206) return null;
    return await readLog(logResponse);
  } catch {
    return null;
  }
}

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, "");
}

function cleanLines(log: string): string[] {
  return stripAnsi(log)
    .split(/\r?\n/u)
    .map((line) =>
      line.replace(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s?/u,
        "",
      ),
    )
    .filter((line) => line.trim())
    .filter(
      (line) =>
        !/^env:$/u.test(line) &&
        !/^shell:/u.test(line) &&
        !/^\s{2}[A-Z][A-Z0-9_]*(?::|=)\s/u.test(line),
    );
}

function failedStep(job: GitHubJob): GitHubStep | null {
  return (
    job.steps
      ?.filter((step) => step.conclusion === "failure")
      .at(-1) ?? null
  );
}

function stagePattern(stage: string): RegExp {
  const escaped = stage.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(
    `(?:\\bstage[=:]\\s*${escaped}\\b|"${escaped}"\\s*:\\s*"failed"|\\b${escaped}\\b[^\\n]{0,80}\\b(?:fail|error|exit code)\\b)`,
    "iu",
  );
}

function extractStageExcerpt(
  log: string,
  stage: string,
  job: GitHubJob,
  runId: string,
  runAttempt: number,
): { excerpt: string; step: string | null; matched: boolean } | null {
  const lines = cleanLines(log);
  if (!lines.length) return null;
  const step = failedStep(job);
  const stepName = step?.name?.trim() || null;
  const matcher = stagePattern(stage);

  let groupIndex = -1;
  let stageIndex = -1;
  let errorIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (
      /^##\[group\]Run\b/u.test(line) &&
      (!stepName || line.includes(stepName))
    )
      groupIndex = index;
    if (matcher.test(line)) stageIndex = index;
    if (/##\[error\]|Process completed with exit code|exit code 1\b/u.test(line))
      errorIndex = index;
  }

  let start = -1;
  if (groupIndex >= 0) start = groupIndex;
  else if (stageIndex >= 0) start = Math.max(0, stageIndex - 40);
  else if (errorIndex >= 0) start = Math.max(0, errorIndex - 60);
  else start = Math.max(0, lines.length - MAX_LINES);

  let end = lines.length;
  if (groupIndex >= 0) {
    for (let index = groupIndex + 1; index < lines.length; index += 1) {
      if (lines[index].startsWith("##[endgroup]")) {
        end = index + 1;
        break;
      }
    }
  }
  if (errorIndex >= end) end = errorIndex + 1;
  if (stageIndex >= end) end = stageIndex + 1;
  if (end - start > MAX_LINES) start = Math.max(start, end - MAX_LINES);

  const selected = lines.slice(start, end);
  if (!selected.length) return null;
  const header = `GitHub Actions log excerpt: ${job.name || "job"}${stepName ? ` / ${stepName}` : ""} (run ${runId} attempt ${runAttempt})`;
  return {
    excerpt: [header, ...selected].join("\n"),
    step: stepName,
    matched: stageIndex >= 0,
  };
}

export async function fetchFailedStageLogs({
  token,
  runId,
  runAttempt,
  stage,
  apiKey,
  signal,
}: {
  token?: string;
  runId?: string | null;
  runAttempt?: number | null;
  stage: string;
  apiKey?: string;
  signal?: AbortSignal;
}): Promise<AgentGithubLogs> {
  if (!token) return unavailable("GitHub Actions logs are not configured.");
  if (!runId || !/^[1-9]\d{0,19}$/u.test(runId))
    return skipped("No GitHub Actions run was recorded for this attempt.");

  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const operationSignal = signal
    ? AbortSignal.any([signal, deadline])
    : deadline;
  const attempt =
    runAttempt && Number.isSafeInteger(runAttempt) && runAttempt > 0
      ? runAttempt
      : 1;
  const source = `https://github.com/${ACTIONS_REPOSITORY}/actions/runs/${runId}/attempts/${attempt}`;
  const jobsResult = await githubJson(
    token,
    `/repos/${ACTIONS_REPOSITORY}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100&page=1`,
    operationSignal,
  );
  if (!jobsResult.ok) {
    if (jobsResult.status === 404)
      return unavailable(
        "GitHub Actions jobs were not found for this run.",
        source,
      );
    return unavailable("GitHub Actions jobs could not be fetched.", source);
  }
  const body = jobsResult.value as { jobs?: unknown } | null;
  const jobs = Array.isArray(body?.jobs)
    ? (body.jobs as GitHubJob[]).filter(
        (job): job is GitHubJob & { id: number } =>
          Boolean(job) && Number.isSafeInteger(job.id) && Number(job.id) > 0,
      )
    : [];
  if (!jobs.length)
    return unavailable("GitHub Actions jobs were not available.", source);

  const failedJobs = jobs.filter(
    (job) =>
      job.conclusion === "failure" ||
      job.steps?.some((step) => step.conclusion === "failure"),
  );
  const candidates = (failedJobs.length ? failedJobs : jobs).slice(0, MAX_JOBS);
  let fallback: {
    job: GitHubJob;
    extracted: { excerpt: string; step: string | null; matched: boolean };
  } | null = null;
  for (const job of candidates) {
    const log = await fetchJobLog(token, job.id, operationSignal);
    if (!log) continue;
    const extracted = extractStageExcerpt(
      log,
      stage,
      job,
      runId,
      attempt,
    );
    if (!extracted) continue;
    if (extracted.matched)
      return finishLog(
        excerptResult(extracted, job, source, runId, attempt),
        token,
        apiKey,
      );
    fallback ??= { job, extracted };
  }
  if (fallback)
    return finishLog(
      excerptResult(fallback.extracted, fallback.job, source, runId, attempt),
      token,
      apiKey,
    );
  return unavailable("The GitHub Actions log could not be downloaded.", source);
}

function excerptResult(
  extracted: { excerpt: string; step: string | null; matched: boolean },
  job: GitHubJob,
  source: string,
  runId: string,
  attempt: number,
): AgentGithubLogs {
  return {
    status: "fetched",
    source,
    job: job.name?.trim() || null,
    step: extracted.step,
    excerpt: extracted.excerpt,
    message: `Fetched ${job.name || "GitHub Actions job"}${extracted.step ? ` / ${extracted.step}` : ""} for run ${runId} attempt ${attempt}.`,
  };
}

function finishLog(
  logs: AgentGithubLogs,
  token: string,
  apiKey?: string,
): AgentGithubLogs {
  const policy = createPrivacyPolicy({
    sensitiveValues: [token, apiKey].filter(
      (value): value is string => typeof value === "string" && value.length >= 8,
    ),
  });
  const excerpt = logs.excerpt
    ? scrubContactText(
        scrubTraceText(logs.excerpt, policy, MAX_EXCERPT_CHARS, {
          preserveWhitespace: true,
        }),
      )
        .trim()
        .slice(0, MAX_EXCERPT_CHARS)
    : null;
  if (!excerpt)
    return {
      ...logs,
      status: "unavailable",
      excerpt: null,
      message: "The GitHub Actions log did not contain usable evidence.",
    };
  return {
    ...logs,
    excerpt,
    message: logs.message
      ? scrubTraceText(logs.message, policy, 500, {
          preserveWhitespace: true,
        }).trim()
      : null,
  };
}
