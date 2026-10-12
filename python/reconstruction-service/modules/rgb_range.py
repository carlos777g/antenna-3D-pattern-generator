# rgb_range.py
import numpy as np

RGB_RANGE_KEYS = ("r_min", "r_max", "g_min", "g_max", "b_min", "b_max")


def apply_rgb_range(img_rgb: np.ndarray, rgb_range: dict) -> np.ndarray:
    """
    Construye una máscara binaria de los píxeles cuyos componentes RGB están
    dentro de los límites inclusivos por canal de rgb_range.

    Convención de máscaras del módulo: 255 = píxel coincidente (feature),
    0 = fondo. Todas las máscaras producidas por este servicio la siguen.

    Parámetros
    ----------
    img_rgb   : array numpy H x W x 3 en orden RGB
    rgb_range : dict con las claves r_min, r_max, g_min, g_max, b_min, b_max

    Devuelve
    -------
    mask : np.ndarray (H x W, uint8), 255 = coincidente, 0 = fondo
    """
    missing = [key for key in RGB_RANGE_KEYS if key not in rgb_range]
    if missing:
        raise KeyError(f"rgb_range is missing required keys: {missing}")

    if img_rgb.ndim != 3 or img_rgb.shape[2] != 3:
        raise ValueError(
            f"Expected an H x W x 3 RGB array, got shape {img_rgb.shape}"
        )

    r = img_rgb[:, :, 0]
    g = img_rgb[:, :, 1]
    b = img_rgb[:, :, 2]

    matched = (
        (r >= rgb_range["r_min"]) & (r <= rgb_range["r_max"]) &
        (g >= rgb_range["g_min"]) & (g <= rgb_range["g_max"]) &
        (b >= rgb_range["b_min"]) & (b <= rgb_range["b_max"])
    )

    mask = np.zeros(r.shape, dtype=np.uint8)
    mask[matched] = 255
    return mask
