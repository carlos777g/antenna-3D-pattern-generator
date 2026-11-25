"""JSON stdin/stdout boundary for the Node reconstruction API."""

import json
import math
from pathlib import Path
from typing import TextIO

from analytical_pattern import AnalyticalRequestError, build_analytical_pattern
from modules.result_writer import build_reconstruction_payload
from pipeline import DEFAULT_OUTPUT_DIR, process_single_image
from reconstruction.patent import AntennaCuts, reconstruct_patent
from reconstruction.revolution import reconstruct_revolution


class ProtocolError(ValueError):
    """A request cannot be processed as a reconstruction request."""


SUPPORTED_ANGULAR_STEPS = (1.0, 0.5, 0.2)


def read_request(stream: TextIO) -> dict:
    try:
        request = json.load(stream)
    except json.JSONDecodeError as error:
        raise ProtocolError(f"invalid request JSON: {error.msg}") from error
    if not isinstance(request, dict):
        raise ProtocolError("request JSON must be an object")
    return request


def write_response(stream: TextIO, payload: dict) -> None:
    json.dump(payload, stream, separators=(",", ":"))
    stream.write("\n")
    stream.flush()


def _required_string(request: dict, name: str) -> str:
    value = request.get(name)
    if not isinstance(value, str) or not value.strip():
        raise ProtocolError(f"{name} is required and must be a non-empty string")
    return value


def _validate_extracted_session(value: object, plane: str) -> dict:
    if not isinstance(value, dict):
        raise ProtocolError("extractedSession must be an object")
    if value.get("schemaVersion") != 1 or value.get("sourceType") != "image":
        raise ProtocolError("extractedSession must be a schemaVersion 1 image session")
    if value.get("plane") != plane:
        raise ProtocolError("extractedSession plane must match plane")
    if not isinstance(value.get("metadata"), dict):
        raise ProtocolError("extractedSession metadata must be an object")
    if not isinstance(value.get("computed"), dict):
        raise ProtocolError("extractedSession computed must be an object")
    views = value.get("views")
    if not isinstance(views, list) or len(views) != 1:
        raise ProtocolError("extractedSession must contain exactly one view")
    if not isinstance(views[0], dict) or views[0].get("plane") != plane:
        raise ProtocolError("extractedSession view plane must match plane")
    if not isinstance(views[0].get("pattern"), list):
        raise ProtocolError("extractedSession view must contain a pattern array")
    return value


def _number(value: object, name: str) -> float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
    ):
        raise ProtocolError(f"{name} must be a finite number")
    return float(value)


def _validate_patent_session(value: object, plane: str) -> tuple[dict, AntennaCuts]:
    if not isinstance(value, dict):
        raise ProtocolError("extractedSession must be an object")
    if value.get("schemaVersion") != 1 or value.get("sourceType") != "image":
        raise ProtocolError("extractedSession must be a schemaVersion 1 image session")
    if plane != "XZ" or value.get("plane") != "XZ":
        raise ProtocolError("patent top-level plane must be XZ")
    if not isinstance(value.get("metadata"), dict):
        raise ProtocolError("extractedSession metadata must be an object")
    if not isinstance(value.get("computed"), dict):
        raise ProtocolError("extractedSession computed must be an object")

    views = value.get("views")
    if not isinstance(views, list) or len(views) != 2:
        raise ProtocolError("patent requires exactly one XY and one XZ view")
    by_plane: dict[str, dict] = {}
    for view in views:
        if not isinstance(view, dict) or view.get("plane") not in {"XY", "XZ"}:
            raise ProtocolError("patent requires exactly one XY and one XZ view")
        view_plane = view["plane"]
        if view_plane in by_plane:
            raise ProtocolError("patent requires exactly one XY and one XZ view")
        by_plane[view_plane] = view
    if set(by_plane) != {"XY", "XZ"}:
        raise ProtocolError("patent requires exactly one XY and one XZ view")

    parsed_views: dict[str, dict] = {}
    parsed_patterns: dict[str, tuple[list[float], list[float]]] = {}
    for view_plane, view in by_plane.items():
        front_angle = _number(
            view.get("frontAngleDeg", 0.0),
            f"{view_plane} front angle",
        )
        if front_angle < 0.0 or front_angle >= 360.0:
            raise ProtocolError(f"{view_plane} front angle must be in [0, 360)")
        pattern = view.get("pattern")
        if not isinstance(pattern, list):
            raise ProtocolError(f"{view_plane} pattern must be an array")
        angles: list[float] = []
        gains_db: list[float] = []
        for index, sample in enumerate(pattern):
            if not isinstance(sample, dict):
                raise ProtocolError(f"{view_plane} pattern[{index}] must be an object")
            angles.append(_number(sample.get("angleDeg"), f"{view_plane} angleDeg"))
            gains_db.append(
                _number(sample.get("magnitudeDb"), f"{view_plane} magnitudeDb")
            )
        parsed_views[view_plane] = {**view, "frontAngleDeg": front_angle}
        parsed_patterns[view_plane] = (angles, gains_db)

    try:
        cuts = AntennaCuts(
            horizontal_angles_deg=parsed_patterns["XY"][0],
            horizontal_gain_db=parsed_patterns["XY"][1],
            vertical_angles_deg=parsed_patterns["XZ"][0],
            vertical_gain_db=parsed_patterns["XZ"][1],
            horizontal_front_angle_deg=parsed_views["XY"]["frontAngleDeg"],
            vertical_front_angle_deg=parsed_views["XZ"]["frontAngleDeg"],
            horizontal_direction="cw",
            vertical_direction="cw",
        )
    except ValueError as error:
        raise ProtocolError(f"invalid patent cut: {error}") from error

    extracted = dict(value)
    extracted["views"] = [parsed_views["XY"], parsed_views["XZ"]]
    return extracted, cuts


def process_request(request: dict) -> dict:
    if request.get("operation") == "analyticalPattern":
        analytical_request = {
            name: value for name, value in request.items() if name != "operation"
        }
        return build_analytical_pattern(analytical_request)

    plane = _required_string(request, "plane")
    method = _required_string(request, "reconstructionMethod")
    angular_step_deg = request.get("angularStepDeg", 1.0)
    if (
        isinstance(angular_step_deg, bool)
        or not isinstance(angular_step_deg, (int, float))
        or not math.isfinite(angular_step_deg)
        or float(angular_step_deg) not in SUPPORTED_ANGULAR_STEPS
    ):
        raise ProtocolError(
            f"angularStepDeg must be one of {SUPPORTED_ANGULAR_STEPS}"
        )
    angular_step_deg = float(angular_step_deg)

    if method not in {"revolution", "patent"}:
        raise ProtocolError("reconstructionMethod must be revolution or patent")
    if method == "revolution" and plane not in {"XZ", "YZ"}:
        raise ProtocolError("revolution requires one vertical XZ or YZ view")
    if method == "patent" and plane != "XZ":
        raise ProtocolError("patent top-level plane must be XZ")

    if method == "patent":
        if "imagePath" in request:
            raise ProtocolError("patent requires two cut image paths, not imagePath")
        if "extractedSession" in request:
            if "xyImagePath" in request or "xzImagePath" in request:
                raise ProtocolError("extractedSession and patent image paths cannot be used together")
            extracted, cuts = _validate_patent_session(
                request["extractedSession"],
                plane,
            )
        else:
            xy_image_path = _required_string(request, "xyImagePath")
            xz_image_path = _required_string(request, "xzImagePath")
            provider = _required_string(request, "provider")
            horizontal_front_angle = _number(
                request.get("horizontalFrontAngleDeg", 0.0),
                "horizontalFrontAngleDeg",
            )
            vertical_front_angle = _number(
                request.get("verticalFrontAngleDeg", 0.0),
                "verticalFrontAngleDeg",
            )
            for name, angle in (
                ("horizontalFrontAngleDeg", horizontal_front_angle),
                ("verticalFrontAngleDeg", vertical_front_angle),
            ):
                if angle < 0.0 or angle >= 360.0:
                    raise ProtocolError(f"{name} must be in [0, 360)")

            output_dir = request.get("outputDir", DEFAULT_OUTPUT_DIR)
            sessions = []
            for role, image_path, role_plane in (
                ("XY", xy_image_path, "XY"),
                ("XZ", xz_image_path, "XZ"),
            ):
                try:
                    extraction = process_single_image(
                        image_path=image_path,
                        manufacturer=provider,
                        plane=role_plane,
                        output_dir=str(Path(output_dir) / "patent" / role.lower()),
                        debug=False,
                        antenna_type=request.get("antennaType"),
                        polarization=request.get("polarization"),
                        angular_step_deg=angular_step_deg,
                    )
                    with open(extraction["json_path"], encoding="utf-8") as stream:
                        session = json.load(stream)
                    sessions.append(_validate_extracted_session(session, role_plane))
                except Exception as error:
                    raise ProtocolError(f"{role} extraction failed: {error}") from error

            extracted = {
                "schemaVersion": 1,
                "sourceType": "image",
                "plane": "XZ",
                "metadata": sessions[0]["metadata"],
                "reconstructionMethod": None,
                "views": [
                    {**sessions[0]["views"][0], "frontAngleDeg": horizontal_front_angle},
                    {**sessions[1]["views"][0], "frontAngleDeg": vertical_front_angle},
                ],
                "computed": {"directivityDb": None, "efficiency": None},
            }
            extracted, cuts = _validate_patent_session(extracted, plane)
        reconstruction = reconstruct_patent(cuts, angular_step_deg)
    else:
        if "extractedSession" in request:
            if "imagePath" in request:
                raise ProtocolError(
                    "imagePath and extractedSession cannot be used together"
                )
            extracted = _validate_extracted_session(
                request["extractedSession"],
                plane,
            )
        else:
            image_path = _required_string(request, "imagePath")
            provider = _required_string(request, "provider")
            extraction = process_single_image(
                image_path=image_path,
                manufacturer=provider,
                plane=plane,
                output_dir=request.get("outputDir", DEFAULT_OUTPUT_DIR),
                debug=False,
                antenna_type=request.get("antennaType"),
                polarization=request.get("polarization"),
                angular_step_deg=angular_step_deg,
            )
            with open(extraction["json_path"], encoding="utf-8") as stream:
                extracted = json.load(stream)
        reconstruction = reconstruct_revolution(
            extracted, angular_step_deg=angular_step_deg
        )
    return build_reconstruction_payload(extracted, reconstruction, method)
