import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildInspirationPack } from "../scripts/inspiration-registry.mjs";
import { assertIndependentRoutes } from "../scripts/creative-compiler.mjs";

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
