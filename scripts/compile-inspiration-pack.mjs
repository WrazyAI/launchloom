import { publicGenerationIntake } from "../templates/client-site/src/lib/business-facts.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { normalizeBusinessKind } from "./business-kind.mjs";
import { inferBusinessFocusTerms } from "./business-focus.mjs";
import { launchesForBusinessKind } from "./launch-history.mjs";
import {
  buildInspirationPack,
  ReferenceShortageError,
} from "./inspiration-registry.mjs";

function parseArgs(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2)
    result[values[index].replace(/^--/u, "")] = values[index + 1];
  return result;
}

const STYLE_STOPWORDS = new Set([
  "and",
  "are",
  "all",
  "business",
  "but",
  "however",
  "facts",
  "for",
  "from",
  "into",
  "keep",
  "internal",
  "instead",
  "not",
  "the",
  "this",
  "that",
  "then",
  "use",
  "with",
  "your",
  "fictional",
  "canary",
  "only",
  "verified",
  "street",
  "address",
  "credentials",
  "reviews",
  "prices",
  "rather",
  "still",
  "guarantees",
  "response",
  "times",
  "named",
  "staff",
  "patient",
  "outcomes",
  "design",
  "direction",
]);

const STYLE_NEGATION =
  /\b(?:avoid|avoids|avoiding|no|not|never|without|do\s+not|don't|exclude|excluding|prohibit|prohibited)\b/iu;

function words(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .split(/\s+/u)
    .filter((word) => word.length > 2 && !STYLE_STOPWORDS.has(word));
}

function positiveStyleTerms(value) {
  const terms = new Set();
  // "Not only X but Y" is an additive construction, not a prohibition.
  // For actual prohibitions, keep positive cues before the negation and cues
  // explicitly reintroduced after a contrast marker ("avoid X, but keep Y").
  const normalized = String(value || "").replace(/\bnot\s+only\b/giu, "");
  for (const clause of normalized.split(/[.!?;\n]+/u)) {
    const negation = clause.search(STYLE_NEGATION);
    const positiveClauses = [negation < 0 ? clause : clause.slice(0, negation)];
    if (negation >= 0) {
      const tail = clause.slice(negation);
      const contrast = tail.match(
        /\b(?:but|however|instead|rather|yet|still)\b(?:\s+(?:keep|use|prefer|include|retain|choose))?/iu,
      );
      if (contrast?.index !== undefined) {
        positiveClauses.push(tail.slice(contrast.index + contrast[0].length));
      }
    }
    for (const positiveClause of positiveClauses) {
      for (const term of words(positiveClause)) terms.add(term);
    }
  }
  return [...terms].slice(0, 48);
}

function intakeFromMarkdown(value) {
  const match = String(value || "").match(/```json\s*([\s\S]*?)```/iu);
  if (!match) return {};
  try {
    return JSON.parse(match[1]);
  } catch {
    throw new Error("The intake contains an invalid JSON block.");
  }
}

async function intakeFromFile(file) {
  const value = await fs.readFile(file, "utf8");
  return path.extname(file).toLowerCase() === ".json"
    ? JSON.parse(value)
    : intakeFromMarkdown(value);
}

const args = parseArgs(process.argv.slice(2));
const selectionMode = args.selection || "strict";
if (!["strict", "allow-shortage", "skip"].includes(selectionMode))
  throw new Error("Invalid dossier selection mode.");
const authoringCandidateCount =
  args["candidate-count"] === undefined
    ? undefined
    : Number(args["candidate-count"]);
if (
  authoringCandidateCount !== undefined &&
  ![1, 2, 3].includes(authoringCandidateCount)
)
  throw new Error("Candidate count must be 1, 2, or 3.");
const rawReferenceDossierIds =
  args["reference-dossier-ids"] ??
  process.env.LAUNCHLOOM_REFERENCE_DOSSIER_IDS;
const referenceDossierIds =
  rawReferenceDossierIds === undefined ||
  rawReferenceDossierIds === null ||
  String(rawReferenceDossierIds).trim() === ""
    ? []
    : String(rawReferenceDossierIds)
        .split(",")
        .map((id) => id.trim().toLowerCase());
if (referenceDossierIds.length && selectionMode === "skip")
  throw new Error("Reference dossier pins require dossier selection.");
if (
  authoringCandidateCount !== undefined &&
  authoringCandidateCount < referenceDossierIds.filter(Boolean).length
)
  throw new Error("Fewer authoring candidates than pinned dossiers.");
const repository = path.resolve(import.meta.dirname, "..");
const configPath = path.resolve(args.config || "src/site.config.json");
const registryPath = path.resolve(
  args.registry || path.join(repository, "data/inspiration-registry.json"),
);
const historyPath = path.resolve(
  args.history || path.join(repository, "data/recent-launch-signatures.json"),
);
const outputPath = path.resolve(
  args.out || ".launchloom/inspiration-pack.json",
);

const [config, baseRegistry, history, intake] = await Promise.all([
  fs.readFile(configPath, "utf8").then(JSON.parse),
  selectionMode === "skip"
    ? null
    : fs.readFile(registryPath, "utf8").then(JSON.parse),
  selectionMode === "skip"
    ? null
    : fs.readFile(historyPath, "utf8").then(JSON.parse),
  args.intake ? intakeFromFile(path.resolve(args.intake)) : {},
]);
const registry = baseRegistry;
const publicIntake = publicGenerationIntake(intake);
const normalizedIndustry = String(
  config.businessKind || config.industry || "",
).toLowerCase();
let industry = ["", "all", "general", "other"].includes(normalizedIndustry)
  ? intake.industry || config.businessKind || config.preset || "all"
  : normalizedIndustry;
const businessFocusTerms = inferBusinessFocusTerms({
  businessName: publicIntake.businessName || config.business?.name,
  businessKind: intake.businessKind || config.businessKind,
  industry: intake.industry || config.industry,
  services:
    Array.isArray(intake.services) && intake.services.length
      ? intake.services
      : config.services || [],
});
if (selectionMode !== "skip" && businessFocusTerms.length === 1) {
  const focus = normalizeBusinessKind(businessFocusTerms[0]);
  const coreCollection = await fs
    .readFile(
      path.join(repository, "data/reference-library/core-collection.json"),
      "utf8",
    )
    .then(JSON.parse);
  const dedicatedNiche = (coreCollection?.niches || []).find(
    (niche) =>
      normalizeBusinessKind(niche.businessKind) === focus &&
      Array.isArray(niche.referenceIds) &&
      niche.referenceIds.length >= 6,
  );
  if (dedicatedNiche) industry = dedicatedNiche.businessKind;
}
const recent =
  selectionMode === "skip" ? [] : launchesForBusinessKind(history, industry);
const styleText = [
  publicIntake.stylePreference,
  publicIntake.brandNotes,
  config.style?.preference,
  config.style?.visualDirection,
  config.style?.artDirection,
  config.style?.tone,
  config.design?.treatment?.typography,
  config.design?.recipe,
]
  .filter(Boolean)
  .join(". ");
const styleTerms = positiveStyleTerms(styleText);
const request = {
  seed:
    process.env.LAUNCHLOOM_INTAKE_ID ||
    intake.submissionId ||
    config.business?.name ||
    "launchloom-intake",
  industry,
  businessFocusTerms,
  referenceDossierIds,
  authoringCandidateCount,
  styleTerms,
  styleText,
  recentLaunches: recent,
  recentReferenceIds: recent.flatMap((launch) =>
    Array.isArray(launch.referenceIds) ? launch.referenceIds : [],
  ),
  recentFamilyIds: recent.flatMap((launch) => [
    ...(Array.isArray(launch.routeFamilyIds) ? launch.routeFamilyIds : []),
    launch.creativeFamilyId,
    launch.referenceFamilyId,
  ]),
  recentRouteSignatures: recent.flatMap((launch) =>
    Array.isArray(launch.routeSignatures) ? launch.routeSignatures : [],
  ),
};
let pack = { version: 1, request: { industry }, routes: [] };
let status = "skipped";
let eligibleDossierCount;
if (selectionMode !== "skip") {
  try {
    pack = buildInspirationPack(request, registry, {
      repositoryRoot: repository,
      requireDossiers: true,
      requireCompleteCore: selectionMode === "allow-shortage",
    });
    status = "selected";
  } catch (error) {
    if (
      selectionMode !== "allow-shortage" ||
      !(error instanceof ReferenceShortageError)
    )
      throw error;
    status = "reference-shortage";
    eligibleDossierCount = error.eligibleCount;
  }
}
pack.referenceLibrary = {
  policy: "permission-cleared-only",
  source: "data/reference-library/core-collection.json",
  status,
  ...(eligibleDossierCount === undefined ? {} : { eligibleDossierCount }),
  ...(referenceDossierIds.length
    ? { pinnedDossierIds: referenceDossierIds }
    : {}),
  selectedDossierCount: pack.routes.filter((route) => route.referenceDossier)
    .length,
  recordIds: pack.routes
    .map((route) => route.referenceDossier?.id)
    .filter(Boolean),
};

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(pack, null, 2)}\n`);
console.log(
  `inspiration_pack=${outputPath} status=${status} routes=${pack.routes.length} registry=${pack.registryDigest?.slice(0, 12) || "none"}`,
);
