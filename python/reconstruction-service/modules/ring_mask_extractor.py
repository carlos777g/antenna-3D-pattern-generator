# ring_mask_extractor.py
import numpy as np

from modules.rgb_range import apply_rgb_range


def extract_ring_mask(img_rgb: np.ndarray, circle_color_range: dict) -> np.ndarray:
    """
    Aísla los píxeles que coinciden con el rango de color de los anillos
    concéntricos (graticule).

    Devuelve
    -------
    ring_mask : np.ndarray (H x W, uint8)
        255 = píxel del color del anillo
        0   = todo lo demás
    """
    return apply_rgb_range(img_rgb, circle_color_range)
