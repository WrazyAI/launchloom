import { createQaRepairCallBudget, initializeQaRepairReceipt } from "./creative-repair-experiment.mjs";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { runCreativeBakeoff } from "./run-creative-bakeoff.mjs";
import { uploadGenerationHero } from "./record-generation-event.mjs";
import { activityFromEnv } from "./generation-activity-context.mjs";
import { observePipelineAction } from "./generation-activity-action.mjs";
import { observeCandidateWrite } from "./generation-activity-changes.mjs";
import { recordGenerationStage } from "./record-generation-stage.mjs";
import {
  withHeroOverlayCorrection,
  withMediaFocusCorrection,
} from "./hero-overlay-repair.mjs";
import {
  assertCodeAuthoringModel,
  creativeLaneProvider,
} from "./creative-lane-inference.mjs";
import {
  applyCreativeRepairEdits,
  requestRepair,
  privateRepairRejectionEvidence,
  inheritRepairRejectionEvidence,
} from "./creative-repair-loop.mjs";
import {
  assertCreativeRevisionScope,
  createCreativeRepairScopeDeclaration,
  resolveCreativeRevisionScope,
} from "./creative-revision-scope.mjs";

export {
  assertCreativeRevisionScope,
  createCreativeRepairScopeDeclaration,
  resolveCreativeRevisionScope,
};
import { promoteCreativeCandidate } from "./promote-creative-candidate.mjs";
import { stripBoundedCorrections } from "./bounded-corrections.mjs";
import {
  restoreImageAltsFromOriginal,
  restoreRequiredExperienceMarkers,
  restoreRequiredSectionIdsOnSemanticSections,
  validateProductionCandidateFiles,
} from "./production-experience-author.mjs";
import { runHumanRevisionGate } from "./human-revision-gate.mjs";
import { validateCreativeSessionConfig } from "./reasoning-preflight-lib.mjs";
import { RENDERED_REFERENCE_THRESHOLDS } from "./rendered-reference-fidelity.mjs";
import { repairDuplicateFooterLabels } from "./creative-compiler.mjs";
import { createTimingRecorder, logTimingSummary } from "./creative-timing.mjs";
import {
  collectEvidenceSamples,
  summarizeGateHealth,
} from "./gate-health.mjs";
import {
  classifyJudgeFinding,
  nearMissAssessment,
  NEAR_MISS_PREVIEW_DEFAULTS,
  splitFailureLines,
} from "./creative-gate-severity.mjs";

const VIEWPORTS = ["desktop", "compact", "mobile"];
// Visual-gate repairs run after selection and outside the reference-fidelity
// cycle budget: content-integrity blockers such as duplicated sections are
// only observable once a selected candidate is rendered as the page.
const MAX_GATE_REPAIRS = 2;
// Progress-aware repair budget: two consecutive repairs that leave a
// candidate's blocking set unchanged mark it stagnated so the loop stops
// repeating equivalent work instead of consuming the rest of its budget.
export const MAX_STAGNANT_REPAIRS = 2;

function cliArgs(argv) {
  return Object.fromEntries(
    argv
      .slice(2)
      .reduce(
        (pairs, value, index, all) =>
          index % 2 === 0
            ? [...pairs, [value.replace(/^--/u, ""), all[index + 1]]]
            : pairs,
        [],
      ),
  );
}

function boundedCycles(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 2;
  // Applied repairs are hill-climbed: a regressing cycle restores the best
  // measured state, so the extra budget can only cost model spend.
  return Math.max(0, Math.min(3, Math.trunc(parsed)));
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function dimensionFindings(candidate) {
  const audit = candidate?.renderedReferenceFidelity?.audit;
  if (!audit) return [];
  const findings = [];
  const passing = [];
  const overall = Number(audit.overallScore);
  if (Number.isFinite(overall)) {
    if (overall < RENDERED_REFERENCE_THRESHOLDS.overall)
      findings.push(
        `rendered-reference overall fidelity scored ${overall} and must reach ${RENDERED_REFERENCE_THRESHOLDS.overall}.`,
      );
    else passing.push(`overall ${overall}`);
  }
  for (const [key, value] of Object.entries(audit.scores || {})) {
    const minimum = Number(RENDERED_REFERENCE_THRESHOLDS[key]);
    const score = Number(value);
    if (!Number.isFinite(minimum) || !Number.isFinite(score)) continue;
    if (score < minimum)
      findings.push(
        `rendered-reference dimension ${key} scored ${score} and must reach ${minimum}.`,
      );
    else passing.push(`${key} ${score}`);
  }
  if (passing.length)
    findings.push(
      `Rendered-reference measurements already at their thresholds must not regress during this repair: ${passing.join(", ")}.`,
    );
  return findings;
}

function candidateFindings(candidate) {
  const structuredAuditFindings = (
    candidate?.renderedReferenceFidelity?.audit?.findings || []
  ).map(
    (item) =>
      `${item.severity || "major"} ${item.category || "reference"} ${item.viewport || "all"}: ${item.evidence || item.repair || "Rendered reference mismatch."}`,
  );
  // Avoid duplicating every rendered-reference finding in the repair prompt:
  // bakeoff appends `rendered-reference: <evidence>` to `candidate.failures`
  // alongside `renderedReferenceFidelity.audit.findings`.
  const baseFailures = structuredAuditFindings.length
    ? (candidate?.failures || []).filter(
        (line) => !String(line || "").startsWith("rendered-reference:"),
      )
    : candidate?.failures || [];
  return unique([
    ...baseFailures,
    ...structuredAuditFindings,
    ...(candidate?.referenceFidelity?.renderedVisualFindings || []).map(
      (item) => item.message || item.code || "Reference contract mismatch.",
    ),
    ...dimensionFindings(candidate),
  ]);
}

function candidateDiversityFinding(
  report,
  candidateId,
  diversity = report?.visualDiversity,
) {
  if (!diversity) return "";
  // A missing pairwise comparison is not evidence that this candidate is too
  // similar to another. In particular, never ask a sole passing candidate to
  // redesign itself to compensate for a sibling that was not authored or
  // could not be rendered.
  if (diversity.source === "incomplete-rendered-evidence") return "";
  const pairs = (diversity.pairs || []).filter(
    (pair) =>
      (pair.left === candidateId || pair.right === candidateId) &&
      (diversity.pass !== false || pair.pass === false),
  );
  if (!pairs.length && diversity.pass !== false) return "";
  if (!pairs.length)
    return `Rendered candidate diversity failed: ${diversity.summary || "the candidates share too much visual grammar"}. Preserve this candidate's assigned reference and make its composition distinct from its siblings.`;
  return pairs
    .map((pair) => {
      const sibling = pair.left === candidateId ? pair.right : pair.left;
      const reason =
        pair.reason || diversity.summary || "the candidate set has converged";
      return diversity.pass === false
        ? `Rendered diversity failed at ${pair.distance ?? "unknown"}/100 against sibling ${sibling}. Make this candidate's reference-led composition more distinct; do not converge toward the sibling. Evidence: ${reason}`
        : `Rendered diversity currently passes at ${pair.distance ?? "unknown"}/100 against sibling ${sibling}. Preserve or increase this candidate's distinct design grammar; do not converge toward the sibling. Evidence: ${reason}`;
    })
    .join("\n");
}

function previewDiversityEvidence(report) {
  const preview = report?.previewDiversity;
  const visual = report?.visualDiversity;
  if (!preview) return visual;
  return {
    ...(visual || {}),
    ...preview,
    pass: preview.pass,
    summary: preview.summary || visual?.summary || "",
    pairs: visual?.pairs?.length ? visual.pairs : preview.pairs || [],
  };
}

function gateFindings(report) {
  return (report?.audit?.findings || []).map((item) => ({
    category: item.category,
    severity: item.severity,
    viewport: item.viewport,
    evidence: item.evidence,
    recommendation: item.recommendation,
  }));
}

function gatePass(report) {
  const major = (report?.audit?.findings || []).filter((item) =>
    ["critical", "major"].includes(item.severity),
  );
  return Boolean(
    report &&
    report.status !== "error" &&
    report.audit?.verdict === "pass" &&
    !(report.blockers || []).length &&
    !major.length,
  );
}

function candidateNeedsRepair(candidate) {
  return Boolean(
    candidate &&
    (!candidate.valid ||
      candidate.referenceFidelity?.pass === false ||
      candidate.renderedReferenceFidelity?.pass === false ||
      !candidate.eligible),
  );
}

function diversityRepairTargets(report, diversity = report?.visualDiversity) {
  if (diversity?.pass !== false) return [];
  if (diversity.source === "incomplete-rendered-evidence") return [];
  const findingsByCandidate = new Map();
  const add = (candidateId, finding) => {
    if (!candidateId) return;
    const findings = findingsByCandidate.get(candidateId) || [];
    if (!findings.includes(finding)) findings.push(finding);
    findingsByCandidate.set(candidateId, findings);
  };
  for (const pair of diversity.pairs || []) {
    if (pair.pass === false) {
      add(
        pair.left,
        `Rendered diversity failed against ${pair.right}: ${pair.reason || "candidate visual grammars are too similar"}. Preserve this route's own Reference DNA and make its rendered mechanics more route-specific.`,
      );
      add(
        pair.right,
        `Rendered diversity failed against ${pair.left}: ${pair.reason || "candidate visual grammars are too similar"}. Preserve this route's own Reference DNA and make its rendered mechanics more route-specific.`,
      );
    }
  }
  if (!findingsByCandidate.size) {
    for (const candidate of report.candidates || [])
      add(
        candidate.candidateId,
        diversity.summary ||
          "Rendered candidates are not visually distinct enough for production promotion. Preserve this candidate's assigned reference mechanics and move away from generic shared grammar.",
      );
  }
  return [...findingsByCandidate].map(([candidateId, findings]) => ({
    candidateId,
    finding: findings.join("\n"),
  }));
}

function incompleteDiversityFailure(report) {
  const candidateCount = Array.isArray(report?.candidates)
    ? report.candidates.length
    : 0;
  return `Production promotion is blocked: insufficient candidate count or rendered evidence for pairwise diversity (${candidateCount} candidate(s); source: incomplete-rendered-evidence). Re-author or repair missing sibling candidates before retrying; do not alter a passing candidate to simulate a comparison.`;
}

function repairPriority(report, candidateId) {
  const candidate = reportCandidate(report, candidateId);
  // Repair budget goes to the candidate closest to qualifying: fewest hard
  // failures first, then the highest rendered overall. Pre-judge scores alone
  // once favored a candidate with a hundred unprovable contrast failures over
  // one that was a single hero-fit fix away from delivery.
  const hardCount = splitFailureLines(candidate?.failures || []).hard.length;
  const overall = Number(
    candidate?.renderedReferenceFidelity?.audit?.overallScore,
  );
  const scoreBasis = Number.isFinite(overall)
    ? overall
    : diversitySiblingPriority(report, candidateId);
  return scoreBasis - hardCount * 1_000;
}

/** Count of rendered measurements at or above their thresholds. */
function passingDimensionCount(candidate) {
  const audit = candidate?.renderedReferenceFidelity?.audit;
  if (!audit || typeof audit !== "object") return 0;
  let passing = 0;
  for (const [key, value] of Object.entries(audit.scores || {})) {
    const minimum = Number(RENDERED_REFERENCE_THRESHOLDS[key]);
    const score = Number(value);
    if (Number.isFinite(minimum) && Number.isFinite(score) && score >= minimum)
      passing += 1;
  }
  const overall = Number(audit.overallScore);
  if (
    Number.isFinite(overall) &&
    overall >= RENDERED_REFERENCE_THRESHOLDS.overall
  )
    passing += 1;
  return passing;
}

/**
 * Candidate states are compared by how many measurements pass first and by
 * their weakest score second, so a state that fixes a dimension without
 * dropping another is always preferred.
 */
function repairState(report, candidate) {
  return {
    hard: splitFailureLines(candidate?.failures || []).hard.length,
    metric: repairPriority(report, candidate?.candidateId),
    passing: passingDimensionCount(candidate),
  };
}

/**
 * A state with fewer hard failures is always the better repair baseline, even
 * when a higher-scoring state has more passing dimensions. Restoring the
 * higher-scoring card because it passed one more dimension is how the loop
 * replayed the same deterministic hero correction every round without ever
 * converging on the structurally repaired source.
 */
export function compareRepairStates(next, existing) {
  if (!existing) return true;
  if (next.hard !== existing.hard) return next.hard < existing.hard;
  if (next.passing !== existing.passing) return next.passing > existing.passing;
  return next.metric > existing.metric;
}

function isBetterState(next, existing) {
  return compareRepairStates(next, existing);
}

// The per-candidate repair budget is scarce, so the loop repairs the
// candidate closest to passing the measured gates first. Repairing the
// weakest candidate first historically spent every cycle on candidates that
// could not close a twenty-point gap and left the leader unrepaired.
function closestToPassingFirst(report, targets) {
  // Candidate-finding repairs use the delivery priority (fewest hard
  // failures first). Diversity targets keep the sibling-score ordering the
  // diversity contract expects: the failing sibling is repaired, not the
  // passing one.
  const priorityOf = (target) =>
    target.finding
      ? diversitySiblingPriority(report, target.candidateId)
      : repairPriority(report, target.candidateId);
  return [...targets].sort((left, right) => {
    const scoreDelta = priorityOf(right) - priorityOf(left);
    return scoreDelta || left.candidateId.localeCompare(right.candidateId);
  });
}

/** Pre-judge score ordering used for diversity repair targets. */
function diversitySiblingPriority(report, candidateId) {
  const candidate = reportCandidate(report, candidateId);
  const scores = [
    candidate?.renderedReferenceFidelity?.score,
    candidate?.referenceFidelity?.score,
    candidate?.visualScore,
  ].filter((score) => typeof score === "number" && Number.isFinite(score));
  return scores.length ? Math.min(...scores) : Number.NEGATIVE_INFINITY;
}

function closestFailedSibling(report, candidateId) {
  const failedComparisons = [report?.visualDiversity, report?.previewDiversity]
    .filter((diversity) => diversity?.pass === false)
    .flatMap((diversity) => diversity.pairs || [])
    .filter(
      (pair) =>
        pair?.pass === false &&
        (pair.left === candidateId || pair.right === candidateId),
    )
    .map((pair) => ({
      candidateId: pair.left === candidateId ? pair.right : pair.left,
      distance:
        typeof pair.distance === "number" && Number.isFinite(pair.distance)
          ? pair.distance
          : Number.POSITIVE_INFINITY,
    }))
    .filter((pair) => typeof pair.candidateId === "string" && pair.candidateId);

  return failedComparisons.sort(
    (left, right) =>
      left.distance - right.distance ||
      left.candidateId.localeCompare(right.candidateId),
  )[0]?.candidateId;
}

async function comparisonScreenshotsFor(report, candidateId, screenshotsDir) {
  const siblingCandidateId = closestFailedSibling(report, candidateId);
  if (!siblingCandidateId) return [];
  const captures = ["desktop", "mobile"].map((viewport) => ({
    candidateId: siblingCandidateId,
    viewport,
    path: path.join(
      screenshotsDir,
      `${siblingCandidateId}-${viewport}-viewport.png`,
    ),
  }));
  const available = new Set(
    await collectAvailableScreenshots(captures.map((capture) => capture.path)),
  );
  return captures.filter((capture) => available.has(capture.path));
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

function creativeFeedbackItems(config, requestText) {
  const revision = config.revisionReport || {};
  const results = Array.isArray(revision.results) ? revision.results : [];
  const scopedItems = Array.isArray(revision.creativeRepairScope?.feedbackItems)
    ? revision.creativeRepairScope.feedbackItems
    : [];
  const creativeResults = results.filter(
    (result) => result?.status === "creative",
  );
  const sourceItems = scopedItems.length
    ? scopedItems
    : creativeResults.length
      ? creativeResults
      : [{ feedbackIndex: 0, feedback: requestText }];
  const feedbackItems = [];
  const seen = new Set();
  for (const item of sourceItems) {
    const feedbackIndex = item?.feedbackIndex;
    const feedback = String(item?.feedback || "").trim();
    if (!Number.isSafeInteger(feedbackIndex) || feedbackIndex < 0 || !feedback)
      throw new Error(
        "Creative human verification requires an exact feedback index and request text for every item.",
      );
    if (seen.has(feedbackIndex))
      throw new Error(
        `Creative human verification received duplicate feedback index ${feedbackIndex}.`,
      );
    seen.add(feedbackIndex);
    feedbackItems.push({ feedbackIndex, feedback });
  }
  for (const result of creativeResults) {
    const item = feedbackItems.find(
      (candidate) => candidate.feedbackIndex === result.feedbackIndex,
    );
    if (!item || String(result.feedback || "").trim() !== item.feedback)
      throw new Error(
        `Creative human verification is missing or mismatches revision feedback item ${result.feedbackIndex + 1}.`,
      );
  }
  return feedbackItems.sort(
    (left, right) => left.feedbackIndex - right.feedbackIndex,
  );
}

function verifiedHumanFeedbackResults(audit, expectedItems, candidateId) {
  if (!Array.isArray(audit?.feedbackResults))
    throw new Error(
      "Human revision gate returned an aggregate pass without per-feedbackIndex evidence.",
    );
  const expectedByIndex = new Map(
    expectedItems.map((item) => [item.feedbackIndex, item]),
  );
  const seen = new Set();
  const verified = [];
  for (const result of audit.feedbackResults) {
    const index = result?.feedbackIndex;
    const expected = expectedByIndex.get(index);
    if (
      !Number.isSafeInteger(index) ||
      !expected ||
      seen.has(index) ||
      result?.verdict !== "pass" ||
      String(result?.feedback || "").trim() !== expected.feedback ||
      typeof result?.evidence !== "string" ||
      !result.evidence.trim() ||
      result?.candidateId !== candidateId ||
      !Array.isArray(result.findings) ||
      result.findings.some((finding) =>
        ["critical", "major"].includes(finding?.severity),
      )
    )
      throw new Error(
        `Human revision gate passed without valid candidate-bound evidence for feedback index ${Number.isSafeInteger(index) ? index : "unknown"}.`,
      );
    seen.add(index);
    verified.push({
      feedbackIndex: index,
      feedback: expected.feedback,
      verdict: "pass",
      evidence: result.evidence.trim(),
      candidateId,
    });
  }
  if (seen.size !== expectedByIndex.size)
    throw new Error(
      "Human revision gate aggregate pass omitted evidence for one or more creative feedback indexes.",
    );
  return verified.sort(
    (left, right) => left.feedbackIndex - right.feedbackIndex,
  );
}

async function readCandidate(candidateDir) {
  const [
    metadata,
    contentManifest,
    experience,
    styles,
    motion,
    servicePage,
    locationPage,
    servicesIndexPage,
  ] = await Promise.all([
    readJson(path.join(candidateDir, "metadata.json")),
    readJson(path.join(candidateDir, "content-manifest.json")),
    fs.readFile(path.join(candidateDir, "Experience.jsx"), "utf8"),
    fs.readFile(path.join(candidateDir, "styles.css"), "utf8"),
    fs.readFile(path.join(candidateDir, "motion.js"), "utf8"),
    fs.readFile(path.join(candidateDir, "ServicePage.jsx"), "utf8").catch(() => ""),
    fs.readFile(path.join(candidateDir, "LocationPage.jsx"), "utf8").catch(() => ""),
    fs.readFile(path.join(candidateDir, "ServicesIndexPage.jsx"), "utf8").catch(() => ""),
  ]);
  return {
    metadata,
    contentManifest,
    content: contentManifest.values || {},
    files: {
      experience,
      styles,
      motion,
      ...(servicePage.trim() ? { servicePage } : {}),
      ...(locationPage.trim() ? { locationPage } : {}),
      ...(servicesIndexPage.trim() ? { servicesIndexPage } : {}),
    },
  };
}

/**
 * Normalize a complete-file repair response. The homepage files are required;
 * authored inner pages fall back to their current source when the response
 * omits them or returns an empty string.
 *
 * @param {Record<string, any>} value
 * @param {Record<string, any>} [currentFiles]
 * @returns {Record<string, string>}
 */
export function normalizeRepair(value, currentFiles = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Creative repair returned an invalid file bundle.");
  const normalized = {};
  for (const key of ["experience", "styles", "motion"]) {
    if (typeof value[key] !== "string" || !value[key].trim())
      throw new Error(`Creative repair returned no ${key} source.`);
    normalized[key] = value[key].replace(/[—–]/gu, "-").trim();
  }
  for (const key of ["servicePage", "locationPage", "servicesIndexPage"]) {
    if (typeof value[key] === "string" && value[key].trim())
      normalized[key] = value[key].replace(/[—–]/gu, "-").trim();
    else if (typeof currentFiles[key] === "string" && currentFiles[key].trim())
      normalized[key] = currentFiles[key];
  }
  return normalized;
}

/**
 * @typedef {{mkdir: (path: string, options?: any) => Promise<any>, writeFile: (file: string, data: string) => Promise<any>, rm: (path: string, options?: any) => Promise<any>, rename: (source: string, destination: string) => Promise<any>}} RepairFs
 */

/**
 * @param {string} candidateDir
 * @param {{experience?: string, styles?: string, motion?: string, servicePage?: string, locationPage?: string, servicesIndexPage?: string}} files
 * @param {{fsImpl?: RepairFs}} [options]
 * @returns {Promise<void>}
 */
export async function writeCandidate(
  candidateDir,
  files,
  { fsImpl = fs } = {},
) {
  const transactionId = `${process.pid}-${Date.now()}`;
  const staging = path.join(
    candidateDir,
    `.rendered-repair-stage-${transactionId}`,
  );
  const backup = path.join(
    candidateDir,
    `.rendered-repair-backup-${transactionId}`,
  );
  const map = {
    "Experience.jsx": files.experience,
    "styles.css": files.styles,
    "motion.js": files.motion,
  };
  if (typeof files.servicePage === "string" && files.servicePage.trim())
    map["ServicePage.jsx"] = files.servicePage;
  if (typeof files.locationPage === "string" && files.locationPage.trim())
    map["LocationPage.jsx"] = files.locationPage;
  if (
    typeof files.servicesIndexPage === "string" &&
    files.servicesIndexPage.trim()
  )
    map["ServicesIndexPage.jsx"] = files.servicesIndexPage;
  const transactionFiles = Object.keys(map);
  const backedUp = [];
  const installed = [];
  let preserveBackup = false;
  await fsImpl.mkdir(staging, { recursive: true });
  await fsImpl.mkdir(backup, { recursive: true });
  try {
    for (const [name, content] of Object.entries(map))
      await fsImpl.writeFile(path.join(staging, name), `${content.trim()}\n`);

    for (const name of transactionFiles) {
      await fsImpl.rename(
        path.join(candidateDir, name),
        path.join(backup, name),
      );
      backedUp.push(name);
    }

    for (const name of transactionFiles) {
      await fsImpl.rename(
        path.join(staging, name),
        path.join(candidateDir, name),
      );
      installed.push(name);
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const name of [...installed].reverse()) {
      try {
        await fsImpl.rm(path.join(candidateDir, name), {
          recursive: true,
          force: true,
        });
      } catch (rollbackError) {
        rollbackErrors.push(
          `${name} cleanup failed: ${rollbackError?.message || rollbackError}`,
        );
      }
    }
    for (const name of [...backedUp].reverse()) {
      const original = path.join(backup, name);
      const destination = path.join(candidateDir, name);
      try {
        await fsImpl.rm(destination, {
          recursive: true,
          force: true,
        });
        await fsImpl.rename(original, destination);
      } catch (rollbackError) {
        rollbackErrors.push(
          `${name} restore failed: ${rollbackError?.message || rollbackError}`,
        );
      }
    }
    if (rollbackErrors.length) {
      preserveBackup = true;
      const originalMessage = error?.message || String(error);
      const recovery = new Error(
        `${originalMessage} Rollback incomplete; recovery backup preserved at ${backup}. ${rollbackErrors.join(" | ")}`,
        { cause: error instanceof Error ? error : undefined },
      );
      recovery.recoveryBackup = backup;
      throw recovery;
    }
    throw error;
  } finally {
    await fsImpl.rm(staging, { recursive: true, force: true }).catch(() => {});
    if (!preserveBackup)
      await fsImpl.rm(backup, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * @param {string[]} screenshots
 * @param {{fsImpl?: Pick<typeof fs, "access">}} [options]
 * @returns {Promise<string[]>}
 */
export async function collectAvailableScreenshots(
  screenshots,
  { fsImpl = fs } = {},
) {
  const available = [];
  for (const file of screenshots) {
    try {
      await fsImpl.access(file);
      available.push(file);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return available;
}

async function copySelectedScreenshots({
  screenshotsDir,
  candidateId,
  targetDir,
}) {
  await fs.mkdir(targetDir, { recursive: true });
  for (const viewport of VIEWPORTS) {
    const source = path.join(screenshotsDir, `${candidateId}-${viewport}.png`);
    const target = path.join(targetDir, `${viewport}.png`);
    await fs.copyFile(source, target);
  }
}

function spawnCapture(command, args, { cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      process.stdout.write(text);
    });
    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      process.stderr.write(text);
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/**
 * @param {{siteDir: string, screenshotsDir: string, reportPath: string, configPath?: string, visualGateScript?: string}} options
 * @returns {Promise<Record<string, any> & {processExitCode: number}>}
 */
export async function runVisualGateProcess({
  siteDir,
  screenshotsDir,
  reportPath,
  configPath = path.join(siteDir, "src/site.config.json"),
  visualGateScript = path.resolve("scripts/visual-quality-gate.mjs"),
} = {}) {
  // The gate calls a vision judge over the network and can die on a transient
  // reset. One retry keeps a flaky socket from failing an otherwise valid
  // creative render; a deterministic failure still fails on both attempts.
  const TRANSIENT_GATE =
    /ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|terminated|fetch failed/iu;
  let result;
  let report = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await fs.rm(reportPath, { force: true });
    result = await spawnCapture(
      process.execPath,
      [
        visualGateScript,
        "--mode",
        "verify",
        "--config",
        configPath,
        "--screenshots",
        screenshotsDir,
        "--report",
        reportPath,
      ],
      { cwd: siteDir },
    );
    report = await readJson(reportPath).catch(() => null);
    const transient =
      result.code !== 0 &&
      TRANSIENT_GATE.test(`${report?.error || ""} ${result.stderr}`);
    if (!report && !transient) break;
    if (!transient) break;
    if (attempt === 2) break;
    console.warn(
      `creative_visual_gate_retry attempt=1 error=${String(
        report?.error || "transient network failure",
      ).slice(0, 120)}`,
    );
  }
  if (!report)
    throw new Error(
      `Creative visual gate produced no report (exit ${result.code}): ${result.stderr.slice(-1200)}`,
    );
  // Exit 2 is reserved for a successfully completed, blocked quality audit.
  // It never denotes a pass; the caller must consume findings and rerender.
  const audit = report.audit;
  const findings = audit?.findings;
  const blockers = report.blockers;
  const blockedQualityReport =
    result.code === 2 &&
    report.version === 1 &&
    report.mode === "verify" &&
    report.status === "quality-blocked" &&
    !report.error &&
    report.changed === false &&
    Array.isArray(report.appliedOperations) &&
    report.appliedOperations.length === 0 &&
    ["revise", "block"].includes(audit?.verdict) &&
    Array.isArray(findings) &&
    Array.isArray(audit?.operations) &&
    findings.every(
      (finding) =>
        finding &&
        ["critical", "major", "minor"].includes(finding.severity) &&
        ["desktop", "compact", "mobile", "both"].includes(finding.viewport) &&
        typeof finding.category === "string" &&
        typeof finding.evidence === "string" &&
        typeof finding.recommendation === "string",
    ) &&
    Array.isArray(blockers) &&
    JSON.stringify(blockers) ===
      JSON.stringify(
        findings.filter((finding) =>
          ["critical", "major"].includes(finding.severity),
        ),
      ) &&
    (blockers.length > 0 || audit.verdict === "block");
  if ((result.code !== 0 && !blockedQualityReport) || report.status === "error")
    throw new Error(
      `Creative visual gate could not run: ${report.error || result.stderr.slice(-1200) || `process exited ${result.code}`}`,
    );
  return { ...report, processExitCode: result.code };
}

async function validateCandidateReasoningBindings(
  candidateRoot,
  creativeSession,
) {
  const entries = await fs.readdir(candidateRoot, { withFileTypes: true });
  const directoryEntries = entries.filter((item) => item.isDirectory());
  const candidateCount = directoryEntries.filter((item) =>
    /^candidate-[a-z0-9]+$/u.test(item.name),
  ).length;
  for (const entry of directoryEntries) {
    const metadataPath = path.join(candidateRoot, entry.name, "metadata.json");
    const metadata = await readJson(metadataPath).catch(() => null);
    const reasoning = metadata?.reasoning || null;
    if (!reasoning) {
      if (creativeSession)
        throw new Error(
          `Adaptive creative session ${creativeSession.sessionId} cannot be applied to candidate ${metadata?.candidateId || entry.name} because its authored reasoning binding is missing.`,
        );
      continue;
    }
    if (!reasoning.sessionId)
      throw new Error(
        `Candidate ${metadata?.candidateId || entry.name} has incomplete adaptive reasoning metadata and cannot be repaired or promoted.`,
      );
    if (!creativeSession)
      throw new Error(
        `Candidate ${metadata?.candidateId || entry.name} was authored with adaptive reasoning session ${reasoning.sessionId}, but no reasoning-preflight session was supplied.`,
      );

    const mismatches = [
      ["sessionId", reasoning.sessionId, creativeSession.sessionId],
      ["effort", reasoning.effort, creativeSession.reasoningEffort],
      [
        "policyVersion",
        reasoning.policyVersion,
        creativeSession.reasoningPolicyVersion,
      ],
      [
        "selectorModelVersion",
        reasoning.selectorModelVersion,
        creativeSession.selectorModelVersion,
      ],
    ].filter(([, actual, expected]) => actual !== expected);
    if (mismatches.length)
      throw new Error(
        `Candidate ${metadata?.candidateId || entry.name} reasoning binding does not match the frozen creative session: ${mismatches.map(([field, actual, expected]) => `${field}=${actual ?? "(missing)"} expected ${expected ?? "(missing)"}`).join(" | ")}`,
      );
  }
  return candidateCount;
}

function repairFindingText(finding) {
  if (typeof finding === "string") return finding;
  return [
    finding?.category,
    finding?.message,
    finding?.evidence,
    finding?.recommendation,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Stable signature of one candidate's blocking findings set, used to detect
 * repair attempts that produce no measurable change.
 */
export function blockingFindingsSignature(findings) {
  const texts = (findings || [])
    .map((finding) =>
      repairFindingText(finding).replace(/\s+/gu, " ").trim().toLowerCase(),
    )
    .filter(Boolean)
    .sort();
  return createHash("sha256").update(texts.join("\n")).digest("hex");
}

/**
 * A repair may only repaint the candidate when a finding actually asks for a
 * palette, color, surface, or contrast change. Only explicit palette signals
 * count: a palette-adherence category, a failing paletteAdherence dimension
 * line, or a finding category that names the palette concern itself.
 * Incidental words such as "low-contrast" inside an imagery finding must not
 * unlock color changes. The non-regression instruction names passing
 * measurements (including paletteAdherence) and must not count as an ask.
 * Human feedback is already constrained by the resolved section scope, and a
 * rejected response's diagnostic wording is not a new design request.
 */
export function findingsRequirePaletteChange(findings) {
  return (findings || []).some((finding) => {
    // Human repairs are already constrained by the resolved section scope.
    // Do not make requested design changes depend on palette keywords.
    if (finding?.category === "human-review-feedback") return true;
    // A rejected response's diagnostic wording is not a new design request.
    if (finding?.category === "repair-output-rejected") return false;
    // Bakeoff forwards deterministic audit failures as strings, not category
    // objects. Only the exact body-target prefix unlocks a color correction;
    // incidental contrast wording and control-only findings stay locked.
    if (
      typeof finding === "string" &&
      /^contrast (?:fail|unresolved): \/\S* (?:desktop|compact|mobile) (?:default|hover|focus|[^ ]+) body(?: >| )/u.test(
        finding,
      )
    )
      return true;
    const category =
      finding && typeof finding === "object"
        ? String(finding.category || "")
        : "";
    if (/palette-adherence|^palette$|^colou?r$|^contrast$/iu.test(category))
      return true;
    const text = repairFindingText(finding);
    if (/already at their thresholds must not regress/iu.test(text))
      return false;
    // Removing the failing hero card's fill is the requested structural
    // change, not an unprompted repaint.
    if (/large bordered card|bordered hero card|hero copy is a large/iu.test(text))
      return true;
    return /dimension paletteAdherence scored|palette-adherence/iu.test(text);
  });
}

/** Sorted color literals used to detect an unprompted repaint. */
export function colorLiterals(source) {
  return [
    ...String(source || "").matchAll(
      /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|\b(?:oklch|oklab|lab|lch|color-mix)\([^)]*\)/giu,
    ),
  ]
    .map((match) => match[0].replace(/\s+/gu, "").toLowerCase())
    .sort();
}

/**
 * Validate and atomically persist one authored candidate repair.
 * @param {{candidateDir: string, findings: any[], screenshots: string[], comparisonScreenshots?: Array<{candidateId: string, viewport: string, path: string}>, model: string, creativeSession?: Record<string, any> | null}} options
 * @returns {Promise<{experience: string, styles: string, motion: string}>}
 */
export async function defaultRepairCandidate({
  candidateDir,
  findings,
  screenshots,
  interactionEvidence = null,
  comparisonScreenshots = [],
  model,
  creativeSession = null,
  automaticSpanRepair = false,
  fetchImpl = fetch,
  onUsage = null,
  activity = null,
} = {}) {
  const { metadata, contentManifest, content, files } =
    await readCandidate(candidateDir);
  activity?.addSensitiveValues([
    content.brand?.phone,
    content.brand?.email,
    content.brand?.address,
  ]);
  // Managed contrast corrections are a deterministic product of the last render
  // and are regenerated after this repair. Sending them to the model asks it to
  // reproduce tens of thousands of machine-generated characters, which produced
  // truncated and syntactically invalid stylesheets, and they make a truthful
  // repair look like it removed palette colours.
  files.styles = stripBoundedCorrections(files.styles);
  const referenceDna =
    metadata.creativeManifest?.referenceDna || metadata.referenceDna;
  if (!referenceDna)
    throw new Error(
      `${metadata.candidateId || candidateDir} has no Reference DNA.`,
    );
  const humanReview = (findings || []).some(
    (finding) =>
      finding &&
      typeof finding === "object" &&
      finding.category === "human-review-feedback",
  );
  const creativeRepairScope = humanReview ? metadata.creativeRepairScope : null;
  if (humanReview && !creativeRepairScope)
    throw repairOutputRejected(
      new Error("Human repair candidate omitted its resolved section scope."),
    );
  const repairResponse = await requestRepair({
    model,
    candidateId: metadata.candidateId,
    interactionEvidence,
    referenceDna,
    referenceDossier:
      metadata.creativeManifest?.referenceDossier || metadata.referenceDossier,
    findings,
    files,
    screenshots,
    comparisonScreenshots,
    contentManifest,
    creativeSession,
    creativeRepairScope,
    automaticSpanRepair, fetchImpl,
    onUsage,
    activity,
  });
  let validated;
  try {
    const modelRepaired = humanReview
      ? applyCreativeRepairEdits(files, repairResponse?.edits, {
          allowInnerPages: false,
        })
      : normalizeRepair(repairResponse, files);
    if (humanReview)
      assertCreativeRevisionScope(files, modelRepaired, creativeRepairScope);
    const repaired = {
      ...modelRepaired,
      experience: restoreImageAltsFromOriginal(
        restoreRequiredExperienceMarkers(
          restoreRequiredSectionIdsOnSemanticSections(
            modelRepaired.experience,
            {
              id: metadata.routeId || metadata.candidateId || "rendered-repair",
            },
          ),
          files.experience,
          { id: metadata.routeId || metadata.candidateId || "rendered-repair" },
        ),
        files.experience,
        content,
      ),
    };
    if (!findingsRequirePaletteChange(findings)) {
      const existing = new Set(colorLiterals(repaired.styles));
      const removed = colorLiterals(files.styles).filter(
        (value) => !existing.has(value),
      );
      if (removed.length)
        throw new Error(
          "Repair removed or replaced palette color declarations while no palette, surface, or contrast finding was failing. Restore the existing color values and change only what the failing findings require.",
        );
    }
    validated = validateProductionCandidateFiles({
      files: repaired,
      route: {
        id: metadata.routeId || metadata.candidateId || "rendered-repair",
        referenceDna,
      },
      content,
      visualBrief: contentManifest.visualBrief || {},
    });
    if (humanReview)
      assertCreativeRevisionScope(files, validated.files, creativeRepairScope);
  } catch (error) {
    throw inheritRepairRejectionEvidence(repairOutputRejected(error), repairResponse, error?.message || String(error));
  }
  await observeCandidateWrite(activity, candidateDir, () =>
    writeCandidate(candidateDir, validated.files),
  );
  return validated.files;
}

function reportCandidate(report, candidateId) {
  return (report?.candidates || []).find(
    (candidate) => candidate.candidateId === candidateId,
  );
}

const HERO_CARD_FINDING_PATTERN =
  /large bordered card|bordered hero card|hero copy is a large|copy in a solid dark panel|solid dark panel over the (?:left|right)/iu;

const DETERMINISTIC_PAINT_FINDING_PATTERN =
  /contrast (?:fail|unresolved)\b|heading (?:typeface|weight) drifts/iu;

function heroCardFindingText(finding) {
  if (typeof finding === "string") return finding;
  if (!finding || typeof finding !== "object") return "";
  return [
    finding.category,
    finding.message,
    finding.evidence,
    finding.recommendation,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Apply the deterministic hero overlay correction once when a candidate's
 * rendered evidence says its promise group is a large bordered or opaque
 * card. The model repair loop can keep returning the same stacked plate; this
 * makes the structural change and lets the next rendered round decide.
 */
/**
 * @param {{candidateDir: string, findings?: Array<string | Record<string, any>>, seenKeys?: Set<string>}} options
 */
export async function applyDeterministicHeroOverlay({
  candidateDir,
  findings = [],
  seenKeys = null,
}) {
  const matching = findings
    .filter((finding) =>
      HERO_CARD_FINDING_PATTERN.test(heroCardFindingText(finding)),
    )
    .map(heroCardFindingText)
    .sort();
  if (!matching.length) return { applied: false };
  const stylesPath = path.join(candidateDir, "styles.css");
  const existing = await fs.readFile(stylesPath, "utf8");
  const repairKey = createHash("sha256")
    .update(existing)
    .update("\n")
    .update(matching.join("\n"))
    .digest("hex");
  if (seenKeys?.has(repairKey))
    return { applied: false, skipped: true, repairKey };
  const next = withHeroOverlayCorrection(existing);
  if (next === existing) return { applied: false };
  await fs.writeFile(stylesPath, next);
  seenKeys?.add(repairKey);
  return { applied: true, repairKey };
}

/**
 * Apply one deterministic paint pass when rendered contrast or inner-page
 * identity checks find a defect the model has repeatedly failed to repair.
 * Focused controls get an opaque dark plate and an inset light ring,
 * developer-preview form notes get a light plate, and the homepage heading is
 * anchored to the display token the inner pages use. This changes paint only;
 * the rendered gates still decide whether the candidate is acceptable.
 */
/**
 * @param {{candidateDir: string, findings?: Array<string | Record<string, any>>, seenKeys?: Set<string>}} options
 */
export async function applyDeterministicMediaFocusOverlay({
  candidateDir,
  findings = [],
  seenKeys = null,
}) {
  const matching = findings
    .filter((finding) =>
      DETERMINISTIC_PAINT_FINDING_PATTERN.test(repairFindingText(finding)),
    )
    .map(repairFindingText)
    .sort();
  if (!matching.length) return { applied: false };
  const stylesPath = path.join(candidateDir, "styles.css");
  const existing = await fs.readFile(stylesPath, "utf8");
  const repairKey = createHash("sha256")
    .update("media-focus\n")
    .update(existing)
    .update("\n")
    .update(matching.join("\n"))
    .digest("hex");
  if (seenKeys?.has(repairKey))
    return { applied: false, skipped: true, repairKey };
  const next = withMediaFocusCorrection(existing);
  if (next === existing) return { applied: false };
  await fs.writeFile(stylesPath, next);
  seenKeys?.add(repairKey);
  return { applied: true, repairKey };
}

/**
 * The dashboard's generation hero id for the active run. Focused attempts use
 * the exact GitHub attempt, full attempts use the issue.
 */
export function liveGenerationId(env = process.env) {
  const profile = String(env.TRACK_PROFILE || "full").trim();
  if (profile === "full" || profile === "full-preview") {
    const issue = String(env.TRACK_ISSUE || "").trim();
    return /^[1-9]\d*$/u.test(issue) ? `issue:${issue}` : "";
  }
  const runId = String(env.GITHUB_RUN_ID || "").trim();
  const runAttempt = String(env.GITHUB_RUN_ATTEMPT || "").trim();
  return /^[1-9]\d{0,19}$/u.test(runId) && /^[1-9]\d{0,5}$/u.test(runAttempt)
    ? `github:${runId}:${runAttempt}`
    : "";
}

/** Prefer the selected candidate, then the strongest rendered candidate. */
export function selectLiveCandidateScreenshot(report, screenshotsDir) {
  const candidates = Array.isArray(report?.candidates) ? report.candidates : [];
  const selected = String(report?.selectedCandidateId || "");
  const ordered = [
    ...candidates.filter((candidate) => candidate.candidateId === selected),
    ...candidates
      .filter((candidate) => candidate.candidateId !== selected)
      .sort(
        (left, right) =>
          Number(right.visualScore || right.score || 0) -
            Number(left.visualScore || left.score || 0) ||
          String(left.candidateId).localeCompare(String(right.candidateId)),
      ),
  ];
  for (const candidate of ordered) {
    const id = String(candidate.candidateId || "");
    if (!id) continue;
    for (const suffix of ["desktop-viewport.png", "desktop.png"]) {
      const file = path.join(screenshotsDir, `${id}-${suffix}`);
      if (existsSync(file)) return { candidateId: id, file };
    }
  }
  return null;
}

/**
 * Publish the latest rendered candidate to the generation hero store so the
 * admin dashboard can show progress before the final preview exists. Tracking
 * is best effort and never blocks the repair loop.
 */
/**
 * @param {{ report?: any, screenshotsDir?: string, env?: Record<string, string | undefined>, upload?: (input: any) => Promise<any>, record?: (input: any) => Promise<any> }} [options]
 */
export async function uploadLiveCandidatePreview({
  report,
  screenshotsDir,
  env = process.env,
  upload = uploadGenerationHero,
  record = recordGenerationStage,
} = {}) {
  const secret = String(env.GENERATION_TRACKING_SECRET || "").trim();
  const api = String(env.LAUNCHLOOM_API_URL || "").trim();
  if (!secret || !api) return { uploaded: false, reason: "tracking-disabled" };
  const generationId = liveGenerationId(env);
  if (!generationId) return { uploaded: false, reason: "no-generation-id" };
  const candidate = selectLiveCandidateScreenshot(report, screenshotsDir);
  if (!candidate)
    return { uploaded: false, reason: "no-candidate-screenshot" };
  try {
    await upload({ api, secret, generationId, heroFile: candidate.file });
  } catch (error) {
    return {
      uploaded: false,
      reason: String(error?.message || error).slice(0, 160),
    };
  }
  await Promise.resolve(
    record({
      stage: "creative_render",
      status: "running",
      detail: `Live candidate preview: ${candidate.candidateId}.`,
      issue: String(env.TRACK_ISSUE || "").trim(),
      env,
    }),
  ).catch(() => {});
  return { uploaded: true, generationId, candidateId: candidate.candidateId };
}

function resolveCandidateDirectory(candidateRoot, directory) {
  if (typeof directory !== "string" || !directory.trim())
    throw new Error("Creative repair report omitted a candidate directory.");
  if (path.isAbsolute(directory))
    throw new Error(
      `Creative repair candidate directory must be relative: ${directory}`,
    );
  const root = path.resolve(candidateRoot);
  const resolved = path.resolve(root, directory);
  const relative = path.relative(root, resolved);
  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `Creative repair candidate directory escapes the candidates root: ${directory}`,
    );
  }
  return resolved;
}

async function writeVisualGateConfig({
  siteDir,
  roundDir,
  selected,
  selectionMode,
}) {
  const configPath = path.join(siteDir, "src/site.config.json");
  const config = JSON.parse(await fs.readFile(configPath, "utf8"));
  const manifest = selected.manifest || {};
  config.design ||= {};
  config.design.experience = {
    ...(config.design.experience || {}),
    renderer: "creative-candidate",
    candidateId: selected.candidateId,
    familyId: selected.familyId || manifest.familyId,
    referenceFamilyId:
      manifest.referenceDna?.familyId || selected.familyId || manifest.familyId,
    referenceDnaVersion: manifest.referenceDna?.version || null,
    contractHash: manifest.routeFingerprint,
    fingerprint: manifest.fingerprint,
    selectionMode,
  };
  const stagedPath = path.join(roundDir, "visual-gate-site.config.json");
  await fs.writeFile(stagedPath, `${JSON.stringify(config, null, 2)}\n`);
  return stagedPath;
}

async function persistRepairEvidence({
  outDir,
  round,
  candidateId,
  reason,
  findings,
  cyclesUsed,
  status = "repaired",
  error,
  attempts = [],
}) {
  const directory = path.join(
    outDir,
    `round-${String(round).padStart(2, "0")}`,
    "repairs",
  );
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(
    path.join(directory, `${candidateId}.json`),
    `${JSON.stringify(
      {
        version: 1,
        candidateId,
        reason,
        cycle: cyclesUsed,
        status,
        ...(error ? { error } : {}),
        ...(attempts.length ? { attempts } : {}),
        findings,
      },
      null,
      2,
    )}\n`,
  );
}

/** Persist raw rejection evidence only in the private client repair directory. */
export async function persistPrivateRepairRejection({ outDir, round, candidateId, attempt, error }) {
  const evidence = privateRepairRejectionEvidence(error);
  if (!evidence) return null;
  if (!/^candidate-[abc]$/.test(candidateId) || !Number.isSafeInteger(round) || round < 0 ||
      !Number.isSafeInteger(attempt) || attempt < 1) throw new Error("Invalid private repair evidence identity.");
  const directory = path.join(outDir, `round-${String(round).padStart(2, "0")}`, "repairs", "rejected");
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, `${candidateId}-attempt-${attempt}-${randomUUID()}.json`);
  await fs.writeFile(file, JSON.stringify({ ...evidence, candidateId, attempt,
    summary: error?.repairRejectionSummary || null }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  return file;
}

function repairOutputRejected(_error) {
  // Details may contain untrusted authored source. Only the private evidence
  // map carries them; neither the message nor an enumerable cause may leak it.
  const rejected = new Error("Creative repair output rejected by source validation.");
  rejected.code = "CREATIVE_REPAIR_OUTPUT_REJECTED";
  return rejected;
}

function safeRepairRejectionMessage(error) {
  return String(
    error?.message || error || "Creative repair output was rejected.",
  )
    .replace(/\s+/gu, " ")
    .slice(0, 800);
}

export function resolveCodeAuthoringModel({
  requested = "",
  sessionModel = "",
  envModel = process.env.CREATIVE_EXPERIENCE_MODEL || "",
} = {}) {
  if (sessionModel && envModel && sessionModel !== envModel) {
    console.warn(
      `creative_session_model_ignored session=${sessionModel} using=${envModel}`,
    );
  }
  return (
    requested ||
    envModel ||
    sessionModel ||
    "opencode-go/deepseek-v4.1-flash"
  );
}

/**
 * Render -> judge -> repair -> rerender orchestration for authored candidates.
 * Pixel-level reference fidelity and rendered diversity remain owned by
 * runCreativeBakeoff. The final visual QA gate is also screenshot-driven.
 * No production promotion occurs until both report.promotionReady and the
 * selected candidate's final visual gate pass.
 *
 * @param {{
 *   siteDir?: string,
 *   candidatesDir?: string,
 *   outDir?: string,
 *   mode?: string,
 *   model?: string,
 *   creativeSession?: Record<string, any> | null,
 *   maxCycles?: number,
 *   qaRepairExperiment?: boolean,
 *   fetchImpl?: typeof fetch,
 *   requireDiversity?: boolean,
 *   requestedFindings?: unknown[],
 *   visualGateScript?: string,
 *   runBakeoffImpl?: (options: Record<string, unknown>) => Promise<Record<string, any>>,
 *   runVisualGateImpl?: (options: Record<string, unknown>) => Promise<Record<string, any>>,
 *   runHumanGateImpl?: (options: Record<string, unknown>) => Promise<Record<string, any>>,
 *   repairCandidateImpl?: (options: Record<string, unknown>) => Promise<Record<string, string> | void> | Record<string, string> | void,
 *   promoteImpl?: (options: Record<string, unknown>) => Promise<Record<string, any>>,
 * }} options
 * @returns {Promise<Record<string, any>>}
 */
export async function runRenderedCreativeRepair(options = {}) {
  const producer = activityFromEnv(process.env, {
    stage: "creative_render",
    actor: { kind: "orchestrator", role: "renderer" },
  });
  try {
    return await runRepairRounds(options, producer.context() ? producer : null);
  } finally {
    await producer.close();
  }
}

async function runRepairRounds({
  siteDir = "templates/client-site",
  candidatesDir = ".launchloom/generated-experiences",
  outDir = ".launchloom/creative-repair",
  mode = "preview",
  model,
  creativeSession = null,
  maxCycles = 2,
  qaRepairExperiment = false,
  fetchImpl = fetch,
  requireDiversity = true,
  requestedFindings = [],
  visualGateScript,
  runBakeoffImpl = runCreativeBakeoff,
  runVisualGateImpl = runVisualGateProcess,
  runHumanGateImpl = runHumanRevisionGate,
  repairCandidateImpl = defaultRepairCandidate,
  promoteImpl = promoteCreativeCandidate,
} = {}, activity) {
  const forRound = (round, candidateId = null) => ({
    candidateId,
    repairPass: round === null ? null : round + 1,
  });
  const observe = (
    name,
    { candidateId = null, round = null },
    invoke,
    projectResult,
  ) => {
    const context = forRound(round, candidateId);
    return observePipelineAction({
      producer: activity?.withContext(context),
      name,
      input: context,
      projectResult,
      invoke,
    });
  };
  const resolvedModel = resolveCodeAuthoringModel({
    requested: model,
    sessionModel: creativeSession?.creativeModel,
    envModel: process.env.CREATIVE_EXPERIENCE_MODEL,
  });
  assertCodeAuthoringModel(resolvedModel, { provider: creativeLaneProvider() });
  const root = path.resolve(siteDir);
  const candidateRoot = path.resolve(root, candidatesDir);
  const evidenceRoot = path.resolve(root, outDir);
  if (qaRepairExperiment) await initializeQaRepairReceipt(evidenceRoot);
  if (qaRepairExperiment && (mode !== "preview" || Number(maxCycles) !== 1 || requestedFindings.length))
    throw new Error("QA repair experiment requires one preview cycle without human feedback.");
  const providerBudget = qaRepairExperiment ? createQaRepairCallBudget({ fetchImpl }) : null;
  // Bounded per-run usage evidence for the generation cost ledger. Written
  // next to the repair evidence; never changes repair behavior.
  const repairUsage = [];
  const persistRepairUsage = async () => {
    if (!repairUsage.length) return;
    await fs.writeFile(
      path.join(evidenceRoot, "repair-usage.json"),
      `${JSON.stringify(
        { version: 1, model: resolvedModel, records: repairUsage },
        null,
        2,
      )}\n`,
    );
  };
  const cycleLimit = boundedCycles(maxCycles);
  // Exact-input evidence reuse is on by default; `CREATIVE_EVIDENCE_REUSE=false`
  // is the operational kill-switch that restores the pre-optimization path
  // without changing anything else.
  const reuseEvidenceEnabled =
    String(process.env.CREATIVE_EVIDENCE_REUSE ?? "true").trim() !== "false";
  const cycleUse = new Map();
  // Contract rejections (an unapplicable edit, a broken marker, an invalid
  // edit count) write nothing to the candidate, so they must not consume the
  // candidate's applied-repair cycles. They are bounded separately.
  const rejectionUse = new Map();
  const gateUse = new Map();
  // Progress-aware repairs: a repair that leaves the blocking set unchanged
  // must not be repeated indefinitely. Two consecutive no-progress repairs
  // mark the candidate stagnated; its remaining budget stays unspent and the
  // loop reports an explicit blocked failure instead of thrashing.
  // `CREATIVE_REPAIR_STAGNATION=false` restores the pre-optimization path.
  const stagnationGuardEnabled =
    String(process.env.CREATIVE_REPAIR_STAGNATION ?? "true").trim() !== "false";
  const repairBaselines = new Map();
  // A hill-climb rollback restores the exact input source. Remember the
  // deterministic correction for that source so the loop does not replay the
  // same losing CSS and consume all orchestration rounds.
  const deterministicRepairKeys = new Map();
  const repairAttemptCounts = new Map();
  const assessedRepairAttempts = new Map();
  const stagnantRepairCounts = new Map();
  const stagnatedCandidateIds = new Set();
  /** Mark a candidate stagnated when its latest repair produced no change. */
  const assessRepairProgress = (candidateId, findings) => {
    if (!stagnationGuardEnabled) return false;
    const baseline = repairBaselines.get(candidateId);
    if (!baseline) return false;
    const attempts = repairAttemptCounts.get(candidateId) || 0;
    if (assessedRepairAttempts.get(candidateId) === attempts)
      return stagnatedCandidateIds.has(candidateId);
    assessedRepairAttempts.set(candidateId, attempts);
    const signature = blockingFindingsSignature(findings);
    if (signature === baseline.signature) {
      const count = (stagnantRepairCounts.get(candidateId) || 0) + 1;
      stagnantRepairCounts.set(candidateId, count);
      if (count >= MAX_STAGNANT_REPAIRS)
        stagnatedCandidateIds.add(candidateId);
    } else {
      stagnantRepairCounts.set(candidateId, 0);
    }
    return stagnatedCandidateIds.has(candidateId);
  };
  // Hill-climbing baseline: keep each candidate's best measured state so a
  // regressing repair never becomes the base for the next repair, and the
  // final selection can fall back to it.
  const bestState = new Map();
  let restoredFinalState = false;
  const history = [];
  // Per-operation wall-clock instrumentation. Entries are flushed to
  // timing.json as they are recorded so a failing run still explains where its
  // time went. Additive evidence only; never changes repair decisions.
  // Per-operation wall-clock instrumentation. Entries are flushed to
  // timing.json as they are recorded so a failing run still explains where its
  // time went. Writes are serialized through a promise chain and land via a
  // staging file + rename so a reader never observes a partial file, and no
  // timer or background task outlives the run. Additive evidence only; never
  // changes repair decisions.
  const runTiming = createTimingRecorder();
  const timingJsonPath = path.join(evidenceRoot, "timing.json");
  const timingStagingPath = path.join(
    evidenceRoot,
    `timing.json.${process.pid}.staging`,
  );
  const writeTimingFile = async () => {
    const payload = `${JSON.stringify(
      {
        version: 1,
        model: resolvedModel,
        categories: runTiming.summary(),
        entries: runTiming.entries(),
      },
      null,
      2,
    )}\n`;
    try {
      await fs.writeFile(timingStagingPath, payload);
      await fs.rename(timingStagingPath, timingJsonPath);
    } catch (error) {
      await fs.rm(timingStagingPath, { force: true }).catch(() => {});
      throw error;
    }
  };
  let timingWriteChain = Promise.resolve();
  const queueTimingWrite = () => {
    timingWriteChain = timingWriteChain
      .then(writeTimingFile)
      .catch((error) => {
        console.warn(
          `creative timing persist failed: ${error?.message || String(error)}`,
        );
      });
    return timingWriteChain;
  };
  const persistRunTiming = async () => {
    await timingWriteChain;
  };
  const recordRunTiming = (entry) => {
    runTiming.record(entry);
    void queueTimingWrite();
  };
  const requestedMode = mode === "promote" ? "promote" : "preview";
  const frozenCreativeSession = creativeSession
    ? validateCreativeSessionConfig(creativeSession, {
        creativeModel: resolvedModel,
      })
    : null;
  const candidateCount = await validateCandidateReasoningBindings(
    candidateRoot,
    frozenCreativeSession,
  );
  for (const entry of await fs.readdir(candidateRoot).catch(() => [])) {
    if (!/^candidate-[a-c]$/u.test(entry)) continue;
    const experiencePath = path.join(candidateRoot, entry, "Experience.jsx");
    const source = await fs.readFile(experiencePath, "utf8").catch(() => "");
    if (!source) continue;
    const repaired = repairDuplicateFooterLabels(source);
    if (repaired !== source) {
      await fs.writeFile(experiencePath, repaired);
      console.info(`creative_footer_label_repaired candidate=${entry}`);
    }
  }
  // Reference repairs and selected visual-gate repairs have independent
  // per-candidate limits. Reserve one round per candidate for excluding a
  // rejected repair, plus the single best-state restore and final evaluation,
  // so the orchestration cap cannot expire before those bounded budgets do.
  let finalRoundContext = null;
  const maxRounds = Math.max(
    1,
    candidateCount * (cycleLimit + MAX_GATE_REPAIRS + 1) + 2,
  );
  const humanFindings = Array.isArray(requestedFindings)
    ? requestedFindings.filter(Boolean)
    : [];
  const humanFeedback = humanFindings
    .map((finding) =>
      typeof finding === "string"
        ? finding
        : finding?.message || finding?.evidence || "",
    )
    .filter(Boolean)
    .join("\n\n")
    .trim();
  if (humanFindings.length > 0 && !humanFeedback)
    throw new Error("Human feedback must contain non-empty request text.");
  let humanRepairPending = humanFindings.length > 0;
  let verifiedHumanFeedback = null;
  const excludedCandidateIds = new Set();
  // Candidates whose repair budget is exhausted stay renderable: they keep
  // contributing evidence and diversity comparisons (dropping them collapsed
  // diversity evidence entirely), while repair targeting skips them. Only
  // candidates whose evidence cannot render are excluded from the bakeoff.
  const repairBlockedCandidateIds = new Set();
  // Contract rejections and provider outages block repairs with a cooldown
  // instead of forever: the candidate closest to qualifying must keep getting
  // chances, and the rejected attempt's reason travels into the next attempt
  // as explicit context. Two rejection cycles are allowed before the block is
  // permanent; provider outages never consume cycles because they are not the
  // candidate's fault.
  const repairBlockedRounds = new Map();
  const rejectionCycles = new Map();
  const rejectionContext = new Map();
  const REPAIR_BLOCK_COOLDOWN_ROUNDS = 2;
  const REPAIR_REJECTION_CYCLES_ALLOWED = 2;
  const isRepairBlockedAt = (candidateId, atRound) => {
    if (!repairBlockedCandidateIds.has(candidateId)) return false;
    if (
      (rejectionCycles.get(candidateId) || 0) >=
      REPAIR_REJECTION_CYCLES_ALLOWED
    )
      return true;
    const blockedAt = repairBlockedRounds.get(candidateId);
    return (
      !Number.isFinite(blockedAt) ||
      atRound - blockedAt < REPAIR_BLOCK_COOLDOWN_ROUNDS
    );
  };
  /** @type {Record<string, string>} */
  const rejectedCandidates = {};
  if (!providerBudget) {
    await fs.rm(evidenceRoot, { recursive: true, force: true });
    await fs.mkdir(evidenceRoot, { recursive: true });
  }

  async function repair(
    candidateId,
    findings,
    reason,
    round,
    screenshotsDir,
    candidateDirectory,
    report,
    {
      gate = false,
      interactionEvidence = reportCandidate(report, candidateId)?.interactionEvidence,
    } = {},
  ) {
    const applied = cycleUse.get(candidateId) || 0;
    const gateApplied = gateUse.get(candidateId) || 0;
    const appliedSoFar = gate ? gateApplied : applied;
    const appliedLimit = gate ? MAX_GATE_REPAIRS : cycleLimit;
    if (appliedSoFar >= appliedLimit) return { status: "exhausted" };
    const rejections = rejectionUse.get(candidateId) || 0;
    if (
      rejections >= cycleLimit &&
      (rejectionCycles.get(candidateId) || 0) > 0
    ) {
      // First repair call of a new rejection cycle after the cooldown: grant
      // a fresh contract-retry burst instead of insta-exhausting on the first
      // rejection.
      rejectionUse.set(candidateId, 0);
    }
    const candidateDir = resolveCandidateDirectory(
      candidateRoot,
      candidateDirectory,
    );
    const seenDeterministicRepairs =
      deterministicRepairKeys.get(candidateId) || new Set();
    deterministicRepairKeys.set(candidateId, seenDeterministicRepairs);
    const deterministicFocus = await applyDeterministicMediaFocusOverlay({
      candidateDir,
      findings,
      seenKeys: seenDeterministicRepairs,
    });
    const deterministicHero = await applyDeterministicHeroOverlay({
      candidateDir,
      findings,
      seenKeys: seenDeterministicRepairs,
    });
    if (deterministicFocus.applied || deterministicHero.applied) {
      const status = [
        deterministicFocus.applied && "deterministic-media-focus",
        deterministicHero.applied && "deterministic-hero-overlay",
      ]
        .filter(Boolean)
        .join("+");
      await persistRepairEvidence({
        outDir: evidenceRoot,
        round,
        candidateId,
        reason,
        findings,
        cyclesUsed: appliedSoFar,
        attempts: [{ cycle: 0, status }],
      });
      return {
        status: "repaired",
        attempts: [{ cycle: 0, status }],
      };
    }
    // Show Luna the real browser-scale desktop/mobile compositions first, then
    // the full page for section rhythm. Older evidence sets fall back to the
    // original full-page captures.
    const viewportScreenshots = ["desktop", "mobile"].map((viewport) =>
      path.join(screenshotsDir, `${candidateId}-${viewport}-viewport.png`),
    );
    const fullPageScreenshots = VIEWPORTS.map((viewport) =>
      path.join(screenshotsDir, `${candidateId}-${viewport}.png`),
    );
    const currentViewports =
      await collectAvailableScreenshots(viewportScreenshots);
    const comparisonScreenshots = await comparisonScreenshotsFor(
      report,
      candidateId,
      screenshotsDir,
    );
    const screenshots =
      currentViewports.length === viewportScreenshots.length
        ? comparisonScreenshots.length
          ? currentViewports
          : [...currentViewports, fullPageScreenshots[0]]
        : fullPageScreenshots;
    // A build failure can legitimately leave an ENOENT screenshot, but
    // permissions and I/O errors must fail closed instead of weakening evidence.
    const availableScreenshots = await collectAvailableScreenshots(screenshots);
    let activeFindings = findings;
    const attempts = [];
    for (;;) {
      try {
        const repairCallStartedAt = Date.now();
        try {
          await observe("repair_candidate", { candidateId, round }, () =>
            repairCandidateImpl({
              candidateDir,
              candidateId,
              findings: activeFindings,
              screenshots: availableScreenshots,
              interactionEvidence,
              comparisonScreenshots,
              model: resolvedModel,
              creativeSession: frozenCreativeSession,
              cycle: appliedSoFar + 1,
              maxCycles: appliedLimit,
              ...(providerBudget ? { automaticSpanRepair: true, fetchImpl: providerBudget.forCandidate(candidateId) } : {}),
              onUsage: (record) => repairUsage.push(record),
              activity: activity?.withContext(forRound(round, candidateId)),
            }),
          );
          recordRunTiming({
            category: "repair",
            name: candidateId,
            startedAt: repairCallStartedAt,
            durationMs: Date.now() - repairCallStartedAt,
            details: { round, reason, gate: Boolean(gate) },
          });
        } catch (error) {
          recordRunTiming({
            category: "repair",
            name: candidateId,
            startedAt: repairCallStartedAt,
            durationMs: Date.now() - repairCallStartedAt,
            status: "error",
            details: {
              round,
              reason,
              gate: Boolean(gate),
              error: String(error?.message || error).slice(0, 300),
            },
          });
          throw error;
        }
        await persistRepairUsage();
        if (gate) gateUse.set(candidateId, appliedSoFar + 1);
        else cycleUse.set(candidateId, appliedSoFar + 1);
        if (providerBudget) await fs.writeFile(path.join(evidenceRoot, "qa-provider-calls.json"), JSON.stringify(providerBudget.snapshot(), null, 2) + "\n");
        await persistRepairEvidence({
          outDir: evidenceRoot,
          round,
          candidateId,
          reason,
          findings: activeFindings,
          cyclesUsed: appliedSoFar + 1,
          attempts,
        });
        const attemptCount = (repairAttemptCounts.get(candidateId) || 0) + 1;
        repairAttemptCounts.set(candidateId, attemptCount);
        repairBaselines.set(candidateId, {
          signature: blockingFindingsSignature(activeFindings),
          attempt: attemptCount,
        });
        return { status: "repaired", attempts };
      } catch (error) {
        await persistPrivateRepairRejection({ outDir: evidenceRoot, round, candidateId,
          attempt: rejections + attempts.length + 1, error });
        await persistRepairUsage();
        if (providerBudget) {
          await fs.writeFile(path.join(evidenceRoot, "qa-provider-calls.json"), JSON.stringify(providerBudget.snapshot(), null, 2) + "\n");
          throw error;
        }
        const mayRetryRepairOutputRejection =
          requestedMode === "preview" &&
          !humanFeedback &&
          error?.code === "CREATIVE_REPAIR_OUTPUT_REJECTED";
        // Provider billing or outage failures are not candidate defects: the
        // run stays alive by blocking further repair attempts for this
        // candidate (its evidence still feeds diversity) and letting the loop
        // reach its terminal paths, where a hard-clean sibling can still
        // deliver.
        const repairProviderUnavailable =
          /OpenRouter creative repair failed \((?:40[0-9]|42[0-9]|5\d\d)\)\.?/u.test(
            error?.message || "",
          ) ||
          error?.code === "CREATIVE_GO_INCOMPLETE" ||
          /OpenCode Go (?:incomplete|error|quota)/iu.test(error?.message || "") ||
          error?.status === 402 ||
          error?.status === 429;
        if (repairProviderUnavailable) {
          const message =
            "Creative repair provider unavailable (billing or outage).";
          repairBlockedCandidateIds.add(candidateId);
          repairBlockedRounds.set(candidateId, round);
          // Billing/quota exhaustion is permanent for the run; transient
          // transport failures only cool down so the candidate can be
          // retried when the provider recovers.
          const permanent =
            /quota|billing|402/iu.test(String(error?.message || "")) ||
            /quota|billing/iu.test(String(error?.providerStatus || ""));
          rejectionCycles.set(
            candidateId,
            permanent
              ? REPAIR_REJECTION_CYCLES_ALLOWED
              : (rejectionCycles.get(candidateId) || 0) + 1,
          );
          rejectionContext.set(candidateId, message);
          rejectedCandidates[candidateId] = message;
          attempts.push({
            cycle: attempts.length + 1,
            status: "blocked",
            error: String(error?.message || error),
          });
          await persistRepairEvidence({
            outDir: evidenceRoot,
            round,
            candidateId,
            reason,
            findings: activeFindings,
            cyclesUsed: appliedSoFar,
            status: "blocked",
            error: String(error?.message || error),
            attempts,
          }).catch(() => {});
          return { status: "rejected", error: message, attempts };
        }
        if (!mayRetryRepairOutputRejection) throw error;

        const message = safeRepairRejectionMessage(error);
        const rejectionCount = rejections + attempts.length + 1;
        rejectionUse.set(candidateId, rejectionCount);
        const contractRetriesExhausted = rejectionCount >= cycleLimit;
        attempts.push({
          cycle: attempts.length + 1,
          status: contractRetriesExhausted ? "rejected" : "retrying",
          error: message,
        });
        if (contractRetriesExhausted) {
          repairBlockedCandidateIds.add(candidateId);
          repairBlockedRounds.set(candidateId, round);
          rejectionContext.set(candidateId, message);
          rejectionCycles.set(
            candidateId,
            (rejectionCycles.get(candidateId) || 0) + 1,
          );
          // The next attempt carries different instructions, so the
          // unchanged-blockers stagnation guard must not veto it.
          stagnatedCandidateIds.delete(candidateId);
          rejectedCandidates[candidateId] = message;
          await persistRepairEvidence({
            outDir: evidenceRoot,
            round,
            candidateId,
            reason,
            findings: activeFindings,
            cyclesUsed: appliedSoFar,
            status: "rejected",
            error: message,
            attempts,
          });
          return { status: "rejected", error: message, attempts };
        }

        activeFindings = [
          ...activeFindings,
          {
            category: "repair-output-rejected",
            severity: "major",
            message:
              "The previous repair output did not satisfy the bounded repair contract or deterministic source validation.",
            evidence: message,
            recommendation:
              "Return a non-empty, bounded repair that fixes the reported output or source-validation issue. Preserve sealed content bindings, the contact-bound early-conversion anchor, required Reference DNA markers, and verified content. Do not remove required semantics or weaken safety checks to make validation pass.",
          },
        ];
      }
    }
  }

  async function rememberBestState(report, round) {
    for (const candidate of report?.candidates || []) {
      const state = repairState(report, candidate);
      // Only states judged by the rendered measurements are comparable as
      // repair baselines. The candidate is failing in this branch, so even a
      // state at the overall bar can still be the best available baseline.
      if (
        !Number.isFinite(
          Number(candidate?.renderedReferenceFidelity?.audit?.overallScore),
        )
      )
        continue;
      const existing = bestState.get(candidate.candidateId);
      if (!isBetterState(state, existing)) continue;
      const directory = resolveCandidateDirectory(
        candidateRoot,
        candidate.directory,
      );
      const snapshotDir = path.join(
        evidenceRoot,
        "best",
        candidate.candidateId,
      );
      await fs.rm(snapshotDir, { recursive: true, force: true });
      await fs.cp(directory, snapshotDir, { recursive: true });
      bestState.set(candidate.candidateId, {
        ...state,
        candidate: structuredClone(candidate),
        directory: candidate.directory,
        snapshotDir,
        screenshotsDir: path.join(
          evidenceRoot,
          `round-${String(round).padStart(2, "0")}`,
          "screenshots",
        ),
        findings: candidateFindings(candidate),
        interactionEvidence: candidate.interactionEvidence,
      });
    }
  }

  async function restoreBestState(candidateId) {
    const best = bestState.get(candidateId);
    if (!best) return false;
    const target = resolveCandidateDirectory(candidateRoot, best.directory);
    await fs.rm(target, { recursive: true, force: true });
    await fs.cp(best.snapshotDir, target, { recursive: true });
    return true;
  }

  async function restoreBetterStates(report) {
    let restored = false;
    for (const candidate of report?.candidates || []) {
      const best = bestState.get(candidate.candidateId);
      if (
        best &&
        isBetterState(best, repairState(report, candidate)) &&
        (await restoreBestState(candidate.candidateId))
      )
        restored = true;
    }
    return restored;
  }

  function reportForBestStates(report) {
    return {
      ...report,
      candidates: (report?.candidates || []).map((candidate) => {
        const best = bestState.get(candidate.candidateId);
        return best?.candidate ? structuredClone(best.candidate) : candidate;
      }),
    };
  }

  function combinedRepairCycles() {
    const combined = new Map(cycleUse);
    for (const [candidateId, count] of gateUse)
      combined.set(candidateId, (combined.get(candidateId) || 0) + count);
    return Object.fromEntries(combined);
  }


  // Near-miss preview delivery (approved 2026-10-16): when the strict
  // promotion conjunction cannot be met, deliver a bounded preview with open
  // findings instead of failing the whole run. Hard deterministic gates and
  // critical findings still block. Production promotion (mode "promote") never
  // takes this path, and CREATIVE_NEAR_MISS_PREVIEW=false disables it.
  const nearMissPreviewEnabled =
    String(process.env.CREATIVE_NEAR_MISS_PREVIEW ?? "true").trim() !== "false";
  const describeGateFinding = (finding) =>
    `${finding?.severity || "major"} ${finding?.category || "gate"}: ${String(
      finding?.evidence || finding?.recommendation || "",
    )
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 180)}`;

  async function attemptNearMissPreview({
    round,
    roundLabel,
    report,
    roundDir,
    screenshotsDir,
    screenshotsFor = null,
  }) {
    if (requestedMode !== "preview") return null;
    if (!nearMissPreviewEnabled) return null;
    if (humanFeedback) return null;
    const startedAt = Date.now();
    const assessments = (report.candidates || [])
      .map((candidate) => ({
        candidate,
        assessment: nearMissAssessment(candidate, {
          allowContrastWarnings: true,
          allowPreviewLayoutWarnings: true,
          dimensionFloor: 0,
        }),
      }))
      .filter((entry) => entry.assessment.eligible);
    if (!assessments.length) return null;
    assessments.sort(
      (left, right) =>
        right.assessment.overall - left.assessment.overall ||
        left.assessment.openFindings.length -
          right.assessment.openFindings.length ||
        left.candidate.candidateId.localeCompare(right.candidate.candidateId),
    );
    const { candidate: picked, assessment } = assessments[0];
    const candidateId = picked.candidateId;
    const gateConfigPath = await writeVisualGateConfig({
      siteDir: root,
      roundDir,
      selected: picked,
      selectionMode: "creative-near-miss",
    });
    const gateScreenshots = path.join(roundDir, "near-miss-gate-screenshots");
    const sourceScreenshots = screenshotsFor?.(candidateId) || screenshotsDir;
    await copySelectedScreenshots({
      screenshotsDir: sourceScreenshots,
      candidateId,
      targetDir: gateScreenshots,
    });
    const gateReportPath = path.join(roundDir, "near-miss-visual-gate.json");
    let visualGate = null;
    try {
      visualGate = await observe(
        "visual_quality_gate",
        { candidateId, round },
        () => runVisualGateImpl({
          siteDir: root,
          screenshotsDir: gateScreenshots,
          reportPath: gateReportPath,
          candidateId,
          round,
          configPath: gateConfigPath,
          ...(visualGateScript ? { visualGateScript } : {}),
        }),
        (result) => ({ outcome: result?.audit?.verdict || null }),
      );
    } catch (error) {
      console.warn(
        `near-miss visual gate could not run: ${error?.message || error}`,
      );
      return null;
    }
    const gateAudit = visualGate?.audit || {};
    let gateConfig = null;
    try {
      gateConfig = JSON.parse(await fs.readFile(gateConfigPath, "utf8"));
    } catch {}
    const testOnly = Boolean(gateConfig?.pipelineTest || gateConfig?.demoNotice);
    const hasConfiguredPhone = Boolean(gateConfig?.business?.phone);
    const configuredEmail = String(gateConfig?.business?.email || "")
      .trim()
      .toLowerCase();
    const expectedTestNotice = (finding) => {
      if (!testOnly) return false;
      const evidence = String(finding?.evidence || finding?.message || "");
      return (
        /developer preview|submissions are disabled|production-ready|does not confirm/iu.test(
          evidence,
        ) ||
        (hasConfiguredPhone && /placeholdered/iu.test(evidence))
      );
    };
    const expectedVerifiedEmail = (finding) => {
      if (!configuredEmail) return false;
      if (String(finding?.category || "") !== "content-integrity") return false;
      const evidence = String(finding?.evidence || finding?.message || "").toLowerCase();
      return (
        evidence.includes(configuredEmail) &&
        /not in manifest|missing from manifest|absent from manifest|not listed in|not present in/iu.test(
          evidence,
        )
      );
    };
    const ignoredGateFinding = (finding) =>
      expectedTestNotice(finding) || expectedVerifiedEmail(finding);
    // A near-miss preview may carry design-fidelity observations, never a
    // critical finding or a major content-integrity or accessibility defect.
    // A block verdict with only open findings is still a warned preview.
    const substantiveGateFindings = (gateAudit.findings || []).filter(
      (finding) => !ignoredGateFinding(finding),
    );
    const gateHard = substantiveGateFindings.filter(
      (finding) => classifyJudgeFinding(finding) !== "open",
    );
    if (
      visualGate?.status === "error" ||
      !["pass", "revise", "block"].includes(gateAudit.verdict) ||
      gateHard.length
    )
      return null;
    const openFindings = [
      ...assessment.openFindings,
      ...gateFindings(visualGate)
        .filter((finding) => !ignoredGateFinding(finding))
        .map(describeGateFinding),
    ]
      .filter(Boolean)
      .slice(0, 80);
    const pickedDirectory = resolveCandidateDirectory(
      candidateRoot,
      picked.directory,
    );
    try {
      await promoteImpl({
        siteDir: root,
        candidateDir: pickedDirectory,
        visualScore: picked.visualScore,
        distinctivenessScore: picked.distinctivenessScore,
        selectionMode: "creative-near-miss",
        preview: true,
      });
    } catch (error) {
      console.warn(
        `near-miss promotion failed: ${error?.message || error}`,
      );
      return null;
    }
    // Final evidence copy; downstream selection prefers this candidate.
    const finalDir = path.join(evidenceRoot, "final");
    await fs.rm(finalDir, { recursive: true, force: true });
    await fs.mkdir(finalDir, { recursive: true });
    const finalReport = structuredClone(report);
    finalReport.selectedCandidateId = candidateId;
    finalReport.nearMissSelection = true;
    await fs.writeFile(
      path.join(finalDir, "creative-bakeoff.json"),
      `${JSON.stringify(finalReport, null, 2)}\n`,
    );
    // The gate process normally writes its report; injected gates may not.
    await fs
      .copyFile(gateReportPath, path.join(finalDir, "visual-gate.json"))
      .catch(() => {});
    const finalScreenshots = path.join(finalDir, "screenshots");
    await fs.mkdir(finalScreenshots, { recursive: true });
    for (const viewport of VIEWPORTS)
      await fs.copyFile(
        path.join(sourceScreenshots, `${candidateId}-${viewport}.png`),
        path.join(finalScreenshots, `${candidateId}-${viewport}.png`),
      );
    const summary = {
      version: 1,
      status: "previewed-with-open-findings",
      mode: requestedMode,
      model: resolvedModel,
      selectedCandidateId: candidateId,
      promotionReady: false,
      visualGatePass: gatePass(visualGate),
      nearMiss: {
        candidateId,
        overall: assessment.overall,
        bars: NEAR_MISS_PREVIEW_DEFAULTS,
        gateVerdict: gateAudit.verdict || null,
        openFindings,
      },
      repairCycles: combinedRepairCycles(),
      rejectedCandidates,
      repairBlockedCandidates: [...repairBlockedCandidateIds].sort(),
      stagnatedCandidates: [...stagnatedCandidateIds].sort(),
      history,
      final: {
        bakeoffReport: path.join(finalDir, "creative-bakeoff.json"),
        visualGateReport: path.join(finalDir, "visual-gate.json"),
        screenshotsDir: finalScreenshots,
      },
    };
    await fs.writeFile(
      path.join(evidenceRoot, "summary.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
    recordRunTiming({
      category: "near-miss",
      name: roundLabel,
      startedAt,
      durationMs: Date.now() - startedAt,
      details: { candidateId, openFindings: openFindings.length },
    });
    console.log(
      JSON.stringify({
        creativeNearMiss: {
          candidateId,
          overall: assessment.overall,
          openFindings: openFindings.length,
          gateVerdict: gateAudit.verdict || null,
        },
      }),
    );
    return summary;
  }

  // One terminal path for budget exhaustion and the round cap. Restore the
  // best measured candidate state, then attempt a near-miss preview with the
  // screenshots that belong to that state. Never reach for a loop-scoped
  // record here; the last history entry owns the outcome.
  async function finalizeTerminalState({
    round,
    roundLabel,
    report,
    roundDir,
    screenshotsDir,
    reason,
    stagnationDetail = "",
  }) {
    await restoreBetterStates(report);
    const screenshotsFor = (candidateId) =>
      bestState.get(candidateId)?.screenshotsDir || screenshotsDir;
    const nearMissSummary = await attemptNearMissPreview({
      round,
      roundLabel,
      report: reportForBestStates(report),
      roundDir,
      screenshotsDir,
      screenshotsFor,
    });
    if (nearMissSummary) {
      const entry = history[history.length - 1];
      if (entry)
        entry.nearMiss = {
          candidateId: nearMissSummary.nearMiss.candidateId,
          openFindings: nearMissSummary.nearMiss.openFindings.length,
        };
      await persistRunTiming();
      logTimingSummary("creative-repair", { categories: runTiming.summary() });
      return nearMissSummary;
    }
    await persistRunTiming();
    logTimingSummary("creative-repair", { categories: runTiming.summary() });
    throw new Error(
      reason === "budget"
        ? `No authored creative candidate passed and the ${cycleLimit}-cycle repair budget is exhausted.${stagnationDetail}`
        : `Rendered creative repair exceeded its bounded orchestration rounds (${maxRounds}).`,
    );
  }

  const attemptedEarlyNearMissKeys = new Set();
  for (let round = 0; round < maxRounds; round += 1) {
    const roundLabel = `round-${String(round).padStart(2, "0")}`;
    const roundDir = path.join(evidenceRoot, roundLabel);
    const screenshotsDir = path.join(roundDir, "screenshots");
    const reportPath = path.join(roundDir, "creative-bakeoff.json");
    await fs.mkdir(roundDir, { recursive: true });
    let report;
    const bakeoffStartedAt = Date.now();
    try {
      report = await observe("render_candidates", { round }, () =>
        runBakeoffImpl({
          siteDir: root,
          candidatesDir: candidateRoot,
          reportPath,
          screenshotsDir,
          preview: true,
          promote: false,
          deferPromotion: true,
          activity: activity?.withContext(forRound(round)),
          requireDiversity,
          allowContrastRepair: !humanFeedback,
          excludedCandidateIds: [...excludedCandidateIds].sort(),
          unselectableCandidateIds: [...repairBlockedCandidateIds]
            .filter((candidateId) => isRepairBlockedAt(candidateId, round))
            .sort(),
          ...(reuseEvidenceEnabled
            ? { evidenceCacheDir: path.join(evidenceRoot, "evidence-cache") }
            : {}),
        }),
      );
      finalRoundContext = { round, roundLabel, report, roundDir, screenshotsDir };
      await uploadLiveCandidatePreview({ report, screenshotsDir }).catch(
        () => {},
      );
      recordRunTiming({
        category: "bakeoff",
        name: roundLabel,
        startedAt: bakeoffStartedAt,
        durationMs: Date.now() - bakeoffStartedAt,
        details: {
          selectedCandidateId: report?.selectedCandidateId || null,
          reusedCandidates: report?.timings?.reuse?.reusedRender ?? null,
          candidates: (report?.candidates || []).map((candidate) => ({
            candidateId: candidate.candidateId,
            totalMs: candidate.timings?.totalMs ?? null,
            reused: candidate.timings?.reused === true,
          })),
        },
      });
    } catch (error) {
      recordRunTiming({
        category: "bakeoff",
        name: roundLabel,
        startedAt: bakeoffStartedAt,
        durationMs: Date.now() - bakeoffStartedAt,
        status: "error",
        details: { error: String(error?.message || error).slice(0, 300) },
      });
      const isExhaustedPreview =
        requestedMode === "preview" &&
        /No creative candidates remain after exclusions:/u.test(
          String(error?.message || error),
        );
      const rejectionDetails = Object.entries(rejectedCandidates)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([candidateId, message]) => `- ${candidateId}: ${message}`)
        .join("\n");
      if (!isExhaustedPreview || !rejectionDetails) throw error;
      throw new Error(
        `${error.message}\nRejected candidate details:\n${rejectionDetails}`,
        { cause: error },
      );
    }
    const record = {
      round,
      selectedCandidateId: report.selectedCandidateId,
      promotionReady: Boolean(report.promotionReady),
      visualDiversityPass: Boolean(report.visualDiversity?.pass),
      previewDiversityPass:
        report.previewDiversity?.pass === undefined
          ? null
          : Boolean(report.previewDiversity.pass),
      previewDiversityStrategy: report.previewDiversity?.strategy || null,
      repairs: [],
      rejectedCandidates: [],
    };
    history.push(record);
    await rememberBestState(report, round);

    // The owner chose delivery over in-loop design polish. When a candidate
    // already clears every hard gate and the near-miss floor, deliver the
    // bounded preview now instead of spending repair cycles on design fidelity
    // that a local design agent can address after delivery.
    const earlyNearMissKey =
      candidateCount === 1 && report.candidates?.[0]
        ? `${report.candidates[0].candidateId}:${report.candidates[0].sourceDigest || ""}:${cycleUse.get(report.candidates[0].candidateId) || 0}`
        : "";
    if (
      candidateCount === 1 &&
      requestedMode === "preview" &&
      !humanFeedback &&
      nearMissPreviewEnabled &&
      !report.selectedCandidateId &&
      (!earlyNearMissKey || !attemptedEarlyNearMissKeys.has(earlyNearMissKey))
    ) {
      if (earlyNearMissKey) attemptedEarlyNearMissKeys.add(earlyNearMissKey);
      const earlyNearMiss = await attemptNearMissPreview({
        round,
        roundLabel,
        report,
        roundDir,
        screenshotsDir,
      });
      if (earlyNearMiss) {
        record.nearMiss = {
          candidateId: earlyNearMiss.nearMiss.candidateId,
          openFindings: earlyNearMiss.nearMiss.openFindings.length,
        };
        await persistRunTiming();
        logTimingSummary("creative-repair", {
          categories: runTiming.summary(),
        });
        return earlyNearMiss;
      }
    }

    if (humanRepairPending && (report.candidates || []).length !== 1)
      throw new Error(
        "Human creative feedback requires an isolated selected candidate.",
      );

    if (!report.selectedCandidateId) {
      const candidates = (report.candidates || []).filter(candidateNeedsRepair);
      const previewDiversity =
        requestedMode === "preview" ? previewDiversityEvidence(report) : null;
      // Assess whether the previous repair for each failing candidate changed
      // its blocking set. A candidate whose blockers are unchanged will not
      // receive another equivalent repair.
      const assessmentDiversity =
        previewDiversity?.pass === false
          ? previewDiversity
          : report.visualDiversity;
      for (const candidate of candidates) {
        const diversityLine = candidateDiversityFinding(
          report,
          candidate.candidateId,
          assessmentDiversity,
        );
        assessRepairProgress(candidate.candidateId, [
          ...candidateFindings(candidate),
          ...(diversityLine ? [diversityLine] : []),
        ]);
      }
      if (stagnatedCandidateIds.size)
        record.stagnatedCandidates = [...stagnatedCandidateIds].sort();
      const previewDiversityTargets =
        previewDiversity?.pass === false
          ? diversityRepairTargets(report, previewDiversity)
          : [];
      const canRepair = (candidateId) =>
        (cycleUse.get(candidateId) || 0) < cycleLimit &&
        !isRepairBlockedAt(candidateId, round) &&
        !excludedCandidateIds.has(candidateId) &&
        !stagnatedCandidateIds.has(candidateId);
      const repairCandidates = candidates
        .filter((candidate) => canRepair(candidate.candidateId))
        .map((candidate) => ({
          candidateId: candidate.candidateId,
          directory: candidate.directory,
          candidate,
          finding: null,
        }));
      const repairTargets = repairCandidates.length
        ? repairCandidates
        : previewDiversityTargets
            .filter((target) => canRepair(target.candidateId))
            .map((target) => ({
              ...target,
              candidate: reportCandidate(report, target.candidateId),
              directory: reportCandidate(report, target.candidateId)?.directory,
            }))
            .filter((target) => target.candidate);
      const target = closestToPassingFirst(report, repairTargets)[0];
      if (!target) {
        if (
          requestedMode === "promote" &&
          report.visualDiversity?.source === "incomplete-rendered-evidence"
        )
          throw new Error(incompleteDiversityFailure(report));
        // A candidate whose rejection cooldown is still pending becomes
        // eligible again in one or two rounds; an extra round is cheaper than
        // giving up while a near-clean candidate still has retries left.
        const coolingDown = (report.candidates || []).some(
          (candidate) =>
            isRepairBlockedAt(candidate.candidateId, round) &&
            (rejectionCycles.get(candidate.candidateId) || 0) <
              REPAIR_REJECTION_CYCLES_ALLOWED &&
            !excludedCandidateIds.has(candidate.candidateId),
        );
        if (coolingDown && round + 1 < maxRounds) continue;
        // No candidate has repair budget left. Restore the best measured state
        // and re-evaluate it once before declaring the budget exhausted.
        if ((await restoreBetterStates(report)) && !restoredFinalState) {
          restoredFinalState = true;
          continue;
        }
        const stagnationDetail = stagnatedCandidateIds.size
          ? ` Stagnation guard: blockers did not change across ${MAX_STAGNANT_REPAIRS} consecutive repairs for ${[...stagnatedCandidateIds].sort().join(", ")}.`
          : "";
        return await finalizeTerminalState({
          round,
          roundLabel,
          report,
          roundDir,
          screenshotsDir,
          reason: "budget",
          stagnationDetail,
        });
      }

      const best = target.finding ? null : bestState.get(target.candidateId);
      const regressed =
        best && isBetterState(best, repairState(report, target.candidate));
      if (regressed) await restoreBestState(target.candidateId);
      const diversity =
        previewDiversity?.pass === false
          ? previewDiversity
          : report.visualDiversity;
      const diversityFinding = candidateDiversityFinding(
        report,
        target.candidateId,
        diversity,
      );
      const findings = target.finding
        ? [target.finding]
        : [
            ...(regressed
              ? best.findings
              : candidateFindings(target.candidate)),
            ...(diversityFinding ? [diversityFinding] : []),
            ...(humanRepairPending ? humanFindings : []),
            ...(rejectionContext.has(target.candidateId)
              ? [
                  {
                    category: "repair-output-rejected",
                    severity: "major",
                    message:
                      "A previous repair attempt for this candidate was rejected; the new attempt must be a valid, source-changing edit.",
                    evidence: rejectionContext.get(target.candidateId),
                    recommendation:
                      "Return a minimal edit that actually changes the candidate source and satisfies the bounded repair contract. Do not repeat the rejected approach; address the highest-impact blocking failure first.",
                  },
                ]
              : []),
          ];
      const repaired = await repair(
        target.candidateId,
        findings.length
          ? findings
          : ["Candidate did not pass rendered preview gates."],
        target.finding
          ? "rendered-diversity-preview"
          : humanRepairPending
            ? "human-review-feedback"
            : "candidate-render-failure",
        round,
        regressed ? best.screenshotsDir : screenshotsDir,
        target.directory,
        report,
        {
          interactionEvidence: regressed
            ? best.interactionEvidence
            : target.candidate.interactionEvidence,
        },
      );
      if (repaired.status === "repaired") {
        record.repairs.push(target.candidateId);
        rejectionContext.delete(target.candidateId);
        if (humanRepairPending) humanRepairPending = false;
      } else if (repaired.status === "rejected") {
        record.rejectedCandidates.push(target.candidateId);
      } else {
        throw new Error(
          `No authored creative candidate passed and the ${cycleLimit}-cycle repair budget is exhausted.`,
        );
      }
      continue;
    }

    const selectedId = report.selectedCandidateId;
    const selected = reportCandidate(report, selectedId);
    if (!selected)
      throw new Error(
        `Selected candidate ${selectedId} is missing from the bakeoff report.`,
      );
    const selectedDirectory = resolveCandidateDirectory(
      candidateRoot,
      selected.directory,
    );

    if (humanRepairPending) {
      const repaired = await repair(
        selectedId,
        humanFindings,
        "human-review-feedback",
        round,
        screenshotsDir,
        selected.directory,
        report,
      );
      if (repaired.status !== "repaired")
        throw new Error(
          `Human feedback for ${selectedId} could not be applied within the ${cycleLimit}-cycle repair budget.`,
        );
      humanRepairPending = false;
      record.repairs.push(selectedId);
      record.humanFeedbackApplied = true;
      continue;
    }

    const gateConfigPath = await writeVisualGateConfig({
      siteDir: root,
      roundDir,
      selected,
      selectionMode:
        requestedMode === "promote" ? "creative-bakeoff" : "creative-preview",
    });
    const gateScreenshots = path.join(roundDir, "selected-gate-screenshots");
    await copySelectedScreenshots({
      screenshotsDir,
      candidateId: selectedId,
      targetDir: gateScreenshots,
    });
    const gateReportPath = path.join(roundDir, "visual-gate.json");
    const gateStartedAt = Date.now();
    let visualGate;
    try {
      visualGate = await observe(
        "visual_quality_gate",
        { candidateId: selectedId, round },
        () => runVisualGateImpl({
          siteDir: root,
          screenshotsDir: gateScreenshots,
          reportPath: gateReportPath,
          candidateId: selectedId,
          round,
          configPath: gateConfigPath,
          ...(visualGateScript ? { visualGateScript } : {}),
        }),
        (result) => ({ outcome: result?.audit?.verdict || null }),
      );
    } catch (error) {
      recordRunTiming({
        category: "gate",
        name: roundLabel,
        startedAt: gateStartedAt,
        durationMs: Date.now() - gateStartedAt,
        status: "error",
        details: { error: String(error?.message || error).slice(0, 300) },
      });
      throw error;
    }
    recordRunTiming({
      category: "gate",
      name: roundLabel,
      startedAt: gateStartedAt,
      durationMs: Date.now() - gateStartedAt,
      details: { verdict: visualGate?.audit?.verdict || null },
    });
    record.visualGateVerdict = visualGate.audit?.verdict || "error";

    if (!gatePass(visualGate)) {
      if (isRepairBlockedAt(selectedId, round)) {
        // The selected candidate's repair contract was already rejected and
        // it cannot be excluded without collapsing the candidate pool for
        // diversity evidence. Before failing, deliver a bounded near-miss
        // preview when any candidate qualifies; otherwise stop with an
        // explicit blocked failure instead of repeating rejected repairs.
        const nearMissSummary = await attemptNearMissPreview({
          round,
          roundLabel,
          report,
          roundDir,
          screenshotsDir,
        });
        if (nearMissSummary) {
          record.nearMiss = {
            candidateId: nearMissSummary.nearMiss.candidateId,
            openFindings: nearMissSummary.nearMiss.openFindings.length,
          };
          await persistRunTiming();
          logTimingSummary("creative-repair", {
            categories: runTiming.summary(),
          });
          return nearMissSummary;
        }
        await persistRunTiming();
        throw new Error(
          `Selected candidate ${selectedId} still fails rendered visual QA and its repair contract was already rejected; stopping instead of repeating equivalent work.`,
        );
      }
      const gateBlockers = [
        ...candidateFindings(reportCandidate(report, selectedId)),
        ...(candidateDiversityFinding(report, selectedId)
          ? [candidateDiversityFinding(report, selectedId)]
          : []),
        ...gateFindings(visualGate),
      ];
      if (assessRepairProgress(selectedId, gateBlockers)) {
        record.stagnatedCandidates = [...stagnatedCandidateIds].sort();
        await persistRunTiming();
        throw new Error(
          `Selected candidate ${selectedId} still fails rendered visual QA and its blockers did not change across ${MAX_STAGNANT_REPAIRS} consecutive repairs; stopping instead of repeating equivalent work.`,
        );
      }
      const repaired = await repair(
        selectedId,
        gateBlockers,
        "selected-visual-gate",
        round,
        screenshotsDir,
        selected.directory,
        report,
        { gate: true },
      );
      if (repaired.status === "rejected") {
        record.rejectedCandidates.push(selectedId);
        continue;
      }
      if (repaired.status !== "repaired")
        throw new Error(
          `Selected candidate ${selectedId} still fails rendered visual QA after ${MAX_GATE_REPAIRS} gate repairs.`,
        );
      record.repairs.push(selectedId);
      continue;
    }

    if (humanFeedback) {
      const humanGateReportPath = path.join(
        roundDir,
        "human-revision-gate.json",
      );
      const humanGateStartedAt = Date.now();
      let humanGate;
      try {
        humanGate = await observe("human_revision_gate", { candidateId: selectedId, round }, () =>
          runHumanGateImpl({
            configPath: gateConfigPath,
            screenshotsDir: gateScreenshots,
            feedback: humanFeedback,
            reportPath: humanGateReportPath,
          }),
        );
      } catch (error) {
        recordRunTiming({
          category: "human-gate",
          name: roundLabel,
          startedAt: humanGateStartedAt,
          durationMs: Date.now() - humanGateStartedAt,
          status: "error",
          details: { error: String(error?.message || error).slice(0, 300) },
        });
        throw error;
      }
      recordRunTiming({
        category: "human-gate",
        name: roundLabel,
        startedAt: humanGateStartedAt,
        durationMs: Date.now() - humanGateStartedAt,
        details: { verdict: humanGate?.audit?.verdict || null },
      });
      record.humanRevisionVerdict = humanGate.audit?.verdict || "error";
      if (humanGate.audit?.verdict !== "pass") {
        const repaired = await repair(
          selectedId,
          [
            ...humanFindings,
            ...(candidateDiversityFinding(report, selectedId)
              ? [candidateDiversityFinding(report, selectedId)]
              : []),
            ...(humanGate.audit?.findings || []).map((finding) => ({
              category: finding.category,
              feedbackIndex: finding.feedbackIndex,
              message: finding.evidence,
              evidence: finding.evidence,
              recommendation: finding.recommendation,
            })),
          ],
          "human-revision-gate",
          round,
          screenshotsDir,
          selected.directory,
          report,
        );
        if (repaired.status !== "repaired")
          throw new Error(
            `Selected candidate ${selectedId} still does not satisfy the human review request after ${cycleLimit} repair cycles.`,
          );
        record.repairs.push(selectedId);
        continue;
      }
      const gateConfig = await readJson(gateConfigPath);
      const expectedItems = creativeFeedbackItems(gateConfig, humanFeedback);
      verifiedHumanFeedback = verifiedHumanFeedbackResults(
        humanGate.audit,
        expectedItems,
        selectedId,
      );
    }

    if (requestedMode === "promote" && !report.promotionReady) {
      if (
        report.visualDiversity?.source === "incomplete-rendered-evidence"
      )
        throw new Error(incompleteDiversityFailure(report));
      const targets = diversityRepairTargets(report);
      if (!targets.length) {
        const selectedCandidate = reportCandidate(report, selectedId);
        const findings = candidateFindings(selectedCandidate);
        targets.push({
          candidateId: selectedId,
          finding:
            findings.join("\n") ||
            "Production promotion is not ready. Preserve the assigned Reference DNA and repair the selected candidate's remaining promotion blockers.",
        });
      }
      const target = closestToPassingFirst(
        report,
        targets.filter(
          (item) =>
            (cycleUse.get(item.candidateId) || 0) < cycleLimit &&
            !isRepairBlockedAt(item.candidateId, round),
        ),
      )[0];
      if (!target)
        throw new Error(
          `Production promotion is not ready after the ${cycleLimit}-cycle per-candidate repair budget.`,
        );
      const repaired = await repair(
        target.candidateId,
        [target.finding],
        "rendered-diversity",
        round,
        screenshotsDir,
        reportCandidate(report, target.candidateId)?.directory,
        report,
      );
      if (repaired.status !== "repaired")
        throw new Error(
          `Production promotion is not ready after the ${cycleLimit}-cycle per-candidate repair budget.`,
        );
      record.repairs.push(target.candidateId);
      continue;
    }

    const finalDir = path.join(evidenceRoot, "final");
    await fs.rm(finalDir, { recursive: true, force: true });
    await fs.mkdir(finalDir, { recursive: true });
    await fs.copyFile(reportPath, path.join(finalDir, "creative-bakeoff.json"));
    await fs.copyFile(gateReportPath, path.join(finalDir, "visual-gate.json"));
    const finalScreenshots = path.join(finalDir, "screenshots");
    await fs.mkdir(finalScreenshots, { recursive: true });
    for (const viewport of VIEWPORTS)
      await fs.copyFile(
        path.join(screenshotsDir, `${selectedId}-${viewport}.png`),
        path.join(finalScreenshots, `${selectedId}-${viewport}.png`),
      );

    const gateHealthSamples = (await collectEvidenceSamples(evidenceRoot)).samples;
    const summary = {
      version: 1,
      status: "promotion-pending",
      mode: requestedMode,
      model: resolvedModel,
      creativeSession: frozenCreativeSession
        ? {
            sessionId: frozenCreativeSession.sessionId,
            reasoningEffort: frozenCreativeSession.reasoningEffort,
            recommendedEffort: frozenCreativeSession.recommendedEffort,
            mode: frozenCreativeSession.mode,
            reasoningPolicyVersion:
              frozenCreativeSession.reasoningPolicyVersion,
            selectorModelVersion: frozenCreativeSession.selectorModelVersion,
          }
        : null,
      selectedCandidateId: selectedId,
      promotionReady: Boolean(report.promotionReady),
      visualGatePass: true,
      humanRevisionPass: humanFeedback
        ? record.humanRevisionVerdict === "pass"
        : true,
      visualDiversityPass: Boolean(report.visualDiversity?.pass),
      previewDiversityPass:
        report.previewDiversity?.pass === undefined
          ? null
          : Boolean(report.previewDiversity.pass),
      previewDiversityStrategy: report.previewDiversity?.strategy || null,
      repairCycles: combinedRepairCycles(),
      rejectedCandidates,
      repairBlockedCandidates: [...repairBlockedCandidateIds].sort(),
      stagnatedCandidates: [...stagnatedCandidateIds].sort(),
      ...(gateHealthSamples.length
        ? { gateHealth: summarizeGateHealth(gateHealthSamples) }
        : {}),
      history,
      final: {
        bakeoffReport: path.join(finalDir, "creative-bakeoff.json"),
        visualGateReport: path.join(finalDir, "visual-gate.json"),
        screenshotsDir: finalScreenshots,
      },
    };
    await fs.writeFile(
      path.join(evidenceRoot, "summary.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );

    try {
      if (requestedMode === "promote") {
        await promoteImpl({
          siteDir: root,
          candidateDir: selectedDirectory,
          visualScore: selected.visualScore,
          distinctivenessScore: selected.distinctivenessScore,
          selectionMode: "creative-bakeoff",
        });
      } else {
        await promoteImpl({
          siteDir: root,
          candidateDir: selectedDirectory,
          visualScore: selected.visualScore,
          distinctivenessScore: selected.distinctivenessScore,
          selectionMode: "creative-preview",
          preserveSelectedManifest: Boolean(humanFeedback),
        });
      }
    } catch (error) {
      const failedSummary = {
        ...summary,
        status: "promotion-failed",
        promotionError: error?.message || String(error),
      };
      await fs.writeFile(
        path.join(evidenceRoot, "summary.json"),
        `${JSON.stringify(failedSummary, null, 2)}\n`,
      );
      throw error;
    }

    if (humanFeedback) {
      const liveConfigPath = path.join(root, "src/site.config.json");
      const liveConfig = JSON.parse(await fs.readFile(liveConfigPath, "utf8"));
      if (liveConfig.revisionReport) {
        liveConfig.revisionReport.creativeSourceRepairVerified = {
          pass: true,
          candidateId: selectedId,
          feedbackResults: verifiedHumanFeedback,
          repairCycles: combinedRepairCycles(),
        };
        await fs.writeFile(
          liveConfigPath,
          `${JSON.stringify(liveConfig, null, 2)}\n`,
        );
      }
    }

    const passedSummary = { ...summary, status: "passed" };
    await fs.writeFile(
      path.join(evidenceRoot, "summary.json"),
      `${JSON.stringify(passedSummary, null, 2)}\n`,
    );
    await persistRunTiming();
    logTimingSummary("creative-repair", { categories: runTiming.summary() });
    return { ...passedSummary, bakeoff: report, visualGate };
  }

  // The round cap is a terminal path like budget exhaustion. Restore the best
  // measured state and attempt the near-miss once, using the last history
  // entry rather than a loop-scoped record.
  if (finalRoundContext)
    return await finalizeTerminalState({
      ...finalRoundContext,
      reason: "rounds",
    });
  await persistRunTiming();
  logTimingSummary("creative-repair", { categories: runTiming.summary() });
  throw new Error(
    `Rendered creative repair exceeded its bounded orchestration rounds (${maxRounds}).`,
  );
}

async function main() {
  const args = cliArgs(process.argv);
  const sessionFile = String(args.session || "").trim();
  const creativeSession = sessionFile
    ? validateCreativeSessionConfig(await readJson(path.resolve(sessionFile)))
    : null;
  const feedbackFile = String(args["feedback-file"] || "").trim();
  const requestedFindings = feedbackFile
    ? [
        {
          category: "human-review-feedback",
          message: await fs.readFile(path.resolve(feedbackFile), "utf8"),
          evidence: "Explicit developer or client review request.",
          recommendation:
            "Refine the authored creative candidate to satisfy this review request while preserving sealed content, Reference DNA, accessibility, and runtime contracts.",
        },
      ]
    : [];
  const result = await runRenderedCreativeRepair({
    siteDir: args["site-dir"] || "templates/client-site",
    candidatesDir: args.candidates || ".launchloom/generated-experiences",
    outDir: args.out || ".launchloom/creative-repair",
    mode: args.mode || "preview",
    // Only an explicit --model flag is a real override. A session file is a
    // saved artifact and may be stale: it must never outrank the pinned
    // environment model, or a leftover gpt-6-luna session blocks the render.
    model: args.model,
    creativeSession,
    maxCycles: args["max-cycles"] || 2,
    qaRepairExperiment: args["qa-repair-experiment"] === "true",
    requireDiversity: args["require-diversity"] !== "false",
    requestedFindings,
    visualGateScript: args["visual-gate-script"],
  });
  console.log(
    JSON.stringify({
      creativeRepairStatus: result.status,
      selectedCandidateId: result.selectedCandidateId,
      promotionReady: result.promotionReady,
      visualGatePass: result.visualGatePass,
      reasoningEffort: creativeSession?.reasoningEffort || null,
      reasoningMode: creativeSession?.mode || null,
      repairCycles: result.repairCycles,
      rejectedCandidates: result.rejectedCandidates,
      nearMiss: result.nearMiss
        ? {
            candidateId: result.nearMiss.candidateId,
            overall: result.nearMiss.overall,
            openFindings: result.nearMiss.openFindings.length,
          }
        : null,
      summary: path.resolve(
        args["site-dir"] || "templates/client-site",
        args.out || ".launchloom/creative-repair",
        "summary.json",
      ),
    }),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
