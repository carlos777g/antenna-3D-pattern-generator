# 3D Reconstruction Algorithm — Design

Status: approved design, not yet implemented.
Scope: `python/reconstruction-service`, phase 2 of the
[Implementation Roadmap](../../../README.md#implementation-roadmap).

This document is the design for the subsystem that turns 2D angular data
(`views[].pattern`) or an analytic expression into the `pattern3d` block
defined in [`docs/data-schema.md`](../../data-schema.md). It does not
restate the mathematics — [`docs/theory.md`](../../theory.md) remains the
source of truth for that — but it does record the interpretation
decisions that `theory.md` left undefined, and the changes that must be
made to `theory.md` and `data-schema.md` before any code is written.

## 1. Scope

In scope: the `revolution` method, the `patent` method, the analytic
expression path (RF-02), the angular frame adapter, the input validation
gate, and the assembly and emission of the `pattern3d` block.

Out of scope for this design: the FastAPI HTTP layer (the service is
currently a CLI — `main.py` is an argparse shell over `pipeline.py`, and
no HTTP surface exists yet), the Node API contract, and the comparison
pipeline of CP-07. The subsystem is designed as pure Python with a thin
CLI entry point, so an HTTP endpoint later becomes a thin wrapper with no
logic of its own.

## 2. Decisions

These resolve ambiguities that blocked implementation. Each one is
recorded here with its rationale; the ones that belong to the
mathematics are additionally logged in `theory.md` Section 5.

### D1. Angular convention: fixed rule by plane name

`views[].pattern[].angleDeg` is measured **from the first axis of the
plane's name toward the second axis**, in the positive sense.

| plane | 0 degrees | 90 degrees | direction vector |
|---|---|---|---|
| XY | +X | +Y | `(cos a, sin a, 0)` |
| XZ | +X | +Z | `(cos a, 0, sin a)` |
| YZ | +Y | +Z | `(0, cos a, sin a)` |

This closes the item `theory.md` Section 5 marks as "Open — blocks
implementation". It was chosen over carrying the convention as a payload
field because it makes the contract's angle land directly on the
quantities the mathematics already uses: the `angleDeg` of an XY view is
`theory.md`'s `phi`, and the `angleDeg` of an XZ view is `theory.md`'s
`theta'` (Section 2.2). The reconstruction subsystem therefore applies no
rotation at all — the front/back mapping table of Section 2.2 reduces to
index arithmetic.

Consequence for the extraction pipeline: complying with this rule is the
extractor's responsibility. `config/manufacturer_config.py` currently
exposes only `angle_offset_deg`, which cannot express a datasheet whose
plot runs clockwise, and its comment ("clockwise from top") contradicts
what `modules/polar_sampler.sample_polar` actually computes
(counter-clockwise from image East). A direction key must be added
alongside the offset, and all five calibrated manufacturers must be
re-verified against their source PNG by re-plotting the emitted pattern,
per the calibration-honesty rule in the module's `AGENTS.md` — not by
reading a coverage figure.

### D2. Internal frame: the contract frame, elevation only inside the patent kernel

The subsystem works in the frame `data-schema.md` requires for output:
`theta` is the polar angle from `+Z` in `[0, 180]`, `phi` is the azimuth
from `+X` in `[0, 360)`. `theory.md` writes its formulas in elevation
(`[-90, 90]`, zero at the equator). Rather than carry two conventions,
elevation appears in exactly one place: a named helper,
`elevation_from_polar(theta) = 90 - theta`, used inside the patent kernel
so that the formulas can be transcribed from `theory.md` verbatim, with
the variable names (`gv`, `gh`, `G_R`, `W`, `G_new`) that the module's
`AGENTS.md` requires.

### D3. Strict input gate, no repair

The reconstruction subsystem validates its input and rejects it with a
controlled error; it never interpolates, clamps, or otherwise repairs a
view. Repair is the extraction pipeline's responsibility
(`modules/polar_sampler.fill_angular_gaps` already exists) or a matter of
recalibrating the manufacturer.

This was chosen over tolerant repair because a reconstruction that mixes
extracted data with data it invented makes CP-07's validation metrics
meaningless: they would measure the repair as much as the method. It is
also the position the module's `AGENTS.md` already takes on extraction
("a coverage number is not a correctness proof").

Known consequence, measured against the JSON currently in
`python/reconstruction-service/output/json/`:

| file | plane | nulls | longest gap | dB range | gate verdict |
|---|---|---|---|---|---|
| `rf-elements-1` | XZ | 0 | — | -29.63 … 0.0 | passes |
| `taoglas-1` | XZ | 0 | — | -12.45 … +5.0 | rejected: isolated peak (+5.0 with neighbours near -6.6) |
| `quectel-1` | XY | 17 | 11 deg | -26.38 … -0.69 | rejected: nulls |
| `alpha-wireless-1` | XZ | 55 | 25 deg | -34.73 … 0.0 | rejected: nulls |
| `molex-1` | XY | 315 | 158 deg | 5.0 … 5.0 | rejected: nulls, zero dynamic range |

Only `rf-elements-1` reconstructs today. That is the honest state of the
extraction calibration, not a regression introduced by this design.

Note that `pipeline.py` writes a contract document regardless: it applies
`fill_angular_gaps` (5 degree maximum) and treats
`MIN_ACCEPTABLE_COVERAGE = 0.90` as a warning only. The gate is therefore
a real second line of defence, not a duplicate check.

### D4. `revolution` requires a vertical view

`revolution` accepts exactly one view, and that view must be vertical
(XZ or YZ). A lone XY view is rejected.

`theory.md` Section 1 sweeps a vertical cut around the Z axis; an
azimuth cut carries no elevation information at all, so any 3D surface
derived from one alone is invented rather than reconstructed. Sweeping an
XY cut about Z would additionally produce a theta-independent pattern,
whose pole rows are not constant and therefore violate `data-schema.md`.

An XY view remains useful: it is the horizontal role of the `patent`
method.

### D5. `revolution` sweeps the mean of the front and back profiles

`theory.md` Section 1 states `G(theta, phi) = gv(theta)` but does not say
which half of the vertical view's 360-degree loop is swept — the view
contains two distinct profiles, front (`phi = 0`) and back
(`phi = 180`). The subsystem sweeps their **mean in linear gain**:

```
gv_sym(theta) = 0.5 * ( gv[(90 - theta) mod 360] + gv[(90 + theta) mod 360] )
```

and reports `max |delta dB|` between the two profiles as a diagnostic.

Rationale: when the antenna really is axially symmetric the two profiles
coincide and the mean is exact; when it is not, their discrepancy is a
direct measurement of how badly the symmetry assumption is being
violated. That is precisely the number the module's `AGENTS.md` asks to
accompany a `revolution` result, and it is more informative than the
label alone. Sweeping only the front profile would discard half the
extracted data for no gain.

### D6. Patent pole rows take the vertical cut's measured pole value

Evaluated exactly at a pole, the hybrid formula of `theory.md`
Section 2.5 is not constant in `phi`, which violates the constant-pole-row
requirement of `data-schema.md`. The subsystem sets the pole rows to the
vertical view's own value at that pole: `gv[90]` for `theta = 0` (+Z) and
`gv[270]` for `theta = 180` (-Z).

`gv[90]` is the value the method reproduces exactly at both of its anchor
meridians: at `psi = 0` the hybrid returns `gv_front(0) = gv[90]` and at
`psi = 180` it returns `gv_back(0) = gv[90]`. It is also the vertical
view's own measurement of that direction, so it is a datum rather than a
blend.

**The pole discontinuity is real and is not removed by this choice.** The
hybrid's limit as `theta -> 0` at an intermediate azimuth is
`gv[90] * [ gh(phi)/gh0 - W(psi) * gh(180)/gh0 + W(psi) ]`, which depends
on `phi`. Worked example: with `gv` flat near the pole, `gh0 = 1`,
`gh(90) = 0.01` and `gh(180) = 0.5`, the row at `theta = 1` reads `0.26`
at `phi = 90` while the pole row is forced to `1.0`. The cause is that
the rotation term of Section 2.3 applies the horizontal pattern's
azimuthal shape at every elevation, including where azimuth has no
meaning. That is a property of the method, not of this implementation,
and smoothing it away would require inventing mathematics the patent does
not contain.

The subsystem therefore reports the jump as a diagnostic,
`poleDiscontinuityDb` — the largest dB difference between each forced pole
row and its adjacent row — rather than hiding it. `revolution` is
unaffected: its rows vary only with `theta`, so its pole rows are
continuous with their neighbours by construction.

### D7. The additive form is the implementation; Equation 11 is a test

`theory.md` Section 2.5 gives the hybrid estimate twice: as
`G_new = G_R + delta`, and as an "equivalent" interpolation form.
Expanding the first gives

```
G_new = [ gh(phi)/gh0 - W(phi) * gh(180)/gh0 ] * gv_front + W(phi) * gv_back
```

while the document's second form writes `W(phi) * gh(180)` without the
`/gh(0)`. The two agree only if `gh` has already been normalized by
`gh(0)`. The additive form is implemented as the single source of truth;
the interpolation form is used only as a property test, applied to a
`gh` normalized by `gh(0)`. The line in `theory.md` is corrected as part
of this work.

### D8. Analytic expressions evaluate directly onto the grid

An expression over `(theta, phi)` is already a complete 3D pattern, so
the analytic path evaluates it on the 181 x 360 grid and bypasses
`revolution` and `patent` entirely. It emits
`symmetryAssumption: "none"` and records `reconstructionMethod` as not
applicable rather than silently defaulting it. This matches RF-02's
wording ("an analytic expression over (theta, phi)").

### D9. Boresight azimuth follows the vertical view's plane

`theory.md` Section 2.1 places boresight along `+X`, which holds when the
vertical view is XZ. A YZ vertical view has its front meridian at `+Y`,
i.e. `phi = 90`. The patent kernel therefore derives a boresight azimuth
from the vertical view's plane (XZ -> 0 degrees, YZ -> 90 degrees) and
uses the azimuth relative to it, `psi = (phi - phi0) mod 360`, for the
transition weight and for the back-meridian reference. `revolution` is
unaffected, being azimuth-independent by construction.

### D10. Negative hybrid values are floored and counted

`G_new = G_R + delta` is not sign-constrained: where the horizontal pattern
has a null at some azimuth while `gh(180)` is large and `W` is near 1, the
term `gv_front * (gh(phi) - W * gh(180)) / gh0` can drive the sum below
zero, which is not a physical gain. `theory.md` does not address this.

Such values are floored to `LINEAR_GAIN_FLOOR` and their count is returned
as the diagnostic `negativeGainCount`. Flooring rather than clamping to a
neighbouring value keeps the result honest — the direction is reported as
sitting below the floor of the scale, which is what the method actually
concluded — and the count makes it visible instead of being silently
absorbed by `linear_to_db`, which would floor it anyway with no trace.

## 3. Module layout

A sibling package of `modules/`, not mixed into it: `modules/` holds the
steps of the image extraction pipeline, and adding eight more modules
there would merge two unrelated pipelines under one directory.

```
python/reconstruction-service/
  reconstruction/
    __init__.py
    errors.py             # one exception type per failure class
    gain_units.py         # dB <-> linear, the only conversion point
    transition.py         # W_linear, W_cubic
    frame_adapter.py      # plane -> role, angle rule, index arithmetic
    view_gate.py          # strict validation
    revolution.py
    patent.py
    analytic.py           # AST allow-list evaluator + grid evaluation
    pattern3d_writer.py   # normalize, dB, flatten, self-check
    methods.py            # dispatch dict, no classes
  reconstruction_pipeline.py   # orchestration, owns disk access
  reconstruct.py               # thin argparse shell
```

Each module is one pipeline step exposing pure functions over NumPy
arrays: no global state, no config reads, no disk access. This mirrors
the shape the module's `AGENTS.md` already mandates, and the
`reconstruction_pipeline.py` / `reconstruct.py` split mirrors the
existing `pipeline.py` / `main.py` split, so everything a test needs to
call lives in the pipeline and the shell holds no logic.

Method selection is a plain dictionary in `methods.py`
(`{"revolution": ..., "patent": ...}`). No class hierarchy: there are
exactly two methods, and pure functions are what the module's conventions
call for.

## 4. Units

`gain_units` converts dB to linear gain and back, with the `1e-6` floor
from `theory.md` applied before `log10`. Conversion happens at exactly
two points: on exit from the gate, and on entry to the writer. Between
them every value is linear gain. The `_db` suffix exists only in those
two boundary modules, so a `_db` array appearing inside a kernel is a
visible bug rather than a silent one.

## 5. Input gate (`view_gate`)

Rejects, with an error naming the offending angle or field:

- any `magnitudeDb` that is `null` — a view is complete or it is not
- any non-finite value
- a peak exceeding the median of its `PEAK_NEIGHBOURHOOD_DEG` window by
  more than `MAX_PEAK_EXCESS_DB` — a suspected colour leak in extraction
- a dynamic range below `MIN_DYNAMIC_RANGE_DB` — a degenerate view
- a sample count other than 360, or angles that are not 0..359 at
  1-degree steps

Role and arity checks live in `frame_adapter`:

- `revolution`: exactly one view, vertical (D4)
- `patent`: exactly two views, one horizontal (XY -> `gh`) and one
  vertical (XZ or YZ -> `gv`); two views of the same role are rejected,
  per `theory.md` Section 2.1
- `analytic`: no views

## 6. Kernels

All three produce `G[181, 360]` in linear gain, indexed `[theta, phi]`.

### 6.1 Index arithmetic (`frame_adapter`)

For a vertical view under D1, the front and back meridian samples of a
given `theta` are:

| meridian | index into `gv` | range |
|---|---|---|
| front (`phi = phi0`) | `(90 - theta) mod 360` | theta 0..180 |
| back (`phi = phi0 + 180`) | `(90 + theta) mod 360` | theta 0..180 |

Both agree at the poles (`90` at `+Z`, `270` at `-Z`), which is what
makes D6 well defined. This table is `theory.md` Section 2.2 rewritten in
the contract's frame; the correspondence is verified by a unit test
against the four cases that section lists.

The same arithmetic holds for both vertical planes. Under D1 a YZ view's
front meridian direction at polar angle `theta` is `(0, sin theta,
cos theta)`, giving `a = 90 - theta` exactly as XZ does; only the
meridian's azimuth differs, which is what `phi0` carries (D9).
`revolution` does not need `phi0`, being azimuth-independent.

### 6.2 `revolution`

```
G[theta, phi] = gv_sym(theta)      for all phi
```

with `gv_sym` as defined in D5. Pole rows are constant by construction.
Emits `symmetryAssumption: "axial"` and the front/back discrepancy
diagnostic.

### 6.3 `patent`

```
phi0   = 0 for an XZ vertical view, 90 for a YZ one      (D9)
psi    = (phi - phi0) mod 360
gh0    = gh[phi0] if gh[phi0] >= GH_BORESIGHT_FLOOR else gh.max()
G_R    = (gh[phi] / gh0) * gv_front(theta)
delta  = W(psi) * ( gv_back(theta) - (gh[(phi0 + 180) mod 360] / gh0) * gv_front(theta) )
G_new  = G_R + delta
```

`W` defaults to `W_cubic` (`theory.md` Section 2.6). Pole rows are
overwritten per D6 and negative values floored per D10. Emits
`symmetryAssumption: "none"` plus the diagnostics `poleDiscontinuityDb`
and `negativeGainCount`.

The boundary anchors are exact when `gh0 = gh[phi0]`: at `psi = 0` the
result is `gv_front(theta)`, and at `psi = 180` it is `gv_back(theta)`,
for every `theta`. This is the property that justifies the method — it
honours both measured cuts and only interpolates between them — and it is
tested directly.

### 6.4 `analytic`

The expression is parsed with `ast.parse`, which parses without
executing, and walked by a visitor with an explicit node allow-list.
`eval`, `exec` and `compile` are never reached, per RNF-09 and both
`AGENTS.md` files.

Permitted: numeric `Constant`; `Name` restricted to `theta`, `phi`, `pi`;
`BinOp` limited to `+ - * / **`; `UnaryOp` limited to unary plus and
minus; `Call` restricted to `sin`, `cos`, `exp`, `pow`, `abs` — the
allow-list named in the root `AGENTS.md`. Every other node type raises.
Expression length is bounded by `MAX_EXPRESSION_CHARS` and AST depth by
`MAX_AST_DEPTH`.

Bindings: `theta` and `phi` are bound as NumPy arrays **in radians**,
since the trigonometric functions are radian-based everywhere; the
contract's degrees are converted at the binding point. The expression
returns **linear gain**, not dB — a dB-valued expression would need a
declared reference. A result that is non-finite or negative is rejected.

Evaluation is a single broadcast pass over the whole grid.

## 7. Output assembly (`pattern3d_writer`)

1. Normalize by `G.max()` so the peak is linear 1. This is safe only
   because the gate rejected spurious peaks upstream; without D3 a single
   leaked pixel would drag the entire surface down.
2. Verify — not repair — that both pole rows are constant within
   `POLE_SPREAD_TOLERANCE_DB`. The two reconstruction kernels satisfy
   this by construction; an analytic expression need not (`cos(phi)` is
   discontinuous at the pole), and that is a user error, reported as a
   controlled error naming the pole and the spread in dB. This matches
   CP-01's "accepted, or a controlled error".
3. Convert to dB with the `1e-6` floor; the maximum becomes exactly
   `0.0`.
4. Emit `rangeDb`, and flatten row-major with theta as the outer index:
   `magnitudeDb[i * 360 + j]`. `phi` runs 0..359 with no duplicated seam
   column.
5. Self-check the emitted block against the contract before returning:
   65 160 values, constant pole rows, maximum exactly 0, all finite. A
   contract violation then fails inside the service rather than in the
   browser.

The shape is confirmed against the fixture the client already consumes,
`packages/client/public/fixtures/dipole-pattern3d.json`: 65 160 values,
constant pole rows, `rangeDb.max = 0`, `symmetryAssumption: "axial"`.

## 8. Errors

One exception type per failure class, each message naming the offending
angle or field, with no silent fallbacks anywhere:

| type | raised by | later maps to |
|---|---|---|
| `ViewValidationError` | `view_gate` | 4xx |
| `ViewRoleError` | `frame_adapter` | 4xx |
| `AngleFrameError` | `frame_adapter` | 4xx |
| `ExpressionError` | `analytic` | 4xx |
| `ContractViolationError` | `pattern3d_writer` self-check | 5xx |

`ContractViolationError` is the one class that indicates a bug in this
service rather than bad input, which is why it is separated from the
rest.

## 9. Named constants

Per the module's `AGENTS.md`, none of these may appear inline. Each is
declared at module level with a comment explaining the measurement or
reasoning behind its value.

| constant | module | meaning |
|---|---|---|
| `LINEAR_GAIN_FLOOR` | `gain_units` | `1e-6`, from `theory.md`; avoids `-inf` |
| `PEAK_NEIGHBOURHOOD_DEG` | `view_gate` | window for the isolated-peak test |
| `MAX_PEAK_EXCESS_DB` | `view_gate` | how far a peak may exceed its neighbourhood |
| `MIN_DYNAMIC_RANGE_DB` | `view_gate` | below this a view is degenerate |
| `GH_BORESIGHT_FLOOR` | `patent` | below this fraction of `gh.max()`, normalize by `gh.max()` instead |
| `POLE_SPREAD_TOLERANCE_DB` | `pattern3d_writer` | pole-row constancy tolerance |
| `MAX_EXPRESSION_CHARS` | `analytic` | expression length bound |
| `MAX_AST_DEPTH` | `analytic` | AST depth bound |

## 10. Order of work

Documents before code — this is required by the repository's hard
constraints, not a stylistic preference.

1. `docs/data-schema.md`: add the angle rule of D1.
2. `docs/theory.md`: close the interpretation decisions log — the angle
   convention item moves from "Open" to "Resolved" (D1), and D5, D6, D7
   and D9 are added. Correct the missing `/gh(0)` in Section 2.5 (D7).
3. `config/manufacturer_config.py`: add the angular direction key, add it
   to `REQUIRED_KEYS` and to `validate_manufacturer_config`, and
   re-verify all five manufacturers against their source PNG by
   re-plotting. This step is about the *angular* convention only. It is
   distinct from the coverage and colour-leak problems visible in D3's
   table, which are extraction bugs with their own fixes; a manufacturer
   can be angularly correct and still fail the gate, and the two are
   tracked separately. Because this step is extraction work rather than
   reconstruction work, it may reasonably become its own implementation
   plan.
4. Code, from the inside out: `gain_units` and `transition` first, since
   everything depends on them; then `frame_adapter` and `view_gate`; then
   `revolution`, `analytic`, `patent`; then `pattern3d_writer`.

Step 3 is what unblocks the `patent` method: until the angular convention
is closed and the manufacturers are re-verified, the module's `AGENTS.md`
forbids starting it. `revolution` and the analytic path are not blocked
by it.

## 11. Testing

Synthetic fixtures in the style of `tests/conftest.py`, plus the real
extraction JSON pinned as regression fixtures. Every formula in
`theory.md` gets a test, as the module's `AGENTS.md` requires. The ones
that carry the most weight:

- **Patent boundary anchors.** At `psi = 0` the result equals
  `gv_front(theta)` and at `psi = 180` it equals `gv_back(theta)`, for
  every `theta`. This is the property the whole method exists to
  guarantee.
- **Patent reduces to revolution.** With a constant `gh` and a
  front/back symmetric `gv`, the two kernels must agree — two
  independent implementations cross-checking each other.
- **Equation 11 identity.** The interpolation form matches the additive
  form once `gh` is normalized by `gh(0)`; the test that documents D7.
- **Index arithmetic.** The front/back table of Section 6.1 reproduces
  all four cases of `theory.md` Section 2.2, hand-checked.
- **Gate against the five real JSON files.** `rf-elements-1` passes;
  `taoglas-1` is rejected for its peak; `molex-1` for nulls and zero
  range; `alpha-wireless-1` and `quectel-1` for nulls. Pinned as
  regressions, so recalibrating a manufacturer surfaces as a test that
  changes rather than as output nobody inspects.
- **Analytic allow-list.** `__import__`, attribute access, lambdas,
  comprehensions, the walrus operator and subscripting must all raise
  rather than evaluate.
- **Pole behaviour.** The patent kernel's pole rows equal `gv[90]` and
  `gv[270]`, and `poleDiscontinuityDb` reports a non-zero jump for a
  horizontal pattern with a null away from the anchor meridians — the test
  that pins D6's corrected rationale, so nobody later "fixes" the
  discontinuity by smoothing it away.
- **Revolution.** A synthetic half-wave dipole `gv` produces a toroid
  with constant pole rows; the front/back discrepancy diagnostic reads 0
  for a symmetric input and the injected value when asymmetry is
  introduced.
- **Writer.** 65 160 values, `[i * 360 + j]` indexing, maximum exactly
  `0.0`, no duplicated seam column, `rangeDb` consistent with the data,
  pole rows constant, all values finite.
- **Units.** dB to linear and back round-trips; the floor behaves at the
  `-inf` boundary.
- **End to end.** `rf-elements-1.json` through
  `reconstruction_pipeline` produces a `pattern3d` block that passes the
  writer's self-check, cross-checked for shape against the client
  fixture `packages/client/public/fixtures/dipole-pattern3d.json`.

A manufacturer that cannot yet pass the gate is marked
`xfail(strict=True)` with a comment stating exactly what is unresolved,
following the convention already used for extraction, so a later
recalibration surfaces as an `XPASS`.

## 12. Deliberately not in this design

- The FastAPI layer and the Node API contract.
- The CP-07 comparison pipeline (MSE, main-lobe angular deviation).
- `theory.md` Section 2.7's fast single-point form, which that section
  already marks as outside v1 scope.
- Non-orthogonal views and more than two views, which `theory.md`
  Section 4 places out of scope.
- `computed.directivityDb` and `computed.efficiency`, whose trigger rule
  `data-schema.md` still lists as an open item.
