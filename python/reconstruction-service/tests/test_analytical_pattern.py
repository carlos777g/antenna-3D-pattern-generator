from importlib import import_module, util
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import pytest


def analytic_module():
    if util.find_spec("analytical_pattern") is None:
        pytest.fail("analytical_pattern module is not implemented")
    return import_module("analytical_pattern")


def request(expression="1", quantity="field", **overrides):
    return {"expression": expression, "quantity": quantity, **overrides}


def test_isotropic_field_returns_equal_unit_radii_and_zero_db():
    response = analytic_module().build_analytical_pattern(request("1"))

    assert response["radii"] == [1.0] * ((90 - 1) * 180)
    assert response["level_db"] == [0.0] * ((90 - 1) * 180)
    assert response["pole_north_radius"] == 1.0
    assert response["pole_south_radius"] == 1.0
    assert response["max_value"] == 1.0


def test_sine_field_linear_scale_has_unit_equator_and_zero_poles():
    response = analytic_module().build_analytical_pattern(
        request("sin(theta)", linear_scale=True, theta_steps=8, phi_steps=8)
    )
    equator_row = (response["theta_steps"] // 2) - 1
    equator_value = response["radii"][equator_row * response["phi_steps"]]

    assert equator_value == pytest.approx(1.0)
    assert response["pole_north_radius"] == pytest.approx(0.0, abs=1e-6)
    assert response["pole_south_radius"] == pytest.approx(0.0, abs=1e-6)


def test_half_wave_expression_counts_pole_singularities_without_non_finite_output():
    response = analytic_module().build_analytical_pattern(
        request(
            "cos(pi/2*cos(theta))/sin(theta)",
            theta_steps=8,
            phi_steps=8,
        )
    )

    assert response["invalid_sample_count"] >= response["phi_steps"]
    assert all(np.isfinite(response[key]).all() for key in ("radii", "level_db"))
    assert np.isfinite(response["pole_north_radius"])
    assert np.isfinite(response["pole_south_radius"])


def test_response_uses_interior_theta_rows_and_row_major_layout():
    response = analytic_module().build_analytical_pattern(
        request("theta", theta_steps=8, phi_steps=9)
    )

    assert response["theta_steps"] == 8
    assert response["phi_steps"] == 9
    assert len(response["radii"]) == (8 - 1) * 9
    assert len(response["level_db"]) == len(response["radii"])
    assert response["radii"][0] == pytest.approx(response["radii"][8])
    assert response["radii"][0] < response["radii"][9]


def test_dynamic_range_clamps_low_power_to_zero_radius():
    response = analytic_module().build_analytical_pattern(
        request("exp(-100*theta)", dynamic_range_db=10, theta_steps=8, phi_steps=8)
    )

    assert set(response["radii"]) == {0.0}
    assert set(response["level_db"]) == {-120.0}


def test_zero_power_returns_no_valid_samples_error():
    with pytest.raises(analytic_module().AnalyticalRequestError) as caught:
        analytic_module().build_analytical_pattern(request("0"))

    assert caught.value.code == "NO_VALID_SAMPLES"


def test_all_non_finite_samples_return_no_valid_samples_error():
    with pytest.raises(analytic_module().AnalyticalRequestError) as caught:
        analytic_module().build_analytical_pattern(
            request("sqrt(-1)", theta_steps=8, phi_steps=8)
        )

    assert caught.value.code == "NO_VALID_SAMPLES"


def test_rejects_invalid_request_envelope():
    module = analytic_module()
    invalid_requests = [
        request("1", unknown=True),
        request("1", theta_steps=True),
        request("1", phi_steps=7),
        request("1", theta_steps=361),
        request("1", quantity="amplitude"),
        request("1", quantity=[]),
        request("1", dynamic_range_db=float("nan")),
        request("1", linear_scale=1),
        request(1),
    ]

    for invalid_request in invalid_requests:
        with pytest.raises(module.AnalyticalRequestError) as caught:
            module.build_analytical_pattern(invalid_request)
        assert caught.value.code == "INVALID_REQUEST"


def test_defaults_and_grid_boundaries_are_applied():
    module = analytic_module()
    defaulted = module.build_analytical_pattern(request("1"))
    minimum = module.build_analytical_pattern(
        request("1", theta_steps=8, phi_steps=8, dynamic_range_db=10)
    )
    maximum = module.build_analytical_pattern(
        request("1", theta_steps=360, phi_steps=720, dynamic_range_db=120)
    )

    assert (defaulted["theta_steps"], defaulted["phi_steps"]) == (90, 180)
    assert (minimum["theta_steps"], minimum["phi_steps"]) == (8, 8)
    assert (maximum["theta_steps"], maximum["phi_steps"]) == (360, 720)


def test_empty_and_overlong_expressions_have_specific_error_codes():
    module = analytic_module()

    for expression, code in [("  ", "EMPTY"), ("1" * 501, "TOO_LONG")]:
        with pytest.raises(module.AnalyticalRequestError) as caught:
            module.build_analytical_pattern(request(expression))
        assert caught.value.code == code


def test_large_power_is_bounded_and_non_finite_samples_are_counted():
    service_root = Path(__file__).resolve().parents[1]
    completed = subprocess.run(
        [sys.executable, str(service_root / "main.py"), "--request-stdin"],
        input=json.dumps({
            "operation": "analyticalPattern",
            **request("9**9**9", theta_steps=8, phi_steps=8),
        }),
        capture_output=True,
        text=True,
        timeout=3,
        check=False,
        cwd=service_root,
    )

    assert completed.returncode != 0
    assert json.loads(completed.stdout)["error"]["code"] == "NO_VALID_SAMPLES"
