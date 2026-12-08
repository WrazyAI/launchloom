import crypto from "node:crypto";
import { buildReferenceDna } from "./reference-dna.mjs";

/**
 * The creative compiler is the narrow seam between verified site data and a
 * model-authored experience.  It intentionally owns normalization, identity,
 * diversity, and promotion decisions while leaving rendering to the host.
 */

export const CREATIVE_CONTRACT_VERSION = 2;
export const CREATIVE_FINGERPRINT_FIELDS = [
  "familyId",
  "navigation",
  "heroGeometry",
  "servicePresentation",
  "sectionRhythm",
  "typographyCategory",
  "motionOpportunity",
  "mobileBehavior",
];

export const CREATIVE_FAMILIES = Object.freeze({
  "editorial-monument": {
    label: "Editorial monument",
    defaultMotion: "masked-image-reveal",
    prohibitedPatterns: ["generic-card-wall", "numbered-service-cards"],
  },
  "cinematic-stage": {
    label: "Full-bleed cinematic stage",
    defaultMotion: "pinned-narrative",
    prohibitedPatterns: ["white-pill-navbar", "bento-grid"],
  },
  "utility-diagnostic": {
    label: "Utility diagnostic flow",
    defaultMotion: "state-transition",
    prohibitedPatterns: ["decorative-numbering", "hero-copy-wall"],
  },
  "typographic-poster": {
    label: "Typographic poster",
    defaultMotion: "velocity-type",
    prohibitedPatterns: ["generic-split-hero", "glassmorphism"],
  },
  "archive-rail": {
    label: "Archive collection rail",
    defaultMotion: "horizontal-archive-scrub",
    prohibitedPatterns: ["stacked-service-cards", "hero-carousel"],
  },
  "guided-conversation": {
    label: "Guided conversation",
    defaultMotion: "staged-question-reveal",
    prohibitedPatterns: ["long-why-us-copy", "late-contact-section"],
  },
  "spatial-object": {
    label: "Spatial object stage",
    defaultMotion: "object-focus-transition",
    prohibitedPatterns: ["unrelated-3d-decoration", "autoplay-scroll-lock"],
  },
  "market-collage": {
    label: "Neighborhood product collage",
    defaultMotion: "collage-depth-parallax",
    prohibitedPatterns: ["generic-split-hero", "uniform-card-grid", "white-pill-navbar"],
  },
  "a1-collage-composition": {
    label: "A1 collage composition",
    defaultMotion: "layered-pointer-drift",
    prohibitedPatterns: ["generic-split-hero", "uniform-card-grid", "heavy-pill-navigation"],
  },
  "a1-kinetic-command": {
    label: "A1 kinetic command",
    defaultMotion: "velocity-linked-type",
    prohibitedPatterns: ["generic-split-hero", "soft-editorial-card-grid", "decorative-numbering"],
  },
  "a1-object-stage": {
    label: "A1 object stage",
    defaultMotion: "object-focus-transition",
    prohibitedPatterns: ["unrelated-3d-decoration", "generic-bento-grid", "autoplay-scroll-lock"],
  },
  "a1-kinetic-founder": {
    label: "A1 kinetic founder atlas",
    defaultMotion: "scroll-linked-type-reveal",
    prohibitedPatterns: ["generic-split-hero", "generic-card-wall", "repeated-accordion"],
  },
  "a1-cinematic-3d": {
    label: "A1 cinematic 3D studio",
    defaultMotion: "slow-3d-camera-drift",
    prohibitedPatterns: ["generic-split-hero", "flat-card-grid", "unbounded-autoplay-video"],
  },
});

const DEFAULT_PROHIBITED = [
  "generic-card-wall",
  "decorative-numbering",
  "hero-copy-wall",
  "white-pill-navbar",
  "bento-grid",
  "late-contact-section",
];

function clean(value, limit = 180) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/gu, " ")
    .replace(/[—–]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, limit);
}

function list(value, limit = 12) {
  return [
    ...new Set(
      (Array.isArray(value) ? value : [])
        .map((item) => clean(item, 120))
        .filter(Boolean),
    ),
  ].slice(0, limit);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

export function digest(value) {
  return crypto.createHash("sha256").update(stableJson(value)).digest("hex");
}

function inferFamily(route) {
  const value = [
    route?.familyId,
    route?.heroGeometry,
    route?.servicePresentation,
    route?.sectionRhythm,
    route?.motionOpportunity,
  ]
    .map((part) => clean(part, 120).toLowerCase())
    .join(" ");
  if (/monument|magazine|column|narrow-authored|central-portrait/u.test(value)) return "editorial-monument";
  if (/collage|market|shelf|seasonal|product-collage/u.test(value)) return "market-collage";
  if (/object|museum|spatial|product|artifact/u.test(value)) return "spatial-object";
  if (/archive|rail|collection|marquee/u.test(value)) return "archive-rail";
  if (/diagnostic|utility|problem|command|scoreboard/u.test(value)) return "utility-diagnostic";
  if (/poster|athletic|kinetic|velocity|full-viewport/u.test(value)) return "typographic-poster";
  if (/conversation|guided|question|qualifier/u.test(value)) return "guided-conversation";
  if (/full-bleed|cinematic|motion|atmospheric|video/u.test(value)) return "cinematic-stage";
  return "editorial-monument";
}

export function familyForRoute(route) {
  const familyId = clean(route?.familyId, 60);
  const canonical =
    route?.canonicalReferenceDna?.canonical === true ||
    route?.referenceDna?.canonical === true ||
    route?.evidence?.some(
      (item) => item?.canonicalReferenceDna?.canonical === true,
    );
  if (canonical && familyId) return familyId;
  const resolved = familyId || inferFamily(route);
  return CREATIVE_FAMILIES[resolved] ? resolved : inferFamily(route);
}

export function fingerprintForRoute(route) {
  const familyId = familyForRoute(route);
  return digest(
    CREATIVE_FINGERPRINT_FIELDS.map((field) =>
      field === "familyId"
        ? familyId
        : clean(route?.[field], 140).toLowerCase(),
    ).join("|"),
  ).slice(0, 24);
}

export function buildRouteContract(route, index = 0) {
  if (!route || typeof route !== "object")
    throw new Error(`Creative route ${index + 1} is not an object.`);
  const familyId = familyForRoute(route);
  const referenceDna = route.referenceDna || buildReferenceDna(route);
  const family = CREATIVE_FAMILIES[familyId] || {
    label: clean(route.label, 140) || clean(referenceDna.referenceName, 140),
    defaultMotion:
      clean(referenceDna.motion?.primitive, 120) || "restrained-native-motion",
    prohibitedPatterns: [],
  };
  const motionOpportunity =
    clean(route.motionOpportunity, 120) || family.defaultMotion;
  const prohibitedPatterns = [
    ...new Set([
      ...DEFAULT_PROHIBITED,
      ...family.prohibitedPatterns,
      ...list(referenceDna.prohibitedPatterns, 30),
      ...list(route.prohibitedPatterns),
    ]),
  ];
  return Object.freeze({
    version: CREATIVE_CONTRACT_VERSION,
    id: clean(route.id, 80) || `route-${String(index + 1).padStart(2, "0")}`,
    label: clean(route.label, 140),
    intent: clean(route.intent, 500),
    familyId,
    familyLabel: family.label,
    referenceFamilyId: clean(route.referenceFamilyId, 100) || clean(referenceDna.familyId, 100),
    navigation: clean(route.navigation, 120),
    heroGeometry: clean(route.heroGeometry, 120),
    servicePresentation: clean(route.servicePresentation, 120),
    sectionRhythm: clean(route.sectionRhythm, 120),
    typographyCategory: clean(route.typographyCategory, 120),
    imageStrategy: clean(route.imageStrategy, 120),
    motionOpportunity,
    mobileBehavior:
      clean(route.mobileBehavior, 160) ||
      "recompose into a content-driven single column without horizontal overflow",
    prohibitedPatterns,
    tags: list(route.tags, 24),
    designTemplate:
      route.designTemplate && typeof route.designTemplate === "object"
        ? route.designTemplate
        : referenceDna.evidence?.designTemplate,
    calibrationProfile:
      clean(
        route.calibrationProfile ||
          referenceDna.evidence?.calibrationProfile,
        80,
      ) || undefined,
    referenceCalibration:
      route.referenceCalibration ||
      referenceDna.evidence?.referenceCalibration ||
      undefined,
    sourceCategory: clean(route.sourceCategory, 80) || undefined,
    evidenceTier: clean(route.evidenceTier, 40) || undefined,
    provenance:
      route.provenance || referenceDna.evidence?.provenance || undefined,
    canonicalReferenceDna:
      route.canonicalReferenceDna ||
      route.evidence?.find((item) => item.canonicalReferenceDna)
        ?.canonicalReferenceDna ||
      undefined,
    referenceDna,
    referenceEvidenceComplete: Boolean(referenceDna.complete),
    referenceIds: list(route.referenceIds, 8),
    intakeFitScore: Number.isFinite(Number(route.intakeFitScore))
      ? Number(route.intakeFitScore)
      : 0,
    explicitReferenceMatch: route.explicitReferenceMatch === true,
    evidence: Array.isArray(route.evidence)
      ? route.evidence.map((item) => ({
          id: clean(item.id, 80),
          name: clean(item.name, 140),
          source: clean(item.source, 100),
          rights: clean(item.rights, 30),
          screenshotPath: clean(item.screenshotPath, 300),
          mobileScreenshotPath: clean(item.mobileScreenshotPath, 300),
          measuredDesignTokens: item.measuredDesignTokens || undefined,
          sourceStyles: list(item.sourceStyles, 20),
          sourceFonts: list(item.sourceFonts, 12),
          tags: list(item.tags, 24),
          designTemplate: item.designTemplate || undefined,
          canonicalReferenceDna: item.canonicalReferenceDna || undefined,
          provenance: item.provenance || undefined,
          calibrationProfile: clean(item.calibrationProfile, 80) || undefined,
          notes: clean(item.notes, 320),
        }))
      : [],
    signature: clean(route.signature, 300) || fingerprintForRoute(route),
    fingerprint: fingerprintForRoute({ ...route, familyId }),
  });
}

/** Rename the services-index footer link when it duplicates the #services label. */
export function repairDuplicateFooterLabels(source) {
  return String(source || "").replace(
    /(<a\s+href="\/services\/"[^>]*>)\s*Services\s*(<\/a>)/iu,
    "$1All services$2",
  );
}

/**
 * Pinned runs may deliberately reuse layout vocabulary across dossiers.
 * Source identities and structural fingerprints must still be unique.
 */
export function assertIndependentRoutes(
  routes,
  expected = 3,
  { allowSharedLayoutVocabulary = false } = {},
) {
  if (!Array.isArray(routes) || routes.length !== expected)
    throw new Error(`Creative compilation requires exactly ${expected} routes.`);
  const contracts = routes.map(buildRouteContract);
  const referenceIds = routes.map(
    (route) =>
      clean(route?.referenceDossier?.id, 120) ||
      clean(route?.referenceId, 120) ||
      clean(route?.referenceIds?.[0], 120),
  );
  if (referenceIds.some(Boolean)) {
    if (referenceIds.some((referenceId) => !referenceId))
      throw new Error("Creative route source identity is incomplete.");
    if (new Set(referenceIds).size !== contracts.length)
      throw new Error("Creative routes reuse the same reference source.");
  }
  if (!allowSharedLayoutVocabulary) {
    for (const field of [
      // Family IDs are broad visual categories, not source identities. Several
      // distinct references may share one while their structural contracts vary.
      "navigation",
      "heroGeometry",
      "servicePresentation",
      "typographyCategory",
    ]) {
      if (
        new Set(contracts.map((route) => route[field])).size !==
        contracts.length
      )
        throw new Error(`Creative routes are not independent in ${field}.`);
    }
  }
  if (new Set(contracts.map((route) => route.fingerprint)).size !== contracts.length)
    throw new Error("Creative routes contain duplicate structural fingerprints.");
  return contracts;
}

export function fingerprintForCandidate(candidate) {
  const contract = candidate?.contract || candidate?.route || candidate || {};
  return digest(
    CREATIVE_FINGERPRINT_FIELDS.map((field) =>
      field === "familyId"
        ? familyForRoute(contract)
        : clean(contract[field], 140).toLowerCase(),
    ).join("|"),
  ).slice(0, 24);
}

export function fingerprintDistance(left, right) {
  const a = left?.fingerprintFields || left?.contract || left?.route || left || {};
  const b = right?.fingerprintFields || right?.contract || right?.route || right || {};
  return CREATIVE_FINGERPRINT_FIELDS.reduce((distance, field) => {
    const leftValue = field === "familyId" ? familyForRoute(a) : clean(a[field], 140).toLowerCase();
    const rightValue = field === "familyId" ? familyForRoute(b) : clean(b[field], 140).toLowerCase();
    return distance + (leftValue !== rightValue ? 1 : 0);
  }, 0);
}

export function diversityReport(candidates, { minimumDistance = 4 } = {}) {
  const pairs = [];
  let pass = true;
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const distance = fingerprintDistance(candidates[i], candidates[j]);
      const pair = {
        left: candidates[i]?.id || candidates[i]?.candidateId || `candidate-${i + 1}`,
        right: candidates[j]?.id || candidates[j]?.candidateId || `candidate-${j + 1}`,
        distance,
        pass: distance >= minimumDistance,
      };
      pairs.push(pair);
      if (!pair.pass) pass = false;
    }
  }
  const dimensions = Object.fromEntries(
    CREATIVE_FINGERPRINT_FIELDS.map((field) => [
      field,
      new Set(
        candidates.map((candidate) => {
          const value = candidate?.contract || candidate?.route || candidate || {};
          return field === "familyId" ? familyForRoute(value) : clean(value[field], 140).toLowerCase();
        }),
      ).size,
    ]),
  );
  const uniqueDimensionCount = Object.values(dimensions).filter((value) => value > 1).length;
  return {
    version: CREATIVE_CONTRACT_VERSION,
    pass: pass && uniqueDimensionCount >= 4,
    minimumDistance,
    dimensions,
    uniqueDimensionCount,
    pairs,
  };
}

/**
 * @param {{candidate?: object, route: object, model?: string, contentManifestDigest?: string, assets?: string[]}} input
 */
export function buildCandidateManifest(input) {
  const { candidate, route, model, contentManifestDigest, assets = [] } = input;
  const contract = buildRouteContract(route);
  const fingerprint = fingerprintForCandidate({ contract });
  const referenceReady = Boolean(contract.referenceDna.complete);
  return {
    version: referenceReady ? CREATIVE_CONTRACT_VERSION : 1,
    candidateId: candidate?.candidateId || candidate?.id || "candidate",
    routeId: contract.id,
    familyId: contract.familyId,
    model: clean(model, 160),
    routeFingerprint: contract.fingerprint,
    fingerprint,
    contentManifestDigest: clean(contentManifestDigest, 128),
    assetTokens: list(assets, 12),
    ...(referenceReady
      ? {
          referenceDna: contract.referenceDna,
          referenceEvidence: {
            desktop: contract.referenceDna.evidence?.desktopScreenshot?.path || "",
            mobile: contract.referenceDna.evidence?.mobileScreenshot?.path || "",
            complete: true,
          },
        }
      : {}),
    ...(route.referenceDossier
      ? {
          referenceDossier: {
            id: clean(route.referenceDossier.id, 100),
            referenceName: clean(route.referenceDossier.referenceName, 180),
            familyId: clean(route.referenceDossier.familyId, 100),
            path: clean(route.referenceDossier.path, 400),
            digest: clean(route.referenceDossier.digest, 128),
            source: {
              name: clean(route.referenceDossier.source?.name, 160),
              url: clean(route.referenceDossier.source?.url, 500),
              rights: clean(route.referenceDossier.source?.rights, 40),
              rightsEvidence: clean(route.referenceDossier.source?.rightsEvidence, 600),
              rightsEvidencePath: clean(route.referenceDossier.source?.rightsEvidencePath, 260),
              ...(list(route.referenceDossier.source?.assetEvidencePaths, 12).length
                ? { assetEvidencePaths: list(route.referenceDossier.source?.assetEvidencePaths, 12) }
                : {}),
            },
            tags: route.referenceDossier.tags || {},
            designPrompt: String(route.referenceDossier.designPrompt || ""),
          },
        }
      : {}),
    requiredSections: ["hero", "services", "faqs", "contact", "early-conversion"],
    motion: {
      opportunity: contract.motionOpportunity,
      reducedMotionRequired: true,
      maxPinnedScenes: 1,
    },
    status: "authored",
  };
}

export function validateCandidateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") throw new Error("Creative candidate manifest is missing.");
  for (const field of ["candidateId", "routeId", "familyId", "routeFingerprint", "fingerprint", "contentManifestDigest"])
    if (!clean(manifest[field])) throw new Error(`Creative candidate manifest is missing ${field}.`);
  if (!CREATIVE_FAMILIES[manifest.familyId])
    throw new Error(`Creative candidate manifest uses unknown family ${manifest.familyId}.`);
  if (!Array.isArray(manifest.requiredSections) || !["hero", "services", "faqs", "contact", "early-conversion"].every((section) => manifest.requiredSections.includes(section)))
    throw new Error("Creative candidate manifest is missing a required page section, including early-conversion.");
  if (manifest.motion?.reducedMotionRequired !== true)
    throw new Error("Creative candidate manifest must require a reduced-motion path.");
  if (manifest.motion?.maxPinnedScenes > 1)
    throw new Error("Creative candidate may declare at most one pinned scene.");
  if (manifest.version >= 2 && (!manifest.referenceDna || manifest.referenceEvidence?.complete !== true))
    throw new Error("Creative candidate manifest must include complete Reference DNA evidence.");
  if (manifest.referenceDossier && (
    !clean(manifest.referenceDossier.id, 100) ||
    !clean(manifest.referenceDossier.path, 400) ||
    !/^[a-f0-9]{64}$/u.test(clean(manifest.referenceDossier.digest, 128)) ||
    !clean(manifest.referenceDossier.source?.name, 160) ||
    !clean(manifest.referenceDossier.source?.url, 500) ||
    !["owned", "licensed", "permission-cleared"].includes(
      clean(manifest.referenceDossier.source?.rights, 40),
    ) ||
    !clean(manifest.referenceDossier.source?.rightsEvidence, 600) ||
    String(manifest.referenceDossier.designPrompt || "").trim().length < 900
  ))
    throw new Error("Creative candidate manifest contains an incomplete Reference Dossier binding.");
  return manifest;
}

const IMAGE_DEPENDENT_HERO_ARCHETYPES = new Set([
  "image-overlay",
  "image-led-editorial",
  "split-media-copy",
  "image-panel",
  "collage-mosaic",
  "object-product-stage",
]);

/**
 * Whether the assigned hero composition depends on a real image. Text-led and
 * optional-image archetypes must not be penalized for an empty image slot.
 */
export function routeRequiresHeroImage(heroArchetype = "") {
  const value = String(heroArchetype || "")
    .trim()
    .toLowerCase();
  if (!value) return false;
  if (IMAGE_DEPENDENT_HERO_ARCHETYPES.has(value)) return true;
  return /\b(?:image|photo|photograph|full-bleed|full bleed|cinematic|portrait|interior|dining|collage|mosaic)\b/u.test(
    value,
  );
}

/**
 * Approved generated/client imagery bound to one candidate route. The site
 * config's `creativeAssets` map is keyed by route id and is populated before
 * the creative bakeoff, so selection can prefer a candidate whose composition
 * has the imagery it needs.
 */
export function creativeImageCoverage(
  creativeAssets = {},
  routeId = "",
  heroArchetype = "",
) {
  const route = creativeAssets?.[routeId] || {};
  const placements = ["hero", "secondary", "tertiary"].filter(
    (placement) =>
      typeof route[placement] === "string" && route[placement].trim(),
  );
  return {
    hero: placements.includes("hero"),
    secondary: placements.includes("secondary"),
    tertiary: placements.includes("tertiary"),
    count: placements.length,
    required: routeRequiresHeroImage(heroArchetype),
  };
}

/**
 * A small selection score: a required hero must exist, then more approved
 * placements win ties. The fractional part only breaks ties, so it cannot
 * override reference fidelity or visual score.
 */
export function imageCompletenessScore(coverage = {}) {
  if (coverage.required && !coverage.hero) return 0;
  return 1 + Math.min(3, Number(coverage.count) || 0) * 0.01;
}

/**
 * Rank source-safe fallback candidates. Image completeness comes first so an
 * image-dependent composition is not delivered with an empty hero; preference
 * and visual score then order candidates with equivalent image coverage.
 */
export function rankFallbackCandidates(candidates = []) {
  const list = [...candidates];
  const hasImages = (candidate) =>
    Number(candidate?.imageCoverage?.count || 0) > 0 ||
    Number(candidate?.imageCompleteness || 0) > 1;
  const anyImages = list.some(hasImages);
  const contrastRank = (candidate) =>
    candidate?.contrastPass === false ? 1 : 0;
  const hardRank = (candidate) => Number(candidate?.hardFailureCount || 0);
  return list.sort((left, right) => {
    const imageDiff =
      Number(right.imageCompleteness || 0) -
      Number(left.imageCompleteness || 0);
    if (imageDiff) return imageDiff;
    // A contrast-passing fallback is closer to shippable than a visually
    // stronger candidate that already fails the technical gate.
    const contrastDiff = contrastRank(left) - contrastRank(right);
    if (contrastDiff) return contrastDiff;
    const hardDiff = hardRank(left) - hardRank(right);
    if (hardDiff) return hardDiff;
    // With no imagery anywhere, preference cannot compensate for a visibly
    // weaker candidate. Choose the strongest rendered composition instead.
    if (!anyImages) {
      const visualDiff =
        Number(right.visualScore || 0) - Number(left.visualScore || 0);
      if (visualDiff) return visualDiff;
    }
    const preferredDiff =
      Number(right.preferred) - Number(left.preferred);
    if (preferredDiff) return preferredDiff;
    const visualDiff =
      Number(right.visualScore || 0) - Number(left.visualScore || 0);
    if (visualDiff) return visualDiff;
    return String(left.candidateId || "").localeCompare(
      String(right.candidateId || ""),
    );
  });
}

export function scoreCreativeCandidate({ hardPass, visual = {}, technical = {}, distinctiveness = 0 }) {
  if (!hardPass) return -1000;
  const value =
    Number(visual.hierarchy || 0) * 0.2 +
    Number(visual.composition || 0) * 0.15 +
    Number(visual.responsive || 0) * 0.15 +
    Number(visual.industryFit || 0) * 0.15 +
    Number(visual.conversion || 0) * 0.1 +
    Number(technical.accessibility || 0) * 0.1 +
    Number(distinctiveness || 0) * 0.15;
  return Math.round(value * 100) / 100;
}

export const CREATIVE_PROMOTION_THRESHOLDS = Object.freeze({
  // Recalibrated 2026-10-17 from 412 judged candidate measurements across the
  // same 13-run evidence set (p50 44 / p75 50 / p90 57); 50 keeps the bar at
  // the top quartile of what authored candidates actually render.
  visualScore: 50,
  distinctivenessScore: 70,
  minimumFingerprintDistance: 4,
  minimumUniqueDimensions: 4,
  // Tracks the rendered-reference overall bar; recalibrated to 47 on
  // 2026-10-17 with the scalar strict shape (floor 30, majors <= 3).
  referenceFidelityScore: 47,
  minimumPairwiseVisualDistance: 72,
});
