from importlib import import_module, util

import numpy as np
import pytest

THETA = np.array([[0.1, 0.2], [0.3, 0.4]], dtype=np.float64)
PHI = np.array([[0.5, 0.6], [0.7, 0.8]], dtype=np.float64)


def analytical_module():
    if util.find_spec("analytic_expression") is None:
        pytest.fail("analytic_expression module is not implemented")
    return import_module("analytic_expression")


def evaluate_expression(expression, theta, phi):
    return analytical_module().evaluate_expression(expression, theta, phi)


def test_allowed_functions_and_constants():
    expression = (
        "sin(theta) + cos(phi) + tan(theta) + asin(theta) + acos(phi) + atan(theta) + "
        "atan2(theta, phi) + sinh(theta) + cosh(phi) + tanh(theta) + exp(theta) + "
        "log(theta) + log10(theta) + sqrt(theta) + abs(-phi) + min(theta, phi) + "
        "max(theta, phi) + sign(theta) + floor(phi) + ceil(theta) + sinc(theta) + "
        "deg2rad(theta) + pi*0 + e*0"
    )

    result = evaluate_expression(expression, THETA, PHI)

    assert result.shape == THETA.shape
    assert np.all(np.isfinite(result))


def test_caret_is_power():
    caret = evaluate_expression("theta^2", THETA, PHI)
    python_power = evaluate_expression("theta**2", THETA, PHI)

    np.testing.assert_array_equal(caret, python_power)


def test_sinc_zero_is_one():
    result = evaluate_expression("sinc(theta)", np.array([0.0]), np.array([0.0]))

    assert result[0] == 1.0


def test_scalar_expression_broadcasts_to_spherical_grid():
    result = evaluate_expression("1", THETA, PHI)

    assert result.shape == THETA.shape
    np.testing.assert_array_equal(result, np.ones_like(THETA))


def test_reports_character_offset_after_non_ascii_text():
    with pytest.raises(analytical_module().AnalyticalExpressionError) as caught:
        evaluate_expression("theta + θ", THETA, PHI)

    assert caught.value.code == "UNKNOWN_SYMBOL"
    assert caught.value.position == 8


@pytest.mark.parametrize(
    ("expression", "expected_code"),
    [
        ("__import__('os')", "UNKNOWN_FUNCTION"),
        ("a = 5", "SYNTAX"),
        ("x.y", "FORBIDDEN_NODE"),
        ("foo(theta)", "UNKNOWN_FUNCTION"),
        ("evaluate('1')", "UNKNOWN_FUNCTION"),
        ("theta;phi", "SYNTAX"),
        ("(1).__class__", "FORBIDDEN_NODE"),
        ("lambda: 1", "FORBIDDEN_NODE"),
        ("[t for t in [1]]", "FORBIDDEN_NODE"),
        ("'a'", "FORBIDDEN_NODE"),
        ("theta if 1 else 2", "FORBIDDEN_NODE"),
        ("x", "UNKNOWN_SYMBOL"),
        ("True", "FORBIDDEN_NODE"),
        ("sin", "FORBIDDEN_NODE"),
    ],
)
def test_rejects_expression_inputs_with_exact_codes(expression, expected_code):
    error_type = analytical_module().AnalyticalExpressionError
    with pytest.raises(error_type) as caught:
        evaluate_expression(expression, THETA, PHI)

    assert caught.value.code == expected_code
    assert caught.value.position is None or caught.value.position >= 0


def test_rejects_ast_depth_above_limit():
    expression = "-" * 31 + "theta"

    error_type = analytical_module().AnalyticalExpressionError
    with pytest.raises(error_type) as caught:
        evaluate_expression(expression, THETA, PHI)

    assert caught.value.code == "TOO_COMPLEX"


def test_rejects_ast_node_count_above_limit():
    expression = "+".join(["theta"] * 70)

    error_type = analytical_module().AnalyticalExpressionError
    with pytest.raises(error_type) as caught:
        evaluate_expression(expression, THETA, PHI)

    assert caught.value.code == "TOO_COMPLEX"
