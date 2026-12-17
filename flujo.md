# Flujo de datos: imagen/JSON → patrón 3D → visor

Este documento resume los flujos actuales del cliente, la API y el servicio Python: reconstrucción desde imágenes, carga de JSON extraído y entrada analítica.

## Resumen

```text
Browser / React
    │ multipart/form-data
    ▼
Node / Express
    │ spawn(python, [main.py, --request-stdin])
    │ JSON por stdin
    ▼
Python
    ├─ extrae la curva 2D desde la imagen
    ├─ convierte la curva en muestras angleDeg/magnitudeDb
    ├─ calcula el sólido de revolución
    └─ devuelve un SessionDocument por stdout
    ▲
    │ JSON por stdout
    │
Node valida, guarda data/sessions/{uuid}.json y responde HTTP 201
    │
    ▼
React valida pattern3d
    │
    ▼
Three.js crea BufferGeometry, colores y renderizado WebGL
```

## 1. Cliente: envío de la imagen

### Ficheros

- `packages/client/src/components/ReconstructionForm.tsx`
- `packages/client/src/core/reconstructionService.ts`
- `packages/client/src/App.tsx`

`ReconstructionForm` recoge la imagen, proveedor, tipo de antena,
polarización y plano vertical (`XZ` o `YZ`). El proveedor se elige entre Taoglas,
RF Elements y Sample; tipo de antena y polarización también se seleccionan de
opciones acotadas. Al pulsar **Reconstruir**,
`App.tsx` llama a `submitReconstruction(input)`.

Para el método híbrido, el formulario envía dos archivos con roles explícitos:
XY horizontal y XZ vertical, además de sus ángulos frontales independientes.
La resolución angular disponible es 1°, 0.5° o 0.2° (por defecto 1°).

`reconstructionService.ts` crea un `FormData` y envía:

```text
POST /api/reconstruction
```

La ruta de revolución envía `image`, `provider`, `antennaType`, `polarization`,
`plane`, `reconstructionMethod` y `angularStepDeg`. La ruta híbrida envía
`xyImage`, `xzImage`, los metadatos compartidos, resolución y ambos ángulos
frontales a `POST /api/reconstruction/patent`.

El formulario también permite seleccionar un JSON de extracción y solicitar su
reconstrucción mediante `POST /api/reconstruction/from-json`. Esta ruta está
deshabilitada por defecto y requiere `ENABLE_JSON_RECONSTRUCTION=true` en el
servidor. El método de reconstrucción se puede elegir entre revolución e híbrido.
La entrada analítica, disponible desde el selector de modo de la aplicación,
envía una expresión a `POST /api/pattern/analytical` y renderiza la respuesta;
no es una sesión de reconstrucción persistida.

Durante el desarrollo, `packages/client/vite.config.ts` reenvía `/api` al
servidor Node en `http://localhost:3001`.

## 2. Node: recepción y preparación

### Ficheros

- `packages/server/src/main.ts`
- `packages/server/src/app.ts`
- `packages/server/src/routes/reconstruction.ts`

`main.ts` configura Express, Python, los directorios y los límites.
`app.ts` crea la aplicación y monta el router bajo `/api`.

En `routes/reconstruction.ts` ocurre lo siguiente:

1. Multer recibe la imagen.
2. Se valida el MIME, el tamaño y los campos del formulario.
3. Se rechaza `XY` para `revolution`; solo se admiten `XZ` y `YZ`.
4. Se crea un directorio temporal único.
5. La imagen se escribe allí como `input-image`.
6. Se construye un `PythonRequest`.

Node todavía no calcula la geometría 3D; coordina el proceso Python.

## 3. Node → Python mediante JSON

### Ficheros

- `packages/server/src/services/pythonRunner.ts`
- `python/reconstruction-service/main.py`

El runner ejecuta:

```text
python main.py --request-stdin
```

Usa `spawn`, no una shell. Node escribe el objeto JSON en `stdin` de Python.

Ejemplo simplificado:

```json
{
  "imagePath": "/tmp/.../input-image",
  "provider": "rf_elements",
  "plane": "XZ",
  "reconstructionMethod": "revolution",
  "outputDir": "/tmp/..."
}
```

El runner controla timeout, tamaño máximo de `stdout`, errores de `stderr`,
códigos de salida y JSON inválido.

## 4. Python: protocolo y extracción 2D

### Ficheros

- `python/reconstruction-service/main.py`
- `python/reconstruction-service/protocol.py`
- `python/reconstruction-service/pipeline.py`
- `python/reconstruction-service/modules/pattern_mask.py`
- `python/reconstruction-service/modules/center_detector.py`
- `python/reconstruction-service/modules/outer_ring_detector.py`
- `python/reconstruction-service/modules/polar_sampler.py`
- `python/reconstruction-service/modules/result_writer.py`
- `python/reconstruction-service/config/manufacturer_config.py`

En modo `--request-stdin`:

1. `protocol.read_request()` lee JSON desde `stdin`.
2. `protocol.process_request()` valida los campos.
3. `pipeline.process_single_image()` extrae la curva.
4. Se carga el JSON 2D extraído.
5. Se llama a `reconstruct_revolution()`.
6. `result_writer` convierte el resultado interno al contrato camelCase.
7. `protocol.write_response()` escribe una respuesta JSON en `stdout`.

Los logs van a `stderr`, no a `stdout`, para no romper el protocolo.

El extractor realiza estos pasos:

1. Lee la imagen y la configuración del proveedor.
2. Aísla el color del trazado.
3. Detecta el centro y el radio exterior.
4. Lanza un rayo por cada grado.
5. Produce muestras como:

```json
{
  "angleDeg": 0.0,
  "magnitudeDb": 0.0
}
```

La convención angular es:

```text
0°   = Norte / +Z
90°  = Ecuador
180° = Sur / -Z
```

El fichero `python/reconstruction-service/output/json/rf-elements-1.json` es
este resultado 2D de extracción. Todavía no es el sólido 3D: contiene una
vista vertical con 360 valores.

## 5. Python: sólido de revolución

### Fichero principal

```text
python/reconstruction-service/reconstruction/revolution.py
```

La función principal es:

```python
reconstruct_revolution(session)
```

### 5.1 Validación de la vista

Debe existir exactamente una vista vertical (`XZ` o `YZ`). La vista `XY` se
rechaza porque es horizontal.

### 5.2 Cuadrícula 3D

La salida contiene 181 filas polares y 360 columnas azimutales:

```text
theta = 0..180
phi   = 0..359
```

Para cada `theta`, se toma la primera mitad de la vista vertical. La otra mitad
se conserva únicamente para calcular un diagnóstico de discrepancia:

```python
front_angle = theta
back_angle = (-theta) % 360
```

Ejemplos:

```text
theta = 0°    → raw 0° y raw 0°       → polo +Z
theta = 90°   → raw 90° y raw 270°    → ecuador
theta = 180°  → raw 180° y raw 180°  → polo -Z
```

La mitad `180°..360°` no se promedia con la primera mitad. El método de
revolución asume simetría axial y gira el perfil `0°..180°` sobre su propio
eje. Mezclar ambas mitades deformaría un perfil que no sea simétrico.

### 5.3 Conversión lineal

Aunque no se promedian las dos mitades, el perfil seleccionado se convierte
internamente a ganancia lineal antes de normalizarlo:

```python
profile_gain = db_to_linear(front_db)
```

Después se convierte la ganancia normalizada de nuevo a dB. Los valores
persistidos siguen siendo `magnitudeDb`. `frontBackDifferenceDb` informa de la
diferencia con la mitad descartada, pero no cambia el sólido generado.

### 5.4 Revolución axial

El valor de cada fila `theta` se repite para todos los `phi`:

```text
G(theta, phi) = G(theta) para todo phi
```

Esta hipótesis genera el sólido de revolución y se marca con:

```json
"symmetryAssumption": "axial"
```

El resultado interno usa snake_case:

```python
{
    "magnitude_db": [...],
    "range_db": {"min": ..., "max": 0.0},
    "symmetry_assumption": "axial",
    "front_back_difference_db": ...,
}
```

## 6. Python: JSON final

### Fichero

```text
python/reconstruction-service/modules/result_writer.py
```

`build_reconstruction_payload()` convierte:

```text
magnitude_db              → magnitudeDb
range_db                  → rangeDb
symmetry_assumption       → symmetryAssumption
front_back_difference_db  → frontBackDifferenceDb
```

También crea los ejes del contrato:

```json
"thetaDeg": { "start": 0, "stop": 180, "stepDeg": 1, "count": 181 },
"phiDeg": { "start": 0, "stop": 359, "stepDeg": 1, "count": 360 }
```

Este documento final sale por `stdout` hacia Node.

## 7. Node: validación, persistencia y respuesta HTTP

### Ficheros

- `packages/server/src/services/pythonRunner.ts`
- `packages/server/src/routes/reconstruction.ts`
- `packages/server/src/services/sessionStore.ts`
- `packages/schema/src/validatePattern3d.ts`

Después de recibir `stdout`:

1. `pythonRunner.ts` hace `JSON.parse`.
2. El router comprueba que exista `pattern3d`.
3. `validatePattern3d()` valida tamaño, polos, valores finitos y estructura.
4. `saveSession()` escribe `data/sessions/{uuid}.json`.
5. Node responde HTTP `201` al navegador.

El documento persistido y el documento devuelto contienen la misma sesión;
la respuesta HTTP añade `sessionId`.

## 8. React → Three.js

### Ficheros

- `packages/client/src/core/reconstructionService.ts`
- `packages/client/src/App.tsx`
- `packages/client/src/hooks/useThreeScene.ts`
- `packages/client/src/core/GeometryBuilder.ts`
- `packages/client/src/core/radiusMapping.ts`
- `packages/client/src/core/ColorMapper.ts`
- `packages/client/src/core/SceneManager.ts`

`submitReconstruction()` valida otra vez `pattern3d` antes de entregarlo a
`App`. Cuando cambia el patrón, `useThreeScene()`:

1. Construye la geometría mediante `GeometryBuilder`.
2. Aplica los colores mediante `ColorMapper`.
3. Entrega la geometría a `SceneManager`.

`GeometryBuilder` usa:

```text
x = r · sin(theta) · cos(phi)
y = r · sin(theta) · sin(phi)
z = r · cos(theta)
```

El radio `r` es exclusivamente visual. No modifica `magnitudeDb`.

`radiusMapping.ts` aplica el suelo de visualización y el contraste perceptual:

```text
normalized = (magnitudeDb - floorDb) / (0 - floorDb)
r = normalized ^ radiusGamma
```

El valor actual por defecto es `radiusGamma = 1.5`. Los dB originales siguen
siendo los usados por la leyenda, los colores y las mediciones.

`ColorMapper.ts` usa la escala fija:

```text
-40 dB → azul
+10 dB → rojo
```

Finalmente, `SceneManager.ts` crea el `Mesh`, los ejes `X/Y/Z`, sus etiquetas,
los controles de órbita y el render WebGL. El contrato es `Z-up`; la conversión
al sistema visual de Three.js se aplica al contenedor, no a los vértices.

## Orden recomendado para estudiar el código

1. `packages/client/src/components/ReconstructionForm.tsx`
2. `packages/client/src/core/reconstructionService.ts`
3. `packages/server/src/routes/reconstruction.ts`
4. `packages/server/src/services/pythonRunner.ts`
5. `python/reconstruction-service/main.py`
6. `python/reconstruction-service/protocol.py`
7. `python/reconstruction-service/pipeline.py`
8. `python/reconstruction-service/modules/polar_sampler.py`
9. `python/reconstruction-service/reconstruction/revolution.py`
10. `python/reconstruction-service/modules/result_writer.py`
11. `packages/server/src/services/sessionStore.ts`
12. `packages/client/src/core/GeometryBuilder.ts`
13. `packages/client/src/core/radiusMapping.ts`
14. `packages/client/src/core/ColorMapper.ts`
15. `packages/client/src/core/SceneManager.ts`

## Diferencia entre los JSON importantes

### JSON de extracción 2D

```text
python/reconstruction-service/output/json/rf-elements-1.json
```

Contiene una vista vertical con 360 muestras. Es la entrada de la
reconstrucción.

### JSON de sesión final

```text
data/sessions/{uuid}.json
```

Contiene la vista original y `pattern3d` con 181 × 360 valores. Es el
resultado que consume el cliente.

La aplicación puede recibir imágenes y volver a ejecutar la extracción, o cargar
un JSON de extracción mediante el formulario dedicado. La ruta JSON está
deshabilitada por defecto en el servidor; requiere `ENABLE_JSON_RECONSTRUCTION=true`.

## Vistas y controles del cliente

El cliente presenta controles en español, con selectores para proveedor, tipo de
antena y polarización. El panel lateral tiene ancho independiente del zoom de la
escena y puede abrirse u ocultarse mediante el botón de menú; en pantallas
estrechas se muestra como panel superpuesto.

Al pasar el puntero sobre la malla se muestra en la esquina inferior izquierda
una muestra `θ`/`φ`/dB. El dato se actualiza en el evento de puntero; no se mueve
el cuadro con el cursor.
