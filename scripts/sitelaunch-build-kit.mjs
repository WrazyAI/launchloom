#!/usr/bin/env node
// SiteLaunch Advanced build kit.
//
// Turns a SiteLaunch launch file plus the Dominic & Dalton Playbook 2.0 into a
// numbered, paste-in-order set of AI Studio messages, a filled questionnaire
// and a run sheet with the checkpoints learned in the H.L. Bowman pilot.
// See docs/sitelaunch-build-kit.md.
//
// The playbook text is not copied into the repository: it is read from the
// builder's own copy (--playbook) each run.

import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const UNKNOWN = "UNKNOWN";

// ---------------------------------------------------------------- playbook

/** Strip Google Docs markdown export escapes and emphasis. */
function cleanLine(line) {
  return line
    .replace(/\\([\\`*_{}[\]()#+\-.!|&>~=])/g, "$1")
    .replace(/\*\*/g, "")
    // The PDF export glues some list items together: "card collapse- Forms and embeds".
    .replace(/([a-z])- (?=[A-Z])/g, "$1\n")
    .replace(/\s+$/g, "")
    .trim();
}

/** Join PDF-style hard wraps: a chunk that does not end a sentence, followed by a lowercase start. */
function unwrap(lines) {
  const out = [];
  for (const l of lines) {
    if (!l) continue;
    const prev = out[out.length - 1];
    if (prev && !/[.:?!)"]$/.test(prev) && /^[a-z(,]/.test(l)) out[out.length - 1] = `${prev} ${l}`;
    else out.push(l);
  }
  return out.join("\n");
}

const STOP = /^(Checkpoint:|Phase \d+:|The Six-Phase Mapping|# |BONUS PROMPT)/;
const BUILDER_NOTE = /^(Paste this prompt|IMPORTANT:|COPY AND PASTE THIS ONCE)/i;

/**
 * Parse the playbook markdown export into { rules, prompts: {1..20: {title, text}} }.
 * Builder-only notes ("Paste this prompt...", "IMPORTANT: Repeat...") are dropped.
 */
export function parsePlaybook(markdown) {
  const raw = markdown.split(/\r?\n/);
  const lines = raw.map(cleanLine);
  const rulesStart = lines.findIndex((l) => /^Before Prompt 1: Operating Rules/.test(l));
  if (rulesStart < 0) throw new Error("Playbook: could not find 'Before Prompt 1: Operating Rules'.");
  const heads = [];
  lines.forEach((l, i) => {
    const m = l.match(/^Prompt (\d+): (.+)$/);
    if (m && i > rulesStart) heads.push({ n: Number(m[1]), title: m[2].trim(), i });
  });
  const section = (from) => {
    const body = [];
    for (let i = from; i < lines.length; i += 1) {
      const l = lines[i];
      if (raw[i].startsWith("# ") || STOP.test(l)) break;
      if (i > from && /^Prompt \d+: /.test(l)) break;
      if (BUILDER_NOTE.test(l)) continue;
      body.push(l);
    }
    return body;
  };
  const rules = unwrap(section(rulesStart + 1));
  /** @type {Record<number, { title: string, text: string }>} */
  const prompts = {};
  for (const h of heads) {
    if (prompts[h.n]) continue;
    const body = section(h.i + 1);
    prompts[h.n] = { title: h.title, text: `Prompt ${h.n}: ${h.title}\n\n${unwrap(body)}` };
  }
  for (let n = 1; n <= 20; n += 1) {
    if (!prompts[n]) throw new Error(`Playbook: Prompt ${n} not found.`);
  }
  if (!prompts[1].text.includes("[PASTE YOUR COMPLETED QUESTIONNAIRE HERE]")) {
    throw new Error("Playbook: Prompt 1 has no questionnaire placeholder; the playbook format changed.");
  }
  return { rules, prompts };
}

// ------------------------------------------------------------- launch file

/** Extract the object literal assigned to `export const NAME`, by balanced braces. */
function extractConst(source, name) {
  const m = new RegExp(`export const ${name}\\b[^=]*=\\s*\\{`).exec(source);
  if (!m) return null;
  let i = m.index + m[0].length - 1;
  const start = i;
  let depth = 0;
  let inStr = null;
  for (; i < source.length; i += 1) {
    const c = source[i];
    if (inStr) {
      if (c === "\\") i += 1;
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") inStr = c;
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  const literal = source.slice(start, i + 1);
  try {
    return JSON.parse(literal);
  } catch (err) {
    throw new Error(`Launch file: ${name} is not plain JSON (${err.message}). Export it again from SiteLaunch.`);
  }
}

/** Parse a SiteLaunch launch file (src/lib/launch-file.ts format). */
export function parseLaunchFile(source) {
  const site = extractConst(source, "CLIENT_SITE");
  const notes = extractConst(source, "CLIENT_NOTES") ?? {};
  const brief = extractConst(source, "ADVANCED_BRIEF");
  if (!site) throw new Error("Launch file: CLIENT_SITE not found.");
  if (!brief) throw new Error("Launch file: ADVANCED_BRIEF not found. Is this an Advanced plan launch file?");
  return { site, notes, brief };
}

// ------------------------------------------------------------------ facts

const known = (x) => {
  if (Array.isArray(x)) return x.length > 0;
  if (typeof x === "string") return x.trim() !== "" && x.trim().toUpperCase() !== UNKNOWN;
  return x !== undefined && x !== null;
};
const v = (x) => (known(x) ? String(x).trim() : UNKNOWN);

export function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** @typedef {{ name: string, slug: string }} Route */
/**
 * @typedef {{ name: string, phone: string, address: string, gbp: string, primaryCity: string,
 *   services: Route[], areas: Route[], urls: string[], hours: string, oldSiteText: string }} Facts
 */

/** Parse "Name|slug; Name|slug" overrides. @returns {Route[]} */
function parseList(spec) {
  return spec
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [name, slug] = s.split("|").map((x) => x.trim());
      return { name, slug: slug || slugify(name.split(",")[0]) };
    });
}

/** Two pages cannot share a route: stop and ask for explicit slugs. @param {Route[]} list @param {string} flag */
function assertUniqueSlugs(list, flag) {
  /** @type {Record<string, string[]>} */
  const seen = {};
  for (const r of list) (seen[r.slug] ??= []).push(r.name);
  const dupes = Object.entries(seen).filter(([, names]) => names.length > 1);
  if (dupes.length) {
    const desc = dupes.map(([slug, names]) => `"${slug}" (${names.join(" / ")})`).join(", ");
    throw new Error(`Duplicate page slugs: ${desc}. Give each a distinct slug with ${flag} "Name|slug; ...".`);
  }
}

/** City part of "City, ST" or of an address's second-to-last part. */
function cityOf(text) {
  if (!known(text)) return "";
  const parts = String(text).split(",").map((x) => x.trim());
  return /\d/.test(parts[0]) && parts.length > 2 ? parts[parts.length - 2] : parts[0];
}

/**
 * Pull the facts the kit needs out of a parsed launch file.
 * @param {{ site: any, notes: any, brief: any }} launch
 * @param {{ services?: string, areas?: string, name?: string }} [overrides]
 * @returns {Facts}
 */
export function collectFacts({ site, notes, brief }, overrides = {}) {
  const q = brief.questionnaire ?? {};
  const biz = q.business ?? {};
  const socials = { ...(q.socials ?? {}), ...(brief.socials ?? {}) };
  const name = v(overrides.name ?? biz.name ?? site.business?.name);
  const phone = v(biz.phone ?? site.business?.phone);
  const address = v(biz.address);
  const gbp = v(brief.googleBusinessProfileUrl ?? q.reviewsAndTrust?.googleBusinessProfileUrl);
  const primaryCity = v(q.serviceAreas?.primaryCity);
  const services = overrides.services
    ? parseList(overrides.services)
    : (q.services?.length ? q.services : (site.services?.items ?? []).map((s) => s.title))
        .filter(known)
        .map((s) => ({ name: s.trim(), slug: slugify(s) }));
  let areas;
  if (overrides.areas) areas = parseList(overrides.areas);
  else {
    const cities = [primaryCity, ...(q.serviceAreas?.cities ?? [])].filter(known);
    areas = [...new Set(cities)].map((c) => ({ name: c, slug: slugify(c.split(",")[0]) }));
  }
  assertUniqueSlugs(services, "--services");
  assertUniqueSlugs(areas, "--areas");
  const domain = v(notes.domain) !== UNKNOWN ? v(notes.domain) : v(brief.oldSiteUrl);
  const urls = [domain, brief.oldSiteUrl, gbp, ...Object.values(socials)]
    .filter((u) => known(u) && /^https?:\/\/|\./.test(String(u)))
    .map(String);
  return {
    name,
    phone,
    address,
    gbp,
    primaryCity,
    services,
    areas,
    urls: [...new Set(urls)],
    hours: v(notes.businessHours) !== UNKNOWN ? v(notes.businessHours) : v(biz.hours),
    oldSiteText: v(brief.oldSiteText),
  };
}

/** Problems the builder must resolve before or during the run. */
export function findWarnings(facts) {
  const w = [];
  if (facts.name === UNKNOWN) w.push("Business name is missing from the launch file.");
  if (facts.phone === UNKNOWN) w.push("Phone is missing; the form fallback and call button need it.");
  if (facts.primaryCity === UNKNOWN) w.push("Primary city is UNKNOWN: ask the client on day 1 (it decides the first area page and the map page).");
  if (facts.address === UNKNOWN) w.push("Street address is UNKNOWN: no map step until the client confirms an address and agrees to show it.");
  if (!facts.services.length) w.push("No services found: pass --services before sending Prompt 9.");
  for (const a of facts.areas) {
    if (!/,\s*[A-Z]{2}\b/.test(a.name)) w.push(`Area "${a.name}" is not a "City, ST" place. Confirm the real towns with the client and pass --areas.`);
  }
  if ([facts.name, ...facts.urls].some((s) => /hl|highlevel/i.test(s))) {
    w.push('The name or a URL contains "hl". AI Studio rewrote "hl" as "CRM" in the pilot: check every URL in each reply.');
  }
  return w;
}

// --------------------------------------------------------- questionnaire

/** Fill the playbook questionnaire from the launch file (mapping in the merged-flow spec). */
export function buildQuestionnaire({ site, notes, brief }, facts) {
  const q = brief.questionnaire ?? {};
  const biz = q.business ?? {};
  const brand = q.brand ?? {};
  const colors = brand.colors ?? [];
  const socials = { ...(q.socials ?? {}), ...(brief.socials ?? {}) };
  const other = Object.entries(socials)
    .filter(([k, u]) => !["facebook", "instagram", "linkedin"].includes(k) && known(u))
    .map(([k, u]) => `${k}: ${u}`);
  const stateOf = (/** @type {string} */ t) => t.match(/,\s*([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$/)?.[1];
  const state = stateOf(facts.address) ?? stateOf(facts.primaryCity) ?? UNKNOWN;
  const year = String(biz.yearsInBusiness ?? "").match(/(19|20)\d{2}/)?.[0] ?? v(biz.yearsInBusiness);
  const D = " (drafted from old site)";
  const I = " (from the intake, prefilled from the old site)";
  const items = site.services?.items ?? [];
  const L = [
    `# Client Website Questionnaire: ${facts.name} (generated from the SiteLaunch launch file)`,
    "Every answer comes from the launch file. Owner-confirmed values come from the Advanced intake; values marked (drafted from old site) come from the Makeover Writer and are not confirmed. UNKNOWN means no source.",
    "## 1. Business Basics",
    `- Official business name: ${facts.name}`,
    `- Short business name: ${v(site.business?.name)}${D}`,
    `- Primary city: ${facts.primaryCity}`,
    `- State: ${state}`,
    `- Full business address: ${facts.address}. Display decision: UNKNOWN.`,
    `- Phone: ${facts.phone}`,
    `- Public email: ${v(biz.email)}`,
    `- Year established: ${year}`,
    "- Owner / family-owned details: UNKNOWN",
    `- Normal business hours: ${facts.hours}`,
    "## 2. Services",
    `- Primary service / main category: ${v(site.business?.niche)}${D}`,
    "- All services to include:",
    ...facts.services.map((s) => {
      const d = items.find((/** @type {any} */ i) => slugify(i.title) === slugify(s.name))?.description;
      return `  - ${s.name}${d ? `: ${d}${D}` : ""}`;
    }),
    `- Most important / profitable services: ${v(q.notes)}`,
    "- Services not offered: UNKNOWN",
    "## 3. Service Area",
    `- Primary service area: ${facts.primaryCity}`,
    `- Additional cities / areas served: ${
      facts.areas.filter((a) => slugify(a.name) !== slugify(facts.primaryCity)).map((a) => a.name).join(", ") || UNKNOWN
    }`,
    "- Maximum service radius: UNKNOWN",
    "- Areas we should not claim to serve: UNKNOWN",
    "## 4. Branding",
    known(site.theme?.accent)
      ? `- Primary brand color: ${v(site.theme.accent)}${D}`
      : `- Primary brand color: ${v(colors[0])}${known(colors[0]) ? I : ""}`,
    `- Secondary brand color: ${v(colors[1])}${known(colors[1]) ? I : ""}`,
    `- Accent color: ${v(colors[2])}${known(colors[2]) ? I : ""}`,
    "- Background colors: UNKNOWN",
    `- Logo file or URL: ${v(brand.logoUrl)} (tone: ${v(brand.logoTone)})${known(brand.logoUrl) ? I : ""}`,
    "- Favicon: UNKNOWN",
    "- Font / style preferences: UNKNOWN",
    "## 5. Calls to Action & Website Integrations",
    `- Main call to action: ${v(site.form?.button)}${D}`,
    `- Secondary call to action: Call ${facts.phone} (playbook default)`,
    "- Contact form embed / ID: none. The build uses a native estimate form (kit message 13).",
    "- Scheduling embed: UNKNOWN",
    "- Review widget: UNKNOWN",
    `- Map embed or Google Maps URL: ${facts.gbp}`,
    "- Analytics / tracking IDs: UNKNOWN",
    "## 6. Social & Online Profiles",
    `- Facebook URL: ${v(socials.facebook)}`,
    `- Instagram URL: ${v(socials.instagram)}`,
    `- Google Business Profile URL: ${facts.gbp}`,
    `- LinkedIn URL: ${v(socials.linkedin)}`,
    `- Other social links: ${other.join("; ") || UNKNOWN}`,
    "## 7. Business Story & Trust",
    `- Business differentiators: ${v(q.differentiators)}`,
    `- Licenses / certifications: ${v(biz.licenses)}`,
    "- Financing, warranty, or guarantee details: UNKNOWN",
    "- Brands or products used: UNKNOWN",
    "- Approved testimonials / reviews: NONE APPROVED. Quotes found on the old site, pending owner approval:",
    ...(site.testimonials ?? []).map((t) => `  - "${t.quote}" (${t.name})`),
    "- Team members to feature: UNKNOWN",
    `- About / business story: ${v(site.about?.body)}${D}`,
    "## 8. Content & Design",
    "- Frequently asked questions (drafted from old site):",
    ...(site.faq ?? []).map((f) => `  - ${f.q} ${f.a}`),
    "- Websites the client likes: UNKNOWN",
    "- Design notes / style direction: UNKNOWN",
    "- Words, claims, or topics to avoid: UNKNOWN",
    `- Available real photos / videos: ${
      brief.photos?.length ? brief.photos.join(", ") : "None uploaded. Old-site photos are listed in the old site text; permission to reuse UNKNOWN."
    }`,
    "## 9. Website & SEO Setup",
    `- Current website URL: ${v(brief.oldSiteUrl)}`,
    `- Approved production domain: ${v(notes.domain)}`,
    "- Pages that must be included: UNKNOWN",
    "- Pages that should not be included: UNKNOWN",
    `- Any other important notes: ${v(q.notes)}; change requests: ${v(notes.changeRequests)}`,
  ];
  return `${L.join("\n")}\n`;
}

// ---------------------------------------------------------------- add-ons

function spellingRule(facts) {
  const lines = [
    "",
    "CLIENT SPELLING RULE (applies to every step of this build):",
    `- The business name is always written exactly "${facts.name}".`,
    "- Copy every URL and social handle exactly as supplied, character by character. Never shorten, rebrand or replace any part of a URL.",
  ];
  if (facts.urls.length) lines.push(`- Approved URLs: ${facts.urls.join(" ; ")}`);
  if ([facts.name, ...facts.urls].some((s) => /hl|highlevel/i.test(s))) {
    lines.push('- The letters "hl" inside this name and these URLs are part of the real name. Never replace them with "CRM" or any other word.');
  }
  lines.push("- Never use em dashes in website copy.");
  return lines.join("\n");
}

const statusOptions = [
  "Not working right now",
  "Working but needs attention",
  "Planning a replacement or new project",
  "Routine maintenance",
];

function formAddon(facts) {
  const services = facts.services.map((s) => s.name).join("; ");
  return `

KIT ADD-ON FOR PROMPT 13: NATIVE ESTIMATE FORM
Instead of an embedded HighLevel form, build one native, server-rendered estimate form from confirmed facts only.

Fields, in this order:
1. Full name (required)
2. Phone (required, tel input)
3. Email (optional)
4. Address where the work is (optional)
5. What do you need? (required select): ${services}; Something else or not sure yet. Take the options from the services config so they always match the service pages.
6. Where does it stand? (optional radio group): ${statusOptions.join("; ")}.
7. Project details (optional textarea)
Submit button: "Request a quote". Under it, one consent sentence linking the Privacy Policy and Terms, and "Prefer to talk? Call ${facts.phone}".

Behaviour:
- One reusable EstimateForm component, rendered in the first server response on the homepage quote section, the quote page, the contact page, and the final conversion section of every service and area page. Never lazy-load it.
- On a service page, preselect that page's service. Elsewhere, leave "Choose a service" selected.
- The consent sentence appears once, inside the form. Remove any page-level copy of it.
- Accessible: visible labels, required markers, inline errors tied with aria-describedby, focus moves to the first invalid field, 44px touch targets, readable on dark and light sections.
- Submission goes through one module, src/lib/submit-lead.ts. Do not connect CRM tracking or post to any endpoint in this message; that is the next step. Until then the handler validates and shows: "This form is not connected yet. Please call ${facts.phone} to request a quote."
- Remove the old iframe form component, its vendor script and the form ID from config if nothing else uses them.
- No "free" wording unless the client confirmed a free offer. Do not submit the form while testing.

List every page that now renders the form.`;
}

function connectCrm(facts) {
  return `The owner has authorized connecting this project to CRM form tracking. Connect form tracking so EstimateForm submissions create contacts in this sub-account. Use the platform's form-tracking connection; do not add any other endpoint.

Once connected, wire src/lib/submit-lead.ts to it and send all seven fields with readable labels. On success, clear the form and show: "Thanks. Your request is with the office, and the team follows up during business hours." On failure, keep what the visitor typed and show "Please call ${facts.phone}".

Do not submit the form yourself while testing. Report what was connected, any custom fields you created, and which files changed.`;
}

/** The area page for the office's own town, matched by name, or undefined. @param {Facts} facts */
export function officeArea(facts) {
  const towns = [cityOf(facts.primaryCity), cityOf(facts.address)].filter(Boolean).map(slugify);
  return facts.areas.find((a) => towns.includes(slugify(cityOf(a.name))));
}

/** @param {Facts} facts */
export function mapEmbedUrl(facts) {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${facts.name}, ${facts.address}`)}&output=embed`;
}

function mapAddon(facts) {
  const primary = officeArea(facts);
  const link = facts.gbp !== UNKNOWN ? facts.gbp : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${facts.name}, ${facts.address}`)}`;
  return `

KIT ADD-ON FOR PROMPT 14: ALWAYS-VISIBLE OFFICE MAP
Add a Google map of the confirmed office at ${facts.address}.
- Source: this keyless embed, stored once as integrationsConfig.googleMapsEmbedUrl: ${mapEmbedUrl(facts)}
- It must display without any click: no click-to-load placeholder and no consent gate. Use loading="lazy" because it sits below the fold.
- Give the iframe a descriptive title ("Map of the ${facts.name} office at ${facts.address}"), a fixed height so the layout does not jump (about 360px on desktop, 280px on mobile), rounded corners matching the design, and the full width of its column.
- Under it, a text link "Open in Google Maps" to ${link}, opening in a new tab with rel="noopener".
- Place it on the contact page, the homepage location section${primary ? `, and the ${primary.name} area page (/areas/${primary.slug})` : ""}. Do not put the office map on other town pages, because there is no office there.
- No em dashes.`;
}

function mediaAddon(facts) {
  const slots = [
    ["home-hero", "Homepage hero background (also the social share image)"],
    ["about", "About page supporting image"],
    ...facts.services.map((s) => [`svc-${s.slug}`, `/services/${s.slug} hero`]),
    ...facts.areas.map((a) => [`area-${a.slug}`, `/areas/${a.slug} hero`]),
  ];
  return `

APPROVED MEDIA FOR THIS BUILD
Use each slot's source in this order and stop at the first that fits: (1) the client's uploads from the Advanced intake, (2) photos from the client's old site (no logos, icons or badges), (3) the two AI images already made for the free preview, (4) new temporary AI images from our internal Photo Studio copy.
Rules for temporary AI images:
- Never present them as ${facts.name}'s staff, customers, office, vehicles, equipment or completed work. Alt text describes only what is visible. Hero backgrounds are decorative (empty alt).
- In docs/ and the media inventory, mark each one "temporary, AI-generated, awaiting client photos". Do not print that label on the public pages.
- Reference them by the exact URLs below through GHL's image service; do not download or alter them. Use srcset with the 960 and 1920 versions, the 1264x848 aspect ratio for width and height, and object-fit cover with a sensible focal point.
- Hero images load eagerly with high fetch priority and keep a dark overlay that holds text contrast. Everything else stays lazy.
- Remove any in-content "photo placeholder" boxes instead of repeating the hero image.

Slots (builder: replace each FILE_URL with the image's files.leadconnectorhq.com URL, then delete any slot you are not filling):
${slots
  .map(
    ([k, use]) =>
      `- ${use} [${k}]:\n  1920 wide: https://images.leadconnectorhq.com/image/f_webp/q_80/r_1920/u_FILE_URL\n  960 wide: https://images.leadconnectorhq.com/image/f_webp/q_80/r_960/u_FILE_URL`,
  )
  .join("\n")}

Report the media that is still missing (logo file, client photos, video).`;
}

const sweepAddon = `

KIT ADD-ON FOR PROMPT 17: Also search the rendered copy and config for doubled punctuation (for example "p.m.."), em dashes, the word "CRM" where the business name or a URL belongs, and any URL that differs from the approved URLs. Fix them at the source.`;

const QA_SCOPES = {
  a: "core pages only: home, services overview, areas overview, about, FAQ, contact, quote, legal pages and the 404 page. The individual service and area pages follow in the next two messages.",
};

// ------------------------------------------------------------- messages

/** Build the ordered message list: [{ file, text, note }]. */
export function buildMessages(playbook, facts, questionnaire) {
  const P = playbook.prompts;
  const M = [];
  const add = (file, text, note = "") => M.push({ file, text: `${text.trim()}\n`, note });

  add("00-operating-rules.txt", `${playbook.rules}\n${spellingRule(facts)}`, "Once, in a fresh clone of the SSR master.");

  const site = facts.oldSiteText !== UNKNOWN
    ? `\n\nEXISTING WEBSITE CONTENT (captured by the SiteLaunch site reader; drafts, not confirmed facts):\n${facts.oldSiteText}`
    : "";
  add(
    "01-fact-brief.txt",
    P[1].text.replace("[PASTE YOUR COMPLETED QUESTIONNAIRE HERE]", questionnaire.trim() + site),
    "CHECKPOINT after: review the fact brief, then send the client its questions.",
  );
  add(
    "01b-client-answers.TEMPLATE.txt",
    `CLIENT ANSWERS TO THE OPEN QUESTIONS. These answers replace UNKNOWN in the questionnaire and are now part of the factual source of truth. Do not change the website yet: update the client fact brief with these answers, list anything still blocking, and then stop. Wait for Prompt 2.
${spellingRule(facts)}

Answers (builder: one line per question from Prompt 1, in the client's own words; delete this line):
1. QUESTION: ANSWER`,
    "Fill in when the client replies. Do not send placeholders.",
  );
  for (const n of [2, 3]) add(`${String(n).padStart(2, "0")}-${slugify(P[n].title)}.txt`, P[n].text);
  add("04-configure-business-data.txt", P[4].text, "If Prompts 1 to 3 flagged conflicts, add a short 'Builder decisions' paragraph at the end first.");
  for (const n of [5, 6, 7, 8]) add(`${String(n).padStart(2, "0")}-${slugify(P[n].title)}.txt`, P[n].text, n === 7 ? "CHECKPOINT after: desktop and mobile homepage check." : "");

  const mediaNote = "\n\nMedia note: approved photos arrive in Prompt 15. Until then keep the hero on a neutral non-photo treatment that meets the contrast, height and no-lazy-load rules, and list the image slot as a remaining placeholder. Do not use stock or old-site photos yet.";
  facts.services.forEach((s, i) => {
    const t = P[9].text.replace("[SERVICE NAME]", s.name).replace("[SERVICE SLUG OR ID]", s.slug);
    add(`09-${String(i + 1).padStart(2, "0")}-service-${s.slug}.txt`, t + mediaNote, i === 0 ? "CHECKPOINT after the first: check the page before sending the next." : "");
  });
  add("10-service-areas-overview.txt", P[10].text);
  facts.areas.forEach((a, i) => {
    const t = P[11].text.replace("[CITY, STATE]", a.name).replace("[AREA SLUG OR ID]", a.slug);
    add(`11-${String(i + 1).padStart(2, "0")}-area-${a.slug}.txt`, t + mediaNote);
  });
  add("12-about-faq-supporting.txt", P[12].text);
  add("13-contact-and-estimate-form.txt", P[13].text + formAddon(facts));
  add(
    "13b-connect-crm-tracking.txt",
    connectCrm(facts),
    "APPROVAL: tell the boss this client's form is going live. Click Connect on the 'Connect forms to CRM tracking' card.",
  );
  const hasAddress = facts.address !== UNKNOWN;
  add(
    "14-reviews-socials-map.txt",
    P[14].text + (hasAddress ? mapAddon(facts) : ""),
    hasAddress ? "Send the map part only if the client agreed to show the address; otherwise delete it." : "No address in the launch file: no map.",
  );
  add("15-media.TEMPLATE.txt", P[15].text + mediaAddon(facts), "APPROVAL before any paid Photo Studio batch. Fill the image URLs first.");
  add("16-seo.txt", P[16].text);
  add("17-remnant-sweep.txt", P[17].text + sweepAddon);

  const svc = facts.services.map((s) => `/services/${s.slug}`).join(", ") || "every service page";
  const ars = facts.areas.map((a) => `/areas/${a.slug}`).join(", ") || "every area page";
  add("18a-qa-core-pages.txt", `${P[18].text}\n\nScope of this message: ${QA_SCOPES.a}`, "Prompt 18 is split in three: one run cannot finish it.");
  add("18b-qa-service-pages.txt", `${P[18].text}\n\nScope of this message: the individual service pages only (${svc}). The core pages are done.`);
  add("18c-qa-area-pages.txt", `${P[18].text}\n\nScope of this message: the individual area pages only (${ars}). Then give the full Prompt 18 report for all routes.`);
  add("19-functional-qa.txt", P[19].text);
  add("20-final-qa-handoff.txt", P[20].text, "CHECKPOINT after: builder browser QA, then the client review.");
  add(
    "continue.TEMPLATE.txt",
    "Continue Prompt N from where the run safety limit stopped it. Finish only the remaining Prompt N work, then give the full Prompt N report. Do not start the next prompt.",
    "Only if a run stops at the time limit. Replace N.",
  );
  return M;
}

// -------------------------------------------------------------- run sheet

export function buildRunSheet(facts, messages, warnings) {
  const rows = messages.map((m) => `- [ ] \`${m.file}\`${m.note ? `: ${m.note}` : ""}`);
  return `# Build run sheet: ${facts.name}

Generated by scripts/sitelaunch-build-kit.mjs. Send each file as one AI Studio message, in order, and wait until the run finishes (no "Stop generation" button) before the next.

## Before you start
- Clone "Minder Media SSR Master V1" and name it "${facts.name} (Advanced build)". Never edit the master.
- Read the warnings below and the questionnaire. Fix the launch file or pass --services / --areas if the lists are wrong.

## Warnings
${warnings.length ? warnings.map((w) => `- ${w}`).join("\n") : "- None."}

## Messages
${rows.join("\n")}

## Checkpoints
1. After 01: the fact brief separates confirmed facts, drafts and gaps. Send the client its questions (team approval first). Nothing else runs until the answers come back as 01b. If the answers change any fact the kit uses (business name, phone, address, URLs, services or towns), correct the launch file or pass --name / --services / --areas, run the script again and use the new files from 02 on. If the name or a URL changed, first send the new CLIENT SPELLING RULE block from the new 00 as its own message.
2. After 07 and after the first 09: open the live preview at 1440px and 390px. Check the H1, phone, layout and that no "CRM" text or invented claim appears.
3. Before 13b: the boss knows this client's form is going live. After it, AI Studio may create custom contact fields; note them.
4. Before 15: settle the photo source. Any paid Photo Studio batch needs approval. Reuse accepted images first.
5. After 20: builder QA in a real browser (AI Studio cannot test in one). Every page 200 with one H1, no em dashes, no overflow, no broken images, only approved phone numbers, form renders and an empty submit shows errors and sends nothing, map shows with no click.
6. Client reviews the free preview address. Publishing and the domain are the team's step.

## If something goes wrong
- A run stops at about 15 minutes: send continue.TEMPLATE.txt with the prompt number.
- A reply shows "CRM" inside the business name or a URL: resend the spelling rule from 00 and ask it to correct the brief.
- A reply asks to publish, connect a domain or submit a form: do not. Those are the team's steps.
`;
}

// --------------------------------------------------------------------- CLI

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (!k.startsWith("--")) throw new Error(`Unexpected argument: ${k}`);
    a[k.slice(2)] = argv[i + 1];
    i += 1;
  }
  return a;
}

export function runKit({ playbookPath, launchFilePath, outDir, overrides = {} }) {
  const playbook = parsePlaybook(readFileSync(playbookPath, "utf8"));
  const launch = parseLaunchFile(readFileSync(launchFilePath, "utf8"));
  const facts = collectFacts(launch, overrides);
  const warnings = findWarnings(facts);
  const questionnaire = buildQuestionnaire(launch, facts);
  const messages = buildMessages(playbook, facts, questionnaire);
  if (existsSync(join(outDir, "messages"))) rmSync(join(outDir, "messages"), { recursive: true });
  mkdirSync(join(outDir, "messages"), { recursive: true });
  writeFileSync(join(outDir, "questionnaire.md"), questionnaire);
  for (const m of messages) writeFileSync(join(outDir, "messages", m.file), m.text);
  writeFileSync(join(outDir, "RUN-SHEET.md"), buildRunSheet(facts, messages, warnings));
  const emDash = messages.filter((m) => m.text.includes("\u2014")).map((m) => m.file);
  return { facts, warnings, messages, emDash };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const a = parseArgs(process.argv.slice(2));
    if (!a.playbook || !a["launch-file"] || !a.out) {
      console.error("Usage: node scripts/sitelaunch-build-kit.mjs --playbook <playbook.md> --launch-file <launch-file.ts> --out <dir> [--services 'Name|slug;...'] [--areas 'City, ST|slug;...'] [--name 'Business']");
      process.exit(2);
    }
    const r = runKit({
      playbookPath: a.playbook,
      launchFilePath: a["launch-file"],
      outDir: a.out,
      overrides: { services: a.services, areas: a.areas, name: a.name },
    });
    console.log(`${r.facts.name}: ${r.messages.length} messages, ${r.facts.services.length} services, ${r.facts.areas.length} areas -> ${a.out}`);
    for (const w of r.warnings) console.log(`WARNING: ${w}`);
    if (r.emDash.length) console.log(`NOTE: playbook text with em dashes in ${r.emDash.join(", ")} (instructions only, not site copy).`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
