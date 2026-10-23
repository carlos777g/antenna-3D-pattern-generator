# Revolution Reconstruction and HTTP Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Submit a datasheet image and metadata from React, run extraction and
revolution reconstruction through Node and Python, persist the resulting
session, and render its `pattern3d` with Three.js.

**Architecture:** Node/Express is the only public HTTP server and invokes the
Python CLI with `child_process.spawn`. Python keeps its current CLI and gains
an additive JSON-over-stdin/stdout mode; it owns extraction and 2D-to-3D
mathematics. The client owns only input state, contract validation, and
Three.js rendering.

**Tech Stack:** Python 3, pytest, NumPy, Node.js, Express, TypeScript strict
mode, Vitest, React, Three.js, pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-10-22-revolution-http-integration-design.md`

## Global Constraints

- `docs/data-schema.md` is the source of truth for the session and `pattern3d` contract.
- `revolution` accepts exactly one vertical view: `XZ` or `YZ`; `XY` is rejected.
- Reconstruction arithmetic uses linear power gain internally; dB values are converted only at boundaries.
- The revolution result is a 181 x 360 row-major grid with constant pole rows, finite values, and a 0 dB maximum.
- The front and back vertical profiles are averaged in linear gain, never in dB.
- Python keeps the existing CLI; `--request-stdin` is an additive machine-readable mode.
- Node starts Python with `spawn`, never a shell command string, and enforces upload, output, and timeout limits.
- Session storage is one JSON file per UUID; no shared mutable session index is introduced.
- `packages/client` and `packages/server` remain strict TypeScript packages; no new JavaScript source is added there.
- Three.js receives `pattern3d`; Python does not emit persisted `x`, `y`, or `z` vertices.
- Every new module has automated tests with real assertions.

## Review Focus

- A vertical input whose front/back profiles differ: the result remains axial and reports the maximum disagreement — covered by `test_revolution_reports_front_back_disagreement`.
- A horizontal `XY` input: reconstruction rejects it without fabricating elevation — covered by `test_revolution_rejects_xy_view`.
- A Python process that writes logs to stderr while returning JSON: Node parses stdout only — covered by `pythonRunner` protocol tests.
- A Python timeout or malformed stdout: Node terminates/fails safely and does not persist a partial session — covered by server route tests.
- A client receives a valid session without `pattern3d`: it shows a controlled error instead of rendering stale data — covered by API/client state tests.

---

### Task 1: Align the shared contract with reconstruction diagnostics

**Files:**
- Modify: `docs/data-schema.md`
- Modify: `packages/schema/src/contract.ts`
- Test: `packages/schema/tests/contract.test.ts` or the existing schema test file

**Interfaces:**
- Add an optional `diagnostics` object to `SessionDocument` with
  `frontBackDifferenceDb: number | null`.
- Keep `ReconstructionMethod` as `"revolution" | "patent"`; the first HTTP
  implementation accepts only `"revolution"`.
- Preserve existing `Pattern3d` validation behavior.

- [ ] **Step 1: Write failing contract tests** for a revolution session with a
  diagnostic and for an absent diagnostic.
- [ ] **Step 2: Run** `pnpm --filter schema test`; expect the new type/fixture
  assertions to fail before implementation.
- [ ] **Step 3: Update** the documentation and TypeScript interfaces without
  weakening existing validation.
- [ ] **Step 4: Run** `pnpm --filter schema test && pnpm --filter schema typecheck`;
  expect all tests and type checks to pass.
- [ ] **Step 5: Commit** with `feat(schema): add reconstruction diagnostics contract`.

### Task 2: Implement the pure revolution algorithm

**Files:**
- Create: `python/reconstruction-service/reconstruction/__init__.py`
- Create: `python/reconstruction-service/reconstruction/common.py`
- Create: `python/reconstruction-service/reconstruction/revolution.py`
- Create: `python/reconstruction-service/tests/test_revolution.py`

**Interfaces:**
- `reconstruction.common.db_to_linear(magnitude_db: float) -> float`
- `reconstruction.common.linear_to_db(gain: float, floor_db: float) -> float`
- `reconstruction.revolution.reconstruct_revolution(session: dict, floor_db: float = -60.0) -> dict`
- `reconstruct_revolution` returns internal snake_case reconstruction data with
  the 181 x 360 magnitude grid and `front_back_difference_db`; it does not
  create the camelCase contract boundary.

- [ ] **Step 1: Write failing tests** for isotropic data, a known axial profile,
  front/back linear averaging, `XZ` and `YZ`, `XY` rejection, output shape,
  constant poles, finite values, and maximum `0.0 dB`.
- [ ] **Step 2: Run** `python -m pytest python/reconstruction-service/tests/test_revolution.py -q`;
  expect failure because the reconstruction package does not exist.
- [ ] **Step 3: Implement** the pure helpers and revolution function. Map the
  360-degree vertical sample loop to the two profiles defined in the approved
  design, average corresponding linear gains, replicate the symmetric profile
  over all 360 azimuth columns, normalize the complete grid, and return only
  internal snake_case data. Keep camelCase conversion in `result_writer.py`.
- [ ] **Step 4: Run** the focused tests and then
  `python -m pytest python/reconstruction-service/tests -q`;
  expect all tests to pass.
- [ ] **Step 5: Commit** with `feat(reconstruction): implement axial revolution`.

### Task 3: Add the Python request protocol while preserving the CLI

**Files:**
- Modify: `python/reconstruction-service/main.py`
- Modify: `python/reconstruction-service/pipeline.py`
- Modify: `python/reconstruction-service/modules/result_writer.py`
- Create: `python/reconstruction-service/protocol.py`
- Test: `python/reconstruction-service/tests/test_protocol.py`

**Interfaces:**
- `protocol.read_request(stream: TextIO) -> dict`
- `protocol.write_response(stream: TextIO, payload: dict) -> None`
- `protocol.process_request(request: dict) -> dict`
- `main.py --request-stdin` calls `process_request` and writes one JSON response.
- `modules.result_writer.build_reconstruction_payload(extracted: dict, reconstruction: dict) -> dict`
  adds `schemaVersion`, `pattern3d`, `diagnostics.frontBackDifferenceDb`, and
  the requested `reconstructionMethod` at the single camelCase boundary.

- [ ] **Step 1: Write failing tests** for valid stdin JSON, missing metadata,
  unsupported `XY` revolution input, structured errors, and preservation of
  the existing CLI parser behavior.
- [ ] **Step 2: Run** `python -m pytest python/reconstruction-service/tests/test_protocol.py -q`;
  expect failure because the protocol entry points do not exist.
- [ ] **Step 3: Implement** the protocol as a thin boundary. Reuse the existing
  extraction pipeline, pass the extracted session to `reconstruct_revolution`,
  and hand its internal result to `build_reconstruction_payload`; keep logs on
  stderr and never print logs to stdout. Add `schemaVersion: 1` to every
  contract session emitted by the writer.
- [ ] **Step 4: Run** the focused protocol tests and the full Python suite.
- [ ] **Step 5: Manually verify** both existing CLI forms and
  `printf '%s\n' '<request-json>' | python main.py --request-stdin`.
- [ ] **Step 6: Commit** with `feat(reconstruction): add JSON stdin protocol`.

### Task 4: Scaffold the strict TypeScript Express server

**Files:**
- Create: `packages/server/package.json`
- Create: `packages/server/tsconfig.json`
- Create: `packages/server/src/app.ts`
- Create: `packages/server/src/types.ts`
- Create: `packages/server/tests/app.test.ts`
- Modify: `pnpm-workspace.yaml` only if package discovery requires it

**Interfaces:**
- `createApp(options: AppOptions): Express`
- `AppOptions` contains explicit `pythonExecutable`, `pythonEntryPoint`,
  `sessionsDirectory`, `temporaryDirectory`, and process limits.
- `POST /api/reconstruction` and `GET /api/sessions/:id` are the public routes.

- [ ] **Step 1: Add server package metadata** with Express, multipart parsing,
  TypeScript, and Vitest dependencies using pnpm only.
- [ ] **Step 2: Write failing app tests** for health/startup, invalid metadata,
  unsupported method/plane, and safe session ID lookup.
- [ ] **Step 3: Implement** `createApp` with strict request types and no
  module-level mutable session index.
- [ ] **Step 4: Run** `pnpm install`, `pnpm --filter server test`, and
  `pnpm --filter server typecheck`; expect all to pass.
- [ ] **Step 5: Commit** with `feat(server): scaffold reconstruction API`.

### Task 5: Implement the bounded Python runner and session persistence

**Files:**
- Create: `packages/server/src/services/pythonRunner.ts`
- Create: `packages/server/src/services/sessionStore.ts`
- Modify: `packages/server/src/types.ts`
- Test: `packages/server/tests/pythonRunner.test.ts`
- Test: `packages/server/tests/sessionStore.test.ts`

**Interfaces:**
- `runPythonRequest(request: PythonRequest, options: PythonRunnerOptions): Promise<SessionDocument>`
- `saveSession(directory: string, id: string, document: SessionDocument): Promise<void>`
- `loadSession(directory: string, id: string): Promise<SessionDocument | null>`

- [ ] **Step 1: Write failing runner tests** using a temporary fake Python
  executable for success, stderr logging, malformed stdout, non-zero exit, and
  timeout; assert no shell command is used.
- [ ] **Step 2: Write failing session-store tests** for UUID filename handling,
  missing sessions, path traversal rejection, and atomic JSON writes.
- [ ] **Step 3: Implement** `spawn` with stdin JSON, stdout buffering limit,
  stderr capture, timeout termination, and typed error classes.
- [ ] **Step 4: Implement** session storage with `path.resolve`, UUID validation,
  and one JSON file per session.
- [ ] **Step 5: Run** the focused server tests and strict typecheck.
- [ ] **Step 6: Commit** with `feat(server): run Python reconstruction and persist sessions`.

### Task 6: Complete the reconstruction routes and API integration tests

**Files:**
- Create: `packages/server/src/routes/reconstruction.ts`
- Modify: `packages/server/src/app.ts`
- Test: `packages/server/tests/reconstructionRoute.test.ts`
- Modify: `packages/server/README.md`

**Interfaces:**
- Multipart fields: `image`, `provider`, `antennaType`, `polarization`,
  `plane`, and `reconstructionMethod`.
- Success response: HTTP 201 with the persisted `SessionDocument`.
- Validation errors: HTTP 400/422; Python failures: HTTP 502/504.

- [ ] **Step 1: Write failing route tests** for a valid multipart request,
  missing image, invalid fields, Python failure, cleanup, and successful
  `GET /api/sessions/:id`.
- [ ] **Step 2: Implement** temporary upload handling with a size limit, UUID
  session creation, Python invocation, shared schema validation, persistence,
  cleanup in `finally`, and response mapping.
- [ ] **Step 3: Run** all server tests and typecheck.
- [ ] **Step 4: Update** server usage documentation with pnpm commands and the
  Python executable configuration.
- [ ] **Step 5: Commit** with `feat(server): expose reconstruction endpoints`.

### Task 7: Replace the client fixture flow with typed HTTP input

**Files:**
- Create: `packages/client/src/core/reconstructionService.ts`
- Create: `packages/client/src/components/ReconstructionForm.tsx`
- Modify: `packages/client/src/App.tsx`
- Modify: `packages/client/src/core/patternService.ts`
- Modify: `packages/client/src/components/ControlPanel.tsx`
- Tests: `packages/client/tests/reconstructionService.test.ts`
- Tests: `packages/client/tests/ReconstructionForm.test.tsx`

**Interfaces:**
- `submitReconstruction(input: ReconstructionInput): Promise<SessionDocument>`
- `ReconstructionInput` contains `File`, provider, antenna type, polarization,
  plane, and `reconstructionMethod: "revolution"`.
- `loadPattern3d` remains available for fixture-based development tests, but
  production `App` loads `SessionDocument` from the API.

- [ ] **Step 1: Write failing API-client tests** for multipart field names,
  successful session parsing, HTTP errors, and malformed `pattern3d` rejection.
- [ ] **Step 2: Implement** the typed fetch client using `FormData`; do not set
  the multipart Content-Type manually.
- [ ] **Step 3: Write failing form tests** for required image/plane fields,
  submission state, error display, and successful callback.
- [ ] **Step 4: Implement** the form and connect it to `App`, preserving the
  existing fixture path only as an explicitly testable development fallback.
- [ ] **Step 5: Run** `pnpm --filter client test`, `pnpm --filter client lint`,
  and `pnpm --filter client typecheck`.
- [ ] **Step 6: Commit** with `feat(client): submit reconstruction requests`.

### Task 8: End-to-end verification and documentation

**Files:**
- Modify: `README.md`
- Modify: `packages/server/README.md`
- Modify: `python/reconstruction-service/README.md`
- Modify: `docs/data-schema.md` if final response fields differ from the spec
- Create: `packages/server/.env.example` only if runtime configuration needs it

- [ ] **Step 1: Run** the complete Python, schema, server, and client test
  suites plus all strict type checks.
- [ ] **Step 2: Start** Node and the Vite client with the documented pnpm
  commands and submit a calibrated vertical datasheet manually.
- [ ] **Step 3: Verify** the returned session file, `pattern3d` dimensions,
  constant poles, axial warning, and interactive Three.js rendering.
- [ ] **Step 4: Document** local setup, Python executable configuration,
  endpoint usage, and the revolution limitation.
- [ ] **Step 5: Commit** with `docs: document the reconstruction HTTP flow`.
