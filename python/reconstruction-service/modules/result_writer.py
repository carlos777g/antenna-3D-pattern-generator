# result_writer.py
import json
import math
from pathlib import Path

# Extraction and reconstructed pattern3d use the configured angular step;
# 360 is the number of phi samples at the default 1-degree resolution.
EXPECTED_SAMPLE_COUNT = 360
SCHEMA_VERSION = 1

VALID_PLANES = frozenset({"XY", "XZ", "YZ"})


def build_pattern_payload(
    *,
    provider: str,
    plane: str,
    samples: list[dict],
    antenna_type: str | None = None,
    polarization: str | None = None,
) -> dict:
    """
    Mapea los datos internos de muestras en snake_case al contrato unificado en
    camelCase definido en docs/data-schema.md.

    Esta función es el único límite camelCase del servicio: todos los módulos
    anteriores trabajan en snake_case.

    reconstructionMethod es null deliberadamente. La extracción no elige un
    método de reconstrucción; la capa API lo establece cuando se ejecuta una.
    Los valores computed son null por la misma razón: los produce el paso de
    reconstrucción, no la extracción de imágenes.
    """
    if plane not in VALID_PLANES:
        raise ValueError(f"plane must be one of {sorted(VALID_PLANES)}, got '{plane}'")
    if len(samples) < 2:
        raise ValueError("angles must cover one revolution")

    expected_step = 360.0 / len(samples)
    for index, sample in enumerate(samples):
        angle = sample.get("angle_deg")
        if (
            isinstance(angle, bool)
            or not isinstance(angle, (int, float))
            or not math.isfinite(angle)
            or abs(float(angle) - index * expected_step) > 1e-6
        ):
            raise ValueError("angles must cover one revolution at a uniform step")

    pattern = [
        {
            "angleDeg": sample["angle_deg"],
            "magnitudeDb": sample["magnitude_db"],
        }
        for sample in samples
    ]

    return {
        "schemaVersion": SCHEMA_VERSION,
        "sourceType": "image",
        "plane": plane,
        "metadata": {
            "provider": provider,
            "antennaType": antenna_type,
            "polarization": polarization,
        },
        "reconstructionMethod": None,
        "views": [
            {
                "plane": plane,
                "pattern": pattern,
            }
        ],
        "computed": {
            "directivityDb": None,
            "efficiency": None,
        },
    }


def build_reconstruction_payload(
    extracted: dict,
    reconstruction: dict,
    reconstruction_method: str,
) -> dict:
    """Add a reconstruction result at the contract's camelCase boundary."""
    if reconstruction_method not in {"revolution", "patent"}:
        raise ValueError(
            f"Unsupported reconstruction method: {reconstruction_method}"
        )

    magnitude_db = reconstruction["magnitude_db"]
    angular_step_deg = reconstruction["angular_step_deg"]
    theta_count = int(round(180.0 / angular_step_deg)) + 1
    phi_count = int(round(EXPECTED_SAMPLE_COUNT / angular_step_deg))
    if len(magnitude_db) != theta_count * phi_count:
        raise ValueError(
            f"pattern3d must contain {theta_count} x {phi_count} magnitudes"
        )

    payload = dict(extracted)
    payload["schemaVersion"] = SCHEMA_VERSION
    payload["reconstructionMethod"] = reconstruction_method
    payload["pattern3d"] = {
        "thetaDeg": {
            "start": 0,
            "stop": 180,
            "stepDeg": angular_step_deg,
            "count": theta_count,
        },
        "phiDeg": {
            "start": 0,
            "stop": 360 - angular_step_deg,
            "stepDeg": angular_step_deg,
            "count": phi_count,
        },
        "magnitudeDb": magnitude_db,
        "rangeDb": reconstruction["range_db"],
        "symmetryAssumption": reconstruction["symmetry_assumption"],
    }
    if reconstruction_method == "revolution":
        payload["diagnostics"] = {
            "frontBackDifferenceDb": reconstruction["front_back_difference_db"],
        }
    else:
        payload["diagnostics"] = {
            "frontBackDifferenceDb": None,
            "normalizationFallbackUsed": reconstruction[
                "normalization_fallback_used"
            ],
            "clampedSampleCount": reconstruction["clamped_sample_count"],
            "equatorMaxDeviationDb": reconstruction[
                "equator_max_deviation_db"
            ],
            "northPolePhiVariance": reconstruction["north_pole_phi_variance"],
            "southPolePhiVariance": reconstruction["south_pole_phi_variance"],
        }
    return payload


def write_pattern_json(
    output_dir: str | Path,
    filename_stem: str,
    *,
    provider: str,
    plane: str,
    samples: list[dict],
    antenna_type: str | None = None,
    polarization: str | None = None,
) -> str:
    """
    Escribe el patrón extraído como un documento JSON del contrato unificado.
    Devuelve la ruta escrita.
    """
    payload = build_pattern_payload(
        provider=provider,
        plane=plane,
        samples=samples,
        antenna_type=antenna_type,
        polarization=polarization,
    )

    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{filename_stem}.json"

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)

    return str(out_path)


def write_extraction_debug_json(
    output_dir: str | Path,
    filename_stem: str,
    *,
    source_image: str,
    provider: str,
    center: tuple | None,
    outer_radius_px: float | None,
    coverage_ratio: float,
    pattern_ratio: float,
    warnings: list[str],
) -> str:
    """
    Escribe los artefactos de calibración del espacio de píxeles que no forman
    parte del contrato unificado, pero son necesarios para ajustar la
    configuración de un fabricante.

    Se mantienen en snake_case intencionadamente: es un artefacto interno de
    depuración, no parte del contrato de datos, y tratarlo así mantiene
    significativa la regla camelCase donde corresponde.
    """
    payload = {
        "source_image": source_image,
        "provider": provider,
        "center_px": {"x": center[0], "y": center[1]} if center is not None else None,
        "outer_radius_px": outer_radius_px,
        "coverage_ratio": coverage_ratio,
        "pattern_ratio": pattern_ratio,
        "warnings": warnings,
    }

    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{filename_stem}.json"

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)

    return str(out_path)
