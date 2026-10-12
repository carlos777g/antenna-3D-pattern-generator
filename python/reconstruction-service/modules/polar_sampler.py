# polar_sampler.py
import numpy as np
from typing import Optional

# Valor de píxel que identifica un píxel del patrón. Consulta modules/rgb_range.py:
# todas las máscaras de este servicio usan 255 = feature, 0 = background.
PATTERN_PIXEL = 255

# El recorrido de los rayos es subpíxel y tiene una ligera tolerancia fuera del
# eje, porque el trazado tiene un píxel de ancho con anti-aliasing: un rayo que
# avanza 1 px cada vez sobre una diagonal puede saltarse por completo una curva
# fina. En las hojas calibradas, el avance entero sin tolerancia encontraba el
# trazado solo en el 54-72% de los rayos de tres de cinco fabricantes; estos
# valores lo elevan al 81-100%. El coste es hasta 1 px de holgura radial, dentro
# de la resolución en dB de un gráfico rasterizado.
RADIAL_STEP_PX = 0.5
NEIGHBOURHOOD_PX = 1


def sample_polar(
    mask: np.ndarray,
    center: tuple,
    outer_radius_px: float,
    db_scale: dict,
    angle_offset_deg: float = 0.0,
    angle_step_deg: float = 1.0,
    ray_search_margin_px: int = 10,
) -> list[dict]:
    """
    Para cada ángulo, lanza un rayo desde center hacia afuera y encuentra el
    píxel más externo del patrón. Mapea su distancia a un valor de dB mediante la
    calibración radial.

    La calibración se interpola radialmente entre anchors leídos del gráfico de
    la hoja de datos. `db_scale` puede ser:
    - simple: {"center_db": ..., "outer_db": ...}, un único tramo lineal desde
      el centro del gráfico hasta el anillo de cuadrícula más externo detectado
      por modules/outer_ring_detector.py.
    - piecewise: {"anchors": [(ring, db), ...], "ring_divisions": N}, para hojas
      cuyos valores impresos de dB no están distribuidos uniformemente por anillo.
      Consulta _resolve_db_anchors.

    Parámetros
    ----------
    mask              : máscara binaria, 255 = píxel del patrón, 0 = fondo
    center            : (cx, cy) en coordenadas de píxel
    outer_radius_px   : radio en píxeles del anillo de cuadrícula más externo,
                        detectado por modules/outer_ring_detector.py; aquí nunca
                        se vuelve a calcular a partir de la máscara del patrón
    db_scale          : calibración radial de dB, consulta la descripción anterior
    angle_offset_deg  : desplazamiento de rotación para que 0 grados apunte a la
                        dirección correcta de la imagen (derecha / Este por defecto)
    angle_step_deg    : resolución angular de la salida (1 grado por defecto)
    ray_search_margin_px: píxeles adicionales más allá del radio del anillo
                          exterior para evitar recortar un trazado que lo supere

    Devuelve
    -------
    Lista de dicts: [{"angle_deg": float, "magnitude_db": float | None}, ...]
    Una magnitud None significa que no se encontró ningún píxel del patrón en ese rayo.
    """
    if center is None:
        raise ValueError("center is required; caller must handle a failed detection")
    if outer_radius_px is None or outer_radius_px <= 0:
        raise ValueError(f"outer_radius_px must be positive, got {outer_radius_px}")

    radii_anchors, db_anchors = _resolve_db_anchors(db_scale, outer_radius_px)

    cx, cy = center
    height, width = mask.shape

    # Busca un poco más allá del anillo de calibración, pero nunca más allá del
    # borde de la imagen en la dirección del recorrido; _sample_ray se detiene
    # en el borde de todos modos.
    max_search_radius = int(round(outer_radius_px)) + ray_search_margin_px
    diagonal = int(np.ceil(np.hypot(height, width)))
    max_search_radius = min(max_search_radius, diagonal)

    results = []
    for angle_deg in np.arange(0, 360, angle_step_deg):
        # angle_offset rota el sistema de coordenadas para que los 0 grados del
        # llamador se asignen a la dirección correcta de la imagen.
        effective_angle_rad = np.deg2rad(angle_deg + angle_offset_deg)

        dx = np.cos(effective_angle_rad)
        dy = -np.sin(effective_angle_rad)  # el eje y está invertido en la imagen

        magnitude_db = _sample_ray(
            mask, cx, cy, dx, dy,
            max_search_radius,
            radii_anchors, db_anchors,
        )

        results.append({
            "angle_deg": round(float(angle_deg), 2),
            "magnitude_db": magnitude_db,
        })

    return results


def _hits_pattern(mask: np.ndarray, px: int, py: int, neighbourhood_px: int) -> bool:
    """
    True si (px, py), o algún píxel dentro de neighbourhood_px sobre los ejes,
    es un píxel del patrón. Solo se comprueba la vecindad de 4 direcciones: una
    coincidencia únicamente diagonal tiene más probabilidades de ser un trazo
    vecino que el trazado de este rayo.
    """
    height, width = mask.shape
    for offset_x, offset_y in _neighbourhood_offsets(neighbourhood_px):
        x, y = px + offset_x, py + offset_y
        if 0 <= x < width and 0 <= y < height and mask[y, x] == PATTERN_PIXEL:
            return True
    return False


def _neighbourhood_offsets(neighbourhood_px: int) -> list[tuple[int, int]]:
    offsets = [(0, 0)]
    for distance in range(1, neighbourhood_px + 1):
        offsets.extend([
            (distance, 0), (-distance, 0), (0, distance), (0, -distance),
        ])
    return offsets


def _resolve_db_anchors(db_scale: dict, outer_radius_px: float) -> tuple:
    """
    Construye los puntos de calibración (radius_px, magnitude_db) usados por
    np.interp, ordenados por radio ascendente.

    Se admiten dos formas de configuración:
    - simple: {"center_db": ..., "outer_db": ...}, un tramo desde el centro del
      gráfico (radio 0) hasta el anillo exterior (outer_radius_px).
    - piecewise: {"anchors": [(ring, db), ...], "ring_divisions": N}, para una
      hoja cuyos anillos están espaciados uniformemente en píxeles, pero cuyas
      etiquetas impresas de dB no lo están por anillo. `ring` cuenta hacia dentro
      desde el anillo exterior (ring 0 = outer_radius_px); `ring_divisions` es el
      número total de divisiones de píxel iguales desde el anillo exterior hasta
      el centro del gráfico. El radio de un anillo es
      outer_radius_px * (ring_divisions - ring) / ring_divisions.
    """
    if "anchors" in db_scale:
        ring_divisions = db_scale["ring_divisions"]
        points = sorted(
            (outer_radius_px * (ring_divisions - ring) / ring_divisions, db)
            for ring, db in db_scale["anchors"]
        )
        radii = np.array([r for r, _ in points], dtype=float)
        dbs = np.array([d for _, d in points], dtype=float)
        return radii, dbs

    return (
        np.array([0.0, float(outer_radius_px)]),
        np.array([db_scale["center_db"], db_scale["outer_db"]]),
    )


def _sample_ray(
    mask: np.ndarray,
    cx: int, cy: int,
    dx: float, dy: float,
    max_search_radius: int,
    radii_anchors: np.ndarray,
    db_anchors: np.ndarray,
    radial_step_px: float = RADIAL_STEP_PX,
    neighbourhood_px: int = NEIGHBOURHOOD_PX,
) -> Optional[float]:
    """
    Recorre un rayo hacia fuera y encuentra el píxel más externo del patrón.
    Mapea la distancia de ese píxel a un valor de dB mediante interpolación radial
    entre los anchors de calibración. Devuelve None si no encuentra ningún píxel
    del patrón en el rayo.
    """
    height, width = mask.shape
    outermost_distance = None

    steps = int(round(max_search_radius / radial_step_px))
    for step_index in range(1, steps + 1):
        distance = step_index * radial_step_px
        px = int(round(cx + dx * distance))
        py = int(round(cy + dy * distance))

        if px < 0 or px >= width or py < 0 or py >= height:
            break

        if _hits_pattern(mask, px, py, neighbourhood_px):
            outermost_distance = distance

    if outermost_distance is None:
        return None

    # np.interp limita los valores fuera del rango de anchors, por lo que un
    # trazado que supera el anchor exterior o interior se satura en el dB de ese
    # anchor en lugar de extrapolar más allá de la escala.
    magnitude_db = float(np.interp(outermost_distance, radii_anchors, db_anchors))

    return round(magnitude_db, 2)


def fill_angular_gaps(samples: list[dict], max_gap_deg: float = 5.0) -> list[dict]:
    """
    Interpola secuencias cortas de magnitudes ausentes.

    El anti-aliasing y los trazos finos del gráfico dejan ángulos aislados donde
    ningún píxel del patrón cae sobre el rayo entero. Una secuencia de valores
    None consecutivos se rellena mediante interpolación lineal entre sus dos
    vecinos válidos cuando abarca como máximo max_gap_deg; las secuencias más
    largas se dejan como None, ya que indican un fallo real de extracción y no un
    artefacto de muestreo.

    Envuelve de 359 a 0 porque el patrón es periódico angularmente. Devuelve una
    lista nueva; la entrada no se modifica.
    """
    filled = [dict(sample) for sample in samples]
    count = len(filled)
    if count == 0:
        return filled

    valid_indices = [i for i, s in enumerate(filled) if s["magnitude_db"] is not None]
    if not valid_indices or len(valid_indices) == count:
        return filled

    step_deg = 360.0 / count

    for position, start_valid in enumerate(valid_indices):
        end_valid = valid_indices[(position + 1) % len(valid_indices)]

        # Número de muestras ausentes entre estos dos vecinos válidos
        gap_length = (end_valid - start_valid - 1) % count
        if gap_length == 0 or gap_length * step_deg > max_gap_deg:
            continue

        start_db = filled[start_valid]["magnitude_db"]
        end_db = filled[end_valid]["magnitude_db"]

        for offset in range(1, gap_length + 1):
            index = (start_valid + offset) % count
            weight = offset / (gap_length + 1)
            filled[index]["magnitude_db"] = round(
                start_db + (end_db - start_db) * weight, 2
            )

    return filled


def db_scale_bounds(db_scale: dict) -> tuple[float, float]:
    """
    (min_db, max_db) cubiertos por una configuración db_scale, tanto si usa la
    forma simple center/outer como la forma piecewise de anchors. Se utiliza para
    comprobar que las magnitudes extraídas permanecen dentro de la escala declarada.
    """
    if "anchors" in db_scale:
        dbs = [db for _, db in db_scale["anchors"]]
        return min(dbs), max(dbs)
    return db_scale["center_db"], db_scale["outer_db"]


def coverage_ratio(samples: list[dict]) -> float:
    """
    Fracción de muestras que contienen una magnitud, en [0.0, 1.0]. Un valor bajo
    significa que el trazado del patrón no se detectó en la mayoría de los ángulos,
    lo que normalmente indica que hay que reajustar el rgb_range de este fabricante.
    """
    if not samples:
        return 0.0
    valid = sum(1 for s in samples if s["magnitude_db"] is not None)
    return round(valid / len(samples), 4)
