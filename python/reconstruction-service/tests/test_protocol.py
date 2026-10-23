import io
import json
from pathlib import Path

import pytest

import main
from modules.result_writer import build_reconstruction_payload
from protocol import ProtocolError, process_request, read_request, write_response


def extracted_session(plane="XZ"):
    return {
        "schemaVersion": 1,
        "sourceType": "image",
        "plane": plane,
        "metadata": {
            "provider": "synthetic",
            "antennaType": "test",
            "polarization": "vertical",
        },
        "reconstructionMethod": None,
        "views": [{"plane": plane, "pattern": []}],
        "computed": {"directivityDb": None, "efficiency": None},
    }


def reconstruction_result():
    return {
        "magnitude_db": [0.0] * (181 * 360),
        "range_db": {"min": 0.0, "max": 0.0},
        "symmetry_assumption": "axial",
        "front_back_difference_db": 1.25,
    }


def test_read_and_write_json_protocol():
    request = {"imagePath": "/tmp/input.png", "plane": "XZ"}
    input_stream = io.StringIO(json.dumps(request))
    output_stream = io.StringIO()

    assert read_request(input_stream) == request
    write_response(output_stream, request)

    assert json.loads(output_stream.getvalue()) == request


def test_reconstruction_payload_contains_contract_fields():
    payload = build_reconstruction_payload(
        extracted_session(), reconstruction_result(), "revolution"
    )

    assert payload["schemaVersion"] == 1
    assert payload["reconstructionMethod"] == "revolution"
    assert payload["pattern3d"]["thetaDeg"]["count"] == 181
    assert payload["pattern3d"]["phiDeg"]["count"] == 360
    assert payload["diagnostics"]["frontBackDifferenceDb"] == 1.25


def test_process_request_runs_extraction_and_reconstruction(monkeypatch, tmp_path):
    extraction_json = tmp_path / "extracted.json"
    extraction_json.write_text(json.dumps(extracted_session()), encoding="utf-8")

    monkeypatch.setattr(
        "protocol.process_single_image",
        lambda **_kwargs: {"json_path": str(extraction_json)},
    )
    monkeypatch.setattr("protocol.reconstruct_revolution", lambda _session: reconstruction_result())

    result = process_request({
        "imagePath": str(tmp_path / "input.png"),
        "provider": "synthetic",
        "plane": "XZ",
        "reconstructionMethod": "revolution",
        "outputDir": str(tmp_path),
    })

    assert result["pattern3d"]["symmetryAssumption"] == "axial"
    assert result["diagnostics"]["frontBackDifferenceDb"] == 1.25


def test_process_request_rejects_missing_metadata(tmp_path):
    with pytest.raises(ProtocolError, match="provider"):
        process_request({
            "imagePath": str(tmp_path / "input.png"),
            "plane": "XZ",
            "reconstructionMethod": "revolution",
        })


def test_process_request_rejects_xy_revolution(monkeypatch, tmp_path):
    monkeypatch.setattr(
        "protocol.process_single_image",
        lambda **_kwargs: {"json_path": str(tmp_path / "extracted.json")},
    )

    with pytest.raises(ProtocolError, match="vertical"):
        process_request({
            "imagePath": str(tmp_path / "input.png"),
            "provider": "synthetic",
            "plane": "XY",
            "reconstructionMethod": "revolution",
        })


def test_request_stdin_flag_is_additive_to_existing_cli():
    args = main.build_arg_parser().parse_args(["--request-stdin"])

    assert args.request_stdin is True
    assert main.build_arg_parser().parse_args([]).request_stdin is False


def test_request_mode_writes_structured_invalid_request_error(monkeypatch):
    output = io.StringIO()
    monkeypatch.setattr(main.sys, "stdin", io.StringIO("{}"))
    monkeypatch.setattr(main.sys, "stdout", output)

    assert main.run_request_mode() == 2
    assert json.loads(output.getvalue())["error"]["code"] == "INVALID_REQUEST"
