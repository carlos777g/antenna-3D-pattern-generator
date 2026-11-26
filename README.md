# Reconstrucción del patrón de radiación 3D de antenas

Aplicación web interactiva basada en el navegador que reconstruye patrones de
radiación 3D de antenas a partir de datos 2D parciales (cortes de los planos E/H
obtenidos de imágenes de hojas de datos) o expresiones analíticas sobre ángulos
esféricos (`theta`, `phi`). El cliente no requiere instalación ni licencias.

## Tabla de contenidos

- [Motivation](#motivation)
- [Scope](#scope)
- [System Architecture](#system-architecture)
- [Tech Stack Rationale](#tech-stack-rationale)
- [Repository Structure](#repository-structure)
- [Unified Data Contract](#unified-data-contract)
- [Analytical Input and Angular Convention](#analytical-input-and-angular-convention)
- [Functional Requirements](#functional-requirements)
- [Non-Functional Requirements](#non-functional-requirements)
- [Security Considerations](#security-considerations)
- [Concurrency and Storage Model](#concurrency-and-storage-model)
- [Test Plan Overview](#test-plan-overview)
- [Implementation Roadmap](#implementation-roadmap)
- [Documentation Map](#documentation-map)

## Motivación

Los fabricantes de antenas suelen publicar únicamente cortes 2D del patrón de
radiación (E-plane, H-plane) en hojas de datos PDF, o descripciones analíticas
parciales, en lugar de modelos numéricos 3D completos. Este proyecto reconstruye
un patrón de radiación 3D aproximado a partir de esa información parcial mediante
dos métodos seleccionables:

- **Revolution solid** (`revolution`): supone simetría axial a partir de un único
  corte 2D.
- **Two-view interpolation** (`patent`), basado en el método descrito en la
  patente US7535425B2: combina dos cortes 2D ortogonales para reducir la
  suposición de simetría.

La malla reconstruida se renderiza interactivamente en el navegador (WebGL) y se
puede validar frente a datos de referencia externos (MATLAB, HFSS) mediante
métricas geométricas cuantitativas (MSE, desviación angular del lóbulo principal).

## Alcance

**Incluido:** reconstrucción de una sola fuente (un conjunto de imágenes O una
expresión analítica por ejecución), visualización 3D interactiva, exportación de
capturas PNG, exportación de la malla en JSON y validación interna contra mallas
de referencia.

**Fuera de alcance (en esta iteración):** fusión de varias fuentes (combinar una
imagen Y una expresión analítica en la misma reconstrucción), edición colaborativa
en tiempo real y cuentas/autenticación de usuarios más allá del aislamiento
básico de datos multi-tenant.

**Nota sobre «una sola fuente por ejecución»:** una ejecución usa exactamente un *type* de fuente
(`image` or `analytic`), not necessarily a single file. The `revolution` method
consumes one view; the `patent` method consumes two views (e.g., XY and XZ
planes) of the same source type in a single run.

## Arquitectura del sistema

```
Browser (React + Three.js)
        |
        v
Node.js REST API (Express)  --- validates input, orchestrates flow, persists JSON
        |
        v  (bounded child process, JSON stdin/stdout)
Python reconstruction CLI  --- image processing and reconstruction mathematics
```

### Flujo de solicitudes

1. Client submits input (PNG image(s) or analytic expression) plus metadata
   (`provider`, `antennaType`, `polarization`, `plane`, `reconstructionMethod`).
2. Node API validates structure, file type/size, and metadata consistency.
3. Node API stores the upload in a temporary per-request directory.
4. Node API invokes Python with one JSON request over stdin.
5. Python CLI performs image feature extraction (image source) or
   sandboxed expression evaluation (analytic source), producing angular
   pattern pairs (`angleDeg`, `magnitudeDb`).
6. Python applies the selected reconstruction method and returns a `pattern3d`
   spherical grid over stdout; it does not emit renderer vertices.
7. Node validates and persists the result as `data/sessions/{uuid}.json`.
8. Node returns the session document to the client.
9. Client converts `pattern3d` into a mesh via Three.js (WebGL), supporting rotation, zoom,
   and perspective changes.
10. Client can export the current view as PNG or the mesh as JSON.
11. For validation runs, a separate comparison pipeline computes MSE and
    angular deviation against a reference mesh (see
    [Test Plan Overview](#test-plan-overview)).

### División de responsabilidades

| Concern | Owner |
|---|---|
| Input schema validation, file type/size checks | Node API |
| Session persistence, REST contract with the client | Node API |
| PNG parsing / polar pattern extraction | Python service |
| Analytic expression parsing and evaluation | Python service |
| Interpolation and `pattern3d` generation | Python service |
| Directivity / efficiency computation | Python service |
| Comparison metrics (MSE, angular deviation) | Python service |
| 3D rendering, camera controls | React client (Three.js) |
| PNG snapshot / mesh JSON export | React client |

## Analytical Input and Angular Convention

The analytical mode accepts one expression `f(theta, phi)` at a time; it cannot
be combined with a PNG input. The user can select `field`, `power`, or `dB`, set
the angular sample counts, choose a dynamic range, and enable linear radius
scaling. The client sends the request to `POST /api/pattern/analytical`.

The Python service validates the expression against a restricted AST language,
samples and normalizes it, and returns radii plus normalized power levels. It
does not execute user code. The React/Three.js client validates and renders the
response; it does not evaluate the expression or normalize pattern data. This
endpoint response is a renderer input, not a stored session document or a
`pattern3d` reconstruction.

Angles are in radians and follow the physical antenna frame:

- `theta` is the polar angle measured from `+z`, in `[0, PI]`.
- `phi` is the azimuth measured from `+x` toward `+y`, in `[0, 2*PI)`; the
  `2*PI` seam sample is omitted.
- Spherical-to-Cartesian positions are
  `x = r*sin(theta)*cos(phi)`, `y = r*sin(theta)*sin(phi)`, and
  `z = r*cos(theta)`.

The theta grid includes both poles. The response carries the pole radii
separately and contains only interior theta rings in its row-major `radii` and
`level_db` arrays. The geometry builder adds one vertex per pole and closes the
azimuthal seam through triangle indices without duplicating vertices. Request
and response fields and limits are documented in [`docs/data-schema.md`](docs/data-schema.md).

## Justificación del stack tecnológico

| Capa | Elección | Justificación |
|---|---|---|
| 3D rendering | Three.js (WebGL) | Renderizado acelerado por GPU que mantiene la interactividad en mallas esféricas medianas sin una GPU dedicada. Ofrece control de bajo nivel sobre `BufferGeometry` y shaders personalizados para mapear magnitudes a colores. |
| UI framework | React + TypeScript | Arquitectura basada en componentes que se integra con el ciclo de renderizado de Three.js y mantiene desacoplados los módulos de entrada, visualización y exportación (RNF-06). TypeScript es obligatorio para evitar desviaciones del contrato. |
| API layer | Node.js + Express + TypeScript | Capa de orquestación ligera: valida entradas, persiste sesiones y mantiene el contrato REST con el cliente. Deliberadamente no realiza cálculos numéricos. |
| Numerical/image processing | Python CLI + NumPy/SciPy/OpenCV | Expresividad matemática y bibliotecas científicas maduras para extracción y reconstrucción. Node lo invoca con un protocolo JSON por stdin/stdout, sin duplicar la matemática. |
| Storage | Independent JSON files on disk | Se ajusta al alcance actual, sin necesidades de consulta más allá de recuperar por session id. El schema puede migrarse a un almacén NoSQL si crecen las necesidades. |
| Package manager | pnpm (workspaces) | Un único gestor para `client` y `server`; este repositorio no usa lockfiles de npm/yarn. |
| Containerization | Docker per module + root `docker-compose.yml` | Aísla las dependencias de ejecución de cada módulo y evita diferencias entre plataformas. Un `Dockerfile` construye una sola imagen; `docker-compose.yml` coordina `client`, `server` y `reconstruction-service`. |

### Alternativas descartadas

- **Matplotlib / Plotly** for the 3D view: both are viable for static or
  moderately interactive 3D plots, but neither gives direct control over mesh
  geometry and shading needed for magnitude-driven coloring at interactive
  frame rates; Three.js is used as a rendering engine, not a charting library.
- **C++ / Rust** for the backend: no requirement for massive concurrency or a
  high-throughput multi-tenant service exists at this scope; the added
  build/deployment complexity is not justified by the marginal performance
  gain over NumPy/SciPy-backed Python for this workload.

## Estructura del repositorio

Monorepo managed with **pnpm workspaces** for the JavaScript packages, plus an
independent Python service with its own environment. Each runnable module
(`client`, `server`, `reconstruction-service`) has its own `Dockerfile`; a
root `docker-compose.yml` orchestrates all three together. This isolates each
module's runtime and avoids cross-platform dependency issues, at the cost of
requiring Docker (or the module's native toolchain) for local development.

```
/
├── README.md                    # this file — project-level overview
├── AGENTS.md                    # repo-wide conventions for coding agents
├── pnpm-workspace.yaml          # packages: ["packages/*"]
├── package.json
├── docker-compose.yml           # orchestrates client, server, python service
├── packages/
│   ├── client/                  # React + Three.js frontend
│   │   ├── Dockerfile
│   │   ├── README.md
│   │   └── AGENTS.md
│   ├── server/                  # Node.js + Express REST API
│   │   ├── Dockerfile
│   │   ├── README.md
│   │   └── AGENTS.md
│   └── schema/                  # (optional) shared data-contract types,
│                                 # imported by both client and server
├── python/
│   └── reconstruction-service/  # FastAPI microservice
│       ├── Dockerfile
│       ├── README.md
│       └── AGENTS.md
├── docs/
│   ├── data-schema.md           # unified JSON contract, versioned
│   ├── theory.md                 # theoretical foundation of reconstruction
│   │                              # methods, including interpretation notes
│   │                              # for patent US7535425B2 (no reference
│   │                              # implementation exists for that method)
│   └── validation-plan.md        # CP-01..CP-07 detail, reference datasets
└── data/                         # gitignored runtime storage
    └── sessions/{uuid}.json      # one file per session, no shared index file
```

A single `Dockerfile` builds a single image; it cannot run multiple services.
Multi-container orchestration is the responsibility of `docker-compose.yml`,
not any individual module's `Dockerfile`.

`packages/schema` is a recommended addition, not yet mandatory: without a
shared package, `client` and `server` can silently drift from the JSON
contract in `docs/data-schema.md` with nothing catching it at build time.

## Contrato de datos unificado

Toda entrada aceptada (basada en imágenes o analítica) se normaliza a esta forma
antes de persistirse. Los nombres de los campos están en inglés para respetar la
convención lingüística del proyecto para el código y la documentación técnica.

```json
{
  "schemaVersion": 1,
  "sourceType": "image | analytic",
  "plane": "XY | XZ | YZ",
  "metadata": {
    "provider": "string | null",
    "antennaType": "string | null",
    "polarization": "string | null"
  },
  "reconstructionMethod": "revolution | patent",
  "views": [
    {
      "plane": "XY | XZ | YZ",
      "pattern": [
        { "angleDeg": 0, "magnitudeDb": -3.2 }
      ]
    }
  ],
  "pattern3d": {
    "thetaDeg": { "start": 0, "stop": 180, "stepDeg": 1, "count": 181 },
    "phiDeg":   { "start": 0, "stop": 359, "stepDeg": 1, "count": 360 },
    "magnitudeDb": [0.0, -0.1, "... 65160 values ..."],
    "rangeDb": { "min": -38.4, "max": 0.0 },
    "symmetryAssumption": "axial | none"
  },
  "computed": {
    "directivityDb": null,
    "efficiency": null
  }
}
```

Notas:

- `views` contiene una entrada para `revolution` y dos para `patent`.
- `pattern3d` contiene la cuadrícula 3D reconstruida y no aparece hasta ejecutar
  la reconstrucción. Sus reglas completas están en `docs/data-schema.md`.
- `schemaVersion` es `1`. Un consumidor que lea una versión desconocida rechaza
  el payload en lugar de adivinar su estructura.
- `views[].pattern` covers a full revolution at the configurable Python
  resolution selected in the form (`1.0°`, `0.5°` or `0.2°`, default `1.0°`);
  each sample carries its actual `angleDeg`. The reconstructed `pattern3d` uses
  that same step: respectively 181×360, 361×720, or 901×1800.
- Finer grids increase extraction and rendering cost. At `0.2°`, the response
  contains 1,621,800 magnitudes. Under `revolution`, extra phi columns refine
  axial mesh tessellation but do not add azimuthal measurement information.
- `computed.directivityDb` and `computed.efficiency` are populated only when
  `metadata.antennaType` is in a supported list AND a reference gain value is
  present; the exact trigger rule is defined in `docs/data-schema.md`, not
  left implicit.
- This document is the source of truth for the schema; any change here must
  be reflected in both `packages/server` and `python/reconstruction-service`.

## Requisitos funcionales

| ID | Description | Priority |
|---|---|---|
| RF-01 | Load a pattern from a PNG image (datasheet) | High |
| RF-02 | Enter a pattern via an analytic expression over (theta, phi) | High |
| RF-03 | Select metadata: antenna type, provider (if image), plane | High |
| RF-04 | Select reconstruction method: revolution solid or patent US7535425B2 | High |
| RF-05 | Reconstruct 3D: generate a spherical mesh with per-point magnitude | High |
| RF-06 | Interactive 3D visualization: rotation, zoom, perspective change (WebGL) | High |
| RF-07 | Export a static PNG snapshot of the 3D pattern | Medium |
| RF-08 | Export mesh data as JSON (coordinates + magnitude) | Medium |

## Requisitos no funcionales

| ID | Description | Priority |
|---|---|---|
| RNF-01 | Usability: intuitive interface, no prior training in computational graphics required | High |
| RNF-02 | Performance: 3D reconstruction completes in <= 10 seconds | High |
| RNF-03 | Performance: fluid interaction via GPU acceleration | High |
| RNF-04 | Compatibility: Chrome, Firefox, Edge (WebGL) | High |
| RNF-05 | Accessibility: WCAG/POUR compliance (semantic HTML, multiple input devices, assistive tech) | High |
| RNF-06 | Modularity: decoupled input, processing, reconstruction, and visualization components | Medium |
| RNF-07 | Persistence: session data storage for internal validation, safe under concurrent multi-user access | Medium |
| RNF-08 | Portability: runs in-browser without per-platform installation or configuration | Medium |
| RNF-09 | Security: analytic expression evaluation must be sandboxed; no arbitrary code execution path is exposed to user input | High |

RNF-09 no estaba explícito en los requisitos originales y se añade porque RF-02
(expresiones analíticas enviadas por el usuario) supone un riesgo directo de
ejecución de código si se implementa de forma ingenua; consulta
[Consideraciones de seguridad](#consideraciones-de-seguridad).

## Consideraciones de seguridad

Las expresiones analíticas enviadas por el usuario (RF-02) nunca deben evaluarse
con `eval()`, `new Function()`, Python `eval`/`exec`/`compile`, ni con un
intérprete matemático general sobre la cadena del usuario. Python analiza el
texto con `ast.parse` y evalúa a mano únicamente nodos permitidos, con las
variables `theta`, `phi`, `pi`, `e` y las funciones `sin`, `cos`, `tan`, `asin`,
`acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh`, `exp`, `log`, `log10`, `sqrt`,
`abs`, `min`, `max`, `sign`, `floor`, `ceil`, `sinc` y `deg2rad`. Se limitan la
profundidad y el número de nodos; no existe acceso al runtime, al sistema de
archivos ni a la red. Esta es una restricción obligatoria de
`python/reconstruction-service`, no un detalle que pueda decidirse ad hoc.

Los archivos PNG subidos deben validarse por su tipo real (no solo por la
extensión), limitarse en tamaño (según la restricción de entrada de 350x350 px) y
procesarse sin ejecutar contenido incrustado.

## Modelo de concurrencia y almacenamiento

La aplicación es multi-usuario. Los datos de sesión se almacenan como **archivos
JSON independientes, uno por sesión, nombrados con un UUID generado**
(`data/sessions/{uuid}.json`). Deliberadamente no existe un archivo de índice
compartido y mutable (por ejemplo, un único
`sessions.json` that every request appends to): concurrent writes to a shared
file are a race condition that plain file I/O in Node does not protect
against. Any "list sessions" capability is implemented by reading the
directory listing, not by maintaining a shared index.

Esto mantiene viable el enfoque basado en archivos bajo acceso concurrente sin
introducir una base de datos. Si las consultas crecen más allá de
retrieval-by-id and directory listing (e.g., filtering by antenna type across
sessions), that is the trigger to migrate to the planned NoSQL store — not
before.

## Resumen del plan de pruebas

Los datos de referencia (MATLAB, HFSS) se utilizan únicamente como referencia
geométrica externa, no para replicar el método de reconstrucción.

| ID | Description | Input | Expected Result |
|---|---|---|---|
| CP-01 | Analytic expression validation | User-defined function | Accepted, or a controlled syntax error |
| CP-02 | Input image validation | 2D pattern PNG | Accepted and processable; extracted (angle, magnitude) pairs, or a controlled error if no clear polar pattern is detected |
| CP-03 | Internal JSON generation | Valid image or expression | JSON with required fields: angular array, metadata, hierarchical structure |
| CP-04 | 3D mesh reconstruction | JSON with angular pattern | Continuous 3D mesh, free of unjustified discontinuities, gaps, or deformation |
| CP-05 | Mesh export | Reconstructed mesh | Exported JSON with spatial coordinates + magnitude, reusable externally |
| CP-06 | External reconstruction from JSON | Exported JSON | Correct visualization in external tools (Python, 3D viewers) |
| CP-07 | Comparison against reference pattern | System mesh + reference mesh | Quantitative metrics: MSE, main-lobe angular deviation |

Las fuentes completas de datos de prueba y los umbrales de aprobación/fallo se definen en
`docs/validation-plan.md`, not in this file.

## Hoja de ruta de implementación

Development proceeds module by module. Each module gets its own README.md
and AGENTS.md once work on it begins.

1. **Python image processing module** (`python/reconstruction-service`,
   image path): PNG ingestion, polar pattern extraction, output as the
   unified `views[].pattern` shape.
2. **3D reconstruction algorithms** (`python/reconstruction-service`,
   reconstruction path): `revolution` and `patent` methods, uniform
   spherical mesh generation, analytic expression sandboxed evaluation.
3. **Node API** (`packages/server`): input validation, session persistence,
   orchestration of calls to the Python service, REST contract for the
   client.
4. **Frontend** (`packages/client`): input forms, Three.js visualization,
   PNG/JSON export.
5. **Validation module**: comparison pipeline (MSE, angular deviation)
   against reference datasets.

## Mapa de documentación

- **Root `README.md`** (this file): project-level architecture, data
  contract, and cross-module decisions. Changes here require review, since
  every module depends on it.
- **Root `AGENTS.md`**: repo-wide conventions for coding agents (coding
  standards, workspace commands, how modules are expected to interact).
- **Per-module `README.md`**: scope, setup, and usage specific to that
  module (e.g., `python/reconstruction-service/README.md` documents the
  image-processing pipeline in isolation).
- **Per-module `AGENTS.md`**: module-specific conventions coding agents should
  follow when working inside that package; these are additive to, and must
  not contradict, the root `AGENTS.md`.
