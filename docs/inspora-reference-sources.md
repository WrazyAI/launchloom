# Inspora reference source inventory

`data/reference-library/inspora-inventory.json` records the websites currently
shown on the public Inspora archive at <https://www.inspora.design/websites>.
It was collected on 2026-12-01 by reading each site's public detail panel in
the browser. Each record contains the name, credited creator, outbound site
URL, Inspora detail URL, short summary, Inspora's longer visual description,
and the category, theme, colour and technology filters shown on the page.

## What this is

This is a discovery inventory, not a set of dossiers. A production dossier in
`data/reference-library/dossiers/` requires full-page desktop and mobile
captures, a structured Reference DNA contract, a design prompt, rights
evidence, extracted foundation material, and registry/index entries. None of
those artifacts were created for these sites.

The records deliberately contain only metadata that Inspora publishes about
each site. They are a lead list for deciding which sites are worth studying,
not evidence of visual quality and not approved model input.

Eight records are now promoted into archive-only dossiers. `money-in-check`
and `greptile` were promoted on 2026-12-02; `anime-js`, `supaste`,
`the-content-architecture`, `overmind`, `relace` and `unkey` were promoted on
2026-12-07 after the owner approved the same requester-attested treatment and
source extraction for the batch. Each retains screenshots, Reference DNA, a
design prompt, a requester attestation, provenance, and extracted source
HTML/CSS under `template/source`. None is production-eligible, and neither
source nor captures may be transferred into client sites.

The 2026-12-07 captures for `money-in-check` and `greptile` were refreshed and
their manifest digests updated. Publishing those PNGs and the six new sets to
R2 is pending a valid Cloudflare API token; the token in the local environment
returned 401 for both listing and uploading objects.

## Rights and use limits

These are third-party showcase sites. No source code, copy, logos,
photography, fonts, trade dress, or client claims were extracted or retained.
No site owner grant is attached. The library already contains three archive
dossiers built from this archive (`inspora-huge`, `inspora-caractere-bois` and
`inspora-floema`); each carries a separate requester attestation in which the
LaunchLoom owner authorized retaining captures of that specific site on
2026-12-01. That attestation does not extend to the other sites in this
inventory. The inventory therefore:

- is not `productionEligible` and is not added to the inspiration registry;
- is not loaded into the reference pack, prompts, or rendered candidates;
- must not be used as client assets or as proof of business facts;
- may only support a later, separately authorized mechanics study.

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
