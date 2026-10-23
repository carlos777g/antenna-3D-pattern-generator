# result_writer.py
import json
from pathlib import Path

# El array pattern tiene una resolución fija de 1 grado y cubre 0..359,
# según docs/data-schema.md.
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
    if len(samples) != EXPECTED_SAMPLE_COUNT:
        raise ValueError(
            f"Expected {EXPECTED_SAMPLE_COUNT} samples at 1-degree resolution, "
            f"got {len(samples)}"
        )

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
    if reconstruction_method != "revolution":
        raise ValueError(
            f"Unsupported reconstruction method: {reconstruction_method}"
        )

    magnitude_db = reconstruction["magnitude_db"]
    if len(magnitude_db) != 181 * EXPECTED_SAMPLE_COUNT:
        raise ValueError("pattern3d must contain 181 x 360 magnitudes")

    payload = dict(extracted)
    payload["schemaVersion"] = SCHEMA_VERSION
    payload["reconstructionMethod"] = reconstruction_method
    payload["pattern3d"] = {
        "thetaDeg": {"start": 0, "stop": 180, "stepDeg": 1, "count": 181},
        "phiDeg": {"start": 0, "stop": 359, "stepDeg": 1, "count": EXPECTED_SAMPLE_COUNT},
        "magnitudeDb": magnitude_db,
        "rangeDb": reconstruction["range_db"],
        "symmetryAssumption": reconstruction["symmetry_assumption"],
    }
    payload["diagnostics"] = {
        "frontBackDifferenceDb": reconstruction["front_back_difference_db"],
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
