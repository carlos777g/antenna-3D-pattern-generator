# Unified Data Contract

Source of truth for the JSON shape shared across `packages/server` and
`python/reconstruction-service`. Any change here must be reflected in
both, and in `packages/schema` if that package exists.

## Angular resolution

- View angular resolution: configurable during Python image extraction.
  `pattern` arrays cover one full revolution with uniformly spaced samples;
  `angleDeg` records each sample's actual angle (for example, 720 samples at
  0.5-degree steps). The 360-degree endpoint is excluded to avoid a duplicate
  seam sample. The UI offers 1.0°, 0.5°, and 0.2°, defaulting to 1.0°.
- Reconstructed `pattern3d` uses the selected extraction step for both axes:
  1.0° yields 181×360, 0.5° yields 361×720, and 0.2° yields 901×1800.
  Theta includes 180°; phi excludes 360° to avoid a duplicate seam.
  At 0.2° the flat magnitude array contains 1,621,800 values. With axial
  `revolution`, increased phi density refines tessellation but adds no new
  azimuthal measurement information.
- Field naming: camelCase in the contract (`angleDeg`, `magnitudeDb`,
  `sourceType`, etc.), regardless of the naming convention used
  internally by either service (e.g., Python internals may stay
  snake_case; the FastAPI response layer is responsible for the
  camelCase mapping at the boundary).
- `views[].frontAngleDeg` is optional. For `patent`, it is the raw chart angle
  selected by the user as the frontal reference for that view, finite in
  `[0, 360)`. Missing values default to `0`. It is not a sample direction flag:
  extracted `angleDeg` values still advance clockwise with periodic wrap.

## Schema versioning

Every session document carries `"schemaVersion": 1`. A consumer that
reads a version it does not recognize rejects the payload rather than
guessing at the shape.

## 3D pattern block (`pattern3d`)

Present once reconstruction has run; absent before that. It sits
alongside `views` in the same session document.

```json
"pattern3d": {
  "thetaDeg": { "start": 0, "stop": 180, "stepDeg": 1, "count": 181 },
  "phiDeg":   { "start": 0, "stop": 359, "stepDeg": 1, "count": 360 },
  "magnitudeDb": [0.0, -0.1, "... 65160 values ..."],
  "rangeDb": { "min": -38.4, "max": 0.0 },
  "symmetryAssumption": "axial"
},
"diagnostics": {
  "frontBackDifferenceDb": 2.5,
  "normalizationFallbackUsed": false,
  "clampedSampleCount": 12,
  "equatorMaxDeviationDb": 1.8,
  "northPolePhiVariance": 0.0004,
  "southPolePhiVariance": 0.0007
}
```

- **Angular frame.** `thetaDeg` is the polar angle from `+Z`; `phiDeg`
  is the azimuth from `+X` in the `XY` plane. This is the physical
  antenna frame, matching `docs/theory.md` and the `XY`/`XZ`/`YZ`
  values of `views[].plane`. The contract never refers to renderer
  axes; a Y-up renderer converts on its own side.
- **Ordering.** Row-major with theta as the outer index: the value at
  `(i, j)` is `magnitudeDb[i * phiDeg.count + j]`, where
  `theta = thetaDeg.start + i * thetaDeg.stepDeg` and
  `phi = phiDeg.start + j * phiDeg.stepDeg`. One flat array, not a nested
  one, so it copies straight into a typed array.
- **Poles.** The `theta = 0` and `theta = 180` rows must each hold `phiDeg.count`
  identical values. A consumer that receives a non-constant pole row
  rejects the payload. For `patent`, variance is measured on the raw linear
  gains before each pole row is collapsed to its mean linear gain.
- **Seam.** The last phi column closes against `phi = 0`. Column 0 is **not**
  duplicated at the end of a row; the consumer closes the ring in its
  index buffer. Duplicating it produces a visible crack or shading seam.
- **Magnitude.** Finite dB normalized so the maximum is `0`. No `null`,
  `NaN` or `-Infinity`; the service clamps at its extraction floor
  before emitting.
- **`rangeDb`.** Precomputed minimum and maximum so a consumer can build
  a colour scale without scanning the full grid. `max` is `0` by
  construction, and is carried explicitly so consumers read it instead
  of hardcoding the assumption.
- **`symmetryAssumption`.** `"axial"` for `revolution`, `"none"` for
  `patent`. It exists so a consumer can label a `revolution` result with
  its simplifying assumption, as required by
  `python/reconstruction-service/AGENTS.md`.
- **`diagnostics`.** Optional method-specific measurements. The revolution
  method reports `frontBackDifferenceDb`, the maximum dB disagreement between
  opposing directions on the vertical cut. It does not change the axial output
  profile. The patent method reports `normalizationFallbackUsed`,
  `clampedSampleCount`, `equatorMaxDeviationDb`, `northPolePhiVariance`, and
  `southPolePhiVariance`; `frontBackDifferenceDb` is `null` for that method.

The contract deliberately carries no `x`/`y`/`z`, no index buffer, no
colours and no radii. Those are derived by the renderer, because the
dB-to-radius mapping is a visualization decision and baking it into
persisted data would freeze the dynamic-range floor.

## Open items (not yet defined)

- Exact trigger rule for populating `computed.directivityDb` and
  `computed.efficiency` (which `metadata.antennaType` values are
  supported, and what reference value must be present).

## Shape

See the root [README.md](../README.md#unified-data-contract) for the
current JSON example. This file is where schema decisions are recorded
as they are made; the README holds the illustrative example.
