# Configurable Angular Resolution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user choose 1.0°, 0.5°, or 0.2° in the reconstruction form and use that step for both Python image extraction and the emitted Three.js grid.

**Architecture:** Send a typed `angularStepDeg` from the React form through the Node multipart endpoint and JSON child-process protocol. Python allow-lists the step, extracts at that resolution, and returns variable theta/phi axes; existing generic schema validation and GeometryBuilder consume the dimensions. Increase the default Python stdout allowance enough for the largest grid.

**Tech Stack:** React, TypeScript, Express/multer, pnpm, Python, NumPy, pytest, Vitest, Three.js.

**Spec:** `docs/superpowers/specs/2026-11-08-configurable-angular-resolution-design.md`

## Global Constraints

- Supported angular steps are exactly `1.0`, `0.5`, and `0.2` degrees; the initial/default value is `1.0`.
- `thetaDeg` includes 0° and 180°; `phiDeg` covers 0° through `360° - step` without a duplicate seam.
- `pattern3d` is row-major, finite, has constant pole rows, and remains axial for `revolution`.
- Keep reconstruction arithmetic in linear gain; convert to/from dB only at the boundary.
- Reject unsupported resolutions in both Node and Python.
- Keep `Uint32Array` indices and build geometry from the axis dimensions in the received payload.
- Keep the output-size limit configurable and set its default high enough for a 0.2° response.
- Use pnpm for JavaScript packages; Python tests use pytest.

## Review Focus

- Missing resolution from an older API caller must retain 1.0° behavior — pin in Task 3.
- Numeric strings with unsupported, non-finite, or malformed resolution values must be rejected before Python starts — pin in Task 3 and Task 2.
- Python protocol calls must not bypass the resolution allow-list — pin in Task 2.
- A 360° endpoint must not create a duplicated seam column — pin in Task 1.
- A maximum-resolution response must fit the configured output limit and generate bounded, in-range mesh indices — pin in Tasks 3 and 4.

---

### Task 1: Variable-resolution 3D contract

**Files:**
- Modify: `docs/data-schema.md`
- Modify: `packages/schema/src/validatePattern3d.ts`
- Test: `packages/schema/tests/validatePattern3d.test.ts`

**Interfaces:**
- Consumes: `Pattern3d` and `AngularAxis` from `packages/schema/src/contract.ts`.
- Produces: validation that accepts supported variable axes and rejects a duplicated phi seam while preserving existing value-count, finite-value, and pole rules.

- [ ] **Step 1: Write a failing test**

Add tests constructing valid 0.5° and 0.2° grids (respectively 361×720 and 901×1800), with correctly sized finite, constant-pole arrays; assert validation succeeds. Also assert that a phi axis ending at 360° and an axis that does not cover exactly one revolution are rejected with `Pattern3dError` code `AXIS_INVALID`.

- [ ] **Step 2: Run the focused schema test and verify the seam case fails**

Run: `pnpm --filter schema exec vitest run tests/validatePattern3d.test.ts`
Expected: the duplicated-seam assertion fails because the current validator accepts that axis.

- [ ] **Step 3: Implement the axis checks and document the variable grid**

Update `validatePattern3d` to enforce theta starts at 0° and ends at 180°, phi starts at 0°, phi's sampled range does not include 360°, and `phiDeg.count * phiDeg.stepDeg === 360` within a small floating-point tolerance; retain generic step support. Update `docs/data-schema.md` with the three grid sizes: 181×360, 361×720, and 901×1800.

- [ ] **Step 4: Run the focused schema tests**

Run: `pnpm --filter schema exec vitest run tests/validatePattern3d.test.ts`
Expected: all tests pass, including variable-step acceptance and seam rejection.

### Task 2: Python request, extraction, and reconstruction

**Files:**
- Modify: `python/reconstruction-service/protocol.py`
- Modify: `python/reconstruction-service/pipeline.py`
- Modify: `python/reconstruction-service/reconstruction/revolution.py`
- Modify: `python/reconstruction-service/modules/result_writer.py`
- Test: `python/reconstruction-service/tests/test_protocol.py`
- Test: `python/reconstruction-service/tests/test_revolution.py`
- Test: `python/reconstruction-service/tests/test_pipeline_integration.py`

**Interfaces:**
- Consumes: Python JSON request field `angularStepDeg` (optional; defaults to `1.0`).
- Produces: `process_single_image(..., angular_step_deg: float = 1.0)`, `reconstruct_revolution(session, floor_db=-60.0, angular_step_deg=1.0)` returning `angular_step_deg` with its internal reconstruction arrays, and axis metadata derived from that step in `build_reconstruction_payload`.

- [ ] **Step 1: Write failing protocol and reconstruction tests**

Test that protocol passes 0.5 to extraction and reconstruction, defaults a missing field to 1.0, and rejects unsupported values (including 0, infinity, and 0.3). Test that reconstruction returns `(theta_count, phi_count)` of `(181, 360)`, `(361, 720)`, and `(901, 1800)` for the three supported steps and keeps pole rows constant.

- [ ] **Step 2: Run the focused Python tests and verify expected failures**

Run: `python -m pytest python/reconstruction-service/tests/test_protocol.py python/reconstruction-service/tests/test_revolution.py -q`
Expected: new assertions fail because the protocol ignores the field and reconstruction always emits a 181×360 grid.

- [ ] **Step 3: Implement Python allow-list, propagation, and dynamic axes**

In `protocol.py`, parse `angularStepDeg`, default it to 1.0, and reject booleans, non-numbers, and values outside `(1.0, 0.5, 0.2)` with `ProtocolError`. Pass it to `process_single_image` and `reconstruct_revolution`. Replace the pipeline's fixed extraction global with the explicit `angular_step_deg` parameter. Derive output theta/phi counts from the same step; interpolate input gain at theta grid points and repeat each axial row across the dynamic phi count. Return axis start/stop/step/count metadata to `result_writer`, which emits it in `pattern3d`.

- [ ] **Step 4: Run focused Python tests and one extraction integration test per non-default step**

Run: `python -m pytest python/reconstruction-service/tests/test_protocol.py python/reconstruction-service/tests/test_revolution.py python/reconstruction-service/tests/test_pipeline_integration.py -q`
Expected: all pass; default extraction has 360 view samples at 1.0°, and explicit 0.5°/0.2° requests produce 720/1800 samples, while reconstruction axis metadata matches the chosen step.

### Task 3: Node API forwarding, validation, and stdout budget

**Files:**
- Modify: `packages/server/src/types.ts`
- Modify: `packages/server/src/routes/reconstruction.ts`
- Modify: `packages/server/src/main.ts`
- Test: `packages/server/tests/reconstructionRoute.test.ts`
- Test: `packages/server/tests/pythonRunner.test.ts`

**Interfaces:**
- Consumes: multipart field `angularStepDeg` as a numeric string; Python request property `angularStepDeg: number`.
- Produces: validated 1.0/0.5/0.2 value forwarded to Python; omitted field defaults to 1.0; invalid values return HTTP 400 before the child process is invoked.

- [ ] **Step 1: Write failing route tests**

Extend the Python stub to return axis dimensions based on the received request. Assert that a submitted 0.5 value reaches the stub and returns a 361×720 grid, that an omitted value uses 1.0, and that unsupported/non-numeric values are rejected with status 400 without creating a persisted session.

- [ ] **Step 2: Run the focused server test and verify it fails**

Run: `pnpm --filter server exec vitest run tests/reconstructionRoute.test.ts`
Expected: assertions fail because the route neither parses nor forwards a resolution.

- [ ] **Step 3: Implement the request field and safe defaults**

Add `angularStepDeg: number` to `PythonRequest`. Parse the multipart value, use 1.0 when omitted, and validate against exactly `[1.0, 0.5, 0.2]` before writing the upload or calling Python. Include the numeric field in `pythonRequest`.

- [ ] **Step 4: Increase the default Python stdout allowance and cover it**

Change the default `PYTHON_OUTPUT_LIMIT_BYTES` in `main.ts` from 8 MiB to 32 MiB, keeping the environment override. Add a `pythonRunner` test where valid session JSON plus whitespace exceeds 8 MiB but remains below the configured 32 MiB; assert it parses successfully. Keep the smaller explicit test limits for tests that do not need a large response.

- [ ] **Step 5: Run focused server tests and typecheck**

Run: `pnpm --filter server exec vitest run tests/reconstructionRoute.test.ts tests/pythonRunner.test.ts && pnpm --filter server typecheck`
Expected: all route/runner tests pass and TypeScript typecheck exits 0.

### Task 4: Frontend selector and dynamic mesh verification

**Files:**
- Modify: `packages/client/src/components/ReconstructionForm.tsx`
- Modify: `packages/client/src/core/reconstructionService.ts`
- Test: `packages/client/tests/ReconstructionForm.test.tsx`
- Test: `packages/client/tests/reconstructionService.test.ts`
- Test: `packages/client/tests/GeometryBuilder.test.ts`

**Interfaces:**
- Consumes: supported `angularStepDeg` selection in `ReconstructionInput`.
- Produces: multipart `angularStepDeg`; default form selection 1.0; client validation and `GeometryBuilder` handling of the server's dynamic axes.

- [ ] **Step 1: Write failing UI and request tests**

Assert the form exposes a labeled selector with `1.0`, `0.5`, `0.2`, selects 1.0 initially, and submits a changed 0.5 value. Assert `submitReconstruction` writes `angularStepDeg=0.5` into `FormData` and validates a correctly shaped variable-axis response.

- [ ] **Step 2: Run the focused client tests and verify they fail**

Run: `pnpm --filter client exec vitest run tests/ReconstructionForm.test.tsx tests/reconstructionService.test.ts`
Expected: new selector and multipart assertions fail because the input model has no resolution field.

- [ ] **Step 3: Implement the selector and request serialization**

Add a typed `angularStepDeg` field to `ReconstructionInput`, initialize the form to `1.0`, render the three choices, include the selected value in submission, and append it to the multipart request. Do not add resampling math to the client.

- [ ] **Step 4: Test Three.js geometry on dynamic axes**

Add a `GeometryBuilder` test with 361×720 axes and assert exactly `361 * 720` vertices, `(361 - 1) * 720 * 6` indices, a `Uint32Array` index, and seam closure from the last phi column to column 0. Confirm the 901×1800 shape passes `validatePattern3d` in the service test without forcing a 1-degree axis.

- [ ] **Step 5: Run focused client tests and typecheck/lint**

Run: `pnpm --filter client exec vitest run tests/ReconstructionForm.test.tsx tests/reconstructionService.test.ts tests/GeometryBuilder.test.ts && pnpm --filter client lint && pnpm --filter client typecheck`
Expected: all tests, lint, and typecheck pass.

### Task 5: Contract documentation and full verification

**Files:**
- Modify: `README.md`
- Modify: `python/reconstruction-service/README.md`
- Modify: `docs/data-schema.md`

- [ ] **Step 1: Align user-facing documentation**

Document the selector defaults/options, grid dimensions at each resolution, axial phi limitation, and higher resource cost. Ensure examples use correct theta/phi endpoints and do not claim extraction always has 360 entries.

- [ ] **Step 2: Run all module suites and static checks**

Run: `pnpm --filter schema test && pnpm --filter schema typecheck && pnpm --filter server test && pnpm --filter server typecheck && pnpm --filter client test && pnpm --filter client lint && pnpm --filter client typecheck && python -m pytest python/reconstruction-service/tests -q`
Expected: every command exits 0; Python's two documented strict xfails remain xfailed.

- [ ] **Step 3: Check the final diff**

Run: `git diff --check`
Expected: no whitespace errors; verify the pre-existing Python resolution edits remain intact and the default used by the UI/API is 1.0°.
