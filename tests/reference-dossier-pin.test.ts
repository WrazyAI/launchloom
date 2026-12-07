import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertPinnedRoutesAuthorCompatible,
  buildInspirationPack,
} from "../scripts/inspiration-registry.mjs";
import { assertIndependentRoutes } from "../scripts/creative-compiler.mjs";
import { assertInspirationPack } from "../scripts/production-experience-author.mjs";

const registry = JSON.parse(
  fs.readFileSync(path.resolve("data/inspiration-registry.json"), "utf8"),
);
const options = {
  repositoryRoot: path.resolve("."),
  requireDossiers: true,
};
const baseRequest = {
  seed: "reference-dossier-pin",
  industry: "home-care",
  styleTerms: [],
};

const architectureTrio = [
  "web-architecture-indie-interiors",
  "lapa-mesh-architects-editorial",
  "web-architecture-simpson-studio",
];

function selectedIds(pack: any) {
  return pack.routes
    .map((route: any) => route.referenceDossier?.id)
    .filter(Boolean)
    .sort();
}

function duplicateFingerprintRoutes() {
  const baseRoute = {
    id: "route-01",
    label: "Pinned route",
    navigation: "inline top navigation",
    heroGeometry: "shared hero geometry",
    servicePresentation: "shared service presentation",
    sectionRhythm: "shared section rhythm",
    typographyCategory: "shared typography",
    imageStrategy: "shared image strategy",
    motionOpportunity: "shared motion",
    mobileBehavior: "shared mobile behavior",
    referenceDossier: { id: "dossier-a" },
    referenceIds: ["dossier-a"],
  };
  return [
    baseRoute,
    {
      ...baseRoute,
      id: "route-02",
      referenceDossier: { id: "dossier-b" },
      referenceIds: ["dossier-b"],
    },
    {
      ...baseRoute,
      id: "route-03",
      referenceDossier: { id: "dossier-c" },
      referenceIds: ["dossier-c"],
    },
  ];
}

describe("pinned reference dossiers", () => {
  it("pins an exact cross-kind trio and ignores diversity and style-fit rules", () => {
    const pack = buildInspirationPack(
      {
        ...baseRequest,
        referenceDossierIds: architectureTrio,
      },
      registry,
      options,
    );

    expect(selectedIds(pack)).toEqual([...architectureTrio].sort());
    expect(pack.request.pinnedReferenceIds).toEqual(architectureTrio);
    expect(pack.request.selectionHistory).toMatchObject({
      pinnedCount: 3,
      pinnedTrio: true,
    });
    expect(() => assertIndependentRoutes(pack.routes)).not.toThrow();
  });

  it("fills the remaining routes from the requested business kind for a partial pin", () => {
    const pinned = "web-architecture-indie-interiors";
    const pack = buildInspirationPack(
      {
        ...baseRequest,
        referenceDossierIds: [pinned],
      },
      registry,
      options,
    );

    expect(selectedIds(pack)).toContain(pinned);
    expect(pack.routes).toHaveLength(3);
    expect(pack.request.selectionHistory.pinnedCount).toBe(1);
    expect(pack.request.selectionHistory.pinnedTrio).toBe(false);
  });

  it("still rejects duplicate fingerprints when shared layout vocabulary is allowed", () => {
    expect(() =>
      assertIndependentRoutes(duplicateFingerprintRoutes(), 3, {
        allowSharedLayoutVocabulary: true,
      }),
    ).toThrow(/duplicate structural fingerprints/u);
  });

  it("allows pinned routes to share layout vocabulary without hiding duplicate fingerprints", () => {
    const pinned = [
      "startbootstrap-clean-blog",
      "templatemo-medic-care",
      "html5up-home-care-story",
    ];
    const pack = buildInspirationPack(
      {
        ...baseRequest,
        referenceDossierIds: pinned,
      },
      registry,
      options,
    );

    expect(selectedIds(pack)).toEqual([...pinned].sort());
    expect(() => assertIndependentRoutes(pack.routes)).toThrow(/navigation/u);
    expect(() =>
      assertIndependentRoutes(pack.routes, 3, {
        allowSharedLayoutVocabulary: true,
      }),
    ).not.toThrow();
    expect(() => assertInspirationPack(pack)).not.toThrow();
  });

  it("keeps a people-led pin through plumbing focus narrowing", () => {
    const pinned = "web-homeservices-roto-rooter";
    const pack = buildInspirationPack(
      {
        ...baseRequest,
        industry: "plumbing",
        businessFocusTerms: ["plumbing"],
        referenceDossierIds: [pinned],
      },
      registry,
      options,
    );

    expect(selectedIds(pack)).toContain(pinned);
  });

  it("allows a partial pin to complete a short business-matched pool", () => {
    const pinned = "web-architecture-indie-interiors";
    const pack = buildInspirationPack(
      {
        ...baseRequest,
        industry: "coffee-roaster",
        referenceDossierIds: [pinned],
      },
      registry,
      options,
    );

    expect(pack.routes).toHaveLength(3);
    expect(selectedIds(pack)).toContain(pinned);
    expect(pack.request.selectionHistory.pinnedCount).toBe(1);
  });

  it("wraps incompatible pinned fingerprints before returning a pack", () => {
    expect(() =>
      assertPinnedRoutesAuthorCompatible(duplicateFingerprintRoutes()),
    ).toThrow(/not author-compatible.*duplicate structural fingerprints/u);
  });

  it("pins two dossiers and fills the third route", () => {
    const pinned = architectureTrio.slice(0, 2);
    const pack = buildInspirationPack(
      {
        ...baseRequest,
        referenceDossierIds: pinned,
      },
      registry,
      options,
    );

    expect(pack.routes).toHaveLength(3);
    expect(selectedIds(pack)).toEqual(expect.arrayContaining(pinned));
    expect(pack.request.selectionHistory.pinnedCount).toBe(2);
    expect(pack.request.selectionHistory.pinnedTrio).toBe(false);
  });

  it("keeps a pinned trio even when it repeats the latest launch", () => {
    const first = buildInspirationPack(
      { ...baseRequest, seed: "pinned-repeat" },
      registry,
      options,
    );
    const firstIds = selectedIds(first);
    const next = buildInspirationPack(
      {
        ...baseRequest,
        seed: "pinned-repeat",
        referenceDossierIds: firstIds,
        recentLaunches: [{ businessKind: "home-care", referenceIds: firstIds }],
      },
      registry,
      options,
    );

    expect(selectedIds(next)).toEqual(firstIds);
    expect(next.request.selectionHistory.pinnedTrio).toBe(true);
  });

  it("accepts a comma-separated pin string", () => {
    const pack = buildInspirationPack(
      {
        ...baseRequest,
        referenceDossierIds: architectureTrio.join(","),
      },
      registry,
      options,
    );

    expect(selectedIds(pack)).toEqual([...architectureTrio].sort());
  });

  it("rejects an unknown dossier ID instead of falling back", () => {
    expect(() =>
      buildInspirationPack(
        {
          ...baseRequest,
          referenceDossierIds: ["not-a-real-dossier"],
        },
        registry,
        options,
      ),
    ).toThrow(/Unknown reference dossier ID/u);
  });

  it("rejects duplicate pinned IDs", () => {
    expect(() =>
      buildInspirationPack(
        {
          ...baseRequest,
          referenceDossierIds: [
            "web-architecture-indie-interiors",
            "web-architecture-indie-interiors",
          ],
        },
        registry,
        options,
      ),
    ).toThrow(/must be unique/u);
  });

  it("rejects more than three pinned IDs", () => {
    expect(() =>
      buildInspirationPack(
        {
          ...baseRequest,
          referenceDossierIds: [
            ...architectureTrio,
            "lapa-groth-hospitality-studio",
          ],
        },
        registry,
        options,
      ),
    ).toThrow(/At most three/u);
  });

  it("rejects malformed pinned IDs", () => {
    expect(() =>
      buildInspirationPack(
        {
          ...baseRequest,
          referenceDossierIds: ["Web Architecture"],
        },
        registry,
        options,
      ),
    ).toThrow(/Invalid pinned reference dossier ID/u);
  });

  it("rejects empty pinned ID elements", () => {
    expect(() =>
      buildInspirationPack(
        {
          ...baseRequest,
          referenceDossierIds: ["web-architecture-indie-interiors", ""],
        },
        registry,
        options,
      ),
    ).toThrow(/must not be empty/u);
  });

  it("rejects pinned IDs longer than 80 characters", () => {
    expect(() =>
      buildInspirationPack(
        {
          ...baseRequest,
          referenceDossierIds: ["a".repeat(81)],
        },
        registry,
        options,
      ),
    ).toThrow(/80 characters or fewer/u);
  });

  it("rejects a pinned record without a validated production dossier", () => {
    const localRegistry = structuredClone(registry);
    const record = localRegistry.records.find(
      (item: any) => item.id === "web-architecture-indie-interiors",
    );
    delete record.dossierPath;

    expect(() =>
      buildInspirationPack(
        {
          ...baseRequest,
          referenceDossierIds: ["web-architecture-indie-interiors"],
        },
        localRegistry,
        options,
      ),
    ).toThrow(/not production eligible or have no validated dossier/u);
  });
});
