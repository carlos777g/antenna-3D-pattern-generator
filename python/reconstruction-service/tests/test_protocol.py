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


def patent_session(planes=("XY", "XZ"), top_level_plane="XZ"):
    return {
        "schemaVersion": 1,
        "sourceType": "image",
        "plane": top_level_plane,
        "metadata": {
            "provider": "synthetic",
            "antennaType": "test",
            "polarization": "vertical",
        },
        "reconstructionMethod": None,
        "views": [
            {
                "plane": plane,
                "frontAngleDeg": 25.5 if plane == "XY" else 270.0,
                "pattern": [
                    {"angleDeg": float(index), "magnitudeDb": 0.0}
                    for index in range(360)
                ],
            }
            for plane in planes
        ],
        "computed": {"directivityDb": None, "efficiency": None},
    }


def reconstruction_result(angular_step_deg=1.0):
    theta_count = round(180 / angular_step_deg) + 1
    phi_count = round(360 / angular_step_deg)
    return {
        "magnitude_db": [0.0] * (theta_count * phi_count),
        "range_db": {"min": 0.0, "max": 0.0},
        "symmetry_assumption": "axial",
        "front_back_difference_db": 1.25,
        "angular_step_deg": angular_step_deg,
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

    extraction_calls = []
    reconstruction_calls = []

    def fake_extract(**kwargs):
        extraction_calls.append(kwargs)
        return {"json_path": str(extraction_json)}

    def fake_reconstruct(session, **kwargs):
        reconstruction_calls.append(kwargs)
        return reconstruction_result(kwargs["angular_step_deg"])

    monkeypatch.setattr("protocol.process_single_image", fake_extract)
    monkeypatch.setattr("protocol.reconstruct_revolution", fake_reconstruct)

    result = process_request({
        "imagePath": str(tmp_path / "input.png"),
        "provider": "synthetic",
        "plane": "XZ",
        "reconstructionMethod": "revolution",
        "angularStepDeg": 0.5,
        "outputDir": str(tmp_path),
    })

    assert result["pattern3d"]["symmetryAssumption"] == "axial"
    assert result["diagnostics"]["frontBackDifferenceDb"] == 1.25
    assert extraction_calls[0]["angular_step_deg"] == 0.5
    assert reconstruction_calls[0]["angular_step_deg"] == 0.5
    assert result["pattern3d"]["thetaDeg"] == {
        "start": 0, "stop": 180, "stepDeg": 0.5, "count": 361,
    }
    assert result["pattern3d"]["phiDeg"] == {
        "start": 0, "stop": 359.5, "stepDeg": 0.5, "count": 720,
    }


def test_process_request_defaults_resolution_to_one_degree(monkeypatch, tmp_path):
    extraction_json = tmp_path / "extracted.json"
    extraction_json.write_text(json.dumps(extracted_session()), encoding="utf-8")
    extraction_calls = []
    reconstruction_calls = []
    monkeypatch.setattr(
        "protocol.process_single_image",
        lambda **kwargs: (extraction_calls.append(kwargs) or {"json_path": str(extraction_json)}),
    )
    monkeypatch.setattr(
        "protocol.reconstruct_revolution",
        lambda _session, **kwargs: (reconstruction_calls.append(kwargs) or reconstruction_result()),
    )

    process_request({
        "imagePath": str(tmp_path / "input.png"),
        "provider": "synthetic",
        "plane": "XZ",
        "reconstructionMethod": "revolution",
    })

    assert extraction_calls[0]["angular_step_deg"] == 1.0
    assert reconstruction_calls[0]["angular_step_deg"] == 1.0


@pytest.mark.parametrize("invalid_step", [0, float("inf"), 0.3, "invalid", True])
def test_process_request_rejects_unsupported_angular_resolution(
    invalid_step, monkeypatch, tmp_path
):
    monkeypatch.setattr(
        "protocol.process_single_image",
        lambda **_kwargs: (_ for _ in ()).throw(AssertionError("must reject before extraction")),
    )
    with pytest.raises(ProtocolError, match="angularStepDeg"):
        process_request({
            "imagePath": str(tmp_path / "input.png"),
            "provider": "synthetic",
            "plane": "XZ",
            "reconstructionMethod": "revolution",
            "angularStepDeg": invalid_step,
        })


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


def test_process_request_reconstructs_prepared_patent_session_without_image_extraction(
    monkeypatch,
):
    monkeypatch.setattr(
        "protocol.process_single_image",
        lambda **_kwargs: (_ for _ in ()).throw(
            AssertionError("patent JSON reconstruction must not extract one image")
        ),
    )

    result = process_request({
        "plane": "XZ",
        "reconstructionMethod": "patent",
        "angularStepDeg": 1.0,
        "extractedSession": patent_session(),
    })

    assert result["reconstructionMethod"] == "patent"
    assert result["plane"] == "XZ"
    assert [view["plane"] for view in result["views"]] == ["XY", "XZ"]
    assert [view["frontAngleDeg"] for view in result["views"]] == [25.5, 270.0]
    assert result["pattern3d"]["symmetryAssumption"] == "none"
    assert len(result["pattern3d"]["magnitudeDb"]) == 181 * 360
    assert result["diagnostics"]["frontBackDifferenceDb"] is None
    assert "normalizationFallbackUsed" in result["diagnostics"]


def test_process_request_extracts_xy_and_xz_images_for_patent(monkeypatch, tmp_path):
    calls = []
    reconstruction_calls = []

    def fake_extract(**kwargs):
        calls.append(kwargs)
        path = tmp_path / f"{kwargs['plane']}.json"
        session = extracted_session(kwargs["plane"])
        session["views"][0]["pattern"] = patent_session((kwargs["plane"], kwargs["plane"]))["views"][0]["pattern"]
        path.write_text(json.dumps(session), encoding="utf-8")
        return {"json_path": str(path)}

    monkeypatch.setattr("protocol.process_single_image", fake_extract)
    monkeypatch.setattr(
        "protocol.reconstruct_patent",
        lambda cuts, step: (reconstruction_calls.append((cuts, step)) or {
            **reconstruction_result(step),
            "normalization_fallback_used": False,
            "clamped_sample_count": 0,
            "equator_max_deviation_db": 0.0,
            "north_pole_phi_variance": 0.0,
            "south_pole_phi_variance": 0.0,
            "symmetry_assumption": "none",
        }),
    )

    result = process_request({
        "xyImagePath": str(tmp_path / "same.png"),
        "xzImagePath": str(tmp_path / "same.png"),
        "provider": "synthetic",
        "plane": "XZ",
        "reconstructionMethod": "patent",
        "horizontalFrontAngleDeg": 12.0,
        "verticalFrontAngleDeg": 30.0,
        "outputDir": str(tmp_path / "output"),
    })

    assert [call["plane"] for call in calls] == ["XY", "XZ"]
    assert [call["manufacturer"] for call in calls] == ["synthetic", "synthetic"]
    assert calls[0]["output_dir"] != calls[1]["output_dir"]
    assert [view["plane"] for view in result["views"]] == ["XY", "XZ"]
    assert [view["frontAngleDeg"] for view in result["views"]] == [12.0, 30.0]
    assert result["plane"] == "XZ"
    assert result["reconstructionMethod"] == "patent"
    assert reconstruction_calls[0][1] == 1.0


@pytest.mark.parametrize("missing_path", ["xyImagePath", "xzImagePath"])
def test_patent_image_request_requires_both_paths(monkeypatch, tmp_path, missing_path):
    request = {
        "xyImagePath": str(tmp_path / "xy.png"),
        "xzImagePath": str(tmp_path / "xz.png"),
        "provider": "synthetic",
        "plane": "XZ",
        "reconstructionMethod": "patent",
    }
    request.pop(missing_path)
    monkeypatch.setattr(
        "protocol.process_single_image",
        lambda **_kwargs: (_ for _ in ()).throw(AssertionError("must validate both paths")),
    )
    with pytest.raises(ProtocolError, match=missing_path):
        process_request(request)


@pytest.mark.parametrize("failed_plane", ["XY", "XZ"])
def test_patent_image_extraction_errors_name_the_failed_role(
    monkeypatch, tmp_path, failed_plane
):
    calls = []

    def fake_extract(**kwargs):
        calls.append(kwargs["plane"])
        if kwargs["plane"] == failed_plane:
            raise ValueError("cannot decode image")
        path = tmp_path / f"{kwargs['plane']}.json"
        session = extracted_session(kwargs["plane"])
        session["views"][0]["pattern"] = patent_session((kwargs["plane"], kwargs["plane"]))["views"][0]["pattern"]
        path.write_text(json.dumps(session), encoding="utf-8")
        return {"json_path": str(path)}

    monkeypatch.setattr("protocol.process_single_image", fake_extract)
    request = {
        "xyImagePath": str(tmp_path / "same.png"),
        "xzImagePath": str(tmp_path / "same.png"),
        "provider": "synthetic",
        "plane": "XZ",
        "reconstructionMethod": "patent",
    }
    with pytest.raises(ProtocolError, match=f"{failed_plane} extraction failed"):
        process_request(request)


def test_patent_image_request_reports_undecodable_bytes_as_xy_failure(tmp_path):
    invalid_image = tmp_path / "invalid.png"
    invalid_image.write_bytes(b"not an image")
    request = {
        "xyImagePath": str(invalid_image),
        "xzImagePath": str(invalid_image),
        "provider": "taoglas",
        "plane": "XZ",
        "reconstructionMethod": "patent",
        "outputDir": str(tmp_path / "output"),
    }
    with pytest.raises(ProtocolError, match="XY extraction failed"):
        process_request(request)


@pytest.mark.parametrize(
    ("planes", "top_level_plane", "message"),
    [
        (("XY", "XY"), "XZ", "one XY and one XZ"),
        (("XY", "YZ"), "XZ", "one XY and one XZ"),
        (("XY", "XZ"), "XY", "plane must be XZ"),
    ],
)
def test_process_request_rejects_invalid_patent_view_roles(
    planes, top_level_plane, message
):
    with pytest.raises(ProtocolError, match=message):
        process_request({
            "plane": "XZ",
            "reconstructionMethod": "patent",
            "extractedSession": patent_session(planes, top_level_plane),
        })


def test_process_request_rejects_invalid_patent_front_angle():
    session = patent_session()
    session["views"][0]["frontAngleDeg"] = 360.0

    with pytest.raises(ProtocolError, match="front angle"):
        process_request({
            "plane": "XZ",
            "reconstructionMethod": "patent",
            "extractedSession": session,
        })


def test_patent_request_requires_an_extracted_two_view_session(monkeypatch, tmp_path):
    monkeypatch.setattr(
        "protocol.process_single_image",
        lambda **_kwargs: (_ for _ in ()).throw(
            AssertionError("single-image extraction is not a patent input")
        ),
    )

    with pytest.raises(ProtocolError, match="two cut image paths"):
        process_request({
            "imagePath": str(tmp_path / "input.png"),
            "provider": "synthetic",
            "plane": "XZ",
            "reconstructionMethod": "patent",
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
