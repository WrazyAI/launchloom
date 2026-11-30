import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { safeAuthorFailureText } from "./author-failure-evidence.mjs";
import {
  parsePipelineTestArgs,
  resolvePipelineTestPolicy,
} from "./pipeline-test-policy.mjs";
import {
  completeGeneration,
  parseGenerationOutput,
} from "./generation-inference.mjs";
import {
  assertModelPromptTextBudget,
  formatModelBoundContentShape,
} from "./author-prompt-budget.mjs";
import { omitDuplicateRouteDesignTemplates } from "./production-experience-author.mjs";
import {
  assertReferenceDossierPack,
  referenceDossierPromptBlock,
} from "./reference-dossier.mjs";
import { typographyPalettePrompt } from "./creative-typography.mjs";
import { designAdherencePromptBlock } from "./design-adherence-guidance.mjs";
import { imageOverlayHeroContract } from "./hero-overlay-contract.mjs";
import { mobileHeroFitContract } from "./mobile-hero-contract.mjs";
import {
  authorExperienceCandidates,
  creativeLocationPageShape,
  creativeServicePageShape,
} from "./production-experience-author.mjs";
import { activityFromEnv } from "./generation-activity-context.mjs";
import { observePipelineAction } from "./generation-activity-action.mjs";
import { observeCandidateWrite } from "./generation-activity-changes.mjs";
import {
  cacheableReferenceDna,
  logOpenRouterCacheUsage,
  openRouterApiError,
  openRouterPromptCacheKey,
  openRouterSessionId,
  promptCachedMessageContent,
  promptCachedText,
  promptCacheRequestFields,
} from "./openrouter-client.mjs";
import {
  promptImagePart,
  selectAuthorReferenceScreenshots,
} from "./prompt-evidence.mjs";
import {
  buildAuthorResponsesRequest,
  opencodeGoResponsesProfile,
  opencodeGoUsageMetrics,
  responsesImagePart,
} from "./opencode-go.mjs";
import {
  assertCodeAuthoringModel,
  creativeLaneDefaultModel,
  creativeLaneEffort,
  creativeLaneProvider,
} from "./creative-lane-inference.mjs";
import { validateCreativeSessionConfig } from "./reasoning-preflight-lib.mjs";
import {
  AUTHORING_STAGE_BUDGETS,
  appendReferencePersonnelCue,
  CLIENT_PALETTE_ROLE_CONTRACT,
  CLIENT_TYPOGRAPHY_CONTRACT,
  CREATIVE_HOMEPAGE_MEDIA_LINK_CONTRACT,
  EARLY_CONVERSION_OUTPUT_CONTRACT,
  FAQ_DISCLOSURE_OUTPUT_CONTRACT,
  REFERENCE_PROVENANCE_OUTPUT_CONTRACT,
  SERVICE_PAGE_DIRECT_BINDING_CONTRACT,
  authoringCompletionDiagnostics,
  completionLimitRequestField,
  formatAuthoringCompletionDiagnostics,
  referenceImplementationChecklist,
} from "./creative-authoring-output.mjs";

const args = parsePipelineTestArgs(process.argv.slice(2));
const testPolicy = resolvePipelineTestPolicy({
  profile: args.profile,
  fastLane: args["fast-lane"] ?? false,
  eventName: process.env.GITHUB_EVENT_NAME || "workflow_dispatch",
});
const configPath = path.resolve(args.config || "src/site.config.json");
const inspirationPath = path.resolve(
  args.inspiration || ".launchloom/inspiration-pack.json",
);
const outputPath = path.resolve(
  args.out || ".launchloom/generated-experiences",
);
const requestedModel = args.model || process.env.CREATIVE_EXPERIENCE_MODEL;
const sessionPath = args.session ? path.resolve(args.session) : "";
const sessionConfig = sessionPath
  ? JSON.parse(await fs.readFile(sessionPath, "utf8"))
  : null;
const provider = creativeLaneProvider();
const model =
  requestedModel ||
  sessionConfig?.creativeModel ||
  creativeLaneDefaultModel(provider);
assertCodeAuthoringModel(model, { provider });
const creativeSession = sessionConfig
  ? validateCreativeSessionConfig(sessionConfig, { creativeModel: model })
  : null;
const reasoningEffort =
  creativeSession?.reasoningEffort ||
  creativeLaneEffort(process.env, {
    lane: "CREATIVE_EXPERIENCE_REASONING_EFFORT",
  });
const failureMode = args["failure-mode"] || "throw";
const opencodeGoProfile =
  provider === "opencode-go"
    ? opencodeGoResponsesProfile({ logicalModel: model })
    : null;
const usage = [];
const promptEvidence = [];
const activity = activityFromEnv(process.env, {
  stage: "authoring",
  actor: { kind: "model", role: "candidate_author" },
});

activity.emit("coverage", {
  boundary: "action.creative_authoring",
  status: "instrumented",
  detail: null,
});

function activityContext(request) {
  return {
    stage: "authoring",
    substep: String(request.stage || "authoring")
      .toLowerCase()
      .replace(/[^a-z0-9_]/gu, "_")
      .slice(0, 80),
    candidateId: String(request.route?.id || "")
      .replace(/[^A-Za-z0-9:._-]/gu, "-")
      .slice(0, 119) || null,
    actor: { kind: "model", role: "candidate_author" },
  };
}

function promptDigest(value) {
  return createHash("sha256").update(value).digest("hex");
}

const authorDeadline =
  Date.now() +
  Math.max(
    5 * 60_000,
    Number(process.env.CREATIVE_EXPERIENCE_AUTHOR_TIMEOUT_MS || 85 * 60_000),
  );
const sharedAbortController = new AbortController();

if (provider === "opencode-go") {
  if (!process.env.OPENCODE_GO_API_KEY)
    throw new Error(
      "OPENCODE_GO_API_KEY is required for Phase 2 authorship with OpenCode Go.",
    );
} else if (!process.env.OPENROUTER_API_KEY) {
  throw new Error("OPENROUTER_API_KEY is required for Phase 2 authorship.");
}

const authorStageSchema = {
  name: "launchloom_production_author_stage",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["stage", "designContract", "designRationale", "content"],
    properties: {
      stage: {
        type: "string",
        enum: [
          "contract",
          "experience",
          "service",
          "location",
          "service-index",
          "styles",
          "motion",
        ],
      },
      designContract: { type: "string", minLength: 200, maxLength: 12000 },
      designRationale: { type: "string", minLength: 40, maxLength: 1600 },
      content: { type: "string" },
    },
  },
};

function markerSlug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
}

function authorSystemPrompt(request) {
  return `Return valid JSON only. Create an ambitious, production-grade frontend while obeying the sealed content and safety contract exactly.

You are authoring one candidate for the LaunchLoom production creative compiler.

${designAdherencePromptBlock()}

TYPOGRAPHY PALETTE
${typographyPalettePrompt()}
Choose typography by role from these locally safe stacks. Do not invent remote font URLs. Preserve the reference's scale, weight contrast, tracking, line-height, and display/body relationship even when an exact proprietary reference font is unavailable.

ALLOWED CONTENT TOKENS
${request.contentTokens.join("\n")}

RELEASE RULES
${request.rules}

Transfer principles from the reference evidence, never source layout, copy, branding, code, imagery, or trade dress. The candidate must embody its assigned route and must not collapse toward a generic split hero, white pill navigation, card grid, or shared LaunchLoom template. Treat the family, Reference DNA, normalized composition topology, mobile behavior, and prohibited patterns as binding design constraints, not suggestions. A data marker is a declaration, not proof: rendered copy and media boxes must have the spatial relationship required by compositionTopology.

STRUCTURAL OUTPUT CHECK
- The Experience.jsx source must contain literal id="services", id="faqs", and id="contact" attributes on the actual matching visible sections.
- Do not use computed IDs, JavaScript variables, aria labels, empty anchors, or hidden elements as substitutes for those section IDs.
- Keep at least one visible route link to the services hub (/services/) in the homepage main; in-page hashes alone do not satisfy the rendered navigation check.
- Any copy block placed over an image or decorative layer must have a proving solid surface or a strong scrim so the rendered contrast gate can resolve its background.
- Put each required data-reference-section value on its corresponding visible section, exactly once, and preserve the explicit order supplied in the route checklist.
- Before returning JSX, verify every required ID and section marker is present in the source and in the expected DOM order.

REFERENCE FIDELITY RULES
- Do not average references or drift to a familiar LaunchLoom composition.
- Treat the included permission-cleared Reference Dossier as the route's detailed design prompt; its full-page captures and structured Reference DNA are authoritative evidence.
${REFERENCE_PROVENANCE_OUTPUT_CONTRACT}
- A tall desktop reference may be a full-page capture. Its image-height fractions are not CSS vh. Use the recorded source capture dimensions and adapt the composition so the complete desktop header and hero fit within 1536x864 while preserving the reference's hierarchy, crop, and overlap.
- Do not use a generic split hero, generic card wall, or repeated accordion unless Reference DNA explicitly requires it.
- Preserve assigned section rhythm, hero geometry, navigation geometry, service presentation, and interaction concept.
- Implement the normalized compositionTopology exactly. Put data-hero-copy on the actual visible promise group and data-hero-media on each actual visual media panel so rendered geometry can be measured; do not place these markers on unrelated elements.
- Include every required signature element and expose its data-reference-signature attribute in the rendered DOM.
- Use one distinctive, purposeful interaction from the assigned family and provide its reduced-motion equivalent.
- Keep business facts, SEO copy, contact details, and imagery bound to sealed content tokens. Never copy reference branding, copy, assets, or trade dress.
- Treat the client visual brief as a binding local art-direction layer. Preserve its palette intent, tone, explicit composition requests, and prohibited patterns unless they conflict with accessibility or the assigned reference mechanics. Do not replace a light brief with a dark house style, or substitute LaunchLoom's familiar lime/charcoal treatment when the brief asks for another palette.
- When a route includes a structured designTemplate and canonical Reference DNA, treat those as the stable implementation specification. The screenshots are visual evidence for the same template, not permission to invent a nearby generic style. Preserve the template's composition rules, spacing system, image role, service treatment, conversion pattern, and mobile recomposition.

STAGE SAFETY
- Contract output defines the implementation but never contains source files.
- Experience JSX owns semantic structure and sealed content bindings; it must use the shared LeadForm and no remote/network primitives.
- Service, location, and services-index JSX own their pages as additional pages of the same visual system and sealed bindings; each must use the shared LeadForm and no remote/network primitives.
- CSS styles the authored markup without changing structure, remote assets, or viewport safety. One styles.css must cover every authored page.
- motion.js exports mountExperienceMotion(runtime), uses reduced-motion fallbacks, and never creates a second experience implementation.
- Every stage must preserve Reference DNA mechanics and the same route identity.
- Every response uses the same shared JSON schema. Set stage to the current stage exactly.
- For contract: fill designContract and designRationale; return content as an empty string.
- For experience, service, location, service-index, styles, or motion: fill content; return designContract and designRationale as empty strings.`;
}

function routePromptPrefix(request) {
  const routeDesignTemplate = request.route.designTemplate;
  const { referenceDna, evidence: routeEvidence } =
    omitDuplicateRouteDesignTemplates(
      routeDesignTemplate,
      cacheableReferenceDna(request.route.referenceDna),
      request.route.evidence || [],
    );
  const route = JSON.stringify(
    {
      id: request.route.id,
      label: request.route.label,
      intent: request.route.intent,
      navigation: request.route.navigation,
      heroGeometry: request.route.heroGeometry,
      compositionTopology: request.route.compositionTopology,
      servicePresentation: request.route.servicePresentation,
      sectionRhythm: request.route.sectionRhythm,
      typographyCategory: request.route.typographyCategory,
      imageStrategy: request.route.imageStrategy,
      motionOpportunity: request.route.motionOpportunity,
      familyId: request.route.familyId,
      mobileBehavior: request.route.mobileBehavior,
      prohibitedPatterns: request.route.prohibitedPatterns,
      tags: request.route.tags,
      designTemplate: request.route.designTemplate,
      calibrationProfile: request.route.calibrationProfile,
      referenceCalibration: request.route.referenceCalibration,
      signature: request.route.signature,
      referenceDna,
      referenceDossier: referenceDossierPromptBlock(
        request.route.referenceDossier,
      ),
      evidence: routeEvidence.map((item) => ({
        name: item.name,
        source: item.source,
        rights: item.rights,
        measuredDesignTokens: item.measuredDesignTokens,
        sourceStyles: item.sourceStyles,
        sourceFonts: item.sourceFonts,
        tags: item.tags,
        designTemplate: item.designTemplate,
        provenance: item.provenance,
        calibrationProfile: item.calibrationProfile,
        notes: item.notes,
      })),
    },
    null,
    2,
  );
  const dna = request.route.referenceDna;
  const implementationChecklist = referenceImplementationChecklist(dna);
  const referenceMarkers = dna
    ? `
CANONICAL REFERENCE MARKERS
Copy these normalized values exactly into the matching data attributes. They are structural contract markers, not prose:
data-hero-geometry="${markerSlug(dna.heroGeometry?.mode)}"
data-navigation-geometry="${markerSlug(dna.navigationGeometry?.mode)}"
data-service-presentation="${markerSlug(dna.servicePresentation?.pattern)}"
data-cta-placement="${markerSlug(dna.ctaPlacement?.early)}"
data-mobile-recomposition="${markerSlug(dna.mobileRecomposition?.strategy)}"
data-motion-primitive="${markerSlug(dna.motion?.primitive)}"
Do not substitute the primary or secondary CTA placement for the early CTA marker. The early conversion element must use the exact data-cta-placement value above.`
    : "";

  return `ROUTE
${route}

SEALED CONTENT SHAPE
${formatModelBoundContentShape(request.contentShape)}

CLIENT VISUAL BRIEF
${JSON.stringify(request.visualBrief || {}, null, 2)}
The visual brief is client intent, not source content. Use it to choose palette, surface treatment, typography mood, image treatment, and composition within the assigned route. Explicit named-reference or art-direction requests should remain visibly recognizable after adaptation.

${CLIENT_PALETTE_ROLE_CONTRACT}

${CLIENT_TYPOGRAPHY_CONTRACT}

${referenceMarkers}

${implementationChecklist}`;
}

function boundedFormatRepair(request) {
  if (!request.validationError || request.stage === "experience") return "";
  return `
BOUNDED FORMAT REPAIR
The previous ${request.stage} output failed validation: ${request.validationError}
Return the complete corrected ${request.stage} output using the required schema. Preserve the assigned route.

PREVIOUS OUTPUT
${request.previousSource}
`;
}

function routeUsesUtilityPanel(request) {
  const topologies = [
    request.route?.compositionTopology,
    request.route?.referenceDna?.compositionTopology,
  ].filter(Boolean);
  return topologies.some(
    (topology) =>
      topology.hero === "utility-panel" ||
      topology.mobileHero === "utility-panel",
  );
}

function leadFormPlacementInstruction(request) {
  return routeUsesUtilityPanel(request)
    ? 'Place exactly one <LeadForm content={content} runtime={runtime} /> in the assigned utility panel inside the hero. Keep the section with id="contact" and its contact details/links; do not add a second form.'
    : 'Place exactly one <LeadForm content={content} runtime={runtime} /> inside the section with id="contact". Do not put the form in the hero, nav, or promise band.';
}

function stagePromptSuffix(request) {
  const repair = boundedFormatRepair(request);
  if (request.stage === "contract")
    return `${repair}
CONTRACT STAGE
${imageOverlayHeroContract(request)}
${mobileHeroFitContract(request)}
Return a precise implementation contract and a rationale under 220 words. The designContract must be at least 200 characters and the designRationale at least 40 characters; both must be complete sentences, not placeholders. The contract must specify the independent page narrative, DOM outline, exact section IDs, class vocabulary, navigation behavior, normalized hero compositionTopology, actual copy/media region relationship, hero geometry, early conversion, shared-form placement (put the single form inside a desktop or mobile utility-panel hero when either assigned topology requires it; otherwise put it in #contact), non-card service treatment, section sequence, typography system, image placement using content.hero image tokens, compact-desktop behavior, mobile recomposition, one justified interaction strategy, reduced-motion behavior, and accessibility. Do not return source files.`;

  if (request.stage === "experience")
    return `DESIGN CONTRACT
${request.designContract}

${
  request.validationError
    ? `COMPLIANCE REPAIR
The previous JSX failed: ${request.validationError}
Repair that exact violation without reducing the composition or changing the design contract.

PREVIOUS JSX
${request.previousSource}
`
    : ""
}
EXPERIENCE STAGE
${CREATIVE_HOMEPAGE_MEDIA_LINK_CONTRACT}
${imageOverlayHeroContract(request)}
${mobileHeroFitContract(request)}
${FAQ_DISCLOSURE_OUTPUT_CONTRACT}
Return complete Experience.jsx in content. Export default function Experience({ content, runtime }). Import { LeadForm } from @launchloom/runtime. ${leadFormPlacementInstruction(request)} ${EARLY_CONVERSION_OUTPUT_CONTRACT} Every helper component that reads sealed content must receive content (or a sealed destructured subset) as a prop; never reference a free content variable. Use content tokens for every business fact and every visitor-facing marketing sentence or section heading. Do not place authored marketing words directly between JSX tags. Generic interface labels may be Services, FAQs, Contact, Menu, Open menu, and Close menu. The deterministic host imports and mounts ./motion.js after the component renders; do not import or invoke ./motion.js from Experience.jsx. The deterministic runtime owns root instrumentation. Include data-hero on the opening section, data-hero-copy on its visible promise group, data-hero-media on each actual visual media panel required by compositionTopology, data-early-conversion on the primary early action, and sections with ids services, faqs, and contact. Use real anchor links href="#services", href="#faqs", and href="#contact" in the navigation; JavaScript-only section buttons are not sufficient. Keep at least one visible link to a real route inside the home main content as well, for example the services hub /services/; do not make every home action an in-page hash. Service detail links must resolve to the real /services/ route using the sealed service slug and a trailing slash. Never turn a service slug into a homepage fragment, because service slugs are real SEO routes, not section IDs. Before returning, confirm the source binds the hero heading, services, and FAQs from content.hero.heading, content.services, and content.faqs, either directly or through destructuring. Use content.hero.image, content.hero.secondaryImage, and content.hero.tertiaryImage for supplied imagery, with descriptive non-claiming alt text. Content reuse rules: render each sealed copy block in exactly one canonical section. Do not repeat content.copy.aboutBody, aboutHeading, processHeading, processKicker, faqHeading, or faqKicker in a second section, and do not invent an awards or proof section that reuses another section's copy. Render one FAQ heading inside #faqs only. Navigation labels must match their real destinations: do not label a link Work or Studio unless a matching /work route or #studio section exists. End every differentiator or proof item as a complete sentence with punctuation and render each as a separate list item. Do not return CSS.

Add these literal implementation markers to the rendered DOM: data-hero-geometry="<Reference DNA hero geometry slug>", data-navigation-geometry="<navigation geometry slug>", data-service-presentation="<service presentation slug>", data-cta-placement="<CTA placement slug>", data-mobile-recomposition="<mobile recomposition slug>", and data-motion-primitive="<motion primitive slug>". Add every required signature as data-reference-signature="<signature id>" on the corresponding section or element. Add data-reference-section="<section sequence id>" to each major section so the compiler can verify the assigned rhythm. Do not invent values: use the slugs from Reference DNA.`;

  if (request.stage === "service")
    return `${repair}
DESIGN CONTRACT
${request.designContract}

AUTHORED EXPERIENCE JSX
${request.experienceSource}

SERVICE PAGE STAGE
Return complete ServicePage.jsx in content. Export default function ServicePage({ content, runtime, service }). The component renders one service detail page at /services/<service.slug>/ inside the same production site and must read as the same design system as Experience.jsx: same palette, surfaces, typography roles, spacing rhythm, borders, image treatment, navigation language, and responsive behavior. Reuse the class vocabulary already established for Experience.jsx where it fits and add classes as needed; the styles stage receives both files and must style both. Do not restate the homepage hero or repeat its sentences.

SEALED SERVICE PAGE SHAPE
${JSON.stringify(creativeServicePageShape(), null, 2)}

SERVICE PAGE RULES
${SERVICE_PAGE_DIRECT_BINDING_CONTRACT}
- Import PageBriefSections from @launchloom/runtime and render <PageBriefSections brief={service.brief} /> within the main landmark after decision support and before contact. It emits only supported optional content, preserving the page recipe. Do not hide it or restate its paragraphs. Missing optional fields are omitted, never invented.
- Render exactly one <h1> bound to service.name and the opening summary bound to service.description.
- Render the three decision-support blocks bound to service.support.scope, service.support.preparation, and service.support.nextStep.
- Render related services from service.related as real links with a trailing slash, for example href={\`/services/\${item.slug}/\`}. Never express a service link as a homepage fragment.
- Render the process sequence from service.process and the questions from service.faqs when present, without repeating homepage sentences.
- Include a contact region with id="contact" and exactly one <LeadForm content={content} runtime={runtime} /> from @launchloom/runtime.
- Include a native <nav> or header with a visible link back to "/" labeled with content.brand.name, and keep the page's primary action visible near the opening.
- Put data-service-page and data-service-slug={service.slug} on the page root element (use a <main> landmark), data-service-hero on the opening section, data-service-support on the decision-support region, and data-service-related on the related-services region.
- Use the supplied imagery tokens (service.images.context or content.hero.*) or an inline graphic treatment; every <img> needs a usable alt attribute.
- Bind every visitor-facing business sentence to sealed tokens. Do not hardcode service names, prices, hours, guarantees, or marketing sentences.
- No remote URLs, network calls, inline styles, <style> elements, canvas, Three.js, or a second lead endpoint.
- Do not use em dashes.`;

  if (request.stage === "location")
    return `${repair}
DESIGN CONTRACT
${request.designContract}

AUTHORED EXPERIENCE JSX
${request.experienceSource}

LOCATION PAGE STAGE
Return complete LocationPage.jsx in content. Export default function LocationPage({ content, runtime, location }). The component renders one service-area page at /locations/<location.slug>/ inside the same production site and must read as the same design system as Experience.jsx and ServicePage.jsx: same palette, surfaces, typography roles, spacing rhythm, borders, image treatment, navigation language, and responsive behavior. Reuse the shared class vocabulary and add classes as needed; the styles stage receives every authored page and must style them all from one stylesheet. Coverage language must stay truthful: the business serves the area, it does not have an office there unless the sealed content says so.

SEALED LOCATION PAGE SHAPE
${JSON.stringify(creativeLocationPageShape(), null, 2)}

LOCATION PAGE RULES
- Import PageBriefSections from @launchloom/runtime and render <PageBriefSections brief={location.brief} /> within the main landmark before contact. This shared primitive renders supported local detail/questions/process using the current design tokens. Do not hide it or restate its paragraphs; missing information must not be filled with invented local claims.
- Render exactly one <h1> bound to location.name and the opening summary bound to location.description.
- Render the coverage note bound to location.localNote and keep it as availability language, never a promise about arrival, pricing, or a physical office.
- Render the confirmed services from location.services as real links with a trailing slash, for example href={\`/services/\${item.slug}/\`}. Never express a service link as a homepage fragment.
- Render other listed service areas from location.otherAreas as real links to /locations/<slug>/ when present, without claiming coverage beyond the listed areas.
- Include a contact region with id="contact" and exactly one <LeadForm content={content} runtime={runtime} /> from @launchloom/runtime.
- Include a native <nav> or header with a visible link back to "/" labeled with content.brand.name, and keep the page's primary action visible near the opening.
- Put data-location-page and data-location-slug={location.slug} on the page root element (use a <main> landmark), data-location-hero on the opening section, data-location-coverage on the coverage region, and data-location-related on the services or nearby-areas region.
- Use the supplied imagery tokens (location.images.context or content.hero.*) or an inline graphic treatment; every <img> needs a usable alt attribute.
- Bind every visitor-facing business sentence to sealed tokens. Do not hardcode service names, area names, prices, hours, guarantees, or marketing sentences.
- No remote URLs, network calls, inline styles, <style> elements, canvas, Three.js, or a second lead endpoint.
- Do not use em dashes.`;

  if (request.stage === "service-index")
    return `${repair}
DESIGN CONTRACT
${request.designContract}

AUTHORED EXPERIENCE JSX
${request.experienceSource}

SERVICES INDEX STAGE
Return complete ServicesIndexPage.jsx in content. Export default function ServicesIndexPage({ content, runtime }). The component renders the services index at /services/ inside the same production site and must read as the same design system as Experience.jsx and ServicePage.jsx: same palette, surfaces, typography roles, spacing rhythm, borders, image treatment, navigation language, and responsive behavior. Reuse the shared class vocabulary and add classes as needed; the styles stage receives every authored page and must style them all from one stylesheet.

The page renders entirely from the sealed homepage content: the heading from content.copy.servicesHeading, the introduction from content.copy.servicesIntro, the confirmed list from content.services, and brand and imagery from content.brand and content.hero.

SERVICES INDEX RULES
- Render exactly one <h1> bound to content.copy.servicesHeading, with a neutral fallback when the sealed heading is empty.
- Render the introduction bound to content.copy.servicesIntro.
- Render every confirmed service from content.services as a real link with a trailing slash, for example href={\`/services/\${item.slug}/\`}. Never express a service link as a homepage fragment.
- Include a contact region with id="contact" and exactly one <LeadForm content={content} runtime={runtime} /> from @launchloom/runtime.
- Include a native <nav> or header with a visible link back to "/" labeled with content.brand.name, and keep the page's primary action visible near the opening.
- Put data-services-index on the page root element (use a <main> landmark), data-services-index-hero on the opening section, and data-services-index-list on the services listing region.
- Use the supplied imagery tokens (content.hero.image, content.hero.secondaryImage, content.hero.tertiaryImage) or an inline graphic treatment; every <img> needs a usable alt attribute.
- Bind every visitor-facing business sentence to sealed tokens. Do not hardcode service names, prices, hours, guarantees, or marketing sentences.
- No remote URLs, network calls, inline styles, <style> elements, canvas, Three.js, or a second lead endpoint.
- Do not use em dashes.`;

  if (request.stage === "styles")
    return `${repair}
DESIGN CONTRACT
${request.designContract}

AUTHORED EXPERIENCE JSX
${request.experienceSource}
${request.servicePageSource ? `\nAUTHORED SERVICE PAGE JSX\n${request.servicePageSource}\n` : ""}${request.locationPageSource ? `\nAUTHORED LOCATION PAGE JSX\n${request.locationPageSource}\n` : ""}${request.servicesIndexSource ? `\nAUTHORED SERVICES INDEX JSX\n${request.servicesIndexSource}\n` : ""}
STYLES STAGE
${imageOverlayHeroContract(request)}
${mobileHeroFitContract(request)}
Return complete styles.css in content. Return CSS text only, never an HTML document, JSX, markdown fences, or script tags. One stylesheet must style every authored page (Experience.jsx, ServicePage.jsx, LocationPage.jsx, and ServicesIndexPage.jsx) without changing their structure. The homepage header plus hero must have a measured bounding bottom no greater than the viewport height at 1536x864 and 1366x768 at 100 percent zoom. Implement it structurally: cap the hero block at the viewport minus the header (for example min-height: min(640px, calc(100svh - var(--header-height, 88px)))), let media fill a fixed box with object-fit: cover, and never set an image's intrinsic height inside the hero. Keep one headline, one short body, and one early CTA. Check the arithmetic before returning: header height plus hero height must be at most 768 at compact and at most 864 at desktop. Use a compact hero composition: one headline, short body, one early CTA, and the image treatment. ${routeUsesUtilityPanel(request) ? "The assigned utility-panel form belongs in the hero; keep that panel concise, usable, and within the viewport-fit contract." : "Do not make the hero grow to accommodate a contact form, service list, or long copy."} Every inner page opening must keep its H1, summary, and primary action readable at 1536x864 and must not overflow at 390x844; inner pages are allowed to be taller than one viewport. At 390px, let nav rows wrap, stack, or deliberately recompose so the wordmark, all links and primary action remain inside the viewport. Never let min-content width, a nowrap row, or fixed padding create horizontal overflow. Size hero containers for their actual content and do not clip headings, summaries or actions with fixed-height overflow-hidden boxes; fixed reference geometry is allowed only when every authored child fits its bounds. Avoid large fixed padding and min-heights that exceed the viewport; use min-height: 0 where content can wrap. Recompose for 390x844 without horizontal overflow. Include visible focus, adequate contrast, readable body type, and prefers-reduced-motion. Give any copy block that sits over an image or decorative layer a solid surface or a sufficiently strong scrim so the rendered contrast gate can prove the text background; never rely on a variable or overlapping background. Use no remote URLs.`;

  return `${repair}
DESIGN CONTRACT
${request.designContract}

AUTHORED EXPERIENCE JSX
${request.experienceSource}

MOTION STAGE
Return complete motion.js in content. Return JavaScript text only, never JSX, React components, HTML, CSS, markdown fences, or a second experience implementation. Export mountExperienceMotion(runtime), returning a cleanup function. Use native browser APIs or GSAP only when the assigned motion opportunity materially improves the narrative. Read runtime?.reducedMotion or match prefers-reduced-motion and provide a still equivalent. Use at most one pinned or scrubbed sequence. Do not use network access.`;
}

async function requestStage(request) {
  if (sharedAbortController.signal.aborted)
    throw new Error("Phase 2 authorship cancelled after a sibling failure.");
  const startedAt = Date.now();
  console.log(
    `production_experience_stage=started route=${request.route.id} stage=${request.stage}`,
  );
  const controller = new AbortController();
  const abortStage = () => controller.abort();
  sharedAbortController.signal.addEventListener("abort", abortStage, {
    once: true,
  });
  const stageBudget = AUTHORING_STAGE_BUDGETS[request.stage];
  if (!stageBudget)
    throw new Error(`Unsupported creative authoring stage: ${request.stage}`);
  const stageLimitMs = stageBudget.timeoutMs;
  const remainingMs = authorDeadline - Date.now();
  if (remainingMs <= 0)
    throw new Error("Phase 2 authorship exceeded its configured budget.");
  const timeout = setTimeout(
    () => controller.abort(),
    Math.min(stageLimitMs, remainingMs),
  );
  try {
    const routePrompt = routePromptPrefix(request);
    const stagePromptBase = stagePromptSuffix(request);
    const personnelAwareStages = new Set([
      "contract",
      "experience",
      "service",
      "location",
      "service-index",
    ]);
    const stagePrompt = personnelAwareStages.has(request.stage)
      ? appendReferencePersonnelCue(stagePromptBase, request)
      : stagePromptBase;
    const systemPrompt = authorSystemPrompt(request);
    const userContent = [{ type: "text", text: routePrompt }];
    const evidencePaths = selectAuthorReferenceScreenshots(
      {
        desktop: request.route.referenceDna?.evidence?.desktopScreenshot?.path,
        mobile: request.route.referenceDna?.evidence?.mobileScreenshot?.path,
      },
      { retry: Boolean(request.validationError) },
    );
    for (const screenshotPath of evidencePaths) {
      if (userContent.length >= 3) break;
      try {
        userContent.push(
          await promptImagePart(path.resolve(screenshotPath), {
            detail: "high",
          }),
        );
      } catch (error) {
        throw new Error(
          `Reference evidence could not be loaded for ${request.route.id}: ${screenshotPath}`,
          { cause: error },
        );
      }
    }
    userContent.push(
      promptCachedText(
        model,
        "End reusable route and reference context. Stage-specific work follows.",
      ),
    );
    userContent.push({ type: "text", text: stagePrompt });
    const fallbackEfforts = {
      max: ["max", "medium", "low"],
      xhigh: ["xhigh", "high", "medium", "low"],
      high: ["high", "medium", "low"],
      medium: ["medium", "low"],
      low: ["low"],
      none: ["none"],
    };
    const efforts = fallbackEfforts[reasoningEffort] || [reasoningEffort];
    // Validation repairs should prioritize a complete structured response over
    // maximum hidden reasoning. A failed max-effort repair must not consume the
    // whole configured authoring budget before trying the proven lower lane.
    const requestedEfforts = creativeSession
      ? [reasoningEffort]
      : request.validationError
        ? efforts.slice(1).length
          ? efforts.slice(1)
          : efforts
        : efforts;
    const evidenceManifest = await Promise.all(
      evidencePaths.map(async (screenshotPath) => {
        const resolved = path.resolve(screenshotPath);
        return {
          path: screenshotPath,
          digest: promptDigest(await fs.readFile(resolved)),
        };
      }),
    );
    let lastError;
    for (const effort of requestedEfforts) {
      try {
        assertModelPromptTextBudget([
          ...userContent,
          { type: "text", text: systemPrompt },
        ]);
        const sessionId =
          creativeSession?.sessionId ||
          openRouterSessionId(
            "creative-author",
            model,
            effort,
            request.contentShape?.brand?.name,
            request.contentShape?.brand?.phone,
            request.contentShape?.brand?.email,
          );
        const promptCacheKey = openRouterPromptCacheKey(
          "creative-author-system",
          model,
          effort,
          creativeSession?.reasoningPolicyVersion || "static-reasoning",
          systemPrompt,
        );
        promptEvidence.push({
          version: 1,
          routeId: request.route.id,
          referenceId:
            request.route.referenceDossier?.id ||
            request.route.referenceIds?.[0] ||
            null,
          referenceDossierDigest:
            request.route.referenceDossier?.digest || null,
          stage: request.stage,
          repair: Boolean(request.validationError),
          effort,
          sessionId,
          promptCacheKey,
          systemPromptDigest: promptDigest(systemPrompt),
          routePromptDigest: promptDigest(routePrompt),
          stagePromptDigest: promptDigest(stagePrompt),
          evidence: evidenceManifest,
        });
        if (provider === "opencode-go") {
          const goImages = [];
          for (const part of userContent)
            if (part.type === "image_url")
              goImages.push(responsesImagePart(part, "high"));
          const goCompletion = await completeGeneration({
            inference: {
              profile: opencodeGoProfile,
              apiKey: process.env.OPENCODE_GO_API_KEY,
              signal: controller.signal,
              request: buildAuthorResponsesRequest({
                systemPrompt,
                routePrompt,
                stagePrompt,
                imageParts: goImages,
                stageMaxTokens: stageBudget.maxTokens,
                effort,
                schema: authorStageSchema.schema,
                sessionId,
              }),
            },
            activity: { producer: activity, context: activityContext(request) },
          });
          const goUsage = goCompletion?.result?.usage || null;
          const goUsageRecord = {
            routeId: request.route.id,
            stage: request.stage,
            provider: goCompletion?.result?.provider || "opencode-go",
            reasoningEffort: effort,
            usage: goUsage,
            cache: opencodeGoUsageMetrics(goUsage, {
              label: `creative-author-${request.stage}`,
            }),
            sessionId,
            parseStatus: "response-received",
            durationMs: Date.now() - startedAt,
            inference: {
              provider: goCompletion?.result?.provider,
              model: goCompletion?.result?.model,
              protocol: goCompletion?.result?.protocol,
              status: goCompletion?.result?.status,
              usage: goUsage,
            },
          };
          usage.push(goUsageRecord);
          if (goCompletion?.result?.status !== "completed") {
            goUsageRecord.parseStatus = "inference-error";
            const providerError = goCompletion?.result?.error || {};
            const providerDiagnostic = [
              String(providerError.code || "request failed"),
              providerError.httpStatus != null
                ? `http_status=${providerError.httpStatus}`
                : "",
              providerError.providerType
                ? `provider_type=${providerError.providerType}`
                : "",
              Array.isArray(providerError.hints) && providerError.hints.length
                ? `hints=${providerError.hints.join("+")}`
                : "",
              providerError.messageLength != null
                ? `message_length=${providerError.messageLength}`
                : "",
            ]
              .filter(Boolean)
              .join(" ");
            throw new Error(
              `OpenCode Go ${goCompletion?.result?.status || "error"} for route ${request.route.id} stage ${request.stage}: ${providerDiagnostic}.`,
            );
          }
          let goParsed;
          try {
            goParsed = parseGenerationOutput(goCompletion);
          } catch (error) {
            goUsageRecord.parseStatus = "parse-failed";
            throw new Error(
              `Invalid ${request.stage} JSON returned for ${request.route.id} from OpenCode Go.`,
              { cause: error },
            );
          }
          goUsageRecord.parseStatus = "parsed";
          console.log(
            `production_experience_stage=completed route=${request.route.id} stage=${request.stage} effort=${effort} provider=opencode-go duration_ms=${Date.now() - startedAt}`,
          );
          return goParsed;
        }
        const completion = await completeGeneration({
          openRouter: {
            title: "LaunchLoom Production Experience Author",
            signal: controller.signal,
            sessionId,
            body: {
              model,
              ...promptCacheRequestFields(model, promptCacheKey),
              temperature: request.stage === "contract" ? 0.76 : 0.62,
              reasoning: { effort, exclude: true },
              response_format: {
                type: "json_schema",
                json_schema: authorStageSchema,
              },
              ...completionLimitRequestField(stageBudget.maxTokens),
              messages: [
                {
                  role: "system",
                  content: promptCachedMessageContent(model, systemPrompt),
                },
                { role: "user", content: userContent },
              ],
            },
          },
          activity: { producer: activity, context: activityContext(request) },
        });
        const {
          response,
          payload,
          rawBody,
          parseError: responseBodyError,
        } = completion.legacy;
        if (sharedAbortController.signal.aborted)
          throw new Error(
            "Phase 2 authorship cancelled after a sibling failure.",
          );
        const usageRecord = {
          routeId: request.route.id,
          stage: request.stage,
          provider: payload.provider || null,
          reasoningEffort: effort,
          usage: payload.usage || null,
          cache: logOpenRouterCacheUsage(
            `creative-author-${request.stage}`,
            payload.usage,
          ),
          sessionId,
          parseStatus: responseBodyError
            ? "response-body-error"
            : "response-received",
          durationMs: Date.now() - startedAt,
          inference: {
            provider: completion.result.provider,
            model: completion.result.model,
            protocol: completion.result.protocol,
            status: completion.result.status,
            usage: completion.result.usage,
          },
        };
        usage.push(usageRecord);
        const providerError = openRouterApiError(payload, response.status);
        if (!response.ok || providerError) {
          usageRecord.parseStatus = "http-error";
          if (providerError) throw providerError;
          const errorContext =
            JSON.stringify(payload) !== "{}"
              ? JSON.stringify(payload).slice(0, 1000)
              : rawBody || responseBodyError?.message || "empty response";
          throw new Error(`OpenRouter ${response.status}: ${errorContext}`);
        }
        if (responseBodyError) {
          throw new Error("OpenRouter returned an unreadable response body.", {
            cause: responseBodyError,
          });
        }
        const content = payload.choices?.[0]?.message?.content;
        const completionDiagnostics = authoringCompletionDiagnostics({
          stage: request.stage,
          routeId: request.route.id,
          maxTokens: stageBudget.maxTokens,
          payload,
          content,
        });
        usageRecord.completion = completionDiagnostics;
        console.info(
          `production_experience_response route=${request.route.id} stage=${request.stage} ${formatAuthoringCompletionDiagnostics(completionDiagnostics)}`,
        );
        if (!content) {
          usageRecord.parseStatus = "missing-content";
          throw new Error(
            `No ${request.stage} content returned for ${request.route.id} (${formatAuthoringCompletionDiagnostics(completionDiagnostics)}).`,
          );
        }
        let parsed;
        try {
          parsed = parseGenerationOutput(completion);
        } catch (error) {
          usageRecord.parseStatus = "parse-failed";
          throw new Error(
            `Invalid ${request.stage} JSON returned for ${request.route.id} (${formatAuthoringCompletionDiagnostics(completionDiagnostics)}).`,
            { cause: error },
          );
        }
        usageRecord.parseStatus = "parsed";
        console.log(
          `production_experience_stage=completed route=${request.route.id} stage=${request.stage} effort=${effort} duration_ms=${Date.now() - startedAt}`,
        );
        return parsed;
      } catch (error) {
        lastError = error;
        if (controller.signal.aborted || effort === requestedEfforts.at(-1))
          throw error;
        console.warn(
          `production_experience_stage=retry route=${request.route.id} stage=${request.stage} next_effort=${requestedEfforts[requestedEfforts.indexOf(effort) + 1]}`,
        );
      }
    }
    throw lastError || new Error(`No ${request.stage} response returned.`);
  } finally {
    clearTimeout(timeout);
    sharedAbortController.signal.removeEventListener("abort", abortStage);
  }
}

function aggregateCacheUsage(records) {
  const parseStatusCounts = records.reduce((counts, record) => {
    const status = record.parseStatus || "unknown";
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {});
  const total = records.reduce(
    (sum, record) => ({
      promptTokens: sum.promptTokens + Number(record.cache?.promptTokens || 0),
      cachedTokens: sum.cachedTokens + Number(record.cache?.cachedTokens || 0),
      cacheWriteTokens:
        sum.cacheWriteTokens + Number(record.cache?.cacheWriteTokens || 0),
      cost: sum.cost + Number(record.cache?.cost || 0),
      cacheDiscount:
        sum.cacheDiscount + Number(record.cache?.cacheDiscount || 0),
    }),
    {
      promptTokens: 0,
      cachedTokens: 0,
      cacheWriteTokens: 0,
      cost: 0,
      cacheDiscount: 0,
    },
  );
  return {
    ...total,
    responseCount: records.length,
    parsedResponseCount: parseStatusCounts.parsed || 0,
    parseFailureCount: records.length - (parseStatusCounts.parsed || 0),
    parseStatusCounts,
    cost: Math.round(total.cost * 1_000_000) / 1_000_000,
    cacheDiscount: Math.round(total.cacheDiscount * 1_000_000) / 1_000_000,
    cacheHitPercent:
      total.promptTokens > 0
        ? Math.round((total.cachedTokens / total.promptTokens) * 1000) / 10
        : 0,
  };
}

async function writeResult(result) {
  const staging = `${outputPath}.staging-${process.pid}`;
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  await fs.writeFile(
    path.join(staging, "content-manifest.json"),
    `${JSON.stringify(result.contentManifest, null, 2)}\n`,
  );
  if (creativeSession)
    await fs.writeFile(
      path.join(staging, "reasoning-preflight.json"),
      `${JSON.stringify(creativeSession, null, 2)}\n`,
    );
  for (const candidate of result.candidates) {
    const directory = path.join(staging, candidate.directory);
    await fs.mkdir(directory, { recursive: true });
    await Promise.all(
      Object.entries(candidate.files).map(([name, content]) =>
        fs.writeFile(path.join(directory, name), content),
      ),
    );
  }
  await fs.writeFile(
    path.join(staging, "prompt-evidence.json"),
    `${JSON.stringify(
      {
        version: 1,
        model: result.model,
        selectionKey: result.selectionKey,
        records: promptEvidence,
      },
      null,
      2,
    )}\n`,
  );
  await fs.writeFile(
    path.join(staging, "creative-run.json"),
    `${JSON.stringify(
      {
        version: 1,
        status: "authored",
        testProfile: testPolicy.profile,
        model: result.model,
        selectionKey: result.selectionKey,
        contentManifestDigest: result.contentManifest.digest,
        candidates: result.candidates.map((candidate) => candidate.metadata),
        failures: result.failures || [],
        creativeSession,
        reasoningEffort,
        usage,
        cacheSummary: aggregateCacheUsage(usage),
      },
      null,
      2,
    )}\n`,
  );
  await fs.rm(outputPath, { recursive: true, force: true });
  await fs.rename(staging, outputPath);
}

async function writeFailure(error) {
  // Never turn an input/configuration failure into deletion of its workspace.
  for (const protectedPath of [process.cwd(), configPath, inspirationPath]) {
    const relative = path.relative(outputPath, protectedPath);
    if (
      !relative ||
      (relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative))
    )
      throw new Error(
        "Failure evidence output may not contain the workspace or input files.",
      );
  }
  const destination = await fs.lstat(outputPath).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (destination?.isSymbolicLink())
    throw new Error("Failure evidence output may not be a symbolic link.");
  await fs.rm(outputPath, { recursive: true, force: true });
  await fs.mkdir(outputPath, { recursive: true });
  await fs.writeFile(
    path.join(outputPath, "prompt-evidence.json"),
    `${JSON.stringify(
      {
        version: 1,
        model,
        records: promptEvidence,
      },
      null,
      2,
    )}\n`,
  );
  await fs.writeFile(
    path.join(outputPath, "creative-run.json"),
    `${JSON.stringify(
      {
        version: 1,
        status: "failed",
        model,
        creativeSession,
        reasoningEffort,
        error: safeAuthorFailureText(error),
        failures: error?.failures || [],
        usage,
        cacheSummary: aggregateCacheUsage(usage),
      },
      null,
      2,
    )}\n`,
  );
}

try {
  const [site, inspirationPack] = await Promise.all([
    fs.readFile(configPath, "utf8").then(JSON.parse),
    fs.readFile(inspirationPath, "utf8").then(JSON.parse),
  ]);
  assertReferenceDossierPack(inspirationPack);
  activity.addSensitiveValues(
    [
      site?.business?.phone,
      site?.business?.email,
      site?.business?.address,
    ].filter(Boolean),
  );
  const generateWithTransientRetry = async (request) => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await requestStage(request);
      } catch (error) {
        const status = Number(
          error?.result?.error?.httpStatus ??
            error?.providerHttpStatus ??
            error?.status,
        );
        const code = String(
          error?.result?.error?.code ?? error?.code ?? "",
        );
        const message = String(error?.message || "");
        const transient =
          [429, 500, 502, 503, 504].includes(status) ||
          /rate-limit|transport|timeout|upstream|provider-error/iu.test(code) ||
          /rate-limit|http_status=429/iu.test(message);
        if (!transient || attempt === 3) throw error;
        console.warn(
          `production_experience_transient_retry route=${request?.route?.id || "unknown"} stage=${request?.stage || "unknown"} attempt=${attempt} status=${status || code}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
      }
    }
  };
  const result = await observePipelineAction({
    producer: activity,
    actionId: "authoring:candidates",
    name: "author_candidates",
    input: { step: "authoring" },
    invoke: () =>
      authorExperienceCandidates({
        site,
        inspirationPack,
        generate: generateWithTransientRetry,
        model,
        creativeSession,
        testProfile: testPolicy.profile,
        fastLane: testPolicy.fast,
        candidateCount: args["candidate-count"]
          ? Number(args["candidate-count"])
          : undefined,
      }),
    projectResult: (value) => ({
      count: Array.isArray(value?.candidates) ? value.candidates.length : 0,
    }),
  });
  let persist = () => writeResult(result);
  for (const candidate of result.candidates) {
    if (!/^candidate-[a-z]$/u.test(candidate.directory)) continue;
    const write = persist;
    persist = () => observeCandidateWrite(
      activity.withContext({ candidateId: candidate.directory }),
      path.join(outputPath, candidate.directory),
      write,
    );
  }
  await persist();
  console.log(`production_experience_candidates=${outputPath}`);
  console.log(`production_experience_model=${model}`);
  console.log(`production_experience_reasoning_effort=${reasoningEffort}`);
  if (creativeSession) {
    console.log(`production_experience_reasoning_mode=${creativeSession.mode}`);
    console.log(
      `production_experience_reasoning_recommended=${creativeSession.recommendedEffort}`,
    );
  }
  console.log(`production_experience_count=${result.candidates.length}`);
  const cacheSummary = aggregateCacheUsage(usage);
  console.log(
    `production_experience_cache_hit_percent=${cacheSummary.cacheHitPercent}`,
  );
  console.log(
    `production_experience_cached_tokens=${cacheSummary.cachedTokens}`,
  );
  console.log(`production_experience_cost=${cacheSummary.cost}`);
  console.log(
    `production_experience_response_count=${cacheSummary.responseCount}`,
  );
  console.log(
    `production_experience_parse_failures=${cacheSummary.parseFailureCount}`,
  );
  console.log(
    `production_experience_cache_discount=${cacheSummary.cacheDiscount}`,
  );
  if (result.failures?.length)
    console.error(
      `production_experience_candidate_failures=${JSON.stringify(result.failures)}`,
    );
} catch (error) {
  sharedAbortController.abort();
  await writeFailure(error);
  if (failureMode !== "record") {
    const failure = new Error(safeAuthorFailureText(error));
    if (typeof error?.stack === "string")
      failure.stack = safeAuthorFailureText(error.stack, 6000);
    throw failure;
  }
  console.error(
    `production_experience_status=failed ${safeAuthorFailureText(error)}`,
  );
} finally {
  await activity.close();
}
