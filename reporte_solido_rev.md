# Reporte: meseta en el pico de patrones 3D por revolución

**Fecha:** 9 de diciembre de 2026
**Propósito:** dejar contexto, observaciones y ejemplos reproducibles para la
próxima sesión y para el reporte final del proyecto.

## Resumen del problema

Al visualizar un patrón reconstruido mediante sólido de revolución, el extremo
cercano a `θ = 0°` puede verse como una pequeña cara o zona plana. En RF Elements,
el JSON extraído contiene `0 dB` entre `0°` y `4°`; después la magnitud empieza a
disminuir. Esa meseta se considera una posible causa del aspecto visual, pero
queda por confirmar por qué la extracción produce esos valores y si corresponden
al gráfico original.

También se observó una diferencia de dB en Taoglas: el perfil 2D contiene
`-8.88 dB` en `angleDeg = 0°`, mientras que la malla mostraba `-4.79 dB` en
`θ = 0°`. La reconstrucción normaliza el perfil 3D a un máximo de `0 dB`; por eso
el valor de `pattern3d` no necesariamente coincide con el dB absoluto de
`views[].pattern`. El cursor del cliente se actualizó para mostrar el valor del
perfil 2D original más cercano, manteniendo la geometría basada en el perfil 3D
normalizado.

## Cómo se construye la superficie

Este procedimiento comparte con el sólido de revolución convencional la idea de
repetir un perfil alrededor de un eje, pero no parte de un contorno cartesiano
con coordenadas `(x, y)` que se gira directamente. Los datos disponibles son
muestras polares de dirección (`θ`) y magnitud (dB). Primero, la magnitud se
transforma en un radio normalizado `r` mediante una escala de visualización; luego
`r` y `θ` ubican cada muestra en un corte del espacio. Finalmente, ese corte se
repite alrededor del eje `z` para distintos valores de `φ`, suponiendo simetría
axial:

```text
r = clamp((magnitudeDb - floorDb) / (0 - floorDb), 0, 1) ^ radiusGamma
x = r · sin(θ) · cos(φ)
y = r · sin(θ) · sin(φ)
z = r · cos(θ)
```

Aquí `θ` es el ángulo polar medido desde el eje `z`, `φ` es el ángulo de giro
alrededor de ese eje y `r` es la distancia del punto al origen después de mapear
la magnitud. Por tanto, no se gira cada muestra alrededor de su propia punta:
al variar `φ`, cada muestra describe una circunferencia alrededor del eje `z`.
La construcción produce una superficie de patrón basada en la magnitud, no un
sólido físico obtenido al girar un contorno medido en coordenadas espaciales.

Valores predeterminados del cliente: `floorDb = -40` y `radiusGamma = 1.5`.
La fórmula es una decisión de visualización, no una conversión física de dB a
radio. En la reconstrucción por revolución, el servicio normaliza el máximo del
perfil 3D a `0 dB` para obtener una forma relativa consistente.

### Ejemplo A: meseta de `0 dB` entre `0°` y `5°`

Con `φ = 0°`, todos esos valores dB producen `r = 1`. Los puntos ocupan ángulos
distintos, aunque tengan el mismo radio:

| `θ` | dB | `r` | `x` | `z` |
|---:|---:|---:|---:|---:|
| 0° | 0 | 1.0000 | 0.0000 | 1.0000 |
| 1° | 0 | 1.0000 | 0.0175 | 0.9998 |
| 2° | 0 | 1.0000 | 0.0349 | 0.9994 |
| 3° | 0 | 1.0000 | 0.0523 | 0.9986 |
| 4° | 0 | 1.0000 | 0.0698 | 0.9976 |
| 5° | 0 | 1.0000 | 0.0872 | 0.9962 |

La zona resultante no es exactamente un plano: geométricamente es una tapa
esférica poco profunda. A `4°`, la altura de la tapa respecto al polo es de
aproximadamente `0.00244` radios; por eso puede parecer plana en la vista 3D.

### Ejemplo B: descenso de `0 dB` a `-5 dB`

Si el perfil descendiera `1 dB` por grado (`dB = -θ`), usando los mismos
parámetros de visualización, los radios cambiarían así:

| `θ` | dB | `r` | `x` | `z` |
|---:|---:|---:|---:|---:|
| 0° | 0 | 1.0000 | 0.0000 | 1.0000 |
| 1° | -1 | 0.9627 | 0.0168 | 0.9626 |
| 2° | -2 | 0.9259 | 0.0323 | 0.9254 |
| 3° | -3 | 0.8896 | 0.0466 | 0.8884 |
| 4° | -4 | 0.8538 | 0.0596 | 0.8517 |
| 5° | -5 | 0.8185 | 0.0713 | 0.8154 |

La caída produce una punta más marcada. Sin embargo, cambiar a mano los dB para
obtener este efecto inventaría datos si el gráfico no respalda esa caída.

## Interpretación de las observaciones

- La meseta de RF Elements probablemente explica la tapa visualmente plana. Es
  primero un efecto de los valores del perfil, no evidencia por sí sola de un
  defecto del renderer.
- Cambiar la referencia de `0 dB` a un valor mayor no separa muestras iguales:
  siguen teniendo el mismo radio. El mapeo actual además limita el radio al
  intervalo `[0, 1]`.
- La geometría por revolución supone simetría axial. Un único corte se repite
  alrededor del eje; no aporta mediciones independientes para cada `φ`.
- Si en la malla se observa una faceta literalmente plana y no solo una tapa poco
  profunda, conviene investigar por separado sombreado, normales y triangulación.
- Para Taoglas, la diferencia `-8.88` frente a `-4.79 dB` es compatible con la
  normalización si el máximo del semiperfil usado es aproximadamente `-4.09 dB`:
  `-8.88 - (-4.09) = -4.79`. Debe confirmarse con el JSON concreto.

## Próximos pasos de investigación

1. Comparar en RF Elements los valores JSON de `views[0].pattern` entre `0°` y
   `5°` con el trazo original de la hoja de datos.
2. Trazar cómo el muestreador polar calcula esos ángulos cercanos al centro y
   revisar la calibración radial del fabricante (`db_scale`).
3. Usar la carga de JSON del cliente para variar controladamente el perfil y
   observar cómo cambia la tapa, sin modificar la extracción original.
4. No introducir una pendiente artificial ni una referencia dB por proveedor
   hasta determinar si el JSON contiene valores absolutos o relativos y qué
   información se pierde en la extracción.
5. Si el perfil fuente no tiene meseta pero la malla sí presenta una cara
   geométricamente plana, investigar la construcción de la malla y sus normales
   como un problema independiente.

## Estado de las herramientas del proyecto

- El cliente muestra `θ`, `φ` y el dB del perfil 2D original más cercano en un
  cuadro fijo en la esquina inferior izquierda; el cálculo de la forma sigue
  usando `pattern3d` normalizado.
- El cliente permite cargar un JSON extraído y solicitar su reconstrucción al
  servidor, además de los flujos por imágenes y expresión analítica.
- El panel de ajustes es independiente del zoom de la escena, se puede ocultar
  con el botón de menú y se adapta como panel superpuesto en pantallas estrechas.
- Los controles de entrada están en español; proveedor, tipo de antena y
  polarización se eligen mediante selectores.
- La ruta `POST /api/reconstruction/from-json` está deshabilitada por defecto y
  requiere iniciar el servidor con `ENABLE_JSON_RECONSTRUCTION=true`.
- El commit de interfaz `0f3ee30` agrupa la posición de los perfiles XY/XZ, el
  indicador de muestra estático y el rediseño/adaptación del panel lateral.
