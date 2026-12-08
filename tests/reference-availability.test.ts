import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { probeCreativeReferences } from "../scripts/reference-availability.mjs";
import { resolveEffectiveRenderer } from "../scripts/resolve-effective-renderer.mjs";

const root = path.resolve(".");
const registry = JSON.parse(
  fs.readFileSync(path.join(root, "data/inspiration-registry.json"), "utf8"),
);

describe("creative reference availability", () => {
  it("reports wellness as short and the other core industries as available", () => {
    const wellness = probeCreativeReferences({
      industry: "wellness",
      registry,
      repositoryRoot: root,
    });
    expect(wellness).toMatchObject({
      available: false,
      eligible: 0,
      reason: "reference-shortage",
    });
    for (const industry of ["beauty", "dental", "plumbing"]) {
      const result = probeCreativeReferences({
        industry,
        registry,
        repositoryRoot: root,
      });
      expect(result.available).toBe(true);
      expect(result.routes).toBe(3);
    }
  });

  it("maps a wellness shortage to the pack fallback", () => {
    const wellness = probeCreativeReferences({
      industry: "wellness",
      registry,
      repositoryRoot: root,
    });
    expect(
      resolveEffectiveRenderer({
        requested: "creative",
        profile: "full",
        creativeReferencesAvailable: wellness.available,
        packId: "editorial-ledger",
      }),
    ).toMatchObject({ effective: "pack", degraded: true });
  });

  it("does not treat an unsupported or generic kind as a shortage", () => {
    expect(() =>
      probeCreativeReferences({
        industry: "local-business",
        registry,
        repositoryRoot: root,
      }),
    ).toThrow(/specific business kind|unsupported/iu);
  });

  it("rejects a core registry record without its dossier instead of offering fallback", () => {
    const broken = structuredClone(registry);
    delete broken.records.find(
      (record: { id: string }) => record.id === "html5up-home-care-story",
    ).dossierPath;
    expect(() =>
      probeCreativeReferences({
        industry: "home-care",
        registry: broken,
        repositoryRoot: root,
      }),
    ).toThrow(/core.*dossier path/iu);
  });

  it("uses pinned dossiers even when the business kind is short", () => {
    const result = probeCreativeReferences({
      industry: "coffee-roaster",
      registry,
      repositoryRoot: root,
      referenceDossierIds: [
        "web-architecture-indie-interiors",
        "lapa-mesh-architects-editorial",
        "web-architecture-simpson-studio",
      ],
    });
    expect(result).toMatchObject({ available: true, routes: 3 });
  });

  it("fails an unknown pin instead of reporting a shortage", () => {
    expect(() =>
      probeCreativeReferences({
        industry: "coffee-roaster",
        registry,
        repositoryRoot: root,
        referenceDossierIds: ["not-a-real-dossier"],
      }),
    ).toThrow(/Unknown reference dossier ID/u);
  });

  it("rejects a trailing empty pin from the CLI", () => {
    const result = spawnSync(
      process.execPath,
      [
        "scripts/reference-availability.mjs",
        "--industry",
        "coffee-roaster",
        "--reference-dossier-ids",
        "web-architecture-indie-interiors,",
      ],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("must not be empty");
  });
});
