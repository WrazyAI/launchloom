import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildInspirationPack } from "../scripts/inspiration-registry.mjs";
import { launchRecordFrom } from "../scripts/launch-history.mjs";

const registry = JSON.parse(
  readFileSync("data/inspiration-registry.json", "utf8"),
);

describe("single-candidate reference rotation", () => {
  it.each(["home-care", "painting"])(
    "rotates the actual authored reference across %s reservations",
    (industry) => {
      const config = {
        businessKind: industry,
        business: { name: "Synthetic rotation test" },
      };
      const launches: ReturnType<typeof launchRecordFrom>[] = [];
      const authored = new Set<string>();
      for (let index = 0; index < 10; index++) {
        const pack = buildInspirationPack(
          {
            industry,
            seed: `synthetic-intake-${index}`,
            authoringCandidateCount: 1,
            recentLaunches: launches,
          },
          registry,
        );
        const firstId = pack.routes[0]?.referenceDossier?.id;
        if (!firstId) throw new Error("First route has no reference dossier");
        const reservation = launchRecordFrom({
          config,
          inspiration: pack,
          stage: "attempt",
          recordKey: `attempt-${index}`,
        });
        expect(pack.routes).toHaveLength(3);
        expect(reservation).toMatchObject({ reservedReferenceIds: [firstId] });
        expect(reservation).not.toHaveProperty("authoredReferenceIds");
        launches.push(reservation);
        authored.add(firstId);
      }

      expect(authored.size).toBeGreaterThanOrEqual(6);
    },
  );

  it("records a single pin and the actual delivered route separately from the shortlist", () => {
    const pinnedId = "web-painting-av";
    const pack = buildInspirationPack(
      {
        industry: "painting",
        seed: "explicit-painting-pin",
        referenceDossierIds: [pinnedId],
        authoringCandidateCount: 1,
      },
      registry,
    );
    const config = {
      businessKind: "painting",
      business: { name: "Synthetic rotation test" },
    };
    const reservation = launchRecordFrom({
      config,
      inspiration: pack,
      stage: "attempt",
    });
    expect(reservation).toMatchObject({ reservedReferenceIds: [pinnedId] });
    expect(reservation.referenceIds).toHaveLength(3);

    const chosen = pack.routes.find((route) => route.referenceDossier?.id === pinnedId);
    if (!chosen) throw new Error("Pinned dossier was not selected");
    const preview = launchRecordFrom({
      config: {
        ...config,
        design: {
          experience: {
            renderer: "creative-candidate",
            packId: "creative",
            fingerprint: "synthetic-preview",
            routeId: chosen.id,
            contractHash: chosen.fingerprint,
          },
        },
      },
      inspiration: pack,
      stage: "preview",
    });
    expect(preview).toMatchObject({ authoredReferenceIds: [pinnedId] });
    expect(preview).not.toHaveProperty("reservedReferenceIds");
  });

  it("does not attribute a delivery to a different contract with the same route ID", () => {
    const preview = launchRecordFrom({
      config: {
        businessKind: "painting",
        business: { name: "Synthetic rotation test" },
        design: {
          experience: {
            renderer: "creative-candidate",
            packId: "creative",
            fingerprint: "synthetic-preview",
            routeId: "route-01",
            contractHash: "original-contract",
          },
        },
      },
      inspiration: {
        routes: [{
          id: "route-01",
          fingerprint: "different-contract",
          referenceDossier: { id: "web-painting-av" },
        }],
      },
      stage: "preview",
    });
    expect(preview).not.toHaveProperty("authoredReferenceIds");
  });
});
