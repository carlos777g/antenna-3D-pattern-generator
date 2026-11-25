# Reconstruction Service

Herramienta CLI que extrae patrones de radiación polares 2D de imágenes de hojas
de datos de antenas y los escribe en el contrato JSON unificado definido en
[`docs/data-schema.md`](../../docs/data-schema.md).

El módulo conserva su CLI para pruebas manuales y ahora también puede ejecutar
la reconstrucción `revolution`. Node lo invoca con `--request-stdin` para el
flujo HTTP; no hay una aplicación FastAPI aquí. Python devuelve la cuadrícula
contractual `pattern3d`, mientras que Three.js crea la malla visual.

Consulta el [README.md](../../README.md) raíz para conocer la arquitectura
general. El diseño interno del pipeline está en
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

---

## Configuración

```bash
cd python/reconstruction-service
pip install -r requirements.txt -r requirements-dev.txt
```

`requirements.txt` contiene las dependencias de ejecución (`opencv-python`,
`numpy`). `requirements-dev.txt` incluye esas dependencias y añade `pytest`.

## Ejecución

Procesar toda la cola calibrada (las cinco hojas de datos de `datasheets/`):

```bash
python main.py            # normal run
python main.py --debug    # debug logging + intermediate overlay images
```

Procesar una sola imagen:

```bash
python main.py \
  --image datasheets/taoglas-1.png \
  --manufacturer taoglas \
  --plane XZ \
  --debug
```

`--plane` puede ser `XY`, `XZ` o `YZ`. No se puede inferir a partir de los
píxeles, por lo que debe declararse, ya sea en la línea de comandos o en
`PROCESSING_QUEUE`, dentro de `pipeline.py`.

`--output-dir` cambia la ubicación de los resultados (por defecto `output/`).

### Protocolo para Node

El modo estructurado recibe una solicitud JSON por stdin y devuelve exactamente
una respuesta JSON por stdout. Los logs se escriben en stderr:

```bash
printf '%s\n' '{"imagePath":"datasheets/rf-elements-1.png","provider":"rf_elements","plane":"XZ","reconstructionMethod":"revolution"}' \
  | python main.py --request-stdin
```

La vista `revolution` debe ser vertical (`XZ` o `YZ`). El resultado contiene
181 filas theta por 360 columnas phi, `symmetryAssumption: "axial"` y el
diagnóstico `frontBackDifferenceDb`.

Para reconstrucción `patent`, Node envía las dos rutas de imagen por separado;
`xyImagePath` es el corte horizontal XY y `xzImagePath` el corte vertical XZ.
Ambos comparten proveedor, metadatos y resolución, con referencias frontales
independientes. Python extrae cada corte en un subdirectorio separado bajo
`outputDir/patent/xy` y `outputDir/patent/xz`, y solo devuelve una sesión
combinada si ambas extracciones tienen éxito:

```json
{
  "xyImagePath": "/tmp/request/xy-input.png",
  "xzImagePath": "/tmp/request/xz-input.png",
  "provider": "taoglas",
  "plane": "XZ",
  "reconstructionMethod": "patent",
  "horizontalFrontAngleDeg": 0,
  "verticalFrontAngleDeg": 0,
  "angularStepDeg": 1
}
```

Una falla identifica el rol (`XY` o `XZ`) y no produce una sesión parcial.
También se conserva la entrada `extractedSession` para reconstrucciones
preparadas, y la solicitud de una sola imagen continúa siendo exclusiva de
`revolution`.

**Las rutas relativas se resuelven respecto a este directorio del servicio, no
respecto a tu directorio de trabajo.** `python /path/to/main.py` funciona desde
cualquier ubicación.

## Pruebas

```bash
python -m pytest -q                                     # full suite
python -m pytest tests/test_polar_sampler.py -q         # one file
python -m pytest tests/test_polar_sampler.py::test_pattern_pixel_constant_is_255 -q
```

Unit tests build synthetic images with numpy, so they do not depend on the
datasheet PNGs. `tests/test_pipeline_integration.py` runs the real ones.

---

## El pipeline

`main.py` es una interfaz de argparse; `pipeline.py` es el orquestador. Hay seis pasos:

| Paso | Módulo | Qué hace |
|------|--------|--------------|
| 1  | `modules/image_loader.py`        | Load the PNG, convert BGR → RGB |
| 2  | `modules/pattern_mask.py`        | Threshold `rgb_range` to isolate the plotted trace |
| 3a | `modules/ring_mask_extractor.py` | Threshold `circle_color_range` to isolate the graticule |
| 3b | `modules/center_detector.py`     | Hough circles + consensus clustering → `(cx, cy)` |
| 3c | `modules/outer_ring_detector.py` | Fit the ring comb → `outer_radius_px` |
| 4  | `modules/polar_sampler.py`       | Cast one ray per degree, map distance → dB |
| 5  | `modules/visualizer.py`          | Annotated overlay for calibration review |
| 6  | `modules/result_writer.py`       | Contract JSON + snake_case debug JSON |

Los pasos 2 y 3a comparten el umbralado mediante `modules/rgb_range.py`, donde
también se define la convención de máscaras: **255 = feature, 0 = background.**

## Salida

```
output/
    json/{stem}.json                        the unified contract
    images/{stem}.png                       annotated mask (trace + center + ring)
    debug/extraction/{stem}.json            center, radius, coverage, warnings
    debug/ring_mask/{stem}.png              --debug only
    debug/center_overlay/{stem}.png         --debug only
    debug/outer_ring_overlay/{stem}.png     --debug only
```

`output/json/{stem}.json` es el resultado entregable:

```json
{
    "schemaVersion": 1,
    "sourceType": "image",
  "plane": "XZ",
  "metadata": { "provider": "taoglas", "antennaType": null, "polarization": null },
    "reconstructionMethod": null,
  "views": [
    { "plane": "XZ", "pattern": [ { "angleDeg": 0.0, "magnitudeDb": -16.4 } ] }
  ],
    "computed": { "directivityDb": null, "efficiency": null }
}
```

`pattern` cubre una vuelta completa con el paso `angularStepDeg` recibido en el
protocolo Python; cuando se omite, el valor predeterminado es 1°. Las opciones
de la interfaz son 1°, 0.5° y 0.2°. Por ejemplo, 0.5° produce 720 muestras de
0° a 359.5°; 0.2° produce 1800 muestras de 0° a 359.8°. `magnitudeDb` es `null`
cuando no se encuentra ningún píxel del trazado en ese rayo. `pattern3d` usa el
mismo paso: 181×360, 361×720 y 901×1800, respectivamente. La opción más fina
produce 1,621,800 magnitudes; puede aumentar el uso de memoria y el tiempo de
procesamiento.

`reconstructionMethod` y `computed` son `null` intencionadamente: la extracción
no elige un método de reconstrucción ni calcula la directividad; esa tarea
corresponde a la API.

Los valores del espacio de píxeles (`center_px`, `outer_radius_px`,
`coverage_ratio`) son artefactos de calibración que no forman parte del contrato,
por lo que se guardan en
`output/debug/extraction/{stem}.json` y permanecen en snake_case.

---

## Añadir o calibrar un fabricante

Todo lo específico de un fabricante está en `config/manufacturer_config.py`.
Añadir un proveedor solo requiere modificar **ese archivo**.

**1. Lee la escala de dB del gráfico.** `center_db` es el valor en el origen del
gráfico y `outer_db` el valor del anillo de cuadrícula más externo. En todas las
hojas de datos de este proyecto el centro es el valor más bajo, por lo que
`center_db < outer_db`; `validate_manufacturer_config` lo exige.

**2. Cuenta los anillos.** `ring_count` es el número de anillos concéntricos
entre el centro y el anillo exterior, contado a partir de las mismas etiquetas
radiales. Por ejemplo, las etiquetas `-30 / -22.5 / -15 / -7.5 / 0` significan
`ring_count: 4`. El detector ajusta el *spacing* de los anillos y deriva
`outer_radius_px = ring_count × spacing`, por lo que este número debe ser correcto.

**3. Toma muestras de los colores.** `rgb_range` limita el color del trazado y
`circle_color_range` limita el color de la cuadrícula. Limita **todos** los
canales que distinguen el trazado; dejar uno sin límites hizo que la configuración
de rf-elements coincidiera accidentalmente con un color de anti-aliasing casi
blanco repartido por toda la figura.

**4. Ejecuta con `--debug` y revisa las superposiciones.**

- `debug/center_overlay/` — is the red crosshair on the plot origin?
- `debug/outer_ring_overlay/` — is the blue circle on the outermost graticule
  ring? If not, `ring_count` or `circle_color_range` is wrong.
- `images/` — does the white mask look like the trace alone, with no graticule,
  legend, or axis labels bleeding in?

**5. Comprueba los números y después la imagen.** `coverage_ratio` en
`debug/extraction/{stem}.json` is the fraction of the 360 rays that found the
trace.

> **La cobertura no demuestra que sea correcto.** Un `rgb_range` demasiado amplio produce una cobertura *alta*
> and a *wrong* pattern, because each ray takes its outermost hit and a stray
> pixel out near the plot edge wins. rf-elements read 100% coverage while its
> output was a starburst of radial spikes. Always re-plot the emitted `pattern`
> in polar coordinates and compare it against the source image before calling a
> manufacturer calibrated.

Ten en cuenta también que un patrón muy directivo puede colapsar legítimamente
al centro del gráfico en la mayoría de los ángulos, por lo que una cobertura baja
no es automáticamente un defecto.

A quick re-plot:

```python
import json, numpy as np, matplotlib.pyplot as plt

pattern = json.load(open("output/json/taoglas-1.json"))["views"][0]["pattern"]
points = [(np.deg2rad(p["angleDeg"]), p["magnitudeDb"])
          for p in pattern if p["magnitudeDb"] is not None]
ax = plt.subplot(projection="polar")
ax.plot(*zip(*points))
plt.show()
```

---

## Estado actual de calibración

Measured with `python main.py --debug`:

| Manufacturer | `outer_radius_px` | Coverage | Status |
|---|---|---|---|
| `taoglas`        | 104.0 | 100.0% | calibrated |
| `rf_elements`    | 162.0 | 100.0% | calibrated |
| `quectel`        | 145.0 |  95.3% | calibrated |
| `alpha_wireless` | 129.5 |  84.7% | known limitation, `xfail` |
| `molex`          |  36.0 |  12.5% | known limitation, `xfail` |

## Limitaciones conocidas

**`molex` — outer ring not found.** Its graticule draws radial spoke lines every
10° in the same grey as the concentric rings, so the ring mask is roughly
uniformly dense at *every* radius. The comb fit scores a candidate spacing by
mean density over its `ring_count` multiples, and against a radially uniform
mask that score barely varies, so the fit collapses onto the smallest allowed
period (`MIN_RING_PERIOD_PX`): it reports `outer_radius_px = 36` where the real
outer ring sits near 135 px. Fixing this needs the detector to separate rings
from spokes — scoring the angular *uniformity* of hits at a radius rather than
their count.

**`alpha_wireless` — trace and graticule share a colour.** The plot is greyscale
and its graticule is drawn as black dashed lines, the same colour family as the
trace, so no `rgb_range` can separate them. The window is kept tight, giving
~85% honest coverage; widening it raises the number while the extra rays land on
the graticule. Separating them needs a geometric filter, not a colour one.

Both are marked `xfail(strict=True)` in `tests/test_pipeline_integration.py`, so
a fix will show up as an `XPASS` rather than going unnoticed.

**Unused helper.** `utils/file_utils.resolve_output_path` is currently called by
nothing; `pipeline.py` resolves its own output paths.

**`docs/MODULES_DETAIL.md` is still empty** — the per-module signature and
tuning-knob reference has not been written yet.

## Algoritmos de reconstrucción 3D

Todavía no están implementados (fase 2 de la hoja de ruta: métodos `revolution`
y `patent`, y ruta de expresiones analíticas). La especificación matemática
completa está en
[`docs/theory.md`](../../docs/theory.md) — read it before starting that
work. The `patent` method is currently blocked on an open item in that
document's interpretation decisions log (the angle/direction convention
between this module's extracted `angleDeg` and the patent's coordinate
assumptions); `revolution` and the analytic path are not blocked.
