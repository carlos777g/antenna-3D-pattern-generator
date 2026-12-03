# Flujo detallado del algoritmo de la patente

Este documento explica el método híbrido de dos cortes descrito en US7535425B2 y cómo está conectado en este proyecto. La explicación sigue la implementación de `python/reconstruction-service/reconstruction/patent.py`; donde el proyecto fija decisiones que la patente no especifica, se indican como decisiones de implementación.

## 1. Qué entra y qué produce

El algoritmo necesita dos cortes de la misma antena:

- **XY, horizontal**: se convierte en `gh`, la forma de ganancia alrededor del azimut.
- **XZ, vertical**: se convierte en `gv`, la variación de ganancia según elevación.

Cada corte es una lista periódica de pares ángulo-nivel. El contrato usa `angleDeg` y `magnitudeDb`; el nombre informal `magnitudVSdeg` se refiere a estos datos ángulo contra magnitud, no al patrón 3D final.

Ejemplo conceptual de una vista:

```json
{
  "plane": "XY",
  "frontAngleDeg": 0,
  "pattern": [
    { "angleDeg": 0, "magnitudeDb": -2.1 },
    { "angleDeg": 1, "magnitudeDb": -2.0 },
    { "angleDeg": 2, "magnitudeDb": -2.2 }
  ]
}
```

La reconstrucción requiere exactamente una vista `XY` y una `XZ`, con muestras finitas que cubran uniformemente los 360° sin incluir dos veces el punto final 360°. Los pasos admitidos son 1°, 0.5° y 0.2° para la extracción y la cuadrícula resultante. En la entrada directa del algoritmo, los arrays de ángulos y magnitudes deben tener igual longitud y al menos dos muestras.

**Importante sobre el punto de entrada actual:** la ruta HTTP `POST /api/reconstruction/patent` recibe las imágenes XY y XZ. El servidor las valida y las pasa a Python. Python extrae de cada imagen las curvas `pattern` con muestras `angleDeg`/`magnitudeDb`, las agrupa en una sesión `extractedSession` interna y recién entonces llama al algoritmo. El protocolo Python también puede aceptar una `extractedSession` ya extraída; no hay que confundir ese contrato interno con la ruta HTTP, que actualmente es de imágenes.

## 2. Recorrido completo de la solicitud

```mermaid
flowchart TD
  A[Imágenes XY y XZ en el cliente] --> B[POST /api/reconstruction/patent]
  B --> C[Validar archivos y parámetros; crear directorio temporal]
  C --> D[Node construye PythonRequest JSON]
  D --> E[Python protocol.py despacha método patent]
  E --> F[Extraer imagen XY → pattern horizontal]
  E --> G[Extraer imagen XZ → pattern vertical]
  F --> H[Validar sesión extraída]
  G --> H
  H --> I[Construir AntennaCuts: gh y gv]
  I --> J[Validar y convertir cortes a ganancia lineal]
  J --> K[Evaluar fórmula en toda la cuadrícula theta/phi]
  K --> L[Clamping, polos, normalización y diagnósticos]
  L --> M[result_writer crea SessionDocument/pattern3d]
  M --> N[Node valida, guarda sesión y responde 201]
  N --> O[Cliente valida y entrega patrón al visor]
```

### 2.1 Cliente, servidor Node y protocolo Python

El cliente arma una solicitud con las imágenes de los dos roles y sus referencias frontales independientes. Node, en `packages/server/src/routes/patentReconstruction.ts`, exige `xyImage` y `xzImage`, admite formatos MIME de imagen permitidos y valida proveedor, resolución y ángulos frontales. Crea un directorio de trabajo por solicitud, guarda ambas imágenes con nombres separados y construye la petición para Python con `reconstructionMethod: "patent"` y `plane: "XZ"`.

`pythonRunner` envía esa petición como JSON por stdin al proceso Python. `protocol.py` comprueba que el plano superior sea XZ y que la resolución pertenezca a los valores permitidos. Para el caso de imágenes, invoca la extracción una vez para XY y otra para XZ. Cada patrón extraído se valida y se combina en una sesión con dos vistas. Luego `_validate_patent_session()` asigna los roles por el campo `plane`, no por el orden de llegada: XY es horizontal; XZ es vertical. Si una extracción falla, el error identifica el rol.

El conversor crea `AntennaCuts` con arrays de ángulos y dB, `frontAngleDeg` independiente para cada corte y dirección horaria (`cw`) para ambos cortes extraídos. La clase valida dimensiones, finitud, intervalo angular, espaciado uniforme y periodicidad.

## 3. Preparación de los datos angulares

### 3.1 Alinear la referencia frontal

Los ángulos del gráfico no tienen por qué tener su frente físico en el índice 0. `frontAngleDeg` indica qué ángulo crudo del gráfico representa el frente de la antena. Para cada dirección física solicitada se calcula el ángulo crudo que hay que consultar:

```text
ángulo_crudo = frontAngleDeg + signo × ángulo_físico  (módulo 360°)
signo = -1 para CW; +1 para CCW
```

Así, con una gráfica CW, al avanzar físicamente hacia ángulos positivos se recorren ángulos crudos decrecientes. En esta integración ambas vistas usan CW. Esto alinea el frente horizontal con +X y el frente vertical con la dirección ecuatorial +X.

### 3.2 Interpolar entre muestras

La función de cada corte se evalúa en ángulos arbitrarios, aunque la cuadrícula consultada no coincida con la muestra original. La interpolación es lineal y periódica: se toma la muestra inferior y la siguiente, y se mezclan según la fracción de intervalo. Al cruzar 359°→0° (o el último punto→primero para resoluciones más finas), la indexación vuelve al principio del array. No se interpola en dB: primero se pasa a ganancia lineal.

### 3.3 Convertir dB a ganancia lineal

Los cocientes y productos de las ecuaciones no son válidos directamente sobre dB. La implementación obtiene una referencia común `peak_db`, el mayor nivel de ambos cortes, y transforma cada muestra:

```text
G_lineal = 10 ** ((magnitudeDb - peak_db) / 10)
```

Restar la referencia común es una escala positiva compartida: mantiene los cocientes relativos entre cortes y reduce riesgo numérico. La salida de `hybrid_gain` vuelve a dB con `10 log10(G)`; el proceso de cuadrícula normaliza globalmente antes de serializar.

## 4. La ecuación: combinación y corrección

Convenciones físicas del código:

- `theta`: elevación desde el plano XY, de −90° a +90°.
- `phi`: azimut desde +X hacia +Y, periódico entre 0° y 360°.
- `gh(phi)`: perfil horizontal interpolado en el azimut físico pedido.
- `gv(theta)`: perfil vertical frontal en la elevación pedida.
- `gv(pi - theta)` en la notación de la patente representa aquí el perfil vertical reflejado correspondiente al hemisferio trasero. En código se obtiene consultando el ángulo vertical `180° - theta_deg` con envoltura periódica.

### 4.1 Escala horizontal de referencia

Se calcula:

```text
norm = gh(0)
```

Es decir, la ganancia lineal horizontal en el frente físico. El valor trasero horizontal `gh(pi)` también se consulta. Si el frente es casi cero en comparación con el máximo del corte horizontal (`gh(0) < 1e-6 × gh_max`), se usa `gh_max` como respaldo para evitar una división inestable. El diagnóstico `normalizationFallbackUsed` registra esta condición. Decisión del proyecto: el mismo `norm` se usa en los dos términos de la fórmula, aunque la patente solo explicita el respaldo para el término de revolución.

### 4.2 Estimación tipo revolución

```text
G_R(theta, phi) = (gh(phi) / norm) × gv(theta)
```

Intuición: se toma el perfil vertical `gv` y se escala en cada azimut por la forma relativa del corte horizontal. `gh` se usa como plantilla de forma: su frente queda normalizado por `norm`. No se trata necesariamente de imponer que el ecuador resultante sea idéntico a `gh` en todos los casos.

### 4.3 Corrección híbrida

```text
G_new(theta, phi) = G_R(theta, phi)
  + W(phi) × [gv(180° - theta) - (gh(180°) / norm) × gv(theta)]
```

El término entre corchetes compara el perfil vertical reflejado que se quiere para el lado trasero con la predicción que daría la plantilla horizontal aplicada al perfil frontal. `W(phi)` decide cuánto se incorpora esa diferencia.

La forma canónica divide `gh(180°)` por `norm`. No debe omitirse esa división: algunas ecuaciones impresas de la patente solo coinciden con esta cuando `gh(0) = 1`.

### 4.4 Peso de transición azimutal

Primero se calcula una rampa triangular `t`:

```text
0 ≤ phi ≤ 180°:  t = phi / 180°
180° < phi ≤ 360°: t = (360° - phi) / 180°
```

La implementación usa la transición cúbica:

```text
W(phi) = 3t² - 2t³
```

Por tanto, `W=0` al frente (0°), `W=1` atrás (180°) y vuelve a `W=0` al cerrar la vuelta (360°). La curva cúbica suaviza el cambio y tiene pendiente cero en los extremos. No depende directamente del nivel `gh(phi)`: depende de la posición azimutal.

Consecuencias útiles para explicarlo:

- En `phi=0°`, la corrección se anula y la ecuación recupera `gv(theta)` en la rama normal de normalización.
- En `phi=180°`, el peso vale uno y la fórmula se reduce al perfil vertical trasero reflejado `gv(180°-theta)`.
- Entre frente y espalda, la corrección se introduce gradualmente; no se pegan dos mitades de sólidos por separado.

## 5. Evaluar el patrón en 3D

`build_grid()` genera una malla esférica para las resoluciones admitidas. Para un paso de 1° hay 181 filas polares y 360 columnas azimutales; para 0.5°, 361×720; para 0.2°, 901×1800. La columna 360° no se duplica.

El contrato expresa `thetaDeg` como ángulo polar desde +Z, pero la fórmula trabaja con elevación desde el plano XY. La fila de cuadrícula se convierte así:

```text
elevación = 90° - thetaPolar
```

Por cada combinación de fila `theta` y columna `phi`, se evalúan las dos curvas, la fórmula de `G_new` y el peso. NumPy permite evaluar arrays completos (broadcasting) en vez de recorrer las muestras con bucles Python. El resultado interno es potencia lineal.

## 6. Limpieza, normalización y salida

1. **Limitar valores pequeños:** toda ganancia resultante inferior a `EPS = 1e-6` se sustituye por `1e-6`. Así se evita `log10(0)` y valores no finitos. Se cuenta cuántas celdas fueron limitadas (`clampedSampleCount`).
2. **Polos:** en +Z y −Z el azimut no define una dirección distinta. La implementación mide primero la varianza azimutal de cada fila polar, registra `northPolePhiVariance` y `southPolePhiVariance`, y luego reemplaza cada fila por su media lineal para cumplir el contrato de fila constante.
3. **Normalizar el máximo:** divide toda la malla por su máxima ganancia lineal. El máximo queda en 1, equivalente a 0 dB.
4. **Volver a dB:** aplica `10 log10` y aplana la matriz en orden por filas: theta es el índice externo y phi el interno. El contrato incluye ejes, `rangeDb`, `symmetryAssumption: "none"` y los diagnósticos propios del método.
5. **Validar y persistir:** Node comprueba que exista `pattern3d` y que satisfaga el esquema, guarda la sesión completa bajo un UUID, limpia los temporales y responde HTTP 201. Ante error también limpia los temporales y no persiste una sesión parcial.

El cliente recibe el patrón para visualizarlo. El radio y los colores del visor son decisiones gráficas derivadas; no forman parte de la magnitud física serializada por el algoritmo.

## 7. Diagnósticos y qué significan

- `normalizationFallbackUsed`: el nivel frontal horizontal era demasiado pequeño respecto a su máximo y se usó `gh_max` como referencia.
- `clampedSampleCount`: cuántas celdas lineales quedaron bajo `1e-6` antes de convertir a dB.
- `equatorMaxDeviationDb`: máxima diferencia entre el ecuador calculado y el corte horizontal. Puede no ser cero: `gh` es plantilla, y la coincidencia exacta requiere compatibilidad entre los cortes vertical y horizontal.
- `northPolePhiVariance` / `southPolePhiVariance`: variación azimutal calculada antes de hacer constante cada fila de polo. Indica la ambigüedad/imperfección numérica del azimut en el polo.
- `symmetryAssumption: "none"`: el método no impone simetría axial como la reconstrucción por revolución.

Estos diagnósticos describen decisiones o discrepancias; no son mediciones de exactitud contra el patrón real en todas las direcciones.

## 8. Una forma breve de explicarlo oralmente

> “Partimos de dos cortes medidos: el horizontal nos dice cómo cambia la forma al girar alrededor de la antena y el vertical describe la elevación. Alineamos sus frentes, convertimos dB a potencia lineal e interpolamos las muestras. Primero escalamos el perfil vertical con la forma horizontal. Después añadimos una corrección que cambia suavemente de cero en el frente a completa en la espalda, donde debe aparecer el perfil vertical reflejado. Repetimos la ecuación en toda una malla esférica, limitamos valores cercanos a cero, normalizamos el máximo a 0 dB y guardamos el patrón 3D junto con diagnósticos.”

## 9. Archivos para seguir el flujo en el código

1. `packages/client/src/components/ReconstructionForm.tsx` y `packages/client/src/core/reconstructionService.ts`: solicitud desde el cliente.
2. `packages/server/src/routes/patentReconstruction.ts`: validación HTTP, temporales y llamada a Python.
3. `packages/server/src/services/pythonRunner.ts`: transporte JSON stdin/stdout.
4. `python/reconstruction-service/protocol.py`: extracción, validación de las dos vistas y construcción de `AntennaCuts`.
5. `python/reconstruction-service/reconstruction/patent.py`: conversión, interpolación, ecuaciones, cuadrícula y diagnósticos.
6. `python/reconstruction-service/modules/result_writer.py`: sesión y contrato camelCase de salida.
7. `packages/server/src/services/sessionStore.ts`: persistencia de la sesión.

Fuentes de detalle: `docs/theory_patent.md`, `docs/data-schema.md`, `reporte_patente.md` y las funciones citadas arriba. Para las decisiones exactas de la implementación, prevalece el código y `docs/theory_patent.md`.
