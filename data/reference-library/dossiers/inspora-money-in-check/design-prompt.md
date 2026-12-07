Build a quiet editorial product narrative, not a generic landing page. Use the paired screenshots as evidence for hierarchy, page rhythm, and interaction mechanics only. Do not reproduce the source book title, author identity, cover art, page spreads, prices, exact wording, or any financial claim. Every fact, price, name, and image must come from the client's verified content tokens and supplied assets.

## visual hierarchy

Open on a warm paper surface ruled by a faint grid. Place a thin editorial navigation at the top with small serif section links and one clearly marked purchase or primary action. Below it, give most of the first viewport to an oversized two-line serif title in a single strong color, with one symbolic object centered over the letterforms. Add a short attribution line and a compact four-part metadata row under the title. Use a high-contrast editorial serif for display and a smaller readable serif for body copy. Keep long reading passages in a muted tone but never below the contrast needed for comfortable reading. Avoid filling the opening with cards, badges, or repeated claims.

## page sequence

Sequence the page as: thin navigation; monumental title stage with its symbolic object; metadata row; one long centered story passage; a solid color product panel; a documentation spread that shows the product in use; a plain format and price table with one primary action; a two-column editorial explanation; a short sample or contact form; and a compact footer. Let one product or idea carry the whole page. Each section should add a new reason to act rather than restate the opening promise. If the client has no real product detail, process, or evidence for a section, leave it out instead of inventing it.

## responsive translation

At 390px keep the navigation compact, the purchase action reachable, and the monumental title in the first screen. Scale the two-line title to fit the width without shrinking the symbolic object into illegibility. Stack the metadata row into readable pairs and let long passages run as a single centered column. Turn wide product spreads into full-width horizontal lanes the visitor can scroll, and restyle the format table as stacked labeled rows. Preserve the title, color, section order, and action hierarchy. Respect reduced motion by settling every title line at full contrast and holding the object in a static position. Check for horizontal overflow from oversized type at every viewport.

## signature elements

Required mechanics are the monumental two-line serif title over a fine grid, one symbolic object centered over the type, and a plain labeled format and price table with one high-contrast action. Reinterpret these for the client's verified subject and supplied imagery. The object must support the client's real story and must never imply returns, guarantees, credentials, or outcomes that are not substantiated.

## prohibited patterns

Never copy source branding, title, author, cover, book pages, prices, claims, or illustrative figures. Do not use a chess piece, currency, or luxury object to promise financial results. Do not leave faded title lines in a low-contrast state, create fake reviews or credentials, invent prices, or replace the narrative with a uniform card wall. Keep every disclosure visible without hover and bind all published facts and links to verified content.

<!-- launchloom:design-guidance:start -->

## Agent implementation brief

This refinement translates the existing dossier and manifest into an implementation checklist, guided by Anthropic's frontend-design skill retained at `docs/design-guidance/anthropic/frontend-design/SKILL.md`. It is not a new screenshot measurement or a change to curation. Original observations above remain evidence; the guidance below describes how to use them.

### Reference reading and priority

- Assigned reference: **Money in Check editorial chessboard narrative**; family: `inspora-editorial-book-stage`; subject fit: publishing, authors, education. Production eligibility is unchanged.
- Open the paired full-page captures: desktop: `screenshots/desktop.png`, captured viewport 1440 x 900; mobile: `screenshots/mobile.png`, captured viewport 390 x 844. Read the opening at its captured viewport and then inspect the whole page. A full-page image's total height is not CSS vh.
- Use this dossier alone for its route, not an average of the other candidates. Verified client facts, sealed content, accessibility, client font/palette choices and host runtime rules constrain the adaptation. Preserve the assigned composition, section order and signatures; if evidence and prose disagree, identify the conflict rather than silently rewriting the curated contract.
- Separate observed design from proposed client treatment. Do not claim an exact font, hex value, spacing measurement, interaction or animation was observed unless retained evidence supports it. Static captures do not prove scroll, hover or click behavior.

### Opening layout contract

**desktop: type-led-statement / object-over-type**

```text
[ navigation ]
[ dominant typographic statement ]
[ supporting detail + action ]
```

Typography carries the opening. Preserve scale contrast and deliberate line breaks; do not add a stock-photo hero merely because image tokens exist.

**mobile: editorial-stack / stacked-copy-and-object**

```text
[ navigation ]
[ copy + action ]
[ distinct media chapter ]
```

Keep the vertical copy/media relationship and chapter boundaries. Do not collapse the stacked narrative into a conventional split hero.

These are relationship diagrams, not pixel specifications. Resolve alignment, proportions, whitespace and focal crop from the paired captures and original Visual hierarchy. Desktop header plus complete hero must fit 1536 x 864 at normal zoom, even if the source was captured at a taller viewport. Mobile may be content-height driven. The existing topology is medium-confidence: inspect the documented hybrid composition before applying the label rigidly.

### Page rhythm and content mapping

Keep these assigned chapters in order; the numbers below describe actual page sequence, not decorative labels to add to the site:

1. **thin editorial navigation**
2. **oversized chessboard title stage**
3. **metadata rule row**
4. **centered story passage**
5. **green book cover panel**
6. **book spread with chart**
7. **format and price table**
8. **two-column editorial explanation**
9. **chapter sample email close**
10. **compact footer**

For each chapter, put in the design contract its content purpose, actual copy/media arrangement, surface transition, alignment, spacing relative to neighboring chapters, and required client token. Use the capture to distinguish full-bleed stages, inset editorial rows, ruled lists, image gateways and real cards. Do not apply one card wrapper or one identical padding/shadow/radius to every chapter. Map services to `#services`, questions to `#faqs`, and the next step to `#contact` when authoring a production candidate; keep real service-detail links. Source reviews, people, portfolios and metrics are not client facts: use verified content in their assigned role, or flag a required chapter lacking truthful content for review. Never fabricate proof just to fill the sequence.

### Type, surfaces and image roles

- Display character: high-contrast editorial serif at monumental scale. Body character: small readable serif for story and interface labels. Hierarchy: very large two-line title, medium centered statements, compact metadata and table text. Translate these roles to the host's local font catalog and honor client-selected heading/body families. Specify a responsive scale, line-height and intentional wrapping; keep body lines under about 80 characters. Do not copy source font files or fetch remote fonts.
- Source surface cues: warm off-white paper; deep green; pale gray text passages. Contrast intent: titles and controls stay on warm paper or solid green with readable foregrounds; pale body copy remains a deliberate secondary layer. Propose 4-6 named client-compatible color tokens with hex values in the contract, labeled as implementation choices, not measured source colors. Bind them to the host's accessible per-surface palette roles rather than overriding client brand variables.
- Media role: one symbolic object over type, then book cover and book-spread documentation. Crop guidance: centered object in the opening, wide editorial panels and page spreads later. Focal role: the chess object in the hero and the book spread proving the product. Map opening/secondary/detail placements to the available client image tokens. Preserve role, focal point and mobile crop without using reference screenshots as site assets. If the right media is absent, use an allowed contextual asset or deliberate graphic treatment, and flag any signature that cannot be met; never imply stock people or spaces belong to the client.
- Service presentation: a single product is explained through story passages, page spreads, and a plain format table rather than uniform feature cards. Early action: underlined buy action in the opening navigation row. Primary placement: buy link in the top navigation and the green purchase button in the format table. Name the actual client next step; repeat it at decision points, not mechanically after every chapter.

### Mobile and interaction translation

Recorded mobile strategy: **single-column editorial narrative that keeps the monumental title and the grid**. keep the purchase link in the first screen; scale the two-line title to fit without shrinking the object into illegibility; stack the metadata row into readable pairs; let book spreads become full-width horizontal lanes rather than tiny thumbnails; preserve the format table as stacked labeled rows; avoid horizontal page overflow from oversized type.

Record separately what stacks, reorders, changes crop, wraps, becomes a menu or becomes a touch control. Do not just shrink desktop. Keep the primary action, visible focus, labels and form controls usable without hover or motion; no horizontal overflow or competing sticky overlays. Recorded interaction opportunity: quiet letter fade and restrained object drift. Reduced-motion contract: show every title line at full contrast and keep the object static. Implement only the justified documented interaction, with equivalent static content. Do not add repeated fade-up entrances, autoplay or section pinning to compensate for an unclear layout.

### Visible signature acceptance

- **oversized-grid-title** ([data-reference-signature=oversized-grid-title]): a monumental two-line serif title occupying most of the opening viewport over a fine grid. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **object-over-type** ([data-reference-signature=object-over-type]): one symbolic object centered over the title letterforms. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **format-table-close** ([data-reference-signature=format-table-close]): a plain labeled format and price table with one high-contrast purchase action. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.

### Plan, build and critique

Before code, use the existing contract stage to state the client's audience and primary task, choose the token system, draw desktop/mobile wireframes, map chapters to content, and name one memorable reference-led element. Check against this family's composition and prohibited patterns; revise any choice that could belong to an unrelated generic page. Source-required cream/serif, dark accents, uppercase navigation, cards or rules are legitimate when they serve this specific reference, not automatic reasons to redesign it.

Build from the revised contract. Then inspect rendered desktop, compact desktop and mobile, including menu/form/disclosure states. Compare actual geometry, section rhythm, image roles and every signature with the paired references, not just DOM markers. Verify contrast, working calls/links/forms, keyboard focus, reduced motion, truthful content and no em dashes in rendered copy. Remove decoration that does not serve the brief. Report any unmet signature or unavailable evidence; do not claim rendered fidelity from a successful build alone.

<!-- launchloom:design-guidance:end -->
