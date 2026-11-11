# Server (Node.js + Express)

This package exposes the public REST API. It validates multipart reconstruction
requests, invokes the Python CLI through a bounded child process, persists one
session JSON file per UUID, and returns the validated result to the client.

## Development

Install dependencies from the repository root with `pnpm install`, then run:

```bash
pnpm --filter server test
pnpm --filter server typecheck
pnpm --filter server dev
```

The application factory is `src/app.ts`; it does not start a listener during
tests. A production entry point should provide explicit values for:

- `pythonExecutable` and `pythonEntryPoint`;
- `pythonWorkingDirectory` (the reconstruction-service directory);
- `sessionsDirectory` (`data/sessions`); and
- `temporaryDirectory` for per-request uploads.

The public endpoints are `POST /api/reconstruction` and
`GET /api/sessions/:id`.

For manual reconstruction experiments without image extraction, an opt-in
endpoint accepts the extracted 2D session JSON directly:

```bash
ENABLE_JSON_RECONSTRUCTION=true pnpm --filter server dev
curl -X POST http://localhost:3001/api/reconstruction/from-json \
  -H 'Content-Type: application/json' \
  --data-binary @python/reconstruction-service/output/json/taoglas-1.json
```

The request body is the schema-version-1 extraction document: one vertical
`views[]` entry with uniformly spaced `{ "angleDeg", "magnitudeDb" }` samples.
An optional top-level `angularStepDeg` selects `1`, `0.5`, or `0.2`; it defaults
to `1`. The route is not mounted unless `ENABLE_JSON_RECONSTRUCTION=true`, and
the client UI does not call it.

Consulta el [README.md](../../README.md) raíz para conocer la arquitectura y las
convenciones de todo el repositorio.

## Relación con el contrato 3D

The server validates and forwards the `pattern3d` block; it does not calculate
geometry or reconstruction mathematics. Validation uses the shared validator
from `packages/schema`, so the server and client reject the same malformed
payloads for the same reasons.
