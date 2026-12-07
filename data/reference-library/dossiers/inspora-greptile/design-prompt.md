Build a product page that proves a technical claim with examples rather than adjectives. Use the paired screenshots as evidence for hierarchy, pacing, and interaction mechanics only. Do not reproduce the source brand, headline, customer names, reviews, code samples, numbers, or pricing. Every fact, logo, quote, price, and example must come from the client's verified content and supplied assets.

## visual hierarchy

Start with a thin announcement strip and a compact navigation that carries one quiet secondary action and one bright primary action. Beneath it, use a pale full-width panel with a large two-line dark statement on the left, a short explanatory paragraph, and the paired actions. Put a dense strip of real customer wordmarks at the lower edge of that opening area so proof appears before the visitor scrolls. Follow with a dark chapter whose centered heading, fine rule line, and small labels introduce three compact example cards. Use a neutral heavy sans for display, compact sans for explanation, and monospace only for technical rows that need it. Keep the bright accent reserved for the primary action and the most important result.

## page sequence

Sequence the page as: announcement strip; navigation; oversized statement panel with paired actions; customer wordmark strip; a short proof quote; a dark example band with three concrete cases and one bright action; a pale personalization or capability band; bordered supporting cards; a final action area; and a compact footer. Let each case show one verified job the product performs. If the client has no real customers, examples, or metrics for a section, omit it instead of filling it with invented proof.

## responsive translation

At 390px keep the announcement and both primary actions reachable in the opening view. Reduce the headline line count before shrinking its scale. Turn the wordmark strip into a horizontal rail that stays inside the viewport. Stack the dark example cards and keep every technical row legible rather than shrinking it. Give the dark band its own readable foreground pair and preserve the bright action contrast. Turn capability cards into a single column. Respect reduced motion by settling every card in place and keeping the rule line static. Check the full page for horizontal overflow caused by long technical labels.

## signature elements

Required mechanics are an oversized opening statement paired with a real customer wordmark strip, a dark example band with compact result cards and one bright action, and a secondary dark action beside a primary bright action in the opening. Reinterpret these for the client's verified product and evidence. Customer proof must be genuine and supplied by the client; never source logos or quotes from the reference.

## prohibited patterns

Never copy source branding, headline, customer names, reviews, code, metrics, or prices. Do not invent customer counts, security claims, performance numbers, or outcomes. Replace the example-led proof with a generic card wall. Do not leave technical rows unreadable on a dark surface, hide details behind hover, or scatter the bright accent across decoration so the primary action disappears. Bind all published terms, links, and claims to verified content.

<!-- launchloom:design-guidance:start -->

## Agent implementation brief

This refinement translates the existing dossier and manifest into an implementation checklist, guided by Anthropic's frontend-design skill retained at `docs/design-guidance/anthropic/frontend-design/SKILL.md`. It is not a new screenshot measurement or a change to curation. Original observations above remain evidence; the guidance below describes how to use them.

### Reference reading and priority

- Assigned reference: **Greptile developer proof sequence**; family: `inspora-developer-proof`; subject fit: software, developer-tools, technology. Production eligibility is unchanged.
- Open the paired full-page captures: desktop: `screenshots/desktop.png`, captured viewport 1440 x 900; mobile: `screenshots/mobile.png`, captured viewport 390 x 844. Read the opening at its captured viewport and then inspect the whole page. A full-page image's total height is not CSS vh.
- Use this dossier alone for its route, not an average of the other candidates. Verified client facts, sealed content, accessibility, client font/palette choices and host runtime rules constrain the adaptation. Preserve the assigned composition, section order and signatures; if evidence and prose disagree, identify the conflict rather than silently rewriting the curated contract.
- Separate observed design from proposed client treatment. Do not claim an exact font, hex value, spacing measurement, interaction or animation was observed unless retained evidence supports it. Static captures do not prove scroll, hover or click behavior.

### Opening layout contract

**desktop: type-led-statement / copy-over-pale-field**

```text
[ navigation ]
[ dominant typographic statement ]
[ supporting detail + action ]
```

Typography carries the opening. Preserve scale contrast and deliberate line breaks; do not add a stock-photo hero merely because image tokens exist.

**mobile: editorial-stack / stacked-copy-then-proof**

```text
[ navigation ]
[ copy + action ]
[ distinct media chapter ]
```

Keep the vertical copy/media relationship and chapter boundaries. Do not collapse the stacked narrative into a conventional split hero.

These are relationship diagrams, not pixel specifications. Resolve alignment, proportions, whitespace and focal crop from the paired captures and original Visual hierarchy. Desktop header plus complete hero must fit 1536 x 864 at normal zoom, even if the source was captured at a taller viewport. Mobile may be content-height driven. The existing topology is medium-confidence: inspect the documented hybrid composition before applying the label rigidly.

### Page rhythm and content mapping

Keep these assigned chapters in order; the numbers below describe actual page sequence, not decorative labels to add to the site:

1. **green announcement bar**
2. **compact product navigation**
3. **pale oversized statement hero**
4. **customer wordmark strip**
5. **dark proof quote**
6. **dark example grid with lime action**
7. **pale personalization heading**
8. **bordered capability cards**
9. **closing action area**
10. **compact footer**

For each chapter, put in the design contract its content purpose, actual copy/media arrangement, surface transition, alignment, spacing relative to neighboring chapters, and required client token. Use the capture to distinguish full-bleed stages, inset editorial rows, ruled lists, image gateways and real cards. Do not apply one card wrapper or one identical padding/shadow/radius to every chapter. Map services to `#services`, questions to `#faqs`, and the next step to `#contact` when authoring a production candidate; keep real service-detail links. Source reviews, people, portfolios and metrics are not client facts: use verified content in their assigned role, or flag a required chapter lacking truthful content for review. Never fabricate proof just to fill the sequence.

### Type, surfaces and image roles

- Display character: neutral heavy sans for oversized statements. Body character: compact sans for explanation and monospace for technical rows. Hierarchy: large two-line hero, medium centered chapter headings, very small operational labels. Translate these roles to the host's local font catalog and honor client-selected heading/body families. Specify a responsive scale, line-height and intentional wrapping; keep body lines under about 80 characters. Do not copy source font files or fetch remote fonts.
- Source surface cues: warm pale gray; white; dark slate. Contrast intent: each surface carries a complete foreground pair and the lime signal is reserved for primary actions and key results. Propose 4-6 named client-compatible color tokens with hex values in the contract, labeled as implementation choices, not measured source colors. Bind them to the host's accessible per-surface palette roles rather than overriding client brand variables.
- Media role: customer wordmarks, compact code-review cards, and small technical illustrations. Crop guidance: wide proof strip followed by a three-card dark grid and bordered pale cards. Focal role: the example card that demonstrates one concrete product result. Map opening/secondary/detail placements to the available client image tokens. Preserve role, focal point and mobile crop without using reference screenshots as site assets. If the right media is absent, use an allowed contextual asset or deliberate graphic treatment, and flag any signature that cannot be met; never imply stock people or spaces belong to the client.
- Service presentation: capabilities are proven through named example cards and compact result rows rather than uniform feature cards. Early action: both actions visible in the opening navigation and again under the hero statement. Primary placement: sign up in the navigation and the lime action in the hero and example band. Name the actual client next step; repeat it at decision points, not mechanically after every chapter.

### Mobile and interaction translation

Recorded mobile strategy: **single-column product proof sequence with stacked example cards**. keep the announcement and both actions reachable in the first screen; reduce the headline line count before reducing its scale; turn the wordmark strip into a touch-safe horizontal rail; stack example cards and keep technical rows legible; give the dark band its own readable foreground pair; avoid horizontal page overflow from long code labels.

Record separately what stacks, reorders, changes crop, wraps, becomes a menu or becomes a touch control. Do not just shrink desktop. Keep the primary action, visible focus, labels and form controls usable without hover or motion; no horizontal overflow or competing sticky overlays. Recorded interaction opportunity: quiet rule-line reveal and restrained card settle. Reduced-motion contract: show all cards in settled positions and keep the rule line static. Implement only the justified documented interaction, with equivalent static content. Do not add repeated fade-up entrances, autoplay or section pinning to compensate for an unclear layout.

### Visible signature acceptance

- **statement-and-proof-strip** ([data-reference-signature=statement-and-proof-strip]): an oversized opening statement immediately followed by a dense customer wordmark strip. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **dark-example-grid** ([data-reference-signature=dark-example-grid]): a dark band with three compact result cards and one lime action. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **paired-hero-actions** ([data-reference-signature=paired-hero-actions]): a secondary dark action beside one primary lime action in the opening view. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.

### Plan, build and critique

Before code, use the existing contract stage to state the client's audience and primary task, choose the token system, draw desktop/mobile wireframes, map chapters to content, and name one memorable reference-led element. Check against this family's composition and prohibited patterns; revise any choice that could belong to an unrelated generic page. Source-required cream/serif, dark accents, uppercase navigation, cards or rules are legitimate when they serve this specific reference, not automatic reasons to redesign it.

Build from the revised contract. Then inspect rendered desktop, compact desktop and mobile, including menu/form/disclosure states. Compare actual geometry, section rhythm, image roles and every signature with the paired references, not just DOM markers. Verify contrast, working calls/links/forms, keyboard focus, reduced motion, truthful content and no em dashes in rendered copy. Remove decoration that does not serve the brief. Report any unmet signature or unavailable evidence; do not claim rendered fidelity from a successful build alone.

<!-- launchloom:design-guidance:end -->
