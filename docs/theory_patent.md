# Hybrid 3D antenna pattern from two 2D cuts

Source: US7535425B2 (Vicharelli, Fagen). Equation numbers below refer to it.
This document is the implementation contract. Where it deviates from the
patent, the deviation is marked PROJECT DECISION.

## Conventions
- Origin: antenna phase center. Boresight: +X.
- phi: azimuth in [0, 2*pi). theta: elevation from the X-Y plane, [-pi/2, pi/2].
- gv: vertical cut over the full [0, 2*pi), periodic. Evaluate as gv(theta mod 2*pi).
  Hence the patent's theta' mapping (Eq. 2) reduces to modular indexing.
- gh: horizontal cut over [0, 2*pi), index 0 = boresight.
- V1 roles: XY is gh and XZ is gv. Reject XY+YZ until the YZ meridian rotation
  is explicitly designed. The top-level session plane remains XZ.
- Each view may specify frontAngleDeg, the raw chart angle selected as its
  canonical front. It is finite in [0, 360), defaults to 0, and can be selected
  independently for XY and XZ. Extracted sample angles advance clockwise.
  Horizontal front aligns with +X/boresight; vertical front aligns with the
  equatorial +X direction.
- gh is a SHAPE TEMPLATE, not a literal equatorial cross-section (patent, Eq. 5 discussion).
  Only the ratios gh(phi)/gh(0) and gh(pi)/gh(0) are used.
- Input direction (CW or CCW) is an explicit parameter for each cut: phi = +/- phi'.
- PROJECT DECISION: positive physical azimuth advances from +X toward +Y, and
  positive elevation advances toward +Z. Therefore CW raw chart angles map to
  decreasing physical angles (`raw = frontAngleDeg - physicalAngleDeg`); CCW
  raw chart angles map to increasing physical angles.
- Interpolate missing angles linearly, in the linear domain, with periodic wrap.

## Units
- Input in dB. PROJECT DECISION: convert to linear POWER, 10 ** (dB / 10).
  (The patent does not specify linear vs dB; ratios in dB are meaningless.)
- Output converted back to dB after clamping linear values to >= eps.
  Report the number of clamped samples.
- PROJECT DECISION: eps = 1e-6 and tol = 1e-6 (linear power).

## Algorithm
W_lin(phi) = phi/pi              for 0 <= phi <= pi
           = (2*pi - phi)/pi     for pi < phi <= 2*pi
W(phi)     = 3*W_lin**2 - 2*W_lin**3        (Eq. 13)   # selectable: "linear" (Eq. 12), "cubic"

norm = gh(0)
G_R  = (gh(phi) / norm) * gv(theta)                      (Eq. 5)
G_new = G_R + W * ( gv(pi - theta) - (gh(pi) / norm) * gv(theta) )   (Eq. 9, canonical)

Do NOT implement the printed Eq. 10 / Eq. 14 directly: they omit the division
of gh(pi) by gh(0). They are equivalent to Eq. 9 only when gh(0) == 1.

### Fallback (Eq. 6)
If gh(0) < tol * gh_max: norm = gh_max.
PROJECT DECISION: apply the same norm in BOTH G_R and the correction term.
The patent only specifies it for G_R. Consequence: G_new(theta, 0) != gv(theta)
in this branch. Document it, test it, and expose a flag indicating the fallback was used.

## Public API
- AntennaCuts: dataclass holding angles and gain_db arrays for both cuts, their
  independently selected front angles, and per-cut CW/CCW direction flags.
- hybrid_gain(cuts, theta, phi, *, weight="cubic") -> ndarray (dB)
  Vectorized over broadcastable theta/phi. No Python loops over samples.
  Serves both the full-grid use case and single-direction queries.
- build_grid(d_theta_deg, d_phi_deg) -> (theta, phi) meshgrid.
- PROJECT DECISION: formula theta is elevation. For the output contract's polar
  angle thetaPolar from +Z, evaluate each row at theta = 90 degrees - thetaPolar.
- PROJECT DECISION: hybrid_gain does not globally normalize; the complete grid
  is normalized by its maximum before serialization. Measure each raw pole's
  azimuthal variance, then collapse each pole row to its mean linear gain to
  satisfy the shared pattern3d constant-pole-row requirement.

## Required invariants (property tests)
1. phi = 0  -> G_new == gv(theta) for all theta (normal branch only).
2. phi = pi -> G_new == gv(pi - theta) for all theta.
3. W(0) = 0, W(pi) = 1, W'(0) = W'(pi) = 0, W monotonic on [0, pi], symmetric about pi.
4. If correction term == 0 (gv(pi - theta) == (gh(pi)/gh(0)) * gv(theta)) -> G_new == G_R.
5. Isotropic input (constant gv, constant gh) -> constant output.
6. Eq. 9 equals printed Eq. 10 within 1e-12 when gh(0) == 1.
7. Equator: G_new(0, phi) == gh(phi) only when gv(0) == gh(0) and gv(pi) == gh(pi).
   Otherwise assert the deviation is reported, not hidden.
8. No NaN or inf for any valid input.
9. dB -> linear -> dB round trip within 1e-9.
10. C1 continuity in phi: bounded finite-difference jump (cubic weight).
11. Report phi-variance of G_new at theta = +/- pi/2 (known non-uniqueness at the poles).
12. Swapped-cuts property claimed by the patent: measure and report; do not assert.

## Regression data
- tests/data/: real vertical/horizontal cut pair(s) with electrical down-tilt.
- Patent coverage areas (25.6, 27.1, 47.9, 26.9, 30.7, 43.0 km2) are NOT acceptance
  criteria: they depend on terrain and a propagation model not available here.
  The back-lobe error of the rotation method (over 12 dB) can be reproduced only
  with the same antenna data.

## Open decisions
- No open implementation decisions for v1. Defaults and resolved choices are
  recorded above and in docs/theory.md's interpretation log.

## Out of scope (v1)
- Non-orthogonal cuts (patent: change rotation axis; valid only for moderate deviation).
- More than two cuts (patent: apply sequentially per sector).
- Mechanical tilt, polarization, frequency dependence.
- Rendering and visualization.
