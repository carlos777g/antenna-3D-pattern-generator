# Reconstrucción híbrida de patrón 3D por patente

**Estado de implementación actualizado:** 9 de diciembre de 2026.

## Resumen

La aplicación reconstruye un patrón de radiación 3D a partir de dos cortes
polares de la misma antena:

- **XY (horizontal)** aporta la forma del patrón alrededor del azimut.
- **XZ (vertical)** aporta la variación del patrón en elevación.

La implementación sigue el método híbrido de US7535425B2. No genera dos
sólidos independientes ni revoluciona las mitades de un corte para unirlas
después. Evalúa una fórmula que combina ambos perfiles en cada dirección de una
cuadrícula esférica `(theta, phi)`.

## Cómo funciona el algoritmo

### 1. Preparar y alinear los cortes

La interfaz asigna los roles explícitamente: el archivo seleccionado como XY
horizontal es `gh`; el archivo seleccionado como XZ vertical es `gv`. El nombre
del archivo no determina su rol.

Cada gráfica tiene su ángulo frontal `frontAngleDeg`, que permite alinear la
referencia frontal de la gráfica con la dirección frontal de la antena. La
extracción entrega muestras en sentido horario; el adaptador respeta el rol XY
o XZ y convierte los ángulos de gráfica a direcciones físicas.

Las entradas están en dB. El cálculo las convierte a ganancia lineal de
potencia antes de aplicar cocientes. Las muestras entre ángulos se interpolan
periódicamente en el dominio lineal, y los resultados se convierten de vuelta a
dB al final.

### 2. Combinar la información horizontal y vertical

En la fórmula, `theta` es la elevación respecto del plano XY, y `phi` es el
azimut desde `+X` hacia `+Y`. Primero se calcula un término parecido a una
revolución:

```text
G_R(theta, phi) = (gh(phi) / norm) * gv(theta)
```

`gh(phi)` aporta el cambio de ganancia alrededor del corte horizontal; `gv` da
el perfil vertical. Normalmente `norm` es `gh(0)`, la ganancia en el frente. Si
esa referencia es casi nula frente al máximo horizontal, se usa el máximo como
respaldo para evitar una división inestable.

Después se aplica la corrección híbrida:

```text
G_new(theta, phi) = G_R(theta, phi)
  + W(phi) * (gv(pi - theta) - (gh(pi) / norm) * gv(theta))
```

El peso `W(phi)` depende de la posición azimutal, **no directamente del nivel
de ganancia horizontal**:

- En el frente (`phi = 0`), `W = 0`; se conserva el perfil vertical frontal.
- Crece hasta `W = 1` en la dirección trasera (`phi = pi`); ahí se aplica el
  perfil vertical reflejado `gv(pi - theta)`, con la proporción frontal/trasera
  establecida por el corte XY.
- Vuelve a `0` al cerrar la vuelta (`phi = 2*pi`).

La implementación suaviza esa rampa triangular con la transición cúbica
`3t² - 2t³`. La interpolación de muestras y el peso son operaciones distintas:
la primera estima valores entre ángulos medidos; el segundo mezcla los términos
de la fórmula según el azimut.

Así que la idea de “conservar frente y parte trasera, y usar el otro corte para
dar forma” es una buena intuición, pero no se implementa literalmente
revolucionando dos mitades. XY funciona como plantilla azimutal y la transición
adapta el aporte vertical entre los perfiles delantero y trasero. Además, `gh`
es una plantilla de forma, no necesariamente la sección ecuatorial exacta del
patrón resultante; por eso se informa la desviación ecuatorial.

### 3. Generar y normalizar el patrón 3D

La ecuación se evalúa en toda la cuadrícula esférica, con resolución de `1°`,
`0.5°` o `0.2°`. La elevación de la fórmula corresponde al ángulo polar del
contrato mediante `elevación = 90° - thetaPolar`.

Los valores no positivos o demasiado pequeños se limitan a `eps = 1e-6` en
ganancia lineal y se contabilizan. Luego la cuadrícula se normaliza para que su
máximo sea `0 dB`. En los polos el azimut no es único: se mide la varianza de
ganancia y cada fila polar se reemplaza por su media lineal para que sea
constante.

La salida usa `symmetryAssumption: "none"`: no asume simetría axial como el
método de revolución de un solo corte. Los diagnósticos de patente informan el
respaldo de normalización, las muestras limitadas, la desviación ecuatorial y
la varianza en ambos polos.

## Flujo de datos

```mermaid
flowchart LR
  U[Usuario: imágenes XY y XZ] --> F[ReconstructionForm.tsx]
  F --> C[reconstructionService.ts]
  C -->|multipart xyImage / xzImage| A[POST /api/reconstruction/patent]
  A --> R[patentReconstruction.ts]
  R --> T[PythonRequest en types.ts]
  R --> P[pythonRunner.ts]
  P --> Q[protocol.py]
  Q --> X[pipeline.process_single_image × 2]
  X --> W[modules/result_writer.py: cortes 2D]
  Q --> H[reconstruction/patent.py]
  H --> W3[modules/result_writer.py: resultado 3D]
  W3 --> P
  P --> R
  R --> S[sessionStore.ts]
  R --> C
  C --> AP[App.tsx: patrón para el visor]
```

Cada solicitud tiene su propio directorio temporal. Node guarda los archivos
con nombres distintos (`xy-input` y `xz-input`) y una extensión derivada del
MIME validado. Python también separa las salidas intermedias de cada corte. Si
falla una extracción, el error indica XY o XZ, no se guarda una sesión parcial y
el servidor elimina los temporales tanto en éxito como en error.

## Archivos que se conectan

| Archivo | Función en el flujo |
|---|---|
| `packages/client/src/components/ReconstructionForm.tsx` | Selector Revolution/Patent, campos XY/XZ, ángulos independientes y validación del formulario. |
| `packages/client/src/core/reconstructionService.ts` | Define el tipo discriminado; serializa Revolution al endpoint existente y Patent como multipart al endpoint de dos imágenes; valida la respuesta 3D. |
| `packages/client/src/App.tsx` | Orquesta el envío y entrega el patrón recibido al visor; no contiene matemática de reconstrucción. |
| `packages/server/src/app.ts` | Registra la ruta específica de patente junto a la ruta de reconstrucción normal. |
| `packages/server/src/routes/patentReconstruction.ts` | Valida archivos, MIME, tamaño y parámetros; crea y limpia temporales; ejecuta Python; valida y guarda una sesión completa. |
| `packages/server/src/types.ts` | Tipado de la solicitud Python para patente: ambas rutas de imagen y plano superior XZ. |
| `packages/server/src/services/pythonRunner.ts` | Ejecuta Python por stdin/stdout con límites; preserva errores estructurados con el rol fallido. |
| `packages/server/src/services/sessionStore.ts` | Persiste la sesión completa en un archivo JSON individual. |
| `python/reconstruction-service/protocol.py` | Despacha la solicitud; extrae los cortes XY y XZ por separado, los combina y llama a la reconstrucción patent. |
| `python/reconstruction-service/pipeline.py` | Reutiliza `process_single_image` para extraer cada gráfica con el plano indicado. |
| `python/reconstruction-service/modules/result_writer.py` | Convierte muestras al contrato de sesión y serializa `pattern3d` y diagnósticos. |
| `python/reconstruction-service/reconstruction/patent.py` | Implementa `AntennaCuts`, alineación e interpolación periódica, ecuación híbrida, cuadrícula, normalización y diagnósticos. |

## Estado actual de la interfaz

El cliente ofrece la selección del método de revolución o híbrido, proveedor
(Taoglas, RF Elements o Sample; Taoglas por defecto), tipo de antena y
polarización. Tipo de antena y polarización están acotados a opciones; una opción
vacía deja el metadato sin especificar. La interfaz visible está en español y
envía al servidor los valores de opción definidos por el contrato de metadatos.

Los ángulos frontales XY/XZ y la resolución angular se pueden ajustar en el
formulario. El panel de ajustes puede ocultarse con el botón de menú y se adapta
a pantallas estrechas. Estos cambios son de interfaz y no modifican la ecuación
ni la generación del patrón híbrido.

### Pruebas relacionadas

- `python/reconstruction-service/tests/test_protocol.py`: despacho de las dos
  imágenes, asignación de roles y errores por vista.
- `python/reconstruction-service/tests/test_patent.py`: ecuaciones, transición,
  invariantes y diagnósticos matemáticos.
- `packages/server/tests/patentReconstructionRoute.test.ts`: multipart,
  forwarding, persistencia, validación, concurrencia y limpieza.
- `packages/server/tests/pythonRunner.test.ts`: errores estructurados de Python.
- `packages/client/tests/ReconstructionForm.test.tsx` y
  `packages/client/tests/reconstructionService.test.ts`: selector, validación,
  serialización y compatibilidad del flujo de una imagen.

## Referencias técnicas

- `docs/theory_patent.md`: convenciones y ecuaciones del algoritmo.
- `docs/data-schema.md`: contrato de sesión y cuadrícula `pattern3d`.
- `docs/superpowers/specs/2026-11-24-patent-dual-image-design.md`: diseño del
  flujo de carga doble.
