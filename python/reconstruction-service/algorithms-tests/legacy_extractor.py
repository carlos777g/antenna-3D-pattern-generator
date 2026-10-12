# legacy_extractor.py
"""
Código de referencia obsoleto. NO forma parte del pipeline.

Este es el prototipo original de un solo archivo que sustituyó el paquete
modules/. Se conserva únicamente para documentar el primer enfoque funcional de
umbral RGB; ningún componente del servicio lo importa y no está cubierto por
pruebas.

Ten en cuenta la polaridad: este script escribe 0 (negro) para los píxeles del
patrón y 255 (blanco) para el fondo; es la convención ANTIGUA. El pipeline ahora
usa la opuesta en todas partes (255 = patrón, 0 = fondo; consulta
modules/rgb_range.py). No copies el umbralado de aquí al código nuevo; llama a
modules.rgb_range.apply_rgb_range en su lugar.

Los rangos RGB específicos de cada fabricante que antes estaban codificados en
este archivo ahora se encuentran en config/manufacturer_config.py.
"""
import argparse
import os
from pathlib import Path

import cv2
import numpy as np

# Rango predeterminado permisivo: coincide con todos los píxeles. Sobrescribir
# para cada imagen.
DEFAULT_RGB_RANGE = {
    "r_min": 0, "r_max": 255,
    "g_min": 0, "g_max": 255,
    "b_min": 0, "b_max": 255,
}


def extract_pattern_simple(
    image_path: str,
    output_path: str,
    r_min: int = 0, r_max: int = 255,
    g_min: int = 0, g_max: int = 255,
    b_min: int = 0, b_max: int = 255,
) -> np.ndarray | None:
    """
    Extrae un trazado de patrón usando umbrales de intervalo RGB simples por canal.

    Escribe una imagen binaria donde:
      - 0   (negro) = píxeles dentro de los rangos RGB indicados (el patrón)
      - 255 (blanco) = píxeles fuera de ellos (el fondo)

    Devuelve la máscara, o None si no se pudo cargar la imagen.
    """
    img = cv2.imread(image_path)
    if img is None:
        print(f"Error: could not load {image_path}")
        return None

    # OpenCV lee BGR de forma predeterminada
    img_rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)

    r = img_rgb[:, :, 0]
    g = img_rgb[:, :, 1]
    b = img_rgb[:, :, 2]

    # Comenzar completamente en blanco (fondo)
    mask = np.ones(r.shape, dtype=np.uint8) * 255

    matched = (
        (r >= r_min) & (r <= r_max) &
        (g >= g_min) & (g <= g_max) &
        (b >= b_min) & (b <= b_max)
    )

    mask[matched] = 0  # negro donde está el patrón

    cv2.imwrite(output_path, mask)

    total_pixels = mask.size
    pattern_pixels = int(np.count_nonzero(mask == 0))
    percentage = (pattern_pixels / total_pixels) * 100

    print(f"Processed: {os.path.basename(image_path)}")
    print(f"  - Pattern pixels: {pattern_pixels}/{total_pixels} ({percentage:.2f}%)")
    print(f"  - Ranges used: R({r_min}-{r_max}), G({g_min}-{g_max}), B({b_min}-{b_max})")

    return mask


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Extractor de patrón RGB obsoleto (solo de referencia).",
    )
    parser.add_argument("image", help="Ruta de la imagen de entrada.")
    parser.add_argument(
        "-o", "--output",
        help="Ruta de salida (por defecto: <stem>_mask.png junto a la entrada).",
    )
    for channel in ("r", "g", "b"):
        parser.add_argument(f"--{channel}-min", type=int, default=0)
        parser.add_argument(f"--{channel}-max", type=int, default=255)
    args = parser.parse_args(argv)

    image_path = Path(args.image)
    if not image_path.exists():
        print(f"Image not found: {image_path}")
        return 1

    output_path = Path(args.output) if args.output else (
        image_path.with_name(f"{image_path.stem}_mask.png")
    )

    result = extract_pattern_simple(
        str(image_path), str(output_path),
        r_min=args.r_min, r_max=args.r_max,
        g_min=args.g_min, g_max=args.g_max,
        b_min=args.b_min, b_max=args.b_max,
    )
    if result is None:
        return 1

    print(f"Mask written to: {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
