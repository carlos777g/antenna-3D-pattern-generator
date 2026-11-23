import math

import numpy as np
import pytest

from reconstruction.common import db_to_linear, linear_to_db
from reconstruction.patent import (
    AntennaCuts,
    _periodic_interpolate,
    build_grid,
    hybrid_gain,
    reconstruct_patent,
    transition_weight,
)


ANGLES_DEG = np.arange(360, dtype=float)


def make_cuts(
    horizontal_db=None,
    vertical_db=None,
    *,
    horizontal_front_angle_deg=0.0,
    vertical_front_angle_deg=0.0,
    horizontal_direction="cw",
    vertical_direction="cw",
):
    return AntennaCuts(
        horizontal_angles_deg=ANGLES_DEG,
        horizontal_gain_db=np.zeros(360) if horizontal_db is None else horizontal_db,
        vertical_angles_deg=ANGLES_DEG,
        vertical_gain_db=np.zeros(360) if vertical_db is None else vertical_db,
        horizontal_front_angle_deg=horizontal_front_angle_deg,
        vertical_front_angle_deg=vertical_front_angle_deg,
        horizontal_direction=horizontal_direction,
        vertical_direction=vertical_direction,
    )


def test_cubic_transition_has_smooth_symmetric_monotonic_half_cycle():
    phi = np.linspace(0.0, 2.0 * math.pi, 721)
    weights = transition_weight(phi, "cubic")

    assert weights[0] == pytest.approx(0.0)
    assert weights[360] == pytest.approx(1.0)
    assert weights[-1] == pytest.approx(0.0)
    assert np.all(np.diff(weights[:361]) >= -1e-14)
    assert np.allclose(weights[:361], weights[720:359:-1], atol=1e-14)
    assert weights[1] / (math.pi / 360.0) < 0.01
    assert (1.0 - weights[359]) / (math.pi / 360.0) < 0.01


def test_linear_transition_reaches_back_meridian_and_returns_to_front():
    phi = np.deg2rad(np.array([0.0, 90.0, 180.0, 270.0]))

    assert transition_weight(phi, "linear") == pytest.approx([0.0, 0.5, 1.0, 0.5])


def test_hybrid_gain_matches_vertical_cut_at_front_and_back_meridians():
    vertical_db = np.full(360, -20.0)
    vertical_db[0] = 0.0
    vertical_db[90] = -8.0
    vertical_db[180] = -20.0
    vertical_db[270] = -3.0
    horizontal_db = np.full(360, -6.0)
    horizontal_db[0] = 0.0
    cuts = make_cuts(horizontal_db, vertical_db)
    theta = np.deg2rad(np.array([0.0, 90.0, -90.0]))
    phi = np.deg2rad(np.array([0.0, 180.0, 180.0]))

    actual_db = hybrid_gain(cuts, theta, phi)

    assert actual_db[0] == pytest.approx(0.0, abs=1e-10)
    assert actual_db[1] == pytest.approx(-3.0, abs=1e-10)
    assert actual_db[2] == pytest.approx(-8.0, abs=1e-10)


def test_hybrid_gain_correction_zero_reduces_to_rotation_estimate():
    vertical_db = np.full(360, -30.0)
    vertical_db[0] = 0.0
    vertical_db[180] = -3.010299956639812
    horizontal_db = np.zeros(360)
    horizontal_db[0] = 0.0
    horizontal_db[180] = -3.010299956639812
    horizontal_db[270] = 10.0 * math.log10(math.sqrt(0.5))
    cuts = make_cuts(horizontal_db, vertical_db)

    actual_db = hybrid_gain(cuts, np.array([0.0]), np.array([math.pi / 2]))

    # gh(pi)/gh(0) is 1/2 and gv(pi) is half gv(0), so delta is zero.
    rotation_gain = math.sqrt(0.5)
    assert actual_db[0] == pytest.approx(10.0 * math.log10(rotation_gain))


def test_isotropic_cuts_produce_constant_hybrid_gain():
    actual_db = hybrid_gain(
        make_cuts(),
        np.deg2rad(np.array([-90.0, 0.0, 45.0, 90.0])),
        np.deg2rad(np.array([0.0, 37.0, 180.0, 359.0])),
    )

    assert np.allclose(actual_db, 0.0, atol=1e-12)


def test_equation_nine_matches_printed_form_when_horizontal_front_is_one():
    horizontal_db = np.full(360, -6.020599913279624)
    horizontal_db[0] = 0.0
    horizontal_db[180] = -12.041199826559248
    horizontal_db[240] = -3.010299956639812
    vertical_db = np.full(360, -9.0)
    vertical_db[0] = -1.0
    vertical_db[320] = -5.0
    cuts = make_cuts(horizontal_db, vertical_db)
    theta = np.deg2rad(np.array([0.0, 40.0]))
    phi = np.deg2rad(np.array([70.0, 120.0]))

    actual_linear = db_to_linear(hybrid_gain(cuts, theta, phi))
    w = transition_weight(phi, "cubic")
    gh_phi = np.array([0.25, 0.5])
    gh_pi = 0.0625
    gv_theta = np.array([db_to_linear(-1.0), db_to_linear(-5.0)])
    gv_back = np.array([db_to_linear(-9.0), db_to_linear(-9.0)])
    printed = (gh_phi - w * gh_pi) * gv_theta + w * gv_back

    assert actual_linear == pytest.approx(printed, abs=1e-12)


def test_power_db_round_trip_is_accurate():
    magnitudes_db = np.array([-80.0, -30.0, -1.0, 0.0])

    restored_db = np.array(
        [linear_to_db(db_to_linear(value), floor_db=-100.0) for value in magnitudes_db]
    )

    assert restored_db == pytest.approx(magnitudes_db, abs=1e-9)


def test_hybrid_gain_broadcasts_scalar_and_mesh_queries():
    scalar = hybrid_gain(make_cuts(), np.asarray(0.0), np.asarray(0.0))
    theta = np.deg2rad(np.array([0.0, 10.0, 20.0]))[:, None]
    phi = np.deg2rad(np.array([0.0, 90.0, 180.0, 270.0]))[None, :]

    result = hybrid_gain(make_cuts(), theta, phi)

    assert np.asarray(scalar).shape == ()
    assert scalar == pytest.approx(0.0, abs=1e-12)
    assert result.shape == (3, 4)
    assert np.isfinite(result).all()


def test_invalid_transition_name_is_rejected():
    with pytest.raises(ValueError, match="weight"):
        transition_weight(np.array([0.0]), "smooth")


@pytest.mark.parametrize("bad_direction", ["north", "", None])
def test_invalid_cut_direction_is_rejected(bad_direction):
    with pytest.raises(ValueError, match="direction"):
        make_cuts(horizontal_direction=bad_direction)


def test_empty_or_mismatched_cut_arrays_are_rejected():
    with pytest.raises(ValueError, match="shape|samples|angles"):
        make_cuts(horizontal_db=np.zeros(359))


def test_front_angle_must_be_finite_and_in_half_open_turn():
    with pytest.raises(ValueError, match="front.*angle|front_angle"):
        make_cuts(horizontal_front_angle_deg=360.0)


def test_fractional_front_angle_uses_periodic_linear_power_interpolation():
    gains = np.full(360, 0.01)
    gains[0] = 0.25
    gains[359] = 0.0625

    actual = _periodic_interpolate(ANGLES_DEG, gains, np.array([359.5]))

    assert actual[0] == pytest.approx(0.15625, abs=1e-12)


def test_clockwise_and_counterclockwise_directions_mirror_horizontal_lookup():
    horizontal_db = np.full(360, -20.0)
    horizontal_db[0] = 0.0
    horizontal_db[180] = 0.0
    horizontal_db[350] = -3.0
    horizontal_db[10] = -12.0
    clockwise = make_cuts(horizontal_db, horizontal_front_angle_deg=0.0)
    counterclockwise = make_cuts(
        horizontal_db,
        horizontal_front_angle_deg=0.0,
        horizontal_direction="ccw",
    )

    cw_gain = hybrid_gain(clockwise, np.array([0.0]), np.deg2rad(np.array([10.0])))
    ccw_gain = hybrid_gain(counterclockwise, np.array([0.0]), np.deg2rad(np.array([10.0])))

    assert cw_gain[0] == pytest.approx(-3.0, abs=1e-10)
    assert ccw_gain[0] == pytest.approx(-12.0, abs=1e-10)


def test_near_null_horizontal_front_uses_fallback_in_both_formula_terms():
    horizontal_db = np.full(360, -30.0)
    horizontal_db[0] = -100.0
    horizontal_db[180] = -30.0
    vertical_db = np.full(360, -20.0)
    vertical_db[0] = 0.0
    vertical_db[180] = -6.0
    cuts = make_cuts(horizontal_db, vertical_db)

    result = reconstruct_patent(cuts, 1.0)
    actual_db = hybrid_gain(cuts, np.array([0.0]), np.array([0.0]))
    actual_interior_db = hybrid_gain(
        cuts,
        np.array([0.0]),
        np.array([math.pi / 2.0]),
    )

    assert result["normalization_fallback_used"] is True
    assert actual_db[0] == pytest.approx(-60.0, abs=1e-8)
    expected_interior_gain = 1.0 + 0.5 * (10.0 ** (-6.0 / 10.0) - 1.0)
    assert actual_interior_db[0] == pytest.approx(
        10.0 * math.log10(expected_interior_gain),
        abs=1e-8,
    )


def test_non_positive_formula_values_are_clamped_and_counted():
    horizontal_db = np.full(360, -120.0)
    horizontal_db[0] = 0.0
    horizontal_db[180] = 0.0
    vertical_db = np.full(360, -120.0)
    vertical_db[180] = 0.0
    cuts = make_cuts(horizontal_db, vertical_db)

    result = reconstruct_patent(cuts, 1.0)

    assert result["clamped_sample_count"] > 0
    assert np.isfinite(result["magnitude_db"]).all()


def test_build_grid_maps_output_polar_rows_to_elevation_and_omits_seam():
    theta, phi = build_grid(90.0, 90.0)

    assert theta.shape == (3, 4)
    assert phi.shape == (3, 4)
    assert np.rad2deg(theta[:, 0]) == pytest.approx([90.0, 0.0, -90.0])
    assert np.rad2deg(phi[0]) == pytest.approx([0.0, 90.0, 180.0, 270.0])


@pytest.mark.parametrize(
    ("step_deg", "theta_count", "phi_count"),
    [(1.0, 181, 360), (0.5, 361, 720), (0.2, 901, 1800)],
)
def test_reconstruct_patent_builds_supported_pattern_sizes(step_deg, theta_count, phi_count):
    result = reconstruct_patent(make_cuts(), step_deg)

    assert len(result["magnitude_db"]) == theta_count * phi_count
    assert result["angular_step_deg"] == step_deg


def test_reconstruct_patent_reports_pre_collapse_pole_variance_and_constant_rows():
    horizontal_db = np.full(360, -12.0)
    horizontal_db[0] = 0.0
    vertical_db = np.full(360, -18.0)
    vertical_db[90] = 0.0
    cuts = make_cuts(horizontal_db, vertical_db)

    result = reconstruct_patent(cuts, 1.0)
    phi_count = 360
    north_row = result["magnitude_db"][:phi_count]
    south_row = result["magnitude_db"][-phi_count:]

    assert result["north_pole_phi_variance"] > 0.0
    assert result["south_pole_phi_variance"] > 0.0
    assert np.all(np.asarray(north_row) == north_row[0])
    assert np.all(np.asarray(south_row) == south_row[0])
    assert result["range_db"]["max"] == pytest.approx(0.0)
    assert result["symmetry_assumption"] == "none"


def test_equator_deviation_is_reported_without_forcing_horizontal_match():
    horizontal_db = np.full(360, -10.0)
    horizontal_db[0] = 0.0
    vertical_db = np.full(360, -20.0)
    vertical_db[0] = -3.0
    vertical_db[180] = -9.0

    result = reconstruct_patent(make_cuts(horizontal_db, vertical_db), 1.0)

    assert result["equator_max_deviation_db"] > 0.0


def test_swapped_role_comparison_is_measured_without_asserting_equality():
    horizontal_db = np.linspace(0.0, -18.0, 360)
    vertical_db = np.linspace(-3.0, -24.0, 360)
    cuts = make_cuts(horizontal_db, vertical_db)
    swapped = AntennaCuts(
        horizontal_angles_deg=cuts.vertical_angles_deg,
        horizontal_gain_db=cuts.vertical_gain_db,
        vertical_angles_deg=cuts.horizontal_angles_deg,
        vertical_gain_db=cuts.horizontal_gain_db,
    )

    original_gain = hybrid_gain(cuts, np.array([0.2]), np.array([1.0]))
    swapped_gain = hybrid_gain(swapped, np.array([0.2]), np.array([1.0]))
    measured_difference_db = float(abs(original_gain[0] - swapped_gain[0]))

    assert math.isfinite(measured_difference_db)
