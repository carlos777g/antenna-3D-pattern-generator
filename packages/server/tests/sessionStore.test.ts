import { readFile, readdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SessionDocument } from "schema";
import { loadSession, saveSession } from "../src/services/sessionStore.js";

const session: SessionDocument = {
  schemaVersion: 1,
  sourceType: "image",
  plane: "XZ",
  metadata: { provider: "test", antennaType: null, polarization: null },
  reconstructionMethod: "revolution",
  views: [],
  computed: { directivityDb: null, efficiency: null },
};

describe("sessionStore", () => {
  it("writes and reads one UUID-named JSON file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "antenna-sessions-"));
    const id = "123e4567-e89b-12d3-a456-426614174000";

    await saveSession(directory, id, session);

    await expect(loadSession(directory, id)).resolves.toEqual(session);
    await expect(readdir(directory)).resolves.toEqual([`${id}.json`]);
    await expect(readFile(join(directory, `${id}.json`), "utf8")).resolves.toContain(
      '"schemaVersion": 1',
    );
  });

  it("returns null for a missing UUID", async () => {
    const directory = await mkdtemp(join(tmpdir(), "antenna-sessions-"));

    await expect(
      loadSession(directory, "123e4567-e89b-12d3-a456-426614174000"),
    ).resolves.toBeNull();
  });

  it("rejects traversal and non-UUID session ids", async () => {
    const directory = await mkdtemp(join(tmpdir(), "antenna-sessions-"));

    await expect(saveSession(directory, "../escape", session)).rejects.toThrow(
      /invalid session id/,
    );
    await expect(loadSession(directory, "not-a-uuid")).rejects.toThrow(
      /invalid session id/,
    );
  });
});
