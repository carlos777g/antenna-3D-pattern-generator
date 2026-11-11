# AGENTS.md

Repository-wide instructions for coding agents. Module-specific
instructions live in each module's own `AGENTS.md`
(`packages/client/AGENTS.md`, `packages/server/AGENTS.md`,
`python/reconstruction-service/AGENTS.md`) and are additive to this
file — they must not contradict it.

## Project

Browser-based application that reconstructs 3D antenna radiation
patterns from partial 2D data (image datasheet cuts or analytic
expressions). Full architecture, requirements, and rationale are in
[README.md](./README.md) — read it before making structural changes.
This file only covers conventions Claude Code must follow while writing
code in this repository.

## Repository layout

```
packages/client/                 React + Three.js frontend
packages/server/                 Node.js + Express REST API
packages/schema/                 (optional) shared data-contract types
python/reconstruction-service/   Python extraction/reconstruction CLI
docs/                            data-schema.md, theory.md, validation-plan.md
data/sessions/{uuid}.json        runtime session storage, gitignored
```

## Hard constraints

- **Variable names**: use English for variable names throughout the repository.
- **TypeScript**: `packages/client` and `packages/server` are
  TypeScript, not JavaScript. This is required for `packages/schema`
  (the shared data-contract types) to actually prevent drift between
  the two — an untyped consumer defeats the point of a shared types
  package. Use strict mode (`"strict": true` in `tsconfig.json`) in
  both packages.
- **Package manager**: pnpm only, for every JavaScript package. Never
  generate `package-lock.json` or `yarn.lock`, and never invoke `npm`
  or `yarn` commands.
- **Containers**: each module owns exactly one `Dockerfile`. Multi-service
  orchestration only happens through the root `docker-compose.yml`.
  Never combine multiple services into a single Dockerfile.
- **Analytic expression evaluation**: user-submitted expressions over
  `theta`/`phi` must never be evaluated with `eval`, `exec`, or
  `new Function` against raw input, in either Node or Python. Use a
  sandboxed expression parser with an explicit function allow-list
  (`sin`, `cos`, `exp`, `pow`, `abs`) and no access to the runtime,
  filesystem, or network. This applies even in prototypes or
  throwaway scripts.
- **Session storage**: one JSON file per session at
  `data/sessions/{uuid}.json`. Never introduce a shared, append-only
  index file — the system is multi-user, and a shared mutable file is
  a race condition. Listing sessions is done by reading the directory.
- **Data contract**: `docs/data-schema.md` is the source of truth for
  the unified JSON shape (camelCase field names and supported configurable
  angular steps for views and `pattern3d`). A schema change is made there first,
  then propagated to `packages/server` and `python/reconstruction-service`.

## Testing

Every module requires an automated test suite before it is considered
complete. Ad-hoc scripts that print output for manual inspection are
useful during development but do not substitute for tests — if a
module has no `tests/` directory with real assertions, it is not done,
regardless of how much manual verification has happened.

## Commands

- `pnpm install` — install all workspace dependencies.
- `pnpm --filter schema test && pnpm --filter schema typecheck` — verify the shared contract.
- `pnpm --filter server test && pnpm --filter server typecheck` — verify the Node API.
- `pnpm --filter server dev` — start the Node API on port 3001.
- `pnpm --filter client test && pnpm --filter client lint && pnpm --filter client typecheck` — verify the frontend.
- `pnpm --filter client dev` — start the Vite frontend.
- `python -m pytest python/reconstruction-service/tests -q` — verify the Python service.

## Current phase

Per the [Implementation Roadmap](./README.md#implementation-roadmap) in
the root README, the project is in Phase 2: the Python extraction pipeline
and axial revolution path are connected to the Node API and React/Three.js
frontend. The two-view interpolation method and analytic expression path are
still future work.
