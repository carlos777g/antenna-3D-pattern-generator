# test_result_writer.py
import json
import math
import re

import pytest

from modules.result_writer import (
    EXPECTED_SAMPLE_COUNT,
    build_pattern_payload,
    build_reconstruction_payload,
    write_pattern_json,
)

CAMEL_CASE = re.compile(r"^[a-z][a-zA-Z0-9]*$")


def make_samples(count=EXPECTED_SAMPLE_COUNT):
    return [
        {"angle_deg": 360.0 * i / count, "magnitude_db": -float(i) / 10}
        for i in range(count)
    ]


def all_keys(node):
    """Every mapping key anywhere in the payload."""
    if isinstance(node, dict):
        for key, value in node.items():
            yield key
            yield from all_keys(value)
    elif isinstance(node, list):
        for item in node:
            yield from all_keys(item)


def test_payload_top_level_keys_match_the_contract():
    payload = build_pattern_payload(
        provider="taoglas", plane="XZ", samples=make_samples()
    )
    assert set(payload) == {
        "schemaVersion", "sourceType", "plane", "metadata",
        "reconstructionMethod", "views", "computed",
    }
    assert payload["schemaVersion"] == 1
    assert set(payload["metadata"]) == {"provider", "antennaType", "polarization"}
    assert set(payload["computed"]) == {"directivityDb", "efficiency"}
    assert set(payload["views"][0]) == {"plane", "pattern"}
    assert set(payload["views"][0]["pattern"][0]) == {"angleDeg", "magnitudeDb"}


def test_every_key_is_camelcase():
    payload = build_pattern_payload(
        provider="taoglas", plane="XZ", samples=make_samples()
    )
    offenders = [key for key in all_keys(payload) if not CAMEL_CASE.match(key)]
    assert offenders == []


def test_pattern_preserves_extraction_samples_and_fractional_angles():
    payload = build_pattern_payload(
        provider="taoglas", plane="XZ", samples=make_samples(720)
    )
    pattern = payload["views"][0]["pattern"]
    assert len(pattern) == 720
    assert [p["angleDeg"] for p in pattern] == [i * 0.5 for i in range(720)]


def test_reconstruction_method_and_computed_are_null():
    payload = build_pattern_payload(
        provider="taoglas", plane="XZ", samples=make_samples()
    )
    assert payload["reconstructionMethod"] is None
    assert payload["computed"] == {"directivityDb": None, "efficiency": None}


def test_metadata_is_carried_through():
    payload = build_pattern_payload(
        provider="molex", plane="XY", samples=make_samples(),
        antenna_type="patch", polarization="vertical",
    )
    assert payload["metadata"] == {
        "provider": "molex", "antennaType": "patch", "polarization": "vertical",
    }
    assert payload["sourceType"] == "image"
    assert payload["plane"] == "XY"
    assert payload["views"][0]["plane"] == "XY"


def test_null_magnitudes_survive_the_mapping():
    samples = make_samples()
    samples[7]["magnitude_db"] = None
    payload = build_pattern_payload(provider="taoglas", plane="XZ", samples=samples)
    assert payload["views"][0]["pattern"][7]["magnitudeDb"] is None


def test_wrong_sample_count_is_rejected():
    with pytest.raises(ValueError, match="angles must cover one revolution"):
        build_pattern_payload(
            provider="taoglas", plane="XZ", samples=make_samples(360)[:-1]
        )


def test_invalid_plane_is_rejected():
    with pytest.raises(ValueError, match="plane must be one of"):
        build_pattern_payload(provider="taoglas", plane="AB", samples=make_samples())


def test_write_pattern_json_round_trips(tmp_path):
    path = write_pattern_json(
        tmp_path / "json", "taoglas-1",
        provider="taoglas", plane="XZ", samples=make_samples(),
    )
    with open(path, encoding="utf-8") as f:
        loaded = json.load(f)
    assert loaded["metadata"]["provider"] == "taoglas"
    assert len(loaded["views"][0]["pattern"]) == EXPECTED_SAMPLE_COUNT
    assert path.endswith("taoglas-1.json")


def test_patent_reconstruction_payload_contains_normalized_grid_and_diagnostics():
    extracted = {
        "schemaVersion": 1,
        "sourceType": "image",
        "plane": "XZ",
        "metadata": {
            "provider": "synthetic",
            "antennaType": "test",
            "polarization": "vertical",
        },
        "reconstructionMethod": None,
        "views": [
            {"plane": "XY", "frontAngleDeg": 15.0, "pattern": []},
            {"plane": "XZ", "frontAngleDeg": 270.0, "pattern": []},
        ],
        "computed": {"directivityDb": None, "efficiency": None},
    }
    reconstruction = {
        "magnitude_db": [0.0] * (181 * 360),
        "range_db": {"min": 0.0, "max": 0.0},
        "symmetry_assumption": "none",
        "angular_step_deg": 1.0,
        "normalization_fallback_used": True,
        "clamped_sample_count": 12,
        "equator_max_deviation_db": 2.25,
        "north_pole_phi_variance": 0.003,
        "south_pole_phi_variance": 0.004,
    }

    payload = build_reconstruction_payload(extracted, reconstruction, "patent")

    assert payload["reconstructionMethod"] == "patent"
    assert payload["pattern3d"]["thetaDeg"] == {
        "start": 0, "stop": 180, "stepDeg": 1.0, "count": 181,
    }
    assert payload["pattern3d"]["phiDeg"] == {
        "start": 0, "stop": 359.0, "stepDeg": 1.0, "count": 360,
    }
    assert len(payload["pattern3d"]["magnitudeDb"]) == 181 * 360
    assert payload["pattern3d"]["symmetryAssumption"] == "none"
    assert all(math.isfinite(value) for value in payload["pattern3d"]["magnitudeDb"])
    assert max(payload["pattern3d"]["magnitudeDb"]) == 0.0
    assert payload["diagnostics"] == {
        "frontBackDifferenceDb": None,
        "normalizationFallbackUsed": True,
        "clampedSampleCount": 12,
        "equatorMaxDeviationDb": 2.25,
        "northPolePhiVariance": 0.003,
        "southPolePhiVariance": 0.004,
    }
