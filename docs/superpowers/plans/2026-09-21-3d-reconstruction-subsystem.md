# 3D Reconstruction Subsystem Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the subsystem in `python/reconstruction-service` that turns
2D angular views, or an analytic expression, into the `pattern3d` block of
`docs/data-schema.md`.

**Architecture:** A new `reconstruction/` package of pure functions over NumPy
arrays, one module per pipeline step, with method selection by dictionary. A
strict gate rejects unusable views rather than repairing them; every kernel
works in linear gain, and dB exists only in the two boundary modules. Disk
access lives in `reconstruction_pipeline.py`, and `reconstruct.py` is a thin
argparse shell, mirroring the existing `pipeline.py` / `main.py` split.

**Tech Stack:** Python 3, NumPy, pytest. No new dependencies — `ast` is in the
standard library, and `numpy` and `pytest` are already in
`requirements.txt` / `requirements-dev.txt`.

**Spec:** `docs/superpowers/specs/2026-09-21-3d-reconstruction-algorithm-design.md`

## Scope note

The spec's Section 10 step 3 — adding an angular direction key to
`config/manufacturer_config.py` and re-verifying the five calibrated
manufacturers against their source PNGs — is **not** in this plan. It is
extraction work, it has its own test surface (re-plotting against the
datasheet image), and a reviewer would judge it on entirely different
evidence. It gets its own plan. Nothing in this plan depends on it: every
kernel is tested against synthetic fixtures, and the only real-data tests
here are gate regressions that pin the files exactly as they are today.

## Global Constraints

Every task's requirements implicitly include these. Values are copied from
the root `AGENTS.md`, `python/reconstruction-service/AGENTS.md`, and the spec.

- **English only.** All code, identifiers, comments, and documentation. No
  Spanish anywhere, including in scratch or debug code.
- **No `eval`, `exec`, or `compile`** reaches user input, in any module, ever
  — including throwaway scripts. The analytic path uses `ast.parse` (which
  parses without executing) plus an explicit node allow-list.
- **Allowed functions in analytic expressions:** `sin`, `cos`, `exp`, `pow`,
  `abs`. Nothing else, no exceptions.
- **Linear gain internally, dB only at the boundary.** `magnitudeDb` is
  converted to linear on entry and back on exit. A function that multiplies or
  divides two `*_db` values is a bug.
- **Angular resolution is 1 degree.** Views are 360 samples covering 0..359.
  The output grid is 181 x 360 (`theta` 0..180 inclusive, `phi` 0..359).
- **Output ordering:** row-major with theta as the outer index —
  `magnitudeDb[i * 360 + j]` for `theta = i`, `phi = j`. Pole rows hold 360
  identical values. Column 0 is not duplicated at the end of a row.
- **Output magnitudes** are finite dB normalized so the maximum is exactly
  `0.0`. No `null`, `NaN` or `-Infinity`.
- **`docs/data-schema.md` is the source of truth for the contract** and
  `docs/theory.md` for the mathematics. A change goes into the document
  first, then into code. An ambiguity gets an entry in `theory.md`'s
  interpretation decisions log — never a silent resolution in code.
- **Variable names in the kernels match `theory.md`:** `gv`, `gh`, `theta`,
  `phi`, `G_R`, `G_new`, `W`.
- **Named constants only.** Every threshold lives at module level with a
  comment explaining the measurement behind its value. A bare number inline in
  a function body is a defect.
- **Module shape.** One module = one pipeline step, pure functions in and out.
  No global state, no config reads, no disk access inside `reconstruction/`.
- **Paths resolve from `Path(__file__)`**, never from the working directory.
- **Tests are not optional.** A module with no assertions in `tests/` is not
  done, regardless of manual verification.
- **Test layout.** `pytest.ini` already sets `pythonpath = . tests`, so tests
  import as `from reconstruction.x import y` and `from conftest import z`.

## File Structure

| File | Responsibility |
|---|---|
| `docs/data-schema.md` | gains the fixed angular convention for views |
| `docs/theory.md` | decisions log closed; Section 2.5 corrected |
| `reconstruction/__init__.py` | package marker, no logic |
| `reconstruction/errors.py` | one exception type per failure class |
| `reconstruction/gain_units.py` | dB <-> linear, peak normalization |
| `reconstruction/transition.py` | `W_linear`, `W_cubic` |
| `reconstruction/frame_adapter.py` | plane to role, index arithmetic, arity |
| `reconstruction/view_gate.py` | strict input validation |
| `reconstruction/revolution.py` | revolution kernel |
| `reconstruction/pattern3d_writer.py` | grid to contract block, self-check |
| `reconstruction/methods.py` | method dispatch dictionary |
| `reconstruction/analytic.py` | sandboxed expression evaluation |
| `reconstruction/patent.py` | patent kernel |
| `reconstruction_pipeline.py` | orchestration, owns disk access |
| `reconstruct.py` | thin argparse shell |
| `tests/conftest.py` | gains reconstruction fixtures |
| `tests/test_*.py` | one test module per module above |

All paths are relative to `python/reconstruction-service/` unless they start
with `docs/`, which are relative to the repository root.

---

### Task 1: Close the documented contract

Documents before code: the repository's hard constraints require a schema or
theory change to land in its document first. This task writes no Python.

**Files:**
- Modify: `docs/data-schema.md`
- Modify: `docs/theory.md`

**Interfaces:**
- Consumes: nothing
- Produces: the angular convention every later task's index arithmetic
  assumes, and the decisions log entries that unblock the `patent` method

- [ ] **Step 1: Add the angular convention to `docs/data-schema.md`**

Insert this section immediately after the `## Fixed parameters` section and
before `## Schema versioning`:

```markdown
## View angular convention

`views[].pattern[].angleDeg` is measured **from the first axis of the
plane's name toward the second axis**, in the positive sense, with the
antenna at the origin of the same physical Z-up frame the 3D pattern block
uses.

| `plane` | 0 degrees | 90 degrees | direction at `angleDeg = a` |
|---|---|---|---|
| `XY` | `+X` | `+Y` | `(cos a, sin a, 0)` |
| `XZ` | `+X` | `+Z` | `(cos a, 0, sin a)` |
| `YZ` | `+Y` | `+Z` | `(0, cos a, sin a)` |

The rule is fixed, not carried per view: no field overrides it. Emitting
angles that comply is the responsibility of whatever produces the view. For
the image path that is the extraction pipeline in
`python/reconstruction-service`, through each manufacturer's angular offset
and direction.

Under this rule an `XY` view's `angleDeg` is exactly the `phi` of
`docs/theory.md`, and a vertical view's `angleDeg` is exactly that
document's `theta'`, so a consumer of a view needs no rotation step.
```

- [ ] **Step 2: Resolve the open item in `docs/theory.md` Section 2.1**

Replace this paragraph:

```markdown
**Open item, not yet resolved:** the patent's front/back mapping (Eq. 2
below) assumes a known relationship between the manufacturer's raw
angle convention (0-360 degrees, some starting direction, clockwise or
counterclockwise) and `theta`/`phi` as defined here. Our unified
contract's `angleDeg` does not currently encode direction or which
angle corresponds to boresight. This must be resolved (either a fixed
convention documented here, or an added metadata field) before the
patent method can be implemented correctly — do not assume a default
silently.
```

with:

```markdown
**Resolved:** the relationship between a view's raw `angleDeg` and
`theta`/`phi` is now fixed by the angular convention in
`docs/data-schema.md`: `angleDeg` runs from the first axis of the plane's
name toward the second. A vertical view's `angleDeg` is therefore exactly
the `theta'` of Section 2.2 and a horizontal view's is exactly the `phi` of
Section 2.3, so the front/back mapping below is index arithmetic rather
than a conversion. Emitting compliant angles is the producer's
responsibility, not the reconstruction's.
```

- [ ] **Step 3: State which half `revolution` sweeps, in `docs/theory.md` Section 1**

Append to Section 1, after the Cartesian mapping block:

````markdown
A vertical view holds two distinct elevation profiles — the front one on
the `phi = 0` meridian and the back one on `phi = 180`. The swept profile
`gv(theta)` is their **mean in linear gain**:

```
gv_sym(theta) = 0.5 * ( gv[(90 - theta) mod 360] + gv[(90 + theta) mod 360] )
```

When the antenna really is axially symmetric the two coincide and the mean
is exact. When it is not, the largest front-to-back difference in dB is
reported alongside the result as a direct measure of how far the symmetry
assumption is being violated.
````

- [ ] **Step 4: Correct the interpolation form in `docs/theory.md` Section 2.5**

Replace:

```
G_new(thetaP, phi) = [ gh(phi)/gh(0) - W(phi)*gh(180) ] * gv(thetaP)
                    + W(phi) * gv(180 - thetaP)
```

with:

```
G_new(thetaP, phi) = [ gh(phi)/gh(0) - W(phi)*gh(180)/gh(0) ] * gv(thetaP)
                    + W(phi) * gv(180 - thetaP)
```

and append this note directly below that block:

```markdown
The `/gh(0)` on the second term follows from expanding `G_R + delta` and is
required for the two forms to agree; an earlier revision of this document
omitted it. The additive form is what implementations must follow — the
form above is equivalent to it, and is used as a property test rather than
as the implementation.
```

- [ ] **Step 5: Update the interpretation decisions log in `docs/theory.md` Section 5**

Replace the row:

```
| Raw angle convention (direction, boresight zero) vs. `theta`/`phi` | Not yet defined in the unified contract | **Open — blocks implementation** |
```

with these rows:

```
| Raw angle convention (direction, boresight zero) vs. `theta`/`phi` | Fixed rule in `docs/data-schema.md`: `angleDeg` runs from the first axis of the plane name toward the second | Resolved |
| Which half of a vertical view `revolution` sweeps | The mean in linear gain of the front and back profiles, with their discrepancy reported | Resolved |
| Patent pole rows, which the hybrid formula leaves non-constant in `phi` | Set to the vertical view's own measured pole value, `gv[90]` and `gv[270]`; the residual jump to the adjacent row is reported as a diagnostic, not smoothed | Resolved |
| Sign of the hybrid estimate, which is not constrained to be positive | Negative values floored to the linear gain floor and counted as a diagnostic | Resolved |
| Vertical view in the `YZ` plane, whose meridian is `+Y` rather than `+X` | Boresight azimuth derived from the vertical view's plane: `XZ` gives 0 degrees, `YZ` gives 90 | Resolved |
```

- [ ] **Step 6: Verify no blocking item remains**

Run: `grep -n "Open — blocks implementation" docs/theory.md`
Expected: no output, exit status 1.

Run: `grep -c "W(phi)\*gh(180)/gh(0)" docs/theory.md`
Expected: `1`.

- [ ] **Step 7: Commit**

```bash
git add docs/data-schema.md docs/theory.md
git commit -m "docs: fix the view angular convention and close the decisions log

Adds the fixed angular convention for views to the data contract, which
resolves the item theory.md marked as blocking the patent method, and
records the decisions that document left undefined: which half of a
vertical view revolution sweeps, how the patent method's pole rows are
handled, the sign of the hybrid estimate, and the boresight azimuth of a
YZ vertical view. Corrects the missing /gh(0) in the interpolation form
of Section 2.5."
```

---

### Task 2: Package skeleton, errors, and gain units

**Files:**
- Create: `reconstruction/__init__.py`
- Create: `reconstruction/errors.py`
- Create: `reconstruction/gain_units.py`
- Test: `tests/test_gain_units.py`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `reconstruction.errors.ReconstructionError` and its five subclasses
    `ViewValidationError`, `ViewRoleError`, `AngleFrameError`,
    `ExpressionError`, `ContractViolationError`
  - `reconstruction.gain_units.LINEAR_GAIN_FLOOR: float`
  - `db_to_linear(magnitude_db) -> np.ndarray`
  - `linear_to_db(gain_linear) -> np.ndarray`
  - `normalize_to_peak(gain_linear) -> np.ndarray`

- [ ] **Step 1: Write the failing test**

Create `tests/test_gain_units.py`:

```python
# test_gain_units.py
import numpy as np
import pytest

from reconstruction.gain_units import (
    LINEAR_GAIN_FLOOR,
    db_to_linear,
    linear_to_db,
    normalize_to_peak,
)


def test_zero_db_is_unit_linear_gain():
    assert db_to_linear(0.0) == pytest.approx(1.0)


def test_minus_ten_db_is_one_tenth_power_ratio():
    """The power-ratio convention of docs/theory.md, not the amplitude one."""
    assert db_to_linear(-10.0) == pytest.approx(0.1)


def test_db_survives_a_round_trip():
    values = np.array([0.0, -3.0, -12.5, -40.0])
    assert linear_to_db(db_to_linear(values)) == pytest.approx(values)


def test_zero_linear_gain_hits_the_floor_instead_of_minus_infinity():
    """The contract forbids -Infinity, so log10 is never handed a zero."""
    assert linear_to_db(0.0) == pytest.approx(10.0 * np.log10(LINEAR_GAIN_FLOOR))
    assert np.isfinite(linear_to_db(0.0))


def test_normalization_puts_the_peak_at_exactly_one():
    normalized = normalize_to_peak(np.array([0.25, 0.5, 2.0]))
    assert normalized.max() == 1.0
    assert normalized == pytest.approx([0.125, 0.25, 1.0])


def test_normalizing_a_dead_pattern_raises():
    with pytest.raises(ValueError, match="peak linear gain"):
        normalize_to_peak(np.zeros(4))
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_gain_units.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/__init__.py` as an empty file (a package marker; the
module's conventions keep logic out of it).

Create `reconstruction/errors.py`:

```python
# errors.py
"""
One exception type per failure class. The split exists so the HTTP layer that
wraps this package later can map user error to 4xx and a broken invariant to
5xx without inspecting messages.
"""


class ReconstructionError(Exception):
    """Base for every error this package raises."""


class ViewValidationError(ReconstructionError):
    """A view's samples are unusable as they stand: missing, non-finite,
    degenerate, or carrying a peak that looks like an extraction leak."""


class ViewRoleError(ReconstructionError):
    """The set of views does not match what the chosen method requires."""


class AngleFrameError(ReconstructionError):
    """A view's angular sampling is not the contract's fixed 1-degree grid."""


class ExpressionError(ReconstructionError):
    """A user-submitted analytic expression is not evaluable under the
    allow-list, or produces something that is not a radiation pattern."""


class ContractViolationError(ReconstructionError):
    """
    The block this package emitted violates docs/data-schema.md. This means a
    bug in this service rather than bad input, which is why it is separate
    from every other error here.
    """
```

Create `reconstruction/gain_units.py`:

```python
# gain_units.py
"""
Conversion between the contract's dB and the linear gain every kernel works
in. This module and pattern3d_writer are the only two places in the package
that may hold dB values.
"""
import numpy as np

# Floor applied to linear gain before log10, from docs/theory.md. Without it a
# value that numerical noise drove to zero emits -inf, which
# docs/data-schema.md forbids. 1e-6 linear is -60 dB, far below the dynamic
# range any rasterized datasheet plot resolves.
LINEAR_GAIN_FLOOR = 1e-6


def db_to_linear(magnitude_db):
    """Power-ratio convention, per docs/theory.md: 10 ** (dB / 10)."""
    return np.power(10.0, np.asarray(magnitude_db, dtype=float) / 10.0)


def linear_to_db(gain_linear):
    """Inverse of db_to_linear, with LINEAR_GAIN_FLOOR applied before log10."""
    floored = np.maximum(np.asarray(gain_linear, dtype=float), LINEAR_GAIN_FLOOR)
    return 10.0 * np.log10(floored)


def normalize_to_peak(gain_linear):
    """
    Scale linear gain so its maximum is exactly 1.0, which after conversion is
    the 0 dB maximum docs/data-schema.md requires.
    """
    gain = np.asarray(gain_linear, dtype=float)
    peak = float(gain.max())
    if peak <= 0.0:
        raise ValueError(
            f"cannot normalize: peak linear gain is {peak}, expected a positive value"
        )
    return gain / peak
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_gain_units.py -v`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add python/reconstruction-service/reconstruction/ python/reconstruction-service/tests/test_gain_units.py
git commit -m "feat(reconstruction): add the package skeleton, errors, and gain units

dB enters and leaves through this module only; every kernel between the
gate and the writer works in linear gain."
```

---

### Task 3: Transition weight function

**Files:**
- Create: `reconstruction/transition.py`
- Test: `tests/test_transition.py`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `w_linear(phi_deg) -> np.ndarray` (theory.md Equation 12)
  - `w_cubic(phi_deg) -> np.ndarray` (theory.md Equation 13)
  - `DEFAULT_TRANSITION` — bound to `w_cubic`

- [ ] **Step 1: Write the failing test**

Create `tests/test_transition.py`:

```python
# test_transition.py
"""
Property tests for W(phi), docs/theory.md Section 2.6. The requirements are
stated there: 0 at phi=0, 1 at phi=180, monotonic in between, and symmetric
back down to 0 at phi=360.
"""
import numpy as np
import pytest

from reconstruction.transition import DEFAULT_TRANSITION, w_cubic, w_linear

WEIGHTS = (w_linear, w_cubic)


@pytest.mark.parametrize("weight", WEIGHTS)
def test_anchors(weight):
    assert weight(0.0) == pytest.approx(0.0)
    assert weight(180.0) == pytest.approx(1.0)
    assert weight(360.0) == pytest.approx(0.0)


@pytest.mark.parametrize("weight", WEIGHTS)
def test_monotonic_over_the_first_half(weight):
    values = weight(np.arange(0, 181))
    assert np.all(np.diff(values) >= -1e-12)


@pytest.mark.parametrize("weight", WEIGHTS)
def test_symmetric_about_180(weight):
    phi = np.arange(0, 361)
    assert weight(phi) == pytest.approx(weight(360 - phi))


@pytest.mark.parametrize("weight", WEIGHTS)
def test_stays_within_the_unit_interval(weight):
    values = weight(np.arange(0, 360))
    assert values.min() >= 0.0
    assert values.max() <= 1.0


def test_cubic_is_flat_at_both_anchors():
    """
    The reason theory.md Section 2.6 prefers the cubic: zero slope at phi=0
    and phi=180 is what removes the heart-shaped artifacts the linear ramp
    leaves behind.
    """
    assert w_cubic(1.0) - w_cubic(0.0) == pytest.approx(0.0, abs=1e-4)
    assert w_cubic(180.0) - w_cubic(179.0) == pytest.approx(0.0, abs=1e-4)


def test_linear_is_not_flat_at_the_anchors():
    """Guards the contrast above: if this ever passes, the two are the same."""
    assert w_linear(1.0) - w_linear(0.0) > 1e-3


def test_the_default_is_the_cubic():
    """theory.md Section 2.6 makes the cubic the default explicitly."""
    assert DEFAULT_TRANSITION is w_cubic


@pytest.mark.parametrize("weight", WEIGHTS)
def test_wraps_past_a_full_turn(weight):
    assert weight(370.0) == pytest.approx(weight(10.0))
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_transition.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.transition'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/transition.py`:

```python
# transition.py
"""
Transition weight function W(phi), docs/theory.md Section 2.6.

W generalizes the back-lobe correction from the back meridian to every
azimuth. It must be 0 at phi=0, 1 at phi=180, monotonic in between, and
symmetric back down to 0 at phi=360.
"""
import numpy as np


def w_linear(phi_deg):
    """Equation 12: the triangular ramp."""
    phi = np.mod(np.asarray(phi_deg, dtype=float), 360.0)
    return np.where(phi <= 180.0, phi / 180.0, (360.0 - phi) / 180.0)


def w_cubic(phi_deg):
    """
    Equation 13: cubic smoothstep over the linear ramp. Its zero slope at both
    phi=0 and phi=180 is what makes transitions smooth where the linear ramp
    produces the heart-shaped artifacts the patent describes.
    """
    ramp = w_linear(phi_deg)
    return 3.0 * ramp ** 2 - 2.0 * ramp ** 3


# docs/theory.md Section 2.6 makes the cubic the default, and requires a
# specific validation case showing it performs worse before falling back to
# the linear form for a given antenna.
DEFAULT_TRANSITION = w_cubic
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_transition.py -v`
Expected: 13 passed (each parametrized case counts once per weight function).

- [ ] **Step 5: Commit**

```bash
git add python/reconstruction-service/reconstruction/transition.py python/reconstruction-service/tests/test_transition.py
git commit -m "feat(reconstruction): add the transition weight function

Both forms from theory.md Section 2.6, with the cubic as the default and
its flat anchors pinned by a test, since that flatness is the whole
reason the document prefers it."
```

---

### Task 4: Frame adapter

**Files:**
- Create: `reconstruction/frame_adapter.py`
- Test: `tests/test_frame_adapter.py`

**Interfaces:**
- Consumes: `reconstruction.errors.AngleFrameError`, `ViewRoleError`
- Produces:
  - `HORIZONTAL_PLANE = "XY"`, `VERTICAL_PLANES = ("XZ", "YZ")`
  - `BORESIGHT_AZIMUTH_DEG = {"XZ": 0, "YZ": 90}`
  - `THETA_COUNT = 181`, `PHI_COUNT = 360`, `SAMPLE_COUNT = 360`
  - `role_of(plane) -> str` returning `"gv"` or `"gh"`
  - `elevation_from_polar(theta_deg) -> np.ndarray`
  - `front_index(theta_deg) -> np.ndarray`
  - `back_index(theta_deg) -> np.ndarray`
  - `pattern_to_db_array(pattern) -> list` of 360 `float | None`
  - `assign_roles(views, method) -> dict` keyed `"gv"` / `"gh"`

- [ ] **Step 1: Write the failing test**

Create `tests/test_frame_adapter.py`:

```python
# test_frame_adapter.py
"""
The index arithmetic here replaces the front/back mapping table of
docs/theory.md Section 2.2. The first test checks it against all four cases
that section lists, in that section's own elevation terms, so the two can
never drift apart silently.
"""
import numpy as np
import pytest

from reconstruction.errors import AngleFrameError, ViewRoleError
from reconstruction.frame_adapter import (
    BORESIGHT_AZIMUTH_DEG,
    PHI_COUNT,
    SAMPLE_COUNT,
    THETA_COUNT,
    assign_roles,
    back_index,
    elevation_from_polar,
    front_index,
    pattern_to_db_array,
    role_of,
)


def make_pattern(magnitudes_db=None, angles=None):
    magnitudes_db = magnitudes_db if magnitudes_db is not None else [-1.0] * SAMPLE_COUNT
    angles = angles if angles is not None else [float(i) for i in range(SAMPLE_COUNT)]
    return [
        {"angleDeg": angle, "magnitudeDb": magnitude}
        for angle, magnitude in zip(angles, magnitudes_db)
    ]


def test_grid_dimensions_match_the_contract():
    assert (THETA_COUNT, PHI_COUNT) == (181, 360)


@pytest.mark.parametrize(
    "theta, expected_front, expected_back",
    [
        (0, 90, 90),      # +Z pole: both meridians meet at the same sample
        (30, 60, 120),    # theory.md 2.2 upper: theta' = elevation / 180 - elevation
        (90, 0, 180),     # equator: boresight and its opposite
        (120, 330, 210),  # theory.md 2.2 lower: theta' = 360 + elevation / 180 - elevation
        (180, 270, 270),  # -Z pole
    ],
)
def test_index_arithmetic_matches_theory_section_2_2(theta, expected_front, expected_back):
    assert int(front_index(theta)) == expected_front
    assert int(back_index(theta)) == expected_back


def test_index_arithmetic_reproduces_theory_section_2_2_in_its_own_terms():
    """
    Section 2.2 is written in elevation. Restating its four branches here and
    checking them against the polar-angle implementation is what keeps the
    translation honest.
    """
    for theta in range(THETA_COUNT):
        elevation = float(elevation_from_polar(theta))
        expected_front = elevation if elevation >= 0 else 360 + elevation
        expected_back = 180 - elevation
        assert int(front_index(theta)) == int(round(expected_front)) % 360
        assert int(back_index(theta)) == int(round(expected_back)) % 360


def test_both_meridians_meet_at_each_pole():
    """What makes the pole value of a vertical view unambiguous."""
    assert int(front_index(0)) == int(back_index(0))
    assert int(front_index(180)) == int(back_index(180))


def test_index_arithmetic_is_vectorized():
    theta = np.arange(THETA_COUNT)
    assert front_index(theta).shape == (THETA_COUNT,)
    assert back_index(theta).shape == (THETA_COUNT,)


def test_roles_follow_the_plane():
    assert role_of("XY") == "gh"
    assert role_of("XZ") == "gv"
    assert role_of("YZ") == "gv"


def test_an_unknown_plane_is_rejected():
    with pytest.raises(ViewRoleError, match="unknown plane"):
        role_of("ZZ")


def test_boresight_azimuth_follows_the_vertical_plane():
    """A YZ view's meridian is +Y, which is phi=90, not phi=0."""
    assert BORESIGHT_AZIMUTH_DEG == {"XZ": 0, "YZ": 90}


def test_revolution_accepts_one_vertical_view():
    roles = assign_roles([{"plane": "XZ", "pattern": make_pattern()}], "revolution")
    assert set(roles) == {"gv"}


def test_revolution_rejects_a_lone_horizontal_view():
    """An azimuth cut carries no elevation information at all."""
    with pytest.raises(ViewRoleError, match="revolution requires exactly one vertical"):
        assign_roles([{"plane": "XY", "pattern": make_pattern()}], "revolution")


def test_patent_accepts_one_view_of_each_role():
    roles = assign_roles(
        [
            {"plane": "XZ", "pattern": make_pattern()},
            {"plane": "XY", "pattern": make_pattern()},
        ],
        "patent",
    )
    assert set(roles) == {"gv", "gh"}


def test_patent_rejects_two_views_of_the_same_role():
    """theory.md Section 2.1: the two views are not interchangeable."""
    with pytest.raises(ViewRoleError, match="share the 'gv' role"):
        assign_roles(
            [
                {"plane": "XZ", "pattern": make_pattern()},
                {"plane": "YZ", "pattern": make_pattern()},
            ],
            "patent",
        )


def test_patent_rejects_a_single_view():
    with pytest.raises(ViewRoleError, match="patent requires"):
        assign_roles([{"plane": "XZ", "pattern": make_pattern()}], "patent")


def test_an_unknown_method_is_rejected():
    with pytest.raises(ViewRoleError, match="unknown reconstruction method"):
        assign_roles([{"plane": "XZ", "pattern": make_pattern()}], "spherical")


def test_pattern_converts_to_a_360_element_array():
    values = pattern_to_db_array(make_pattern())
    assert len(values) == SAMPLE_COUNT
    assert values[0] == -1.0


def test_nulls_survive_conversion_for_the_gate_to_reject():
    """Repairing them is not this package's job."""
    magnitudes = [-1.0] * SAMPLE_COUNT
    magnitudes[7] = None
    assert pattern_to_db_array(make_pattern(magnitudes))[7] is None


def test_a_short_pattern_is_rejected():
    with pytest.raises(AngleFrameError, match="360 samples"):
        pattern_to_db_array(make_pattern()[:359])


def test_angles_off_the_1_degree_grid_are_rejected():
    angles = [float(i) for i in range(SAMPLE_COUNT)]
    angles[5] = 5.5
    with pytest.raises(AngleFrameError, match="1-degree steps"):
        pattern_to_db_array(make_pattern(angles=angles))
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_frame_adapter.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.frame_adapter'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/frame_adapter.py`:

```python
# frame_adapter.py
"""
Maps a contract view onto the quantities docs/theory.md works with.

Under the angular convention in docs/data-schema.md, angleDeg runs from the
first axis of the plane's name toward the second. That makes a horizontal
view's angleDeg exactly theory.md's phi and a vertical view's angleDeg
exactly its theta', so nothing here rotates anything: it is role assignment
and index arithmetic.
"""
import numpy as np

from reconstruction.errors import AngleFrameError, ViewRoleError

HORIZONTAL_PLANE = "XY"
VERTICAL_PLANES = ("XZ", "YZ")

# Azimuth of the meridian a vertical view lies in. Under the angular
# convention an XZ view's front meridian is +X (phi=0) and a YZ view's is +Y
# (phi=90). theory.md Section 2.1 assumes the former; this carries the latter.
BORESIGHT_AZIMUTH_DEG = {"XZ": 0, "YZ": 90}

# The output grid of docs/data-schema.md: theta 0..180 inclusive, phi 0..359.
THETA_COUNT = 181
PHI_COUNT = 360

# Samples in a view, fixed at 1 degree over 0..359 by the contract.
SAMPLE_COUNT = 360


def role_of(plane):
    """Which of theory.md's two roles a view in this plane fills."""
    if plane == HORIZONTAL_PLANE:
        return "gh"
    if plane in VERTICAL_PLANES:
        return "gv"
    raise ViewRoleError(
        f"unknown plane '{plane}'; expected one of "
        f"{HORIZONTAL_PLANE}, {', '.join(VERTICAL_PLANES)}"
    )


def elevation_from_polar(theta_deg):
    """
    Elevation above the equator, which is how docs/theory.md writes its
    formulas, from the polar angle the contract uses. This is the single
    bridge between the two conventions; the index helpers below are expressed
    in the contract's frame and checked against this one in the tests.
    """
    return 90.0 - np.asarray(theta_deg, dtype=float)


def front_index(theta_deg):
    """
    Index into a vertical view for the front meridian at polar angle theta.
    The view's direction at angleDeg a is (cos a, 0, sin a) for XZ, whose
    polar angle is 90 - a, so a = 90 - theta. The modulo carries the southern
    hemisphere, which theory.md Section 2.2 writes as theta' = 360 + elevation.
    """
    return np.mod(90 - np.asarray(theta_deg), 360)


def back_index(theta_deg):
    """
    Index for the back meridian, 180 degrees away in azimuth. Matches
    theory.md Section 2.2's theta' = 180 - elevation.
    """
    return np.mod(90 + np.asarray(theta_deg), 360)


def pattern_to_db_array(pattern):
    """
    Turn a contract `pattern` list into a 360-element list of dB values
    indexed by integer degree.

    Null magnitudes pass through untouched: rejecting them is the gate's job
    and repairing them is nobody's job in this package.
    """
    if len(pattern) != SAMPLE_COUNT:
        raise AngleFrameError(
            f"expected {SAMPLE_COUNT} samples at 1-degree resolution, "
            f"got {len(pattern)}"
        )

    angles = [float(sample["angleDeg"]) for sample in pattern]
    if angles != [float(degree) for degree in range(SAMPLE_COUNT)]:
        raise AngleFrameError(
            "pattern angles must be 0..359 in 1-degree steps, in ascending order"
        )

    return [sample["magnitudeDb"] for sample in pattern]


def assign_roles(views, method):
    """
    Check the view set against what the method requires and return the views
    keyed by role.

    revolution takes exactly one vertical view: a horizontal cut carries no
    elevation information, so nothing 3D can be reconstructed from one alone.
    patent takes exactly one of each role, per theory.md Section 2.1 — the two
    views are not interchangeable inputs to the same formula.
    """
    roles = {}
    for view in views:
        role = role_of(view["plane"])
        if role in roles:
            raise ViewRoleError(
                f"two views share the '{role}' role ({roles[role]['plane']} and "
                f"{view['plane']}); each role accepts exactly one view"
            )
        roles[role] = view

    planes = [view["plane"] for view in views]
    if method == "revolution":
        if set(roles) != {"gv"}:
            raise ViewRoleError(
                "revolution requires exactly one vertical view "
                f"({' or '.join(VERTICAL_PLANES)}); got {planes}"
            )
    elif method == "patent":
        if set(roles) != {"gv", "gh"}:
            raise ViewRoleError(
                "patent requires one vertical view "
                f"({' or '.join(VERTICAL_PLANES)}) and one horizontal view "
                f"({HORIZONTAL_PLANE}); got {planes}"
            )
    else:
        raise ViewRoleError(f"unknown reconstruction method '{method}'")

    return roles
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_frame_adapter.py -v`
Expected: 22 passed.

- [ ] **Step 5: Commit**

```bash
git add python/reconstruction-service/reconstruction/frame_adapter.py python/reconstruction-service/tests/test_frame_adapter.py
git commit -m "feat(reconstruction): add the frame adapter

Role assignment and the index arithmetic that replaces theory.md Section
2.2's front/back mapping table, checked against all four of that
section's branches in its own elevation terms."
```

---

### Task 5: Strict input gate

**Files:**
- Create: `reconstruction/view_gate.py`
- Test: `tests/test_view_gate.py`

**Interfaces:**
- Consumes: `reconstruction.errors.ViewValidationError`
- Produces:
  - `PEAK_NEIGHBOURHOOD_DEG = 5`, `MAX_PEAK_EXCESS_DB = 6.0`,
    `MIN_DYNAMIC_RANGE_DB = 1.0`
  - `validate_view_db(magnitudes_db, plane) -> np.ndarray` of 360 floats

- [ ] **Step 1: Write the failing test**

Create `tests/test_view_gate.py`:

```python
# test_view_gate.py
"""
The gate rejects and never repairs. The real-data cases at the bottom are
regressions: they pin the five extraction outputs exactly as they stand
today, so recalibrating a manufacturer surfaces as a test that changes
rather than as output nobody inspects.
"""
import json

import numpy as np
import pytest

from conftest import SERVICE_ROOT
from reconstruction.errors import ViewValidationError
from reconstruction.frame_adapter import SAMPLE_COUNT, pattern_to_db_array
from reconstruction.view_gate import (
    MAX_PEAK_EXCESS_DB,
    MIN_DYNAMIC_RANGE_DB,
    PEAK_NEIGHBOURHOOD_DEG,
    validate_view_db,
)


def smooth_pattern_db():
    """A clean cardioid in dB: one broad lobe, no gaps, no spikes."""
    angles = np.radians(np.arange(SAMPLE_COUNT))
    linear = 0.5 * (1.0 + np.cos(angles)) + 0.01
    return list(10.0 * np.log10(linear / linear.max()))


def test_a_clean_view_passes_and_returns_an_array():
    values = validate_view_db(smooth_pattern_db(), "XZ")
    assert isinstance(values, np.ndarray)
    assert values.shape == (SAMPLE_COUNT,)


def test_a_missing_magnitude_is_rejected():
    magnitudes = smooth_pattern_db()
    magnitudes[42] = None
    with pytest.raises(ViewValidationError, match="missing magnitudes"):
        validate_view_db(magnitudes, "XZ")


def test_the_error_names_the_offending_angles():
    magnitudes = smooth_pattern_db()
    magnitudes[42] = None
    with pytest.raises(ViewValidationError, match="42"):
        validate_view_db(magnitudes, "XZ")


def test_a_non_finite_magnitude_is_rejected():
    magnitudes = smooth_pattern_db()
    magnitudes[3] = float("nan")
    with pytest.raises(ViewValidationError, match="non-finite"):
        validate_view_db(magnitudes, "XZ")


def test_a_flat_view_is_rejected_as_carrying_no_pattern():
    with pytest.raises(ViewValidationError, match="carries no pattern"):
        validate_view_db([5.0] * SAMPLE_COUNT, "XY")


def test_a_view_just_above_the_range_floor_passes():
    """Pins the threshold from the passing side, not only the failing one."""
    magnitudes = [0.0] * SAMPLE_COUNT
    magnitudes[0] = -(MIN_DYNAMIC_RANGE_DB + 0.5)
    validate_view_db(magnitudes, "XY")


def test_an_isolated_spike_is_rejected_as_an_extraction_leak():
    magnitudes = smooth_pattern_db()
    magnitudes[200] = max(magnitudes) + MAX_PEAK_EXCESS_DB + 5.0
    with pytest.raises(ViewValidationError, match="suspected extraction leak"):
        validate_view_db(magnitudes, "XZ")


def test_a_genuine_broad_lobe_is_not_mistaken_for_a_spike():
    """
    The peak of a smooth lobe sits within a fraction of a dB of its
    neighbours, so the leak test must leave it alone.
    """
    validate_view_db(smooth_pattern_db(), "XZ")


def test_the_neighbourhood_wraps_around_zero():
    """A peak at angle 1 must be compared against 356..6, not clipped."""
    magnitudes = smooth_pattern_db()
    rotated = magnitudes[-1:] + magnitudes[:-1]
    validate_view_db(rotated, "XZ")


def test_the_neighbourhood_is_five_degrees_either_side():
    assert PEAK_NEIGHBOURHOOD_DEG == 5


def load_extraction_view(stem):
    path = SERVICE_ROOT / "output" / "json" / f"{stem}.json"
    if not path.is_file():
        pytest.skip(f"{path} is not available")
    document = json.load(path.open(encoding="utf-8"))
    view = document["views"][0]
    return pattern_to_db_array(view["pattern"]), view["plane"]


def test_rf_elements_passes_the_gate():
    """The one extraction that is currently good enough to reconstruct."""
    magnitudes, plane = load_extraction_view("rf-elements-1")
    values = validate_view_db(magnitudes, plane)
    assert values.shape == (SAMPLE_COUNT,)


@pytest.mark.parametrize(
    "stem, reason",
    [
        ("taoglas-1", "suspected extraction leak"),
        ("quectel-1", "missing magnitudes"),
        ("alpha-wireless-1", "missing magnitudes"),
        ("molex-1", "missing magnitudes"),
    ],
)
def test_the_other_extractions_are_rejected_for_a_named_reason(stem, reason):
    magnitudes, plane = load_extraction_view(stem)
    with pytest.raises(ViewValidationError, match=reason):
        validate_view_db(magnitudes, plane)
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_view_gate.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.view_gate'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/view_gate.py`:

```python
# view_gate.py
"""
Strict validation of an extracted view.

This module rejects and never repairs. A reconstruction that mixed extracted
data with data it invented would make the CP-07 comparison metrics measure the
repair as much as the method. Repair belongs to the extraction pipeline
(modules/polar_sampler.fill_angular_gaps) or to recalibrating the
manufacturer.
"""
import numpy as np

from reconstruction.errors import ViewValidationError

# Half-width of the window the global peak is compared against. Five degrees
# is the same span modules/polar_sampler.fill_angular_gaps already treats as
# an interpolatable sampling artifact, so a leak narrower than a real lobe is
# caught here while a genuine narrow main lobe is not.
PEAK_NEIGHBOURHOOD_DEG = 5

# How far the peak may sit above the median of that window before it is read
# as a colour leak rather than signal. Measured against the current
# extractions: output/json/taoglas-1.json peaks 11.36 dB above its
# neighbourhood, where a colour range leaked onto the outer graticule, while
# output/json/rf-elements-1.json peaks 0.00 dB above its own.
MAX_PEAK_EXCESS_DB = 6.0

# A view whose whole trace reads one value carries no pattern. Measured
# against output/json/molex-1.json, whose surviving samples are all exactly
# 5.0 dB, the clamp at the top of its calibration scale.
MIN_DYNAMIC_RANGE_DB = 1.0


def validate_view_db(magnitudes_db, plane):
    """
    Return the view as a float array, or raise ViewValidationError naming what
    is wrong and where.
    """
    missing = [i for i, value in enumerate(magnitudes_db) if value is None]
    if missing:
        raise ViewValidationError(
            f"{plane} view has {len(missing)} missing magnitudes at angles "
            f"{_summarize(missing)}; reconstruction needs a complete pattern, "
            f"and repairing one is the extraction pipeline's job"
        )

    values = np.asarray(magnitudes_db, dtype=float)

    non_finite = np.flatnonzero(~np.isfinite(values)).tolist()
    if non_finite:
        raise ViewValidationError(
            f"{plane} view has non-finite magnitudes at angles "
            f"{_summarize(non_finite)}"
        )

    dynamic_range = float(values.max() - values.min())
    if dynamic_range < MIN_DYNAMIC_RANGE_DB:
        raise ViewValidationError(
            f"{plane} view spans only {dynamic_range:.2f} dB, below the "
            f"{MIN_DYNAMIC_RANGE_DB} dB minimum: it carries no pattern"
        )

    peak = int(np.argmax(values))
    excess = float(values[peak] - np.median(_neighbourhood(values, peak)))
    if excess > MAX_PEAK_EXCESS_DB:
        raise ViewValidationError(
            f"{plane} view peak at {peak} deg sits {excess:.2f} dB above the "
            f"median of its +/-{PEAK_NEIGHBOURHOOD_DEG} deg neighbourhood, "
            f"above the {MAX_PEAK_EXCESS_DB} dB limit: this is a suspected "
            f"extraction leak rather than a lobe"
        )

    return values


def _neighbourhood(values, index):
    """The samples within PEAK_NEIGHBOURHOOD_DEG of index, wrapping at 360."""
    offsets = np.arange(-PEAK_NEIGHBOURHOOD_DEG, PEAK_NEIGHBOURHOOD_DEG + 1)
    return values[np.mod(index + offsets, values.size)]


def _summarize(indices, limit=8):
    shown = ", ".join(str(index) for index in indices[:limit])
    if len(indices) <= limit:
        return shown
    return f"{shown}, ... ({len(indices)} total)"
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_view_gate.py -v`
Expected: 15 passed.

- [ ] **Step 5: Commit**

```bash
git add python/reconstruction-service/reconstruction/view_gate.py python/reconstruction-service/tests/test_view_gate.py
git commit -m "feat(reconstruction): add the strict view gate

Rejects incomplete, degenerate, or leak-peaked views instead of
repairing them, with the five current extractions pinned as regressions
so a recalibration shows up as a test change."
```

---

### Task 6: Revolution kernel

**Files:**
- Create: `reconstruction/revolution.py`
- Modify: `tests/conftest.py` (append the reconstruction fixtures)
- Test: `tests/test_revolution.py`

**Interfaces:**
- Consumes: `frame_adapter.front_index`, `back_index`, `THETA_COUNT`,
  `PHI_COUNT`; `gain_units.linear_to_db`
- Produces:
  - `SYMMETRY_ASSUMPTION = "axial"`
  - `symmetric_profile(gv_linear) -> np.ndarray` of length 181
  - `front_back_discrepancy_db(gv_linear) -> float`
  - `build_grid(gv_linear) -> np.ndarray` of shape (181, 360)
- Also produces, in `tests/conftest.py`:
  - `polar_angle_of_vertical_index(angle_deg) -> np.ndarray`
  - `dipole_vertical_view_linear() -> np.ndarray` of length 360
  - `constant_horizontal_view_linear(value=1.0) -> np.ndarray`

- [ ] **Step 1: Add the shared fixtures**

Append to `tests/conftest.py`:

```python
# --- Reconstruction fixtures -------------------------------------------------
# These build gain arrays rather than images. A vertical view is indexed by the
# contract's angleDeg: 0 degrees at the first axis of the plane's name, 90
# degrees at the second (docs/data-schema.md).


def polar_angle_of_vertical_index(angle_deg):
    """
    Polar angle from +Z, in degrees, of the direction a vertical view's
    angleDeg points at. For XZ that direction is (cos a, 0, sin a), whose z
    component is sin(a), so the polar angle is arccos(sin(a)).
    """
    radians = np.radians(np.asarray(angle_deg, dtype=float))
    return np.degrees(np.arccos(np.sin(radians)))


def dipole_vertical_view_linear():
    """
    A half-wave dipole aligned with Z, as a 360-sample vertical view in linear
    gain. Its front and back profiles are identical by construction, which is
    what makes it the reference case for the revolution method.
    """
    theta = np.radians(polar_angle_of_vertical_index(np.arange(360)))
    sin_theta = np.sin(theta)
    field = np.zeros_like(theta)
    lit = sin_theta > 1e-12
    field[lit] = np.cos(np.pi / 2 * np.cos(theta[lit])) / sin_theta[lit]
    return field ** 2


def constant_horizontal_view_linear(value=1.0):
    """An omnidirectional azimuth cut: the degenerate horizontal pattern."""
    return np.full(360, float(value))
```

- [ ] **Step 2: Write the failing test**

Create `tests/test_revolution.py`:

```python
# test_revolution.py
import numpy as np
import pytest

from conftest import dipole_vertical_view_linear, polar_angle_of_vertical_index
from reconstruction.frame_adapter import PHI_COUNT, THETA_COUNT
from reconstruction.gain_units import db_to_linear
from reconstruction.revolution import (
    SYMMETRY_ASSUMPTION,
    build_grid,
    front_back_discrepancy_db,
    symmetric_profile,
)


def test_the_symmetry_assumption_is_labelled():
    """A revolution result must never be presented as method-agnostic."""
    assert SYMMETRY_ASSUMPTION == "axial"


def test_the_profile_covers_the_whole_polar_range():
    profile = symmetric_profile(dipole_vertical_view_linear())
    assert profile.shape == (THETA_COUNT,)


def test_the_poles_take_the_view_s_own_pole_samples():
    gv = dipole_vertical_view_linear()
    profile = symmetric_profile(gv)
    assert profile[0] == pytest.approx(gv[90])
    assert profile[THETA_COUNT - 1] == pytest.approx(gv[270])


def test_a_symmetric_view_is_swept_unchanged():
    """The dipole's front and back profiles are identical, so the mean is a
    no-op and the swept profile is the measured one."""
    gv = dipole_vertical_view_linear()
    theta = np.arange(THETA_COUNT)
    front = gv[np.mod(90 - theta, 360)]
    assert symmetric_profile(gv) == pytest.approx(front)


def test_a_symmetric_view_reports_no_discrepancy():
    assert front_back_discrepancy_db(dipole_vertical_view_linear()) == pytest.approx(
        0.0, abs=1e-9
    )


def test_an_injected_asymmetry_is_reported_in_db():
    """The diagnostic is the point of the mean: it measures the violation."""
    gv = dipole_vertical_view_linear() + 0.05
    gv[180] = gv[180] * db_to_linear(-4.0)  # theta = 90 on the back meridian
    assert front_back_discrepancy_db(gv) == pytest.approx(4.0, abs=1e-6)


def test_the_grid_matches_the_contract_shape():
    grid = build_grid(dipole_vertical_view_linear())
    assert grid.shape == (THETA_COUNT, PHI_COUNT)


def test_every_row_is_constant_in_azimuth():
    """That is what "swept around Z" means; the pole rows follow from it."""
    grid = build_grid(dipole_vertical_view_linear())
    assert np.all(grid.max(axis=1) == grid.min(axis=1))


def test_the_dipole_produces_a_toroid():
    """Maximum at the equator, null at both poles."""
    grid = build_grid(dipole_vertical_view_linear())
    assert int(np.argmax(grid[:, 0])) == 90
    assert grid[0, 0] == pytest.approx(0.0, abs=1e-12)
    assert grid[THETA_COUNT - 1, 0] == pytest.approx(0.0, abs=1e-12)


def test_the_profile_tracks_the_analytic_dipole():
    """Cross-checks the index arithmetic against the closed form."""
    grid = build_grid(dipole_vertical_view_linear())
    theta = np.radians(np.arange(1, THETA_COUNT - 1))
    expected = (np.cos(np.pi / 2 * np.cos(theta)) / np.sin(theta)) ** 2
    assert grid[1:-1, 0] == pytest.approx(expected)


def test_the_fixture_index_helper_agrees_with_the_frame():
    """Guards the fixture itself: angleDeg 90 must point at the +Z pole."""
    assert polar_angle_of_vertical_index(90) == pytest.approx(0.0)
    assert polar_angle_of_vertical_index(270) == pytest.approx(180.0)
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_revolution.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.revolution'`.

- [ ] **Step 4: Write the implementation**

Create `reconstruction/revolution.py`:

```python
# revolution.py
"""
Revolution method: sweep a vertical cut around the Z axis, docs/theory.md
Section 1.

This is a strong simplifying assumption, not an equivalent-accuracy
alternative to the patent method. SYMMETRY_ASSUMPTION travels with the result
so a consumer can say so, and front_back_discrepancy_db measures how far the
assumption is from holding for this particular view.
"""
import numpy as np

from reconstruction.frame_adapter import (
    PHI_COUNT,
    THETA_COUNT,
    back_index,
    front_index,
)
from reconstruction.gain_units import linear_to_db

SYMMETRY_ASSUMPTION = "axial"


def symmetric_profile(gv_linear):
    """
    The elevation profile that gets swept: the mean in linear gain of the
    vertical view's front and back profiles.

    theory.md Section 1 does not say which half of the 360-degree loop is
    swept, and a view holds two distinct profiles. Averaging uses all the
    extracted data and is exact when the antenna really is axially symmetric.
    """
    theta = np.arange(THETA_COUNT)
    return 0.5 * (gv_linear[front_index(theta)] + gv_linear[back_index(theta)])


def front_back_discrepancy_db(gv_linear):
    """
    Largest front-to-back difference in dB across the elevation range: a
    direct measure of how badly the axial symmetry assumption is violated.
    """
    theta = np.arange(THETA_COUNT)
    front_db = linear_to_db(gv_linear[front_index(theta)])
    back_db = linear_to_db(gv_linear[back_index(theta)])
    return float(np.max(np.abs(front_db - back_db)))


def build_grid(gv_linear):
    """
    G(theta, phi) = gv_sym(theta) for every phi. Pole rows come out constant
    by construction, as docs/data-schema.md requires.
    """
    profile = symmetric_profile(gv_linear)
    return np.repeat(profile[:, np.newaxis], PHI_COUNT, axis=1)
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_revolution.py -v`
Expected: 11 passed.

- [ ] **Step 6: Run the whole suite to confirm nothing regressed**

Run: `cd python/reconstruction-service && python -m pytest -q`
Expected: all previously passing tests still pass; the extraction suite is
untouched.

- [ ] **Step 7: Commit**

```bash
git add python/reconstruction-service/reconstruction/revolution.py python/reconstruction-service/tests/test_revolution.py python/reconstruction-service/tests/conftest.py
git commit -m "feat(reconstruction): add the revolution kernel

Sweeps the mean of a vertical view's front and back profiles and reports
their discrepancy, which is what makes the axial symmetry assumption
measurable rather than merely labelled."
```

---

### Task 7: Pattern3d writer

**Files:**
- Create: `reconstruction/pattern3d_writer.py`
- Test: `tests/test_pattern3d_writer.py`

**Interfaces:**
- Consumes: `errors.ContractViolationError`, `frame_adapter.THETA_COUNT`,
  `PHI_COUNT`, `gain_units.linear_to_db`, `normalize_to_peak`
- Produces:
  - `POLE_SPREAD_TOLERANCE_DB = 0.01`
  - `pole_row_spread_db(grid_db) -> tuple[float, float]`
  - `build_pattern3d(grid_linear, symmetry_assumption) -> dict`

- [ ] **Step 1: Write the failing test**

Create `tests/test_pattern3d_writer.py`:

```python
# test_pattern3d_writer.py
"""
The emitted block is checked against docs/data-schema.md clause by clause.
These are the rules a consumer enforces, so breaking one here means the
browser rejects the payload.
"""
import numpy as np
import pytest

from conftest import dipole_vertical_view_linear
from reconstruction.errors import ContractViolationError
from reconstruction.frame_adapter import PHI_COUNT, THETA_COUNT
from reconstruction.pattern3d_writer import (
    POLE_SPREAD_TOLERANCE_DB,
    build_pattern3d,
    pole_row_spread_db,
)
from reconstruction.revolution import build_grid


def dipole_block():
    return build_pattern3d(build_grid(dipole_vertical_view_linear()), "axial")


def test_the_block_has_exactly_the_contract_keys():
    assert set(dipole_block()) == {
        "thetaDeg", "phiDeg", "magnitudeDb", "rangeDb", "symmetryAssumption",
    }


def test_the_axis_descriptors_match_the_contract():
    block = dipole_block()
    assert block["thetaDeg"] == {"start": 0, "stop": 180, "stepDeg": 1, "count": 181}
    assert block["phiDeg"] == {"start": 0, "stop": 359, "stepDeg": 1, "count": 360}


def test_the_flat_array_holds_one_value_per_grid_point():
    assert len(dipole_block()["magnitudeDb"]) == THETA_COUNT * PHI_COUNT == 65160


def test_the_ordering_is_row_major_with_theta_outermost():
    """value at (i, j) is magnitudeDb[i * 360 + j], per the contract."""
    grid = np.ones((THETA_COUNT, PHI_COUNT))
    grid[40, :] = 0.5          # one whole theta row, 3.01 dB down
    block = build_pattern3d(grid, "none")
    values = block["magnitudeDb"]
    assert values[40 * PHI_COUNT + 7] == pytest.approx(-3.01, abs=0.005)
    assert values[41 * PHI_COUNT + 7] == pytest.approx(0.0)


def test_the_maximum_is_exactly_zero_db():
    block = dipole_block()
    assert max(block["magnitudeDb"]) == 0.0
    assert block["rangeDb"]["max"] == 0.0


def test_the_range_matches_the_data():
    block = dipole_block()
    assert block["rangeDb"]["min"] == min(block["magnitudeDb"])


def test_every_value_is_finite():
    """No null, NaN or -Infinity: the dipole's nulls hit the floor instead."""
    assert all(np.isfinite(dipole_block()["magnitudeDb"]))


def test_both_pole_rows_hold_360_identical_values():
    values = dipole_block()["magnitudeDb"]
    assert len(set(values[:PHI_COUNT])) == 1
    assert len(set(values[-PHI_COUNT:])) == 1


def test_the_seam_column_is_not_duplicated():
    """
    phi runs 0..359 and the consumer closes the ring itself; duplicating
    column 0 at the end would show up as a shading seam.
    """
    block = dipole_block()
    assert block["phiDeg"]["count"] == 360
    assert block["phiDeg"]["stop"] == 359


def test_a_wobbling_pole_row_is_refused():
    grid = np.ones((THETA_COUNT, PHI_COUNT))
    grid[0, 5] = 0.5
    with pytest.raises(ContractViolationError, match="pole rows vary"):
        build_pattern3d(grid, "none")


def test_pole_spread_is_reported_in_db_for_both_poles():
    grid_db = np.zeros((THETA_COUNT, PHI_COUNT))
    grid_db[0, 3] = -2.0
    grid_db[-1, 9] = -5.0
    north, south = pole_row_spread_db(grid_db)
    assert north == pytest.approx(2.0)
    assert south == pytest.approx(5.0)


def test_the_tolerance_is_tight_enough_to_mean_floating_point_noise_only():
    assert POLE_SPREAD_TOLERANCE_DB <= 0.01


def test_an_unknown_symmetry_assumption_is_refused():
    grid = np.ones((THETA_COUNT, PHI_COUNT))
    with pytest.raises(ContractViolationError, match="symmetryAssumption"):
        build_pattern3d(grid, "spherical")


def test_the_symmetry_assumption_travels_with_the_block():
    assert dipole_block()["symmetryAssumption"] == "axial"
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_pattern3d_writer.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.pattern3d_writer'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/pattern3d_writer.py`:

```python
# pattern3d_writer.py
"""
Assemble the pattern3d block of docs/data-schema.md from a linear-gain grid.

Along with gain_units, this is the only module in the package that holds dB.
It verifies rather than repairs: the kernels satisfy the contract's rules by
construction, so a violation detected here is a bug in this service, which is
what ContractViolationError means.
"""
import numpy as np

from reconstruction.errors import ContractViolationError
from reconstruction.frame_adapter import PHI_COUNT, THETA_COUNT
from reconstruction.gain_units import linear_to_db, normalize_to_peak

# How far a pole row may vary across phi before it counts as an error rather
# than floating-point noise. The kernels make their pole rows exactly
# constant, so anything above rounding is a real defect.
POLE_SPREAD_TOLERANCE_DB = 0.01

# Decimal places kept in the emitted dB values. Two is the resolution a
# rasterized datasheet plot supports, and it keeps the 65 160-value array
# compact in JSON.
EMITTED_DECIMALS = 2

VALID_SYMMETRY_ASSUMPTIONS = frozenset({"axial", "none"})


def pole_row_spread_db(grid_db):
    """
    (spread at theta=0, spread at theta=180) in dB. Exposed so the analytic
    path can apply the same check and report it as user error instead.
    """
    return (
        float(grid_db[0].max() - grid_db[0].min()),
        float(grid_db[-1].max() - grid_db[-1].min()),
    )


def build_pattern3d(grid_linear, symmetry_assumption):
    """Emit the contract block for a 181 x 360 grid of linear gain."""
    if symmetry_assumption not in VALID_SYMMETRY_ASSUMPTIONS:
        raise ContractViolationError(
            f"symmetryAssumption '{symmetry_assumption}' is not one of "
            f"{sorted(VALID_SYMMETRY_ASSUMPTIONS)}"
        )

    grid = np.asarray(grid_linear, dtype=float)
    if grid.shape != (THETA_COUNT, PHI_COUNT):
        raise ContractViolationError(
            f"expected a {THETA_COUNT} x {PHI_COUNT} grid, got {grid.shape}"
        )

    grid_db = linear_to_db(normalize_to_peak(grid))

    north, south = pole_row_spread_db(grid_db)
    if max(north, south) > POLE_SPREAD_TOLERANCE_DB:
        raise ContractViolationError(
            f"pole rows vary across phi by {north:.4f} dB at theta=0 and "
            f"{south:.4f} dB at theta=180; docs/data-schema.md requires both "
            f"rows to hold {PHI_COUNT} identical values"
        )

    values = [round(float(value), EMITTED_DECIMALS) for value in grid_db.reshape(-1)]

    block = {
        "thetaDeg": {"start": 0, "stop": 180, "stepDeg": 1, "count": THETA_COUNT},
        "phiDeg": {"start": 0, "stop": PHI_COUNT - 1, "stepDeg": 1, "count": PHI_COUNT},
        "magnitudeDb": values,
        "rangeDb": {"min": min(values), "max": max(values)},
        "symmetryAssumption": symmetry_assumption,
    }
    _self_check(block)
    return block


def _self_check(block):
    """
    The checks a consumer performs, run here so a contract violation fails
    inside the service rather than in the browser.
    """
    values = block["magnitudeDb"]

    expected = THETA_COUNT * PHI_COUNT
    if len(values) != expected:
        raise ContractViolationError(
            f"expected {expected} magnitudes, got {len(values)}"
        )

    if not all(np.isfinite(values)):
        raise ContractViolationError("magnitudeDb holds a non-finite value")

    if block["rangeDb"]["max"] != 0.0:
        raise ContractViolationError(
            f"rangeDb.max is {block['rangeDb']['max']}, expected exactly 0.0"
        )

    for name, start in (("theta=0", 0), ("theta=180", (THETA_COUNT - 1) * PHI_COUNT)):
        row = values[start:start + PHI_COUNT]
        if len(set(row)) != 1:
            raise ContractViolationError(f"the {name} pole row is not constant")
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_pattern3d_writer.py -v`
Expected: 14 passed.

- [ ] **Step 5: Commit**

```bash
git add python/reconstruction-service/reconstruction/pattern3d_writer.py python/reconstruction-service/tests/test_pattern3d_writer.py
git commit -m "feat(reconstruction): emit the pattern3d contract block

Normalizes to a 0 dB peak, verifies the pole and seam rules rather than
repairing them, and self-checks the result so a contract violation fails
in the service instead of in the browser."
```

---

### Task 8: Pipeline, dispatch, and CLI

This task closes the first end-to-end path: a real extraction JSON in, a
`pattern3d` block out.

**Files:**
- Create: `reconstruction/methods.py`
- Create: `reconstruction_pipeline.py`
- Create: `reconstruct.py`
- Test: `tests/test_reconstruction_pipeline.py`

**Interfaces:**
- Consumes: everything from Tasks 2 through 7
- Produces:
  - `reconstruction.methods.RECONSTRUCTION_METHODS: dict[str, callable]`,
    each callable taking `roles_linear: dict` and returning
    `(grid, symmetry_assumption, diagnostics)`
  - `reconstruction_pipeline.SERVICE_ROOT: Path`
  - `reconstruct_document(document, method) -> tuple[dict, dict]`
  - `reconstruct_file(input_path, output_path, method) -> tuple[str, dict]`

- [ ] **Step 1: Write the failing test**

Create `tests/test_reconstruction_pipeline.py`:

```python
# test_reconstruction_pipeline.py
import json

import numpy as np
import pytest

from conftest import SERVICE_ROOT, dipole_vertical_view_linear
from reconstruction.errors import ViewRoleError, ViewValidationError
from reconstruction.frame_adapter import PHI_COUNT, SAMPLE_COUNT, THETA_COUNT
from reconstruction.gain_units import linear_to_db
from reconstruction.methods import RECONSTRUCTION_METHODS
from reconstruction_pipeline import reconstruct_document, reconstruct_file


def document_from_linear(gv_linear, plane="XZ"):
    magnitudes = linear_to_db(gv_linear / gv_linear.max())
    return {
        "sourceType": "image",
        "plane": plane,
        "metadata": {"provider": "synthetic", "antennaType": None, "polarization": None},
        "reconstructionMethod": None,
        "views": [
            {
                "plane": plane,
                "pattern": [
                    {"angleDeg": float(i), "magnitudeDb": round(float(m), 2)}
                    for i, m in enumerate(magnitudes)
                ],
            }
        ],
        "computed": {"directivityDb": None, "efficiency": None},
    }


def test_revolution_is_registered():
    assert "revolution" in RECONSTRUCTION_METHODS


def test_a_synthetic_document_gains_a_pattern3d_block():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    result, _ = reconstruct_document(document, "revolution")
    assert set(result["pattern3d"]) == {
        "thetaDeg", "phiDeg", "magnitudeDb", "rangeDb", "symmetryAssumption",
    }
    assert len(result["pattern3d"]["magnitudeDb"]) == THETA_COUNT * PHI_COUNT


def test_the_method_is_recorded_on_the_result():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    result, _ = reconstruct_document(document, "revolution")
    assert result["reconstructionMethod"] == "revolution"


def test_the_input_document_is_not_mutated():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    reconstruct_document(document, "revolution")
    assert "pattern3d" not in document
    assert document["reconstructionMethod"] is None


def test_the_symmetry_assumption_reaches_the_block():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    result, _ = reconstruct_document(document, "revolution")
    assert result["pattern3d"]["symmetryAssumption"] == "axial"


def test_diagnostics_carry_the_front_back_discrepancy():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    _, diagnostics = reconstruct_document(document, "revolution")
    assert diagnostics["frontBackDiscrepancyDb"] == pytest.approx(0.0, abs=1e-6)


def test_a_horizontal_only_document_is_refused():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02, plane="XY")
    with pytest.raises(ViewRoleError, match="revolution requires"):
        reconstruct_document(document, "revolution")


def test_a_view_with_a_hole_is_refused():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    document["views"][0]["pattern"][11]["magnitudeDb"] = None
    with pytest.raises(ViewValidationError, match="missing magnitudes"):
        reconstruct_document(document, "revolution")


def test_an_unregistered_method_is_refused():
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    with pytest.raises(ViewRoleError, match="unknown reconstruction method"):
        reconstruct_document(document, "spherical")


def test_the_real_extraction_reconstructs_end_to_end(tmp_path):
    """
    rf-elements-1 is the one current extraction that passes the gate. This is
    the end-to-end regression: gate, adapter, kernel and writer together.
    """
    source = SERVICE_ROOT / "output" / "json" / "rf-elements-1.json"
    if not source.is_file():
        pytest.skip(f"{source} is not available")

    destination = tmp_path / "rf-elements-1-pattern3d.json"
    written, diagnostics = reconstruct_file(source, destination, "revolution")

    block = json.load(open(written, encoding="utf-8"))["pattern3d"]
    assert len(block["magnitudeDb"]) == THETA_COUNT * PHI_COUNT
    assert block["rangeDb"]["max"] == 0.0
    assert len(set(block["magnitudeDb"][:PHI_COUNT])) == 1
    assert "frontBackDiscrepancyDb" in diagnostics


def test_the_emitted_block_matches_the_client_fixture_shape():
    """
    packages/client/public/fixtures/dipole-pattern3d.json is what the client
    already renders. Emitting a differently shaped block would break it.
    """
    fixture_path = (
        SERVICE_ROOT.parent.parent
        / "packages" / "client" / "public" / "fixtures" / "dipole-pattern3d.json"
    )
    if not fixture_path.is_file():
        pytest.skip(f"{fixture_path} is not available")

    fixture = json.load(fixture_path.open(encoding="utf-8"))
    document = document_from_linear(dipole_vertical_view_linear() + 0.02)
    block, _ = reconstruct_document(document, "revolution")
    block = block["pattern3d"]

    assert set(block) == set(fixture)
    assert block["thetaDeg"] == fixture["thetaDeg"]
    assert block["phiDeg"] == fixture["phiDeg"]
    assert len(block["magnitudeDb"]) == len(fixture["magnitudeDb"])
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_reconstruction_pipeline.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.methods'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/methods.py`:

```python
# methods.py
"""
Method dispatch.

A dictionary, not a class hierarchy: there are exactly two methods, and the
package's convention is pure functions. Each entry takes the role-keyed linear
gain arrays and returns (grid, symmetry_assumption, diagnostics).
"""
from reconstruction import revolution


def _revolution(roles_linear):
    gv = roles_linear["gv"]
    return (
        revolution.build_grid(gv),
        revolution.SYMMETRY_ASSUMPTION,
        {"frontBackDiscrepancyDb": revolution.front_back_discrepancy_db(gv)},
    )


RECONSTRUCTION_METHODS = {
    "revolution": _revolution,
}
```

Create `reconstruction_pipeline.py`:

```python
# reconstruction_pipeline.py
"""
Orchestrates a reconstruction: gate, frame adapter, kernel, writer.

This module owns disk access. Everything under reconstruction/ stays pure, so
importing it never touches the filesystem.
"""
import json
import logging
from pathlib import Path

from reconstruction.errors import ViewRoleError
from reconstruction.frame_adapter import assign_roles, pattern_to_db_array
from reconstruction.gain_units import db_to_linear
from reconstruction.methods import RECONSTRUCTION_METHODS
from reconstruction.pattern3d_writer import build_pattern3d
from reconstruction.view_gate import validate_view_db

logger = logging.getLogger(__name__)

# Paths resolve from this file, never from the working directory, so the CLI
# behaves identically from any directory. Mirrors pipeline.py.
SERVICE_ROOT = Path(__file__).resolve().parent


def reconstruct_document(document, method):
    """
    Return (result, diagnostics). The input document is not modified; the
    result is a copy carrying pattern3d and the method that produced it.
    """
    roles = assign_roles(document["views"], method)

    if method not in RECONSTRUCTION_METHODS:
        raise ViewRoleError(
            f"reconstruction method '{method}' is not available in this build"
        )

    roles_linear = {}
    for role, view in roles.items():
        magnitudes_db = pattern_to_db_array(view["pattern"])
        roles_linear[role] = db_to_linear(validate_view_db(magnitudes_db, view["plane"]))
    roles_linear["gv_plane"] = roles["gv"]["plane"] if "gv" in roles else None

    grid, symmetry_assumption, diagnostics = RECONSTRUCTION_METHODS[method](roles_linear)

    result = dict(document)
    result["reconstructionMethod"] = method
    result["pattern3d"] = build_pattern3d(grid, symmetry_assumption)
    return result, diagnostics


def reconstruct_file(input_path, output_path, method):
    """
    Read a session document, reconstruct it, write the result. Returns
    (written_path, diagnostics).
    """
    source = resolve_path(input_path)
    with open(source, encoding="utf-8") as handle:
        document = json.load(handle)

    result, diagnostics = reconstruct_document(document, method)

    destination = resolve_path(output_path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with open(destination, "w", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2)

    logger.info("reconstructed %s -> %s (%s)", source.name, destination, method)
    return str(destination), diagnostics


def resolve_path(path):
    """Relative paths resolve against SERVICE_ROOT, never the caller's cwd."""
    candidate = Path(path)
    return candidate if candidate.is_absolute() else SERVICE_ROOT / candidate
```

Create `reconstruct.py`:

```python
# reconstruct.py
"""
Thin CLI shell over reconstruction_pipeline, mirroring main.py.

    python reconstruct.py --input output/json/rf-elements-1.json \
        --output output/pattern3d/rf-elements-1.json --method revolution

No logic lives here: anything a test might want to call is in
reconstruction_pipeline.
"""
import argparse
import logging
import sys

from reconstruction.errors import ReconstructionError
from reconstruction.methods import RECONSTRUCTION_METHODS
from reconstruction_pipeline import reconstruct_file


def build_parser():
    parser = argparse.ArgumentParser(
        description="Reconstruct a 3D radiation pattern from a session document."
    )
    parser.add_argument("--input", required=True, help="session JSON to read")
    parser.add_argument("--output", required=True, help="path to write the result to")
    parser.add_argument(
        "--method",
        required=True,
        choices=sorted(RECONSTRUCTION_METHODS),
        help="reconstruction method to apply",
    )
    return parser


def main(argv=None):
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    args = build_parser().parse_args(argv)

    try:
        written, diagnostics = reconstruct_file(args.input, args.output, args.method)
    except ReconstructionError as error:
        print(f"reconstruction failed: {error}", file=sys.stderr)
        return 1

    print(f"wrote {written}")
    for name, value in sorted(diagnostics.items()):
        print(f"  {name}: {value}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_reconstruction_pipeline.py -v`
Expected: 11 passed (2 may skip if the JSON files are absent).

- [ ] **Step 5: Verify the CLI end to end**

Run:
```bash
cd python/reconstruction-service && python reconstruct.py \
  --input output/json/rf-elements-1.json \
  --output output/pattern3d/rf-elements-1.json \
  --method revolution
```
Expected: `wrote .../output/pattern3d/rf-elements-1.json` followed by
`frontBackDiscrepancyDb: <number>`.

Run:
```bash
cd python/reconstruction-service && python reconstruct.py \
  --input output/json/molex-1.json \
  --output /tmp/should-not-exist.json \
  --method revolution
```
Expected: exit status 1 and `reconstruction failed: XY view has 315 missing
magnitudes at angles ...` — the gate refusing bad input through the CLI.

- [ ] **Step 6: Commit**

```bash
git add python/reconstruction-service/reconstruction/methods.py python/reconstruction-service/reconstruction_pipeline.py python/reconstruction-service/reconstruct.py python/reconstruction-service/tests/test_reconstruction_pipeline.py
git commit -m "feat(reconstruction): wire the pipeline, dispatch, and CLI

Closes the first end-to-end path: rf-elements-1.json reconstructs to a
pattern3d block whose shape matches the fixture the client already
renders."
```

---

### Task 9: Analytic expression path

**Files:**
- Create: `reconstruction/analytic.py`
- Modify: `reconstruction_pipeline.py` (add the analytic branch)
- Modify: `reconstruct.py` (add the `--expression` mode)
- Test: `tests/test_analytic.py`

**Interfaces:**
- Consumes: `errors.ExpressionError`, `frame_adapter.THETA_COUNT`,
  `PHI_COUNT`, `gain_units.linear_to_db`,
  `pattern3d_writer.pole_row_spread_db`, `POLE_SPREAD_TOLERANCE_DB`
- Produces:
  - `SYMMETRY_ASSUMPTION = "none"`
  - `ALLOWED_FUNCTIONS: dict`, `ALLOWED_NAMES: tuple`
  - `MAX_EXPRESSION_CHARS = 500`, `MAX_AST_DEPTH = 32`
  - `evaluate(expression, bindings)`
  - `build_grid(expression) -> np.ndarray` of shape (181, 360)
  - `reconstruction_pipeline.reconstruct_expression(expression, metadata=None)
    -> tuple[dict, dict]`

- [ ] **Step 1: Write the failing test**

Create `tests/test_analytic.py`:

```python
# test_analytic.py
"""
RNF-09 lives here. The allow-list tests below are the security surface of the
whole service: everything that is not explicitly permitted must raise rather
than evaluate.
"""
import inspect

import numpy as np
import pytest

from reconstruction import analytic
from reconstruction.analytic import (
    MAX_AST_DEPTH,
    MAX_EXPRESSION_CHARS,
    SYMMETRY_ASSUMPTION,
    build_grid,
)
from reconstruction.errors import ExpressionError
from reconstruction.frame_adapter import PHI_COUNT, THETA_COUNT


def test_the_module_never_reaches_eval_exec_or_compile():
    """
    A source-level guard, in the spirit of the mask-polarity test in
    test_polar_sampler.py: the constraint is easy to reintroduce by accident
    while "simplifying", and the result would still look like it works.
    """
    source = inspect.getsource(analytic)
    for forbidden in ("eval(", "exec(", "compile("):
        assert forbidden not in source


def test_an_analytic_pattern_claims_no_symmetry():
    assert SYMMETRY_ASSUMPTION == "none"


def test_a_theta_only_expression_fills_the_grid():
    grid = build_grid("sin(theta) ** 2")
    assert grid.shape == (THETA_COUNT, PHI_COUNT)
    assert grid[90, 0] == pytest.approx(1.0)
    assert grid[0, 0] == pytest.approx(0.0, abs=1e-12)


def test_a_constant_expression_fills_the_grid():
    grid = build_grid("1")
    assert grid.shape == (THETA_COUNT, PHI_COUNT)
    assert np.all(grid == 1.0)


def test_angles_are_bound_in_radians():
    """sin(theta) at theta=90 degrees is 1, which only holds in radians."""
    assert build_grid("sin(theta)")[90, 0] == pytest.approx(1.0)


def test_pi_is_available():
    assert build_grid("abs(cos(pi))")[0, 0] == pytest.approx(1.0)


def test_an_azimuth_dependent_expression_is_allowed_away_from_the_poles():
    grid = build_grid("sin(theta) ** 2 * (1 + 0.5 * cos(phi))")
    assert grid[90, 0] > grid[90, 180]


def test_an_expression_discontinuous_at_the_pole_is_refused():
    """
    Every azimuth at the pole is the same physical direction, so a pattern
    that varies with phi there is not a radiation pattern.
    """
    with pytest.raises(ExpressionError, match="not continuous at the poles"):
        build_grid("abs(cos(phi))")


def test_a_negative_expression_is_refused():
    with pytest.raises(ExpressionError, match="linear gain, not dB"):
        build_grid("cos(phi)")


def test_an_all_zero_expression_is_refused():
    with pytest.raises(ExpressionError, match="zero everywhere"):
        build_grid("0")


@pytest.mark.parametrize(
    "expression",
    [
        "__import__('os').listdir('.')",
        "open('/etc/passwd')",
        "theta.real",
        "(lambda: 1)()",
        "[x for x in (1, 2)]",
        "theta[0]",
        "{1: 2}",
        "theta if phi else theta",
        "print(theta)",
        "globals()",
    ],
)
def test_everything_outside_the_allow_list_raises(expression):
    with pytest.raises(ExpressionError):
        build_grid(expression)


def test_an_unknown_name_raises():
    with pytest.raises(ExpressionError, match="unknown name 'psi'"):
        build_grid("psi")


def test_an_unknown_function_raises():
    with pytest.raises(ExpressionError, match="function 'tan' is not allowed"):
        build_grid("tan(theta)")


def test_a_syntax_error_is_reported_as_one():
    with pytest.raises(ExpressionError, match="could not parse"):
        build_grid("sin(theta")


def test_an_overlong_expression_is_refused_before_parsing():
    with pytest.raises(ExpressionError, match="character limit"):
        build_grid("1 + " * MAX_EXPRESSION_CHARS + "1")


def test_a_deeply_nested_expression_is_refused():
    expression = "sin(" * (MAX_AST_DEPTH + 2) + "theta" + ")" * (MAX_AST_DEPTH + 2)
    with pytest.raises(ExpressionError, match="nests deeper"):
        build_grid(expression)
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_analytic.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.analytic'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/analytic.py`:

```python
# analytic.py
"""
Sandboxed evaluation of a user-submitted analytic expression over
(theta, phi), per RF-02 and RNF-09.

ast.parse turns text into a syntax tree without executing any of it. The tree
is then walked against an explicit node allow-list. eval, exec and compile are
never reached, here or anywhere else in this package, and this module carries
a test asserting its own source never mentions them.

An expression over (theta, phi) is already a complete 3D pattern, so this path
produces the grid directly: no reconstruction method applies to it.
"""
import ast
import operator

import numpy as np

from reconstruction.errors import ExpressionError
from reconstruction.frame_adapter import PHI_COUNT, THETA_COUNT
from reconstruction.gain_units import linear_to_db
from reconstruction.pattern3d_writer import (
    POLE_SPREAD_TOLERANCE_DB,
    pole_row_spread_db,
)

SYMMETRY_ASSUMPTION = "none"

# The allow-list named in the root AGENTS.md. Nothing is added without
# revisiting RNF-09: every entry is a pure numeric function with no access to
# the runtime, the filesystem or the network.
ALLOWED_FUNCTIONS = {
    "sin": np.sin,
    "cos": np.cos,
    "exp": np.exp,
    "pow": np.power,
    "abs": np.abs,
}

# theta and phi are bound in radians, because every trigonometric function is
# radian-based; the contract's degrees are converted at the binding point.
ALLOWED_NAMES = ("theta", "phi", "pi")

# Bounds applied before evaluation. A pathological expression is refused up
# front rather than after it has consumed the grid.
MAX_EXPRESSION_CHARS = 500
MAX_AST_DEPTH = 32

_BINARY_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
}
_UNARY_OPS = {
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}


def evaluate(expression, bindings):
    """Evaluate `expression` against `bindings`, returning linear gain."""
    if len(expression) > MAX_EXPRESSION_CHARS:
        raise ExpressionError(
            f"expression is {len(expression)} characters, above the "
            f"{MAX_EXPRESSION_CHARS} character limit"
        )

    try:
        tree = ast.parse(expression, mode="eval")
    except SyntaxError as error:
        raise ExpressionError(f"could not parse expression: {error.msg}") from error

    _check_depth(tree.body)
    return _evaluate_node(tree.body, bindings)


def build_grid(expression):
    """Evaluate the expression onto the contract's 181 x 360 grid."""
    theta_deg = np.arange(THETA_COUNT, dtype=float).reshape(-1, 1)
    phi_deg = np.arange(PHI_COUNT, dtype=float).reshape(1, -1)
    bindings = {
        "theta": np.deg2rad(theta_deg),
        "phi": np.deg2rad(phi_deg),
        "pi": float(np.pi),
    }

    value = evaluate(expression, bindings)
    grid = np.broadcast_to(
        np.asarray(value, dtype=float), (THETA_COUNT, PHI_COUNT)
    ).copy()

    if not np.all(np.isfinite(grid)):
        raise ExpressionError("expression produced non-finite values")
    if np.any(grid < 0.0):
        raise ExpressionError(
            "expression produced negative values; it must return linear gain, "
            "not dB"
        )
    peak = float(grid.max())
    if peak <= 0.0:
        raise ExpressionError(
            "expression is zero everywhere; there is no pattern to reconstruct"
        )

    north, south = pole_row_spread_db(linear_to_db(grid / peak))
    if max(north, south) > POLE_SPREAD_TOLERANCE_DB:
        raise ExpressionError(
            f"expression is not continuous at the poles: it varies by "
            f"{north:.2f} dB across phi at theta=0 and {south:.2f} dB at "
            f"theta=180, where every azimuth is the same direction"
        )

    return grid


def _check_depth(node, depth=1):
    if depth > MAX_AST_DEPTH:
        raise ExpressionError(
            f"expression nests deeper than {MAX_AST_DEPTH} levels"
        )
    for child in ast.iter_child_nodes(node):
        _check_depth(child, depth + 1)


def _evaluate_node(node, bindings):
    if isinstance(node, ast.Constant):
        if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
            raise ExpressionError(
                f"constant of type {type(node.value).__name__} is not allowed"
            )
        return float(node.value)

    if isinstance(node, ast.Name):
        if node.id not in bindings:
            raise ExpressionError(
                f"unknown name '{node.id}'; the available names are "
                f"{', '.join(ALLOWED_NAMES)}"
            )
        return bindings[node.id]

    if isinstance(node, ast.BinOp):
        apply = _BINARY_OPS.get(type(node.op))
        if apply is None:
            raise ExpressionError(
                f"operator {type(node.op).__name__} is not allowed"
            )
        return apply(
            _evaluate_node(node.left, bindings),
            _evaluate_node(node.right, bindings),
        )

    if isinstance(node, ast.UnaryOp):
        apply = _UNARY_OPS.get(type(node.op))
        if apply is None:
            raise ExpressionError(
                f"operator {type(node.op).__name__} is not allowed"
            )
        return apply(_evaluate_node(node.operand, bindings))

    if isinstance(node, ast.Call):
        if not isinstance(node.func, ast.Name):
            raise ExpressionError(
                "only direct calls to allowed functions are permitted"
            )
        if node.func.id not in ALLOWED_FUNCTIONS:
            raise ExpressionError(
                f"function '{node.func.id}' is not allowed; the allowed "
                f"functions are {', '.join(sorted(ALLOWED_FUNCTIONS))}"
            )
        if node.keywords:
            raise ExpressionError("keyword arguments are not allowed")
        arguments = [_evaluate_node(argument, bindings) for argument in node.args]
        return ALLOWED_FUNCTIONS[node.func.id](*arguments)

    raise ExpressionError(
        f"expression element {type(node).__name__} is not allowed"
    )
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_analytic.py -v`
Expected: 25 passed.

- [ ] **Step 5: Wire the analytic path into the pipeline**

Add to `reconstruction_pipeline.py`, importing `analytic` at the top
(`from reconstruction import analytic`):

```python
def reconstruct_expression(expression, metadata=None):
    """
    Build a session document from an analytic expression.

    reconstructionMethod stays None: an expression over (theta, phi) is
    already a 3D pattern, so neither revolution nor patent applies to it.
    Recording a method here would claim a reconstruction that never happened.
    """
    grid = analytic.build_grid(expression)
    document = {
        "sourceType": "analytic",
        "plane": None,
        "metadata": metadata or {
            "provider": None, "antennaType": None, "polarization": None,
        },
        "reconstructionMethod": None,
        "views": [],
        "expression": expression,
        "computed": {"directivityDb": None, "efficiency": None},
        "pattern3d": build_pattern3d(grid, analytic.SYMMETRY_ASSUMPTION),
    }
    return document, {}
```

Add to `reconstruct.py`: make `--input` and `--expression` mutually exclusive
and required, make `--method` required only with `--input`, and route
`--expression` to `reconstruct_expression`:

```python
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--input", help="session JSON to read")
    source.add_argument(
        "--expression",
        help="analytic expression over theta and phi, returning linear gain",
    )
```

with the method argument becoming `required=False` and this check in `main`:

```python
    if args.input and not args.method:
        parser.error("--input requires --method")
    if args.expression and args.method:
        parser.error("--method does not apply to --expression: an expression "
                     "over (theta, phi) is already a 3D pattern")
```

- [ ] **Step 6: Write the wiring test**

Append to `tests/test_reconstruction_pipeline.py`:

```python
def test_an_expression_produces_a_document_with_no_method():
    from reconstruction_pipeline import reconstruct_expression

    document, diagnostics = reconstruct_expression("sin(theta) ** 2")
    assert document["sourceType"] == "analytic"
    assert document["reconstructionMethod"] is None
    assert document["views"] == []
    assert document["pattern3d"]["symmetryAssumption"] == "none"
    assert len(document["pattern3d"]["magnitudeDb"]) == THETA_COUNT * PHI_COUNT
    assert diagnostics == {}
```

- [ ] **Step 7: Run the suite**

Run: `cd python/reconstruction-service && python -m pytest -q`
Expected: everything passes.

Run:
```bash
cd python/reconstruction-service && python reconstruct.py \
  --expression "sin(theta) ** 2" --output /tmp/analytic.json
```
Expected: `wrote /tmp/analytic.json`.

Run:
```bash
cd python/reconstruction-service && python reconstruct.py \
  --expression "__import__('os').listdir('.')" --output /tmp/nope.json
```
Expected: exit status 1, `reconstruction failed: function '__import__' is not
allowed; ...`.

- [ ] **Step 8: Commit**

```bash
git add python/reconstruction-service/reconstruction/analytic.py python/reconstruction-service/reconstruction_pipeline.py python/reconstruction-service/reconstruct.py python/reconstruction-service/tests/test_analytic.py python/reconstruction-service/tests/test_reconstruction_pipeline.py
git commit -m "feat(reconstruction): add the sandboxed analytic path

Parses with ast.parse and walks an explicit node allow-list; eval, exec
and compile are never reached, and a source-level test asserts the module
never mentions them. An expression over (theta, phi) evaluates straight
onto the grid, so no reconstruction method is recorded for it."
```

---

### Task 10: Patent kernel

**Files:**
- Create: `reconstruction/patent.py`
- Modify: `reconstruction/methods.py` (register the method)
- Test: `tests/test_patent.py`

**Interfaces:**
- Consumes: `frame_adapter.BORESIGHT_AZIMUTH_DEG`, `THETA_COUNT`,
  `PHI_COUNT`, `front_index`, `back_index`; `transition.DEFAULT_TRANSITION`;
  `gain_units.LINEAR_GAIN_FLOOR`, `linear_to_db`
- Produces:
  - `SYMMETRY_ASSUMPTION = "none"`, `GH_BORESIGHT_FLOOR = 1e-3`
  - `boresight_gain(gh_linear, phi0_deg) -> float`
  - `build_grid(gv_linear, gh_linear, gv_plane, transition=DEFAULT_TRANSITION)
    -> tuple[np.ndarray, dict]` returning the grid and its diagnostics
  - `RECONSTRUCTION_METHODS["patent"]`

- [ ] **Step 1: Write the failing test**

Create `tests/test_patent.py`:

```python
# test_patent.py
"""
Every formula of docs/theory.md Sections 2.3 to 2.5 is pinned here. The
boundary-anchor test is the most important one in the file: honouring both
measured cuts exactly, and interpolating only between them, is the property
the whole method exists to provide.
"""
import numpy as np
import pytest

from conftest import constant_horizontal_view_linear, dipole_vertical_view_linear
from reconstruction.frame_adapter import (
    BORESIGHT_AZIMUTH_DEG,
    PHI_COUNT,
    THETA_COUNT,
    back_index,
    front_index,
)
from reconstruction.gain_units import LINEAR_GAIN_FLOOR
from reconstruction.methods import RECONSTRUCTION_METHODS
from reconstruction.patent import (
    GH_BORESIGHT_FLOOR,
    SYMMETRY_ASSUMPTION,
    boresight_gain,
    build_grid,
)
from reconstruction.revolution import build_grid as revolution_grid
from reconstruction.transition import w_cubic, w_linear

THETA = np.arange(THETA_COUNT)


def asymmetric_vertical_view():
    """A vertical view whose back lobe is genuinely different from its front."""
    gv = dipole_vertical_view_linear() + 0.05
    back = back_index(THETA)
    gv[back] = gv[back] * 0.4
    return gv


def directional_horizontal_view():
    """A cardioid azimuth cut with its maximum on the +X meridian."""
    return 0.5 * (1.0 + np.cos(np.radians(np.arange(PHI_COUNT)))) + 0.02


def test_the_patent_result_claims_no_symmetry():
    assert SYMMETRY_ASSUMPTION == "none"


def test_the_method_is_registered():
    assert "patent" in RECONSTRUCTION_METHODS


def test_the_grid_matches_the_contract_shape():
    grid, _ = build_grid(
        asymmetric_vertical_view(), directional_horizontal_view(), "XZ"
    )
    assert grid.shape == (THETA_COUNT, PHI_COUNT)


def test_the_boresight_meridian_reproduces_the_front_profile_exactly():
    """theory.md Section 2.3 at psi=0: W is 0 and gh(phi)/gh0 is 1."""
    gv, gh = asymmetric_vertical_view(), directional_horizontal_view()
    grid, _ = build_grid(gv, gh, "XZ")
    assert grid[:, 0] == pytest.approx(gv[front_index(THETA)])


def test_the_back_meridian_reproduces_the_back_profile_exactly():
    """theory.md Section 2.4 at psi=180: the correction cancels the rotation."""
    gv, gh = asymmetric_vertical_view(), directional_horizontal_view()
    grid, _ = build_grid(gv, gh, "XZ")
    assert grid[:, 180] == pytest.approx(gv[back_index(THETA)])


def test_a_yz_view_anchors_on_the_y_meridian():
    """A YZ view's front meridian is +Y, which is phi=90, not phi=0."""
    gv, gh = asymmetric_vertical_view(), directional_horizontal_view()
    grid, _ = build_grid(gv, gh, "YZ")
    assert BORESIGHT_AZIMUTH_DEG["YZ"] == 90
    assert grid[:, 90] == pytest.approx(gv[front_index(THETA)])
    assert grid[:, 270] == pytest.approx(gv[back_index(THETA)])


def test_a_constant_horizontal_view_reduces_the_patent_to_the_revolution():
    """
    Two independent implementations cross-checking each other: with no
    azimuthal shape and a front/back symmetric vertical view, the hybrid has
    nothing to interpolate.
    """
    gv = dipole_vertical_view_linear() + 0.05
    grid, _ = build_grid(gv, constant_horizontal_view_linear(), "XZ")
    assert grid == pytest.approx(revolution_grid(gv))


@pytest.mark.parametrize("transition", [w_linear, w_cubic])
def test_the_interpolation_form_of_equation_11_matches_the_additive_form(transition):
    """
    Pins the correction made to theory.md Section 2.5: the two forms agree
    only once gh is normalized by gh(0).
    """
    gv, gh = asymmetric_vertical_view(), directional_horizontal_view()
    grid, _ = build_grid(gv, gh, "XZ", transition=transition)

    gh0 = gh[0]
    gh_norm = gh / gh0
    phi = np.arange(PHI_COUNT).reshape(1, -1)
    weight = transition(phi)
    expected = (
        (gh_norm[phi] - weight * gh_norm[180]) * gv[front_index(THETA)].reshape(-1, 1)
        + weight * gv[back_index(THETA)].reshape(-1, 1)
    )
    # The pole rows are overwritten afterwards, so compare the interior.
    assert grid[1:-1] == pytest.approx(expected[1:-1])


def test_the_pole_rows_take_the_vertical_view_s_measured_pole_values():
    gv, gh = asymmetric_vertical_view(), directional_horizontal_view()
    grid, _ = build_grid(gv, gh, "XZ")
    assert np.all(grid[0] == pytest.approx(gv[90]))
    assert np.all(grid[THETA_COUNT - 1] == pytest.approx(gv[270]))


def test_the_pole_discontinuity_is_reported_rather_than_smoothed():
    """
    The jump between a forced pole row and its neighbour is a property of the
    method, not of this implementation. If this ever reads zero for a
    horizontal pattern with a null away from the anchors, someone has
    smoothed it away.
    """
    gv = dipole_vertical_view_linear() + 0.3
    gh = directional_horizontal_view()
    gh[90] = 0.01
    _, diagnostics = build_grid(gv, gh, "XZ")
    assert diagnostics["poleDiscontinuityDb"] > 1.0


def test_a_boresight_null_falls_back_to_the_horizontal_maximum():
    """theory.md Section 2.3's fallback when gh(0) sits in a null."""
    gh = directional_horizontal_view()
    gh[0] = GH_BORESIGHT_FLOOR * gh.max() / 10.0
    assert boresight_gain(gh, 0) == pytest.approx(gh.max())


def test_a_healthy_boresight_normalizes_by_itself():
    gh = directional_horizontal_view()
    assert boresight_gain(gh, 0) == pytest.approx(gh[0])


def test_negative_hybrid_values_are_floored_and_counted():
    """
    G_R + delta is not sign-constrained. Flooring keeps the direction
    reportable, and the count keeps it visible.
    """
    gv = dipole_vertical_view_linear() + 0.05
    gh = np.full(PHI_COUNT, 1.0)
    gh[180] = 8.0          # a large back reference
    gh[60:120] = 1e-4      # a deep null away from both anchors
    grid, diagnostics = build_grid(gv, gh, "XZ")
    assert diagnostics["negativeGainCount"] > 0
    assert grid.min() == pytest.approx(LINEAR_GAIN_FLOOR)


def test_a_clean_case_reports_no_negative_values():
    _, diagnostics = build_grid(
        asymmetric_vertical_view(), directional_horizontal_view(), "XZ"
    )
    assert diagnostics["negativeGainCount"] == 0
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd python/reconstruction-service && python -m pytest tests/test_patent.py -v`
Expected: collection error, `ModuleNotFoundError: No module named 'reconstruction.patent'`.

- [ ] **Step 3: Write the implementation**

Create `reconstruction/patent.py`:

```python
# patent.py
"""
Patent method (US7535425B2): a hybrid of the rotation estimate and a back-lobe
correction, docs/theory.md Sections 2.3 to 2.5.

Everything here is linear gain, and the names match that document: gv, gh,
G_R, delta, W, G_new.
"""
import numpy as np

from reconstruction.frame_adapter import (
    BORESIGHT_AZIMUTH_DEG,
    PHI_COUNT,
    THETA_COUNT,
    back_index,
    front_index,
)
from reconstruction.gain_units import LINEAR_GAIN_FLOOR, linear_to_db
from reconstruction.transition import DEFAULT_TRANSITION

SYMMETRY_ASSUMPTION = "none"

# Fraction of the horizontal pattern's maximum below which gh(0) is treated as
# sitting in a null, and gh.max() is used to normalize instead
# (docs/theory.md Section 2.3). A boresight three orders of magnitude below
# the peak is 30 dB down, which is a null rather than a main lobe.
GH_BORESIGHT_FLOOR = 1e-3


def boresight_gain(gh_linear, phi0_deg):
    """gh(0) from theory.md Section 2.3, with that section's null fallback."""
    at_boresight = float(gh_linear[phi0_deg])
    ceiling = float(gh_linear.max())
    if at_boresight >= GH_BORESIGHT_FLOOR * ceiling:
        return at_boresight
    return ceiling


def build_grid(gv_linear, gh_linear, gv_plane, transition=DEFAULT_TRANSITION):
    """
    Return (grid, diagnostics) for the hybrid estimate over the contract grid.

    The additive form G_R + delta is the implementation; the interpolation
    form of theory.md Section 2.5 is equivalent to it and is used as a test.
    """
    phi0 = BORESIGHT_AZIMUTH_DEG[gv_plane]
    theta = np.arange(THETA_COUNT).reshape(-1, 1)
    phi = np.arange(PHI_COUNT).reshape(1, -1)

    gh0 = boresight_gain(gh_linear, phi0)
    gh_back = float(gh_linear[(phi0 + 180) % PHI_COUNT])
    gv_front = gv_linear[front_index(theta)]
    gv_back = gv_linear[back_index(theta)]

    # Azimuth measured from this vertical view's own meridian, so a YZ view
    # anchors on +Y rather than +X.
    psi = np.mod(phi - phi0, PHI_COUNT)
    weight = transition(psi)

    # Section 2.3, the rotation estimate.
    rotation = (gh_linear[phi] / gh0) * gv_front
    # Section 2.4, the back-lobe correction spread over azimuth by W.
    delta = weight * (gv_back - (gh_back / gh0) * gv_front)
    # Section 2.5, the hybrid.
    grid = rotation + delta

    negative_count = int(np.count_nonzero(grid < 0.0))
    grid = np.maximum(grid, LINEAR_GAIN_FLOOR)

    # At a pole every azimuth is the same direction, so the row must hold one
    # value. The hybrid does not: its rotation term applies the horizontal
    # pattern's azimuthal shape at every elevation, including where azimuth
    # has no meaning. The vertical view's own measurement of that direction is
    # used instead - it is the value the method reproduces exactly at both of
    # its anchor meridians.
    pole_discontinuity_db = _pole_discontinuity_db(grid, gv_linear)
    grid[0, :] = gv_linear[90]
    grid[THETA_COUNT - 1, :] = gv_linear[270]
    grid = np.maximum(grid, LINEAR_GAIN_FLOOR)

    diagnostics = {
        "poleDiscontinuityDb": pole_discontinuity_db,
        "negativeGainCount": negative_count,
    }
    return grid, diagnostics


def _pole_discontinuity_db(grid, gv_linear):
    """
    Largest dB gap between a pole value and the adjacent row the hybrid
    produced. This is reported rather than smoothed: removing it would mean
    inventing mathematics the patent does not contain.
    """
    north = np.max(np.abs(linear_to_db(grid[1]) - linear_to_db(gv_linear[90])))
    south = np.max(
        np.abs(linear_to_db(grid[THETA_COUNT - 2]) - linear_to_db(gv_linear[270]))
    )
    return float(max(north, south))
```

- [ ] **Step 4: Register the method**

Modify `reconstruction/methods.py`:

```python
from reconstruction import patent, revolution


def _patent(roles_linear):
    grid, diagnostics = patent.build_grid(
        roles_linear["gv"], roles_linear["gh"], roles_linear["gv_plane"]
    )
    return grid, patent.SYMMETRY_ASSUMPTION, diagnostics


RECONSTRUCTION_METHODS = {
    "revolution": _revolution,
    "patent": _patent,
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd python/reconstruction-service && python -m pytest tests/test_patent.py -v`
Expected: 15 passed (the Equation 11 test counts twice through its parameters).

- [ ] **Step 6: Run the whole suite**

Run: `cd python/reconstruction-service && python -m pytest -q`
Expected: every test passes, including the untouched extraction suite.

- [ ] **Step 7: Verify the patent path through the CLI**

The `patent` method needs one view of each role, and no current extraction
pair qualifies — `molex-1` and `quectel-1` are the only XY views and both
fail the gate. Verify the refusal is the one the design intends:

```bash
cd python/reconstruction-service && python reconstruct.py \
  --input output/json/rf-elements-1.json \
  --output /tmp/should-not-exist.json \
  --method patent
```
Expected: exit status 1, `reconstruction failed: patent requires one vertical
view (XZ or YZ) and one horizontal view (XY); got ['XZ']`.

- [ ] **Step 8: Commit**

```bash
git add python/reconstruction-service/reconstruction/patent.py python/reconstruction-service/reconstruction/methods.py python/reconstruction-service/tests/test_patent.py
git commit -m "feat(reconstruction): add the patent kernel

Implements the additive hybrid of theory.md Sections 2.3 to 2.5 with the
boundary anchors pinned exactly, the interpolation form of Section 2.5 as
a property test, and the pole discontinuity and negative-gain count
reported as diagnostics rather than smoothed away."
```

---

## Verification

After Task 10, the subsystem is complete. Confirm with evidence, not
assertion:

- [ ] `cd python/reconstruction-service && python -m pytest -q` — the whole
  suite, extraction and reconstruction together.
- [ ] `grep -rn "eval(\|exec(\|compile(" reconstruction/` — no output.
- [ ] `grep -rn "magnitude_db\|_db" reconstruction/*.py | grep -v "gain_units\|pattern3d_writer\|view_gate\|frame_adapter\|discrepancy\|DiscontinuityDb\|TOLERANCE_DB\|EXCESS_DB\|RANGE_DB"`
  — no dB values leaking into a kernel.
- [ ] The CLI reconstructs `rf-elements-1.json` and refuses the other four
  with a message naming what is wrong.

## What remains after this plan

- The manufacturer angular direction key and the re-verification of the five
  calibrations, which is extraction work and gets its own plan. Until it
  lands, no real pair of views can exercise the `patent` method end to end —
  the kernel is verified against synthetic fixtures only, which the tests
  state plainly.
- The FastAPI layer that wraps `reconstruction_pipeline`, and the Node API
  contract around it.
- The CP-07 comparison pipeline.
