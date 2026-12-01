import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RESEARCH = path.resolve("docs/design-direction/inspora-2026-12-01.md");

const PACK_IDS = new Set([
  "cinematic-narrative",
  "bold-utility",
  "kinetic-poster",
  "stage-index",
  "editorial-ledger",
  "results-ledger",
  "season-wheel",
]);

const CONSUMABLE_FIELDS = [
  "- Domain:",
  "- Inspora:",
  "- Tags:",
  "- Mechanics:",
  "- Pack translation:",
];

describe("Inspora design research artifact", () => {
  it("records shortlisted sites with fields the later tasks can consume", () => {
    const markdown = fs.readFileSync(RESEARCH, "utf8");
    for (const heading of ["## Shortlist", "## Mechanics", "## Pack translation"])
      expect(markdown).toContain(heading);

    const entries = markdown.split(/^### /mu).slice(1);
    expect(entries.length).toBeGreaterThanOrEqual(8);

    let translatedPacks = 0;
    for (const entry of entries) {
      for (const field of CONSUMABLE_FIELDS) expect(entry).toContain(field);
      const translation = entry.match(/- Pack translation:[^\n]*/u)?.[0] ?? "";
      const ids = [...translation.matchAll(/`([a-z][a-z-]+)`/gu)].map(
        (match) => match[1],
      );
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(PACK_IDS.has(id)).toBe(true);
      translatedPacks += ids.length;
    }
    expect(translatedPacks).toBeGreaterThanOrEqual(entries.length);
  });
});
