import io
import json
from importlib import import_module, util

import pytest

import main


def protocol_module():
    if util.find_spec("protocol") is None:
        pytest.fail("protocol module is not available")
    return import_module("protocol")


def test_process_request_dispatches_analytical_operation():
    response = protocol_module().process_request(
        {"operation": "analyticalPattern", "expression": "1", "quantity": "field",
         "theta_steps": 8, "phi_steps": 8}
    )

    assert response["theta_steps"] == 8
    assert len(response["radii"]) == 7 * 8
    assert response["invalid_sample_count"] == 0


def test_request_mode_serializes_structured_analytical_error(monkeypatch):
    request = {
        "operation": "analyticalPattern",
        "expression": "__import__('os')",
        "quantity": "field",
        "theta_steps": 8,
        "phi_steps": 8,
    }
    output = io.StringIO()
    monkeypatch.setattr(main.sys, "stdin", io.StringIO(json.dumps(request)))
    monkeypatch.setattr(main.sys, "stdout", output)

    exit_code = main.run_request_mode()
    payload = json.loads(output.getvalue())

    assert exit_code != 0
    assert payload["error"]["code"] == "UNKNOWN_FUNCTION"
    assert payload["error"]["position"] == 0
    assert "message" in payload["error"]
