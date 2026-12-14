import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildQuestionnaire,
  collectFacts,
  findWarnings,
  mapEmbedUrl,
  officeArea,
  parseLaunchFile,
  parsePlaybook,
  runKit,
  slugify,
} from "../scripts/sitelaunch-build-kit.mjs";

const FIX = join(__dirname, "fixtures", "sitelaunch-build-kit");
const playbookPath = join(FIX, "playbook.example.md");
const launchFilePath = join(FIX, "launch-file.example.txt");
const launch = () => parseLaunchFile(readFileSync(launchFilePath, "utf8"));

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

  it("refuses duplicate page slugs and asks for explicit ones", () => {
    expect(() => collectFacts(launch(), { areas: "Kansas City, KS; Kansas City, MO" })).toThrow(/Duplicate page slugs.*--areas/);
    expect(() => collectFacts(launch(), { services: "Repair (residential); Repair (commercial)" })).toThrow(/--services/);
    expect(collectFacts(launch(), { areas: "Kansas City, KS|kansas-city-ks; Kansas City, MO|kansas-city-mo" }).areas).toHaveLength(2);
  });

  it("reads the state with or without a ZIP code, falling back to the primary city", () => {
    const lf = launch();
    lf.brief.questionnaire.business.address = "12 Mill St, Springfield, OR";
    expect(buildQuestionnaire(lf, collectFacts(lf))).toContain("- State: OR");
    lf.brief.questionnaire.business.address = "UNKNOWN";
    expect(buildQuestionnaire(lf, collectFacts(lf))).toContain("- State: OR");
  });

  it("keeps service descriptions and the chosen towns when overrides are used", () => {
    const lf = launch();
    const facts = collectFacts(lf, { services: "Drain cleaning|drains", areas: "Springfield, OR|springfield; Eugene, OR|eugene" });
    const q = buildQuestionnaire(lf, facts);
    expect(q).toContain("  - Drain cleaning: Clearing kitchen, bath and main drains.");
    expect(q).toContain("- Additional cities / areas served: Eugene, OR\n");
    expect(q).not.toContain("Valley region");
  });

  it("labels intake brand values by their source", () => {
    const lf = launch();
    const q = buildQuestionnaire(lf, collectFacts(lf));
    expect(q).toContain("- Primary brand color: #1d4ed8 (drafted from old site)");
    expect(q).toContain("- Secondary brand color: #0f172a (from the intake, prefilled from the old site)");
    expect(q).toContain("- Accent color: UNKNOWN\n");
  });

  it("places the office map on the office town's page, whatever the order", () => {
    const facts = collectFacts(launch(), { areas: "Eugene, OR|eugene; Springfield, OR|springfield" });
    expect(officeArea(facts)?.slug).toBe("springfield");
    expect(officeArea(collectFacts(launch(), { areas: "Eugene, OR|eugene" }))).toBeUndefined();
  });

  it("slugifies names", () => {
    expect(slugify("Plumbing (drains and sewers)")).toBe("plumbing");
    expect(slugify("Heating & Cooling")).toBe("heating-and-cooling");
  });
});
