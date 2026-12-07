import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildInspirationPack } from "../scripts/inspiration-registry.mjs";
import { loadReferenceDossier } from "../scripts/reference-dossier.mjs";

const ROOT = process.cwd();
const IDS = [
  "inspora-huge",
  "inspora-caractere-bois",
  "inspora-floema",
  "inspora-money-in-check",
  "inspora-greptile",
];
const HEADINGS = [
  "## visual hierarchy",
  "## page sequence",
  "## responsive translation",
  "## signature elements",
  "## prohibited patterns",
];

const registry = JSON.parse(
  fs.readFileSync(path.join(ROOT, "data/inspiration-registry.json"), "utf8"),
);
const archiveIndex = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, "data/reference-library/archive-index.json"),
    "utf8",
  ),
);

function digest(relativePath: string) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(path.join(ROOT, relativePath)))
    .digest("hex");
}

describe("Inspora archive dossiers", () => {
  it("loads three archive-only dossiers with matching capture evidence", () => {
    for (const id of IDS) {
      const base = `data/reference-library/dossiers/${id}`;
      const dossier = loadReferenceDossier(`${base}`, { repositoryRoot: ROOT });
      const manifest = JSON.parse(
        fs.readFileSync(path.join(ROOT, base, "manifest.json"), "utf8"),
      );

      expect(manifest.productionEligible).toBe(false);
      expect(manifest.archiveOnlyReason).toBeTruthy();
      expect(manifest.review?.status).toBe("reviewed");

      const prompt = fs.readFileSync(path.join(ROOT, base, "design-prompt.md"), "utf8");
      expect(prompt.length).toBeGreaterThanOrEqual(900);
      expect(prompt.length).toBeLessThanOrEqual(18000);
      for (const heading of HEADINGS) expect(prompt).toContain(heading);

      expect(dossier.evidence.desktop.sha256).toBe(
        digest(`${base}/${dossier.evidence.desktop.path}`),
      );
      expect(dossier.evidence.mobile.sha256).toBe(
        digest(`${base}/${dossier.evidence.mobile.path}`),
      );
    }
  });

  it("registers each dossier as a non-selectable archive study", () => {
    for (const id of IDS) {
      const entry = archiveIndex.entries.find(
        (item: { id: string }) => item.id === id,
      );
      expect(entry).toBeDefined();
      expect(entry.productionEligible).toBe(false);
      expect(entry.rightsBasis.kind).toBe("requester-attestation");
      expect(entry.exclusion.codes.length).toBeGreaterThan(0);

      const record = registry.records.find(
        (item: { id: string }) => item.id === id,
      );
      expect(record).toBeDefined();
      expect(record.dossierPath).toBe(`data/reference-library/dossiers/${id}`);
      expect(fs.existsSync(path.join(ROOT, record.screenshotPath))).toBe(true);
      expect(fs.existsSync(path.join(ROOT, record.mobileScreenshotPath))).toBe(true);
    }

    const pack = buildInspirationPack(
      {
        seed: "inspora-probe",
        industry: "home-care",
        styleTerms: [],
        recentReferenceIds: [],
        recentRouteSignatures: [],
      },
      registry,
      { repositoryRoot: ROOT },
    );
    const selected = JSON.stringify(pack);
    for (const id of IDS) expect(selected).not.toContain(id);
  });

  it("keeps gallery media and source markup out of retained dossiers", () => {
    for (const id of IDS) {
      const base = path.join(ROOT, "data/reference-library/dossiers", id);
      const manifest = fs.readFileSync(path.join(base, "manifest.json"), "utf8");
      const prompt = fs.readFileSync(path.join(base, "design-prompt.md"), "utf8");
      expect(`${manifest}\n${prompt}`).not.toContain("Download video");
      expect(`${manifest}\n${prompt}`).not.toContain("<html");
    }
  });
});
