# Space model platform

Monorepo (pnpm workspaces, TypeScript strict, Vitest, Biome, Node 22 LTS).
Packages: `core`, `storage` (assembly domain), `cli`. More follow per the roadmap.

## Ground rules

1. `docs/spec.md` is the source of truth. When a decision changes, update the spec in the same change.
2. `core` never imports from a domain package (`storage`, later `architecture`). Dependencies point towards `core` only.
3. Commands are the only way to change a model. No other code path mutates model state.
4. Behaviours are pure and deterministic: same inputs, same outputs, no clocks, randomness or I/O.
5. Every change comes with tests.
6. Ask before choosing anything the spec does not cover. Do not decide silently; record the answer in the spec.
7. `docs/external-reference/` holds other systems' specs (e.g. OFML) for study only. It never describes this system and is never a source of requirements.

## Commands

- `pnpm test` runs unit tests in all packages.
- `pnpm test:story` runs the end-to-end story tests (the phase 1 exit criterion).
- `pnpm sm <command>` runs the CLI (`new`, `apply`, `get`, `history`); see the spec.
- `pnpm typecheck`, `pnpm lint`, `pnpm format`.
