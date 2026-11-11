import math

import pytest

from reconstruction.revolution import reconstruct_revolution


THETA_COUNT = 181
PHI_COUNT = 360


def make_session(magnitude_at_angle, plane="XZ", step_deg=1.0):
    sample_count = round(360 / step_deg)
    return {
        "sourceType": "image",
        "plane": plane,
        "metadata": {
            "provider": "synthetic",
            "antennaType": "test",
            "polarization": "vertical",
        },
        "reconstructionMethod": None,
        "views": [{
            "plane": plane,
            "pattern": [
                {"angleDeg": angle, "magnitudeDb": magnitude_at_angle(angle)}
                for index in range(sample_count)
                for angle in [index * step_deg]
            ],
        }],
        "computed": {"directivityDb": None, "efficiency": None},
    }


@pytest.mark.parametrize(
    ("step_deg", "theta_count", "phi_count"),
    [(1.0, 181, 360), (0.5, 361, 720), (0.2, 901, 1800)],
)
def test_revolution_grid_dimensions_follow_requested_step(step_deg, theta_count, phi_count):
    session = make_session(lambda angle: -abs(angle - 90), step_deg=step_deg)

    result = reconstruct_revolution(session, angular_step_deg=step_deg)

    assert result["angular_step_deg"] == step_deg
    assert len(result["magnitude_db"]) == theta_count * phi_count
    assert result["magnitude_db"][round(90 / step_deg) * phi_count] == pytest.approx(0.0)
    for pole_row in (0, theta_count - 1):
        start = pole_row * phi_count
        assert len(set(result["magnitude_db"][start:start + phi_count])) == 1


def row(result, theta):
    start = theta * PHI_COUNT
    return result["magnitude_db"][start:start + PHI_COUNT]


def test_isotropic_vertical_view_produces_an_isotropic_grid():
    result = reconstruct_revolution(make_session(lambda _angle: 0.0))

    assert len(result["magnitude_db"]) == THETA_COUNT * PHI_COUNT
    assert set(result["magnitude_db"]) == {0.0}
    assert result["symmetry_assumption"] == "axial"
    assert result["front_back_difference_db"] == 0.0


def test_symmetric_profile_is_repeated_for_every_azimuth():
    def profile(angle):
        return {
            0: 0.0,
            90: -90.0,
            180: -90.0,
            270: -90.0,
        }.get(angle, -60.0)

    result = reconstruct_revolution(make_session(profile), floor_db=-120.0)

    assert row(result, 0) == [0.0] * PHI_COUNT
    assert row(result, 90) == [-90.0] * PHI_COUNT
    assert row(result, 180) == [-90.0] * PHI_COUNT


def test_north_boresight_peak_becomes_a_pole_not_an_equatorial_ring():
    result = reconstruct_revolution(
        make_session(lambda angle: 0.0 if angle in {0, 359, 1} else -30.0)
    )

    assert row(result, 0)[0] == pytest.approx(0.0)
    assert row(result, 90)[0] < -20.0
    assert row(result, 180)[0] < -20.0


def test_revolution_uses_the_first_half_without_averaging_the_other_half():
    def magnitude(angle):
        if angle == 0:
            return 0.0
        if angle == 90:
            return -5.0
        if angle == 270:
            return -35.0
        return -60.0

    result = reconstruct_revolution(make_session(magnitude))

    assert result["magnitude_db"][90 * PHI_COUNT] == pytest.approx(-5.0)
    assert result["front_back_difference_db"] == pytest.approx(30.0)


def test_yz_is_accepted_with_the_same_vertical_mapping():
    result = reconstruct_revolution(make_session(lambda angle: -float(angle), plane="YZ"))

    assert result["symmetry_assumption"] == "axial"
    assert len(result["magnitude_db"]) == THETA_COUNT * PHI_COUNT


def test_contract_float_angles_are_accepted_when_they_are_integer_degrees():
    session = make_session(lambda _angle: 0.0)
    for sample in session["views"][0]["pattern"]:
        sample["angleDeg"] = float(sample["angleDeg"])

    result = reconstruct_revolution(session)

    assert result["range_db"] == {"min": 0.0, "max": 0.0}


def test_xy_view_is_rejected():
    with pytest.raises(ValueError, match="vertical"):
        reconstruct_revolution(make_session(lambda _angle: 0.0, plane="XY"))


def test_output_has_constant_poles_finite_values_and_zero_db_maximum():
    result = reconstruct_revolution(make_session(lambda angle: -float(angle % 37)))
    magnitudes = result["magnitude_db"]

    assert all(math.isfinite(value) for value in magnitudes)
    assert row(result, 0) == [row(result, 0)[0]] * PHI_COUNT
    assert row(result, 180) == [row(result, 180)[0]] * PHI_COUNT
    assert max(magnitudes) == 0.0
    assert result["range_db"]["max"] == 0.0
