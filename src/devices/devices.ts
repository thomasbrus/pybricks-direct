import {
  DISPLAY_MATRIX_SIZE,
  DISPLAY_PIXEL_COUNT,
  SPEAKER_DURATION_INDEFINITE,
  encodeDisplayImagePayload,
  encodeDisplayOffPayload,
  encodeDisplayPixelPayload,
  encodeLightOffPayload,
  encodeLightOnPayload,
  encodeMotorDcPayload,
  encodeMotorResetAnglePayload,
  encodeMotorRunAnglePayload,
  encodeMotorRunPayload,
  encodeMotorRunTargetPayload,
  encodeMotorRunUntilStalledPayload,
  encodeMotorStopPayload,
  encodeMotorTrackTargetPayload,
  encodeSpeakerPlayPayload,
  encodeSpeakerVolumePayload,
  type AckPacket,
  type SpeakerTone,
} from "../protocol/codec";
import {
  HOST_OPCODE,
  portNameToIndex,
  type PortName,
  type StopModeName,
} from "../protocol/constants";
import type { CommandScheduler, DeliveryOptions } from "../protocol/scheduler";
import type { MotorLimitsSnapshot, SnapshotStore } from "./snapshot";

function wrap180(deg: number): number {
  const mod = (((Math.round(deg) + 180) % 360) + 360) % 360;
  const wrapped = mod - 180;
  return wrapped === 0 ? 0 : wrapped;
}

export interface HsvColor {
  h: number;
  s: number;
  v: number;
}

export class HubLight {
  private readonly scheduler: CommandScheduler;
  private readonly store: SnapshotStore;

  constructor(scheduler: CommandScheduler, store: SnapshotStore) {
    this.scheduler = scheduler;
    this.store = store;
  }

  on(color: HsvColor): void;
  on(color: HsvColor, options: { delivery: "queued" }): Promise<AckPacket>;
  on(color: HsvColor, options?: { delivery?: "coalesce" }): void;
  on(color: HsvColor, options?: DeliveryOptions): void | Promise<AckPacket> {
    const payload = encodeLightOnPayload(color.h, color.s, color.v);
    this.store.update((prev) => ({
      ...prev,
      light: { on: true, h: color.h, s: color.s, v: color.v },
      lastUpdatedAt: Date.now(),
    }));
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue("hub:light", HOST_OPCODE.LIGHT_ON, payload);
    }
    this.scheduler.coalesce("hub:light", HOST_OPCODE.LIGHT_ON, payload);
  }

  off(): void;
  off(options: { delivery: "queued" }): Promise<AckPacket>;
  off(options?: { delivery?: "coalesce" }): void;
  off(options?: DeliveryOptions): void | Promise<AckPacket> {
    const payload = encodeLightOffPayload();
    this.store.update((prev) => ({
      ...prev,
      light: { ...prev.light, on: false },
      lastUpdatedAt: Date.now(),
    }));
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue("hub:light", HOST_OPCODE.LIGHT_OFF, payload);
    }
    this.scheduler.coalesce("hub:light", HOST_OPCODE.LIGHT_OFF, payload);
  }
}

export type DisplayImageInput = ArrayLike<number> | readonly (readonly number[])[];

function normalizeDisplayPixels(image: DisplayImageInput): number[] {
  const flat: number[] = [];
  if (Array.isArray(image) && image.length === DISPLAY_MATRIX_SIZE && Array.isArray(image[0])) {
    for (let r = 0; r < DISPLAY_MATRIX_SIZE; r++) {
      const row = image[r] as readonly number[];
      if (!Array.isArray(row) || row.length !== DISPLAY_MATRIX_SIZE) {
        throw new RangeError(
          `Display image row ${r} must have ${DISPLAY_MATRIX_SIZE} columns, got ${row?.length ?? 0}`
        );
      }
      for (let c = 0; c < DISPLAY_MATRIX_SIZE; c++) {
        flat.push(Math.max(0, Math.min(100, Math.round(row[c] ?? 0))));
      }
    }
    return flat;
  }

  const arrayLike = image as ArrayLike<number>;
  if (arrayLike.length !== DISPLAY_PIXEL_COUNT) {
    throw new RangeError(
      `Display image must be a 5x5 matrix or a 25-element array, got length ${arrayLike.length}`
    );
  }
  for (let i = 0; i < DISPLAY_PIXEL_COUNT; i++) {
    flat.push(Math.max(0, Math.min(100, Math.round(arrayLike[i] ?? 0))));
  }
  return flat;
}

export class HubDisplay {
  private readonly scheduler: CommandScheduler;
  private readonly store: SnapshotStore;

  constructor(scheduler: CommandScheduler, store: SnapshotStore) {
    this.scheduler = scheduler;
    this.store = store;
  }

  get pixels(): readonly number[] {
    return this.store.getSnapshot().display.pixels;
  }

  image(matrix: DisplayImageInput): void;
  image(matrix: DisplayImageInput, options: { delivery: "queued" }): Promise<AckPacket>;
  image(matrix: DisplayImageInput, options?: { delivery?: "coalesce" }): void;
  image(matrix: DisplayImageInput, options?: DeliveryOptions): void | Promise<AckPacket> {
    const pixels = normalizeDisplayPixels(matrix);
    const payload = encodeDisplayImagePayload(pixels);
    this.store.update((prev) => ({
      ...prev,
      display: { pixels },
      lastUpdatedAt: Date.now(),
    }));
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue("hub:display", HOST_OPCODE.DISPLAY_IMAGE, payload);
    }
    this.scheduler.coalesce("hub:display", HOST_OPCODE.DISPLAY_IMAGE, payload);
  }

  pixel(row: number, column: number, brightness?: number): void;
  pixel(
    row: number,
    column: number,
    brightness: number,
    options: { delivery: "queued" }
  ): Promise<AckPacket>;
  pixel(
    row: number,
    column: number,
    brightness?: number,
    options?: { delivery?: "coalesce" }
  ): void;
  pixel(
    row: number,
    column: number,
    brightness = 100,
    options?: DeliveryOptions
  ): void | Promise<AckPacket> {
    const r = Math.max(0, Math.min(DISPLAY_MATRIX_SIZE - 1, Math.round(row)));
    const c = Math.max(0, Math.min(DISPLAY_MATRIX_SIZE - 1, Math.round(column)));
    const b = Math.max(0, Math.min(100, Math.round(brightness)));
    const payload = encodeDisplayPixelPayload(r, c, b);
    this.store.update((prev) => {
      const nextPixels = prev.display.pixels.slice();
      nextPixels[r * DISPLAY_MATRIX_SIZE + c] = b;
      return {
        ...prev,
        display: { pixels: nextPixels },
        lastUpdatedAt: Date.now(),
      };
    });
    const resourceKey = `hub:display:pixel:${r}:${c}`;
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue(resourceKey, HOST_OPCODE.DISPLAY_PIXEL, payload);
    }
    this.scheduler.coalesce(resourceKey, HOST_OPCODE.DISPLAY_PIXEL, payload);
  }

  off(): void;
  off(options: { delivery: "queued" }): Promise<AckPacket>;
  off(options?: { delivery?: "coalesce" }): void;
  off(options?: DeliveryOptions): void | Promise<AckPacket> {
    const payload = encodeDisplayOffPayload();
    this.store.update((prev) => ({
      ...prev,
      display: { pixels: new Array<number>(DISPLAY_PIXEL_COUNT).fill(0) },
      lastUpdatedAt: Date.now(),
    }));
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue("hub:display", HOST_OPCODE.DISPLAY_OFF, payload);
    }
    this.scheduler.coalesce("hub:display", HOST_OPCODE.DISPLAY_OFF, payload);
  }
}

const NOTE_SEMITONES: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const NOTE_REGEX = /^([A-GR])([#b])?(\d)?\/(\d+)(\.)?(_)?$/i;

/**
 * Parses Pybricks-style musical note strings (e.g. `["C4/8", "E4/8", "G4/4", "R/8"]`)
 * into `(frequency, durationMs)` tone steps usable by both `hub.speaker.playTones`
 * and browser Web Audio synthesizers.
 */
export function parseNotesToTones(notes: readonly string[], tempo = 120): SpeakerTone[] {
  const safeTempo = Math.max(1, tempo);
  const wholeNoteMs = 240_000 / safeTempo;
  const tones: SpeakerTone[] = [];

  for (let i = 0; i < notes.length; i++) {
    const raw = notes[i]!.trim();
    const match = NOTE_REGEX.exec(raw);
    if (!match) {
      throw new Error(`Invalid note syntax: "${raw}"`);
    }

    const letter = match[1]!.toUpperCase();
    const accidental = match[2];
    const octaveStr = match[3];
    const denominator = Number(match[4]);
    const dotted = match[5] === ".";
    const tied = match[6] === "_";

    if (!Number.isFinite(denominator) || denominator <= 0) {
      throw new Error(`Invalid note duration in "${raw}"`);
    }

    let totalMs = wholeNoteMs / denominator;
    if (dotted) {
      totalMs *= 1.5;
    }
    const roundedMs = Math.max(1, Math.round(totalMs));

    if (letter === "R") {
      tones.push({ frequency: 0, durationMs: roundedMs });
      continue;
    }

    if (!octaveStr) {
      throw new Error(`Missing octave in note "${raw}"`);
    }

    const octave = Number(octaveStr);
    const semitone =
      NOTE_SEMITONES[letter]! + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0);
    const midi = (octave + 1) * 12 + semitone;
    const frequency = Math.round(440 * 2 ** ((midi - 69) / 12));

    const isLast = i === notes.length - 1;
    if (!tied && !isLast && roundedMs > 25) {
      const toneMs = Math.max(10, Math.round(roundedMs * 0.875));
      const gapMs = Math.max(1, roundedMs - toneMs);
      tones.push({ frequency, durationMs: toneMs });
      tones.push({ frequency: 0, durationMs: gapMs });
    } else {
      tones.push({ frequency, durationMs: roundedMs });
    }
  }

  return tones;
}

export class HubSpeaker {
  private readonly scheduler: CommandScheduler;
  private readonly store: SnapshotStore;
  private playGeneration = 0;

  constructor(scheduler: CommandScheduler, store: SnapshotStore) {
    this.scheduler = scheduler;
    this.store = store;
  }

  get volume(): number {
    return this.store.getSnapshot().speaker.volume;
  }

  get playing(): boolean {
    return this.store.getSnapshot().speaker.playing;
  }

  setVolume(volume: number): void;
  setVolume(volume: number, options: { delivery: "queued" }): Promise<AckPacket>;
  setVolume(volume: number, options?: { delivery?: "coalesce" }): void;
  setVolume(volume: number, options?: DeliveryOptions): void | Promise<AckPacket> {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    const payload = encodeSpeakerVolumePayload(clamped);
    this.store.update((prev) => ({
      ...prev,
      speaker: { ...prev.speaker, volume: clamped },
      lastUpdatedAt: Date.now(),
    }));
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue("hub:speaker:volume", HOST_OPCODE.SPEAKER_VOLUME, payload);
    }
    this.scheduler.coalesce("hub:speaker:volume", HOST_OPCODE.SPEAKER_VOLUME, payload);
  }

  beep(frequency?: number, durationMs?: number): Promise<AckPacket>;
  beep(frequency: number, durationMs: number, options: { delivery: "coalesce" }): void;
  beep(
    frequency?: number,
    durationMs?: number,
    options?: { delivery?: "queued" }
  ): Promise<AckPacket>;
  beep(frequency = 500, durationMs = 100, options?: DeliveryOptions): void | Promise<AckPacket> {
    const isStopping = durationMs === 0 || frequency <= 0;
    const tones: SpeakerTone[] = isStopping
      ? []
      : [
          {
            frequency,
            durationMs: durationMs < 0 ? SPEAKER_DURATION_INDEFINITE : durationMs,
          },
        ];
    if (options?.delivery === "coalesce") {
      this.playTones(tones, { delivery: "coalesce" });
      return;
    }
    return this.playTones(tones);
  }

  playTones(tones: readonly SpeakerTone[]): Promise<AckPacket>;
  playTones(tones: readonly SpeakerTone[], options: { delivery: "coalesce" }): void;
  playTones(tones: readonly SpeakerTone[], options?: { delivery?: "queued" }): Promise<AckPacket>;
  playTones(tones: readonly SpeakerTone[], options?: DeliveryOptions): void | Promise<AckPacket> {
    const payload = encodeSpeakerPlayPayload(tones);
    const activeTones = tones.filter((t) => t.durationMs !== 0);
    const hasAudio = activeTones.length > 0;
    const isIndefinite =
      hasAudio &&
      (activeTones[0]!.durationMs < 0 ||
        activeTones[0]!.durationMs === SPEAKER_DURATION_INDEFINITE);
    const generation = ++this.playGeneration;

    this.store.update((prev) => ({
      ...prev,
      speaker: { ...prev.speaker, playing: hasAudio },
      lastUpdatedAt: Date.now(),
    }));

    if (options?.delivery === "coalesce") {
      this.scheduler.coalesce("hub:speaker", HOST_OPCODE.SPEAKER_PLAY, payload);
      return;
    }

    const expectDone = hasAudio && !isIndefinite;
    const promise = this.scheduler.enqueue("hub:speaker", HOST_OPCODE.SPEAKER_PLAY, payload, {
      expectDone,
    });
    if (expectDone) {
      return promise.finally(() => {
        if (this.playGeneration === generation) {
          this.store.update((prev) =>
            prev.speaker.playing
              ? {
                  ...prev,
                  speaker: { ...prev.speaker, playing: false },
                  lastUpdatedAt: Date.now(),
                }
              : prev
          );
        }
      });
    }
    return promise;
  }

  playNotes(notes: readonly string[], tempo?: number): Promise<AckPacket>;
  playNotes(notes: readonly string[], tempo: number, options: { delivery: "coalesce" }): void;
  playNotes(
    notes: readonly string[],
    tempo?: number,
    options?: { delivery?: "queued" }
  ): Promise<AckPacket>;
  playNotes(
    notes: readonly string[],
    tempo = 120,
    options?: DeliveryOptions
  ): void | Promise<AckPacket> {
    const tones = parseNotesToTones(notes, tempo);
    if (options?.delivery === "coalesce") {
      this.playTones(tones, { delivery: "coalesce" });
      return;
    }
    return this.playTones(tones);
  }

  stop(): Promise<AckPacket> {
    return this.playTones([]);
  }
}

export class HubBattery {
  private readonly store: SnapshotStore;

  constructor(store: SnapshotStore) {
    this.store = store;
  }

  get voltageMv(): number {
    return this.store.getSnapshot().battery.voltageMv;
  }

  get percentage(): number {
    return this.store.getSnapshot().battery.percentage;
  }
}

export class HubImu {
  private readonly store: SnapshotStore;

  constructor(store: SnapshotStore) {
    this.store = store;
  }

  get pitch(): number {
    return this.store.getSnapshot().imu.pitch;
  }

  get roll(): number {
    return this.store.getSnapshot().imu.roll;
  }

  get heading(): number {
    return this.store.getSnapshot().imu.heading;
  }
}

export class Motor {
  readonly port: PortName;
  private readonly portIndex: number;
  private readonly resourceKey: string;
  private readonly scheduler: CommandScheduler;
  private readonly store: SnapshotStore;

  constructor(port: PortName, scheduler: CommandScheduler, store: SnapshotStore) {
    this.port = port;
    this.portIndex = portNameToIndex(port);
    this.resourceKey = `motor:${port}`;
    this.scheduler = scheduler;
    this.store = store;
  }

  get angle(): number {
    return this.store.getSnapshot().motors[this.port]?.angle ?? 0;
  }

  get speed(): number {
    return this.store.getSnapshot().motors[this.port]?.speed ?? 0;
  }

  get load(): number {
    return this.store.getSnapshot().motors[this.port]?.load ?? 0;
  }

  get stalled(): boolean {
    return this.store.getSnapshot().motors[this.port]?.stalled ?? false;
  }

  get busy(): boolean {
    return this.store.getSnapshot().motors[this.port]?.busy ?? false;
  }

  get limits(): MotorLimitsSnapshot | null {
    return this.store.getSnapshot().motors[this.port]?.limits ?? null;
  }

  run(speed: number): void;
  run(speed: number, options: { delivery: "queued" }): Promise<AckPacket>;
  run(speed: number, options?: { delivery?: "coalesce" }): void;
  run(speed: number, options?: DeliveryOptions): void | Promise<AckPacket> {
    const payload = encodeMotorRunPayload(this.portIndex, speed);
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue(this.resourceKey, HOST_OPCODE.MOTOR_RUN, payload);
    }
    this.scheduler.coalesce(this.resourceKey, HOST_OPCODE.MOTOR_RUN, payload);
  }

  dc(duty: number): void;
  dc(duty: number, options: { delivery: "queued" }): Promise<AckPacket>;
  dc(duty: number, options?: { delivery?: "coalesce" }): void;
  dc(duty: number, options?: DeliveryOptions): void | Promise<AckPacket> {
    const payload = encodeMotorDcPayload(this.portIndex, duty);
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue(this.resourceKey, HOST_OPCODE.MOTOR_DC, payload);
    }
    this.scheduler.coalesce(this.resourceKey, HOST_OPCODE.MOTOR_DC, payload);
  }

  stop(mode: StopModeName = "brake"): Promise<AckPacket> {
    const payload = encodeMotorStopPayload(this.portIndex, mode);
    return this.scheduler.enqueue(this.resourceKey, HOST_OPCODE.MOTOR_STOP, payload);
  }

  runAngle(speed: number, angle: number, then: StopModeName = "hold"): Promise<AckPacket> {
    const payload = encodeMotorRunAnglePayload(this.portIndex, speed, angle, then);
    return this.scheduler.enqueue(this.resourceKey, HOST_OPCODE.MOTOR_RUN_ANGLE, payload, {
      expectDone: true,
    });
  }

  resetAngle(angle = 0): Promise<AckPacket> {
    const targetAngle = Math.round(angle);
    const snap = this.store.getSnapshot().motors[this.port];
    const physicalRaw = wrap180((snap?.angle ?? 0) + (snap?.rawOffset ?? 0));
    const payload = encodeMotorResetAnglePayload(this.portIndex, targetAngle);
    return this.scheduler
      .enqueue(this.resourceKey, HOST_OPCODE.MOTOR_RESET_ANGLE, payload)
      .then((ack) => {
        const nextOffset = wrap180(physicalRaw - targetAngle);
        this.store.update((prev) => {
          const existing = prev.motors[this.port];
          if (!existing) {
            return prev;
          }
          return {
            ...prev,
            motors: {
              ...prev.motors,
              [this.port]: {
                ...existing,
                angle: targetAngle,
                rawOffset: nextOffset,
              },
            },
            lastUpdatedAt: Date.now(),
          };
        });
        return ack;
      });
  }

  trackTarget(targetAngle: number): void;
  trackTarget(targetAngle: number, options: { delivery: "queued" }): Promise<AckPacket>;
  trackTarget(targetAngle: number, options?: { delivery?: "coalesce" }): void;
  trackTarget(targetAngle: number, options?: DeliveryOptions): void | Promise<AckPacket> {
    const payload = encodeMotorTrackTargetPayload(this.portIndex, targetAngle);
    if (options?.delivery === "queued") {
      return this.scheduler.enqueue(this.resourceKey, HOST_OPCODE.MOTOR_TRACK_TARGET, payload);
    }
    this.scheduler.coalesce(this.resourceKey, HOST_OPCODE.MOTOR_TRACK_TARGET, payload);
  }

  runTarget(speed: number, targetAngle: number, then?: StopModeName): Promise<AckPacket>;
  runTarget(
    speed: number,
    targetAngle: number,
    then: StopModeName,
    options: { delivery: "coalesce" }
  ): void;
  runTarget(
    speed: number,
    targetAngle: number,
    then?: StopModeName,
    options?: { delivery?: "queued" }
  ): Promise<AckPacket>;
  runTarget(
    speed: number,
    targetAngle: number,
    then: StopModeName = "hold",
    options?: DeliveryOptions
  ): void | Promise<AckPacket> {
    const payload = encodeMotorRunTargetPayload(this.portIndex, speed, targetAngle, then);
    if (options?.delivery === "coalesce") {
      this.scheduler.coalesce(this.resourceKey, HOST_OPCODE.MOTOR_RUN_TARGET, payload);
      return;
    }
    return this.scheduler.enqueue(this.resourceKey, HOST_OPCODE.MOTOR_RUN_TARGET, payload, {
      expectDone: true,
    });
  }

  runUntilStalled(speed: number, then: StopModeName = "coast", dutyLimit = 0): Promise<AckPacket> {
    const payload = encodeMotorRunUntilStalledPayload(this.portIndex, speed, then, dutyLimit);
    return this.scheduler.enqueue(this.resourceKey, HOST_OPCODE.MOTOR_RUN_UNTIL_STALLED, payload, {
      expectDone: true,
    });
  }
}
