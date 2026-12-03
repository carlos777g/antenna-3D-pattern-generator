# manufacturer_config.py
#
# Aquí se encuentran todos los parámetros específicos de cada fabricante.
# Al añadir un fabricante nuevo, solo cambia este archivo.
#
# db_scale se lee directamente de las etiquetas del eje radial del gráfico:
#   center_db = valor en el centro del gráfico (la etiqueta más interior)
#   outer_db  = valor del anillo de cuadrícula más exterior
#
# ring_count es el número de anillos concéntricos de la cuadrícula entre el
# centro del gráfico y el anillo exterior, contado a partir de esas etiquetas.
# El radio de calibración exterior se deriva como ring_count * separación de
# anillos detectada; consulta modules/outer_ring_detector.py.
#
# max_ring_radius_px es un límite superior opcional para ese radio. None significa
# «limitado por la geometría de la imagen», que es el valor predeterminado correcto:
# el límite fijo anterior de 128 px era menor que el anillo exterior real en las
# hojas grandes (el anillo de rf-elements está cerca de 162 px) y lo ocultaba.
# En todas las hojas de datasheets/ el centro es el valor más bajo y el anillo
# exterior el más alto, por lo que center_db < outer_db. Estos nombres sustituyen
# al par anterior min_db/max_db, que significaba «valor en el centro» en cuatro
# configuraciones pero «valor en el anillo exterior» en taoglas; esa diferencia
# invertía silenciosamente cuatro de las cinco calibraciones.

MANUFACTURER_CONFIGS = {
    "taoglas": {
        "rgb_range": {
            "r_min": 35, "r_max": 103,
            "g_min": 120,  "g_max": 190,
            "b_min": 180,  "b_max": 217,
        },
        "angle_offset_deg": 0,      # grados: dónde está 0 grados en la imagen (sentido horario desde arriba)
        # db_scale piecewise: los anillos punteados de la cuadrícula están
        # espaciados uniformemente en píxeles (7 anillos desde el borde exterior
        # hasta el centro, confirmado visualmente en datasheets/taoglas-1.png;
        # el color de la cuadrícula es demasiado parecido al del texto de las
        # etiquetas para detectar cada anillo por píxel, por lo que
        # ring_divisions divide uniformemente outer_radius_px y no se detecta
        # cada anillo individualmente). Sin embargo, las etiquetas de dB impresas
        # no están espaciadas uniformemente: 5 / -2.5 / -10 / -15 / -20 / -25 /
        # -30, con centro -35. `anchors` enumera los pares (ring, db) leídos del
        # gráfico; `ring` cuenta hacia dentro desde el anillo exterior (ring 0).
        # Consulta modules/polar_sampler._resolve_db_anchors.
        "db_scale": {
            "anchors": [
                (0, 5),
                (2, -10),
                (5, -25),
            ],
            "ring_divisions": 7,
        },
        "circle_color_range": {      # color de los anillos concéntricos en las imágenes de este fabricante
            "r_min": 0, "r_max": 80,
            "g_min": 0, "g_max": 80,
            "b_min": 0, "b_max": 80,
        },
        # ring_count: labels -25 / -10 / 5 at 10 dB per ring, center -35
        "ring_count": 4,
        "max_ring_radius_px": None,
        "center_method": "largest_cluster",
        "hough_min_radius": 20, "hough_max_radius": 110,
    },
    "rf_elements": {
        # El trazado es rojo, (237, 28, 36) en su núcleo. Dejar g y b sin
        # límites también coincidía con (237, 237, 238), un color de
        # anti-aliasing casi blanco repartido por toda la figura, lo que daba a
        # cada rayo un acierto lejano espurio: la cobertura era 100%, mientras
        # que el trazado polar resultante mostraba un estallido de picos radiales.
        # Limitar g y b al rango real del rojo hace que la máscara represente
        # «el trazado».
        "rgb_range": {
            "r_min": 200, "r_max": 255,
            "g_min": 0,   "g_max": 150,
            "b_min": 0,   "b_max": 160,
        },
        "angle_offset_deg": 0,
        "db_scale": {
            "center_db": -30,
            "outer_db": 0,
        },
        "circle_color_range": {
            "r_min": 160, "r_max": 170,
            "g_min": 160, "g_max": 170,
            "b_min": 160, "b_max": 170,
        },
        # ring_count: labels -30 / -22.5 / -15 / -7.5 / 0
        "ring_count": 4,
        "max_ring_radius_px": None,
        "center_method": "largest_cluster",
        "hough_min_radius": 20, "hough_max_radius": 110,
    },
    "molex": {
        # Los límites de coincidencia exacta (r 74..74, b 187..187) capturaban
        # solo el núcleo del trazo azul y nada de su borde con anti-aliasing; se
        # ampliaron a la dispersión medida de los azules del trazado.
        "rgb_range": {
            "r_min": 60,  "r_max": 160,
            "g_min": 110, "g_max": 200,
            "b_min": 170, "b_max": 225,
        },
        "angle_offset_deg": 0,
        "db_scale": {
            "center_db": -25,
            "outer_db": 5,
        },
        # El intervalo 160-170 coincidía solo con 381 píxeles de la cuadrícula
        # de este gráfico. 150-200 la recupera y produce el centro visualmente
        # correcto.
        "circle_color_range": {
            "r_min": 150, "r_max": 200,
            "g_min": 150, "g_max": 200,
            "b_min": 150, "b_max": 200,
        },
        # ring_count: labels 5 down to -25 in 5 dB steps
        "ring_count": 6,
        "max_ring_radius_px": None,
        "center_method": "largest_cluster",
        "hough_min_radius": 20, "hough_max_radius": 110,
    },
    "alpha_wireless": {
        # LIMITACIÓN CONOCIDA: este gráfico está en escala de grises y su
        # cuadrícula se dibuja con líneas discontinuas negras, es decir, dentro
        # de la misma familia de colores que el trazado, por lo que ningún
        # rgb_range puede separar ambos. Ampliar este intervalo aumenta la
        # cobertura, pero los rayos adicionales caen en la cuadrícula y no en el
        # trazado; al volver a graficar el resultado aparecen picos radiales. Por
        # eso el intervalo se mantiene estrecho y la cobertura realista es ~82%.
        # Separar el trazado de la cuadrícula requiere un filtro geométrico, no
        # uno de color.
        "rgb_range": {
            "r_min": 3,  "r_max": 38,
            "g_min": 3,  "g_max": 38,
            "b_min": 3,  "b_max": 38,
        },
        "angle_offset_deg": 90,
        "db_scale": {
            "center_db": -35,
            "outer_db": 0,
        },
        "circle_color_range": {
            "r_min": 130, "r_max": 160,
            "g_min": 130, "g_max": 160,
            "b_min": 130, "b_max": 160,
        },
        # ring_count: labels 0 down to -35 in 5 dB steps
        "ring_count": 7,
        "max_ring_radius_px": None,
        "center_method": "median",
        "hough_min_radius": 20, "hough_max_radius": 110,
    },
    "quectel": {
        "rgb_range": {
            "r_min": 0,  "r_max": 90,
            "g_min": 130,"g_max": 150,
            "b_min": 0,  "b_max": 255,
        },
        "angle_offset_deg": 0,
        "db_scale": {
            "center_db": -40,
            "outer_db": 10,
        },
        "circle_color_range": {
            "r_min": 230, "r_max": 248,
            "g_min": 230, "g_max": 248,
            "b_min": 230, "b_max": 248,
        },
        # ring_count: labels -40 / -30 / -20 / -10 / 0 / 10
        "ring_count": 5,
        "max_ring_radius_px": None,
        "center_method": "median",
        "hough_min_radius": 70, "hough_max_radius": 110,
    },
    "sample": {
        "rgb_range": {
            "r_min": 3, "r_max": 40,
            "g_min": 0, "g_max": 10,
            "b_min": 222, "b_max": 255,
        },
        # 0 grados está al norte; los ángulos avanzan en sentido horario.
        "angle_offset_deg": 0,
        "db_scale": {
            "center_db": -60,
            "outer_db": 0,
        },
        # El intervalo incluye los anillos interiores grises (179-239) y el
        # anillo exterior más oscuro (39-135).
        "circle_color_range": {
            "r_min": 200, "r_max": 210,
            "g_min": 200, "g_max": 210,
            "b_min": 200, "b_max": 210,
        },
        # Seis intervalos de 10 dB desde el centro (-60 dB) hasta el exterior (0 dB).
        "ring_count": 6,
        "max_ring_radius_px": None,
        "center_method": "median",
        "hough_min_radius": 20, "hough_max_radius": 110,
    },
}

VALID_CENTER_METHODS = frozenset({"median", "largest_cluster"})

REQUIRED_KEYS = (
    "rgb_range",
    "angle_offset_deg",
    "db_scale",
    "circle_color_range",
    "ring_count",
    "max_ring_radius_px",
    "center_method",
    "hough_min_radius",
    "hough_max_radius",
)

_REQUIRED_RGB_KEYS = ("r_min", "r_max", "g_min", "g_max", "b_min", "b_max")


def validate_manufacturer_config(config: dict, name: str = "<config>") -> None:
    """
    Falla de forma explícita ante una entrada de fabricante malformada.

    Sin esta validación, un error tipográfico en center_method pasaría
    silenciosamente a la rama largest_cluster de modules/center_detector.py, y
    una clave db_scale ausente solo aparecería dentro del muestreador polar.

    Lanza KeyError para claves ausentes y ValueError para valores no válidos.
    """
    missing = [key for key in REQUIRED_KEYS if key not in config]
    if missing:
        raise KeyError(f"Manufacturer '{name}' config is missing keys: {missing}")

    for range_key in ("rgb_range", "circle_color_range"):
        missing_channels = [
            key for key in _REQUIRED_RGB_KEYS if key not in config[range_key]
        ]
        if missing_channels:
            raise KeyError(
                f"Manufacturer '{name}' {range_key} is missing keys: {missing_channels}"
            )

    db_scale = config["db_scale"]
    if "anchors" in db_scale:
        missing_db = [key for key in ("anchors", "ring_divisions") if key not in db_scale]
        if missing_db:
            raise KeyError(
                f"Manufacturer '{name}' db_scale is missing keys: {missing_db}"
            )
        anchors = db_scale["anchors"]
        ring_divisions = db_scale["ring_divisions"]
        if not isinstance(ring_divisions, int) or ring_divisions < 1:
            raise ValueError(
                f"Manufacturer '{name}' expects db_scale.ring_divisions to be an "
                f"integer >= 1, got {ring_divisions!r}"
            )
        if len(anchors) < 2:
            raise ValueError(
                f"Manufacturer '{name}' db_scale.anchors needs at least 2 points, "
                f"got {len(anchors)}"
            )
        rings_seen = [ring for ring, _ in anchors]
        if any(not isinstance(ring, int) or ring < 0 or ring > ring_divisions for ring in rings_seen):
            raise ValueError(
                f"Manufacturer '{name}' db_scale.anchors rings must be integers "
                f"in [0, ring_divisions={ring_divisions}], got {rings_seen}"
            )
        by_ring = sorted(anchors, key=lambda pair: pair[0])
        dbs_by_ring = [db for _, db in by_ring]
        if dbs_by_ring != sorted(dbs_by_ring, reverse=True):
            raise ValueError(
                f"Manufacturer '{name}' db_scale.anchors expects dB to decrease "
                f"monotonically as ring increases (ring 0 is the outer, highest "
                f"reading), got {by_ring}"
            )
    else:
        missing_db = [key for key in ("center_db", "outer_db") if key not in db_scale]
        if missing_db:
            raise KeyError(
                f"Manufacturer '{name}' db_scale is missing keys: {missing_db}"
            )
        if db_scale["center_db"] >= db_scale["outer_db"]:
            raise ValueError(
                f"Manufacturer '{name}' db_scale expects center_db < outer_db "
                f"(plot center is the lowest value), got "
                f"center_db={db_scale['center_db']}, outer_db={db_scale['outer_db']}"
            )

    if not isinstance(config["ring_count"], int) or config["ring_count"] < 1:
        raise ValueError(
            f"Manufacturer '{name}' expects ring_count to be an integer >= 1, "
            f"got {config['ring_count']!r}"
        )

    max_radius = config["max_ring_radius_px"]
    if max_radius is not None and max_radius <= 0:
        raise ValueError(
            f"Manufacturer '{name}' expects max_ring_radius_px to be positive "
            f"or None, got {max_radius!r}"
        )

    if config["center_method"] not in VALID_CENTER_METHODS:
        raise ValueError(
            f"Manufacturer '{name}' has center_method="
            f"'{config['center_method']}'; expected one of "
            f"{sorted(VALID_CENTER_METHODS)}"
        )

    if config["hough_min_radius"] >= config["hough_max_radius"]:
        raise ValueError(
            f"Manufacturer '{name}' expects hough_min_radius < hough_max_radius, "
            f"got {config['hough_min_radius']} >= {config['hough_max_radius']}"
        )


def get_manufacturer_config(manufacturer: str) -> dict:
    """
    Recupera la configuración correspondiente a una clave de fabricante.
    Lanza KeyError con un mensaje claro si el fabricante no está registrado.
    """
    key = manufacturer.lower().replace("-", "_").replace(" ", "_")
    if key not in MANUFACTURER_CONFIGS:
        available = list(MANUFACTURER_CONFIGS.keys())
        raise KeyError(
            f"Manufacturer '{manufacturer}' not found in config. "
            f"Available: {available}"
        )

    config = MANUFACTURER_CONFIGS[key]
    validate_manufacturer_config(config, name=key)
    return config
