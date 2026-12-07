# Inspora reference source inventory

`data/reference-library/inspora-inventory.json` records the websites currently
shown on the public Inspora archive at <https://www.inspora.design/websites>.
It was collected on 2026-12-01 by reading each site's public detail panel in
the browser. Each record contains the name, credited creator, outbound site
URL, Inspora detail URL, short summary, Inspora's longer visual description,
and the category, theme, colour and technology filters shown on the page.

## What this is

This file began as a discovery inventory. A production dossier in
`data/reference-library/dossiers/` requires full-page desktop and mobile
captures, a structured Reference DNA contract, a design prompt, rights
evidence, extracted source material, and registry/index entries. Those
artifacts now exist for eleven promoted sites; the remaining records are still
only metadata published by Inspora and act as leads, not approved model input.

Eight records are now promoted into production-eligible dossiers. `money-in-check`
and `greptile` were promoted on 2026-12-02; `anime-js`, `supaste`,
`the-content-architecture`, `overmind`, `relace` and `unkey` were promoted on
2026-12-07 after the owner approved the same requester-attested treatment and
source extraction for the batch. Each retains screenshots, Reference DNA, a
design prompt, a requester attestation, provenance, and extracted source
HTML/CSS under `template/source`. On 2026-12-07 the owner authorized promoting
these eight from archive-only to production-eligible reference use. They carry
curated desktop and mobile composition topology and can be selected for
business-matched non-core requests such as software and technology. Source
branding, copy, imagery, fonts, and code still must not transfer into client
sites.

The 2026-12-07 captures for `money-in-check` and `greptile` were refreshed and
their manifest digests updated. All 16 new or refreshed PNGs were published to
R2 after the owner created a valid Cloudflare API token in the browser; the
reference asset manifest now has 323 verified entries.

## Rights and use limits

These are third-party showcase sites. Source HTML/CSS was extracted for the
promoted dossiers under owner authorization, but no source copy, logos,
photography, fonts, trade dress, or client claims were transferred into client
work, and no client claims were invented. No site owner grant is attached. The library still contains three archive-only
dossiers from this archive (`inspora-huge`, `inspora-caractere-bois` and
`inspora-floema`) with their original 2026-12-01 attestations. The eight
promoted dossiers carry updated attestations that explicitly authorize
production-eligible reference use. The remaining inventory records stay
discovery-only: they are not `productionEligible`, are not loaded into packs,
must not be used as client assets or proof of business facts, and need a
separate authorization before promotion.

The repository's website-source-extraction rule requires a requester-stated
owner permission before capturing or extracting a site. Being listed on
Inspora is not such a statement.

## Promoting a record into a dossier

Promotion is a separate task with its own approval. For a chosen record:

1. Confirm the rights basis with the owner and record it honestly as a
   requester attestation, never as an independently verified grant.
2. Capture the full desktop and mobile pages and retain the matching PNGs and
   digests under the new dossier folder.
3. Author the design prompt and Reference DNA from observed layout and
   interaction mechanics, without source copy, branding, assets, or claims.
4. Run the reference template extraction, library sync, registry checks and
   focused tests described in `data/reference-library/README.md`.

Until those steps are complete, keep these records out of generation.
