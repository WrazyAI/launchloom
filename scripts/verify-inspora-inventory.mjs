import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const inventoryPath = path.join(root, "data/reference-library/inspora-inventory.json");
const inventory = JSON.parse(fs.readFileSync(inventoryPath, "utf8"));
const problems = [];

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

if (inventory.schemaVersion !== 1) problems.push("Unexpected schemaVersion.");
if (inventory.source !== "Inspora public website archive") problems.push("Unexpected source label.");
if (!inventory.policy || !/discovery-only/i.test(inventory.policy))
  problems.push("Inventory policy must state discovery-only status.");
if (inventory.rightsBasis?.kind !== "public-showcase-metadata")
  problems.push("Rights basis must be public-showcase-metadata.");
if (inventory.rightsBasis?.sourceExtractionPerformed !== false)
  problems.push("The inventory must record that no source extraction was performed.");
if (!Array.isArray(inventory.records)) problems.push("Records must be an array.");
if (inventory.recordCount !== inventory.records?.length)
  problems.push(`recordCount ${inventory.recordCount} does not match ${inventory.records?.length} records.`);

const required = [
  "slug",
  "name",
  "creator",
  "siteUrl",
  "discoveryUrl",
  "summary",
  "description",
  "categories",
  "themes",
  "colors",
];
const seen = new Set();
for (const record of inventory.records || []) {
  for (const field of required) {
    const value = record[field];
    if (typeof value === "string" && !value.trim()) problems.push(`${record.slug}: empty ${field}.`);
    if (Array.isArray(value) && value.length === 0) problems.push(`${record.slug}: empty ${field}.`);
    if (value === undefined || value === null) problems.push(`${record.slug}: missing ${field}.`);
  }
  if (seen.has(record.slug)) problems.push(`Duplicate slug ${record.slug}.`);
  seen.add(record.slug);
  if (!/^https:\/\//u.test(String(record.siteUrl))) problems.push(`${record.slug}: invalid siteUrl.`);
  if (!String(record.discoveryUrl).startsWith("https://www.inspora.design/websites?website="))
    problems.push(`${record.slug}: invalid discoveryUrl.`);
  const blob = JSON.stringify(record);
  for (const forbidden of ["<html", "Download video", "screenshots/", ".mp4", "source HTML"])
    if (blob.includes(forbidden)) problems.push(`${record.slug}: retained a non-metadata artifact.`);
}

const core = readJson("data/reference-library/core-collection.json");
const registry = readJson("data/inspiration-registry.json");
const archive = readJson("data/reference-library/archive-index.json");
const ids = new Set((inventory.records || []).map((record) => `inspora-${record.slug}`));
const promoted = new Set(
  [...ids].filter((id) =>
    fs.existsSync(
      path.join(root, "data/reference-library/dossiers", id, "rights/requester-attestation.md"),
    ),
  ),
);
for (const record of core.records || []) {
  if (ids.has(record.id)) problems.push(`${record.id} leaked into the production core.`);
}
for (const record of registry.records || []) {
  if (!ids.has(record.id) || promoted.has(record.id)) continue;
  problems.push(`${record.id} leaked into the inspiration registry without an attested dossier.`);
}
for (const entry of archive.entries || []) {
  if (!ids.has(entry.id) || promoted.has(entry.id)) continue;
  problems.push(`${entry.id} leaked into the archive index without an attested dossier.`);
}
for (const id of promoted) {
  if (!registry.records?.some((record) => record.id === id))
    problems.push(`${id} is attested but missing from the inspiration registry.`);
  const production = JSON.parse(
    fs.readFileSync(
      path.join(root, "data/reference-library/dossiers", id, "manifest.json"),
      "utf8",
    ),
  ).productionEligible;
  if (production && archive.entries?.some((entry) => entry.id === id))
    problems.push(`${id} is production-eligible but still listed in the archive index.`);
  if (!production && !archive.entries?.some((entry) => entry.id === id))
    problems.push(`${id} is archive-only but missing from the archive index.`);
}

if (problems.length) {
  console.error(JSON.stringify({ ok: false, problems }, null, 2));
  process.exitCode = 1;
} else {
  console.log(
    JSON.stringify(
      {
        ok: true,
        records: inventory.records.length,
        productionLeaks: 0,
        retainedSourceArtifacts: 0,
      },
      null,
      2,
    ),
  );
}
