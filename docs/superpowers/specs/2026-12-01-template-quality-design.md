# Raise the design ceiling of generated sites

Date: 2026-12-01

## Intent and why

Generated sites resolve to a small, familiar set of layouts. The owner's
assessment is that the pipeline works but the templates plateau at "decent":
they produce a competent local-business page and cannot go beyond it. This is
a *template vocabulary* problem, not a run-reliability problem. Creative run
completion is explicitly out of scope.

The Inspora websites archive (`https://www.inspora.design/websites`) is the
proposed source of fresh visual direction. It is a curated gallery of recent
work with strong composition, type, motion and colour treatment. Its entries
are not local-service businesses and cannot become production references for
our 16 niches. What they can supply is transferable design mechanics.

Observed baseline:

- `templates/client-site/src/lib/experience-pack.ts` defines seven pack ids:
  `cinematic-narrative`, `bold-utility`, `kinetic-poster`, `stage-index`,
  `editorial-ledger`, `results-ledger`, `season-wheel`.
- `data/reference-library/foundation-index.json` reports 150 source-derived
  foundations, of which 2 are renderable, 146 need adaptation, and 2 are
  blocked. The client template ships one foundation (`season-wheel`).
- Inspora's feed contains 63 cards, roughly 54 unique sites after removing
  sponsor repeats. Only one or two map to a core business niche.

## Goals

1. Expand the composition vocabulary available to the seven existing packs
   and to the foundation renderer using mechanics observed in Inspora sites.
2. Increase the number of source-derived foundations that can actually
   render, by clearing blockers on a small, chosen set.
3. Record the Inspora research in the repository as archive-only material,
   with honest rights records and no copied gallery assets.
4. Leave all existing pack ids, route contracts, selectors, intake fields and
   admin surfaces unchanged.

## Non-goals

- No new renderer, pack id, intake field, admin surface, or client-facing
  artifact.
- No attempt to raise creative run completion (5/60 in the last 100 runs).
- No new production-eligible dossier from an out-of-niche gallery site.
- No change to reference selection or business-kind routing.

## Anti-goals

- Flattening distinct recipes into one generic card layout.
- Copying Inspora source HTML, CSS, video, images, or copy into generated
  pages or dossiers.
- Inventing client facts, reviews, credentials, prices, or staff to make a
  layout look richer.
- Weakening contrast, overflow, SEO, or reference-fidelity gates to make the
  change look successful.

## Constraints

- **Convergence freeze.** The repository forbids adding new renderers, intake
  fields, admin surfaces, or client-facing artifacts until five consecutive
  green runs exist across creative, foundation and pack renderers. This
  design *modifies* existing pack and foundation artifacts rather than adding
  new ones. The owner explicitly authorized these modifications on
  2026-12-01. No new renderer, pack id, intake field, admin surface or
  client-facing artifact is permitted. Baseline at design time: overall
  23/100, creative 5/60, pack 18/40.
- **Rights.** Inspora is a discovery/gallery source, equivalent to Awwwards or
  Lapa Ninja under `data/reference-library/README.md`. Only transferable
  observations may be stored by default. The owner explicitly authorized
  browser-captured screenshot retention on 2026-12-01. Captures must still be
  labelled a requester attestation, not an independently verified owner grant,
  and gallery video or source assets remain excluded.
- **Generation rules from `docs/site-generation-guidelines.md`:** one primary
  and one secondary action, verified facts only, no em dashes in rendered
  content, readable contrast at desktop/compact/mobile, no horizontal
  overflow, and reference adherence to the assigned recipe.
- **Verification:** targeted tests, `npm run check`, a production build, and
  rendered desktop/compact-desktop/mobile inspection of representative
  routes for every touched pack.

## Decisions made here (builder may rely on these)

1. **Research is mechanics-first.** For each chosen Inspora site, record
   hero composition, section order and rhythm, type scale and pairing,
   colour field strategy, motion primitive, image roles, and mobile
   recomposition. Do not record its brand copy or assets as reusable content.
2. **A shortlist, not the whole feed.** Inspect roughly 10 visually distinct
   entries with the browser, favouring the already-tagged
   `Design`/`Portfolio`/`Agency` and `Typography`/`3D`/`Animated` subsets, plus
   the few entries with a plausible niche fit. The shortlist is chosen by the
   builder from observed evidence and recorded in the design research file.
3. **Pack changes stay inside existing ids.** Enrich the composition options
   in `templates/client-site/src/styles/experience-packs.css` and the matching
   `templates/client-site/src/components/experiences/*.astro` components.
   No new pack id, no new route shape, no new selection branch.
4. **Foundation work targets existing sources.** Choose source-derived
   foundations already at `needs-adaptation` whose composition is distinct
   from the two currently renderable ones, and clear only the blockers that
   can be resolved by mapping required slots to sealed client content.
   Leave genuinely blocked sources blocked.
5. **Dossier additions are archive-only and are wanted.** The owner's original
   request was to expand the dossier library with these websites, so archive
   dossiers are part of the deliverable. They carry `productionEligible: false`,
   a design prompt describing transferable mechanics, and a rights record.
   They are design research, not selectable client references.
6. **Order of work:** research shortlist, then foundation adaptation, then
   pack enrichment, then verification. Foundation work goes first because
   two renderable sources is the hardest ceiling and it exercises the same
   mechanics the pack work will use.
7. **Branch and tracking:** all changes live in
   `/home/maigreeks/projects/.worktrees/launchloom-template-quality` on
   `codex/launchloom-template-quality`, created from current `origin/main`.
   The Work OS ledger task is `5ba919d1-1631-40a1-8ee3-ab8ce9e62e8c`.

## Left to the builder

- The exact shortlist of Inspora sites, chosen from rendered evidence.
- Which specific `needs-adaptation` foundations to attempt, and which
  blockers are honestly resolvable without inventing content.
- The concrete CSS and component edits for each touched pack, subject to the
  decisions above.
- Test commands and rendered inspection evidence, reported precisely.

## Owner authorization (granted 2026-12-01)

1. Modifying the seven existing pack components/styles and the foundation
   artifacts during the convergence freeze is authorized, on the basis that
   this enriches existing artifacts rather than adding new ones.
2. Retaining browser-captured screenshots of Inspora sites is authorized,
   with a requester attestation and no gallery video or source assets.
