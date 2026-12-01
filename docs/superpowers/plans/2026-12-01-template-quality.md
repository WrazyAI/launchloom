# Template Quality Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Raise the design ceiling of generated sites by adding rights-clean Inspora design research and archive dossiers, expanding the composition vocabulary of the seven existing experience packs, and increasing the number of renderable source-derived foundations.

**Architecture:** Research is captured as a markdown artifact with a fixed structure, then used to author three archive-only dossiers and to drive bounded changes in two existing code paths: `scripts/foundation-sections.mjs` for section-role mapping, and `templates/client-site/src/lib/experience-pack.ts` plus `templates/client-site/src/styles/experience-packs.css` for pack composition. No new renderer, pack id, intake field, admin surface, or client-facing artifact is created.

**Tech Stack:** TypeScript, Astro, Vitest, Playwright capture scripts, Node 24 scripts, markdown dossiers, `browse` for browser inspection.

**Spec:** `docs/superpowers/specs/2026-12-01-template-quality-design.md`

## Global Constraints

- The seven experience pack ids are fixed: `cinematic-narrative`, `bold-utility`, `kinetic-poster`, `stage-index`, `editorial-ledger`, `results-ledger`, `season-wheel`. `experience-pack-promotion.test.ts` expects six production packs plus `season-wheel` internal.
- Baseline at design time: 150 foundations, 2 renderable, 146 needs-adaptation, 2 blocked.
- New Inspora dossiers must have `productionEligible: false`, an `archiveOnlyReason`, and `review.status: "reviewed"`.
- Every dossier prompt must be 900 to 18000 characters and contain exactly these headings: `visual hierarchy`, `page sequence`, `responsive translation`, `signature elements`, `prohibited patterns`.
- Captures are full-page at 1440x900 desktop and 390x844 mobile, with matching SHA-256 digests in the manifest.
- Screenshots are retained under an honestly labelled requester attestation. Never imply an independently verified owner grant. Never store Inspora video, source HTML, source CSS, or source copy.
- No em dashes in generated content or rendered client pages.
- Convergence freeze authorization covers **modifying existing** pack and foundation artifacts only. No new renderer, pack id, variant id, intake field, admin surface, or client-facing artifact.
- Worktree: `/home/maigreeks/projects/.worktrees/launchloom-template-quality`, branch `codex/launchloom-template-quality`, based on `origin/main` `4e10d808`.
- Work OS ledger task: `5ba919d1-1631-40a1-8ee3-ab8ce9e62e8c`.

## Review Focus

These are the failures most likely to bite a user even if every task's own tests pass. Each has a pinning test in an owning task.

1. An out-of-niche Inspora site becomes selectable for a client run → Task 2 test asserting `productionEligible === false` and absence from `buildInspirationPack` for core niches.
2. A gallery asset or source copy leaks into a dossier or generated page → Task 2 test asserting no Inspora video/source paths and no source copy in prompts.
3. A foundation is classified `renderable` without sealed content bindings → Task 3 test asserting every required slot has `contentPath` and the fixture has zero blockers.
4. Pack enrichment breaks pack inventory, fingerprint uniqueness, or production reachability → Task 4 test asserting the same seven ids, six production packs, and unique fingerprints.
5. A new composition regresses contrast or overflow at desktop, compact desktop, or mobile → Task 4 test asserting the new CSS stays scoped to its `.xp-*` root, and Task 5 rendered verification at all widths.

---

### Task 1: Inspora design research artifact

**Files:**
- Create: `docs/design-direction/inspora-2026-12-01.md`
- Create: `tests/inspora-design-research.test.ts`
- Create: `.github/agents/progress-update/UPDATE-2026-12-01.md`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: a markdown file with `## Shortlist`, `## Mechanics`, and `## Pack translation` sections. Each shortlisted site is a `### <Name>` section containing bullets that start exactly `- Domain:`, `- Inspora:`, `- Tags:`, `- Mechanics:`, and `- Pack translation:`. Later tasks select dossiers and composition changes from this file.

- [ ] **Step 1: Make dependencies available in the worktree**

Run:
```bash
cd /home/maigreeks/projects/.worktrees/launchloom-template-quality
ln -s /home/maigreeks/projects/launchloom/node_modules node_modules
ln -s /home/maigreeks/projects/launchloom/templates/client-site/node_modules templates/client-site/node_modules
```
Expected: both symlinks resolve, no files in the shared checkout are modified.

- [ ] **Step 2: Write the failing research-structure test**

`tests/inspora-design-research.test.ts` reads `docs/design-direction/inspora-2026-12-01.md` and asserts: the three `##` headings exist; at least 8 `###` site entries exist; every entry contains all five exact bullet prefixes; every pack id named after `- Pack translation:` belongs to the seven allowed ids.

- [ ] **Step 3: Run the test to verify it fails**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/inspora-design-research.test.ts`
Expected: FAIL because the file does not exist.

- [ ] **Step 4: Inspect Inspora with browse and write the research file**

Use `tools.browse.navigate({ url: "https://www.inspora.design/websites" })` through `execute`, keep the returned `tab`, and for each chosen site click its `View <name> website details` button and read the `aside.detail-fit-sidebar` text with `tools.browse.eval`. Inspect at least 10 distinct sites, favouring `Design`/`Portfolio`/`Agency` and `Typography`/`3D`/`Animated` tags and the few with a plausible core-niche fit. Record for each: exact name, live domain from the `View Site` link, Inspora detail URL, category/theme/colour/technology tags, and observed mechanics. In `## Mechanics` describe hero composition, section rhythm, type scale, colour fields, motion primitive, image roles, and mobile recomposition. In `## Pack translation` name at least one of the seven pack ids and the specific mechanic that could be transferred. Close every tab opened. Do not copy source copy, video, HTML, or CSS.

- [ ] **Step 5: Run the test to verify it passes**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/inspora-design-research.test.ts`
Expected: PASS.

- [ ] **Step 6: Record progress and commit**

Append a timestamped section to `.github/agents/progress-update/UPDATE-2026-12-01.md` naming the task, branch, Work OS id, shortlist count, and browser evidence. Then:
```bash
git add docs/design-direction tests/inspora-design-research.test.ts .github/agents/progress-update/UPDATE-2026-12-01.md
git commit -m "docs: record Inspora design mechanics research"
```

---

### Task 2: Three archive-only Inspora dossiers

**Files:**
- Create: `data/reference-library/dossiers/inspora-<slug>/` for three sites chosen from Task 1 (each with `manifest.json`, `design-prompt.md`, `capture-record.json`, `screenshots/desktop.png`, `screenshots/mobile.png`, `rights/requester-attestation.md`, `rights/gallery-preview-provenance.md`)
- Modify: `data/reference-library/archive-index.json`, `data/inspiration-registry.json`
- Create: `tests/inspora-archive-dossiers.test.ts`

**Interfaces:**
- Consumes: `docs/design-direction/inspora-2026-12-01.md` from Task 1.
- Produces: three dossiers with ids `inspora-<slug>`, each loadable by `loadReferenceDossier`, with `productionEligible: false`; registry and archive-index records for all three.

- [ ] **Step 1: Write the failing dossier test**

`tests/inspora-archive-dossiers.test.ts` imports `loadReferenceDossier` from `../scripts/reference-dossier.mjs`, `buildInspirationPack` from `../scripts/inspiration-registry.mjs`, and reads the three JSON indexes. For each `inspora-` dossier it asserts: `loadReferenceDossier` resolves; `productionEligible` is `false`; `archiveOnlyReason` and `review.status === "reviewed"`; prompt length 900–18000 with the five required headings; desktop and mobile SHA-256 digests match retained PNG bytes; `archive-index.json` and `data/inspiration-registry.json` each contain the id. It also asserts `buildInspirationPack({ seed: "inspora-probe", industry: "home-care", styleTerms: [], recentReferenceIds: [], recentRouteSignatures: [] }, registry)` does not contain any `inspora-` id, and that no prompt or manifest value contains the Inspora video URL or gallery source HTML.

- [ ] **Step 2: Run the test to verify it fails**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/inspora-archive-dossiers.test.ts`
Expected: FAIL because the dossier folders do not exist.

- [ ] **Step 3: Capture the three sites**

For each chosen site run:
```bash
node scripts/capture-reference-screenshots.mjs --url <live-url> --output-dir data/reference-library/dossiers/inspora-<slug>/screenshots
```
Copy the generated `capture-record.json` into the dossier root. If a capture fails or reports broken images or page errors, choose another site from the research file and record the substitution in progress notes.

- [ ] **Step 4: Author manifests, prompts, and rights records**

For each dossier, write `manifest.json` following the `a1-craft-collage-field` shape: `schemaVersion: 1`, unique lowercase id, `productionEligible: false`, `archiveOnlyReason`, `referenceName`, `familyId`, `source` with `rights: "permission-cleared"`, `rightsEvidencePath`, `provenanceEvidencePaths`, `businessKinds`, all six `tags` groups, `evidence` with the captured viewport and digest values, `referenceDna` with all validated fields, and `review`. Write `rights/requester-attestation.md` naming the owner's 2026-12-01 authorization and stating that no source-owner grant was attached or independently verified. Write `rights/gallery-preview-provenance.md` naming the Inspora detail URL. Write `design-prompt.md` with the five required headings plus the implementation-brief block required by `docs/site-generation-guidelines.md`, describing transferable mechanics only.

- [ ] **Step 5: Register the dossiers**

Run `node scripts/materialize-a1-archive-dossiers.mjs --write` to rebuild `archive-index.json` from all non-production manifests. Add records for the three new ids to `data/inspiration-registry.json` with `dossierPath`, `screenshotPath`, `mobileScreenshotPath`, and evidence fields matching the manifests. Do not add them to `core-collection.json`.

- [ ] **Step 6: Run the test to verify it passes**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/inspora-archive-dossiers.test.ts tests/reference-dossier.test.ts tests/reference-archive-index.test.ts tests/inspiration-registry.test.ts`
Expected: all PASS, and the archive index contains three additional entries.

- [ ] **Step 7: Record progress and commit**

Append a timestamped section to the progress file with the three ids, capture evidence, rights decision, and test results. Then:
```bash
git add data/reference-library/dossiers/inspora-* data/reference-library/archive-index.json data/inspiration-registry.json tests/inspora-archive-dossiers.test.ts .github/agents/progress-update/UPDATE-2026-12-01.md
git commit -m "feat: add archive-only Inspora reference dossiers"
```

---

### Task 3: Foundation section-role mapping

**Files:**
- Modify: `scripts/foundation-sections.mjs` (specifically `ROLE_PATTERNS`, `detectRole`, and `repeatedItemMapping`)
- Modify: `tests/foundation-sections.test.ts`, `tests/compile-source-foundation.test.ts`
- Modify: `data/reference-library/foundation-index.json` (regenerated)

**Interfaces:**
- Consumes: `## Mechanics` from Task 1 and the blocker counts in `foundation-index.json`.
- Produces: `detectFoundationSections({ html, dossierId, license })` maps at least two additional observed section patterns to supported roles without inventing content; an increased renderable count in the regenerated foundation index.

- [ ] **Step 1: Write the failing section-role tests**

In `tests/foundation-sections.test.ts`, add a case using `createFoundationFixture` and `detectFoundationSections` whose section id/class and heading use a pattern from Task 1 that currently yields `unknown` and `unmapped-section-content`. Assert the detected role is the expected supported role and no `unmapped-section-content` blocker remains. In `tests/compile-source-foundation.test.ts`, add a case asserting the compiled manifest has `compatibility === "renderable"`, every slot with `required === true` has a non-empty `contentPath`, and no source demo copy survives.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/foundation-sections.test.ts tests/compile-source-foundation.test.ts`
Expected: FAIL with an `unknown` role and an unmapped-content blocker.

- [ ] **Step 3: Extend the role mapping**

Add the two observed patterns to `ROLE_PATTERNS` and, only where an existing `ITEM_PATHS` mapping can supply sealed content, extend `repeatedItemMapping`. Do not add a new role to `HEADING_PATHS` or `BODY_PATHS` without a corresponding sealed content path. Keep `detectRole` scoring behaviour for existing patterns unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/foundation-sections.test.ts tests/compile-source-foundation.test.ts tests/foundation-schema.test.ts`
Expected: all PASS; the new role cases are renderable.

- [ ] **Step 5: Regenerate and check the foundation index**

Run:
```bash
node scripts/compile-source-foundations.mjs --all --write
node scripts/compile-source-foundations.mjs --all --check
```
Expected: `--check` exits 0, `summary.renderable` is greater than 2, and `summary.blocked` remains 2.

- [ ] **Step 6: Record progress and commit**

Append a timestamped section with the patterns added, before/after renderable counts, and test results. Then:
```bash
git add scripts/foundation-sections.mjs tests/foundation-sections.test.ts tests/compile-source-foundation.test.ts data/reference-library/foundation-index.json .github/agents/progress-update/UPDATE-2026-12-01.md
git commit -m "fix: map additional reference sections into renderable foundations"
```

---

### Task 4: Pack composition enrichment

**Files:**
- Modify: `templates/client-site/src/lib/experience-pack.ts` (pack definitions only)
- Modify: `templates/client-site/src/styles/experience-packs.css`
- Modify: `tests/experience-pack.test.ts`, `tests/experience-pack-promotion.test.ts`, `tests/pack-contact-contrast.test.ts`

**Interfaces:**
- Consumes: `## Pack translation` from Task 1.
- Produces: three of the six production packs with one changed blueprint field each (`typography`, `rhythm`, or `services`) and one bounded CSS composition block scoped to that pack's existing `.xp-*` root. Pack ids, variant ids, section-order length, and required sections stay unchanged.

- [ ] **Step 1: Write the failing pack tests**

In `tests/experience-pack.test.ts`, add a case asserting that at least three production packs now declare the specific `typography`/`rhythm`/`services` values recorded in Task 1 for their ids, and that the pack registry still has exactly seven ids with unique variant fingerprints and one primary `standard` variant. In `tests/pack-contact-contrast.test.ts`, add a case reading the new scoped CSS block and asserting every selector in it begins with the pack's `.xp-*` root and that existing contact-band focus-ring rules are unchanged. Keep `tests/experience-pack-promotion.test.ts` asserting six production packs plus `season-wheel` internal, updating only composition expectations that the plan intentionally changes.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/experience-pack.test.ts tests/experience-pack-promotion.test.ts tests/pack-contact-contrast.test.ts`
Expected: FAIL because the blueprint fields and CSS block are not present.

- [ ] **Step 3: Apply the blueprint changes**

In `templates/client-site/src/lib/experience-pack.ts`, change exactly one allowed field on each of three production packs to the value named in Task 1. Do not add union members, pack ids, variant ids, or section types.

- [ ] **Step 4: Add the scoped CSS composition**

In `templates/client-site/src/styles/experience-packs.css`, add at most one composition block per touched pack, scoped to its existing `.xp-*` root, implementing the signature mechanic recorded in Task 1. Use existing `--ll-*` role variables for colour. Do not add global selectors, change contact-band rules, or embed text.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/experience-pack.test.ts tests/experience-pack-promotion.test.ts tests/pack-contact-contrast.test.ts`
Expected: all PASS, with no weakened promotion or contrast assertions.

- [ ] **Step 6: Record progress and commit**

Append a timestamped section naming the three packs, changed fields, signature mechanics, and test results. Then:
```bash
git add templates/client-site/src/lib/experience-pack.ts templates/client-site/src/styles/experience-packs.css tests/experience-pack.test.ts tests/experience-pack-promotion.test.ts tests/pack-contact-contrast.test.ts .github/agents/progress-update/UPDATE-2026-12-01.md
git commit -m "feat: enrich three existing experience pack compositions"
```

---

### Task 5: Full verification and receipt

**Files:**
- Modify: `.github/agents/progress-update/UPDATE-2026-12-01.md`
- Modify: `.collab/task-complete.log` (receipt only)

**Interfaces:**
- Consumes: all four prior tasks.
- Produces: a verified statement of what passed, rendered inspection evidence, and an explicit list of remaining follow-ups.

- [ ] **Step 1: Run targeted suites**

Run:
```bash
PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npx vitest run tests/inspora-design-research.test.ts tests/inspora-archive-dossiers.test.ts tests/reference-dossier.test.ts tests/reference-archive-index.test.ts tests/inspiration-registry.test.ts tests/foundation-sections.test.ts tests/compile-source-foundation.test.ts tests/foundation-schema.test.ts tests/experience-pack.test.ts tests/experience-pack-promotion.test.ts tests/pack-contact-contrast.test.ts
```
Expected: all PASS.

- [ ] **Step 2: Run repository checks and build**

Run:
```bash
PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npm run check
PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npm run build
```
Expected: `check` reports 0 errors and 0 warnings; `build` exits 0.

- [ ] **Step 3: Run the local release gate**

Run:
```bash
PATH=/home/zahemen/.nvm/versions/node/v24.20.0/bin:$PATH npm run verify:local-release -- --config templates/client-site/src/site.config.json --build
```
Expected: `rendered_revision_verified=true` and `SEO review release gate passed.`

- [ ] **Step 4: Inspect rendered output with browse**

Start a local preview of the built template, then use `tools.browser.navigate` through `execute` (or `tools.browse.navigate` if the in-app browser is unavailable) to open it. Capture desktop and mobile screenshots and inspect them for the requested sections, contextual imagery, readable contrast, working calls/forms, horizontal overflow, and em dashes. Close every tab opened. Record observed evidence in the progress file; distinguish local browser evidence from any staging or production evidence.

- [ ] **Step 5: Complete the ledger and receipt**

Update the Work OS task description with verified outcomes, then run:
```bash
bash ./task_complete "Enriched existing pack and foundation templates with Inspora-derived mechanics; validated by targeted suites, checks, build, release gate, and rendered inspection"
```
Expected: the receipt records UTC time, branch `codex/launchloom-template-quality`, and short HEAD hash. Commit the progress file and receipt.

- [ ] **Step 6: Integration handoff**

Do not merge or push yet. Report exact verification results, changed files, and remaining follow-ups so the owner can decide on integration and deployment.
