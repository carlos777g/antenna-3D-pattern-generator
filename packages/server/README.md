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

Consulta el [README.md](../../README.md) raíz para conocer la arquitectura y las
convenciones de todo el repositorio.

## Relación con el contrato 3D

The server validates and forwards the `pattern3d` block; it does not calculate
geometry or reconstruction mathematics. Validation uses the shared validator
from `packages/schema`, so the server and client reject the same malformed
payloads for the same reasons.
