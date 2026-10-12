# pattern_mask.py
import cv2
import numpy as np

from modules.rgb_range import apply_rgb_range


def extract_pattern_mask(img_rgb: np.ndarray, rgb_range: dict) -> tuple[np.ndarray, dict]:
    """
    Aplica el filtro rgb_range para aislar el trazado del patrón representado.

    Aplica un cierre morfológico (dilatación y luego erosión) para rellenar
    pequeños huecos del trazado detectado, que aparecen cuando el rango de color
    es suficientemente preciso para evitar ruido, pero tan estrecho que el
    anti-aliasing crea discontinuidades.

    Devuelve
    ----------------
    mask : np.ndarray (H x W, uint8)
        255 = píxel del patrón (coincide con rgb_range)
        0   = píxel de fondo
    stats : dict
        total_pixels, pattern_pixels, pattern_ratio (después del cierre)
    ----------------

    Parámetros
    ----------------
    img_rgb  : array numpy H x W x 3 en orden RGB
    rgb_range: dict con las claves r_min, r_max, g_min, g_max, b_min, b_max
    """
    mask = apply_rgb_range(img_rgb, rgb_range)

    # Cierre morfológico: rellena pequeños huecos (agujeros internos) del trazado
    # sin expandir significativamente el límite exterior. El kernel de tamaño
    # 3x3 trata huecos de 1-2 píxeles, típicos del anti-aliasing en gráficos
    # rasterizados cuando el rango de color es restrictivo.
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel, iterations=2)

    total = mask.size
    pattern_count = int(np.count_nonzero(mask == 255))
    stats = {
        "total_pixels": total,
        "pattern_pixels": pattern_count,
        "pattern_ratio": round(pattern_count / total, 4),
    }

    return mask, stats
