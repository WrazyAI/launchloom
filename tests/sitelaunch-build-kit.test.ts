import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  collectFacts,
  findWarnings,
  mapEmbedUrl,
  parseLaunchFile,
  parsePlaybook,
  runKit,
  slugify,
} from "../scripts/sitelaunch-build-kit.mjs";

const FIX = join(__dirname, "fixtures", "sitelaunch-build-kit");
const playbookPath = join(FIX, "playbook.example.md");
const launchFilePath = join(FIX, "launch-file.example.ts");

describe("sitelaunch build kit", () => {
  it("parses the playbook export into rules and 20 prompts without builder notes", () => {
    const pb = parsePlaybook(readFileSync(playbookPath, "utf8"));
    expect(pb.rules).toBe("Never invent facts and keep the approved design.");
    expect(Object.keys(pb.prompts)).toHaveLength(20);
    expect(pb.prompts[1].text).toContain("[PASTE YOUR COMPLETED QUESTIONNAIRE HERE]");
    expect(pb.prompts[1].text).not.toContain("Paste this prompt");
    expect(pb.prompts[9].text).not.toContain("IMPORTANT");
    expect(pb.prompts[20].text).not.toContain("Checkpoint");
    expect(pb.prompts[20].text).not.toContain("BONUS");
  });

  it("reads the launch file even when strings contain braces", () => {
    const lf = parseLaunchFile(readFileSync(launchFilePath, "utf8"));
    expect(lf.brief.oldSiteText).toContain("braces { }");
    expect(lf.notes.businessHours).toContain("8:00 a.m.");
  });

  it("collects services, areas and warnings from the launch file", () => {
    const facts = collectFacts(parseLaunchFile(readFileSync(launchFilePath, "utf8")));
    expect(facts.services.map((s) => s.slug)).toEqual(["drain-cleaning", "water-heaters"]);
    expect(facts.areas.map((a) => a.slug)).toEqual(["springfield", "eugene", "valley-region"]);
    expect(findWarnings(facts).join("\n")).toContain('Area "Valley region"');
    expect(mapEmbedUrl(facts)).toBe(
      "https://www.google.com/maps?q=Ridgeway%20Plumbing%2C%2012%20Mill%20St%2C%20Springfield%2C%20OR%2097477&output=embed",
    );
  });

  it("honours --services and --areas overrides", () => {
    const facts = collectFacts(parseLaunchFile(readFileSync(launchFilePath, "utf8")), {
      services: "Drain cleaning|drains; Sewer lines",
      areas: "Springfield, OR|springfield",
    });
    expect(facts.services).toEqual([
      { name: "Drain cleaning", slug: "drains" },
      { name: "Sewer lines", slug: "sewer-lines" },
    ]);
    expect(findWarnings(facts).some((w) => w.includes("not a"))).toBe(false);
  });

  it("warns about the hl to CRM rewrite", () => {
    const facts = collectFacts(parseLaunchFile(readFileSync(launchFilePath, "utf8")), { name: "H.L. Bowman" });
    facts.urls.push("https://hlbowman.com");
    expect(findWarnings(facts).join("\n")).toContain('"hl"');
  });

  it("writes the questionnaire, ordered messages and run sheet", () => {
    const out = mkdtempSync(join(tmpdir(), "kit-"));
    const r = runKit({ playbookPath, launchFilePath, outDir: out });
    const files = readdirSync(join(out, "messages"));
    expect(files[0]).toBe("00-operating-rules.txt");
    expect(files).toContain("09-02-service-water-heaters.txt");
    expect(files).toContain("11-01-area-springfield.txt");
    expect(files.filter((f) => f.startsWith("18"))).toHaveLength(3);
    const brief = readFileSync(join(out, "messages", "01-fact-brief.txt"), "utf8");
    expect(brief).not.toContain("[PASTE YOUR COMPLETED QUESTIONNAIRE HERE]");
    expect(brief).toContain("- Official business name: Ridgeway Plumbing");
    expect(brief).toContain("EXISTING WEBSITE CONTENT");
    const svc = readFileSync(join(out, "messages", "09-01-service-drain-cleaning.txt"), "utf8");
    expect(svc).toContain("Service: Drain cleaning");
    expect(svc).not.toContain("[SERVICE");
    const form = readFileSync(join(out, "messages", "13-contact-and-estimate-form.txt"), "utf8");
    expect(form).toContain("Drain cleaning; Water heaters; Something else or not sure yet");
    const map = readFileSync(join(out, "messages", "14-reviews-socials-map.txt"), "utf8");
    expect(map).toContain("/areas/springfield");
    expect(readFileSync(join(out, "messages", "00-operating-rules.txt"), "utf8")).toContain("CLIENT SPELLING RULE");
    const sheet = readFileSync(join(out, "RUN-SHEET.md"), "utf8");
    expect(sheet).toContain("# Build run sheet: Ridgeway Plumbing");
    expect(sheet).toContain("`13b-connect-crm-tracking.txt`");
    for (const m of r.messages) expect(m.text).not.toContain("\u2014");
  });

  it("slugifies names", () => {
    expect(slugify("Plumbing (drains and sewers)")).toBe("plumbing");
    expect(slugify("Heating & Cooling")).toBe("heating-and-cooling");
  });
});
