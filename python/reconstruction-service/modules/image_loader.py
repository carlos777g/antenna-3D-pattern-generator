import cv2
import numpy as np
from pathlib import Path


def load_image_rgb(image_path: str) -> np.ndarray:
    """
    Carga una imagen desde el disco y la devuelve como un array numpy RGB.
    Lanza FileNotFoundError si la ruta no existe.
    Lanza ValueError si OpenCV no puede decodificar el archivo.
    """
    path = Path(image_path)
    if not path.exists():
        raise FileNotFoundError(f"Image not found: {image_path}")

    img_bgr = cv2.imread(str(path))
    if img_bgr is None:
        raise ValueError(
            f"OpenCV could not decode the file: {image_path}. "
            "Check that it is a valid image format."
        )

    return cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
