# Analytical Pattern Input — Design

## Goal and scope

Add an analytical-pattern mode to the antenna radiation pattern viewer. A user
enters an expression `f(theta, phi)`; the Python reconstruction service safely
evaluates it on a spherical grid and returns normalized data; the React/Three.js
client renders that response.

This feature is a single-source mode and does not combine analytical and image
inputs. Importing/reconstructing JSON 2D cuts is explicitly out of scope. The
existing image and session-reconstruction flows remain unchanged.

## Angular convention

Document this convention in the root README and use it consistently in sampling
and geometry construction:

- `theta` is the polar angle from `+z`, in `[0, pi]`, in radians.
- `phi` is the azimuth from `+x` toward `+y`, in `[0, 2*pi)`, in radians.
- Spherical-to-Cartesian conversion is `x = r*sin(theta)*cos(phi)`,
  `y = r*sin(theta)*sin(phi)`, `z = r*cos(theta)`.

## Architecture and data flow

1. The React analytical form submits to the existing Express API at
   `POST /api/pattern/analytical`.
2. Express validates the request envelope and forwards JSON to the Python
   reconstruction process through the repository's existing bounded
   JSON-stdin/stdout process protocol.
3. Python independently validates the request, safely parses/evaluates the
   expression, samples and normalizes it, and emits the documented response.
4. Express returns the analytical response to the browser without converting
   it to a session document or `pattern3d` contract.
5. A pure client geometry builder converts the returned grid to a Three.js-ready
   geometry; the React/Three.js layer only renders the result.

No FastAPI service or parallel HTTP stack is introduced. Python request
validation uses the service's existing conventions and dependencies; Pydantic
is not added solely to reproduce a FastAPI request model. JSON session schema
and existing 2D-cut reconstruction endpoints are not changed.

## API contract

### Request

`POST /api/pattern/analytical` accepts a JSON object with no unknown fields:

| Field | Type | Constraints / default |
|---|---|---|
| `expression` | string | 1–500 characters |
| `quantity` | string | `field`, `power`, or `dB` |
| `dynamic_range_db` | number | default `40`, inclusive range `[10, 120]` |
| `theta_steps` | integer | default `90`, inclusive range `[8, 360]` |
| `phi_steps` | integer | default `180`, inclusive range `[8, 720]` |
| `linear_scale` | boolean | default `false` |

Both Express and Python reject malformed or out-of-range request data. Python
remains the authority for expression semantics and evaluation safety.

### Successful response

HTTP 200 returns:

- `theta_steps`, `phi_steps`;
- `radii`: flat float32-safe numeric array with shape
  `(theta_steps - 1, phi_steps)`, row-major, containing interior rings only;
- `level_db`: same shape/order, normalized power in dB and never greater than
  zero;
- `pole_north_radius`, `pole_south_radius`;
- `invalid_sample_count`;
- `max_value`.

Interior radius values are in `[0, 1]`. The client reconstructs angular
positions from the step counts and the documented angular convention. Response
validation at the client boundary rejects malformed dimensions, non-finite
values, or out-of-range radii before geometry construction.

### Errors

Any request, parse, expression, or sampling failure returns HTTP 422 with
`{ "code": string, "message": string, "position": integer | null }`. Supported
codes are `EMPTY`, `TOO_LONG`, `SYNTAX`, `FORBIDDEN_NODE`, `UNKNOWN_SYMBOL`,
`UNKNOWN_FUNCTION`, `TOO_COMPLEX`, and `NO_VALID_SAMPLES`. Express preserves this
public error shape and does not expose subprocess traces or internal paths.
AST-derived positions use zero-based character offsets; request and sampling
errors without an expression location use `null`.

**Contract clarification for review:** the required code list does not include
a code for invalid request fields (for example, an unknown JSON key or an
out-of-range `theta_steps`). The proposed contract adds `INVALID_REQUEST` for
those model-validation failures, while retaining the listed codes for
expression and sampling failures. This small addition is needed to both reject
unknown fields and return a truthful structured error; it requires approval in
the spec review.

## Safe expression language

The expression is preprocessed by replacing `^` with `**`, then parsed with
`ast.parse(expression, mode="eval")`. Syntax errors map to `SYNTAX`. The service
validates the AST with a whitelist visitor and evaluates only the validated tree
with its own recursive walker over NumPy arrays. User input or a user-derived
AST must never be passed to `eval`, `exec`, `compile`, `sympy.sympify`,
`parse_expr`, `numexpr`, or an equivalent execution facility.

Allowed node types are exactly `Expression`, `BinOp` with `Add`, `Sub`, `Mult`,
`Div`, or `Pow`, `UnaryOp` with `UAdd` or `USub`, `Call` whose callee is a bare
`Name` with no keyword arguments or starred arguments, `Name`, numeric
`Constant` (`int` or `float`, but not `bool`, complex, string, bytes, or `None`),
and `Load`. All other AST constructs are rejected as `FORBIDDEN_NODE`.

Allowed names are `theta`, `phi`, `pi`, and `e`. Allowed functions are `sin`,
`cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh`, `exp`,
`log`, `log10`, `sqrt`, `abs`, `min`, `max`, `sign`, `floor`, `ceil`, `sinc`,
and `deg2rad`, mapped to NumPy-compatible implementations. `sinc` is the
unnormalized `sin(x)/x`, with `sinc(0) = 1`.

AST depth is limited to 30 and node count to 200; exceeding either maps to
`TOO_COMPLEX`. Every numeric constant is converted to `np.float64` before
arithmetic so large integer exponentiation such as `9**9**9` returns a
non-finite sample promptly instead of performing unbounded integer work.
Evaluation runs under `np.errstate(all="ignore")`. Complex values are
unsupported; NaN and infinite values are invalid samples. The endpoint runs as
a regular synchronous function on the existing service execution path, not as
an unbounded asynchronous task.

## Sampling and normalization

- Sample `theta_i = i*pi/theta_steps`, `i = 0..theta_steps` inclusive.
- Sample `phi_j = j*2*pi/phi_steps`, `j = 0..phi_steps-1`; do not duplicate the
  seam at `2*pi`.
- For quantity `field`, take absolute value and square to obtain power. For
  `power`, negative values are invalid and nonnegative values are power. For
  `dB`, interpret values as power dB and convert with `10**(value/10)`.
- Invalid/non-finite samples contribute zero power and increment
  `invalid_sample_count`.
- Normalize power by the global maximum. If all samples are invalid or the
  maximum is zero, return `NO_VALID_SAMPLES`.
- `level_db = 10*log10(max(normalized_power, 1e-12))`.
- Unless `linear_scale` is true, calculate radius as
  `clamp((level_db + dynamic_range_db)/dynamic_range_db, 0, 1)`. With
  `linear_scale`, radius is `sqrt(normalized_power)`.
- Pole radius is the mean radius across all azimuth samples at the corresponding
  pole. The poles are excluded from the flat `radii` and `level_db` arrays.

The sampled and normalized data is the source of truth; the client performs no
expression evaluation, normalization, interpolation, or antenna mathematics.

## Frontend and geometry

The form provides expression input, quantity selection, angular step counts,
dynamic range, a linear-scale checkbox, and these presets (all with quantity
`field`):

| Preset | Expression |
|---|---|
| Isotropic | `1` |
| Short dipole | `sin(theta)` |
| Half-wave dipole | `cos(pi/2*cos(theta))/sin(theta)` |
| Cardioid | `0.5*(1+cos(theta))` |
| Pencil beam | `exp(-(theta/0.3)^2)` |

Editing inputs triggers a request after a 300 ms debounce. Each new request
cancels the previous fetch with `AbortController`. Backend errors are shown
inline with code, message, and position. A positive `invalid_sample_count`
produces a non-blocking warning.

A pure function (no React, DOM, or renderer dependency) builds the geometry:
one vertex per pole and `(theta_steps - 1) * phi_steps` interior vertices,
azimuth-wrapped indices, pole fans, outward winding, and computed vertex
normals. Total vertex count is exactly `2 + (theta_steps - 1)*phi_steps`; the
seam is closed through indices, not duplicated vertices.

## Testing and acceptance criteria

Python tests must verify:

1. `1` with `field` yields equal radii.
2. `sin(theta)` with `field` and linear scale has unit radius at `theta=pi/2`
   and approximately zero radius at the poles (tolerance `1e-6`).
3. The half-wave dipole expression safely handles its pole `0/0` values, emits
   no NaN in the response, and counts invalid pole samples.
4. Each of the following is rejected with its exact specified code and is never
   executed: `__import__('os')`, `a = 5`, `x.y`, `foo(theta)`,
   `evaluate('1')`, `theta;phi`, `(1).__class__`, `lambda: 1`,
   `[t for t in [1]]`, `'a'`, `theta if 1 else 2`, and a 501-character input.
5. `9**9**9` completes within a bounded timeout.
6. `theta^2` and `theta**2` produce equivalent samples.
7. API integration tests verify valid HTTP 200 response shape and invalid HTTP
   422 error shape through the Express-to-Python path.

Expected rejection mappings: the 501-character input maps to `TOO_LONG`; parse
failures such as assignment and semicolon-separated expressions map to `SYNTAX`;
disallowed AST structures map to `FORBIDDEN_NODE`; unknown bare names map to
`UNKNOWN_SYMBOL`; unknown bare function calls (including `__import__` and
`evaluate`) map to `UNKNOWN_FUNCTION`. Every rejection test asserts its exact
mapping.

Vitest tests must verify geometry vertex count, absence of duplicated seam
vertices, and that isotropic vertex normals are parallel to position (dot
product greater than `0.99`).

The feature is complete only when module test/typecheck/lint suites relevant to
the changed Python, server, schema/client packages pass.

## Branch and repository constraints

Implementation branch: `feat/analytical-pattern-input`. Work is limited to
`antenna-3D-pattern-generator/`. Existing unrelated untracked files must remain
untouched and must not be included in feature commits.
