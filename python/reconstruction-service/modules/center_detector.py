import cv2
import numpy as np
from typing import Optional


def detect_center(ring_mask: np.ndarray, center_method: str = "largest_cluster", hough_min_radius: int = 20, hough_max_radius: int = 110,) -> Optional[tuple]:
    """
    Detecta el centro del patrón de radiación ejecutando Hough Circle Transform
    sobre la máscara de anillos y calculando el centro de consenso entre todos
    los círculos detectados.

    Parámetros
    ----------
    ring_mask : np.ndarray (H x W, uint8)
        Salida de ring_mask_extractor. 255 = píxel del anillo, 0 = fondo.

    Devuelve
    -------
    center : tuple (cx, cy) en coordenadas de píxel, o None si no se encuentra.
    """
    blurred = cv2.GaussianBlur(ring_mask, (5, 5), sigmaX=1.5)

    circles = cv2.HoughCircles(
        blurred,
        cv2.HOUGH_GRADIENT,
        dp=1,
        minDist=20,
        param1=50,
        param2=20,
        minRadius=hough_min_radius, # 70 da mejores resultados para quectel
        maxRadius=hough_max_radius,   # 0 = sin límite superior; lo gestiona ring_mask, 90 da mejores resultados para quectel
    )

    if circles is None:
        return None

    circles = np.round(circles[0]).astype(int)
    center = _consensus_center(circles, method=center_method)
    return center


def _consensus_center(circles: np.ndarray, tolerance: int = 15, method: str = "largest_cluster") -> tuple:
    """
    Agrupa los centros de los círculos dentro de tolerance píxeles y devuelve el
    centroide del grupo más grande.
    """
    if method == "median":
        median_cx = float(np.median(circles[:, 0]))
        median_cy = float(np.median(circles[:, 1]))
        refined = [
            (cx, cy) for cx, cy, _ in circles
            if abs(cx - median_cx) <= tolerance and abs(cy - median_cy) <= tolerance
        ]
        if not refined:
            return (int(median_cx), int(median_cy))
        return (
            int(np.mean([p[0] for p in refined])),
            int(np.mean([p[1] for p in refined])),
        )

    # valor predeterminado: largest_cluster
    clusters = []
    for cx, cy, _ in circles:
        placed = False
        for cluster in clusters:
            mean_cx = np.mean([p[0] for p in cluster])
            mean_cy = np.mean([p[1] for p in cluster])
            if abs(cx - mean_cx) <= tolerance and abs(cy - mean_cy) <= tolerance:
                cluster.append((cx, cy))
                placed = True
                break
        if not placed:
            clusters.append([(cx, cy)])
    largest = max(clusters, key=len)
    return (
        int(np.mean([p[0] for p in largest])),
        int(np.mean([p[1] for p in largest])),
    )
