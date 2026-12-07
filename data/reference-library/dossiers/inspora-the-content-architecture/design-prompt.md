Use the paired screenshots as evidence for hierarchy, page rhythm, and interaction mechanics only. Do not reproduce source branding, copy, imagery, fonts, prices, claims, or trade dress. Every published fact, price, and asset must come from the client's verified content.

## visual hierarchy

Build a split stage with a pale spacious statement panel and a dark code-editor view. Use oversized numerals, dotted details, and a compact floating toolbar for a restrained retro-computing feel. Keep code legible and each half self-contained.

## page sequence

Sequence as navigation, pale statement, dark editor, numbered capability rows, dotted diagram, second editor view, pricing panel, footer. Every editor state must prove a real capability.

## responsive translation

At 390px stack the two hero panels and turn numbered rows into readable lists. Keep code text legible and avoid editor-width overflow.

## signature elements

Required mechanics are the pale and dark split, code-editor proof, and oversized numerals. Reinterpret them with the client's own product and facts.

## prohibited patterns

Never copy source branding, code, pricing, or documentation. Do not invent compatibility or leave code unreadable.

<!-- launchloom:design-guidance:start -->

## Agent implementation brief

This refinement translates the existing dossier and manifest into an implementation checklist, guided by Anthropic's frontend-design skill retained at `docs/design-guidance/anthropic/frontend-design/SKILL.md`. It is not a new screenshot measurement or a change to curation. Original observations above remain evidence; the guidance below describes how to use them.

### Reference reading and priority

- Assigned reference: **Content Architecture code-editor contrast**; family: `inspora-code-editor-contrast`; subject fit: developer-tools, software, technology. Production eligibility is unchanged.
- Open the paired full-page captures: desktop: `screenshots/desktop.png`, captured viewport 1440 x 900; mobile: `screenshots/mobile.png`, captured viewport 390 x 844. Read the opening at its captured viewport and then inspect the whole page. A full-page image's total height is not CSS vh.
- Use this dossier alone for its route, not an average of the other candidates. Verified client facts, sealed content, accessibility, client font/palette choices and host runtime rules constrain the adaptation. Preserve the assigned composition, section order and signatures; if evidence and prose disagree, identify the conflict rather than silently rewriting the curated contract.
- Separate observed design from proposed client treatment. Do not claim an exact font, hex value, spacing measurement, interaction or animation was observed unless retained evidence supports it. Static captures do not prove scroll, hover or click behavior.

### Opening layout contract

**desktop: split-media / pale-copy-beside-dark-editor**

```text
[ navigation ]
[ copy + action | separate media field ]
```

Keep copy and the focal media region as distinct adjacent fields on desktop. Match their hierarchy and relative occupancy to the capture; do not default to equal-width columns, a boxed copy card or centered copy over the focal subject. The original observations clarify any background image extending beyond its focal region.

**mobile: editorial-stack / stacked-copy-above-editor**

```text
[ navigation ]
[ copy + action ]
[ distinct media chapter ]
```

Keep the vertical copy/media relationship and chapter boundaries. Do not collapse the stacked narrative into a conventional split hero.

These are relationship diagrams, not pixel specifications. Resolve alignment, proportions, whitespace and focal crop from the paired captures and original Visual hierarchy. Desktop header plus complete hero must fit 1536 x 864 at normal zoom, even if the source was captured at a taller viewport. Mobile may be content-height driven. The existing topology is medium-confidence: inspect the documented hybrid composition before applying the label rigidly.

### Page rhythm and content mapping

Keep these assigned chapters in order; the numbers below describe actual page sequence, not decorative labels to add to the site:

1. **navigation**
2. **pale statement panel**
3. **dark code-editor panel**
4. **numbered capability rows**
5. **dotted diagram band**
6. **second editor view**
7. **pricing panel**
8. **compact footer**

For each chapter, put in the design contract its content purpose, actual copy/media arrangement, surface transition, alignment, spacing relative to neighboring chapters, and required client token. Use the capture to distinguish full-bleed stages, inset editorial rows, ruled lists, image gateways and real cards. Do not apply one card wrapper or one identical padding/shadow/radius to every chapter. Map services to `#services`, questions to `#faqs`, and the next step to `#contact` when authoring a production candidate; keep real service-detail links. Source reviews, people, portfolios and metrics are not client facts: use verified content in their assigned role, or flag a required chapter lacking truthful content for review. Never fabricate proof just to fill the sequence.

### Type, surfaces and image roles

- Display character: neutral sans with monospace accents. Body character: compact sans for explanation and mono for code. Hierarchy: short statement with oversized numerals as contrast. Translate these roles to the host's local font catalog and honor client-selected heading/body families. Specify a responsive scale, line-height and intentional wrapping; keep body lines under about 80 characters. Do not copy source font files or fetch remote fonts.
- Source surface cues: warm pale gray; near-black editor. Contrast intent: each half carries a complete foreground pair and code stays readable. Propose 4-6 named client-compatible color tokens with hex values in the contract, labeled as implementation choices, not measured source colors. Bind them to the host's accessible per-surface palette roles rather than overriding client brand variables.
- Media role: code editor views, numbered specimens, and dotted diagrams. Crop guidance: wide split hero then focused editor panels. Focal role: the editor state proving one kit capability. Map opening/secondary/detail placements to the available client image tokens. Preserve role, focal point and mobile crop without using reference screenshots as site assets. If the right media is absent, use an allowed contextual asset or deliberate graphic treatment, and flag any signature that cannot be met; never imply stock people or spaces belong to the client.
- Service presentation: capabilities are proven with editor states and numbered specifications. Early action: action beneath the pale statement. Primary placement: starter-kit action in the opening and pricing panel. Name the actual client next step; repeat it at decision points, not mechanically after every chapter.

### Mobile and interaction translation

Recorded mobile strategy: **stacked pale statement above dark editor panel**. keep statement and action first; stack the two hero panels; keep code text legible; turn numbered rows into readable lists; avoid overflow from editor width.

Record separately what stacks, reorders, changes crop, wraps, becomes a menu or becomes a touch control. Do not just shrink desktop. Keep the primary action, visible focus, labels and form controls usable without hover or motion; no horizontal overflow or competing sticky overlays. Recorded interaction opportunity: quiet toolbar reveal and restrained editor transition. Reduced-motion contract: all panels settle in place and the toolbar stays static. Implement only the justified documented interaction, with equivalent static content. Do not add repeated fade-up entrances, autoplay or section pinning to compensate for an unclear layout.

### Visible signature acceptance

- **pale-dark-split** ([data-reference-signature=pale-dark-split]): a pale statement panel beside a dark code-editor panel. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **code-editor-proof** ([data-reference-signature=code-editor-proof]): editor states demonstrate real product capabilities. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **oversized-numeral** ([data-reference-signature=oversized-numeral]): large numerals punctuate the specification rhythm. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.

### Plan, build and critique

Before code, use the existing contract stage to state the client's audience and primary task, choose the token system, draw desktop/mobile wireframes, map chapters to content, and name one memorable reference-led element. Check against this family's composition and prohibited patterns; revise any choice that could belong to an unrelated generic page. Source-required cream/serif, dark accents, uppercase navigation, cards or rules are legitimate when they serve this specific reference, not automatic reasons to redesign it.

Build from the revised contract. Then inspect rendered desktop, compact desktop and mobile, including menu/form/disclosure states. Compare actual geometry, section rhythm, image roles and every signature with the paired references, not just DOM markers. Verify contrast, working calls/links/forms, keyboard focus, reduced motion, truthful content and no em dashes in rendered copy. Remove decoration that does not serve the brief. Report any unmet signature or unavailable evidence; do not claim rendered fidelity from a successful build alone.

<!-- launchloom:design-guidance:end -->
