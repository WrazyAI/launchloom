# Huge alternated agency sections: archive-only design implementation brief

## visual hierarchy

The opening is defined by alternating-dark-light rather than a generic hero panel. A compact brand marker and one short promise sit above a deliberately large visual field. An agency page that alternates white client-logo grids with black project sections. Oversized typography, small pink accents, tilted case-study cards and full-width video panels give a restrained grid a strong editorial rhythm. The hierarchy relies on scale contrast between display type and small labels, not on added decoration. Use one primary action and one useful secondary action near the opening.

## page sequence

1. compact agency navigation
2. white client-logo opening band
3. oversized statement
4. black project band with tilted cards
5. video panel interlude
6. pale capability band
7. second project band
8. short contact invitation
9. global footer

## responsive translation

On compact screens the sequence becomes a single column. Keep the opening statement, the primary action, and the first visual cue inside the first screen. Stack repeated items rather than shrinking them. Each surface keeps its own readable foreground pair. Navigation collapses into a touch-safe menu that preserves the contact route. Interactions must work without hover.

## signature elements

- alternating-bands: a white identity band followed by a black project band
- oversized-statement: one large display line supported by tiny uppercase labels
- tilted-case-cards: case-study previews presented as gently angled cards

## prohibited patterns

- copying Huge names, client logos, case studies, or source copy
- uniform service-card wall
- rotated cards that overflow the viewport
- unreadable ink on either band surface
- hover-only project detail

## local-business translation and SEO

This is an archive-only mechanics study. It is not a verified operating business in a production niche. Transfer the composition and pacing to a verified local business only: keep supplied services, service areas, contact details, proof, and image assets intact. Never import source names, copy, credentials, prices, reviews, or locations. Explain scope, suitability, process, and the next step in useful copy. Do not repeat one claim across sections.

## archive status

familyId: inspora-agency-rhythm

productionEligible is false. This dossier cannot be selected for a client run. It is retained as requester-attested visual research under the owner's 2026-12-01 authorization. No source-owner grant was attached or independently verified. Gallery video, source HTML, source CSS, and source copy were not retained.

## Agent implementation brief

### Reference reading and priority

Read the paired desktop and mobile full-page captures first. Annotate the opening field, the section order, and the mobile recomposition from those captures. Treat the written mechanics as observations, not as client content.

### Opening layout contract

wordmark and wide client-logo field over a white opening band. compact top navigation, large statement line, restrained action, logo field anchoring the first viewport. brand, category, opening statement, one action, and the first logo row are visible without a copy wall.

### Page rhythm and content mapping

capabilities explained through named project sections rather than uniform service cards. Map every section to verified client content. contact invitation after the second project band. Use open a case study from the project band only where a real destination exists.

### Type, surfaces and image roles

condensed high-contrast sans for oversized statements. neutral sans for labels and short descriptions. each band owns a complete foreground pair so display copy and controls remain readable. client logo grids, tilted case-study cards, and wide video panels. Client media wins; use only reviewed contextual assets when a client asset is missing.

### Mobile and interaction translation

single-column alternation with full-width video frames. keep the opening statement and contact action in the first screen stack tilted cards rather than shrinking them give each dark and light band its own readable foreground pair avoid horizontal overflow from rotated cards keep case-study links visible without hover cards settle flat and every panel remains readable in place.

### Visible signature acceptance

the opening shows the wordmark, one statement, one action, and a logo field dark and light bands each keep their own readable foreground pair the project section uses tilted cards without horizontal overflow

### Plan, build and critique

Plan the page before authoring, then build and critique the rendered result at desktop and mobile. Confirm the signature elements are visible, contrast is provable, there is no horizontal overflow, and no em dashes appear in rendered content.

<!-- launchloom:design-guidance:start -->

## Agent implementation brief

This refinement translates the existing dossier and manifest into an implementation checklist, guided by Anthropic's frontend-design skill retained at `docs/design-guidance/anthropic/frontend-design/SKILL.md`. It is not a new screenshot measurement or a change to curation. Original observations above remain evidence; the guidance below describes how to use them.

### Reference reading and priority

- Assigned reference: **Huge alternated agency sections**; family: `inspora-agency-rhythm`; subject fit: agency, design-studio, technology. Archive-only: this refinement does not authorize production selection.
- Open the paired full-page captures: desktop: `screenshots/desktop.png`, captured viewport 1440 x 900; mobile: `screenshots/mobile.png`, captured viewport 390 x 844. Read the opening at its captured viewport and then inspect the whole page. A full-page image's total height is not CSS vh.
- Use this dossier alone for its route, not an average of the other candidates. Verified client facts, sealed content, accessibility, client font/palette choices and host runtime rules constrain the adaptation. Preserve the assigned composition, section order and signatures; if evidence and prose disagree, identify the conflict rather than silently rewriting the curated contract.
- Separate observed design from proposed client treatment. Do not claim an exact font, hex value, spacing measurement, interaction or animation was observed unless retained evidence supports it. Static captures do not prove scroll, hover or click behavior.

### Opening layout contract

**desktop:** no normalized opening topology is recorded. Read the paired capture and the original hierarchy/mobile notes before drawing this viewport's wireframe. Do not infer a split hero from the absence of a label.

**mobile:** no normalized opening topology is recorded. Read the paired capture and the original hierarchy/mobile notes before drawing this viewport's wireframe. Do not infer a split hero from the absence of a label.

These are relationship diagrams, not pixel specifications. Resolve alignment, proportions, whitespace and focal crop from the paired captures and original Visual hierarchy. Desktop header plus complete hero must fit 1536 x 864 at normal zoom, even if the source was captured at a taller viewport. Mobile may be content-height driven.

### Page rhythm and content mapping

Keep these assigned chapters in order; the numbers below describe actual page sequence, not decorative labels to add to the site:

1. **compact agency navigation**
2. **white client-logo opening band**
3. **oversized statement**
4. **black project band with tilted cards**
5. **video panel interlude**
6. **pale capability band**
7. **second project band**
8. **short contact invitation**
9. **global footer**

For each chapter, put in the design contract its content purpose, actual copy/media arrangement, surface transition, alignment, spacing relative to neighboring chapters, and required client token. Use the capture to distinguish full-bleed stages, inset editorial rows, ruled lists, image gateways and real cards. Do not apply one card wrapper or one identical padding/shadow/radius to every chapter. Map services to `#services`, questions to `#faqs`, and the next step to `#contact` when authoring a production candidate; keep real service-detail links. Source reviews, people, portfolios and metrics are not client facts: use verified content in their assigned role, or flag a required chapter lacking truthful content for review. Never fabricate proof just to fill the sequence.

### Type, surfaces and image roles

- Display character: condensed high-contrast sans for oversized statements. Body character: neutral sans for labels and short descriptions. Hierarchy: very large display lines paired with tiny uppercase metadata at the same viewport. Translate these roles to the host's local font catalog and honor client-selected heading/body families. Specify a responsive scale, line-height and intentional wrapping; keep body lines under about 80 characters. Do not copy source font files or fetch remote fonts.
- Source surface cues: white; near-black; pale gray. Contrast intent: each band owns a complete foreground pair so display copy and controls remain readable. Propose 4-6 named client-compatible color tokens with hex values in the contract, labeled as implementation choices, not measured source colors. Bind them to the host's accessible per-surface palette roles rather than overriding client brand variables.
- Media role: client logo grids, tilted case-study cards, and wide video panels. Crop guidance: wide bands with a single dominant visual per section. Focal role: the project visual or video frame that proves the agency's work. Map opening/secondary/detail placements to the available client image tokens. Preserve role, focal point and mobile crop without using reference screenshots as site assets. If the right media is absent, use an allowed contextual asset or deliberate graphic treatment, and flag any signature that cannot be met; never imply stock people or spaces belong to the client.
- Service presentation: capabilities explained through named project sections rather than uniform service cards. Early action: contact link in the top navigation. Primary placement: contact invitation after the second project band. Name the actual client next step; repeat it at decision points, not mechanically after every chapter.

### Mobile and interaction translation

Recorded mobile strategy: **single-column alternation with full-width video frames**. keep the opening statement and contact action in the first screen; stack tilted cards rather than shrinking them; give each dark and light band its own readable foreground pair; avoid horizontal overflow from rotated cards; keep case-study links visible without hover.

Record separately what stacks, reorders, changes crop, wraps, becomes a menu or becomes a touch control. Do not just shrink desktop. Keep the primary action, visible focus, labels and form controls usable without hover or motion; no horizontal overflow or competing sticky overlays. Recorded interaction opportunity: quiet tilt drift on case cards and restrained video-panel reveal. Reduced-motion contract: cards settle flat and every panel remains readable in place. Implement only the justified documented interaction, with equivalent static content. Do not add repeated fade-up entrances, autoplay or section pinning to compensate for an unclear layout.

### Visible signature acceptance

- **alternating-bands** ([data-reference-signature=alternating-bands]): a white identity band followed by a black project band. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **oversized-statement** ([data-reference-signature=oversized-statement]): one large display line supported by tiny uppercase labels. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.
- **tilted-case-cards** ([data-reference-signature=tilted-case-cards]): case-study previews presented as gently angled cards. Render this relationship using client content; annotate its section in the contract and verify it in desktop and mobile screenshots. A marker on an empty, hidden, or unrelated element does not satisfy it.

### Plan, build and critique

Before code, use the existing contract stage to state the client's audience and primary task, choose the token system, draw desktop/mobile wireframes, map chapters to content, and name one memorable reference-led element. Check against this family's composition and prohibited patterns; revise any choice that could belong to an unrelated generic page. Source-required cream/serif, dark accents, uppercase navigation, cards or rules are legitimate when they serve this specific reference, not automatic reasons to redesign it.

Build from the revised contract. Then inspect rendered desktop, compact desktop and mobile, including menu/form/disclosure states. Compare actual geometry, section rhythm, image roles and every signature with the paired references, not just DOM markers. Verify contrast, working calls/links/forms, keyboard focus, reduced motion, truthful content and no em dashes in rendered copy. Remove decoration that does not serve the brief. Report any unmet signature or unavailable evidence; do not claim rendered fidelity from a successful build alone.

<!-- launchloom:design-guidance:end -->
