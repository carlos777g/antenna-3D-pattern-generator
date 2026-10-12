# outer_ring_detector.py
"""
Localiza el anillo de cuadrícula más externo, que es el radio respecto al cual el
muestreador polar calibra los valores de dB.

Enfoque: un gráfico polar de una hoja de datos dibuja anillos concéntricos
espaciados uniformemente, por lo que el perfil de densidad radial de la máscara
de anillos es un peine periódico. En lugar de buscar el único anillo exterior
—lo que falla en estas imágenes, donde la cuadrícula tiene un píxel de ancho con
anti-aliasing y los anillos interiores suelen ser más densos— este módulo ajusta
el peine: puntúa separaciones candidatas por la densidad media en todos los
múltiplos de ring_count y toma la separación con mejor puntuación.

outer_radius_px = ring_count * period

ring_count proviene de la configuración del fabricante, ya que se lee directamente
de las etiquetas radiales de dB del gráfico (por ejemplo, -30, -22.5, -15, -7.5,
0 significa 4 anillos).
"""
import numpy as np

# Las separaciones de anillos inferiores a este valor no son físicamente
# plausibles en estos gráficos y pueden hacer que se capture ruido de
# anti-aliasing cerca del centro.
MIN_RING_PERIOD_PX = 6.0

# Paso de búsqueda subpíxel: la separación de anillos rara vez es un entero
# exacto después de rasterizar y redimensionar una hoja de datos.
PERIOD_STEP_PX = 0.5

# Una densidad media del peine inferior a este valor significa que no se encontró
# ninguna estructura de anillos.
MIN_COMB_SCORE = 0.05

# Holgura radial al muestrear un anillo: un círculo de 1 px con anti-aliasing
# dibujado en el radio r también deja píxeles iluminados en r-1 y r+1, y el
# muestreo con enteros exactos no detecta la mayoría.
RADIAL_TOLERANCE_PX = 1

ANGLE_STEP_DEG = 0.5


def measure_ring_density(
    ring_mask: np.ndarray,
    center: tuple,
    radius: float,
    radial_tolerance: int = RADIAL_TOLERANCE_PX,
    angle_step_deg: float = ANGLE_STEP_DEG,
) -> float:
    """
    Muestrea puntos alrededor de un círculo con el radio indicado y devuelve la
    fracción que cae sobre un píxel del anillo.

    Un ángulo cuenta como acierto si algún píxel dentro de radial_tolerance del
    círculo está iluminado, lo que permite medir cuadrículas finas con
    anti-aliasing. Los puntos que quedan fuera de la imagen se excluyen del
    denominador.
    """
    if radius <= 0:
        return 0.0

    cx, cy = center
    height, width = ring_mask.shape

    angles = np.deg2rad(np.arange(0, 360, angle_step_deg))
    cos_a, sin_a = np.cos(angles), np.sin(angles)

    hit = np.zeros(angles.shape, dtype=bool)
    inside_any = np.zeros(angles.shape, dtype=bool)

    for offset in range(-radial_tolerance, radial_tolerance + 1):
        sample_radius = radius + offset
        if sample_radius <= 0:
            continue
        xs = np.round(cx + sample_radius * cos_a).astype(int)
        ys = np.round(cy + sample_radius * sin_a).astype(int)

        inside = (xs >= 0) & (xs < width) & (ys >= 0) & (ys < height)
        inside_any |= inside
        hit[inside] |= ring_mask[ys[inside], xs[inside]] == 255

    if not inside_any.any():
        return 0.0

    return float(np.count_nonzero(hit & inside_any) / np.count_nonzero(inside_any))


def max_fitting_radius(shape: tuple, center: tuple) -> int:
    """
    Radio máximo completamente contenido en la imagen desde este centro. Más
    allá de él, las mediciones de densidad se realizan sobre un círculo truncado
    y dejan de ser comparables entre radios.
    """
    height, width = shape[:2]
    cx, cy = center
    return int(min(cx, cy, width - cx, height - cy))


def detect_ring_period(
    ring_mask: np.ndarray,
    center: tuple,
    ring_count: int,
    max_search_radius: float,
    min_period_px: float = MIN_RING_PERIOD_PX,
    period_step_px: float = PERIOD_STEP_PX,
) -> tuple[float, float] | None:
    """
    Encuentra la separación de anillos cuyo peine de múltiplos de ring_count
    coincide mejor con la máscara de anillos.

    Devuelve (period_px, score), donde score es la densidad media del peine, o
    None si ninguna separación candidata cabe dentro de max_search_radius.
    """
    if ring_count < 1:
        raise ValueError(f"ring_count must be >= 1, got {ring_count}")

    max_period = max_search_radius / ring_count
    if max_period < min_period_px:
        return None

    best_period = None
    best_score = -1.0

    for period in np.arange(min_period_px, max_period + 1e-9, period_step_px):
        score = float(np.mean([
            measure_ring_density(ring_mask, center, period * k)
            for k in range(1, ring_count + 1)
        ]))
        if score > best_score:
            best_score = score
            best_period = float(period)

    if best_period is None:
        return None
    return best_period, best_score


def detect_outer_ring(
    ring_mask: np.ndarray,
    center: tuple,
    ring_count: int,
    max_ring_radius_px: int | None = None,
    min_comb_score: float = MIN_COMB_SCORE,
) -> float | None:
    """
    Encuentra el radio del anillo de cuadrícula más externo.

    Parámetros
    ----------
    ring_mask          : H x W uint8, 255 = ring pixel, 0 = background
    center             : (cx, cy) in pixel coordinates
    ring_count         : number of concentric rings between the plot center and
                         the outermost ring, from the manufacturer config
    max_ring_radius_px : optional upper bound on the outer radius. Capped at the
                         largest radius that fits in the image, so an
                         over-generous config value is harmless - unlike an
                         over-tight one, which used to hide the real ring.
    min_comb_score     : minimum mean ring density to accept a fit

    Devuelve
    -------
    outer_radius_px : float, or None if no ring structure was found
    """
    if center is None:
        return None

    fitting = max_fitting_radius(ring_mask.shape, center)
    max_search_radius = fitting if max_ring_radius_px is None else min(
        float(max_ring_radius_px), float(fitting)
    )
    if max_search_radius <= 0:
        return None

    fit = detect_ring_period(ring_mask, center, ring_count, max_search_radius)
    if fit is None:
        return None

    period, score = fit
    if score < min_comb_score:
        return None

    return round(period * ring_count, 1)
