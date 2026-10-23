"""JSON stdin/stdout boundary for the Node reconstruction API."""

import json
from typing import TextIO

from modules.result_writer import build_reconstruction_payload
from pipeline import DEFAULT_OUTPUT_DIR, process_single_image
from reconstruction.revolution import reconstruct_revolution


class ProtocolError(ValueError):
    """A request cannot be processed as a reconstruction request."""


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


def process_request(request: dict) -> dict:
    image_path = _required_string(request, "imagePath")
    provider = _required_string(request, "provider")
    plane = _required_string(request, "plane")
    method = _required_string(request, "reconstructionMethod")

    if method != "revolution":
        raise ProtocolError("only revolution is supported by this protocol")
    if plane not in {"XZ", "YZ"}:
        raise ProtocolError("revolution requires one vertical XZ or YZ view")

    extraction = process_single_image(
        image_path=image_path,
        manufacturer=provider,
        plane=plane,
        output_dir=request.get("outputDir", DEFAULT_OUTPUT_DIR),
        debug=False,
        antenna_type=request.get("antennaType"),
        polarization=request.get("polarization"),
    )
    with open(extraction["json_path"], encoding="utf-8") as stream:
        extracted = json.load(stream)

    reconstruction = reconstruct_revolution(extracted)
    return build_reconstruction_payload(extracted, reconstruction, method)
