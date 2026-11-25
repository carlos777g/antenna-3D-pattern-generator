# Client (React + Three.js)

Frontend del navegador: formularios de entrada por imagen o JSON extraído,
visualización 3D interactiva de un patrón de radiación reconstruido y exportación.

Consulta el [README.md](../../README.md) raíz para conocer la arquitectura y
[docs/data-schema.md](../../docs/data-schema.md) para el contrato de datos.

## Qué hace este módulo

Consume el bloque `pattern3d` de un documento de sesión —una cuadrícula esférica
de magnitudes en dB con la resolución indicada en sus ejes— y deriva todo lo que
renderiza. No realiza ninguna reconstrucción: ni interpolación, ni inferencia de
simetría ni evaluación analítica. Esas tareas pertenecen a
`python/reconstruction-service`.

## Pipeline de renderizado

```
pattern3d ──► validatePattern3d ──► GeometryBuilder ──► BufferGeometry
                  (schema)         + ColorMapper           │
                                                           ▼
                                              SceneManager (Three.js)
```

| Módulo | Responsabilidad | Puro |
|---|---|---|
| `core/GeometryBuilder.ts` | `pattern3d` → `BufferGeometry` | yes |
| `core/ColorMapper.ts` | magnitudes + `rangeDb` → colour attribute | yes |
| `core/radiusMapping.ts` | dB → normalized radius | yes |
| `core/patternProbe.ts` | Cartesian hit point → nearest original profile sample | yes |
| `core/SceneManager.ts` | renderer, camera, controls lifecycle | no |
| `hooks/useThreeScene.ts` | React ↔ `SceneManager` glue | no |
| `components/*` | UI only, no mathematics | — |

## Mapeo de dB a radio

```
r = clamp((magnitudeDb - floorDb) / (0 - floorDb), 0, 1)
```

`floorDb` tiene un valor predeterminado de -40 dB y el usuario puede ajustarlo.
Se necesita un límite inferior porque los dB no están acotados por debajo: un
nulo a -60 dB colapsaría en el origen y produciría picos degenerados. Como el
contrato transporta magnitudes en lugar de radios, cambiar el límite reconstruye
la geometría localmente, sin una nueva solicitud al servidor.

El color se obtiene de `magnitudeDb` respecto de `rangeDb`, no del radio, por lo
que la escala de color sigue siendo físicamente legible cuando cambia el límite.

## Sistema de coordenadas

La geometría se construye en el sistema físico de la antena (Z-up), exactamente
como lo define el contrato. Three.js usa Y-up, por lo que la conversión se aplica
como una rotación de -90 grados alrededor de X sobre un contenedor `Object3D`,
nunca se incorpora a los datos de los vértices. Así, la exportación de la malla
se mantiene consistente con el contrato y se puede comparar con referencias de
MATLAB y HFSS.

## Exportaciones

- **PNG snapshot** (RF-07): la vista actual del canvas.
- **Mesh JSON** (RF-08): el buffer derivado —posiciones, índices y magnitudes
  en las coordenadas de la antena— para reutilización externa (CP-05, CP-06).
  Es únicamente un formato de salida; ningún servicio lo consume.
- **Cursor probe**: al mover el cursor sobre la superficie se muestran los
  ángulos `theta`/`phi` de la cuadrícula y la magnitud dB de la muestra más
  cercana del perfil 2D original (`views[].pattern`). La malla sigue usando el
  perfil 3D normalizado, por lo que leer el valor de origen no altera su forma.

## Reconstrucción desde JSON

El formulario permite seleccionar un JSON de extracción 2D y enviarlo a
`/api/reconstruction/from-json`. El servidor debe iniciarse con
`ENABLE_JSON_RECONSTRUCTION=true`; esta ruta no está disponible por defecto.

## Reconstrucción desde imágenes

En el formulario de imágenes, selecciona **Revolution** para conservar el flujo
actual de una imagen, o **Patent hybrid** para cargar dos gráficas de la misma
antena: **XY horizontal cut** y **XZ vertical cut**. Los roles se asignan por
los campos etiquetados, no por el nombre del archivo. Proveedor, tipo de antena,
polarización y resolución angular se comparten; los ángulos frontales XY y XZ
son independientes y empiezan en `0°` (rango permitido: `[0, 360)`).

Patent envía ambos archivos al endpoint `POST /api/reconstruction/patent` y
devuelve una sola sesión 3D. La ruta de dos imágenes está habilitada junto con
el servidor normal; no requiere activar `ENABLE_JSON_RECONSTRUCTION`. El flujo
JSON preparado sigue separado y conserva su configuración opcional.

## Desarrollo

```bash
pnpm install          # from the repository root
pnpm --filter client dev
pnpm --filter client test
pnpm --filter client build
```

Durante el desarrollo, Vite reenvía `/api` a `http://localhost:3001`. Inicia
el servidor Node en otra terminal con `pnpm --filter server dev` antes de enviar
una imagen desde el formulario.
