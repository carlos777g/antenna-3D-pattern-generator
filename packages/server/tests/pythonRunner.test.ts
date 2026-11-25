import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SessionDocument } from "schema";
import {
  PythonProcessError,
  PythonTimeoutError,
  runPythonRequest,
} from "../src/services/pythonRunner.js";

const response: SessionDocument = {
  schemaVersion: 1,
  sourceType: "image",
  plane: "XZ",
  metadata: { provider: "test", antennaType: null, polarization: null },
  reconstructionMethod: "revolution",
  views: [],
  computed: { directivityDb: null, efficiency: null },
};

async function fakePython(): Promise<{ entryPoint: string; cwd: string }> {
  const cwd = await mkdtemp(join(tmpdir(), "antenna-python-"));
  const entryPoint = join(cwd, "fake.py");
  await writeFile(
    entryPoint,
    `import json, sys, time
request = json.load(sys.stdin)
if request.get("mode") == "stderr":
    print("diagnostic log", file=sys.stderr)
if request.get("mode") == "malformed":
    print("not json")
elif request.get("mode") == "failure":
    print("failed", file=sys.stderr)
    raise SystemExit(7)
elif request.get("mode") == "structured-failure":
    print(json.dumps({"error": {"message": "XZ extraction failed: unreadable image"}}))
    raise SystemExit(2)
elif request.get("mode") == "timeout":
    time.sleep(2)
elif request.get("mode") == "large-stdout":
    print(" " * (9 * 1024 * 1024), end="")
    print(json.dumps(json.loads('''${JSON.stringify(response)}''')))
else:
    print(json.dumps(json.loads('''${JSON.stringify(response)}''')))
`,
    "utf8",
  );
  await chmod(entryPoint, 0o644);
  return { entryPoint, cwd };
}

function options(entryPoint: string, cwd: string) {
  return {
    pythonExecutable: "python",
    pythonEntryPoint: entryPoint,
    timeoutMs: 500,
    maxOutputBytes: 1024 * 1024,
    cwd,
  };
}

function request(mode: string) {
  return {
    imagePath: "input.png",
    provider: "test",
    plane: "XZ" as const,
    reconstructionMethod: "revolution" as const,
    angularStepDeg: 1 as const,
    mode,
  };
}

describe("runPythonRequest", () => {
  it("returns JSON while keeping stderr diagnostics separate", async () => {
    const fake = await fakePython();

    await expect(
      runPythonRequest(request("stderr"), options(fake.entryPoint, fake.cwd)),
    ).resolves.toMatchObject({ schemaVersion: 1, reconstructionMethod: "revolution" });
  });

  it("accepts a response larger than 8 MiB when the configured limit is 32 MiB", async () => {
    const fake = await fakePython();
    const runnerOptions = {
      ...options(fake.entryPoint, fake.cwd),
      timeoutMs: 10_000,
      maxOutputBytes: 32 * 1024 * 1024,
    };

    await expect(
      runPythonRequest(request("large-stdout"), runnerOptions),
    ).resolves.toMatchObject({ schemaVersion: 1 });
  });

  it("rejects malformed stdout", async () => {
    const fake = await fakePython();

    await expect(
      runPythonRequest(request("malformed"), options(fake.entryPoint, fake.cwd)),
    ).rejects.toThrow(PythonProcessError);
  });

  it("rejects a non-zero Python exit", async () => {
    const fake = await fakePython();

    await expect(
      runPythonRequest(request("failure"), options(fake.entryPoint, fake.cwd)),
    ).rejects.toThrow(/exited with code 7/);
  });

  it("preserves structured Python error details on non-zero exit", async () => {
    const fake = await fakePython();

    await expect(
      runPythonRequest(request("structured-failure"), options(fake.entryPoint, fake.cwd)),
    ).rejects.toThrow("XZ extraction failed: unreadable image");
  });

  it("terminates a timed-out Python process", async () => {
    const fake = await fakePython();

    await expect(
      runPythonRequest(request("timeout"), options(fake.entryPoint, fake.cwd)),
    ).rejects.toThrow(PythonTimeoutError);
  });
});
