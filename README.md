# pybricks-direct

Direct-mode control and live telemetry for LEGO Pybricks hubs in TypeScript.

`pybricks-direct` pairs an on-hub MicroPython runtime ([`runtime/runtime.py`](runtime/runtime.py)) with a TypeScript Web Bluetooth host SDK (`src/`) so you can connect to LEGO hubs running [Pybricks](https://pybricks.com/) firmware, control motors, and stream live sensor telemetry directly from TypeScript/JavaScript without writing Python.

## Usage (`bun link`)

This library is not published to npm and exports TypeScript source directly (`./src/index.ts`) with no build output (`dist/`). To use it in another Bun project:

1. Clone this repository and register the global link:
   ```bash
   bun install
   bun link
   ```
2. In your consuming Bun project, link the package:
   ```bash
   bun link pybricks-direct
   ```
3. Import from `pybricks-direct`:
   ```ts
   import { Hub } from "pybricks-direct"
   ```

## Project Structure

- [`runtime/runtime.py`](runtime/runtime.py) — On-hub MicroPython control runtime uploaded to Pybricks hubs
- [`runtime/build.ts`](runtime/build.ts) — Cross-compiles `runtime.py` via `@pybricks/mpy-cross-v6` into [`src/generated/runtime.ts`](src/generated/runtime.ts)
- [`src/transport`](src/transport) — Low-level transport abstractions
- [`src/ble`](src/ble) — Web Bluetooth connection and runtime flashing
- [`src/protocol`](src/protocol) — Binary command and telemetry codec shared with `runtime.py`
- [`src/devices`](src/devices) — High-level `Hub`, motor, sensor, and simulated hub APIs
- [`src/persistence`](src/persistence) — Hub persistence helpers

## Development

```bash
bun install
bun run runtime:build   # Recompile runtime/runtime.py -> src/generated/runtime.ts
bun run typecheck       # Type-check with tsc
bun run test            # Run unit tests with Vitest
bun run format          # Format TypeScript files with Prettier
bun run format:check    # Check Prettier formatting
bun run ci              # Run all checks
```
