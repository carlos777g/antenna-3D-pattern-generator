# main.py 
"""
Punto de entrada de la CLI para el pipeline de extracción del patrón de radiación.

Ejecutar toda la cola calibrada:
    python main.py

Ejecutar una sola imagen:
    python main.py --image datasheets/taoglas-1.png --manufacturer taoglas --plane XZ
"""
import argparse
import logging
import sys

from pipeline import DEFAULT_OUTPUT_DIR, PROCESSING_QUEUE, run_pipeline
from modules.result_writer import VALID_PLANES
from analytical_pattern import AnalyticalRequestError
from protocol import ProtocolError, process_request, read_request, write_response


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Extrae patrones de radiación polares 2D de imágenes de hojas de datos.",
    )
    parser.add_argument(
        "--image",
        help="Path to a single image to process. Relative paths resolve "
             "against the service directory, not the working directory.",
    )
    parser.add_argument(
        "--manufacturer",
        help="Manufacturer config key. Required with --image.",
    )
    parser.add_argument(
        "--plane",
        choices=sorted(VALID_PLANES),
        help="Cut plane of the datasheet image. Required with --image.",
    )
    parser.add_argument(
        "--output-dir",
        default=str(DEFAULT_OUTPUT_DIR),
        help="Directorio donde escribir los resultados (por defecto: %(default)s).",
    )
    parser.add_argument(
        "--debug",
        action="store_true",
        help="Enable debug logging and write intermediate overlay images.",
    )
    parser.add_argument(
        "--request-stdin",
        action="store_true",
        help="Read one JSON reconstruction request from stdin and write one response.",
    )
    return parser


def run_request_mode() -> int:
    try:
        response = process_request(read_request(sys.stdin))
        write_response(sys.stdout, response)
        return 0
    except AnalyticalRequestError as error:
        write_response(
            sys.stdout,
            {
                "error": {
                    "code": error.code,
                    "message": error.message,
                    "position": error.position,
                }
            },
        )
        return 2
    except ProtocolError as error:
        write_response(sys.stdout, {"error": {"code": "INVALID_REQUEST", "message": str(error)}})
        return 2
    except Exception as error:
        logging.exception("Reconstruction request failed")
        write_response(sys.stdout, {"error": {"code": "PROCESSING_FAILED", "message": str(error)}})
        return 1


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.DEBUG if args.debug else logging.INFO,
        format="%(levelname)s %(message)s",
    )

    if args.request_stdin:
        if args.image or args.manufacturer or args.plane or args.output_dir != str(DEFAULT_OUTPUT_DIR) or args.debug:
            parser.error("--request-stdin cannot be combined with other processing options")
        return run_request_mode()

    if args.image:
        if not args.manufacturer or not args.plane:
            parser.error("--image requires both --manufacturer and --plane")
        entries = [{
            "image": args.image,
            "manufacturer": args.manufacturer,
            "plane": args.plane,
        }]
    else:
        if args.manufacturer or args.plane:
            parser.error("--manufacturer and --plane are only valid with --image")
        entries = PROCESSING_QUEUE

    results = run_pipeline(entries, output_dir=args.output_dir, debug=args.debug)

    failed = [r for r in results if "error" in r]
    logging.info(
        "Done. %d/%d succeeded.", len(results) - len(failed), len(results)
    )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
