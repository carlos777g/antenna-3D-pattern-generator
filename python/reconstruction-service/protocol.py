"""JSON stdin/stdout boundary for the Node reconstruction API."""

import json
import math
from typing import TextIO

from modules.result_writer import build_reconstruction_payload
from pipeline import DEFAULT_OUTPUT_DIR, process_single_image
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


def process_request(request: dict) -> dict:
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

    if method != "revolution":
        raise ProtocolError("only revolution is supported by this protocol")
    if plane not in {"XZ", "YZ"}:
        raise ProtocolError("revolution requires one vertical XZ or YZ view")

    if "extractedSession" in request:
        if "imagePath" in request:
            raise ProtocolError("imagePath and extractedSession cannot be used together")
        extracted = _validate_extracted_session(request["extractedSession"], plane)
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
