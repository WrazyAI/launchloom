Use the paired screenshots as evidence for hierarchy, page rhythm, and interaction mechanics only. Do not reproduce source branding, copy, imagery, fonts, prices, claims, or trade dress. Every published fact, price, and asset must come from the client's verified content.

## visual hierarchy

Build a dark technical stage with a small utility navigation, a two-line display statement on the left, and one large circular diagram on the right. Alternate pale diagram chapters with dark demonstrations and compact code panels. Keep metadata small and the technical labels readable.

## page sequence

Sequence as navigation, statement with motion object, diagram chapter, dark demonstration, code interlude, second diagram chapter, installation action, footer. Each chapter should explain one verified capability.

## responsive translation

At 390px stack diagrams full width and keep code labels legible. Disable cursor-driven motion on touch and check for horizontal overflow from wide diagrams.

## signature elements

Required mechanics are the circular hero object, diagram-led capability chapters, and a readable static fallback. Reinterpret them for the client's own product and assets.

## prohibited patterns

Never copy source branding, diagrams, code, or documentation. Do not use decorative motion that hides the statement or leave labels unreadable.

<!-- launchloom:design-guidance:start -->

## Agent implementation brief

This refinement translates the existing dossier and manifest into an implementation checklist, guided by Anthropic's frontend-design skill retained at `docs/design-guidance/anthropic/frontend-design/SKILL.md`. It is not a new screenshot measurement or a change to curation. Original observations above remain evidence; the guidance below describes how to use them.

### Reference reading and priority

- Assigned reference: **Anime.js dark motion atlas**; family: `inspora-technical-motion-atlas`; subject fit: developer-tools, software, technology. Production eligibility is unchanged.
- Open the paired full-page captures: desktop: `screenshots/desktop.png`, captured viewport 1440 x 900; mobile: `screenshots/mobile.png`, captured viewport 390 x 844. Read the opening at its captured viewport and then inspect the whole page. A full-page image's total height is not CSS vh.
- Use this dossier alone for its route, not an average of the other candidates. Verified client facts, sealed content, accessibility, client font/palette choices and host runtime rules constrain the adaptation. Preserve the assigned composition, section order and signatures; if evidence and prose disagree, identify the conflict rather than silently rewriting the curated contract.
- Separate observed design from proposed client treatment. Do not claim an exact font, hex value, spacing measurement, interaction or animation was observed unless retained evidence supports it. Static captures do not prove scroll, hover or click behavior.

### Opening layout contract

**desktop: type-led-statement / object-beside-copy**

```text
[ navigation ]
[ dominant typographic statement ]
[ supporting detail + action ]
```

Typography carries the opening. Preserve scale contrast and deliberate line breaks; do not add a stock-photo hero merely because image tokens exist.

**mobile: editorial-stack / stacked-object-below-copy**

```text
[ navigation ]
[ copy + action ]
[ distinct media chapter ]
```

Keep the vertical copy/media relationship and chapter boundaries. Do not collapse the stacked narrative into a conventional split hero.

These are relationship diagrams, not pixel specifications. Resolve alignment, proportions, whitespace and focal crop from the paired captures and original Visual hierarchy. Desktop header plus complete hero must fit 1536 x 864 at normal zoom, even if the source was captured at a taller viewport. Mobile may be content-height driven. The existing topology is medium-confidence: inspect the documented hybrid composition before applying the label rigidly.

### Page rhythm and content mapping

Keep these assigned chapters in order; the numbers below describe actual page sequence, not decorative labels to add to the site:

1. **utility navigation**
2. **dark motion-ring statement**
3. **pale diagram chapter**
4. **dark motion demonstration**
5. **code panel interlude**
6. **second diagram chapter**
7. **installation invitation**
8. **compact footer**

For each chapter, put in the design contract its content purpose, actual copy/media arrangement, surface transition, alignment, spacing relative to neighboring chapters, and required client token. Use the capture to distinguish full-bleed stages, inset editorial rows, ruled lists, image gateways and real cards. Do not apply one card wrapper or one identical padding/shadow/radius to every chapter. Map services to `#services`, questions to `#faqs`, and the next step to `#contact` when authoring a production candidate; keep real service-detail links. Source reviews, people, portfolios and metrics are not client facts: use verified content in their assigned role, or flag a required chapter lacking truthful content for review. Never fabricate proof just to fill the sequence.

### Type, surfaces and image roles

- Display character: neutral geometric sans. Body character: compact technical sans and monospace labels. Hierarchy: large two-line display with very small metadata. Translate these roles to the host's local font catalog and honor client-selected heading/body families. Specify a responsive scale, line-height and intentional wrapping; keep body lines under about 80 characters. Do not copy source font files or fetch remote fonts.
- Source surface cues: near black; pale technical white. Contrast intent: display copy stays clear of the moving ring and pale chapters keep dark text on white. Propose 4-6 named client-compatible color tokens with hex values in the contract, labeled as implementation choices, not measured source colors. Bind them to the host's accessible per-surface palette roles rather than overriding client brand variables.
- Media role: animated diagrams, exploded mechanical drawings, and code panels. Crop guidance: one dominant circular hero object followed by diagram-led chapters. Focal role: the diagram that demonstrates one animation primitive. Map opening/secondary/detail placements to the available client image tokens. Preserve role, focal point and mobile crop without using reference screenshots as site assets. If the right media is absent, use an allowed contextual asset or deliberate graphic treatment, and flag any signature that cannot be met; never imply stock people or spaces belong to the client.
- Service presentation: capabilities are demonstrated as discrete animation primitives with diagrams rather than uniform feature cards. Early action: utility action at the top edge. Primary placement: documentation or install action in the opening. Name the actual client next step; repeat it at decision points, not mechanically after every chapter.

### Mobile and interaction translation

Recorded mobile strategy: **single-column atlas with stacked diagrams**. keep the statement and ring in the first screen; stack technical diagrams full width; keep code labels legible; disable cursor-driven motion on touch; avoid overflow from wide diagrams.

Record separately what stacks, reorders, changes crop, wraps, becomes a menu or becomes a touch control. Do not just shrink desktop. Keep the primary action, visible focus, labels and form controls usable without hover or motion; no horizontal overflow or competing sticky overlays. Recorded interaction opportunity: circular spectral motion and restrained diagram reveals. Reduced-motion contract: show the settled ring and every diagram in its final state. Implement only the justified documented interaction, with equivalent static content. Do not add repeated fade-up entrances, autoplay or section pinning to compensate for an unclear layout.

### Visible signature acceptance

- **motion-ring-hero** ([data-reference-signature=motion-ring-hero]): a large circular motion diagram anchored beside the opening statement. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **diagram-chapters** ([data-reference-signature=diagram-chapters]): capability chapters use technical diagrams and code evidence. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **static-motion-fallback** ([data-reference-signature=static-motion-fallback]): a settled still state remains readable without motion. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.

### Plan, build and critique

Before code, use the existing contract stage to state the client's audience and primary task, choose the token system, draw desktop/mobile wireframes, map chapters to content, and name one memorable reference-led element. Check against this family's composition and prohibited patterns; revise any choice that could belong to an unrelated generic page. Source-required cream/serif, dark accents, uppercase navigation, cards or rules are legitimate when they serve this specific reference, not automatic reasons to redesign it.

Build from the revised contract. Then inspect rendered desktop, compact desktop and mobile, including menu/form/disclosure states. Compare actual geometry, section rhythm, image roles and every signature with the paired references, not just DOM markers. Verify contrast, working calls/links/forms, keyboard focus, reduced motion, truthful content and no em dashes in rendered copy. Remove decoration that does not serve the brief. Report any unmet signature or unavailable evidence; do not claim rendered fidelity from a successful build alone.

<!-- launchloom:design-guidance:end -->
