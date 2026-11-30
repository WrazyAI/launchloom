import "./helpers/legacy-inference-fixtures";
import { buildRepairSpanCatalog } from "../scripts/creative-repair-spans.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyDeterministicHeroOverlay,
  applyDeterministicMediaFocusOverlay,
  collectAvailableScreenshots,
  liveGenerationId,
  selectLiveCandidateScreenshot,
  uploadLiveCandidatePreview,
  colorLiterals,
  compareRepairStates,
  defaultRepairCandidate,
  normalizeRepair,
  findingsRequirePaletteChange,
  resolveCodeAuthoringModel,
  runRenderedCreativeRepair,
  runVisualGateProcess,
  writeCandidate,
} from "../scripts/run-rendered-creative-repair.mjs";

describe("repair best-state selection", () => {
  it("prefers fewer hard failures over more passing dimensions", () => {
    const carded = { hard: 4, passing: 8, metric: 55 };
    const repaired = { hard: 0, passing: 5, metric: 45 };
    expect(compareRepairStates(repaired, carded)).toBe(true);
    expect(compareRepairStates(carded, repaired)).toBe(false);
  });

  it("uses passing dimensions and then metric when hard counts tie", () => {
    expect(
      compareRepairStates(
        { hard: 0, passing: 6, metric: 45 },
        { hard: 0, passing: 5, metric: 50 },
      ),
    ).toBe(true);
    expect(
      compareRepairStates(
        { hard: 0, passing: 5, metric: 51 },
        { hard: 0, passing: 5, metric: 50 },
      ),
    ).toBe(true);
    expect(
      compareRepairStates(
        { hard: 0, passing: 5, metric: 49 },
        { hard: 0, passing: 5, metric: 50 },
      ),
    ).toBe(false);
  });
});

describe("creative render model resolution", () => {
  it("prefers the pinned environment model over a stale session model", () => {
    expect(
      resolveCodeAuthoringModel({
        sessionModel: "openai/gpt-6-luna",
        envModel: "deepseek/deepseek-v4.1-flash",
      }),
    ).toBe("deepseek/deepseek-v4.1-flash");
  });

  it("keeps the session model when no environment pin exists", () => {
    expect(
      resolveCodeAuthoringModel({
        sessionModel: "opencode-go/deepseek-v4.1-flash",
        envModel: "",
      }),
    ).toBe("opencode-go/deepseek-v4.1-flash");
  });
});
import { inspect } from "node:util";
import { requestRepair, privateRepairRejectionEvidence } from "../scripts/creative-repair-loop.mjs";
import { RENDERED_REFERENCE_THRESHOLDS } from "../scripts/rendered-reference-fidelity.mjs";
import { contrastFailureMessages } from "../scripts/rendered-contrast.mjs";
import { validateProductionCandidateFiles } from "../scripts/production-experience-author.mjs";
import { loadReferenceDossier } from "../scripts/reference-dossier.mjs";
import {
  readGenerationCostInputs,
  summarizeGenerationCosts,
} from "../scripts/generation-cost-summary.mjs";

const roots: string[] = [];
const originalOpenRouterKey = process.env.OPENROUTER_API_KEY;
// Repair-switch isolation: tests that exercise the kill-switches must restore
// the caller's ambient configuration instead of deleting it.
const originalCreativeSwitches = {
  CREATIVE_EVIDENCE_REUSE: process.env.CREATIVE_EVIDENCE_REUSE,
  CREATIVE_REPAIR_STAGNATION: process.env.CREATIVE_REPAIR_STAGNATION,
  CREATIVE_NEAR_MISS_PREVIEW: process.env.CREATIVE_NEAR_MISS_PREVIEW,
};

afterEach(async () => {
  if (originalOpenRouterKey === undefined)
    delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalOpenRouterKey;
  for (const [key, value] of Object.entries(originalCreativeSwitches)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.unstubAllGlobals();
  await Promise.all(
    roots
      .splice(0)
      // A run may still be flushing its atomic timing write when the test
      // resolves; retry briefly on ENOTEMPTY instead of failing teardown.
      .map((root) =>
        fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
      ),
  );
});

async function fixture(candidateIds = ["candidate-a", "candidate-b"]) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "launchloom-rendered-repair-"),
  );
  roots.push(root);
  const candidates = path.join(root, "candidates");
  await fs.mkdir(path.join(root, "src"), { recursive: true });
  await fs.writeFile(
    path.join(root, "src/site.config.json"),
    JSON.stringify({ design: { experience: {} } }),
  );
  for (const candidateId of candidateIds) {
    const directory = path.join(candidates, candidateId);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(
      path.join(directory, "metadata.json"),
      JSON.stringify({ candidateId, referenceDna: { familyId: candidateId } }),
    );
    await fs.writeFile(
      path.join(directory, "Experience.jsx"),
      "export default () => null;\n",
    );
    await fs.writeFile(path.join(directory, "styles.css"), "body{}\n");
    await fs.writeFile(
      path.join(directory, "motion.js"),
      "export function mountExperienceMotion(){ return () => {}; }\n",
    );
  }
  return { root, candidates };
}

async function bindCandidateSession(
  candidatesDir: string,
  creativeSession: Record<string, any>,
) {
  for (const entry of await fs.readdir(candidatesDir, {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory()) continue;
    const metadataPath = path.join(candidatesDir, entry.name, "metadata.json");
    const metadata = JSON.parse(await fs.readFile(metadataPath, "utf8"));
    metadata.reasoning = {
      effort: creativeSession.reasoningEffort,
      recommendedEffort: creativeSession.recommendedEffort,
      mode: creativeSession.mode,
      sessionId: creativeSession.sessionId,
      policyVersion: creativeSession.reasoningPolicyVersion,
      selectorModelVersion: creativeSession.selectorModelVersion,
    };
    await fs.writeFile(metadataPath, JSON.stringify(metadata));
  }
}

function candidate(
  candidateId: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    candidateId,
    directory: candidateId,
    valid: true,
    eligible: true,
    visualScore: 92,
    distinctivenessScore: 91,
    referenceFidelity: { pass: true, score: 92 },
    renderedReferenceFidelity: {
      pass: true,
      audit: { findings: [] },
    },
    failures: [],
    ...overrides,
  };
}

function report(overrides: Record<string, unknown> = {}) {
  return {
    selectedCandidateId: "candidate-a",
    fallback: false,
    promotionReady: true,
    visualDiversity: { pass: true, pairs: [] },
    candidates: [candidate("candidate-a"), candidate("candidate-b")],
    ...overrides,
  };
}

async function writeBakeoffEvidence(options: any, value: any) {
  await fs.mkdir(options.screenshotsDir, { recursive: true });
  for (const item of value.candidates || []) {
    for (const viewport of ["desktop", "compact", "mobile"])
      await fs.writeFile(
        path.join(
          options.screenshotsDir,
          `${item.candidateId}-${viewport}.png`,
        ),
        "pixels",
      );
  }
  await fs.mkdir(path.dirname(options.reportPath), { recursive: true });
  await fs.writeFile(options.reportPath, JSON.stringify(value));
  return value;
}

async function visualGate(options: any, verdict: "pass" | "revise") {
  const value = {
    version: 1,
    mode: "verify",
    blockers:
      verdict === "pass" ? [] : [{ severity: "major", category: "hierarchy" }],
    audit: {
      verdict,
      findings:
        verdict === "pass"
          ? []
          : [
              {
                severity: "major",
                category: "hierarchy",
                viewport: "desktop",
                evidence: "Hero geometry drifted from the assigned reference.",
                recommendation: "Restore the image/type relationship.",
              },
            ],
    },
  };
  await fs.mkdir(path.dirname(options.reportPath), { recursive: true });
  await fs.writeFile(options.reportPath, JSON.stringify(value));
  return value;
}

describe("rendered creative repair orchestration", () => {

  it("passes a large inner-page repair through the real model adapter and rendered repair normalizer", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "launchloom-large-repair-contract-"));
    roots.push(root);
    const desktop = path.join(root, "desktop.png");
    await fs.writeFile(desktop, "desktop-evidence");
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
    const files = {
      experience: '<main><section data-reference-section="hero">Hero</section></main>',
      styles: `.service-title { font-size: 4rem; }\n/*${"x".repeat(21_000)}*/`,
      motion: "export function mountExperienceMotion() { return () => {}; }",
      servicePage: '<main data-service-page><h1 className="service-title">Service</h1></main>',
    };
    const fetchMock = vi.fn(async (_url: string, _options: RequestInit) => Response.json({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        edits: [{ spanId: buildRepairSpanCatalog(files).spans.find(span => span.file === "styles" && span.find.includes("font-size: 4rem;"))!.id,
          replace: buildRepairSpanCatalog(files).spans.find(span => span.file === "styles" && span.find.includes("font-size: 4rem;"))!.find.replace("font-size: 4rem;", "font-size: 3rem;") }],
      }) } }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await requestRepair({
      model: "test/model",
      referenceDna: {
        familyId: "test-editorial",
        sectionSequence: ["hero", "services", "faqs", "contact"],
        evidence: { desktopScreenshot: { path: desktop } },
      },
      findings: ["service-page typography: reduce the oversized service heading"],
      files,
      screenshots: [],
      logger: () => {},
    });
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request.response_format.json_schema.name).toBe("launchloom_creative_repair_spans");
    const repaired = normalizeRepair(response, files);
    expect(repaired.styles).toBe(files.styles.replace("font-size: 4rem;", "font-size: 3rem;"));
    for (const key of ["experience", "motion", "servicePage"] as const)
      expect(repaired[key]).toBe(files[key]);
  });

  it("keeps authored inner pages when a repair response omits or empties them", () => {
    const current = {
      experience: "experience",
      styles: "styles",
      motion: "motion",
      servicePage: '<main data-service-page><h1>Service</h1></main>',
      locationPage: '<main data-location-page><h1>Location</h1></main>',
    };
    const repaired = normalizeRepair(
      {
        experience: "experience-fixed",
        styles: "styles-fixed",
        motion: "motion-fixed",
        servicePage: '<main data-service-page><h1>Service fixed</h1></main>',
        locationPage: "",
      },
      current,
    );
    expect(repaired.servicePage).toContain("Service fixed");
    expect(repaired.locationPage).toBe(current.locationPage);

    const unchanged = normalizeRepair(
      { experience: "a", styles: "b", motion: "c" },
      current,
    );
    expect(unchanged.servicePage).toBe(current.servicePage);
    expect(unchanged.locationPage).toBe(current.locationPage);
    expect(unchanged).not.toHaveProperty("servicesIndexPage");
  });
  it("sends authored styles, not managed contrast corrections, to the repair model", async () => {
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-repair-corrections-"),
    );
    roots.push(root);
    const desktop = path.join(root, "reference.png");
    await fs.writeFile(desktop, "reference-evidence");
    const candidateDir = path.join(root, "candidate-a");
    await fs.mkdir(candidateDir);
    const authoredStyles =
      ':root { --ll-creative-paper: #f8f6f0; } [data-reference-section="hero"] h1 { color: #14201d; }';
    const corrections = [
      "/* launchloom: bounded rendered contrast corrections */",
      '[data-reference-section="hero"] p{--ll-creative-auto-text:#101010;color:var(--ll-creative-auto-text)!important}',
      "/* launchloom: end bounded rendered contrast corrections */",
    ].join("\n");
    const files = {
      experience:
        'export default function Experience({ content }) { return <main><section data-reference-section="hero"><h1>{content.hero.heading}</h1></section><section data-reference-section="services">Services</section><section data-reference-section="contact">Contact</section></main>; }',
      styles: authoredStyles,
      motion:
        "export function mountExperienceMotion(runtime) { if (runtime?.reducedMotion) return () => {}; return () => {}; }",
    };
    await fs.writeFile(
      path.join(candidateDir, "metadata.json"),
      JSON.stringify({
        candidateId: "candidate-a",
        referenceDna: {
          familyId: "test-editorial",
          sectionSequence: ["hero", "services", "contact"],
          evidence: { desktopScreenshot: { path: desktop } },
        },
      }),
    );
    await fs.writeFile(
      path.join(candidateDir, "content-manifest.json"),
      JSON.stringify({ values: {}, tokens: [] }),
    );
    for (const [name, value] of Object.entries({
      "Experience.jsx": files.experience,
      "styles.css": `${authoredStyles}\n${corrections}\n`,
      "motion.js": files.motion,
    }))
      await fs.writeFile(path.join(candidateDir, name), value);

    let requestBody = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: { body?: unknown }) => {
        requestBody = String(init?.body || "");
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { content: JSON.stringify(files) },
            },
          ],
          usage: { completion_tokens: 32 },
        });
      }),
    );

    // The fixture may still be rejected for unrelated contract reasons; the
    // regression under test is what the model is asked to rewrite.
    await defaultRepairCandidate({
      candidateDir,
      findings: ["contrast fail: hero body copy"],
      screenshots: [],
      model: "test/model",
    }).catch(() => {});

    // Machine-generated corrections are regenerated from the next render. Asking
    // the model to reproduce them sent a 92k payload for a 24k authored file and
    // produced truncated, syntactically invalid repair output.
    expect(requestBody).not.toContain(
      "/* launchloom: bounded rendered contrast corrections */",
    );
    expect(requestBody).not.toContain("--ll-creative-auto-text");
    // A rejected repair must never destroy the evidence on disk.
    expect(
      await fs.readFile(path.join(candidateDir, "styles.css"), "utf8"),
    ).toContain("launchloom: bounded rendered contrast corrections");
  });

  it("rejects full-file human repair output before changing candidate files", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-repair-full-file-rejection-"),
    );
    roots.push(root);
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
    const desktop = path.join(root, "reference.png");
    await fs.writeFile(desktop, "reference-evidence");
    const candidateDir = path.join(root, "candidate-a");
    await fs.mkdir(candidateDir);
    const originalFiles = {
      experience: `export default function Experience({ content }) { return <main><section data-reference-section="hero"><h1>{content.hero.heading}</h1></section><section id="services" data-reference-section="services">Services</section><section id="faqs" data-reference-section="faqs">FAQs</section><section id="contact" data-reference-section="contact">Contact</section></main>; }`,
      styles: '[data-reference-section="hero"] h1 { font-size: 4rem; }',
      motion:
        "export function mountExperienceMotion(runtime) { if (runtime?.reducedMotion) return () => {}; return () => {}; }",
    };
    await fs.writeFile(
      path.join(candidateDir, "metadata.json"),
      JSON.stringify({
        candidateId: "candidate-a",
        referenceDna: {
          familyId: "test-editorial",
          sectionSequence: ["hero", "services", "faqs", "contact"],
          evidence: { desktopScreenshot: { path: desktop } },
        },
        creativeRepairScope: {
          version: 1,
          sectionIds: ["hero"],
          allowMotion: false,
          requestText: "Improve the hero layout.",
        },
      }),
    );
    await fs.writeFile(
      path.join(candidateDir, "content-manifest.json"),
      JSON.stringify({ values: {}, tokens: [] }),
    );
    for (const [name, value] of Object.entries({
      "Experience.jsx": originalFiles.experience,
      "styles.css": originalFiles.styles,
      "motion.js": originalFiles.motion,
    }))
      await fs.writeFile(path.join(candidateDir, name), value);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: "stop",
                  message: {
                    content: JSON.stringify({
                      experience: "whole replacement",
                      styles: "whole replacement",
                      motion: "whole replacement",
                    }),
                  },
                },
              ],
            }),
          ),
      ),
    );

    await expect(
      defaultRepairCandidate({
        candidateDir,
        findings: [
          {
            category: "human-review-feedback",
            message: "Improve the hero layout.",
          },
        ],
        screenshots: [],
        model: "test/model",
      }),
    ).rejects.toThrow(
      /must return bounded literal edits, not complete files/iu,
    );

    for (const [name, value] of Object.entries({
      "Experience.jsx": originalFiles.experience,
      "styles.css": originalFiles.styles,
      "motion.js": originalFiles.motion,
    }))
      expect(await fs.readFile(path.join(candidateDir, name), "utf8")).toBe(
        value,
      );
  });

  it("scopes palette changes to findings that ask for them", () => {
    expect(findingsRequirePaletteChange([
      { category: "repair-output-rejected", evidence: "Restore the passing palette color values and fix source validation." },
    ])).toBe(false);
    expect(findingsRequirePaletteChange([
      { category: "human-review-feedback", message: "Make this warmer." },
    ])).toBe(true);
    expect(
      findingsRequirePaletteChange([
        { category: "imagery", message: "The later image is generic." },
      ]),
    ).toBe(false);
    expect(
      findingsRequirePaletteChange([
        {
          category: "imagery",
          message:
            "The pale, low-contrast background image loses the hero hierarchy.",
        },
      ]),
    ).toBe(false);
    expect(
      findingsRequirePaletteChange([
        { category: "palette-adherence", message: "The page floods the brand surface." },
      ]),
    ).toBe(true);
    expect(
      findingsRequirePaletteChange([
        "rendered-reference dimension paletteAdherence scored 32 and must reach 80.",
      ]),
    ).toBe(true);
    expect(
      findingsRequirePaletteChange([
        "Rendered-reference measurements already at their thresholds must not regress during this repair: paletteAdherence 91, imagery 88.",
      ]),
    ).toBe(false);
    // Removing the failing hero card's fill is the requested structural
    // change, not an unprompted repaint.
    expect(
      findingsRequirePaletteChange([
        "hero copy is a large bordered card covering 47% of the hero area (90% width, 52% height); the assigned image-led reference floats the headline in the image's negative space.",
      ]),
    ).toBe(true);
    expect(
      colorLiterals("a { color: #FFF; background: rgb(1, 2, 3); }"),
    ).toEqual(["#fff", "rgb(1,2,3)"]);
  });

  it("recognizes the exact contrast findings emitted by the current bakeoff producer", () => {
    const base = {
      route: "/",
      viewport: "desktop",
      state: "default",
      selector: "body > main:nth-of-type(1) > p:nth-of-type(1)",
      kind: "text",
      text: "Low contrast copy",
      minimum: 4.5,
      ratio: 2.1,
      color: "#777777",
      background: "#eeeeee",
      issues: [],
    };
    const failed = contrastFailureMessages({
      findings: [{ ...base, status: "fail" }],
    });
    expect(failed[0]).toMatch(/^contrast fail: \/ desktop default body > main/u);
    expect(findingsRequirePaletteChange(failed)).toBe(true);
    const unresolved = contrastFailureMessages({
      findings: [{ ...base, status: "unresolved", ratio: null }],
    });
    expect(unresolved[0]).toMatch(/^contrast unresolved: \//u);
    expect(findingsRequirePaletteChange(unresolved)).toBe(true);
    const control = contrastFailureMessages({
      findings: [
        {
          ...base,
          selector: "control",
          kind: "focus",
          status: "fail",
        },
      ],
    });
    expect(findingsRequirePaletteChange(control)).toBe(false);
  });

  it("uses the issue id for full runs and the exact attempt for focused runs", () => {
    expect(
      liveGenerationId({ TRACK_PROFILE: "full", TRACK_ISSUE: "217" }),
    ).toBe("issue:217");
    expect(
      liveGenerationId({
        TRACK_PROFILE: "creative-only",
        GITHUB_RUN_ID: "9001",
        GITHUB_RUN_ATTEMPT: "2",
      }),
    ).toBe("github:9001:2");
    expect(liveGenerationId({ TRACK_PROFILE: "full" })).toBe("");
  });

  it("selects the strongest rendered candidate with a viewport capture", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ll-live-hero-"));
    try {
      await fs.writeFile(
        path.join(dir, "candidate-b-desktop-viewport.png"),
        "image",
      );
      const selected = selectLiveCandidateScreenshot(
        {
          selectedCandidateId: null,
          candidates: [
            { candidateId: "candidate-a", visualScore: 40 },
            { candidateId: "candidate-b", visualScore: 60 },
          ],
        },
        dir,
      );
      expect(selected).toEqual({
        candidateId: "candidate-b",
        file: path.join(dir, "candidate-b-desktop-viewport.png"),
      });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("uploads the live candidate hero and records a refreshing stage event", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ll-live-hero-"));
    try {
      await fs.writeFile(
        path.join(dir, "candidate-b-desktop-viewport.png"),
        "image",
      );
      const uploads: any[] = [];
      const records: any[] = [];
      const result = await uploadLiveCandidatePreview({
        report: {
          selectedCandidateId: null,
          candidates: [
            { candidateId: "candidate-a", visualScore: 40 },
            { candidateId: "candidate-b", visualScore: 60 },
          ],
        },
        screenshotsDir: dir,
        env: {
          GENERATION_TRACKING_SECRET: "secret",
          LAUNCHLOOM_API_URL: "https://api.example.test",
          TRACK_PROFILE: "creative-only",
          TRACK_ISSUE: "217",
          GITHUB_RUN_ID: "9001",
          GITHUB_RUN_ATTEMPT: "2",
        },
        upload: async (input: any) => {
          uploads.push(input);
        },
        record: async (input: any) => {
          records.push(input);
        },
      });
      expect(result).toEqual({
        uploaded: true,
        generationId: "github:9001:2",
        candidateId: "candidate-b",
      });
      expect(uploads).toHaveLength(1);
      expect(uploads[0]).toMatchObject({
        api: "https://api.example.test",
        generationId: "github:9001:2",
        heroFile: path.join(dir, "candidate-b-desktop-viewport.png"),
      });
      expect(records[0]).toMatchObject({
        stage: "creative_render",
        status: "running",
        issue: "217",
      });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("skips the live hero upload when tracking is not configured", async () => {
    expect(
      await uploadLiveCandidatePreview({
        report: { candidates: [] },
        screenshotsDir: "/tmp",
        env: {},
      }),
    ).toEqual({ uploaded: false, reason: "tracking-disabled" });
  });

  it("applies the deterministic hero overlay once for a large-card finding", async () => {
    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-hero-overlay-"),
    );
    try {
      await fs.writeFile(
        path.join(dir, "styles.css"),
        "body { color: #111; }",
      );
      const finding =
        "hero copy is a large bordered card covering 50% of the hero area";
      const first = await applyDeterministicHeroOverlay({
        candidateDir: dir,
        findings: [finding],
      });
      expect(first.applied).toBe(true);
      const css = await fs.readFile(path.join(dir, "styles.css"), "utf8");
      expect(css).toContain("bounded hero overlay correction");
      expect(css).toContain("[data-hero-copy]");
      expect(css).toContain("body { color: #111; }");
      const second = await applyDeterministicHeroOverlay({
        candidateDir: dir,
        findings: [finding],
      });
      expect(second.applied).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("applies the hero overlay for a solid dark copy panel finding", async () => {
    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-hero-panel-"),
    );
    try {
      await fs.writeFile(
        path.join(dir, "styles.css"),
        "body { color: #111; }",
      );
      const result = await applyDeterministicHeroOverlay({
        candidateDir: dir,
        findings: [
          "The hero uses a full-width image but places copy in a solid dark panel over the left third rather than anchoring a project title and compact metadata near the image's lower edge.",
        ],
      });
      expect(result.applied).toBe(true);
      const css = await fs.readFile(path.join(dir, "styles.css"), "utf8");
      expect(css).toContain("bounded hero overlay correction");
      expect(css).toContain("[data-hero-copy]");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("applies the media focus plate once for a contrast finding", async () => {
    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-media-focus-"),
    );
    try {
      await fs.writeFile(
        path.join(dir, "styles.css"),
        "body { color: #111; }",
      );
      const finding =
        'contrast fail: / desktop focus body > header > nav > a focus "Services" (2.124; required 3); foreground #f7f9f5, background variable';
      const first = await applyDeterministicMediaFocusOverlay({
        candidateDir: dir,
        findings: [finding],
      });
      expect(first.applied).toBe(true);
      const css = await fs.readFile(path.join(dir, "styles.css"), "utf8");
      expect(css).toContain("bounded media focus plate");
      expect(css).toContain("outline-offset: -3px !important");
      expect(css).toContain("body { color: #111; }");
      const second = await applyDeterministicMediaFocusOverlay({
        candidateDir: dir,
        findings: [finding],
      });
      expect(second.applied).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("applies the same paint pass for an inner-page heading drift", async () => {
    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-heading-anchor-"),
    );
    try {
      await fs.writeFile(
        path.join(dir, "styles.css"),
        "body { color: #111; }",
      );
      const result = await applyDeterministicMediaFocusOverlay({
        candidateDir: dir,
        findings: [
          "service-page desktop: service page heading typeface drifts from the homepage typeface",
        ],
      });
      expect(result.applied).toBe(true);
      const css = await fs.readFile(path.join(dir, "styles.css"), "utf8");
      expect(css).toContain('body[data-ll-route="/"] [data-hero] h1');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("does not apply the focus plate when no contrast finding exists", async () => {
    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-media-focus-none-"),
    );
    try {
      await fs.writeFile(
        path.join(dir, "styles.css"),
        "body { color: #111; }",
      );
      const result = await applyDeterministicMediaFocusOverlay({
        candidateDir: dir,
        findings: ["The rendered hero is too tall."],
      });
      expect(result.applied).toBe(false);
      expect(await fs.readFile(path.join(dir, "styles.css"), "utf8")).toBe(
        "body { color: #111; }",
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("does not replay a deterministic repair after a hill-climb rollback", async () => {
    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-hero-overlay-rollback-"),
    );
    try {
      const original = "body { color: #111; }";
      await fs.writeFile(path.join(dir, "styles.css"), original);
      const finding =
        "hero copy is a large bordered card covering 50% of the hero area";
      const seenKeys = new Set<string>();
      const first = await applyDeterministicHeroOverlay({
        candidateDir: dir,
        findings: [finding],
        seenKeys,
      });
      expect(first.applied).toBe(true);
      await fs.writeFile(path.join(dir, "styles.css"), original);
      const afterRollback = await applyDeterministicHeroOverlay({
        candidateDir: dir,
        findings: [finding],
        seenKeys,
      });
      expect(afterRollback).toMatchObject({ applied: false, skipped: true });
      expect(await fs.readFile(path.join(dir, "styles.css"), "utf8")).toBe(
        original,
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });


  it("rejects an automated repair that repaints a passing palette", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-palette-guard-"),
    );
    roots.push(root);
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
    const desktop = path.join(root, "reference.png");
    await fs.writeFile(desktop, "reference-evidence");
    const candidateDir = path.join(root, "candidate-a");
    await fs.mkdir(candidateDir);
    const originalFiles = {
      experience: `import { LeadForm } from "@launchloom/runtime";
export default function Experience({ content, runtime }) { return <main><section data-reference-section="hero" data-hero><h1>{content.hero.heading}</h1><a href="#contact" data-early-conversion>{content.hero.primaryLabel}</a></section><section id="services" data-reference-section="services">Services</section><section id="faqs" data-reference-section="faqs">FAQs</section><section id="contact" data-reference-section="contact"><LeadForm content={content} runtime={runtime} /></section></main>; }`,
      styles:
        ':root { --ll-creative-paper: #f8f6f0; } [data-reference-section="hero"] h1 { color: #14201d; }',
      motion:
        "export function mountExperienceMotion(runtime) { if (runtime?.reducedMotion) return () => {}; return () => {}; }",
    };
    await fs.writeFile(
      path.join(candidateDir, "metadata.json"),
      JSON.stringify({
        candidateId: "candidate-a",
        referenceDna: {
          familyId: "test-editorial",
          sectionSequence: ["hero", "services", "faqs", "contact"],
          evidence: { desktopScreenshot: { path: desktop } },
        },
      }),
    );
    await fs.writeFile(
      path.join(candidateDir, "content-manifest.json"),
      JSON.stringify({ values: {}, tokens: [] }),
    );
    for (const [name, value] of Object.entries({
      "Experience.jsx": originalFiles.experience,
      "styles.css": originalFiles.styles,
      "motion.js": originalFiles.motion,
    }))
      await fs.writeFile(path.join(candidateDir, name), value);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: "stop",
                  message: {
                    content: JSON.stringify({
                      experience: originalFiles.experience,
                      styles:
                        ':root { --ll-creative-paper: #101010; } [data-reference-section="hero"] h1 { color: #000000; }',
                      motion: originalFiles.motion,
                    }),
                  },
                },
              ],
            }),
          ),
      ),
    );

    const rejected = await defaultRepairCandidate({
      candidateDir,
      findings: [{ category: "imagery", message: "A generic stock image appears on an image-independent reference." }],
      screenshots: [], model: "test/model",
    }).catch(error => error);
    expect(rejected).toMatchObject({ code: "CREATIVE_REPAIR_OUTPUT_REJECTED", message: "Creative repair output rejected by source validation." });
    expect(privateRepairRejectionEvidence(rejected)?.validationMessage).toMatch(/palette/iu);

    expect(await fs.readFile(path.join(candidateDir, "styles.css"), "utf8")).toBe(
      originalFiles.styles,
    );
  });

  it("makes source-validation retries repair only the rejected syntax without redesigning passing styles", async () => {
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-validation-only-repair-"),
    );
    roots.push(root);
    const desktop = path.join(root, "reference.png");
    await fs.writeFile(desktop, "reference-evidence");
    const files = {
      experience: "export default function Experience({ content }) { return <main><h1>{content.hero.heading}</h1></main>; }",
      styles: ':root { --ll-creative-paper: #f8f6f0; } [data-reference-section="hero"] h1 { color: #14201d; }',
      motion: "export function mountExperienceMotion(runtime) { if (runtime?.reducedMotion) return () => {}; return () => {}; }",
    };
    let repairPrompt = "";
    const fetchMock = vi.fn(async (_input: unknown, init?: { body?: unknown }) => {
      repairPrompt = String(init?.body || "");
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(files) } }],
        usage: { completion_tokens: 32 },
      });
    });

    await requestRepair({
      referenceDna: {
        familyId: "test-editorial",
        referenceName: "Test editorial reference",
        sectionSequence: ["hero", "services", "faqs", "contact"],
        evidence: { desktopScreenshot: { path: desktop } },
      },
      findings: [
        {
          category: "rendered-reference-fidelity",
          message: "The hero geometry has a visual mismatch with the reference.",
        },
        {
          category: "repair-output-rejected",
          message: "The previous repair failed deterministic source validation.",
          evidence: "<css input>:212:1: Unclosed block",
          recommendation: "Fix only the source-validation error, then rerun all gates.",
        },
      ],
      model: "test/model",
      files,
      screenshots: [],
      contentManifest: { values: {}, tokens: [] },
      fetchImpl: fetchMock as any,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = JSON.parse(repairPrompt);
    const repairText = request.messages
      .flatMap((message: any) => Array.isArray(message.content) ? message.content : [])
      .filter((part: any) => part.type === "text")
      .map((part: any) => part.text)
      .join("\n");
    expect(repairText).toContain("VALIDATION-ONLY RETRY");
    expect(repairText).toContain("<css input>:212:1: Unclosed block");
    expect(repairText).toMatch(/do not redesign or address visual findings in this retry/iu);
    expect(repairText).toContain("Preserve every existing color declaration and palette token");
    expect(repairText).not.toContain("You may change composition, layout, hierarchy");
  });

  it("retries a rejected repair output once within the candidate's cycle budget", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const repairFindings: any[][] = [];
    const excludedCandidates: string[][] = [];
    let bakeoffCalls = 0;
    const rejection = new Error(
      "Creative repair output rejected by source validation: the early conversion anchor was removed.",
    );
    Object.assign(rejection, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 2,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        excludedCandidates.push(options.excludedCandidateIds || []);
        if (options.excludedCandidateIds?.includes("candidate-a"))
          throw new Error(
            "No creative candidates remain after exclusions: candidate-a.",
          );
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({
                selectedCandidateId: null,
                candidates: [
                  candidate("candidate-a", {
                    valid: false,
                    eligible: false,
                    failures: ["Rendered candidate needs repair."],
                  }),
                ],
              })
            : report({
                selectedCandidateId: "candidate-a",
                candidates: [candidate("candidate-a")],
              }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ findings }: any) => {
        repairFindings.push(findings);
        if (repairFindings.length === 1) throw rejection;
      },
      promoteImpl: async ({ candidateDir }: any) => ({
        candidateId: path.basename(candidateDir),
      }),
    });

    expect(result.status).toBe("passed");
    expect(repairFindings).toHaveLength(2);
    expect(repairFindings[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "repair-output-rejected",
          evidence: expect.stringContaining(
            "early conversion anchor was removed",
          ),
        }),
      ]),
    );
    expect(excludedCandidates).toEqual([[], []]);
  });

  it.each([3, 99])("caps an exhausted requested %i-cycle repair budget at three applied repairs", async (requested) => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let repairCalls = 0;
    let bakeoffCalls = 0;
    await expect(runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: requested,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        expect(options.allowContrastRepair).toBe(true);
        // Vary the blocker text per call so the budget cap is exercised
        // independently of the no-progress stagnation guard.
        return writeBakeoffEvidence(options, report({
          selectedCandidateId: null,
          candidates: [candidate("candidate-a", {
            valid: false, eligible: false,
            failures: [`Rendered candidate needs repair (round ${bakeoffCalls}).`],
          })],
        }));
      },
      repairCandidateImpl: async () => { repairCalls += 1; },
      promoteImpl: async () => { throw new Error("Must not promote an exhausted candidate"); },
    })).rejects.toThrow("3-cycle repair budget is exhausted");
    expect(repairCalls).toBe(3);
    expect(bakeoffCalls).toBe(4);
  });

  it("keeps unspent applied-repair cycles after a contract rejection", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;
    let repairCalls = 0;

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 2,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls <= 2
            ? report({
                selectedCandidateId: null,
                candidates: [
                  candidate("candidate-a", {
                    valid: false,
                    eligible: false,
                    failures: ["Rendered candidate needs repair."],
                  }),
                ],
              })
            : report({
                selectedCandidateId: "candidate-a",
                candidates: [candidate("candidate-a")],
              }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async () => {
        repairCalls += 1;
        if (repairCalls === 1) {
          const error = new Error(
            "Creative repair edit 7 source fragment must match exactly once in experience.",
          );
          Object.assign(error, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });
          throw error;
        }
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(repairCalls).toBe(3);
    expect(result.rejectedCandidates).toEqual({});
  });

  it("repairs a selected candidate after the reference budget is spent", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;
    let gateCalls = 0;
    const repairs: any[][] = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({
                selectedCandidateId: null,
                candidates: [
                  candidate("candidate-a", {
                    valid: false,
                    eligible: false,
                    failures: ["Rendered candidate needs repair."],
                  }),
                ],
              })
            : report({
                selectedCandidateId: "candidate-a",
                candidates: [candidate("candidate-a")],
              }),
        );
      },
      runVisualGateImpl: async (options: any) => {
        gateCalls += 1;
        return visualGate(options, gateCalls === 1 ? "revise" : "pass");
      },
      repairCandidateImpl: async ({ findings }: any) => {
        repairs.push(findings);
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(3);
    expect(gateCalls).toBe(2);
    expect(repairs).toHaveLength(2);
    expect(
      repairs[1].some((finding: any) => finding?.category === "hierarchy"),
    ).toBe(true);
  });


  it("repairs a regressed candidate from its best measured state", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const candidateDir = path.join(candidates, "candidate-a");
    const experiencePath = path.join(candidateDir, "Experience.jsx");
    const originalSource = await fs.readFile(experiencePath, "utf8");
    let bakeoffCalls = 0;
    const seenAtRepair: string[] = [];
    const repairFindings: string[] = [];
    const seenInteractionDigests: string[] = [];

    const failing = (score: number) =>
      report({
        selectedCandidateId: null,
        candidates: [
          candidate("candidate-a", {
            interactionEvidence: {
              version: 1,
              candidateId: "candidate-a",
              sourceDigest: (score === 38 ? "b" : "a").repeat(64),
              observations: [], pairs: [], failures: [],
            },
            valid: false,
            eligible: false,
            failures: ["Rendered candidate needs repair."],
            referenceFidelity: { pass: false, score },
            renderedReferenceFidelity: {
              pass: false,
              score,
              audit: {
                verdict: "revise",
                overallScore: score,
                scores: { servicePresentation: score, spatialRhythm: score },
                findings: [],
              },
            },
          }),
        ],
      });

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 2,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? failing(60)
            : bakeoffCalls === 2
              ? failing(38)
              : report({
                  selectedCandidateId: "candidate-a",
                  candidates: [candidate("candidate-a")],
                }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ findings, interactionEvidence }: any) => {
        seenInteractionDigests.push(interactionEvidence?.sourceDigest);
        seenAtRepair.push(await fs.readFile(experiencePath, "utf8"));
        repairFindings.push(findings.join("\n"));
        await fs.writeFile(
          experiencePath,
          `export default () => "repaired-${seenAtRepair.length}";\n`,
        );
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(seenAtRepair).toHaveLength(2);
    expect(seenAtRepair[1]).toBe(originalSource);
    expect(seenInteractionDigests).toEqual(["a".repeat(64), "a".repeat(64)]);
    expect(repairFindings[1]).toContain("must not regress");
    expect(repairFindings[1]).toContain("overall 60");
    expect(repairFindings[1]).not.toContain("scored 38");
  });

  it("prefers the snapshot with more passing measurements when scores tie", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const candidateDir = path.join(candidates, "candidate-a");
    const experiencePath = path.join(candidateDir, "Experience.jsx");
    let bakeoffCalls = 0;
    const seenAtBakeoff: string[] = [];

    const state = (
      scores: Record<string, number>,
      overall: number,
    ) =>
      report({
        selectedCandidateId: null,
        candidates: [
          candidate("candidate-a", {
            valid: false,
            eligible: false,
            failures: ["Rendered candidate needs repair."],
            referenceFidelity: { pass: false, score: overall },
            renderedReferenceFidelity: {
              pass: false,
              score: overall,
              audit: {
                verdict: "revise",
                overallScore: overall,
                scores,
                findings: [],
              },
            },
          }),
        ],
      });

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 2,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        seenAtBakeoff.push(await fs.readFile(experiencePath, "utf8"));
        const outcome =
          bakeoffCalls === 1
            ? state({ spatialRhythm: 76, servicePresentation: 77, paletteAdherence: 32 }, 76)
            : bakeoffCalls === 2
              ? state(
                  {
                    spatialRhythm: 76,
                    servicePresentation: 77,
                    paletteAdherence: 91,
                    interactionEvidence: 66,
                  },
                  76,
                )
              : bakeoffCalls === 3
                ? state({ spatialRhythm: 60, paletteAdherence: 30 }, 70)
                : report({
                    selectedCandidateId: "candidate-a",
                    candidates: [candidate("candidate-a")],
                  });
        return writeBakeoffEvidence(options, outcome);
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async () => {
        const step = seenAtBakeoff.length;
        await fs.writeFile(
          experiencePath,
          `export default () => "state-${step}";\n`,
        );
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    // The third bakeoff regressed the candidate; the final restore must use
    // the second state (three passing measurements), not the first (one).
    expect(seenAtBakeoff[3]).toBe(`export default () => "state-1";\n`);
  });

  it("targets repairs with the rendered fidelity dimensions that miss their thresholds", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const repairFindings: any[][] = [];
    let bakeoffCalls = 0;

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 2,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({
                selectedCandidateId: null,
                candidates: [
                  candidate("candidate-a", {
                    valid: false,
                    eligible: false,
                    failures: ["Rendered candidate needs repair."],
                    renderedReferenceFidelity: {
                      pass: false,
                      audit: {
                        verdict: "revise",
                        overallScore: 74,
                        scores: {
                          heroGeometry: 87,
                          typography: 82,
                          spatialRhythm: 75,
                          imagery: 88,
                          servicePresentation: 72,
                          navigation: 78,
                          ctaPlacement: 91,
                          mobileRecomposition: 83,
                          interactionEvidence: 65,
                          paletteAdherence: 56,
                          artDirection: 84,
                        },
                        findings: [],
                      },
                    },
                  }),
                ],
              })
            : report({
                selectedCandidateId: "candidate-a",
                candidates: [candidate("candidate-a")],
              }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ findings }: any) => {
        repairFindings.push(findings);
      },
      promoteImpl: async ({ candidateDir }: any) => ({
        candidateId: path.basename(candidateDir),
      }),
    });

    const findings = repairFindings[0].join("\n");
    // overall 74 is above the calibrated scalar bar (47): no overall line,
    // only the advisory dimension misses and the no-regression guard.
    expect(findings).not.toContain("rendered-reference overall fidelity scored");
    expect(findings).toContain(
      "rendered-reference dimension paletteAdherence scored 56 and must reach 80",
    );
    expect(findings).toContain(
      `rendered-reference dimension servicePresentation scored 72 and must reach ${RENDERED_REFERENCE_THRESHOLDS.servicePresentation}`,
    );
    expect(findings).not.toContain("dimension heroGeometry scored");
    expect(findings).toContain(
      "measurements already at their thresholds must not regress",
    );
    expect(findings).toContain("heroGeometry 87");
    expect(result.status).toBe("passed");
  });

  it("keeps preview available when one candidate repair violates its sealed-content contract", async () => {
    const { root, candidates } = await fixture([
      "candidate-a",
      "candidate-b",
      "candidate-c",
    ]);
    const rejectedCandidateSource = await fs.readFile(
      path.join(candidates, "candidate-c", "Experience.jsx"),
      "utf8",
    );
    const firstPass = ["candidate-a", "candidate-b", "candidate-c"].map(
      (candidateId) =>
        candidate(candidateId, {
          valid: false,
          eligible: false,
          referenceFidelity: { pass: false, score: 30 },
          renderedReferenceFidelity: { pass: false, audit: { findings: [] } },
          failures: ["Rendered candidate needs repair."],
        }),
    );
    const bakeoffExclusions: string[][] = [];
    const bakeoffUnselectable: string[][] = [];
    const repairCalls: string[] = [];
    const promotions: string[] = [];
    let bakeoffCalls = 0;

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        bakeoffExclusions.push(options.excludedCandidateIds || []);
        bakeoffUnselectable.push(options.unselectableCandidateIds || []);
        return writeBakeoffEvidence(
          options,
          bakeoffCalls <= 3
            ? report({ selectedCandidateId: null, candidates: firstPass })
            : report({
                selectedCandidateId: "candidate-b",
                candidates: [
                  candidate("candidate-a"),
                  candidate("candidate-b"),
                ],
              }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ candidateId }: any) => {
        repairCalls.push(candidateId);
        if (candidateId === "candidate-c") {
          const error = new Error(
            "Reference-safe source validation failed: Required sealed token content.hero.image does not flow into output.",
          );
          Object.assign(error, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });
          throw error;
        }
      },
      promoteImpl: async ({ candidateDir }: any) => {
        promotions.push(path.basename(candidateDir));
        return { candidateId: "candidate-b" };
      },
    });

    expect(result.status).toBe("passed");
    expect(result.selectedCandidateId).toBe("candidate-b");
    expect(bakeoffCalls).toBe(4);
    expect(repairCalls).toEqual(["candidate-a", "candidate-b", "candidate-c"]);
    // Rejected candidates stay in the bakeoff for diversity evidence; they
    // only become unselectable. Nothing is excluded from rendering.
    expect(bakeoffExclusions[3]).toEqual([]);
    expect(bakeoffUnselectable[3]).toEqual(["candidate-c"]);
    expect(promotions).toEqual(["candidate-b"]);
    expect(result.rejectedCandidates["candidate-c"]).toMatch(
      /content\.hero\.image/iu,
    );
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(
            root,
            "evidence",
            "round-02",
            "repairs",
            "candidate-c.json",
          ),
          "utf8",
        ),
      ),
    ).toMatchObject({ status: "rejected", candidateId: "candidate-c" });
    expect(
      await fs.readFile(
        path.join(candidates, "candidate-c", "Experience.jsx"),
        "utf8",
      ),
    ).toBe(rejectedCandidateSource);
  });

  it("rejects a repaired FAQList with missing sealed content and selects a passing sibling", async () => {
    const { root, candidates } = await fixture(["candidate-a", "candidate-b"]);
    const bakeoffExclusions: string[][] = [];
    const bakeoffUnselectable: string[][] = [];
    const repairCalls: string[] = [];
    const promotions: string[] = [];
    let bakeoffCalls = 0;
    let visualCalls = 0;

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        bakeoffExclusions.push(options.excludedCandidateIds || []);
        bakeoffUnselectable.push(options.unselectableCandidateIds || []);
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({ selectedCandidateId: "candidate-a" })
            : report({
                selectedCandidateId: "candidate-b",
                candidates: [candidate("candidate-b")],
              }),
        );
      },
      runVisualGateImpl: (options: any) => {
        visualCalls += 1;
        return visualGate(options, visualCalls === 1 ? "revise" : "pass");
      },
      repairCandidateImpl: async ({ candidateId }: any) => {
        repairCalls.push(candidateId);
        const malformedRepair = {
          experience: `import { FAQList, LeadForm } from "@launchloom/runtime";
export default function Experience({ content, runtime }) {
  return <main>
    <nav><a href="#services">Services</a><a href="#faqs">FAQs</a><a href="#contact">Contact</a></nav>
    <section data-hero><h1>{content.hero.heading}</h1><a data-early-conversion href="#contact">{content.hero.primaryLabel}</a></section>
    <section id="services">{content.services.map((service) => <p key={service.name}>{service.name} {service.description}</p>)}</section>
    <section id="faqs"><p>{content.faqs.length}</p><FAQList /></section>
    <section id="contact"><LeadForm content={content} runtime={runtime} /></section>
  </main>;
}`,
          styles: "[data-hero] { color: inherit; }",
          motion:
            "export function mountExperienceMotion() { return () => {}; }",
        };
        let validationError: Error | undefined;
        try {
          validateProductionCandidateFiles({
            files: malformedRepair,
            route: { id: candidateId },
          });
        } catch (error) {
          validationError = error as Error;
        }
        expect(validationError?.message).toMatch(
          /FAQList.*must receive sealed content.*content=\{content\}/iu,
        );
        const error = new Error(
          `Creative repair output rejected by source validation: ${validationError?.message}`,
        );
        Object.assign(error, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });
        throw error;
      },
      promoteImpl: async ({ candidateDir }: any) => {
        promotions.push(path.basename(candidateDir));
        return { candidateId: "candidate-b" };
      },
    });

    expect(result.status).toBe("passed");
    expect(result.selectedCandidateId).toBe("candidate-b");
    expect(bakeoffCalls).toBe(2);
    expect(visualCalls).toBe(2);
    expect(repairCalls).toEqual(["candidate-a"]);
    expect(bakeoffExclusions[1]).toEqual([]);
    expect(bakeoffUnselectable[1]).toEqual(["candidate-a"]);
    expect(result.rejectedCandidates["candidate-a"]).toMatch(
      /FAQList.*content=\{content\}/iu,
    );
    expect(promotions).toEqual(["candidate-b"]);
  });

  it("preserves candidate rejection reasons when every preview candidate is excluded", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;
    let repairCalls = 0;
    const rejection = new Error(
      "Creative repair output rejected by source validation: FAQList must receive sealed content through content={content}.",
    );
    Object.assign(rejection, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 2,
        runBakeoffImpl: async (options: any) => {
          bakeoffCalls += 1;
          if (bakeoffCalls > 1)
            throw new Error(
              "No creative candidates remain after exclusions: candidate-a.",
            );
          return writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [
                candidate("candidate-a", {
                  valid: false,
                  eligible: false,
                  failures: ["Rendered candidate needs repair."],
                }),
              ],
            }),
          );
        },
        repairCandidateImpl: async () => {
          repairCalls += 1;
          throw rejection;
        },
      }),
    ).rejects.toThrow(/candidate-a.*FAQList.*content=\{content\}/iu);

    expect(bakeoffCalls).toBe(2);
    expect(repairCalls).toBe(2);
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(
            root,
            "evidence",
            "round-00",
            "repairs",
            "candidate-a.json",
          ),
          "utf8",
        ),
      ),
    ).toMatchObject({
      status: "rejected",
      cycle: 0,
      error: expect.stringMatching(/FAQList.*content=\{content\}/iu),
    });
  });

  it("bounds preview rounds using the available candidate count", async () => {
    const candidateIds = [
      "candidate-1",
      "candidate-2",
      "candidate-3",
      "candidate-4",
      "candidate-5",
    ];
    const { root, candidates } = await fixture(candidateIds);
    const exclusionsByRound: string[][] = [];
    const unselectableByRound: string[][] = [];
    const promotions: string[] = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        const excluded = options.excludedCandidateIds || [];
        const unselectable = options.unselectableCandidateIds || [];
        exclusionsByRound.push(excluded);
        unselectableByRound.push(unselectable);
        const rendered = candidateIds.filter((id) => !excluded.includes(id));
        const selectable = rendered.filter((id) => !unselectable.includes(id));
        return writeBakeoffEvidence(
          options,
          report({
            selectedCandidateId: selectable[0],
            candidates: rendered.map((id) => candidate(id)),
          }),
        );
      },
      runVisualGateImpl: (options: any) =>
        visualGate(
          options,
          options.candidateId === "candidate-5" ? "pass" : "revise",
        ),
      repairCandidateImpl: async () => {
        const error = new Error(
          "Creative repair output rejected by source validation: Required sealed token content.hero.image does not flow into output.",
        );
        Object.assign(error, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });
        throw error;
      },
      promoteImpl: async ({ candidateDir }: any) => {
        promotions.push(path.basename(candidateDir));
        return { candidateId: "candidate-5" };
      },
    });

    expect(result.status).toBe("passed");
    expect(result.selectedCandidateId).toBe("candidate-5");
    // Rejected candidates keep rendering in every round; selectability
    // returns after a two-round cooldown and becomes permanent after a
    // second rejection cycle, so the walk revisits each candidate once
    // before every candidate is spent and the passing one wins.
    expect(exclusionsByRound).toEqual([
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
    ]);
    expect(unselectableByRound).toEqual([
      [],
      ["candidate-1"],
      ["candidate-2"],
      ["candidate-1"],
      ["candidate-1", "candidate-2"],
      ["candidate-1", "candidate-2", "candidate-3"],
      ["candidate-1", "candidate-2", "candidate-4"],
      ["candidate-1", "candidate-2", "candidate-3"],
      ["candidate-1", "candidate-2", "candidate-3", "candidate-4"],
    ]);
    expect(promotions).toEqual(["candidate-5"]);
  });

  it("fails closed on the same validator rejection in promotion mode", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const bakeoffOptions: any[] = [];
    const promotions: string[] = [];
    const rejection = new Error(
      "Creative repair output rejected by source validation: Required sealed token content.hero.image does not flow into output.",
    );
    Object.assign(rejection, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "promote",
        maxCycles: 1,
        runBakeoffImpl: async (options: any) => {
          bakeoffOptions.push(options);
          return writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [
                candidate("candidate-a", {
                  valid: false,
                  eligible: false,
                  failures: ["Rendered candidate needs repair."],
                }),
              ],
            }),
          );
        },
        repairCandidateImpl: async () => {
          throw rejection;
        },
        promoteImpl: async ({ candidateDir }: any) => {
          promotions.push(path.basename(candidateDir));
          return { candidateId: "candidate-a" };
        },
      }),
    ).rejects.toThrow(/content\.hero\.image/iu);

    expect(bakeoffOptions).toHaveLength(1);
    expect(bakeoffOptions[0].excludedCandidateIds).toEqual([]);
    expect(promotions).toEqual([]);
  });

  it("does not isolate a rejected repair when applying human feedback", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const rejection = new Error(
      "Creative repair output rejected by source validation: Required sealed token content.hero.image does not flow into output.",
    );
    Object.assign(rejection, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 1,
        requestedFindings: ["Keep the supplied hero image visible."],
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [
                candidate("candidate-a", {
                  valid: false,
                  eligible: false,
                  failures: ["Rendered candidate needs repair."],
                }),
              ],
            }),
          ),
        repairCandidateImpl: async () => {
          throw rejection;
        },
      }),
    ).rejects.toThrow(/content\.hero\.image/iu);
  });

  it("restores split-heading hero markers and reviewed image alt text in the full repair flow", async () => {
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
    const { root, candidates } = await fixture(["candidate-a"]);
    const registry = JSON.parse(
      readFileSync(
        new URL("../data/inspiration-registry.json", import.meta.url),
        "utf8",
      ),
    );
    const architectureReference = registry.records.find(
      (record: any) => record.id === "lapa-mcalpine-sanctuary",
    );
    if (!architectureReference)
      throw new Error("The canonical architecture dossier is missing.");
    const referenceDna = loadReferenceDossier(
      architectureReference.dossierPath,
    ).referenceDna;
    const content = {
      brand: {
        name: "Test Studio",
        logo: "",
        phone: "(555) 555-0100",
        email: "hello@example.com",
        address: "",
        serviceAreas: [],
      },
      hero: {
        kicker: "A considered service",
        heading: "Thoughtful work, made personal",
        body: "A clear first conversation about what you need.",
        primaryLabel: "Start a conversation",
        image: "/images/hero.webp",
        secondaryImage: "/images/ornament.webp",
        tertiaryImage: "/images/detail.webp",
      },
      services: [
        {
          name: "Consultation",
          description: "A focused first step.",
          slug: "consultation",
        },
      ],
      faqs: [
        {
          question: "What happens first?",
          answer: "We start with a conversation.",
        },
      ],
    };
    const initialExperience = `import { LeadForm } from "@launchloom/runtime";
export default function Experience({ content, runtime }) {
  const headlineWords = content.hero.heading.trim().split(/\\s+/);
  return <main data-mobile-recomposition="single-column-editorial-chapters" data-motion-primitive="masked-image-reveal">
    <nav data-navigation-geometry="quiet-corner-links"><a href="#services">Services</a><a href="#faqs">FAQs</a><a href="#contact">Contact</a><a className="nav-cta" href="#contact">{content.hero.primaryLabel}</a></nav>
    <section data-reference-section="hero" data-hero data-hero-geometry="typographic-monument" data-reference-signature="editorial-monument"><h1>{headlineWords.join(" ")}</h1><img src={content.hero.image} alt="Still-life image for the studio" /><a className="hero-cta" href="#contact" data-early-conversion>{content.hero.primaryLabel}</a></section>
    <section data-reference-section="image-chapter"></section>
    <section data-reference-section="editorial-intro"></section>
    <section data-reference-section="image-mosaic"></section>
    <section id='services' data-reference-section="magazine-archive" data-service-presentation="magazine-archive-ledger" data-reference-signature="magazine-archive">{content.services}</section>
    <section data-reference-section="closing-scene" data-reference-signature="closing-scene"></section>
    <section id='faqs'>{content.faqs}</section>
    <section id='contact'><LeadForm content={content} runtime={runtime} /></section>
  </main>;
}`;
    const repairedExperience = initialExperience
      .replace(" data-hero", "")
      .replace(" data-early-conversion", "")
      .replace(
        '<section data-reference-section="image-chapter"></section>',
        '<section data-reference-section="image-chapter"><section className="service-note"><p>A note about the services chapter.</p><img src={ content.hero.image } alt="" /><img src={content.hero.secondaryImage} alt="" /><img src={content.hero.tertiaryImage} alt="" /><img src={content.hero.secondaryImage} alt="" aria-hidden="true" /></section></section>',
      );
    const candidateDir = path.join(candidates, "candidate-a");
    const metadataPath = path.join(candidateDir, "metadata.json");
    const metadata = JSON.parse(await fs.readFile(metadataPath, "utf8"));
    metadata.routeId = "route-02";
    metadata.referenceDna = referenceDna;
    await fs.writeFile(metadataPath, JSON.stringify(metadata));
    await fs.writeFile(
      path.join(candidateDir, "content-manifest.json"),
      JSON.stringify({
        tokens: [
          { token: "content.hero.heading" },
          { token: "content.hero.image" },
          { token: "content.hero.secondaryImage" },
          { token: "content.hero.tertiaryImage" },
          { token: "content.services" },
          { token: "content.faqs" },
        ],
        values: content,
      }),
    );
    await fs.writeFile(
      path.join(candidateDir, "Experience.jsx"),
      initialExperience,
    );

    const repairBundle = {
      experience: repairedExperience,
      styles:
        ":root { --ll-creative-ink: #fff; } @media (max-width: 700px) { main { display: block; } }",
      motion:
        "export function mountExperienceMotion(runtime) { if (runtime?.reducedMotion) return () => {}; return () => {}; }",
    };
    let repairPrompt = "";
    const fetchMock = vi.fn(
      async (_input: unknown, init?: { body?: unknown }) => {
        repairPrompt = String(init?.body || "");
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: { content: JSON.stringify(repairBundle) },
              },
            ],
            usage: { completion_tokens: 32 },
          }),
        );
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    let visualGateCalls = 0;

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      model: "test/model",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) =>
        writeBakeoffEvidence(
          options,
          report({ candidates: [candidate("candidate-a")] }),
        ),
      runVisualGateImpl: async (options: any) => {
        visualGateCalls += 1;
        return visualGate(options, visualGateCalls === 1 ? "revise" : "pass");
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(repairPrompt).toContain("ALT-TEXT CONTRACT");
    const requestBody = JSON.parse(repairPrompt);
    const repairText = requestBody.messages
      .flatMap((message: any) =>
        Array.isArray(message.content) ? message.content : [],
      )
      .filter((part: any) => part.type === "text")
      .map((part: any) => part.text)
      .join("\n");
    expect(repairText).toContain(
      'Use alt="" only when the image is purely decorative or its relevant information is fully conveyed by adjacent text',
    );
    expect(visualGateCalls).toBe(2);
    const repaired = await fs.readFile(
      path.join(candidateDir, "Experience.jsx"),
      "utf8",
    );
    expect(repaired).toMatch(
      /<section id=['"]services['"] data-reference-section=['"]magazine-archive['"]/u,
    );
    expect(repaired).toContain(
      '<a className="nav-cta" href="#contact">{content.hero.primaryLabel}</a>',
    );
    expect(repaired).toContain(
      '<a className="hero-cta" href="#contact" data-early-conversion>{content.hero.primaryLabel}</a>',
    );
    expect(repaired).toMatch(
      /<section(?=[^>]*data-reference-section="hero")(?=[^>]*\bdata-hero(?:\s|>))[^>]*><h1>\{headlineWords\.join\(" "\)\}/u,
    );
    expect(repaired).toContain(
      '<section className="service-note"><p>A note about the services chapter.</p>',
    );
    expect(
      repaired.match(/alt="Still-life image for the studio"/gu),
    ).toHaveLength(2);
    expect(repaired).toContain(
      'src={content.hero.secondaryImage} alt="" aria-hidden="true"',
    );
  });

  it("threads the evidence cache into bakeoffs and honors the reuse kill-switch", async () => {
    const { root, candidates } = await fixture();
    process.env.CREATIVE_EVIDENCE_REUSE = "true";
    const seenCacheDirs: Array<string | null> = [];
    const runOnce = () =>
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        runBakeoffImpl: async (options: any) => {
          seenCacheDirs.push(options.evidenceCacheDir ?? null);
          return writeBakeoffEvidence(options, report());
        },
        runVisualGateImpl: async (options: any) =>
          visualGate(options, "pass"),
        repairCandidateImpl: async () => {},
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      });
    await runOnce();
    expect(seenCacheDirs[0]).toBe(
      path.join(root, "evidence", "evidence-cache"),
    );
    // The afterEach hook restores the caller's ambient switch values.
    process.env.CREATIVE_EVIDENCE_REUSE = "false";
    await runOnce();
    expect(seenCacheDirs[1]).toBeNull();
  });

  it("repairs the selected source only after a rendered visual failure and rerenders before passing", async () => {
    const { root, candidates } = await fixture();
    let bakeoffCalls = 0;
    let gateCalls = 0;
    const repairs: string[] = [];
    const promotions: any[] = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(options, report());
      },
      runVisualGateImpl: async (options: any) => {
        gateCalls += 1;
        const audit = {
          summary: "Controlled rendered QA observation",
          verdict: gateCalls === 1 ? "revise" : "pass",
          findings: gateCalls === 1 ? [{
            category: "content-integrity",
            severity: "major",
            viewport: "both",
            evidence: "Process content appears twice",
            recommendation: "Keep one process section",
          }] : [],
          operations: [],
        };
        const script = path.join(root, "qa-process.mjs");
        await fs.writeFile(script, `import fs from 'node:fs';
const i=process.argv.indexOf('--report');
fs.writeFileSync(process.argv[i+1], ${JSON.stringify(JSON.stringify({
          version: 1, mode: "verify", status: gateCalls === 1 ? "quality-blocked" : "ok",
          changed: false, appliedOperations: [], blockers: audit.findings, audit,
        }))});
process.exit(${gateCalls === 1 ? 2 : 0});`);
        return runVisualGateProcess({...options, visualGateScript: script});
      },
      repairCandidateImpl: async ({ candidateId, findings }: any) => {
        expect(promotions).toHaveLength(0);
        expect(findings).toEqual(expect.arrayContaining([
          expect.objectContaining({category: "content-integrity", severity: "major"}),
        ]));
        repairs.push(candidateId);
      },
      promoteImpl: async (options: any) => {
        await fs.access(
          path.join(root, "evidence", "final", "creative-bakeoff.json"),
        );
        await fs.access(
          path.join(root, "evidence", "final", "visual-gate.json"),
        );
        await fs.access(path.join(root, "evidence", "summary.json"));
        promotions.push(options);
        return { candidateId: "candidate-a" };
      },
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(2);
    expect(gateCalls).toBe(2);
    expect(repairs).toEqual(["candidate-a"]);
    expect(result.repairCycles).toEqual({ "candidate-a": 1 });
    expect(promotions).toHaveLength(1);
    expect(promotions[0].selectionMode).toBe("creative-preview");
    expect(
      JSON.parse(
        await fs.readFile(path.join(root, "evidence", "summary.json"), "utf8"),
      ).status,
    ).toBe("passed");
    // Timing evidence is flushed with the run so failing runs stay explainable.
    const timing = JSON.parse(
      await fs.readFile(path.join(root, "evidence", "timing.json"), "utf8"),
    );
    const categories = new Set(
      timing.entries.map((entry: { category: string }) => entry.category),
    );
    expect(categories.has("bakeoff")).toBe(true);
    expect(categories.has("gate")).toBe(true);
    expect(categories.has("repair")).toBe(true);
    const repairEntry = timing.entries.find(
      (entry: { category: string }) => entry.category === "repair",
    );
    expect(repairEntry).toMatchObject({
      name: "candidate-a",
      status: "ok",
      details: { gate: true, reason: "selected-visual-gate" },
    });
  });

  it("counts one paid gate call after copying the round report into final evidence", async () => {
    const { root, candidates } = await fixture();
    const outDir = path.join(root, "evidence");
    const gateReport = {
      version: 1,
      mode: "verify",
      status: "ok",
      model: "openai/gpt-6-luna",
      durationMs: 900,
      changed: false,
      appliedOperations: [],
      blockers: [],
      audit: { verdict: "pass", findings: [], operations: [] },
      usage: { prompt_tokens: 120, completion_tokens: 20, cost: 0.07 },
      cache: { cost: 0.07 },
      responseCache: null,
      sessionId: "launchloom:visual-quality-gate:selected",
      provider: "openai",
      attempt: 1,
    };
    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir,
      runBakeoffImpl: async (options: any) =>
        writeBakeoffEvidence(options, report()),
      runVisualGateImpl: async (options: any) => {
        await fs.mkdir(path.dirname(options.reportPath), { recursive: true });
        await fs.writeFile(options.reportPath, JSON.stringify(gateReport));
        return gateReport;
      },
      repairCandidateImpl: async () => {},
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });
    expect(result.status).toBe("passed");
    const roundReport = await fs.readFile(
      path.join(outDir, "round-00", "visual-gate.json"),
      "utf8",
    );
    // The producer copies the round report rather than paying for a new gate.
    expect(
      await fs.readFile(path.join(outDir, "final", "visual-gate.json"), "utf8"),
    ).toBe(roundReport);

    const summary = summarizeGenerationCosts(
      await readGenerationCostInputs({ repairDir: outDir }),
    );
    expect(
      summary.stages.find((stage: any) => stage.stage === "repair_qa"),
    ).toMatchObject({
      costUsd: 0.07,
      costKind: "actual",
      complete: true,
      detail: { calls: 1, pricedCalls: 1, unpricedCalls: 0 },
    });
    expect(summary.exact.stages.repair_qa).toMatchObject({
      amountUsd: "0.07",
      costKind: "actual",
      coverageComplete: true,
    });
    expect(summary.totalUsd).toBe(0.07);
  });

  it("accounts for a failed gate attempt that reported no usage", async () => {
    const { root, candidates } = await fixture();
    const outDir = path.join(root, "evidence");
    const scriptPath = path.join(root, "erroring-visual-gate.mjs");
    await fs.writeFile(
      scriptPath,
      `import fs from "node:fs";
const index = process.argv.indexOf("--report");
fs.writeFileSync(process.argv[index + 1], JSON.stringify({
  version: 1,
  mode: "verify",
  model: "openai/gpt-6-luna",
  status: "error",
  durationMs: 900,
  error: "Visual audit failed (502).",
}));
process.exit(2);
`,
    );

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir,
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(options, report()),
        runVisualGateImpl: async (options: any) =>
          runVisualGateProcess({ ...options, visualGateScript: scriptPath }),
        repairCandidateImpl: async () => {},
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/could not run/iu);

    const summary = summarizeGenerationCosts(
      await readGenerationCostInputs({ repairDir: outDir }),
    );
    expect(
      summary.stages.find((stage: any) => stage.stage === "repair_qa"),
    ).toMatchObject({
      costUsd: null,
      costKind: "unreported",
      complete: false,
      detail: { calls: 1, unpricedCalls: 1 },
    });
    expect(summary.incomplete).toBe(true);
  });

  it("threads one frozen creative session through repairs and summary evidence", async () => {
    const { root, candidates } = await fixture();
    let gateCalls = 0;
    const seenSessions: any[] = [];
    const creativeSession = {
      version: 1,
      mode: "enforce",
      reasoningPolicyVersion: "adaptive-reasoning-v1",
      judgmentSchemaVersion: "design-complexity-v1",
      selectorModelVersion: "jev-1.13.0",
      creativeModel: "openai/gpt-6-luna",
      sessionId: "launchloom:creative:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      reasoningEffort: "max",
      recommendedEffort: "max",
    };
    await bindCandidateSession(candidates, creativeSession);

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      creativeSession,
      runBakeoffImpl: async (options: any) =>
        writeBakeoffEvidence(options, report()),
      runVisualGateImpl: async (options: any) => {
        gateCalls += 1;
        return visualGate(options, gateCalls === 1 ? "revise" : "pass");
      },
      repairCandidateImpl: async ({ creativeSession: seen }: any) => {
        seenSessions.push(seen);
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(seenSessions).toEqual([creativeSession]);
    const summary = JSON.parse(
      await fs.readFile(path.join(root, "evidence", "summary.json"), "utf8"),
    );
    expect(summary.creativeSession).toMatchObject({
      sessionId: creativeSession.sessionId,
      reasoningEffort: "max",
      recommendedEffort: "max",
      mode: "enforce",
      reasoningPolicyVersion: "adaptive-reasoning-v1",
      selectorModelVersion: "jev-1.13.0",
    });
  });

  it("fails closed when an adaptively authored candidate loses its session artifact", async () => {
    const { root, candidates } = await fixture();
    const creativeSession = {
      version: 1,
      mode: "shadow",
      reasoningPolicyVersion: "adaptive-reasoning-v1",
      judgmentSchemaVersion: "design-complexity-v1",
      selectorModelVersion: "jev-1.13.0",
      creativeModel: "openai/gpt-6-luna",
      sessionId: "launchloom:creative:cccccccccccccccccccccccccccccccccccccccc",
      reasoningEffort: "xhigh",
      recommendedEffort: "max",
    };
    await bindCandidateSession(candidates, creativeSession);

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(options, report()),
        runVisualGateImpl: (options: any) => visualGate(options, "pass"),
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/authored with adaptive reasoning session/iu);
  });

  it("fails closed on incomplete adaptive reasoning metadata", async () => {
    const { root, candidates } = await fixture();
    const metadataPath = path.join(candidates, "candidate-a", "metadata.json");
    const metadata = JSON.parse(await fs.readFile(metadataPath, "utf8"));
    metadata.reasoning = {
      effort: "xhigh",
      policyVersion: "adaptive-reasoning-v1",
      selectorModelVersion: "jev-1.13.0",
    };
    await fs.writeFile(metadataPath, JSON.stringify(metadata));

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(options, report()),
        runVisualGateImpl: (options: any) => visualGate(options, "pass"),
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/incomplete adaptive reasoning metadata/iu);
  });

  it("fails closed when candidate reasoning metadata disagrees with the frozen session", async () => {
    const { root, candidates } = await fixture();
    const creativeSession = {
      version: 1,
      mode: "enforce",
      reasoningPolicyVersion: "adaptive-reasoning-v1",
      judgmentSchemaVersion: "design-complexity-v1",
      selectorModelVersion: "jev-1.13.0",
      creativeModel: "openai/gpt-6-luna",
      sessionId: "launchloom:creative:dddddddddddddddddddddddddddddddddddddddd",
      reasoningEffort: "max",
      recommendedEffort: "max",
    };
    await bindCandidateSession(candidates, {
      ...creativeSession,
      reasoningEffort: "xhigh",
    });

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        creativeSession,
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(options, report()),
        runVisualGateImpl: (options: any) => visualGate(options, "pass"),
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/reasoning binding does not match/iu);
  });

  it("records a failed promotion instead of claiming the run passed", async () => {
    const { root, candidates } = await fixture();

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(options, report()),
        runVisualGateImpl: (options: any) => visualGate(options, "pass"),
        promoteImpl: async () => {
          throw new Error("promotion filesystem failure");
        },
      }),
    ).rejects.toThrow("promotion filesystem failure");

    const summary = JSON.parse(
      await fs.readFile(path.join(root, "evidence", "summary.json"), "utf8"),
    );
    expect(summary.status).toBe("promotion-failed");
    expect(summary.promotionError).toContain("promotion filesystem failure");
  });

  it("repairs converged preview heroes before selecting a developer preview", async () => {
    const { root, candidates } = await fixture();
    let bakeoffCalls = 0;
    const repairs: any[] = [];
    const promotions: any[] = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({
                selectedCandidateId: null,
                fallback: true,
                promotionReady: false,
                previewDiversity: {
                  required: true,
                  pass: false,
                  strategy: "converged-blocked",
                  convergenceDetected: true,
                },
                visualDiversity: {
                  pass: false,
                  pairs: [
                    {
                      left: "candidate-a",
                      right: "candidate-b",
                      distance: 38,
                      pass: false,
                      reason:
                        "Both first viewports use the same image-left split hero.",
                    },
                  ],
                },
              })
            : report({
                previewDiversity: {
                  required: true,
                  pass: true,
                  strategy: "all-distinct",
                  convergenceDetected: false,
                },
              }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async (repair: any) => {
        repairs.push(repair);
      },
      promoteImpl: async (options: any) => {
        promotions.push(options);
        return { candidateId: "candidate-a" };
      },
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(2);
    expect(repairs.map((repair) => repair.candidateId)).toEqual([
      "candidate-a",
    ]);
    expect(repairs[0].findings.join("\n")).toContain(
      "Both first viewports use the same image-left split hero.",
    );
    expect(promotions).toHaveLength(1);
    expect(promotions[0].selectionMode).toBe("creative-preview");
    expect(result.previewDiversityPass).toBe(true);
    expect(result.previewDiversityStrategy).toBe("all-distinct");
  });

  it("uses rendered diversity findings to repair both v2 candidates before production promotion", async () => {
    const { root, candidates } = await fixture();
    let bakeoffCalls = 0;
    const repairs: string[] = [];
    const promotions: any[] = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "promote",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls <= 2
            ? report({
                promotionReady: false,
                visualDiversity: {
                  pass: false,
                  pairs: [
                    {
                      left: "candidate-a",
                      right: "candidate-b",
                      distance: 48,
                      pass: false,
                      reason: "Both render as the same centered split hero.",
                    },
                  ],
                },
              })
            : report(),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ candidateId }: any) => {
        repairs.push(candidateId);
      },
      promoteImpl: async (options: any) => {
        promotions.push(options);
        return { candidateId: "candidate-a" };
      },
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(3);
    expect(repairs).toEqual(["candidate-a", "candidate-b"]);
    expect(promotions).toHaveLength(1);
    expect(promotions[0].selectionMode).toBe("creative-bakeoff");
    expect(result.promotionReady).toBe(true);
  });

  it("preserves passing sibling diversity while repairing preview candidates", async () => {
    const { root, candidates } = await fixture();
    let bakeoffCalls = 0;
    const repairs: Array<{ candidateId: string; findings: string[] }> = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({
                selectedCandidateId: null,
                promotionReady: false,
                candidates: [
                  candidate("candidate-a", {
                    valid: false,
                    eligible: false,
                    referenceFidelity: { pass: false, score: 52 },
                  }),
                  candidate("candidate-b", {
                    valid: false,
                    eligible: false,
                    referenceFidelity: { pass: false, score: 63 },
                  }),
                ],
                visualDiversity: {
                  pass: true,
                  pairs: [
                    {
                      left: "candidate-a",
                      right: "candidate-b",
                      distance: 78,
                      pass: true,
                      reason:
                        "A is a dark full-bleed editorial stage; B is a light menu-led service index.",
                    },
                  ],
                },
              })
            : report(),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ candidateId, findings }: any) => {
        repairs.push({ candidateId, findings });
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(repairs.map((repair) => repair.candidateId)).toEqual([
      "candidate-b",
    ]);
    expect(repairs[0].findings.join("\n")).toContain("sibling");
    expect(repairs[0].findings.join("\n")).toMatch(/preserve/iu);
    expect(repairs[0].findings.join("\n")).toContain(
      "full-bleed editorial stage",
    );
  });

  it("passes failed sibling diversity into preview candidate repairs", async () => {
    const { root, candidates } = await fixture([
      "candidate-a",
      "candidate-b",
      "candidate-c",
    ]);
    let bakeoffCalls = 0;
    const repairs: Array<{
      candidateId: string;
      findings: string[];
      comparisonScreenshots: any[];
      bakeoffRound: number;
    }> = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        const result = await writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({
                selectedCandidateId: null,
                promotionReady: false,
                candidates: [
                  candidate("candidate-a", { valid: false, eligible: false }),
                  candidate("candidate-b", { valid: false, eligible: false }),
                  candidate("candidate-c", { valid: false, eligible: false }),
                ],
                visualDiversity: {
                  pass: false,
                  summary: "The candidates collapsed into a split-hero family.",
                  pairs: [
                    {
                      left: "candidate-a",
                      right: "candidate-b",
                      distance: 34,
                      pass: false,
                      reason: "Both use the same split-hero grammar.",
                    },
                    {
                      left: "candidate-a",
                      right: "candidate-c",
                      distance: 29,
                      pass: false,
                      reason: "A and C share the closest split-hero structure.",
                    },
                    {
                      left: "candidate-b",
                      right: "candidate-c",
                      distance: 32,
                      pass: false,
                      reason: "B and C also converge on that structure.",
                    },
                  ],
                },
              })
            : bakeoffCalls === 2
              ? report({
                  selectedCandidateId: null,
                  promotionReady: false,
                  candidates: [
                    candidate("candidate-a", {
                      valid: false,
                      eligible: false,
                      referenceFidelity: { pass: false, score: 49 },
                    }),
                    candidate("candidate-b", {
                      valid: false,
                      eligible: false,
                      referenceFidelity: { pass: false, score: 62 },
                    }),
                    candidate("candidate-c", {
                      valid: false,
                      eligible: false,
                      referenceFidelity: { pass: false, score: 70 },
                    }),
                  ],
                  visualDiversity: {
                    pass: false,
                    pairs: [
                      {
                        left: "candidate-a",
                        right: "candidate-b",
                        distance: 34,
                        pass: false,
                        reason: "Both use the same split-hero grammar.",
                      },
                      {
                        left: "candidate-a",
                        right: "candidate-c",
                        distance: 29,
                        pass: false,
                        reason:
                          "A and C share the closest split-hero structure.",
                      },
                      {
                        left: "candidate-b",
                        right: "candidate-c",
                        distance: 32,
                        pass: false,
                        reason: "B and C also converge on that structure.",
                      },
                    ],
                  },
                })
              : report(),
        );
        if (bakeoffCalls <= 2) {
          for (const candidateId of [
            "candidate-a",
            "candidate-b",
            "candidate-c",
          ])
            for (const viewport of ["desktop", "mobile"])
              await fs.writeFile(
                path.join(
                  options.screenshotsDir,
                  `${candidateId}-${viewport}-viewport.png`,
                ),
                `${candidateId}-${viewport}-round-${bakeoffCalls}`,
              );
        }
        return result;
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({
        candidateId,
        findings,
        comparisonScreenshots,
      }: any) => {
        repairs.push({
          candidateId,
          findings,
          comparisonScreenshots,
          bakeoffRound: bakeoffCalls,
        });
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(3);
    expect(repairs.map((repair) => repair.candidateId)).toEqual([
      "candidate-a",
      "candidate-c",
    ]);
    expect(
      repairs.map((repair) =>
        repair.comparisonScreenshots.map((item) => [
          item.candidateId,
          item.viewport,
        ]),
      ),
    ).toEqual([
      [
        ["candidate-c", "desktop"],
        ["candidate-c", "mobile"],
      ],
      [
        ["candidate-a", "desktop"],
        ["candidate-a", "mobile"],
      ],
    ]);
    for (const [index, repair] of repairs.entries()) {
      expect(repair.findings.join("\n")).toContain("Rendered diversity failed");
      expect(repair.findings.join("\n")).toContain("sibling");
      expect(repair.findings.join("\n")).toContain(
        ["split-hero grammar", "split-hero structure"][index],
      );
      for (const item of repair.comparisonScreenshots)
        await expect(fs.access(item.path)).resolves.toBeUndefined();
    }
    expect(repairs[0].bakeoffRound).toBe(1);
    expect(repairs[1].bakeoffRound).toBe(2);
    expect(
      await fs.readFile(repairs[1].comparisonScreenshots[0].path, "utf8"),
    ).toBe("candidate-a-desktop-round-2");
  });

  it("does not repair a sole candidate when rendered pairwise diversity is unmeasurable", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;
    const repairs: string[] = [];
    const promotions: string[] = [];

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "promote",
        maxCycles: 3,
        runBakeoffImpl: async (options: any) => {
          bakeoffCalls += 1;
          return writeBakeoffEvidence(
            options,
            report({
              promotionReady: false,
              selectedCandidateId: "candidate-a",
              candidates: [candidate("candidate-a")],
              visualDiversity: {
                pass: false,
                minimumDistance: 0,
                pairs: [],
                source: "incomplete-rendered-evidence",
              },
            }),
          );
        },
        runVisualGateImpl: (options: any) => visualGate(options, "pass"),
        repairCandidateImpl: async ({ candidateId }: any) => {
          repairs.push(candidateId);
        },
        promoteImpl: async ({ candidateDir }: any) => {
          promotions.push(path.basename(candidateDir));
          return { candidateId: "candidate-a" };
        },
      }),
    ).rejects.toThrow(/insufficient candidate count.*pairwise diversity/iu);

    expect(bakeoffCalls).toBe(1);
    expect(repairs).toEqual([]);
    expect(promotions).toEqual([]);
  });

  it("repairs each diversity candidate once per rendered round even when multiple pairs fail", async () => {
    const { root, candidates } = await fixture([
      "candidate-a",
      "candidate-b",
      "candidate-c",
    ]);
    let bakeoffCalls = 0;
    const repairs: Array<{ candidateId: string; renderedRound: number }> = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "promote",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        const candidatesReport = [
          candidate("candidate-a"),
          candidate("candidate-b"),
          candidate("candidate-c"),
        ];
        return writeBakeoffEvidence(
          options,
          bakeoffCalls <= 3
            ? report({
                candidates: candidatesReport,
                promotionReady: false,
                visualDiversity: {
                  pass: false,
                  pairs: [
                    {
                      left: "candidate-a",
                      right: "candidate-b",
                      distance: 40,
                      pass: false,
                      reason: "A and B share the same hero grammar.",
                    },
                    {
                      left: "candidate-a",
                      right: "candidate-c",
                      distance: 42,
                      pass: false,
                      reason: "A and C share the same section rhythm.",
                    },
                    {
                      left: "candidate-b",
                      right: "candidate-c",
                      distance: 44,
                      pass: false,
                      reason: "B and C share the same card treatment.",
                    },
                  ],
                },
              })
            : report({ candidates: candidatesReport }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ candidateId }: any) => {
        repairs.push({ candidateId, renderedRound: bakeoffCalls });
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(4);
    expect(repairs.map((repair) => repair.candidateId)).toEqual([
      "candidate-a",
      "candidate-b",
      "candidate-c",
    ]);
    expect(repairs.map((repair) => repair.renderedRound)).toEqual([1, 2, 3]);
    expect(result.repairCycles).toEqual({
      "candidate-a": 1,
      "candidate-b": 1,
      "candidate-c": 1,
    });
  });

  it("rejects programmatic human findings that contain no request text", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        requestedFindings: [{}],
        runBakeoffImpl: async () => {
          bakeoffCalls += 1;
          return report({ candidates: [candidate("candidate-a")] });
        },
      }),
    ).rejects.toThrow(/Human feedback must contain non-empty request text/iu);

    expect(bakeoffCalls).toBe(0);
  });

  it("forces explicit human feedback through the selected creative source before acceptance", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;
    const repairs: any[] = [];
    let humanGateCalls = 0;

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      requestedFindings: [
        {
          category: "human-review-feedback",
          message: "Make the hero feel more cinematic and asymmetrical.",
        },
      ],
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        const result = await writeBakeoffEvidence(
          options,
          report({ candidates: [candidate("candidate-a")] }),
        );
        result.candidates[0].interactionEvidence = { version: 1, candidateId: "candidate-a", sourceDigest: "a".repeat(64), observations: [{ viewport: "compact", status: "unproven" }], pairs: [], failures: [] };
        if (bakeoffCalls === 1) {
          for (const viewport of ["desktop", "mobile"])
            await fs.writeFile(
              path.join(
                options.screenshotsDir,
                `candidate-a-${viewport}-viewport.png`,
              ),
              "viewport pixels",
            );
        }
        return result;
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      runHumanGateImpl: async ({ feedback }: any) => {
        humanGateCalls += 1;
        expect(feedback).toContain("cinematic");
        return {
          audit: {
            verdict: "pass",
            findings: [],
            summary: "Request met.",
            feedbackResults: [
              {
                feedbackIndex: 0,
                feedback: "Make the hero feel more cinematic and asymmetrical.",
                verdict: "pass",
                evidence:
                  "Desktop and mobile captures show the requested hero treatment.",
                candidateId: "candidate-a",
                findings: [],
              },
            ],
          },
        };
      },
      repairCandidateImpl: async (options: any) => {
        repairs.push(options);
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(2);
    expect(repairs).toHaveLength(1);
    expect(
      repairs[0].screenshots.map((file: string) => path.basename(file)),
    ).toEqual([
      "candidate-a-desktop-viewport.png",
      "candidate-a-mobile-viewport.png",
      "candidate-a-desktop.png",
    ]);
    expect(repairs[0].findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "human-review-feedback",
        }),
      ]),
    );
    expect(humanGateCalls).toBe(1);
    expect(repairs[0].interactionEvidence?.observations).toEqual([{ viewport: "compact", status: "unproven" }]);
    expect(result.humanRevisionPass).toBe(true);
  });

  it("persists feedback-index-bound evidence after a successful multi-item human audit", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const configPath = path.join(root, "src/site.config.json");
    const config = JSON.parse(await fs.readFile(configPath, "utf8"));
    config.design.experience.candidateId = "candidate-a";
    config.revisionReport = {
      results: [
        {
          feedbackIndex: 2,
          feedback: "Make the hero more cinematic.",
          status: "creative",
        },
        {
          feedbackIndex: 5,
          feedback: "Move the gallery before the services.",
          status: "creative",
        },
      ],
      creativeRepairScope: {
        feedbackItems: [
          {
            feedbackIndex: 2,
            feedback: "Make the hero more cinematic.",
          },
          {
            feedbackIndex: 5,
            feedback: "Move the gallery before the services.",
          },
        ],
      },
    };
    await fs.writeFile(configPath, JSON.stringify(config));

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      requestedFindings: [
        {
          category: "human-review-feedback",
          message: "Make the hero more cinematic.",
        },
        {
          category: "human-review-feedback",
          message: "Move the gallery before the services.",
        },
      ],
      runBakeoffImpl: async (options: any) =>
        writeBakeoffEvidence(
          options,
          report({ candidates: [candidate("candidate-a")] }),
        ),
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      runHumanGateImpl: async () => ({
        audit: {
          verdict: "pass",
          summary: "Each requested change is present.",
          findings: [],
          feedbackResults: [
            {
              feedbackIndex: 5,
              feedback: "Move the gallery before the services.",
              verdict: "pass",
              evidence:
                "Desktop and mobile captures show the gallery before services.",
              candidateId: "candidate-a",
              findings: [],
            },
            {
              feedbackIndex: 2,
              feedback: "Make the hero more cinematic.",
              verdict: "pass",
              evidence:
                "The hero uses the requested cinematic treatment in all captures.",
              candidateId: "candidate-a",
              findings: [],
            },
          ],
        },
      }),
      repairCandidateImpl: async () => {},
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    const persisted = JSON.parse(await fs.readFile(configPath, "utf8"));
    expect(result.status).toBe("passed");
    expect(persisted.revisionReport.creativeSourceRepairVerified).toMatchObject(
      {
        pass: true,
        candidateId: "candidate-a",
        feedbackResults: [
          {
            feedbackIndex: 2,
            feedback: "Make the hero more cinematic.",
            verdict: "pass",
            evidence:
              "The hero uses the requested cinematic treatment in all captures.",
            candidateId: "candidate-a",
          },
          {
            feedbackIndex: 5,
            feedback: "Move the gallery before the services.",
            verdict: "pass",
            evidence:
              "Desktop and mobile captures show the gallery before services.",
            candidateId: "candidate-a",
          },
        ],
      },
    );
  });

  it("rejects an aggregate human pass that omits indexed evidence", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let promoteCalls = 0;

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        requestedFindings: [
          {
            category: "human-review-feedback",
            message: "Make the hero more cinematic.",
          },
          {
            category: "human-review-feedback",
            message: "Move the gallery before the services.",
          },
        ],
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({ candidates: [candidate("candidate-a")] }),
          ),
        runVisualGateImpl: (options: any) => visualGate(options, "pass"),
        runHumanGateImpl: async () => ({
          audit: {
            verdict: "pass",
            summary: "Both requests look complete.",
            findings: [],
          },
        }),
        repairCandidateImpl: async () => {},
        promoteImpl: async () => {
          promoteCalls += 1;
          return { candidateId: "candidate-a" };
        },
      }),
    ).rejects.toThrow(/aggregate pass without per-feedbackIndex evidence/iu);

    expect(promoteCalls).toBe(0);
    const persisted = JSON.parse(
      await fs.readFile(path.join(root, "src/site.config.json"), "utf8"),
    );
    expect(
      persisted.revisionReport?.creativeSourceRepairVerified,
    ).toBeUndefined();
  });

  it("reruns Luna when the rendered human request gate still sees a mismatch", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let humanGateCalls = 0;
    let repairCalls = 0;
    let bakeoffCalls = 0;
    const repairFindings: any[] = [];

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      maxCycles: 2,
      requestedFindings: [
        {
          category: "human-review-feedback",
          message: "Move the CTA below the gallery and make it understated.",
        },
      ],
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          report({ candidates: [candidate("candidate-a")] }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      runHumanGateImpl: async () => {
        humanGateCalls += 1;
        return humanGateCalls === 1
          ? {
              audit: {
                verdict: "revise",
                summary: "CTA is still too prominent.",
                findings: [
                  {
                    feedbackIndex: 0,
                    category: "requirement-mismatch",
                    severity: "major",
                    viewport: "desktop",
                    evidence: "CTA remains above the gallery.",
                    recommendation:
                      "Move it below the gallery and reduce its visual weight.",
                  },
                ],
              },
            }
          : {
              audit: {
                verdict: "pass",
                summary: "Request met.",
                findings: [],
                feedbackResults: [
                  {
                    feedbackIndex: 0,
                    feedback:
                      "Move the CTA below the gallery and make it understated.",
                    verdict: "pass",
                    evidence:
                      "Desktop and mobile captures show the CTA below the gallery with restrained emphasis.",
                    candidateId: "candidate-a",
                    findings: [],
                  },
                ],
              },
            };
      },
      repairCandidateImpl: async ({ findings }: any) => {
        repairCalls += 1;
        repairFindings.push(findings);
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(repairCalls).toBe(2);
    expect(
      repairFindings.flat().some((finding) => finding.feedbackIndex === 0),
    ).toBe(true);
    expect(bakeoffCalls).toBe(3);
    expect(humanGateCalls).toBe(2);
    expect(result.repairCycles).toEqual({ "candidate-a": 2 });
  });

  it("fails closed after two rendered repair cycles for the same candidate", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;
    let repairCalls = 0;

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        maxCycles: 2,
        runBakeoffImpl: async (options: any) => {
          bakeoffCalls += 1;
          return writeBakeoffEvidence(
            options,
            report({ candidates: [candidate("candidate-a")] }),
          );
        },
        runVisualGateImpl: (options: any) => visualGate(options, "revise"),
        repairCandidateImpl: async () => {
          repairCalls += 1;
        },
      }),
    ).rejects.toThrow(/still fails rendered visual QA/iu);

    expect(repairCalls).toBe(2);
    expect(bakeoffCalls).toBe(3);
  });

  it("stops repeating equivalent repairs when a candidate's blockers do not change", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    process.env.CREATIVE_REPAIR_STAGNATION = "true";
    let repairCalls = 0;
    let bakeoffCalls = 0;

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 3,
        runBakeoffImpl: async (options: any) => {
          bakeoffCalls += 1;
          return writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [
                candidate("candidate-a", {
                  valid: false,
                  eligible: false,
                  failures: ["Rendered candidate needs repair."],
                }),
              ],
            }),
          );
        },
        repairCandidateImpl: async () => {
          repairCalls += 1;
        },
        promoteImpl: async () => {
          throw new Error("Must not promote a stagnated candidate");
        },
      }),
    ).rejects.toThrow(/Stagnation guard/iu);

    // Two repairs ran against an unchanged blocker set; the third equivalent
    // attempt is refused and the loop fails explicitly instead of consuming
    // the rest of the budget.
    expect(repairCalls).toBe(2);
    expect(bakeoffCalls).toBe(3);
    const timing = JSON.parse(
      await fs.readFile(path.join(root, "evidence", "timing.json"), "utf8"),
    );
    expect(
      timing.entries.filter((entry: any) => entry.category === "repair"),
    ).toHaveLength(2);
    expect(
      timing.entries.filter((entry: any) => entry.category === "bakeoff"),
    ).toHaveLength(3);
  });


  function nearMissCandidate(overrides: Record<string, any> = {}) {
    return candidate("candidate-a", {
      valid: false,
      eligible: false,
      failures: ["rendered-reference: composition drift"],
      renderedReferenceFidelity: {
        pass: false,
        audit: {
          overallScore: 62,
          scores: { spatialRhythm: 60, imagery: 55, paletteAdherence: 90 },
          findings: [
            {
              severity: "major",
              category: "hero-geometry",
              viewport: "desktop",
              evidence: "hero drift",
              repair: "tighten the hero",
            },
          ],
        },
      },
      ...overrides,
    });
  }

  const nearMissGate = async () => ({
    version: 1,
    mode: "verify",
    status: "quality-blocked",
    audit: {
      verdict: "revise",
      findings: [
        {
          severity: "major",
          category: "spatial-rhythm",
          viewport: "both",
          evidence: "section pacing",
          recommendation: "tighten pacing",
        },
      ],
      operations: [],
    },
    blockers: [],
  });

  const blockDesignGate = async () => ({
    version: 1,
    mode: "verify",
    status: "quality-blocked",
    audit: {
      verdict: "block",
      findings: [
        {
          severity: "major",
          category: "imagery",
          viewport: "desktop",
          evidence: "The hero image is not industry-relevant.",
          recommendation: "replace the image",
        },
        {
          severity: "major",
          category: "hierarchy",
          viewport: "desktop",
          evidence: "The hero repeats the same promise.",
          recommendation: "tighten the hierarchy",
        },
      ],
      operations: [],
    },
    blockers: [],
  });

  const hardJudgeGate = async () => ({
    version: 1,
    mode: "verify",
    status: "quality-blocked",
    audit: {
      verdict: "revise",
      findings: [
        {
          severity: "major",
          category: "content-integrity",
          viewport: "desktop",
          evidence: "hero and about copy trail off mid-sentence",
          recommendation: "finish every sentence",
        },
      ],
      operations: [],
    },
    blockers: [
      {
        severity: "major",
        category: "content-integrity",
        viewport: "desktop",
        evidence: "hero and about copy trail off mid-sentence",
        recommendation: "finish every sentence",
      },
    ],
  });

  it("delivers a near-miss preview with open findings when the strict budget is exhausted", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const promotions: any[] = [];
    let bakeoffCalls = 0;
    let repairCalls = 0;
    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          report({
            selectedCandidateId: null,
            candidates: [nearMissCandidate()],
          }),
        );
      },
      runVisualGateImpl: nearMissGate,
      repairCandidateImpl: async () => {
        repairCalls += 1;
      },
      promoteImpl: async (options: any) => {
        promotions.push(options);
        return { candidateId: "candidate-a" };
      },
    });
    expect(result.status).toBe("previewed-with-open-findings");
    expect(bakeoffCalls).toBe(1);
    expect(repairCalls).toBe(0);
    expect(result.promotionReady).toBe(false);
    expect(result.nearMiss).toMatchObject({
      candidateId: "candidate-a",
      overall: 62,
    });
    expect(result.nearMiss.openFindings.length).toBeGreaterThanOrEqual(2);
    expect(promotions).toHaveLength(1);
    expect(promotions[0].selectionMode).toBe("creative-near-miss");
    const summary = JSON.parse(
      await fs.readFile(path.join(root, "evidence", "summary.json"), "utf8"),
    );
    expect(summary.status).toBe("previewed-with-open-findings");
    const finalReport = JSON.parse(
      await fs.readFile(
        path.join(root, "evidence", "final", "creative-bakeoff.json"),
        "utf8",
      ),
    );
    expect(finalReport.selectedCandidateId).toBe("candidate-a");
    expect(finalReport.nearMissSelection).toBe(true);
  });

  it("delivers a near-miss when the visual gate blocks on design findings only", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) =>
        writeBakeoffEvidence(
          options,
          report({
            selectedCandidateId: null,
            candidates: [nearMissCandidate()],
          }),
        ),
      runVisualGateImpl: blockDesignGate,
      repairCandidateImpl: async () => {},
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });
    expect(result.status).toBe("previewed-with-open-findings");
    expect(result.nearMiss.openFindings.join(" ")).toMatch(/imagery|hierarchy/);
  });

  it("restores the best measured state before delivering a near-miss preview", async () => {
    const { root, candidates } = await fixture(["candidate-a", "candidate-b"]);
    const promotions: any[] = [];
    let bakeoffCalls = 0;
    let repairCalls = 0;
    const regressed = () =>
      candidate("candidate-a", {
        valid: false,
        eligible: false,
        failures: ["rendered-reference: severe regression"],
        renderedReferenceFidelity: {
          pass: false,
          audit: {
            overallScore: 40,
            scores: { spatialRhythm: 40, imagery: 38, paletteAdherence: 42 },
            findings: [],
          },
        },
      });
    const sibling = candidate("candidate-b", {
      valid: false,
      eligible: false,
      failures: ["rendered-reference: sibling drift"],
      renderedReferenceFidelity: {
        pass: false,
        audit: {
          overallScore: 40,
          scores: { spatialRhythm: 40, imagery: 38, paletteAdherence: 42 },
          findings: [],
        },
      },
    });

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 2,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        const written = await writeBakeoffEvidence(
          options,
          report({
            selectedCandidateId: null,
            candidates: [
              bakeoffCalls === 1 ? nearMissCandidate() : regressed(),
              sibling,
            ],
          }),
        );
        for (const viewport of ["desktop", "compact", "mobile"])
          await fs.writeFile(
            path.join(options.screenshotsDir, `candidate-a-${viewport}.png`),
            `round-${bakeoffCalls}`,
          );
        return written;
      },
      runVisualGateImpl: nearMissGate,
      repairCandidateImpl: async () => {
        repairCalls += 1;
      },
      promoteImpl: async (options: any) => {
        promotions.push(options);
        return { candidateId: "candidate-a" };
      },
    });

    expect(result.status).toBe("previewed-with-open-findings");
    expect(result.nearMiss.candidateId).toBe("candidate-a");
    expect(repairCalls).toBeGreaterThan(0);
    expect(promotions).toHaveLength(1);
    expect(promotions[0].selectionMode).toBe("creative-near-miss");
    const finalShot = await fs.readFile(
      path.join(
        root,
        "evidence",
        "final",
        "screenshots",
        "candidate-a-desktop.png",
      ),
      "utf8",
    );
    expect(finalShot).toBe("round-1");
  });

  it("finalizes the round cap without a loop-scoped record", async () => {
    const source = await fs.readFile(
      "scripts/run-rendered-creative-repair.mjs",
      "utf8",
    );
    const terminal = source.slice(
      source.lastIndexOf("// The round cap is a terminal path"),
    );
    expect(terminal).toContain("finalizeTerminalState");
    expect(terminal).not.toMatch(/^\s*record\./mu);
  });

  it("counts the near-miss paid gate once after promotion copies it to final", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const outDir = path.join(root, "evidence");
    const gateReport = {
      version: 1,
      mode: "verify",
      status: "quality-blocked",
      blockers: [],
      model: "openai/gpt-6-luna",
      audit: {
        verdict: "revise",
        findings: [
          {
            severity: "major",
            category: "spatial-rhythm",
            viewport: "both",
            evidence: "section pacing",
            recommendation: "tighten pacing",
          },
        ],
        operations: [],
      },
      usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.05 },
      cache: { cost: 0.05 },
    };
    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir,
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) =>
        writeBakeoffEvidence(
          options,
          report({
            selectedCandidateId: null,
            candidates: [nearMissCandidate()],
          }),
        ),
      runVisualGateImpl: async (options: any) => {
        await fs.mkdir(path.dirname(options.reportPath), { recursive: true });
        await fs.writeFile(options.reportPath, JSON.stringify(gateReport));
        return gateReport;
      },
      repairCandidateImpl: async () => {},
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });
    expect(result.status).toBe("previewed-with-open-findings");
    const reportFiles = await fs.readdir(outDir, { recursive: true });
    expect(
      reportFiles.filter((name) => String(name).endsWith("visual-gate.json")),
    ).toEqual([
      expect.stringMatching(/^round-0\d\/near-miss-visual-gate\.json$/u),
      "final/visual-gate.json",
    ]);

    const summary = summarizeGenerationCosts(
      await readGenerationCostInputs({ repairDir: outDir }),
    );
    expect(
      summary.stages.find((stage: any) => stage.stage === "repair_qa"),
    ).toMatchObject({
      costUsd: 0.05,
      costKind: "actual",
      complete: true,
      detail: {
        calls: 1,
        duplicateReports: 1,
        sources: [
          expect.stringMatching(/^round-0\d\/near-miss-visual-gate\.json$/u),
        ],
      },
    });
    expect(summary.exact.stages.repair_qa).toMatchObject({
      amountUsd: "0.05",
      coverageComplete: true,
    });
  });

  it("repairs the candidate with the fewest hard failures first", async () => {
    const { root, candidates } = await fixture(["candidate-a", "candidate-b"]);
    const repairs: string[] = [];
    let bakeoffCalls = 0;
    const far = candidate("candidate-a", {
      valid: false,
      eligible: false,
      failures: [
        "desktop: horizontal overflow",
        "compact: horizontal overflow",
        "rendered-reference: composition drift",
      ],
      renderedReferenceFidelity: {
        pass: false,
        audit: {
          overallScore: 80,
          scores: { spatialRhythm: 80, imagery: 70, paletteAdherence: 90 },
          findings: [],
        },
      },
    });
    const near = candidate("candidate-b", {
      valid: false,
      eligible: false,
      failures: ["desktop: hero exceeds desktop viewport"],
      renderedReferenceFidelity: {
        pass: false,
        audit: {
          overallScore: 50,
          scores: { spatialRhythm: 50, imagery: 45, paletteAdherence: 88 },
          findings: [],
        },
      },
    });
    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        return writeBakeoffEvidence(
          options,
          bakeoffCalls === 1
            ? report({
                selectedCandidateId: null,
                candidates: [far, near],
              })
            : report({
                selectedCandidateId: "candidate-b",
                candidates: [candidate("candidate-b")],
              }),
        );
      },
      runVisualGateImpl: (options: any) => visualGate(options, "pass"),
      repairCandidateImpl: async ({ candidateId }: any) => {
        repairs.push(candidateId);
      },
      promoteImpl: async () => ({ candidateId: "candidate-b" }),
    });
    expect(result.status).toBe("passed");
    // The near candidate (one hero-fit fix) gets the budget, not the one with
    // three hard failures and a higher overall.
    expect(repairs[0]).toBe("candidate-b");
  });

  it("retries a rejection-cooldown candidate with explicit rejection context", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const calls: Array<{ bakeoffCalls: number; findings: any[] }> = [];
    let repairCalls = 0;
    let bakeoffCalls = 0;
    const failing = candidate("candidate-a", {
      valid: false,
      eligible: false,
      failures: ["desktop: horizontal overflow"],
      renderedReferenceFidelity: {
        pass: false,
        audit: {
          overallScore: 55,
          scores: { spatialRhythm: 55, imagery: 50, paletteAdherence: 90 },
          findings: [],
        },
      },
    });
    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 1,
        runBakeoffImpl: async (options: any) => {
          bakeoffCalls += 1;
          return writeBakeoffEvidence(
            options,
            report({ selectedCandidateId: null, candidates: [failing] }),
          );
        },
        runVisualGateImpl: nearMissGate,
        repairCandidateImpl: async (options: any) => {
          repairCalls += 1;
          calls.push({
            bakeoffCalls,
            findings: options.findings || [],
          });
          if (repairCalls === 1) {
            const error = new Error(
              "Creative repair edit 1 does not change the candidate source.",
            );
            Object.assign(error, { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });
            throw error;
          }
          return undefined;
        },
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/repair budget is exhausted/u);
    // One rejection cycle, a cooldown round, then a retry that carries the
    // rejection reason as explicit repair context.
    expect(calls).toHaveLength(2);
    expect(calls[0].bakeoffCalls).toBe(1);
    expect(calls[1].bakeoffCalls).toBeGreaterThanOrEqual(3);
    const context = calls[1].findings.find(
      (finding: any) => finding?.category === "repair-output-rejected",
    );
    expect(context).toBeTruthy();
    expect(String(context.evidence)).toMatch(/does not change/u);
  });

  it("degrades provider billing failures into blocked repairs instead of aborting", async () => {
    const { root, candidates } = await fixture(["candidate-a", "candidate-b"]);
    const promotions: any[] = [];
    const failingA = candidate("candidate-a", {
      valid: false,
      eligible: false,
      failures: ["rendered-reference: composition drift"],
      renderedReferenceFidelity: {
        pass: false,
        audit: {
          overallScore: 55,
          scores: { spatialRhythm: 55, imagery: 50, paletteAdherence: 90 },
          findings: [
            { severity: "major", category: "hero-geometry", evidence: "drift" },
          ],
        },
      },
    });
    const cleanB = candidate("candidate-b", {
      valid: false,
      eligible: false,
      failures: [],
      renderedReferenceFidelity: {
        pass: false,
        audit: {
          overallScore: 61,
          scores: { spatialRhythm: 61, imagery: 52, paletteAdherence: 91 },
          findings: [
            { severity: "major", category: "hero-geometry", evidence: "drift" },
          ],
        },
      },
    });
    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 1,
      runBakeoffImpl: async (options: any) =>
        writeBakeoffEvidence(
          options,
          report({
            selectedCandidateId: null,
            candidates: [failingA, cleanB],
          }),
        ),
      runVisualGateImpl: nearMissGate,
      repairCandidateImpl: async () => {
        throw new Error("OpenRouter creative repair failed (402).");
      },
      promoteImpl: async (options: any) => {
        promotions.push(options);
        return { candidateId: options.candidateId };
      },
    });
    // The billing failure blocks only that candidate's repairs; the loop
    // survives and delivers the hard-clean sibling as a near-miss preview.
    expect(result.status).toBe("previewed-with-open-findings");
    expect(result.nearMiss.candidateId).toBe("candidate-b");
    expect(result.rejectedCandidates["candidate-a"]).toMatch(
      /provider unavailable/iu,
    );
    expect(promotions[0].selectionMode).toBe("creative-near-miss");
  });

  it("refuses near-miss delivery when a hard gate failed", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const promotions: any[] = [];
    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 1,
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [
                nearMissCandidate({
                  failures: [
                    "desktop: horizontal overflow",
                    "rendered-reference: composition drift",
                  ],
                }),
              ],
            }),
          ),
        runVisualGateImpl: nearMissGate,
        repairCandidateImpl: async () => {},
        promoteImpl: async (options: any) => {
          promotions.push(options);
          return { candidateId: "candidate-a" };
        },
      }),
    ).rejects.toThrow(/repair budget is exhausted/u);
    expect(promotions).toHaveLength(0);
  });

  it("refuses near-miss delivery for a major content-integrity finding", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    const promotions: any[] = [];
    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 1,
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [nearMissCandidate()],
            }),
          ),
        runVisualGateImpl: hardJudgeGate,
        repairCandidateImpl: async () => {},
        promoteImpl: async (options: any) => {
          promotions.push(options);
          return { candidateId: "candidate-a" };
        },
      }),
    ).rejects.toThrow(/repair budget is exhausted/u);
    expect(promotions).toHaveLength(0);
  });

  it("honors CREATIVE_NEAR_MISS_PREVIEW=false", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    process.env.CREATIVE_NEAR_MISS_PREVIEW = "false";
    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 1,
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [nearMissCandidate()],
            }),
          ),
        runVisualGateImpl: nearMissGate,
        repairCandidateImpl: async () => {},
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/repair budget is exhausted/u);
  });

  it("never delivers a near-miss preview in promotion mode", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "promote",
        maxCycles: 1,
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [nearMissCandidate()],
            }),
          ),
        runVisualGateImpl: nearMissGate,
        repairCandidateImpl: async () => {},
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/repair budget is exhausted/u);
  });
  it("honors CREATIVE_REPAIR_STAGNATION=false and spends the full budget", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let repairCalls = 0;
    let bakeoffCalls = 0;
    // The afterEach hook restores the caller's ambient switch value.
    process.env.CREATIVE_REPAIR_STAGNATION = "false";
    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        mode: "preview",
        maxCycles: 3,
        runBakeoffImpl: async (options: any) => {
          bakeoffCalls += 1;
          return writeBakeoffEvidence(
            options,
            report({
              selectedCandidateId: null,
              candidates: [
                candidate("candidate-a", {
                  valid: false,
                  eligible: false,
                  failures: ["Rendered candidate needs repair."],
                }),
              ],
            }),
          );
        },
        repairCandidateImpl: async () => {
          repairCalls += 1;
        },
        promoteImpl: async () => {
          throw new Error("Must not promote an exhausted candidate");
        },
      }),
    ).rejects.toThrow("3-cycle repair budget is exhausted");
    expect(repairCalls).toBe(3);
    expect(bakeoffCalls).toBe(4);
  });

  it("allows the final render after independent reference and visual-gate repair budgets are used", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let bakeoffCalls = 0;
    let gateCalls = 0;
    let repairCalls = 0;

    const result = await runRenderedCreativeRepair({
      siteDir: root,
      candidatesDir: candidates,
      outDir: path.join(root, "evidence"),
      mode: "preview",
      maxCycles: 2,
      runBakeoffImpl: async (options: any) => {
        bakeoffCalls += 1;
        const needsReferenceRepair = bakeoffCalls <= 2;
        const candidateState = needsReferenceRepair
          ? candidate("candidate-a", {
              valid: false,
              eligible: false,
              referenceFidelity: { pass: false },
              renderedReferenceFidelity: {
                pass: false,
                audit: {
                  overallScore: 64,
                  findings: [{
                    severity: "major",
                    category: "composition",
                    viewport: "desktop",
                    evidence: "The reference composition is not yet met.",
                  }],
                },
              },
              failures: ["Reference fidelity is below its hard threshold."],
            })
          : candidate("candidate-a");
        return writeBakeoffEvidence(
          options,
          report({
            selectedCandidateId: needsReferenceRepair
              ? null
              : "candidate-a",
            promotionReady: !needsReferenceRepair,
            candidates: [candidateState],
          }),
        );
      },
      runVisualGateImpl: (options: any) => {
        gateCalls += 1;
        return visualGate(options, gateCalls <= 2 ? "revise" : "pass");
      },
      repairCandidateImpl: async () => {
        repairCalls += 1;
      },
      promoteImpl: async () => ({ candidateId: "candidate-a" }),
    });

    expect(result.status).toBe("passed");
    expect(bakeoffCalls).toBe(5);
    expect(gateCalls).toBe(3);
    expect(repairCalls).toBe(4);
  });

  it("rejects a passing visual-gate report when the process exits nonzero", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-visual-gate-exit-"),
    );
    roots.push(root);
    const siteDir = path.join(root, "site");
    const screenshotsDir = path.join(root, "screenshots");
    const reportPath = path.join(root, "visual-gate.json");
    const scriptPath = path.join(root, "fake-visual-gate.mjs");
    await fs.mkdir(path.join(siteDir, "src"), { recursive: true });
    await fs.mkdir(screenshotsDir, { recursive: true });
    await fs.writeFile(
      path.join(siteDir, "src/site.config.json"),
      JSON.stringify({ design: { experience: {} } }),
    );
    await fs.writeFile(
      scriptPath,
      `import fs from "node:fs";
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => index % 2 === 0 ? [...pairs, [value.replace(/^--/u, ""), all[index + 1]]] : pairs, []));
fs.writeFileSync(args.report, JSON.stringify({ status: "ok", blockers: [], audit: { verdict: "pass", findings: [] } }));
process.exit(1);
`,
    );

    await expect(
      runVisualGateProcess({
        siteDir,
        screenshotsDir,
        reportPath,
        visualGateScript: scriptPath,
      }),
    ).rejects.toThrow(/Creative visual gate could not run/iu);
  });

  it("restores the original three-file bundle if a staged repair swap fails", async () => {
    const { candidates } = await fixture(["candidate-a"]);
    const candidateDir = path.join(candidates, "candidate-a");
    const originals = Object.fromEntries(
      await Promise.all(
        ["Experience.jsx", "styles.css", "motion.js"].map(async (name) => [
          name,
          await fs.readFile(path.join(candidateDir, name), "utf8"),
        ]),
      ),
    );
    const fsImpl = {
      mkdir: fs.mkdir.bind(fs),
      writeFile: fs.writeFile.bind(fs),
      rm: fs.rm.bind(fs),
      rename: async (source: string, destination: string) => {
        if (
          source.includes(".rendered-repair-stage-") &&
          source.endsWith("styles.css")
        )
          throw new Error("simulated staged swap failure");
        return fs.rename(source, destination);
      },
    };

    await expect(
      writeCandidate(
        candidateDir,
        {
          experience: "export default function Repaired(){ return null; }",
          styles: ".repaired { display: block; }",
          motion: "export function mountExperienceMotion(){ return () => {}; }",
        },
        { fsImpl },
      ),
    ).rejects.toThrow("simulated staged swap failure");

    for (const [name, content] of Object.entries(originals))
      expect(await fs.readFile(path.join(candidateDir, name), "utf8")).toBe(
        content,
      );
    expect(
      (await fs.readdir(candidateDir)).some((name) =>
        name.startsWith(".rendered-repair-"),
      ),
    ).toBe(false);
  });

  it("rejects a stale visual-gate report when the process exits zero without writing a new report", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "launchloom-stale-visual-gate-"),
    );
    roots.push(root);
    const siteDir = path.join(root, "site");
    const screenshotsDir = path.join(root, "screenshots");
    const reportPath = path.join(root, "visual-gate.json");
    const scriptPath = path.join(root, "silent-visual-gate.mjs");
    await fs.mkdir(path.join(siteDir, "src"), { recursive: true });
    await fs.mkdir(screenshotsDir, { recursive: true });
    await fs.writeFile(
      path.join(siteDir, "src/site.config.json"),
      JSON.stringify({ design: { experience: {} } }),
    );
    await fs.writeFile(
      reportPath,
      JSON.stringify({
        status: "ok",
        blockers: [],
        audit: { verdict: "pass", findings: [] },
      }),
    );
    await fs.writeFile(scriptPath, "process.exit(0);\n");

    await expect(
      runVisualGateProcess({
        siteDir,
        screenshotsDir,
        reportPath,
        visualGateScript: scriptPath,
      }),
    ).rejects.toThrow(/produced no report/iu);
  });

  it("propagates unexpected screenshot access failures but ignores missing optional screenshots", async () => {
    const denied: any = new Error("permission denied");
    denied.code = "EACCES";
    await expect(
      collectAvailableScreenshots(["/tmp/blocked.png"], {
        fsImpl: {
          async access() {
            throw denied;
          },
        },
      }),
    ).rejects.toBe(denied);

    const missing: any = new Error("missing");
    missing.code = "ENOENT";
    await expect(
      collectAvailableScreenshots(["/tmp/missing.png"], {
        fsImpl: {
          async access() {
            throw missing;
          },
        },
      }),
    ).resolves.toEqual([]);
  });

  it("preserves the recovery backup when rollback itself cannot restore an original file", async () => {
    const { candidates } = await fixture(["candidate-a"]);
    const candidateDir = path.join(candidates, "candidate-a");
    const originalExperience = await fs.readFile(
      path.join(candidateDir, "Experience.jsx"),
      "utf8",
    );
    const fsImpl = {
      mkdir: fs.mkdir.bind(fs),
      writeFile: fs.writeFile.bind(fs),
      rm: fs.rm.bind(fs),
      rename: async (source: string, destination: string) => {
        if (
          source.includes(".rendered-repair-stage-") &&
          source.endsWith("styles.css")
        )
          throw new Error("simulated staged swap failure");
        if (
          source.includes(".rendered-repair-backup-") &&
          source.endsWith("Experience.jsx")
        )
          throw new Error("simulated rollback restore failure");
        return fs.rename(source, destination);
      },
    };

    await expect(
      writeCandidate(
        candidateDir,
        {
          experience: "export default function Repaired(){ return null; }",
          styles: ".repaired { display: block; }",
          motion: "export function mountExperienceMotion(){ return () => {}; }",
        },
        { fsImpl },
      ),
    ).rejects.toThrow(/recovery backup preserved at/iu);

    const recoveryDir = (await fs.readdir(candidateDir)).find((name) =>
      name.startsWith(".rendered-repair-backup-"),
    );
    expect(recoveryDir).toBeTruthy();
    expect(
      await fs.readFile(
        path.join(candidateDir, recoveryDir!, "Experience.jsx"),
        "utf8",
      ),
    ).toBe(originalExperience);
  });

  it("never repairs source for a visual-gate infrastructure error", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);
    let repairCalls = 0;

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({ candidates: [candidate("candidate-a")] }),
          ),
        runVisualGateImpl: async () => {
          throw new Error("visual judge provider unavailable");
        },
        repairCandidateImpl: async () => {
          repairCalls += 1;
        },
      }),
    ).rejects.toThrow("visual judge provider unavailable");

    expect(repairCalls).toBe(0);
  });

  it("rejects a bakeoff candidate directory that escapes the candidates root", async () => {
    const { root, candidates } = await fixture(["candidate-a"]);

    await expect(
      runRenderedCreativeRepair({
        siteDir: root,
        candidatesDir: candidates,
        outDir: path.join(root, "evidence"),
        runBakeoffImpl: async (options: any) =>
          writeBakeoffEvidence(
            options,
            report({
              candidates: [
                candidate("candidate-a", { directory: "../outside" }),
              ],
            }),
          ),
        runVisualGateImpl: async () => visualGate({}, "pass"),
        promoteImpl: async () => ({ candidateId: "candidate-a" }),
      }),
    ).rejects.toThrow(/escapes the candidates root/iu);
  });

  it("routes the generation workflow through the rendered repair orchestrator and checks the freshly built DOM", () => {
    const workflow = readFileSync(
      new URL("../.github/workflows/generate-client.yml", import.meta.url),
      "utf8",
    );
    expect(workflow).toContain("scripts/run-rendered-creative-repair.mjs");
    expect(workflow).not.toContain("for REPAIR_ROUND in 1 2");
    expect(workflow).not.toContain("for VISUAL_REPAIR_ROUND in 1 2");
    const buildIndex = workflow.indexOf(
      'PUBLIC_REVIEW_MODE=true PUBLIC_LAUNCHLOOM_API_URL="$LAUNCHLOOM_API_URL" npm run build',
    );
    const hostGuardIndex = workflow.indexOf('data-creative-host="true"');
    const candidateGuardIndex = workflow.indexOf(
      'data-creative-candidate=\\\"$CANDIDATE_ID\\\"',
    );
    expect(buildIndex).toBeGreaterThan(-1);
    expect(hostGuardIndex).toBeGreaterThan(buildIndex);
    expect(candidateGuardIndex).toBeGreaterThan(buildIndex);
  });
});


it("keeps rejected source-validation details and provider source out of public errors", async () => {
  const { root, candidates } = await fixture(["candidate-a"]);
  process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  const dir = path.join(candidates, "candidate-a");
  const desktop = path.join(root, "reference.png"); await fs.writeFile(desktop, "evidence");
  const metadata = JSON.parse(await fs.readFile(path.join(dir, "metadata.json"), "utf8"));
  metadata.referenceDna.evidence = { desktopScreenshot: { path: desktop } };
  metadata.referenceDna.sectionSequence = ["hero", "services", "faqs", "contact"];
  await fs.writeFile(path.join(dir, "metadata.json"), JSON.stringify(metadata));
  await fs.writeFile(path.join(dir, "content-manifest.json"), JSON.stringify({ values: {}, tokens: [] }));
  const original = await fs.readFile(path.join(dir, "Experience.jsx"), "utf8");
  const output = { experience: 'import x from "private@example.test"; export default () => null;', styles: "body{}", motion: "export function mountExperienceMotion(){ return () => {}; }" };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(output) } }] }))));
  let error: any;
  try { await defaultRepairCandidate({ candidateDir: dir, findings: ["contrast needs correction"], screenshots: [], model: "test/model" }); } catch (value) { error = value; }
  expect(error?.code).toBe("CREATIVE_REPAIR_OUTPUT_REJECTED");
  expect(error?.message).toBe("Creative repair output rejected by source validation.");
  expect(inspect(error)).not.toContain("private@example.test");
  expect(privateRepairRejectionEvidence(error)).toEqual(expect.objectContaining({ validationMessage: expect.any(String), payload: JSON.stringify(output) }));
  expect(await fs.readFile(path.join(dir, "Experience.jsx"), "utf8")).toBe(original);
});


it("stops the QA experiment immediately on a contract rejection without retrying", async () => {
  const { root, candidates } = await fixture();
  const rejection = Object.assign(new Error("bounded contract rejected"), { code: "CREATIVE_REPAIR_OUTPUT_REJECTED" });
  const repair = vi.fn(async (_options: any) => { throw rejection; });
  await expect(runRenderedCreativeRepair({ siteDir: root, candidatesDir: candidates, outDir: "repair", qaRepairExperiment: true, maxCycles: 1,
    runBakeoffImpl: async (options: any) => writeBakeoffEvidence(options, report({ selectedCandidateId: null, candidates: [candidate("candidate-a", { valid: false, eligible: false, failures: ["contrast"] }), candidate("candidate-b", { valid: false, eligible: false, failures: ["contrast"] })] })),
    repairCandidateImpl: repair,
  } as any)).rejects.toThrow("bounded contract rejected");
  expect(repair).toHaveBeenCalledTimes(1);
  expect(repair.mock.calls[0][0]).toEqual(expect.objectContaining({ automaticSpanRepair: true, fetchImpl: expect.any(Function) }));
});

it("records zero actual experiment calls before any rendering and keeps the zero-call success receipt", async () => {
 const {root,candidates}=await fixture();
 const result=await runRenderedCreativeRepair({siteDir:root,candidatesDir:candidates,outDir:"repair",qaRepairExperiment:true,maxCycles:1,
  runBakeoffImpl:async(options:any)=>{
   expect(JSON.parse(await fs.readFile(path.join(root,"repair/qa-provider-calls.json"),"utf8"))).toEqual({total:0,limit:2,candidates:{}});
   return writeBakeoffEvidence(options,report());
  },runVisualGateImpl:(options:any)=>visualGate(options,"pass"),promoteImpl:async()=>({candidateId:"candidate-a"})} as any);
 expect(result.status).toBe("passed");
 expect(JSON.parse(await fs.readFile(path.join(root,"repair/qa-provider-calls.json"),"utf8"))).toEqual({total:0,limit:2,candidates:{}});
});
it.each([false,true])("retains the exact actual-fetch receipt when repaired candidate failure=%s", async failure => {
 const {root,candidates}=await fixture();let renders=0,network=0;
 const options={siteDir:root,candidatesDir:candidates,outDir:"repair",qaRepairExperiment:true,maxCycles:1,
  fetchImpl:async()=>{network++; if(failure)throw Error("synthetic network failure");return Response.json({});},
  runBakeoffImpl:async(opts:any)=>writeBakeoffEvidence(opts,++renders===1?report({selectedCandidateId:null,promotionReady:false,candidates:[candidate("candidate-a",{valid:false,eligible:false,failures:["contrast"]})]}):report()),
  repairCandidateImpl:async({fetchImpl}:any)=>{await fetchImpl("https://openrouter.ai/api/v1/chat/completions",{method:"POST"});},
  runVisualGateImpl:(opts:any)=>visualGate(opts,"pass"),promoteImpl:async()=>({candidateId:"candidate-a"})};
 if(failure)await expect(runRenderedCreativeRepair(options as any)).rejects.toThrow("synthetic network failure");
 else expect((await runRenderedCreativeRepair(options as any)).status).toBe("passed");
 expect(network).toBe(1);
 expect(JSON.parse(await fs.readFile(path.join(root,"repair/qa-provider-calls.json"),"utf8"))).toEqual({total:1,limit:2,candidates:{"candidate-a":1}});
});

it("replaces a stale experiment receipt before a zero-call reasoning preflight failure", async () => {
 const {root,candidates}=await fixture();
 const evidence=path.join(root,"repair"); await fs.mkdir(evidence);
 const previous={total:1,limit:2,candidates:{"candidate-a":1}};
 await fs.writeFile(path.join(evidence,"qa-provider-calls.json"),JSON.stringify(previous));
 const metadataPath=path.join(candidates,"candidate-a","metadata.json");
 const metadata=JSON.parse(await fs.readFile(metadataPath,"utf8"));
 metadata.reasoning={effort:"xhigh",policyVersion:"adaptive-reasoning-v1",selectorModelVersion:"jev-1.13.0"};
 await fs.writeFile(metadataPath,JSON.stringify(metadata));
 const network=vi.fn();
 await expect(runRenderedCreativeRepair({siteDir:root,candidatesDir:candidates,outDir:"repair",qaRepairExperiment:true,maxCycles:1,fetchImpl:network})).rejects.toThrow(/incomplete adaptive reasoning metadata/iu);
 expect(network).not.toHaveBeenCalled();
 expect(JSON.parse(await fs.readFile(path.join(evidence,"qa-provider-calls.json"),"utf8"))).toEqual({total:0,limit:2,candidates:{}});
 const archives=await fs.readdir(evidence+"-prior"); expect(archives).toHaveLength(1);
 expect(JSON.parse(await fs.readFile(path.join(evidence+"-prior",archives[0],"qa-provider-calls.json"),"utf8"))).toEqual(previous);
});
