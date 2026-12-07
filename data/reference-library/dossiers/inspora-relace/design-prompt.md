Use the paired screenshots as evidence for hierarchy, page rhythm, and interaction mechanics only. Do not reproduce source branding, copy, imagery, fonts, prices, claims, or trade dress. Every published fact, price, and asset must come from the client's verified content.

## visual hierarchy

Build a cream editorial page with a thin orange announcement bar and a quiet navigation. Place a short statement and paired actions beside a warm landscape panel, then use compact diagrams and plain detail rows. Keep orange as emphasis, not decoration.

## page sequence

Sequence as announcement, navigation, statement, landscape panel, technical diagram, testimonials, accordion, closing action, footer. Use only verified quotes and metrics.

## responsive translation

At 390px stack landscape and diagram panels and make accordion rows touch safe. Keep orange emphasis legible and avoid overflow.

## signature elements

Required mechanics are the cream and orange editorial surface, landscape proof panel, and technical diagram. Reinterpret with client-supplied imagery and facts.

## prohibited patterns

Never copy source branding, landscape, diagrams, testimonials, or pricing. Do not invent customer quotes or performance metrics.

<!-- launchloom:design-guidance:start -->

## Agent implementation brief

This refinement translates the existing dossier and manifest into an implementation checklist, guided by Anthropic's frontend-design skill retained at `docs/design-guidance/anthropic/frontend-design/SKILL.md`. It is not a new screenshot measurement or a change to curation. Original observations above remain evidence; the guidance below describes how to use them.

### Reference reading and priority

- Assigned reference: **Relace cream editorial inference story**; family: `inspora-cream-editorial-inference`; subject fit: ai-infrastructure, developer-tools, technology, software. Production eligibility is unchanged.
- Open the paired full-page captures: desktop: `screenshots/desktop.png`, captured viewport 1440 x 900; mobile: `screenshots/mobile.png`, captured viewport 390 x 844. Read the opening at its captured viewport and then inspect the whole page. A full-page image's total height is not CSS vh.
- Use this dossier alone for its route, not an average of the other candidates. Verified client facts, sealed content, accessibility, client font/palette choices and host runtime rules constrain the adaptation. Preserve the assigned composition, section order and signatures; if evidence and prose disagree, identify the conflict rather than silently rewriting the curated contract.
- Separate observed design from proposed client treatment. Do not claim an exact font, hex value, spacing measurement, interaction or animation was observed unless retained evidence supports it. Static captures do not prove scroll, hover or click behavior.

### Opening layout contract

**desktop: media-overlay / copy-beside-landscape**

```text
[ navigation ]
[ media field: copy + action over image ]
```

Keep copy inside the media field, not in a separate adjacent card. Choose a quiet crop, a proving foreground color, or a soft scrim; never box text lines to fix contrast, and do not move copy outside the image.

**mobile: editorial-stack / stacked-copy-above-landscape**

```text
[ navigation ]
[ copy + action ]
[ distinct media chapter ]
```

Keep the vertical copy/media relationship and chapter boundaries. Do not collapse the stacked narrative into a conventional split hero.

These are relationship diagrams, not pixel specifications. Resolve alignment, proportions, whitespace and focal crop from the paired captures and original Visual hierarchy. Desktop header plus complete hero must fit 1536 x 864 at normal zoom, even if the source was captured at a taller viewport. Mobile may be content-height driven. The existing topology is medium-confidence: inspect the documented hybrid composition before applying the label rigidly.

### Page rhythm and content mapping

Keep these assigned chapters in order; the numbers below describe actual page sequence, not decorative labels to add to the site:

1. **orange announcement bar**
2. **product navigation**
3. **statement with actions**
4. **landscape panel**
5. **technical diagram**
6. **testimonial rows**
7. **accordion detail**
8. **closing action**
9. **footer**

For each chapter, put in the design contract its content purpose, actual copy/media arrangement, surface transition, alignment, spacing relative to neighboring chapters, and required client token. Use the capture to distinguish full-bleed stages, inset editorial rows, ruled lists, image gateways and real cards. Do not apply one card wrapper or one identical padding/shadow/radius to every chapter. Map services to `#services`, questions to `#faqs`, and the next step to `#contact` when authoring a production candidate; keep real service-detail links. Source reviews, people, portfolios and metrics are not client facts: use verified content in their assigned role, or flag a required chapter lacking truthful content for review. Never fabricate proof just to fill the sequence.

### Type, surfaces and image roles

- Display character: neutral sans headings. Body character: compact sans for explanation. Hierarchy: medium statement with small labels. Translate these roles to the host's local font catalog and honor client-selected heading/body families. Specify a responsive scale, line-height and intentional wrapping; keep body lines under about 80 characters. Do not copy source font files or fetch remote fonts.
- Source surface cues: cream; warm landscape; orange announcement. Contrast intent: orange bar carries dark text and cream sections keep near-black body copy. Propose 4-6 named client-compatible color tokens with hex values in the contract, labeled as implementation choices, not measured source colors. Bind them to the host's accessible per-surface palette roles rather than overriding client brand variables.
- Media role: warm landscape photography and compact technical diagrams. Crop guidance: wide landscape panel then diagram-led sections. Focal role: the diagram or image proving one product claim. Map opening/secondary/detail placements to the available client image tokens. Preserve role, focal point and mobile crop without using reference screenshots as site assets. If the right media is absent, use an allowed contextual asset or deliberate graphic treatment, and flag any signature that cannot be met; never imply stock people or spaces belong to the client.
- Service presentation: a single product is explained through evidence panels, diagrams, and plain detail rows. Early action: paired actions under the statement. Primary placement: start action in the opening and close. Name the actual client next step; repeat it at decision points, not mechanically after every chapter.

### Mobile and interaction translation

Recorded mobile strategy: **single-column editorial proof**. keep statement and actions first; stack landscape and diagram panels; make accordion rows touch safe; keep orange emphasis legible; avoid horizontal overflow.

Record separately what stacks, reorders, changes crop, wraps, becomes a menu or becomes a touch control. Do not just shrink desktop. Keep the primary action, visible focus, labels and form controls usable without hover or motion; no horizontal overflow or competing sticky overlays. Recorded interaction opportunity: quiet panel reveal and restrained diagram settle. Reduced-motion contract: all panels settle in place. Implement only the justified documented interaction, with equivalent static content. Do not add repeated fade-up entrances, autoplay or section pinning to compensate for an unclear layout.

### Visible signature acceptance

- **cream-orange-editorial** ([data-reference-signature=cream-orange-editorial]): a cream editorial surface punctuated by a thin orange bar. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **landscape-proof-panel** ([data-reference-signature=landscape-proof-panel]): a warm landscape image carries the opening proof. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **technical-diagram-close** ([data-reference-signature=technical-diagram-close]): a compact diagram explains one product capability. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.

### Plan, build and critique

Before code, use the existing contract stage to state the client's audience and primary task, choose the token system, draw desktop/mobile wireframes, map chapters to content, and name one memorable reference-led element. Check against this family's composition and prohibited patterns; revise any choice that could belong to an unrelated generic page. Source-required cream/serif, dark accents, uppercase navigation, cards or rules are legitimate when they serve this specific reference, not automatic reasons to redesign it.

Build from the revised contract. Then inspect rendered desktop, compact desktop and mobile, including menu/form/disclosure states. Compare actual geometry, section rhythm, image roles and every signature with the paired references, not just DOM markers. Verify contrast, working calls/links/forms, keyboard focus, reduced motion, truthful content and no em dashes in rendered copy. Remove decoration that does not serve the brief. Report any unmet signature or unavailable evidence; do not claim rendered fidelity from a successful build alone.

<!-- launchloom:design-guidance:end -->
