# Configurable angular resolution design

## Goal

Let a user choose the angular step used for both image extraction and the
reconstructed 3D grid, so they can compare mesh smoothness without editing
Python source. The selector offers `1.0°`, `0.5°`, and `0.2°`; its initial
selection is `1.0°`.

The setting changes sampling density, not the reconstruction method. The
`revolution` method continues to assume axial symmetry.

## User flow and interfaces

1. The React reconstruction form exposes a labeled angular-resolution selector
   with the three supported steps and `1.0°` selected by default.
2. `ReconstructionInput` carries the numeric step. The multipart request sends it
   as `angularStepDeg`.
3. The Node endpoint parses and validates `angularStepDeg` against the supported
   values before starting Python. Missing values use `1.0°` for compatibility
   with existing clients; unsupported values receive a client error.
4. Node includes the validated numeric value in the Python JSON request.
5. Python validates the same supported set, uses the step for extraction, then
   passes it to the revolution reconstruction.
6. Python returns `pattern3d` whose axes reflect the selected resolution. The
   Node and browser schema validators validate the axis metadata and value
   count; the client builds the mesh using those supplied dimensions.

The supported steps divide both 180° and 360° exactly. For step `s`,
`thetaDeg` covers 0° through 180° inclusive (`180 / s + 1` rows) and `phiDeg`
covers 0° through `360° - s` (`360 / s` columns). Thus `1.0°` gives 181×360,
`0.5°` gives 361×720, and `0.2°` gives 901×1800. There is no duplicated phi
seam column.

## Reconstruction behavior

The extraction uses the chosen step and serializes every sampled `angleDeg`;
the final angle is below 360° so the seam is not duplicated. The revolution
algorithm samples/interpolates the extracted vertical cut at theta values
matching the selected output step. Interpolation and gain calculations remain
in linear gain, converting to dB only at the boundary.

For axial revolution, every phi column in a theta row has the same magnitude.
Increasing phi resolution therefore refines mesh tessellation but does not add
azimuthal measurement information. Increasing theta resolution can preserve
more of the extracted cut, subject to the source image's pixel resolution.

## Resource limits

The `0.2°` grid has 1,621,800 magnitudes, compared with 65,160 at `1°`. Its JSON
response may exceed the current 8 MiB Python stdout limit. Update the default
Python output allowance to support the largest option with margin, while
keeping the limit configurable and retaining the request's existing process
timeout. Tests must exercise the output-limit configuration and verify that a
maximum-resolution response is not rejected solely for its expected size.

## Error handling and compatibility

- The API rejects a malformed or unsupported step before writing the uploaded
  image or launching Python.
- Python independently validates the step at its protocol boundary; direct CLI
  protocol calls cannot bypass the allow-list.
- Existing API callers that omit the field retain the `1.0°` behavior.
- The data contract permits variable `pattern3d` axis steps/counts while keeping
  the existing finite-value, constant-pole, row-major, and nonduplicated-seam
  invariants.
- Output remains a JSON session document; no renderer vertices or mesh indices
  are added to the Python response.

## Scope and verification

Expected code areas are the shared schema documentation/validation, client
form and request serialization, server endpoint/request types, Python protocol,
extraction pipeline and revolution reconstruction, plus their tests. Verify all
three resolutions end to end at the relevant boundaries, reject invalid
resolution values in Node and Python, and verify Three.js geometry vertex/index
counts against variable grid dimensions. Run the complete client, server,
schema, and Python test suites and typechecks/lint commands documented in the
repository instructions.
