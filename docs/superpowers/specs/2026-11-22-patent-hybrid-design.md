# Patent hybrid reconstruction design

## Goal

Implement the US7535425B2 two-cut hybrid reconstruction for prepared JSON
sessions in the existing application. The first delivery accepts a horizontal
XY cut and a vertical XZ cut, lets the user choose the frontal reference for
each cut, reconstructs a spherical `pattern3d`, and reports algorithm-specific
diagnostics. It does not add a two-image upload flow.

## Accepted conventions

- Use the project's power-ratio convention: convert input dB to linear power
  before interpolation or formula evaluation.
- Extracted `angleDeg` samples advance clockwise and cover one periodic turn.
  Manufacturer extraction already calibrates the image rotation; no per-view
  CW/CCW selector is added to the UI or session contract. The standalone
  `AntennaCuts` API retains per-cut direction flags as required by the
  mathematical API; the session adapter supplies `"cw"` for both cuts.
- Positive physical azimuth advances from `+X` toward `+Y`, and positive
  elevation advances toward `+Z`; CW raw chart samples therefore map as
  `raw = frontAngleDeg - physicalAngleDeg`, while CCW maps with plus.
- Add `frontAngleDeg` per view. It is the raw chart angle that the user aligns
  with the canonical front. It defaults to `0` and must be finite in
  `[0, 360)`; periodic indexing handles the wrap at 360 degrees.
- For XY, canonical front is the boresight `+X`; for XZ, canonical front is the
  equatorial direction `+X`. UI controls are independent because their raw
  chart orientations need not match.
- V1 accepts exactly XY + XZ. XY + YZ is rejected: a front-angle shift alone
  cannot rotate the YZ meridian into the patent's XZ (`phi=0/180`) meridian.
- The top-level `plane` remains the vertical plane (`XZ`) for patent sessions;
  `views` identifies both actual cuts.
- The patent formula's `theta` is elevation in `[-90°, 90°]`; the output
  contract's `thetaDeg` is polar angle from `+Z` in `[0°, 180°]`. For each
  output row, evaluate the formula at `elevation = 90° - thetaPolar`.
- Use cubic smoothstep by default, with linear weight available through the
  mathematical API.
- Use `eps = 1e-6` linear gain for clamping and `tol = 1e-6` for the `gh(0)` /
  `gh_max` fallback test. The same fallback normalization is used in the
  rotation and correction terms, as required by `theory_patent.md`.
- `hybrid_gain` returns the direct formula result without global normalization,
  preserving the formula boundary invariants. The completed grid is clamped,
  normalized to a 0 dB maximum, and serialized as `pattern3d`.
- Measure each pole's azimuthal variance on the raw linear grid, then replace
  that pole row with its linear-gain mean so the serialized `pattern3d` obeys
  the contract's constant-pole-row requirement.

## Data flow and components

1. The existing JSON reconstruction UI accepts a session JSON and adds an
   explicit method selector, defaulting to `revolution` to preserve current
   behavior. Selecting `patent` requires one combined session with two views;
   the UI also provides two numeric front-angle controls (XY and XZ), each
   defaulting to `0°`.
2. The JSON reconstruction API validates the selected method, session roles,
   sample coverage, front angles, and requested angular step. For `patent`, it
   applies the UI values to the corresponding views as `frontAngleDeg`,
   defaulting missing values to zero. Existing one-view `revolution` JSON
   reconstruction remains supported.
3. The Node-to-Python request transports the extracted session and the selected
   reconstruction method. Errors in role assignment or cut shape are returned
   as controlled client errors.
4. Python dispatches to a pure `reconstruction/patent.py` module. The module
   exposes `AntennaCuts`, vectorized `hybrid_gain(cuts, theta, phi, *,
   weight="cubic")`, and `build_grid(d_theta_deg, d_phi_deg)`. It periodically
   reindexes each input cut around its declared front angle, converts dB to
   linear power, linearly interpolates missing angular samples in linear space,
   applies the canonical Eq. 9 formula, clamps non-positive/too-small outputs,
   and converts the result back to dB.
5. The reconstruction pipeline evaluates the complete theta/phi mesh,
   maps each contract polar row to patent elevation using
   `elevation = 90° - thetaPolar`, clamps formula outputs to `eps`, measures
   pole variance, replaces each pole row by its mean linear gain, normalizes the
   resulting grid to a maximum of one, converts to dB, and emits the established
   row-major pattern contract with `symmetryAssumption: "none"`.
6. `docs/data-schema.md` is updated first, then the shared TypeScript schema,
   server parsing/types, Python writer/protocol, and client API/types are kept
   aligned. `schemaVersion` remains 1 because the new per-view angle is
   optional, defaults to zero, and the existing session shape remains readable.

## Diagnostics

The patent result adds method-specific optional diagnostics:

- `normalizationFallbackUsed`: whether `gh(0)` triggered the `gh_max` fallback.
- `clampedSampleCount`: number of formula grid samples raised to `eps` before
  pole-row collapse and final normalization.
- `equatorMaxDeviationDb`: maximum absolute difference between the raw hybrid
  equator and the horizontal cut, measured in dB; it is informational and is
  not forced to zero when boundary values disagree.
- `northPolePhiVariance` and `southPolePhiVariance`: variance across azimuth of
  the raw linear gains at the two poles, measured before replacing each pole
  row by its linear mean.
- A swapped-cuts comparison metric is reported by a synthetic property test;
  swapping roles is not an accepted input mode and is not presented as an
  application diagnostic.

## Validation and error handling

- For `patent`, reject anything other than exactly two views, one XY and one
  XZ, including XY+YZ, duplicate roles, or inconsistent top-level `plane`.
- Preserve `revolution` for exactly one vertical view; never infer the selected
  reconstruction method from view count.
- Require finite, uniformly spaced angular samples covering a full periodic
  revolution. Require finite magnitudes and front angles in `[0, 360)` at the
  API boundary; periodic indexing handles wraparound without accepting
  out-of-range values silently.
- Interpolate periodic gaps in linear power, not dB. No Python loop may iterate
  over individual query samples in `hybrid_gain`.
- A near-null horizontal front uses `gh_max` for both formula terms and sets
  `normalizationFallbackUsed`; the documented consequence at `phi=0` is
  retained.
- Clamp non-positive or sub-epsilon formula outputs and report their count.
  The final output must contain only finite values and have a maximum of 0 dB.
- Do not force the equator to match `gh`; report its deviation. Measure and
  report pole variance before collapsing each output pole row to its mean linear
  gain, as required by the `pattern3d` contract.

## Test strategy

Python unit tests cover: both weight functions and endpoint/symmetry/monotonicity
properties; front and back meridian invariants; zero correction; isotropic
inputs; Eq. 9 versus the printed form when `gh(0) == 1`; equator mismatch
diagnostics; finite output and dB round-trip; cubic C1 behavior; pole variance;
fallback behavior; periodic interpolation; and swapped-role measurement without
asserting equality. Synthetic input cuts keep tests deterministic.

Integration tests exercise Python protocol dispatch and payload writing for a
two-view patent session, plus controlled rejection of invalid roles. Server
tests cover JSON request validation and persistence; client tests cover the two
angle controls, defaults, and request serialization. Run the existing Python,
server, schema, and client suites after implementation.

## Out of scope for this delivery

- Uploading/extracting two images in one request.
- XY + YZ coordinate-frame rotation.
- Analytic input, non-orthogonal cuts, more than two cuts, mechanical tilt,
  polarization/frequency effects, and rendering changes.
- Matching patent terrain-coverage figures or claiming a physically unique
  reconstruction.
