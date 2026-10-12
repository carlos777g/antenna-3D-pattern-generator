# Schema (contrato de datos compartido)

Tipos de TypeScript y un validador en tiempo de ejecución para el contrato de
datos unificado definido en [docs/data-schema.md](../../docs/data-schema.md),
importados por `packages/client` y `packages/server` para evitar que ambos se
desvíen silenciosamente del contrato.

El documento del contrato es la fuente de verdad. Este paquete lo sigue; nunca
define el schema por su cuenta.

## Contenido

- `src/contract.ts` — tipos para el documento de sesión, `views[].pattern` y
  `pattern3d`.
- `src/validatePattern3d.ts` — validación en tiempo de ejecución de un bloque
  `pattern3d`: consistencia de ejes, magnitudes finitas y filas polares
  constantes.

## Uso

```ts
import { validatePattern3d, type Pattern3d } from "schema";
```
