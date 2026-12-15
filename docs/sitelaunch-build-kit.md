# SiteLaunch Advanced build kit

Builds a SiteLaunch Advanced client's site in GHL AI Studio with the
Dominic & Dalton Builder Prompt Playbook 2.0, using what the H.L. Bowman pilot
(Dec 11 to 12, 2026, project 1797017554205864734) learned. The merged-flow spec
lives in the Claude doc "SiteLaunch + full playbook: merged flow spec".

The kit does not drive AI Studio. It prepares every message so a person or an
agent can paste them in order, and it lists the checkpoints that need a human.

## Run it

```bash
node scripts/sitelaunch-build-kit.mjs \
  --playbook "/path/to/Copy-of-Dominic-Baptist-AI-Studio-Website.md" \
  --launch-file /path/to/client-launch-file.ts \
  --out /path/to/output/<client-slug>
```

- `--playbook`: the Google Docs markdown export of Playbook 2.0. The playbook
  is the boss's licensed copy and is not stored in this repository.
- `--launch-file`: the client's Advanced launch file from SiteLaunch
  (`CLIENT_SITE`, `CLIENT_NOTES`, `ADVANCED_BRIEF`).
- Optional: `--services "Name|slug; Name|slug"`, `--areas "City, ST|slug; ..."`
  and `--name "Business"` when the client's day-1 answers change them.

Output:

- `questionnaire.md`: the playbook questionnaire filled from the launch file,
  every field marked owner-confirmed, drafted from the old site, or UNKNOWN.
- `messages/`: one file per AI Studio message, numbered in send order.
- `RUN-SHEET.md`: the checklist, warnings and checkpoints for this client.

Files ending in `.TEMPLATE.txt` need the builder to fill them in first (client
answers, image URLs, the prompt number to continue).

## What the kit adds to the playbook

| Pilot finding | Kit change |
|---|---|
| AI Studio rewrote "hl" as "CRM" inside URLs | A client spelling rule in the Operating Rules lists the approved URLs and forbids changing them. The script warns when a name or URL contains "hl". |
| The launch file fills 35 of 54 questionnaire fields | `questionnaire.md` is generated with the spec's mapping; the old site text goes in as drafts. |
| Prompt 9 and 11 must run once per service and area | One file per service and per area, placeholders filled. |
| The playbook produced no usable form or map | Prompt 13 gets a native estimate form add-on, then `13b` connects CRM form tracking. Prompt 14 gets an always-visible office map when an address is known. |
| Consent sentence appeared twice | The form add-on keeps one, inside the form. |
| Prompt 15 needs a photo order and AI image rules | `15-media.TEMPLATE.txt` carries the source order, the temporary-image rules and one slot per page. |
| "4:30 p.m.." slipped past the sweep | Prompt 17 also checks doubled punctuation, em dashes and "CRM" text. |
| Prompt 18 hit the ~15 minute run limit twice | Split into 18a core pages, 18b service pages, 18c area pages. `continue.TEMPLATE.txt` covers any other stopped run. |
| AI Studio cannot test in a browser | The run sheet's builder QA checklist. |

## Human checkpoints (never skip)

1. Team approval before the Prompt 1 questions go to the client, and the
   client's answers before Prompt 2.
2. The boss knows before `13b` connects a client's form to the CRM; each
   connection can add custom contact fields to the Wrazy Designs sub-account.
3. Approval before any paid Photo Studio batch (our internal copy only).
4. Builder browser QA after Prompt 20, then client review. Publishing and
   domains stay with the team.

## Tests

`tests/sitelaunch-build-kit.test.ts` runs the script on a synthetic playbook and
launch file in `tests/fixtures/sitelaunch-build-kit/`.
