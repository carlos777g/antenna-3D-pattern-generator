# Patent Dual-Image Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users run patent reconstruction directly from separate XY and XZ datasheet images.

**Architecture:** Add an explicit dual-image patent request through Node and the existing Python stdin protocol. Python reuses the single-image extractor for each named plane, combines the two extracted cuts, and calls the existing patent reconstruction. The client adds a method-aware image form while preserving the revolution and prepared-JSON workflows.

**Tech Stack:** React, TypeScript, Express, Multer, Python 3, NumPy, OpenCV, pytest, Vitest, pnpm.

**Spec:** `docs/superpowers/specs/2026-11-24-patent-dual-image-design.md`

## Global Constraints

- The inputs are separate images from the same antenna: one XY horizontal cut and one XZ vertical cut; roles are explicit and never inferred.
- Both cuts share provider, antenna type, polarization, and angular resolution; front angles are independent, default to 0, and must be finite in `[0, 360)`.
- Keep the existing single-image revolution route and prepared-JSON workflow backward compatible.
- Patent sessions use top-level `plane: "XZ"` and exactly XY+XZ views; do not add XY+YZ rotation or change the patent equations.
- Node temporary files are request-scoped and cleaned on success and failure; persist no partial session.
- Use strict TypeScript, pnpm only, and no `any` to escape contract types.
- Preserve one JSON file per saved session; do not add a shared mutable session index.

## Review Focus

- A request missing either image or carrying an unsupported MIME type is rejected before Python starts — Task 2 test: `rejects missing or unsupported patent image uploads`.
- Both uploads have the same client filename or unusual path-like filename; role-specific server temporary paths and Python extraction outputs remain distinct — Task 2/Task 1 test: `stores patent uploads under distinct role-specific names`.
- An upload declares an allowed image MIME but its bytes cannot be decoded; return a role-specific extraction error and leave no partial session or request files — Task 1 test: `labels undecodable XY/XZ image failures by cut role`.
- One extraction fails after the other succeeds; return a role-specific error and leave no partial session or request files — Task 1/Task 2 tests: `labels extraction failures by cut role` and `cleans temporary files when Python fails`.
- Two concurrent patent requests cannot overwrite each other's images or extraction outputs — Task 2 test: `isolates concurrent patent upload directories`.
- A valid image MIME has a different filename extension (e.g. JPEG named `.png`); the server-generated path keeps a loader-compatible extension derived from the validated MIME — Task 2 test: `uses MIME-derived extensions for patent uploads`.

---

### Task 1: Add two-image patent dispatch to Python

**Files:**
- Modify: `python/reconstruction-service/protocol.py`
- Test: `python/reconstruction-service/tests/test_protocol.py`
- Modify: `python/reconstruction-service/README.md`

**Interfaces:**
- Consumes: `AntennaCuts`, `reconstruct_patent`, `build_reconstruction_payload`, and `process_single_image`.
- Produces: `process_request` accepts a patent request with `xyImagePath`, `xzImagePath`, `provider`, `plane: "XZ"`, `reconstructionMethod: "patent"`, `horizontalFrontAngleDeg`, `verticalFrontAngleDeg`, and optional shared metadata, `angularStepDeg`, and `outputDir`.
- Each extraction is called as `process_single_image(image_path=..., manufacturer=provider, plane="XY" | "XZ", ...)`. The resulting cuts are assembled as XY then XZ, each with its requested `frontAngleDeg`, top-level `plane: "XZ"`, then passed to the existing patent reconstruct/writer flow.

- [ ] **Step 1: Write failing protocol tests** for two explicit extraction calls with distinct role planes and front-angle propagation, valid patent result payload, and the existing prepared-session patent path remaining unchanged.
- [ ] **Step 2: Add failing protocol tests** for missing paths, role-specific extraction failure, invalid image bytes that cannot be decoded, and distinct output stems for XY/XZ even when the original image names match.
- [ ] **Step 3: Run the targeted Python protocol tests** and confirm failures are due to unsupported image-path patent dispatch.

Run: `python -m pytest python/reconstruction-service/tests/test_protocol.py -q`

Expected: new dual-image cases fail; existing protocol tests pass.

- [ ] **Step 4: Extend `process_request`** to validate the dual-image patent request, call `process_single_image` exactly once per role, load each extracted session JSON, add per-view front angles, and dispatch the combined session to `reconstruct_patent`.
- [ ] **Step 5: Wrap extraction errors** with the failing role (`XY` or `XZ`) as `ProtocolError`; do not return a partial combined session.
- [ ] **Step 6: Document the Python stdin patent image request** in `python/reconstruction-service/README.md`.
- [ ] **Step 7: Run targeted and full Python tests**.

Run: `python -m pytest python/reconstruction-service/tests/test_protocol.py -q && python -m pytest python/reconstruction-service/tests -q`

Expected: all protocol and service tests pass, with only existing strict xfails.

- [ ] **Step 8: Commit** Python protocol dispatch and documentation.

### Task 2: Add typed server request and patent upload route

**Files:**
- Modify: `packages/server/src/types.ts`
- Create: `packages/server/src/routes/patentReconstruction.ts`
- Modify: `packages/server/src/app.ts`
- Modify: `packages/server/src/services/pythonRunner.ts`
- Test: `packages/server/tests/patentReconstructionRoute.test.ts`
- Modify: `packages/server/tests/pythonRunner.test.ts`
- Modify: `packages/server/tests/pythonRequestTypes.test.ts`

**Interfaces:**
- Consumes: Task 1's exact Python stdin fields and role-specific extraction behavior.
- Produces: `POST /api/reconstruction/patent` with multipart fields `xyImage`, `xzImage`, `provider`, optional `antennaType`/`polarization`, `angularStepDeg`, `horizontalFrontAngleDeg`, and `verticalFrontAngleDeg`.
- Adds a `PythonRequest` patent image variant with `plane: "XZ"`, `reconstructionMethod: "patent"`, `xyImagePath`, `xzImagePath`, and required provider; retain existing revolution-image and extracted-session variants.
- When Python exits nonzero with the established `{ "error": { "message": ... } }` stdout envelope, `runPythonRequest` preserves that detail in `PythonProcessError`, so the API can surface the failing cut role instead of only an exit code.
- Temporary paths use the server-generated stems `xy-input` and `xz-input`, with extension derived from validated image MIME (`image/png` → `.png`, `image/jpeg` → `.jpg`, `image/webp` → `.webp`, `image/gif` → `.gif`).

- [ ] **Step 1: Write failing route tests** for valid XY/XZ uploads, exact Python request fields, successful patent response/session persistence, and MIME-derived role-specific temp paths.
- [ ] **Step 2: Write failing route tests** for a missing role, unsupported MIME, per-file size overflow, invalid front angles/angular step/provider, Python failure cleanup, and concurrent request isolation.
- [ ] **Step 3: Write a failing Python runner test** proving that a structured Python error message on stdout is preserved when the child exits nonzero.
- [ ] **Step 4: Add a compile-time request type assertion** that accepts patent image paths only with `plane: "XZ"`, while existing revolution variants still typecheck.
- [ ] **Step 5: Run the targeted route and runner tests** to observe the missing route and runner behavior.

Run: `pnpm --filter server exec vitest run tests/patentReconstructionRoute.test.ts tests/pythonRunner.test.ts`

Expected: route tests fail because the endpoint is absent; the runner error-detail test fails because structured stdout detail is discarded.

- [ ] **Step 6: Run server typecheck** and confirm the compile-time patent-plane assertion fails while the current request union permits YZ.

Run: `pnpm --filter server typecheck`

Expected: typecheck fails at the `@ts-expect-error` assertion because YZ is currently accepted for patent requests.

- [ ] **Step 7: Implement the patent multipart route** with two-file Multer field handling, the existing MIME allow-list and configured per-file size limit, finite `[0, 360)` angle validation, supported angular-step validation, and required-provider validation. Unknown provider configuration is surfaced as a controlled Python processing error.
- [ ] **Step 8: Write both files into the request's unique temporary directory** using MIME-derived canonical names; forward the typed request to Python.
- [ ] **Step 9: Update `runPythonRequest`** to extract a valid structured error message from nonzero stdout, retaining stderr/exit-code fallback for existing failures.
- [ ] **Step 10: Validate and persist only successful complete responses**, and ensure all temporary files are removed on every exit path. Register the route without changing `/api/reconstruction` or `/api/reconstruction/from-json` behavior.
- [ ] **Step 11: Run server tests and typecheck**.

Run: `pnpm --filter server test && pnpm --filter server typecheck`

Expected: all server tests pass, including upload validation, forwarding, persistence, and cleanup.

- [ ] **Step 12: Commit** server upload route and request types.

### Task 3: Add method-aware dual-image controls to the client

**Files:**
- Modify: `packages/client/src/components/ReconstructionForm.tsx`
- Modify: `packages/client/src/App.tsx`
- Modify: `packages/client/src/core/reconstructionService.ts`
- Modify: `packages/client/tests/ReconstructionForm.test.tsx`
- Modify: `packages/client/tests/reconstructionService.test.ts`

**Interfaces:**
- Consumes: Task 2's route and multipart field names.
- Produces: a discriminated image reconstruction input: revolution keeps one image and `plane: "XZ" | "YZ"`; patent carries `xyImage`, `xzImage`, two finite front angles, shared metadata/provider, and supported angular step.
- `submitReconstruction` routes revolution to `/api/reconstruction` unchanged and patent to `/api/reconstruction/patent` with `xyImage`/`xzImage` multipart keys.

- [ ] **Step 1: Write failing form tests** for default revolution selection and unchanged one-image submission, patent-only XY/XZ inputs, independent 0-degree angle defaults, selected files/angles emitted with shared metadata, and required-file/invalid-angle validation.
- [ ] **Step 2: Run** `pnpm --filter client exec vitest run tests/ReconstructionForm.test.tsx` and confirm the new patent-input tests fail.
- [ ] **Step 3: Add method-aware form state** and conditionally render the two role-labeled file inputs and independent finite `[0, 360)` angles for patent; preserve revolution controls.
- [ ] **Step 4: Write failing service tests** asserting patent form fields and endpoint, and proving revolution still sends one `image` field to the original endpoint.
- [ ] **Step 5: Implement the discriminated input and multipart serialization** in `reconstructionService.ts`; pass the typed input through `App.tsx` without `any`.
- [ ] **Step 6: Run the complete client suite, lint, and typecheck**.

Run: `pnpm --filter client test && pnpm --filter client lint && pnpm --filter client typecheck`

Expected: all client tests pass; ESLint and both TypeScript projects exit successfully.

- [ ] **Step 7: Commit** client controls and request serialization.

### Task 4: Cross-module verification and docs

**Files:**
- Modify: `packages/client/README.md`
- Modify: `packages/server/README.md`
- Modify: `docs/data-schema.md` only if implementation reveals a session-contract change; do not change the schema otherwise.

**Interfaces:**
- Consumes: Task 1 Python protocol, Task 2 route, and Task 3 client submission interfaces.
- Produces: user-facing instructions for direct two-image patent reconstruction, role assignment, and retained revolution/JSON flows.

- [ ] **Step 1: Update the client/API usage documentation** with the XY/XZ role mapping, shared provider/settings, per-view front angles, and route enablement requirements.
- [ ] **Step 2: Review branch changes** against the approved design; verify no dependencies, Dockerfiles, JSON schema, revolution behavior, or unrelated extraction algorithms changed.
- [ ] **Step 3: Run all module verification commands**.

Run: `python -m pytest python/reconstruction-service/tests -q && pnpm --filter schema test && pnpm --filter schema typecheck && pnpm --filter server test && pnpm --filter server typecheck && pnpm --filter client test && pnpm --filter client lint && pnpm --filter client typecheck && git diff --check`

Expected: Python tests pass with only existing strict xfails; schema, server, and client tests/typechecks/lint pass; diff check is clean.

- [ ] **Step 4: Commit** final documentation adjustments separately.
