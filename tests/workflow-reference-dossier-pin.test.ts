import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "yaml";
import { describe, expect, it } from "vitest";

const workflowPath = ".github/workflows/generate-client.yml";

function parseWorkflow() {
  return yaml.parse(fs.readFileSync(workflowPath, "utf8"));
}

function runRendererPolicy(overrides: Record<string, string>) {
  const dir = fs.mkdtempSync(join(tmpdir(), "reference-pin-policy-"));
  try {
    const output = join(dir, "github-output");
    fs.writeFileSync(output, "");
    const step = parseWorkflow().jobs.renderer_policy.steps.find(
      ({ id }: { id?: string }) => id === "policy",
    );
    const result = spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_OUTPUT: output,
        REQUESTED_RENDERER: "creative",
        REQUESTED_FOUNDATION: "",
        REQUESTED_POLICY: "renderable-only",
        REQUESTED_PACK: "",
        REQUESTED_VARIANT: "",
        REQUESTED_REFERENCE_DOSSIER_IDS: "",
        REQUESTED_FAST_LANE: "false",
        REUSE_AUTHORED_CANDIDATES: "false",
        PROFILE: "full",
        ...overrides,
      },
    });
    return {
      status: result.status,
      stderr: result.stderr,
      outputs: fs.readFileSync(output, "utf8"),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("workflow reference dossier pin", () => {
  it("exposes a reference_dossier_ids input and output", () => {
    const document = parseWorkflow();
    expect(
      document.on.workflow_dispatch.inputs.reference_dossier_ids,
    ).toMatchObject({
      required: false,
      type: "string",
    });
    expect(document.jobs.renderer_policy.outputs).toMatchObject({
      reference_dossier_ids:
        "${{ steps.policy.outputs.reference_dossier_ids }}",
    });
    expect(document.jobs.generate.env.REFERENCE_DOSSIER_IDS).toBe(
      "${{ needs.renderer_policy.outputs.reference_dossier_ids }}",
    );
    expect(document.jobs.focused_test.needs).toEqual([
      "profile_policy",
      "renderer_policy",
    ]);
    expect(document.jobs.focused_test.with.reference_dossier_ids).toBe(
      "${{ needs.renderer_policy.outputs.reference_dossier_ids }}",
    );
  });

  it("normalizes comma-separated pins and exports them", () => {
    const result = runRendererPolicy({
      REQUESTED_REFERENCE_DOSSIER_IDS:
        "web-architecture-indie-interiors, lapa-mesh-architects-editorial",
    });

    expect(result.status).toBe(0);
    expect(result.outputs).toContain(
      "reference_dossier_ids=web-architecture-indie-interiors,lapa-mesh-architects-editorial\n",
    );
  });

  it("allows one pin with the fast lane", () => {
    const result = runRendererPolicy({
      REQUESTED_FAST_LANE: "true",
      REQUESTED_REFERENCE_DOSSIER_IDS: "web-architecture-indie-interiors",
    });

    expect(result.status).toBe(0);
    expect(result.outputs).toContain(
      "reference_dossier_ids=web-architecture-indie-interiors\n",
    );
  });

  it.each([
    [
      "more than three IDs",
      {
        REQUESTED_REFERENCE_DOSSIER_IDS:
          "web-architecture-indie-interiors,lapa-mesh-architects-editorial,web-architecture-simpson-studio,lapa-groth-hospitality-studio",
      },
      /At most three/u,
    ],
    [
      "duplicate IDs",
      {
        REQUESTED_REFERENCE_DOSSIER_IDS:
          "web-architecture-indie-interiors,web-architecture-indie-interiors",
      },
      /must be unique/u,
    ],
    [
      "malformed IDs",
      { REQUESTED_REFERENCE_DOSSIER_IDS: "web architecture" },
      /lowercase dossier slugs/u,
    ],
    [
      "a trailing comma",
      { REQUESTED_REFERENCE_DOSSIER_IDS: "web-architecture-indie-interiors," },
      /contains an empty ID/u,
    ],
    [
      "an embedded newline",
      {
        REQUESTED_REFERENCE_DOSSIER_IDS:
          "web-architecture-indie-interiors\nlapa-mesh-architects-editorial",
      },
      /must be a single line/u,
    ],
    [
      "an option-like ID",
      {
        REQUESTED_REFERENCE_DOSSIER_IDS:
          '--eval=process.stdout.write("marker")',
      },
      /lowercase dossier slugs/u,
    ],
    [
      "fast lane with multiple pins",
      {
        REQUESTED_FAST_LANE: "true",
        REQUESTED_REFERENCE_DOSSIER_IDS:
          "web-architecture-indie-interiors,lapa-mesh-architects-editorial",
      },
      /fast_lane supports at most one pinned reference dossier/u,
    ],
    [
      "a non-creative renderer",
      {
        REQUESTED_RENDERER: "pack",
        REQUESTED_PACK: "kinetic-poster",
        REQUESTED_REFERENCE_DOSSIER_IDS: "web-architecture-indie-interiors",
      },
      /only apply to the creative renderer/u,
    ],
    [
      "an unsupported profile",
      {
        PROFILE: "seo-only",
        REQUESTED_REFERENCE_DOSSIER_IDS: "web-architecture-indie-interiors",
      },
      /not supported for the seo-only profile/u,
    ],
    [
      "candidate reuse",
      {
        REUSE_AUTHORED_CANDIDATES: "true",
        REQUESTED_REFERENCE_DOSSIER_IDS: "web-architecture-indie-interiors",
      },
      /cannot be combined with reuse_authored_candidates/u,
    ],
  ])("rejects %s", (_name, overrides, message) => {
    const result = runRendererPolicy(overrides);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(message);
  });

  it("passes the pins to the inspiration pack compiler", () => {
    const document = parseWorkflow();
    const reserve = document.jobs.generate.steps.find(
      ({ name }: { name?: string }) => name === "Reserve inspiration routes",
    );
    expect(reserve.run).toContain(
      'PIN_ARGS=(--reference-dossier-ids "$REFERENCE_DOSSIER_IDS")',
    );
    expect(reserve.run).toContain('"${PIN_ARGS[@]}"');
  });

  it.each([
    ["", "1"],
    ["web-architecture-indie-interiors", "1"],
    ["web-architecture-indie-interiors,lapa-mesh-architects-editorial", "2"],
    ["web-architecture-indie-interiors,lapa-mesh-architects-editorial,web-architecture-simpson-studio", "3"],
  ])("authors enough full-profile candidates for pins %j", (pins, expected) => {
    const policy = runRendererPolicy({ REQUESTED_REFERENCE_DOSSIER_IDS: pins });
    expect(policy.status).toBe(0);
    const candidateCount =
      policy.outputs.match(/^authoring_candidate_count=(.*)$/mu)?.[1];
    expect(candidateCount).toBe(expected);

    const step = parseWorkflow().jobs.generate.steps.find(
      ({ id }: { id?: string }) => id === "authoring",
    );
    const result = spawnSync(
      "bash",
      ["-eo", "pipefail", "-c", `npm() { printf '%s\\n' "$@"; }\n${step.run}`],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          REUSE_AUTHORED_CANDIDATES: "false",
          AUTHORING_CANDIDATE_COUNT: candidateCount!,
        },
      },
    );
    expect(result.status, result.stderr).toBe(0);
    const args = result.stdout.trim().split("\n");
    expect(args[args.indexOf("--candidate-count") + 1]).toBe(expected);

    const reserve = parseWorkflow().jobs.generate.steps.find(
      ({ id }: { id?: string }) => id === "inspiration",
    );
    // Capture the real Reserve step's compiler arguments without creating a
    // worktree, writing reservation history, or calling any provider.
    const reserved = spawnSync(
      "bash",
      [
        "-eo",
        "pipefail",
        "-c",
        `git() { :; }\nnode() { printf '%s\\n' "$@"; exit 73; }\n${reserve.run}`,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          GENERATION_RENDERER: "creative",
          REFERENCE_DOSSIER_IDS: pins,
          AUTHORING_CANDIDATE_COUNT: candidateCount!,
        },
      },
    );
    expect(reserved.status, reserved.stderr).toBe(73);
    const compilerArgs = reserved.stdout.trim().split("\n");
    expect(compilerArgs[compilerArgs.indexOf("--candidate-count") + 1]).toBe(expected);
  });

  it("passes the pins through the focused generation profile", () => {
    const focused = yaml.parse(
      fs.readFileSync(".github/workflows/test-generation.yml", "utf8"),
    );
    expect(focused.on.workflow_call.inputs.reference_dossier_ids).toMatchObject(
      {
        required: false,
        default: "",
        type: "string",
      },
    );
    const runStep = focused.jobs.focused.steps.find(
      ({ name }: { name?: string }) => name === "Run focused profile",
    );
    expect(runStep.env.REFERENCE_DOSSIER_IDS).toBe(
      "${{ inputs.reference_dossier_ids }}",
    );
    expect(fs.readFileSync("scripts/run-pipeline-test.mjs", "utf8")).toContain(
      '["--reference-dossier-ids", process.env.REFERENCE_DOSSIER_IDS]',
    );
  });
});
