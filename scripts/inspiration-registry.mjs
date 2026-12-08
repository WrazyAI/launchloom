import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  assertIndependentRoutes,
  buildRouteContract,
} from "./creative-compiler.mjs";
import {
  buildReferenceDna,
  inferCompositionTopology,
  validateReferenceDna,
} from "./reference-dna.mjs";
import {
  assertReferenceDossierMatchesRecord,
  loadReferenceDossier,
} from "./reference-dossier.mjs";
import {
  GENERIC_BUSINESS_KINDS,
  businessKindMatches,
  canonicalBusinessKind,
  normalizeBusinessKind,
} from "./business-kind.mjs";

export { businessKindMatches, canonicalBusinessKind };

const REQUIRED_FIELDS = [
  "id",
  "name",
  "source",
  "sourceUrl",
  "rights",
  "industries",
  "moods",
  "navigation",
  "heroGeometry",
  "servicePresentation",
  "sectionRhythm",
  "typographyCategory",
  "imageStrategy",
  "motionOpportunities",
];
const RIGHTS = new Set([
  "reference-only",
  "licensed",
  "owned",
  "permission-cleared",
]);
// Keep the legacy route-signature fields stable for stored launch history.
// Normalized hero archetypes are an additional selection dimension below.
const STRUCTURAL_FIELDS = [
  "navigation",
  "heroGeometry",
  "servicePresentation",
  "typographyCategory",
];
// Structural distance is a minimum-quality guard, not a ranking boost. Ranking
// it too heavily made a few high-distance references dominate every seed.
const MIN_PAIRWISE_STRUCTURAL_DISTANCE = 65;
const MIN_SEEDED_ROTATION_POOL_SIZE = 9;
const MAX_FAMILY_POOL_REFERENCE_SHARE = 0.7;
const INITIAL_STYLE_FIT_SLACK = 8;

function cleanText(value, limit = 180) {
  return String(value || "")
    .replace(/—/gu, "-")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, limit);
}

function cleanList(value, limit = 12) {
  return [
    ...new Set(
      (Array.isArray(value) ? value : [])
        .map((item) => cleanText(item, 80).toLowerCase())
        .filter(Boolean),
    ),
  ].slice(0, limit);
}

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function stableFraction(value) {
  return Number.parseInt(digest(value).slice(0, 8), 16) / 0xffffffff;
}

function normalizeRecord(record, index) {
  for (const field of REQUIRED_FIELDS)
    if (record?.[field] === undefined)
      throw new Error(`Inspiration record ${index + 1} is missing ${field}.`);
  const rights = cleanText(record.rights, 30);
  if (!RIGHTS.has(rights))
    throw new Error(`Inspiration record '${record.id}' has invalid rights.`);
  const normalized = {
    id: cleanText(record.id, 80),
    name: cleanText(record.name, 120),
    source: cleanText(record.source, 80),
    sourceUrl: cleanText(record.sourceUrl, 500),
    rights,
    industries: cleanList(record.industries),
    moods: cleanList(record.moods),
    tags: cleanList(record.tags, 24),
    sourceCategory: cleanText(record.sourceCategory, 80),
    evidenceTier: cleanText(record.evidenceTier, 40),
    navigation: cleanText(record.navigation, 80),
    heroGeometry: cleanText(record.heroGeometry, 80),
    servicePresentation: cleanText(record.servicePresentation, 80),
    sectionRhythm: cleanText(record.sectionRhythm, 80),
    typographyCategory: cleanText(record.typographyCategory, 80),
    imageStrategy: cleanText(record.imageStrategy, 80),
    motionOpportunities: cleanList(record.motionOpportunities, 8),
    familyId: cleanText(record.familyId, 60),
    referenceFamilyId: cleanText(record.referenceFamilyId, 80),
    aliases: cleanList(record.aliases, 12),
    dossierPath: cleanText(record.dossierPath, 400),
    mobileBehavior: cleanText(record.mobileBehavior, 180),
    prohibitedPatterns: cleanList(record.prohibitedPatterns, 12),
    screenshotPath: cleanText(record.screenshotPath, 300),
    mobileScreenshotPath: cleanText(record.mobileScreenshotPath, 300),
    referenceName: cleanText(record.referenceName, 180),
    referenceNotes: cleanText(record.referenceNotes, 900),
    sourceUrl: cleanText(record.sourceUrl, 500),
    notes: cleanText(record.notes, 320),
    evidenceKind:
      cleanText(record.evidenceKind, 40) ||
      (rights === "owned" ? "owned-prototype" : "primary-reference"),
    measuredDesignTokens:
      record.measuredDesignTokens &&
      typeof record.measuredDesignTokens === "object"
        ? record.measuredDesignTokens
        : undefined,
    sourceStyles: cleanList(record.sourceStyles, 20),
    sourceFonts: cleanList(record.sourceFonts, 12),
    referenceTags:
      record.referenceTags && typeof record.referenceTags === "object"
        ? structuredClone(record.referenceTags)
        : undefined,
    designTemplate:
      record.designTemplate && typeof record.designTemplate === "object"
        ? structuredClone(record.designTemplate)
        : undefined,
    canonicalReferenceDna:
      record.canonicalReferenceDna &&
      typeof record.canonicalReferenceDna === "object"
        ? structuredClone(record.canonicalReferenceDna)
        : undefined,
    provenance:
      record.provenance && typeof record.provenance === "object"
        ? structuredClone(record.provenance)
        : undefined,
    calibrationProfile: cleanText(record.calibrationProfile, 40),
  };
  if (!normalized.id || !normalized.sourceUrl || !normalized.industries.length)
    throw new Error(`Inspiration record ${index + 1} is incomplete.`);
  return normalized;
}

function normalizeRegistry(registry) {
  if (!registry || !Array.isArray(registry.records))
    throw new Error("Inspiration registry must contain a records array.");
  const records = registry.records.map(normalizeRecord);
  if (new Set(records.map((record) => record.id)).size !== records.length)
    throw new Error("Inspiration registry contains duplicate record IDs.");
  return {
    version: Number(registry.version || 1),
    updatedAt: cleanText(registry.updatedAt, 40),
    records,
  };
}

function referenceIdsForBusinessKind(repositoryRoot, industry) {
  const collectionPath = path.join(
    repositoryRoot,
    "data/reference-library/core-collection.json",
  );
  let collection;
  try {
    collection = JSON.parse(fs.readFileSync(collectionPath, "utf8"));
  } catch (error) {
    throw new Error(
      `Could not load the canonical reference collection at ${collectionPath}: ${error.message}`,
    );
  }
  if (!Array.isArray(collection?.niches) || !collection.niches.length)
    throw new Error(
      "The canonical reference collection must define at least one niche.",
    );

  const target = normalizeBusinessKind(industry);
  if (GENERIC_BUSINESS_KINDS.has(target))
    throw new Error(
      `A specific business kind is required to select production references; '${industry}' is too broad.`,
    );
  const unsupportedKind = (collection.unsupportedBusinessKinds || []).find(
    (item) =>
      (Array.isArray(item.businessKinds) ? item.businessKinds : [])
        .map(normalizeBusinessKind)
        .includes(target),
  );
  if (unsupportedKind)
    throw new Error(
      `Business kind '${industry}' is explicitly unsupported for production reference selection (${unsupportedKind.id}): ${unsupportedKind.reason}`,
    );
  const exactNiches = collection.niches.filter((niche) =>
    [niche.id, niche.businessKind].map(normalizeBusinessKind).includes(target),
  );
  const matchingNiches = exactNiches.length
    ? exactNiches
    : collection.niches.filter((niche) =>
        businessKindMatches({ industries: [niche.businessKind] }, industry),
      );
  const referenceIds = matchingNiches.flatMap((niche) => {
    if (!Array.isArray(niche.referenceIds) || niche.referenceIds.length < 6)
      throw new Error(
        `Canonical niche '${niche.id}' must list at least six reference dossiers.`,
      );
    return niche.referenceIds;
  });
  if (new Set(referenceIds).size !== referenceIds.length)
    throw new Error(
      "The canonical reference collection contains duplicate dossier IDs.",
    );
  return {
    matchedCoreIds: new Set(referenceIds),
    allCoreIds: new Set(
      collection.niches.flatMap((niche) => niche.referenceIds),
    ),
  };
}

function signatureFor(record) {
  return STRUCTURAL_FIELDS.map((field) => record[field])
    .concat(record.sectionRhythm, record.imageStrategy)
    .join("|");
}

function normalizedPhrase(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/gu, "'")
    .replace(/\b(?:don't|dont)\b/gu, "do not")
    .replace(/\b(?:doesn't|doesnt)\b/gu, "does not")
    .replace(/\b(?:shouldn't|shouldnt)\b/gu, "should not")
    .replace(/[^a-z0-9]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizedRequestClause(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/gu, "'")
    .replace(/\b(?:don't|dont)\b/gu, "do not")
    .replace(/\b(?:doesn't|doesnt)\b/gu, "does not")
    .replace(/\b(?:shouldn't|shouldnt)\b/gu, "should not")
    .replace(/[^a-z0-9,]+/gu, " ")
    .replace(/\s*,\s*/gu, ", ")
    .replace(/\s+/gu, " ")
    .trim();
}

function affirmativeAliasMention(source, alias) {
  let offset = 0;
  while (offset < source.length) {
    const index = source.indexOf(alias, offset);
    if (index < 0) return false;
    let before = source.slice(Math.max(0, index - 128), index).trim();
    const lastComma = before.lastIndexOf(",");
    if (lastComma >= 0) {
      const commaTail = before.slice(lastComma + 1).trim();
      if (
        /^(?:(?:and|but)\s+)?(?:use|apply|follow|choose|adopt|keep|pick|select|try|prefer|build|create|make)\b/u.test(
          commaTail,
        )
      )
        before = commaTail;
    }
    const contrastMatches = [
      ...before.matchAll(
        /\b(?:but|however|yet|instead(?!\s+of\b)|rather(?!\s+than\b)|and(?=\s+(?:use|apply|follow|choose|adopt|keep|pick|select|try|prefer|build|create|make)\b))\b/gu,
      ),
    ];
    const lastContrast = contrastMatches.at(-1);
    if (lastContrast)
      before = before
        .slice(Number(lastContrast.index || 0) + lastContrast[0].length)
        .trim();
    const negationContext = before.replace(/,/gu, " ");
    const negated =
      /(?:\bdo not|\bdoes not|\bshould not|\bnever|\bavoid|\bexclude|\bwithout|\breject|\bskip|\bnot|\bno|\brather than|\binstead of)(?:\s+\w+){0,6}\s*$/u.test(
        negationContext,
      );
    if (!negated) return true;
    offset = index + alias.length;
  }
  return false;
}

function explicitlyRequested(record, request) {
  const clauses = String(request.styleText || "")
    .split(/[.;!?\n]+/u)
    .map(normalizedRequestClause)
    .filter(Boolean);
  if (!clauses.length) return false;
  const aliases = [
    ...new Set(
      [record.id, record.name, record.referenceName, record.familyId]
        .map(normalizedPhrase)
        .filter((value) => value.length >= 5),
    ),
  ];
  return aliases.some((alias) =>
    clauses.some((clause) => affirmativeAliasMention(clause, alias)),
  );
}

export function assertPinnedRoutesAuthorCompatible(routes) {
  try {
    return assertIndependentRoutes(routes, 3, {
      allowSharedLayoutVocabulary: true,
    });
  } catch (error) {
    throw new Error(
      `Pinned reference dossier selection is not author-compatible: ${error.message}`,
    );
  }
}

function normalizedPinnedReferenceIds(request) {
  const source = request?.referenceDossierIds;
  if (source === undefined || source === null || source === "") return [];
  const raw = Array.isArray(source) ? source : String(source).split(",");
  const ids = raw.map((value) => String(value || "").trim().toLowerCase());
  if (ids.some((id) => !id))
    throw new Error("Pinned reference dossier IDs must not be empty.");
  if (ids.length > 3)
    throw new Error("At most three reference dossier IDs may be pinned.");
  if (ids.some((id) => id.length > 80))
    throw new Error(
      "Pinned reference dossier IDs must be 80 characters or fewer.",
    );
  if (new Set(ids).size !== ids.length)
    throw new Error("Pinned reference dossier IDs must be unique.");
  for (const id of ids)
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id))
      throw new Error(`Invalid pinned reference dossier ID '${id}'.`);
  return ids;
}

function scoreRecord(record, request) {
  const industry = cleanText(request.industry, 80).toLowerCase();
  const terms = [
    ...new Set(
      cleanList(request.styleTerms, 48)
        .flatMap((term) => normalizedPhrase(term).split(" "))
        .filter(Boolean),
    ),
  ];
  const searchable = [
    record.id,
    record.name,
    record.referenceName,
    record.familyId,
    ...record.industries,
    ...record.moods,
    ...record.tags,
    ...record.sourceStyles,
    record.navigation,
    record.heroGeometry,
    record.servicePresentation,
    record.sectionRhythm,
    record.typographyCategory,
    record.imageStrategy,
    ...record.motionOpportunities,
  ]
    .map(normalizedPhrase)
    .filter(Boolean);
  let score = record.industries.includes(industry) ? 40 : 0;
  if (record.industries.includes("all")) score += 6;
  if (explicitlyRequested(record, request)) score += 120;
  for (const term of terms)
    if (
      searchable.some((value) => {
        const tokens = value.split(" ");
        return (
          tokens.includes(term) || (term.length >= 5 && value.includes(term))
        );
      })
    )
      score += 8;
  return score;
}

function structuralTokenSet(values) {
  return new Set(
    (Array.isArray(values) ? values : [values])
      .flatMap((value) => normalizedPhrase(value).split(" "))
      .filter((token) => token.length >= 4),
  );
}

function tokenSetDistance(left, right) {
  if (!left.size && !right.size) return 0;
  let overlap = 0;
  for (const token of left) if (right.has(token)) overlap += 1;
  const union = left.size + right.size - overlap;
  return union ? 1 - overlap / union : 0;
}

function selectionReferenceDna(record) {
  return (
    record.selectionReferenceDna ||
    record.canonicalReferenceDna ||
    record.referenceDna ||
    {}
  );
}

function compositionTopologyFor(record) {
  if (record.selectionCompositionTopology)
    return record.selectionCompositionTopology;
  const dna = selectionReferenceDna(record);
  return inferCompositionTopology(dna);
}

/**
 * Coarse hero-composition vocabulary. This intentionally collapses prose
 * variants such as "dark photo with a left promise" and "mountain image with
 * overlaid repair copy" into the same image-overlay archetype. The selector
 * can therefore prefer genuinely different first-view mechanics instead of
 * rewarding wording differences in curated descriptions.
 */
export function normalizedHeroArchetype(record) {
  const dna = selectionReferenceDna(record);
  const hero = normalizedPhrase(
    [record?.heroGeometry, dna?.heroGeometry?.mode].filter(Boolean).join(" "),
  );
  const composition = normalizedPhrase(
    (Array.isArray(record?.referenceTags?.composition)
      ? record.referenceTags.composition.slice(0, 2)
      : []
    ).join(" "),
  );
  const text = `${hero} ${composition}`.trim();
  const hasImage =
    /\b(?:image|photo|photograph|portrait|interior|scene|video|film|technician|house|roof|salon|dining|garage|mountain|skyline|equipment)\b/u.test(
      text,
    );

  if (
    /\b(?:form|quote form|enquiry|consultation|zip finder|finder)\b/u.test(
      text,
    ) &&
    /\b(?:split|right|floating|beside|paired|alongside|embedded|integrated|panel|shares)\b/u.test(
      text,
    )
  )
    return "split-form";
  if (
    /\b(?:contact ribbon|phone and quote ribbon|action ribbon|lower hero edge|three part phone|three-part phone)\b/u.test(
      text,
    )
  )
    return "contact-ribbon";
  if (
    /\b(?:collage|mosaic|layered|offset product|multi window|multi-window)\b/u.test(
      text,
    )
  )
    return "collage-mosaic";
  if (
    /\b(?:equipment montage|product equipment|product hero|isolated object|object stage|product still|product composition)\b/u.test(
      text,
    )
  )
    return "object-product-stage";
  if (
    /\b(?:translucent text panel|booking panel|message panel|floating booking|floating panel|inset manifesto)\b/u.test(
      text,
    )
  )
    return "image-panel";
  if (
    /\b(?:service symbol|service quartet|choice grid|symptom choice|service rail|program band|service tiles)\b/u.test(
      text,
    )
  )
    return "service-rail-hero";
  if (
    /\b(?:split|beside|paired|adjacent|two column|two-column|shares the first viewport|image and|image-and|portrait window|portrait proof)\b/u.test(
      text,
    ) &&
    /\b(?:image|photo|portrait|interior|scene|photograph|form)\b/u.test(text)
  )
    return "split-media-copy";
  if (
    /\b(?:skyline banner|utility identity|utility header|dense logo phone header)\b/u.test(
      text,
    )
  )
    return "utility-banner";
  if (
    /\b(?:text led|text-led|editorial statement on white|performance statement on white|oversized black and red type on cream|white editorial repair statement|near black text led|graphic opening field|oversized accented practice promise)\b/u.test(
      text,
    )
  )
    return "text-led-editorial";
  if (
    /\b(?:full bleed|full-bleed|full screen|full-screen|edge to edge|edge-to-edge|immersive|cinematic|full width|full-width|photographic stage|photo statement|image led|image-led|photo carries|photograph carries|photo supports|photograph supports|photo frames|image frames|image under|photo under)\b/u.test(
      text,
    ) ||
    (hasImage &&
      /\b(?:poster|wordmark|headline|promise|statement|type overlay|outline type)\b/u.test(
        text,
      ))
  )
    return "image-overlay";
  if (
    !hasImage &&
    /\b(?:typographic|poster|oversized type|wordmark|monument)\b/u.test(text)
  )
    return "text-led-editorial";
  if (hasImage) return "image-led-editorial";
  return "text-led-editorial";
}

/**
 * Compare the actual reference mechanics used by the author, not only the
 * registry labels. A higher score means the pair offers more structural
 * separation before any model call is made.
 */
export function referenceStructuralDistance(left, right) {
  const leftDna = selectionReferenceDna(left);
  const rightDna = selectionReferenceDna(right);
  const leftTopology = compositionTopologyFor(left);
  const rightTopology = compositionTopologyFor(right);
  const categoricalPairs = [
    [
      left.familyId || left.referenceFamilyId,
      right.familyId || right.referenceFamilyId,
    ],
    [
      `${leftTopology.hero}|${normalizedHeroArchetype(left)}`,
      `${rightTopology.hero}|${normalizedHeroArchetype(right)}`,
    ],
    [
      leftDna.navigationGeometry?.mode || left.navigation,
      rightDna.navigationGeometry?.mode || right.navigation,
    ],
    [
      leftDna.servicePresentation?.pattern || left.servicePresentation,
      rightDna.servicePresentation?.pattern || right.servicePresentation,
    ],
    [
      leftDna.typography?.category || left.typographyCategory,
      rightDna.typography?.category || right.typographyCategory,
    ],
    [
      leftDna.imageTreatment?.mode || left.imageStrategy,
      rightDna.imageTreatment?.mode || right.imageStrategy,
    ],
    [
      leftDna.mobileRecomposition?.strategy || left.mobileBehavior,
      rightDna.mobileRecomposition?.strategy || right.mobileBehavior,
    ],
    [leftDna.ctaPlacement?.early, rightDna.ctaPlacement?.early],
    [
      leftDna.motion?.primitive || left.motionOpportunities?.[0],
      rightDna.motion?.primitive || right.motionOpportunities?.[0],
    ],
  ].filter(([a, b]) => a || b);
  const categoricalDistance = categoricalPairs.length
    ? categoricalPairs.filter(
        ([a, b]) => normalizedPhrase(a) !== normalizedPhrase(b),
      ).length / categoricalPairs.length
    : 0;
  const sectionDistance = tokenSetDistance(
    structuralTokenSet(leftDna.sectionSequence || left.sectionRhythm),
    structuralTokenSet(rightDna.sectionSequence || right.sectionRhythm),
  );
  const signatureDistance = tokenSetDistance(
    structuralTokenSet(
      (leftDna.requiredSignatureElements || []).flatMap((item) => [
        item?.id,
        item?.description,
      ]),
    ),
    structuralTokenSet(
      (rightDna.requiredSignatureElements || []).flatMap((item) => [
        item?.id,
        item?.description,
      ]),
    ),
  );
  return Math.round(
    (categoricalDistance * 0.55 +
      sectionDistance * 0.3 +
      signatureDistance * 0.15) *
      100,
  );
}

function structurallyIndependent(record, selected) {
  return selected.every((item) => {
    const sharedFields = STRUCTURAL_FIELDS.filter(
      (field) =>
        normalizedPhrase(item[field]) === normalizedPhrase(record[field]),
    ).length;
    return (
      sharedFields === 0 &&
      referenceStructuralDistance(item, record) >=
        MIN_PAIRWISE_STRUCTURAL_DISTANCE
    );
  });
}

function evidenceFor(record) {
  return {
    id: record.id,
    name: record.name,
    source: record.source,
    sourceUrl: record.sourceUrl,
    rights: record.rights,
    screenshotPath: record.screenshotPath || undefined,
    mobileScreenshotPath: record.mobileScreenshotPath || undefined,
    referenceName: record.referenceName || record.name,
    referenceNotes: record.referenceNotes || record.notes,
    familyId: record.familyId || undefined,
    referenceFamilyId: record.referenceFamilyId || record.familyId || undefined,
    mobileBehavior: record.mobileBehavior || undefined,
    prohibitedPatterns: record.prohibitedPatterns?.length
      ? record.prohibitedPatterns
      : undefined,
    measuredDesignTokens: record.measuredDesignTokens,
    sourceStyles: record.sourceStyles?.length ? record.sourceStyles : undefined,
    sourceFonts: record.sourceFonts?.length ? record.sourceFonts : undefined,
    tags: record.tags?.length ? record.tags : undefined,
    sourceCategory: record.sourceCategory || undefined,
    evidenceTier: record.evidenceTier || undefined,
    designTemplate: record.designTemplate,
    canonicalReferenceDna: record.canonicalReferenceDna,
    provenance: record.provenance,
    calibrationProfile: record.calibrationProfile || undefined,
    notes: record.notes || undefined,
    evidenceKind: record.evidenceKind || undefined,
  };
}

const PEOPLE_LED_REFERENCE =
  /\b(?:technician|uniform(?:ed)?|service van|van|worker|employee|staff|person|people|customer|face|hands?)\b/iu;

function referenceLeadsWithPeople(record) {
  return PEOPLE_LED_REFERENCE.test(
    `${record?.heroGeometry || ""} ${record?.imageStrategy || ""}`,
  );
}

function isPlumbingReference(record) {
  return /plumb|drain|pipe|water heater|repip|fixwell|spicer|roto-rooter|morris-jenkins|urgent-trade/iu.test(
    `${record?.id || ""} ${record?.name || ""} ${record?.referenceName || ""} ${(record?.industries || []).join(" ")} ${(record?.referenceTags?.business || []).join(" ")}`,
  );
}

function plumbingLikeRequest(request) {
  return /plumb|drain|water heater|repip|pipe|leak repair/iu.test(
    `${request?.industry || ""} ${request?.seed || ""} ${(request?.businessFocusTerms || []).join(" ")}`,
  );
}

/**
 * The people-free image policy cannot faithfully use references whose opening
 * subject is a technician or a service van. For plumbing requests, prefer the
 * people-free utility references when at least three remain.
 */
export function preferPeopleFreeReferences(ranked, request, pinnedIds = []) {
  if (!plumbingLikeRequest(request)) return ranked;
  const pinnedIdSet = new Set(
    (Array.isArray(pinnedIds) ? pinnedIds : []).map((id) =>
      String(id).toLowerCase(),
    ),
  );
  const peopleFree = ranked.filter(
    (candidate) =>
      pinnedIdSet.has(candidate.record.id.toLowerCase()) ||
      !referenceLeadsWithPeople(candidate.record),
  );
  return peopleFree.length >= 3 ? peopleFree : ranked;
}

function rankedRecords(registry, request, pinnedIds = []) {
  const pinnedIdSet = new Set(
    (Array.isArray(pinnedIds) ? pinnedIds : []).map((id) =>
      String(id).toLowerCase(),
    ),
  );
  return registry.records
    .map((record) => {
      const pinned = pinnedIdSet.has(record.id.toLowerCase());
      return {
        record,
        score: scoreRecord(record, request),
        explicit: pinned || explicitlyRequested(record, request),
        pinned,
      };
    })
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.record.id.localeCompare(right.record.id),
    );
}

function independentAnchors(ranked, request, history, pinnedIds = []) {
  const candidates = [];
  const pinnedCount = pinnedIds.length;
  const topologyFrequency = new Map();
  for (const candidate of ranked) {
    const topology = compositionTopologyFor(candidate.record).hero;
    if (topology === "unclassified") continue;
    topologyFrequency.set(topology, (topologyFrequency.get(topology) || 0) + 1);
  }
  // Screenshot-curated singleton layouts are still real alternatives. Require
  // at least two available topologies in each candidate trio, while exposure
  // balancing rotates the rare patterns instead of pinning one to every run.
  const classifiedHeroTopologies = new Set(topologyFrequency.keys());
  const requireHeroVariety = classifiedHeroTopologies.size >= 2;
  for (let first = 0; first < ranked.length; first += 1) {
    for (let second = first + 1; second < ranked.length; second += 1) {
      for (let third = second + 1; third < ranked.length; third += 1) {
        const trio = [ranked[first], ranked[second], ranked[third]];
        const trioPinnedCount = trio.filter(
          (candidate) => candidate.pinned,
        ).length;
        if (pinnedCount && trioPinnedCount !== pinnedCount) continue;
        const anchors = trio.map((candidate) => candidate.record);
        const heroTopologies = anchors.map(
          (anchor) => compositionTopologyFor(anchor).hero,
        );
        const selectedClassifiedTopologies = new Set(
          heroTopologies.filter((topology) =>
            classifiedHeroTopologies.has(topology),
          ),
        );
        if (
          !pinnedCount &&
          ((requireHeroVariety && selectedClassifiedTopologies.size < 2) ||
            !structurallyIndependent(anchors[0], []) ||
            !structurallyIndependent(anchors[1], [anchors[0]]) ||
            !structurallyIndependent(anchors[2], anchors.slice(0, 2)))
        )
          continue;
        const distances = [
          referenceStructuralDistance(anchors[0], anchors[1]),
          referenceStructuralDistance(anchors[0], anchors[2]),
          referenceStructuralDistance(anchors[1], anchors[2]),
        ];
        const heroArchetypes = anchors.map(normalizedHeroArchetype);
        const routeFamilyIds = anchors.map((anchor) =>
          buildRouteContract(anchor).familyId.toLowerCase(),
        );
        candidates.push({
          anchors,
          pinnedCount: trioPinnedCount,
          routeFamilyIds,
          distinctFamilyCount: new Set(routeFamilyIds.filter(Boolean)).size,
          heroArchetypes,
          heroArchetypeCount: new Set(heroArchetypes).size,
          heroTopologies,
          heroTopologyCount: new Set(
            heroTopologies.filter((value) => value !== "unclassified"),
          ).size,
          explicitCount: trio.filter((candidate) => candidate.explicit).length,
          minimumDistance: Math.min(...distances),
          totalDistance: distances.reduce((sum, value) => sum + value, 0),
          fitScore: trio.reduce((sum, candidate) => sum + candidate.score, 0),
          stableKey: anchors
            .map((anchor) => anchor.id)
            .sort()
            .join("|"),
        });
      }
    }
  }
  if (pinnedCount && !candidates.length)
    throw new Error(
      "Pinned reference dossiers could not form a three-route pack.",
    );
  const latestTrio = history.recentTrios.at(-1) || new Set();
  for (const candidate of candidates) {
    const ids = candidate.anchors.map((anchor) => anchor.id.toLowerCase());
    candidate.repeatedRecentTrio = history.recentTrios.some((trio) =>
      ids.every((id) => trio.has(id)),
    );
    candidate.latestTrioOverlap = ids.filter((id) => latestTrio.has(id)).length;
    candidate.exposure = ids.reduce(
      (sum, id) => sum + (history.exposure.get(id) || 0),
      0,
    );
    candidate.patternExposure = candidate.anchors.reduce(
      (sum, anchor) =>
        sum +
        Number(
          history.recentFamilyIds.has(
            buildRouteContract(anchor).familyId.toLowerCase(),
          ),
        ) +
        Number(history.recentRouteSignatures.has(signatureFor(anchor))),
      0,
    );
    candidate.recentFamilyOverlap = new Set(
      candidate.routeFamilyIds.filter((familyId) =>
        history.recentFamilyIds.has(familyId),
      ),
    ).size;
    candidate.recentHeroOverlap = new Set(
      candidate.heroArchetypes.filter((hero) =>
        history.recentHeroArchetypes.has(hero.toLowerCase()),
      ),
    ).size;
    candidate.recentSignatureOverlap = new Set(
      candidate.anchors
        .map(signatureFor)
        .filter((signature) => history.recentRouteSignatures.has(signature)),
    ).size;
    candidate.rankScore =
      candidate.heroArchetypeCount * 45 +
      candidate.minimumDistance * 0.8 +
      candidate.totalDistance * 0.15 +
      candidate.fitScore +
      stableFraction(`${request.seed}|${candidate.stableKey}`) * 90;
  }
  // A repeated exact trio is never retained merely because a style-fit or
  // family filter later makes it convenient. Explicit intent still ranks
  // within the non-repeating, business-matched, structurally valid choices.
  const nonRepeatedCandidates = pinnedCount
    ? candidates
    : candidates.filter((candidate) => !candidate.repeatedRecentTrio);
  const repeatSafeCandidates = nonRepeatedCandidates.length
    ? nonRepeatedCandidates
    : candidates;
  repeatSafeCandidates.sort(
    (left, right) =>
      right.explicitCount - left.explicitCount ||
      right.distinctFamilyCount - left.distinctFamilyCount ||
      right.heroArchetypeCount - left.heroArchetypeCount ||
      right.heroTopologyCount - left.heroTopologyCount ||
      left.recentFamilyOverlap - right.recentFamilyOverlap ||
      left.recentHeroOverlap - right.recentHeroOverlap ||
      left.recentSignatureOverlap - right.recentSignatureOverlap ||
      left.exposure - right.exposure ||
      left.latestTrioOverlap - right.latestTrioOverlap ||
      left.patternExposure - right.patternExposure ||
      right.rankScore - left.rankScore ||
      left.stableKey.localeCompare(right.stableKey),
  );
  const explicitPool = repeatSafeCandidates.filter(
    (candidate) =>
      candidate.explicitCount ===
      Math.max(...repeatSafeCandidates.map((item) => item.explicitCount)),
  );
  const referenceCoverage = (pool) =>
    new Set(
      pool.flatMap((candidate) =>
        candidate.anchors.map((anchor) => anchor.id.toLowerCase()),
      ),
    ).size;
  const explicitlySelectedIds = new Set(
    ranked
      .filter((candidate) => candidate.explicit)
      .map((candidate) => candidate.record.id.toLowerCase()),
  );
  const maximumReferenceShare = (pool) => {
    if (!pool.length) return 0;
    const counts = new Map();
    for (const candidate of pool)
      for (const id of new Set(
        candidate.anchors.map((anchor) => anchor.id.toLowerCase()),
      ))
        counts.set(id, (counts.get(id) || 0) + 1);
    const optionalCounts = [...counts]
      .filter(([id]) => !explicitlySelectedIds.has(id))
      .map(([, count]) => count / pool.length);
    return optionalCounts.length ? Math.max(...optionalCounts) : 0;
  };
  const strongestFit = Math.max(
    ...explicitPool.map((candidate) => candidate.fitScore),
  );
  const referenceCoverageTarget = referenceCoverage(explicitPool);
  const maximumAllowedReferenceShare = Math.max(
    0.8,
    maximumReferenceShare(explicitPool),
  );
  const minimumFitPoolSize = Math.min(
    MIN_SEEDED_ROTATION_POOL_SIZE,
    explicitPool.length,
  );
  let fitScoreSlack = INITIAL_STYLE_FIT_SLACK;
  let eligible = explicitPool.filter(
    (candidate) => candidate.fitScore >= strongestFit - fitScoreSlack,
  );
  const fitPoolIsBroadEnough = () =>
    eligible.length >= minimumFitPoolSize &&
    referenceCoverage(eligible) >= referenceCoverageTarget &&
    maximumReferenceShare(eligible) <= maximumAllowedReferenceShare;
  while (!fitPoolIsBroadEnough() && eligible.length < explicitPool.length) {
    fitScoreSlack *= 2;
    eligible = explicitPool.filter(
      (candidate) => candidate.fitScore >= strongestFit - fitScoreSlack,
    );
  }
  const fitPoolCount = eligible.length;
  const fitReferenceCoverage = referenceCoverage(eligible);
  const fitMaximumReferenceShare = maximumReferenceShare(eligible);
  const familyDiverseTrios = eligible.filter(
    (candidate) => candidate.distinctFamilyCount === 3,
  );
  const familyDiverseReferenceCoverage = referenceCoverage(familyDiverseTrios);
  const familyDiverseMaximumReferenceShare =
    maximumReferenceShare(familyDiverseTrios);
  // Require three visual families only when the quality-valid pool still has
  // at least nine choices. Smaller pools can otherwise pin a singleton family
  // into every intake and break the selector's exposure balancing.
  const familyVarietyEnforced =
    familyDiverseTrios.length >= MIN_SEEDED_ROTATION_POOL_SIZE &&
    familyDiverseReferenceCoverage >= referenceCoverageTarget &&
    familyDiverseMaximumReferenceShare <=
      Math.min(maximumAllowedReferenceShare, MAX_FAMILY_POOL_REFERENCE_SHARE);
  if (familyVarietyEnforced) eligible = familyDiverseTrios;
  // When three families are unavailable as a broad, balanced rotation pool,
  // select the largest smaller family floor that still covers the niche
  // while still covering the niche's eligible references. Exposure balancing
  // then operates within that family-diverse pool, instead of reverting to a
  // visually collapsed trio merely because one route archetype is uncommon.
  let maximumFeasibleFamilyCount = familyVarietyEnforced ? 3 : 1;
  let familyRotationPoolCount = familyDiverseTrios.length;
  let familyRotationReferenceCoverage = familyDiverseReferenceCoverage;
  let familyRotationMaximumReferenceShare = familyDiverseMaximumReferenceShare;
  if (!familyVarietyEnforced) {
    const minimumRotationPoolSize = Math.min(3, explicitPool.length);
    const familyPool = explicitPool.filter(
      (candidate) => candidate.distinctFamilyCount >= 2,
    );
    familyRotationPoolCount = familyPool.length;
    familyRotationReferenceCoverage = referenceCoverage(familyPool);
    familyRotationMaximumReferenceShare = maximumReferenceShare(familyPool);
    if (
      familyPool.length >= minimumRotationPoolSize &&
      familyRotationReferenceCoverage >= referenceCoverageTarget
    ) {
      eligible = familyPool;
      maximumFeasibleFamilyCount = 2;
    } else {
      maximumFeasibleFamilyCount = Math.max(
        ...eligible.map((candidate) => candidate.distinctFamilyCount),
      );
    }
  }
  // Under-used references are the primary rotation objective. Family and
  // hero history break ties only after reference exposure is balanced; this
  // prevents a rare visual family from forcing the same business screenshot
  // into every generation.
  const minimumExposure = Math.min(
    ...eligible.map((candidate) => candidate.exposure),
  );
  eligible = eligible.filter(
    (candidate) => candidate.exposure === minimumExposure,
  );
  const minimumFamilyOverlap = Math.min(
    ...eligible.map((candidate) => candidate.recentFamilyOverlap),
  );
  eligible = eligible.filter(
    (candidate) => candidate.recentFamilyOverlap === minimumFamilyOverlap,
  );
  const minimumHeroOverlap = Math.min(
    ...eligible.map((candidate) => candidate.recentHeroOverlap),
  );
  eligible = eligible.filter(
    (candidate) => candidate.recentHeroOverlap === minimumHeroOverlap,
  );
  const minimumSignatureOverlap = Math.min(
    ...eligible.map((candidate) => candidate.recentSignatureOverlap),
  );
  eligible = eligible.filter(
    (candidate) => candidate.recentSignatureOverlap === minimumSignatureOverlap,
  );
  const minimumLatestOverlap = Math.min(
    ...eligible.map((candidate) => candidate.latestTrioOverlap),
  );
  eligible = eligible.filter(
    (candidate) => candidate.latestTrioOverlap === minimumLatestOverlap,
  );
  const minimumPatternExposure = Math.min(
    ...eligible.map((candidate) => candidate.patternExposure),
  );
  eligible = eligible.filter(
    (candidate) => candidate.patternExposure === minimumPatternExposure,
  );
  eligible.sort(
    (left, right) =>
      right.distinctFamilyCount - left.distinctFamilyCount ||
      right.heroArchetypeCount - left.heroArchetypeCount ||
      left.stableKey.localeCompare(right.stableKey),
  );
  const seedContext = [
    request.seed,
    request.industry,
    ...(Array.isArray(request.styleTerms) ? request.styleTerms : []),
    request.styleText || "",
    eligible.map((candidate) => candidate.stableKey).join(";"),
  ].join("|");
  const selectedIndex = Math.min(
    eligible.length - 1,
    Math.floor(stableFraction(seedContext) * eligible.length),
  );
  return {
    chosen: eligible[selectedIndex],
    validTrioCount: candidates.length,
    fitPoolCount,
    fitReferenceCoverage,
    fitMaximumReferenceShare,
    fitScoreSlack,
    familyDiverseTrioCount: familyDiverseTrios.length,
    familyDiverseReferenceCoverage,
    familyDiverseMaximumReferenceShare,
    heroVarietyEnforced: requireHeroVariety,
    familyVarietyEnforced,
    familyDiversityFallback: !familyVarietyEnforced,
    maximumFeasibleFamilyCount,
    familyRotationPoolCount,
    familyRotationReferenceCoverage,
    familyRotationMaximumReferenceShare,
  };
}

function selectionHistory(request, eligibleIds, eligibleSignatures, industry) {
  const recentReferenceIds = new Set(
    (Array.isArray(request.recentLaunches)
      ? []
      : cleanList(request.recentReferenceIds, 200)
    ).filter((id) => eligibleIds.has(id)),
  );
  const recentTrios = [];
  const exposure = new Map();
  const relevantLaunches = [];
  const launches = Array.isArray(request.recentLaunches)
    ? request.recentLaunches
        .filter(
          (launch) =>
            !launch?.businessKind ||
            businessKindMatches(
              { industries: [launch.businessKind] },
              industry,
            ),
        )
        .slice(-30)
    : [];
  for (const launch of launches) {
    if (
      launch?.businessKind &&
      !businessKindMatches({ industries: [launch.businessKind] }, industry)
    )
      continue;
    const ids = cleanList(launch?.referenceIds, 20);
    if (!ids.length) {
      // Older launches may lack both IDs and business kind. In that case an
      // exact eligible route signature is the only safe niche evidence.
      const matchingSignatures = (
        Array.isArray(launch?.routeSignatures) ? launch.routeSignatures : []
      )
        .map((value) => cleanText(value, 600))
        .filter((signature) => eligibleSignatures.has(signature));
      if (launch?.businessKind || matchingSignatures.length)
        relevantLaunches.push({
          ...launch,
          routeSignatures: matchingSignatures,
          // A kind-less record can mix niches. Its global family IDs cannot
          // be assigned to the matched signatures without route-level links.
          ...(!launch?.businessKind
            ? {
                routeFamilyIds: [],
                creativeFamilyId: "",
                referenceFamilyId: "",
                heroArchetypes: [],
              }
            : {}),
        });
      continue;
    }
    if (!ids.every((id) => eligibleIds.has(id))) continue;
    relevantLaunches.push(
      launch?.businessKind
        ? launch
        : {
            ...launch,
            // Matching reference IDs are enough to count exposure and exact
            // trio history, but do not prove which global renderer-family or
            // hero labels belong to this business niche.
            routeFamilyIds: [],
            creativeFamilyId: "",
            referenceFamilyId: "",
            heroArchetypes: [],
          },
    );
    const authoredIds = cleanList(
      launch.stage === "attempt"
        ? launch.reservedReferenceIds
        : launch.authoredReferenceIds,
      3,
    ).filter((id) => eligibleIds.has(id));
    const exposureIds =
      request.authoringCandidateCount === 1 && authoredIds.length
        ? authoredIds
        : ids;
    for (const id of exposureIds) {
      recentReferenceIds.add(id);
      exposure.set(id, (exposure.get(id) || 0) + 1);
    }
    if (ids.length === 3) recentTrios.push(new Set(ids));
  }
  for (const id of recentReferenceIds)
    if (!exposure.has(id)) exposure.set(id, 1);
  if (!recentTrios.length && recentReferenceIds.size === 3)
    recentTrios.push(new Set(recentReferenceIds));
  return { recentReferenceIds, recentTrios, exposure, relevantLaunches };
}

function balanceFirstAuthoringSlot(anchors, request, launches) {
  const referenceCounts = new Map();
  const heroCounts = new Map();
  for (const launch of launches) {
    const reserved = launch.stage === "attempt";
    const ids = reserved ? launch.reservedReferenceIds : launch.authoredReferenceIds;
    const heroes = reserved ? launch.reservedHeroArchetypes : launch.authoredHeroArchetypes;
    for (const id of cleanList(ids, 3))
      referenceCounts.set(id, (referenceCounts.get(id) || 0) + 1);
    if (launch.businessKind)
      for (const hero of cleanList(heroes, 3))
        heroCounts.set(hero, (heroCounts.get(hero) || 0) + 1);
  }
  const [first] = [...anchors].sort(
    (left, right) =>
      Number(explicitlyRequested(right, request)) -
        Number(explicitlyRequested(left, request)) ||
      (referenceCounts.get(left.id) || 0) - (referenceCounts.get(right.id) || 0) ||
      (heroCounts.get(normalizedHeroArchetype(left)) || 0) -
        (heroCounts.get(normalizedHeroArchetype(right)) || 0) ||
      stableFraction(`${request.seed}|authored|${left.id}`) -
        stableFraction(`${request.seed}|authored|${right.id}`),
  );
  return [first, ...anchors.filter((anchor) => anchor !== first)];
}

export class ReferenceShortageError extends Error {
  constructor(industry, eligibleCount, totalCount) {
    super(
      `The production library has ${eligibleCount} eligible dossier(s) matched to '${industry}' out of ${totalCount} eligible references; six distinct production-eligible business-matched dossiers are required. Unrelated industries are not used as filler.`,
    );
    this.name = "ReferenceShortageError";
    this.eligibleCount = eligibleCount;
  }
}

export function buildInspirationPack(
  request,
  rawRegistry,
  { repositoryRoot = process.cwd(), requireDossiers = true, requireCompleteCore = false } = {},
) {
  let registry = normalizeRegistry(rawRegistry);
  const seed = cleanText(request?.seed, 180);
  const industry = cleanText(request?.industry, 80).toLowerCase();
  const businessFocusTerms = cleanList(request.businessFocusTerms, 12).map(
    (term) => normalizedPhrase(term),
  );
  if (!seed || !industry)
    throw new Error("Inspiration selection requires a seed and industry.");
  const pinnedIds = normalizedPinnedReferenceIds(request);
  const pinnedIdSet = new Set(pinnedIds);
  const pinnedRecordsById = new Map(
    pinnedIds.map((id) => [
      id,
      registry.records.find((record) => record.id.toLowerCase() === id),
    ]),
  );
  const unknownPinnedIds = pinnedIds.filter((id) => !pinnedRecordsById.get(id));
  if (unknownPinnedIds.length)
    throw new Error(
      `Unknown reference dossier ID(s): ${unknownPinnedIds.join(", ")}.`,
    );
  const { matchedCoreIds: canonicalReferenceIds, allCoreIds } =
    referenceIdsForBusinessKind(repositoryRoot, industry);
  const canonicalPoolSize = registry.records.filter((record) =>
    canonicalReferenceIds.has(record.id),
  ).length;
  registry = {
    ...registry,
    records: registry.records.filter(
      (record) =>
        pinnedIdSet.has(record.id.toLowerCase()) ||
        canonicalReferenceIds.has(record.id) ||
        (requireDossiers &&
          !allCoreIds.has(record.id) &&
          record.dossierPath &&
          businessKindMatches(record, industry) &&
          // Preserve established core selection unless a specific supplemental
          // reference is requested or the supplied core pool needs coverage.
          // A generic rendered-family/style phrase is not a source request.
          (canonicalPoolSize < 6 ||
            explicitlyRequested(
              {
                id: record.id,
                name: record.name,
                referenceName: record.referenceName,
              },
              request,
            ))),
    ),
  };
  const dossiersById = new Map();
  if (requireDossiers) {
    // Full generation uses the canonical catalog; a missing record there is
    // corruption. Offline callers may intentionally supply a reduced pool.
    const matchedRecords = new Map(registry.records.map((record) => [record.id, record]));
    for (const id of canonicalReferenceIds) {
      const record = matchedRecords.get(id);
      if ((record || requireCompleteCore) && !record?.dossierPath)
        throw new Error(`Core reference '${id}' is missing its registry dossier path.`);
    }
    for (const record of registry.records.filter((item) => item.dossierPath)) {
      const dossier = loadReferenceDossier(record.dossierPath, {
        repositoryRoot,
      });
      if (dossier.id !== record.id)
        throw new Error(
          `Inspiration record '${record.id}' points to dossier '${dossier.id}'.`,
        );
      if (dossier.familyId !== (record.referenceFamilyId || record.familyId))
        throw new Error(
          `Inspiration record '${record.id}' and its dossier disagree on familyId.`,
        );
      if (dossier.source.rights !== record.rights)
        throw new Error(
          `Inspiration record '${record.id}' and its dossier disagree on rights.`,
        );
      assertReferenceDossierMatchesRecord(dossier, record, { repositoryRoot });
      if (canonicalReferenceIds.has(record.id) && !dossier.productionEligible)
        throw new Error(`Core reference '${record.id}' is not production eligible.`);
      dossiersById.set(record.id, dossier);
    }
    const eligibleRecords = registry.records
      .filter(
        (record) => dossiersById.get(record.id)?.productionEligible === true,
      )
      .map((record) => {
        const dossier = dossiersById.get(record.id);
        const tags = dossier.tags;
        return {
          ...record,
          // Supplemental eligibility comes from the validated dossier, not
          // from an unverified registry industry label. Core behavior stays
          // unchanged, including its canonical niche boundaries.
          industries: [
            ...new Set([
              ...(allCoreIds.has(record.id)
                ? record.industries
                : dossier.businessKinds),
              ...tags.business,
            ]),
          ],
          moods: [...new Set([...record.moods, ...tags.style])],
          referenceTags: tags,
          selectionReferenceDna: dossiersById.get(record.id).referenceDna,
          selectionCompositionTopology: inferCompositionTopology(
            dossiersById.get(record.id).referenceDna,
          ),
        };
      });
    const pinnedEligibleRecords = pinnedIds.map((id) =>
      eligibleRecords.find((record) => record.id.toLowerCase() === id),
    );
    const ineligiblePinnedIds = pinnedIds.filter(
      (_id, index) => !pinnedEligibleRecords[index],
    );
    if (ineligiblePinnedIds.length)
      throw new Error(
        `Pinned reference dossier(s) are not production eligible or have no validated dossier: ${ineligiblePinnedIds.join(", ")}.`,
      );
    const businessMatchedRecords = eligibleRecords.filter((record) =>
      businessKindMatches(record, industry),
    );
    if (!pinnedIds.length && businessMatchedRecords.length < 6)
      throw new ReferenceShortageError(
        industry,
        businessMatchedRecords.length,
        eligibleRecords.length,
      );
    // Explicit pins opt into creative even when the business-matched pool is
    // below the normal six-reference floor, as long as three distinct eligible
    // dossiers can be assembled.
    if (pinnedIds.length) {
      const pinnedOutsideBusinessCount = pinnedEligibleRecords.filter(
        (record) => !businessMatchedRecords.includes(record),
      ).length;
      if (businessMatchedRecords.length + pinnedOutsideBusinessCount < 3)
        throw new Error(
          `Pinned reference selection needs three distinct eligible dossiers; found ${businessMatchedRecords.length + pinnedOutsideBusinessCount}.`,
        );
    }
    // Apply the people-free preference before the narrow business-focus
    // filter. The focus tags can omit a valid utility reference, and filtering
    // first would leave a plumbing run with only technician-led references.
    const plumbingRecords = plumbingLikeRequest(request)
      ? businessMatchedRecords.filter(isPlumbingReference)
      : [];
    const peopleFreeMatched = plumbingRecords.filter(
      (record) => !referenceLeadsWithPeople(record),
    );
    const basePool =
      peopleFreeMatched.length >= 3
        ? peopleFreeMatched
        : plumbingRecords.length >= 3
          ? plumbingRecords
          : businessMatchedRecords;
    const includePinnedRecords = (records) => {
      const includedIds = new Set(
        records.map((record) => record.id.toLowerCase()),
      );
      return [
        ...records,
        ...pinnedEligibleRecords
          .filter(Boolean)
          .filter((record) => !includedIds.has(record.id.toLowerCase())),
      ];
    };
    if (businessFocusTerms.length) {
      const focusedRecords = basePool.filter((record) =>
        (record.referenceTags?.business || []).some((tag) =>
          businessFocusTerms.includes(normalizedPhrase(tag)),
        ),
      );
      registry = {
        ...registry,
        records: includePinnedRecords(
          focusedRecords.length >= 3 ? focusedRecords : basePool,
        ),
      };
    } else {
      registry = {
        ...registry,
        records: includePinnedRecords(basePool),
      };
    }
  } else {
    registry = {
      ...registry,
      records: registry.records.map((record) => ({
        ...record,
        selectionCompositionTopology: inferCompositionTopology(
          selectionReferenceDna(record),
        ),
      })),
    };
  }
  const eligibleSignatures = new Set(registry.records.map(signatureFor));
  const history = selectionHistory(
    request,
    new Set(registry.records.map((record) => record.id.toLowerCase())),
    eligibleSignatures,
    industry,
  );
  const recentReferenceIds = history.recentReferenceIds;
  const eligibleFamilyIds = new Set(
    registry.records.flatMap((record) =>
      [
        record.familyId,
        record.referenceFamilyId,
        buildRouteContract(record).familyId,
      ]
        .filter(Boolean)
        .map((value) => value.toLowerCase()),
    ),
  );
  const historyIndustry = cleanText(
    request.recentHistoryIndustry ||
      request.recentBusinessKind ||
      request.historyIndustry,
    80,
  ).toLowerCase();
  const unscopedHistoryAllowed = Boolean(
    historyIndustry &&
    businessKindMatches({ industries: [historyIndustry] }, industry),
  );
  const recentFamilyInput =
    Array.isArray(request.recentLaunches) && request.recentLaunches.length
      ? history.relevantLaunches.flatMap((launch) => [
          ...(Array.isArray(launch.routeFamilyIds)
            ? launch.routeFamilyIds
            : []),
          launch.creativeFamilyId,
          launch.referenceFamilyId,
        ])
      : unscopedHistoryAllowed
        ? request.recentFamilyIds
        : [];
  const recentSignatureInput =
    Array.isArray(request.recentLaunches) && request.recentLaunches.length
      ? history.relevantLaunches.flatMap((launch) =>
          Array.isArray(launch.routeSignatures) ? launch.routeSignatures : [],
        )
      : // Exact signatures are filtered against this niche's eligible signatures
        // below, so they are safe to use without trusting global family labels.
        request.recentRouteSignatures;
  const recentFamilyIds = new Set(
    cleanList(recentFamilyInput, 200).filter((id) => eligibleFamilyIds.has(id)),
  );
  const recentRouteSignatures = new Set(
    (Array.isArray(recentSignatureInput) ? recentSignatureInput : [])
      .map((value) => cleanText(value, 600))
      .filter((value) => eligibleSignatures.has(value)),
  );
  const availableHeroArchetypes = new Set(
    registry.records.map((record) =>
      normalizedHeroArchetype(record).toLowerCase(),
    ),
  );
  const recentHeroInput =
    Array.isArray(request.recentLaunches) && request.recentLaunches.length
      ? history.relevantLaunches.flatMap((launch) =>
          Array.isArray(launch.heroArchetypes) ? launch.heroArchetypes : [],
        )
      : unscopedHistoryAllowed
        ? request.recentHeroArchetypes
        : [];
  const recentHeroArchetypes = new Set(
    cleanList(recentHeroInput, 200).filter((hero) =>
      availableHeroArchetypes.has(hero),
    ),
  );
  history.recentFamilyIds = recentFamilyIds;
  history.recentRouteSignatures = recentRouteSignatures;
  history.recentHeroArchetypes = recentHeroArchetypes;
  const ranked = preferPeopleFreeReferences(
    rankedRecords(registry, { ...request, seed, industry }, pinnedIds),
    { ...request, seed, industry },
    pinnedIds,
  );
  const selection = independentAnchors(
    ranked,
    { ...request, seed, industry },
    history,
    pinnedIds,
  );
  if (!selection.chosen)
    throw new Error(
      `The inspiration registry cannot supply three structurally independent creative routes for '${industry}'.`,
    );
  const anchors =
    request.authoringCandidateCount === 1 && !pinnedIds.length
      ? balanceFirstAuthoringSlot(
          selection.chosen.anchors,
          { ...request, seed },
          history.relevantLaunches,
        )
      : selection.chosen.anchors;
  if (pinnedIds.length) {
    const selectedIds = new Set(anchors.map((anchor) => anchor.id.toLowerCase()));
    const missingPinnedIds = pinnedIds.filter((id) => !selectedIds.has(id));
    if (missingPinnedIds.length)
      throw new Error(
        `Pinned reference dossier(s) were not selected: ${missingPinnedIds.join(", ")}.`,
      );
  }
  const selectedHeroArchetypes = anchors.map(normalizedHeroArchetype);
  const heroArchetypeGroups = registry.records.reduce((groups, record) => {
    const archetype = normalizedHeroArchetype(record);
    const ids = groups.get(archetype) || [];
    ids.push(record.id);
    groups.set(archetype, ids);
    return groups;
  }, new Map());
  const distinctHeroArchetypeCount = heroArchetypeGroups.size;
  const heroInventory = {
    targetDistinctArchetypes: Math.min(6, registry.records.length),
    eligibleReferenceCount: registry.records.length,
    distinctArchetypeCount: distinctHeroArchetypeCount,
    shortageToSix: Math.max(0, 6 - distinctHeroArchetypeCount),
    selectedDistinctArchetypeCount: new Set(selectedHeroArchetypes).size,
    selectedHeroArchetypes,
    byArchetype: Object.fromEntries(
      [...heroArchetypeGroups.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([archetype, ids]) => [archetype, [...ids].sort()]),
    ),
  };

  const routes = anchors.map((anchor, index) => {
    // One route gets one authoritative visual capsule. Supporting references
    // must never be mixed into the authoring evidence where they can be
    // averaged into a generic composition.
    const evidence = [evidenceFor(anchor)];
    const dossier = dossiersById.get(anchor.id);
    const rankedAnchor = ranked.find(
      (candidate) => candidate.record.id === anchor.id,
    );
    const compositionTopology = compositionTopologyFor(anchor);
    const route = {
      id: `route-${String(index + 1).padStart(2, "0")}`,
      label: anchor.name,
      referenceName: anchor.referenceName || anchor.name,
      referenceNotes: anchor.referenceNotes || anchor.notes,
      intent: `Use ${anchor.heroGeometry} with ${anchor.servicePresentation}, guided by ${anchor.sectionRhythm}.`,
      navigation: anchor.navigation,
      heroGeometry: anchor.heroGeometry,
      heroArchetype: normalizedHeroArchetype(anchor),
      servicePresentation: anchor.servicePresentation,
      sectionRhythm: anchor.sectionRhythm,
      typographyCategory: anchor.typographyCategory,
      imageStrategy: anchor.imageStrategy,
      compositionTopology,
      motionOpportunity:
        anchor.motionOpportunities[0] || "restrained-native-motion",
      familyId: anchor.familyId || undefined,
      referenceFamilyId:
        anchor.referenceFamilyId || anchor.familyId || undefined,
      mobileBehavior: anchor.mobileBehavior || undefined,
      prohibitedPatterns: anchor.prohibitedPatterns || [],
      tags: anchor.tags || [],
      designTemplate: anchor.designTemplate,
      canonicalReferenceDna: anchor.canonicalReferenceDna,
      referenceCalibration: request.referenceCalibration || undefined,
      calibrationProfile: anchor.calibrationProfile || undefined,
      sourceCategory: anchor.sourceCategory || undefined,
      evidenceTier: anchor.evidenceTier || undefined,
      provenance: anchor.provenance,
      referenceIds: evidence.map((item) => item.id),
      intakeFitScore: Number(rankedAnchor?.score || 0),
      explicitReferenceMatch: explicitlyRequested(anchor, request),
      evidence,
      signature: signatureFor(anchor),
    };
    const referenceDna = {
      ...validateReferenceDna(
        dossier?.referenceDna || buildReferenceDna(route),
        { requireEvidence: true },
      ),
      compositionTopology,
    };
    const contract = buildRouteContract({ ...route, referenceDna }, index);
    return {
      ...route,
      familyId: contract.familyId,
      mobileBehavior: contract.mobileBehavior,
      prohibitedPatterns: contract.prohibitedPatterns,
      referenceDna,
      referenceDossier: dossier
        ? {
            id: dossier.id,
            referenceName: dossier.referenceName,
            familyId: dossier.familyId,
            source: dossier.source,
            path: dossier.path,
            digest: dossier.digest,
            tags: dossier.tags,
            designPrompt: dossier.designPrompt,
          }
        : undefined,
      fingerprint: contract.fingerprint,
    };
  });

  // Fail before paid reference analysis if the chosen filler collides on every
  // fingerprint field. Pinned selection does not retry a different filler.
  if (pinnedIds.length) assertPinnedRoutesAuthorCompatible(routes);

  const requestSummary = {
    seed,
    industry,
    businessFocusTerms,
    styleTerms: cleanList(request.styleTerms, 48),
    styleText: cleanText(request.styleText, 1200),
    pinnedReferenceIds: [...pinnedIds],
    explicitReferenceIds: registry.records
      .filter((record) => explicitlyRequested(record, request))
      .map((record) => record.id)
      .sort(),
    recentReferenceIds: [...recentReferenceIds].sort(),
    recentFamilyIds: [...recentFamilyIds].sort(),
    recentRouteSignatures: [...recentRouteSignatures].sort(),
    recentReferenceSets: history.recentTrios.map((trio) => [...trio].sort()),
    ...(request.authoringCandidateCount === 1 ? { authoringCandidateCount: 1 } : {}),
    selectedReferenceIds: anchors.map((anchor) => anchor.id),
    selectedHeroTopologies: anchors.map(
      (anchor) => compositionTopologyFor(anchor).hero,
    ),
    selectedHeroArchetypes,
    heroInventory,
    selectionHistory: {
      pinnedCount: pinnedIds.length,
      pinnedTrio: pinnedIds.length === 3,
      heroVarietyEnforced: selection.heroVarietyEnforced,
      fitPoolCount: selection.fitPoolCount,
      fitReferenceCoverage: selection.fitReferenceCoverage,
      fitMaximumReferenceShare: selection.fitMaximumReferenceShare,
      fitScoreSlack: selection.fitScoreSlack,
      familyVarietyEnforced: selection.familyVarietyEnforced,
      familyDiversityFallback: selection.familyDiversityFallback,
      maximumFeasibleFamilyCount: selection.maximumFeasibleFamilyCount,
      familyRotationPoolCount: selection.familyRotationPoolCount,
      familyRotationReferenceCoverage:
        selection.familyRotationReferenceCoverage,
      familyRotationMaximumReferenceShare:
        selection.familyRotationMaximumReferenceShare,
      selectedDistinctFamilyCount: selection.chosen.distinctFamilyCount,
      familyDiverseTrioCount: selection.familyDiverseTrioCount,
      familyDiverseReferenceCoverage: selection.familyDiverseReferenceCoverage,
      familyDiverseMaximumReferenceShare:
        selection.familyDiverseMaximumReferenceShare,
      recentTrioCount: history.recentTrios.length,
      repeatedRecentTrio: selection.chosen.repeatedRecentTrio,
      latestTrioOverlap: selection.chosen.latestTrioOverlap,
      selectedExposure: selection.chosen.exposure,
      selectedPatternExposure: selection.chosen.patternExposure,
      validTrioCount: selection.validTrioCount,
      minimumStructuralDistance: selection.chosen.minimumDistance,
      selectedHeroArchetypeCount: selection.chosen.heroArchetypeCount,
      selectedHeroTopologyCount: selection.chosen.heroTopologyCount,
      selectedRecentFamilyOverlap: selection.chosen.recentFamilyOverlap,
      selectedRecentHeroOverlap: selection.chosen.recentHeroOverlap,
      selectedRecentSignatureOverlap: selection.chosen.recentSignatureOverlap,
      availableHeroArchetypeCount: distinctHeroArchetypeCount,
      heroArchetypeShortageToSix: heroInventory.shortageToSix,
      rationale: pinnedIds.length
        ? `Pinned reference dossier(s) ${pinnedIds.join(", ")} were forced into the pack; remaining routes used prompt fit, history, and seeded rotation.`
        : history.recentTrios.length
          ? `${selection.chosen.repeatedRecentTrio ? "Repeated" : "Avoided"} a recent trio; latest trio overlap ${selection.chosen.latestTrioOverlap} of 3; selected exposure ${selection.chosen.exposure} across ${selection.validTrioCount} structurally independent trios. Explicit reference intent ranks first, followed by history, prompt fit, and seeded rotation.`
          : recentReferenceIds.size
            ? `${recentReferenceIds.size} recent reference IDs influenced exposure ranking across ${selection.validTrioCount} structurally independent trios; ${recentRouteSignatures.size} matched route signatures and ${recentFamilyIds.size} matched families were also considered. Explicit reference intent ranks first, followed by prompt fit and seeded rotation.`
            : recentRouteSignatures.size || recentFamilyIds.size
              ? `${recentRouteSignatures.size} matched route signatures and ${recentFamilyIds.size} matched families influenced history ranking across ${selection.validTrioCount} structurally independent trios. Explicit reference intent ranks first, followed by prompt fit and seeded rotation.`
              : `No recent matching trio or pattern; selected across ${selection.validTrioCount} structurally independent trios using prompt fit and seeded rotation.`,
    },
    freshnessFallback: anchors.every((anchor) =>
      recentReferenceIds.has(anchor.id.toLowerCase()),
    )
      ? "history-relaxed"
      : anchors.some((anchor) =>
            recentReferenceIds.has(anchor.id.toLowerCase()),
          )
        ? "history-balanced"
        : "fresh",
  };
  return {
    version: 2,
    referenceEvidenceRequired: true,
    referenceDossiersRequired: Boolean(requireDossiers),
    registryVersion: registry.version,
    registryUpdatedAt: registry.updatedAt || undefined,
    registryDigest: digest(
      JSON.stringify({
        registry,
        dossierDigests: [...dossiersById.entries()]
          .map(([id, dossier]) => [id, dossier.digest])
          .sort(([left], [right]) => String(left).localeCompare(String(right))),
      }),
    ),
    selectionKey: digest(JSON.stringify(requestSummary)),
    request: requestSummary,
    routes,
  };
}
