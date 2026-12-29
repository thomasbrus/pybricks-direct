# pybricks-direct

Direct-mode control and live telemetry for LEGO Pybricks hubs in TypeScript.

This library pairs an on-hub MicroPython runtime ([`runtime/program.py`](runtime/program.py)) with a TypeScript Web Bluetooth host SDK (`src/`) so you can connect to LEGO hubs running [Pybricks](https://pybricks.com/) firmware, control motors, and stream live sensor telemetry directly from TypeScript/JavaScript without writing Python.

## Motivation

[Pybricks](https://pybricks.com/) is built for running Python scripts on the hub. Libraries like [`node-poweredup`](https://nathankellenicki.github.io/node-poweredup/) let you control hubs live on the default LEGO firmware without flashing, but you're limited to what LEGO's firmware supports.

With `pybricks-direct` you can control your hubs live from TypeScript over Web Bluetooth:

- **Works with SPIKE Prime & Robot Inventor hubs:** One API across City, Technic, Move, SPIKE Prime, Robot Inventor, and Essential hubs (`node-poweredup` can't connect to SPIKE Prime or Robot Inventor!).
- **Better motor control:** Smooth target tracking (`trackTarget`), stall detection (`runUntilStalled`), and consistent positioning (`runTarget`, `runAngle`) powered by Pybricks.
- **Single-snapshot telemetry:** Subscribe to a single hub snapshot with all motors, sensors, battery, and ready-to-use pitch, roll, and heading (works great with React's `useSyncExternalStore`).
- **Built for web apps:** TypeScript-first Web Bluetooth library with a built-in simulated hub for developing and testing without hardware.

## Installation

Install directly from GitHub in any Bun project (exports TypeScript source from `./src/index.ts`):

```bash
bun add github:thomasbrus/pybricks-direct
```

Pull newer commits with:

```bash
bun update pybricks-direct
```

## Usage

### Connect over Web Bluetooth

`connectHub` opens the browser's Bluetooth picker, uploads the runtime to the hub if needed, and starts streaming telemetry:

```ts
import { connectHub, webBluetoothTransport } from "pybricks-direct";

// Must be called from a user gesture (e.g. a button click)
const hub = await connectHub({
  transport: webBluetoothTransport(),
  fastStart: true, // Reuse the on-hub runtime when the hash already matches
  onFlashProgress: ({ phase, percent }) => {
    console.log(`${phase}: ${percent}%`);
  },
});

console.log(`Connected to ${hub.snapshot.name}`);
console.log(`Battery: ${hub.battery.percentage}% (${hub.battery.voltageMv} mV)`);
console.log(`IMU: pitch=${hub.imu.pitch}° roll=${hub.imu.roll}° heading=${hub.imu.heading}°`);
```

### Control motors, status light, display, and speaker

Continuous commands (`run`, `dc`, `trackTarget`, `light.on`, `display.image`) coalesce automatically so rapid updates from sliders or gamepads don't back up over BLE. Positioning and audio commands (`runAngle`, `runTarget`, `runUntilStalled`, `stop`, `speaker.beep`, `speaker.playNotes`) return a `Promise` that resolves when the action finishes:

```ts
// Set the hub status light (HSV: h 0-360, s 0-100, v 0-100)
hub.light.on({ h: 200, s: 100, v: 100 });

// Render on the 5x5 LED matrix (SPIKE Prime / Robot Inventor hubs)
hub.display.image([
  [0, 100, 0, 100, 0],
  [0, 0, 0, 0, 0],
  [100, 0, 0, 0, 100],
  [0, 100, 100, 100, 0],
  [0, 0, 0, 0, 0],
]);
hub.display.pixel(0, 0, 50);

// Play non-blocking tones or Pybricks-style notes on the hub speaker
hub.speaker.setVolume(80);
await hub.speaker.beep(660, 120);
await hub.speaker.playNotes(["C5/8", "E5/8", "G5/4"], 140);

const motor = hub.motor("A");

// Home against a physical stop (40% duty limit) and zero the encoder
await motor.runUntilStalled(-300, "coast", 40);
await motor.resetAngle(0);

// Run to a relative or absolute angle and wait for completion
await motor.runAngle(600, 360, "hold");
await motor.runTarget(600, 90, "hold");

// Continuous control (for sliders, joysticks, or drive loops)
motor.run(400); // Constant speed (deg/s)
motor.dc(50); // Raw duty cycle (-100 to 100%)
motor.trackTarget(45); // Smoothly track a moving target angle

await motor.stop("brake");
hub.display.off();
hub.light.off();
```

### Subscribe to live telemetry

`hub.subscribe` fires with a new `HubSnapshot` whenever motor states, sensor readings, battery, IMU, or connected ports change (works directly with React's `useSyncExternalStore`):

```ts
const unsubscribe = hub.subscribe((snapshot) => {
  if (snapshot.connectionState === "disconnected") {
    console.log("Hub disconnected");
    return;
  }

  const motorA = snapshot.motors.A;
  if (motorA) {
    console.log(`Port A: ${motorA.angle}° @ ${motorA.speed} deg/s (load ${motorA.load})`);
  }

  const force = snapshot.forceSensors.F;
  if (force?.pressed) {
    console.log(`Force sensor: ${force.forceN} N`);
  }

  const ultrasonic = snapshot.ultrasonicSensors.E;
  if (ultrasonic) {
    console.log(`Distance: ${ultrasonic.distanceMm} mm`);
  }

  const color = snapshot.colorSensors.D;
  if (color) {
    console.log(`Color: ${color.colorName} (reflection ${color.reflection}%)`);
  }
});
```

### Stopping and disconnecting

```ts
// Stop or restart the on-hub runtime while keeping the BLE connection open
await hub.stopProgram();
await hub.startProgram();

// Stop the runtime and disconnect BLE (or call hub.shutdown() to power off the hub)
unsubscribe();
await hub.disconnect();
```

### Simulate a hub without hardware

Use `createSimulatedTransport` to run the same `Hub` API against an in-memory hub for demos, UI work, and tests:

```ts
import { DEVICE_TYPE, connectHub, createSimulatedTransport } from "pybricks-direct";

const transport = createSimulatedTransport({
  name: "Demo Technic Hub",
  devices: [
    DEVICE_TYPE.MOTOR,
    DEVICE_TYPE.COLOR_DISTANCE_SENSOR,
    DEVICE_TYPE.MOTOR,
    DEVICE_TYPE.COLOR_SENSOR,
    DEVICE_TYPE.ULTRASONIC_SENSOR,
    DEVICE_TYPE.FORCE_SENSOR,
  ],
});

const hub = await connectHub({ transport, fastStart: true });
await hub.motor("A").runAngle(500, 180);
await hub.disconnect();
```

### Persist motor angles across reboots

Pybricks resets motor angles to `[-180°, 179°]` on reboot. If you need multi-turn positions to survive a reboot, `attachAnglePersistence` saves angles and restores them on reconnect as long as the motor hasn't moved beyond `toleranceDeg`:

```ts
import { attachAnglePersistence, createLocalStorageAngleStore } from "pybricks-direct";

const persistence = attachAnglePersistence(hub, {
  store: createLocalStorageAngleStore(),
  toleranceDeg: 5,
});

const restore = await persistence.ready;
console.log("Angle restore status:", restore.status, restore.restoredPorts);

// Later, when disconnecting:
await persistence.saveNow();
persistence.dispose();
```

---

## Development

### Project Structure

- [`runtime/program.py`](runtime/program.py) — On-hub MicroPython control runtime uploaded to Pybricks hubs
- [`runtime/build.ts`](runtime/build.ts) — Cross-compiles `program.py` via `@pybricks/mpy-cross-v6` into [`src/generated/runtime.ts`](src/generated/runtime.ts)
- [`src/transport`](src/transport) — Low-level transport abstractions
- [`src/ble`](src/ble) — Web Bluetooth connection and runtime flashing
- [`src/protocol`](src/protocol) — Binary command and telemetry codec shared with `program.py`
- [`src/devices`](src/devices) — High-level `Hub`, motor, sensor, and simulated hub APIs
- [`src/persistence`](src/persistence) — Hub persistence helpers

### Scripts

```bash
bun install
bun run runtime:build   # Recompile runtime/program.py -> src/generated/runtime.ts
bun run typecheck       # Type-check with tsc
bun run test            # Run unit tests with Vitest
bun run format          # Format TypeScript files with Prettier
bun run format:check    # Check Prettier formatting
bun run ci              # Run all checks
bun run ship            # Run all checks and push
```

### Local development with `bun link`

When actively editing `pybricks-direct` alongside a consuming app, you can temporarily link your local checkout instead:

1. In this repository, register the global link:
   ```bash
   bun install
   bun link
   ```
2. In your consuming project, link the local package:
   ```bash
   bun link pybricks-direct
   ```
