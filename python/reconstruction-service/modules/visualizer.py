# visualizer.py
import cv2
import numpy as np


def build_annotated_image(
    mask: np.ndarray,
    center: tuple | None,
    outer_radius_px: float | None = None,
) -> np.ndarray:
    """
    Produce una imagen BGR anotada que muestra:
        - Píxeles del patrón en blanco sobre fondo negro (la máscara sin cambios)
        - Centro estimado como una cruz roja
        - Anillo exterior de calibración detectado en azul, si está disponible

    El anillo se dibuja a partir del outer_radius_px detectado, que es el radio
    respecto al cual calibra el muestreador polar; por eso esta superposición es
    lo que se debe revisar cuando las magnitudes de un fabricante son incorrectas.
    """
    annotated = cv2.cvtColor(mask, cv2.COLOR_GRAY2BGR)

    if center is None:
        return annotated

    cx, cy = int(center[0]), int(center[1])

    if outer_radius_px is not None:
        cv2.circle(
            annotated, (cx, cy),
            int(round(outer_radius_px)),
            color=(255, 0, 0),
            thickness=1,
        )

    cv2.drawMarker(
        annotated, (cx, cy),
        color=(0, 0, 255),
        markerType=cv2.MARKER_CROSS,
        markerSize=20,
        thickness=1,
    )

    return annotated
