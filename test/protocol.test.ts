import { describe, expect, it } from "vitest";
import {
  ACK_STATUS,
  DEVICE_TYPE,
  FrameParser,
  HOST_OPCODE,
  HUB_TYPE,
  MOTOR_STATE_FLAG,
  SENSOR_COLOR,
  SPEAKER_DURATION_INDEFINITE,
  decodeTelemetryPacket,
  encodeDisplayImagePayload,
  encodeDisplayOffPayload,
  encodeDisplayPixelPayload,
  encodeFrame,
  encodeLightOnPayload,
  encodeMotorResetAnglePayload,
  encodeMotorRunAnglePayload,
  encodeMotorRunPayload,
  encodeSpeakerPlayPayload,
  encodeSpeakerVolumePayload,
  encodeTelemetryPacket,
} from "../src/protocol";
import { parseNotesToTones } from "../src/devices";

describe("FrameParser", () => {
  it("parses chunked frames and recovers from sync drift", () => {
    const parser = new FrameParser();
    const f1 = encodeFrame(1, HOST_OPCODE.LIGHT_ON, encodeLightOnPayload(200, 100, 80));
    const f2 = encodeFrame(2, HOST_OPCODE.MOTOR_RUN, encodeMotorRunPayload(0, -450));
    // Prefix garbage bytes before f1 and between f1 & f2
    const stream = new Uint8Array([0x00, 0x13, 0xff, ...f1, 0x99, ...f2]);

    // Feed 2 bytes at a time
    const parsed = [];
    for (let i = 0; i < stream.length; i += 2) {
      parsed.push(...parser.push(stream.slice(i, i + 2)));
    }

    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.seq).toBe(1);
    expect(parsed[0]!.opcode).toBe(HOST_OPCODE.LIGHT_ON);
    expect(parsed[0]!.payload.length).toBe(4);

    expect(parsed[1]!.seq).toBe(2);
    expect(parsed[1]!.opcode).toBe(HOST_OPCODE.MOTOR_RUN);
    expect(parsed[1]!.payload.length).toBe(3);
  });

  it("handles 0x03 bytes inside binary payloads without corruption", () => {
    const parser = new FrameParser();
    const payload = encodeMotorResetAnglePayload(3, 0x03030303);
    const frame = encodeFrame(3, HOST_OPCODE.MOTOR_RESET_ANGLE, payload);
    const parsed = parser.push(frame);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.seq).toBe(3);
    expect(Array.from(parsed[0]!.payload)).toEqual(Array.from(payload));
  });
});

describe("Telemetry codecs", () => {
  it("round-trips HELLO, ACK, WATCHDOG, BATTERY, IMU, MOTOR_LIMITS, and int32 MOTOR_STATE", () => {
    const hello = encodeTelemetryPacket({
      type: "hello",
      protocolVersion: 1,
      runtimeHash: 0xdeadbeef,
      hubType: HUB_TYPE.TECHNIC_HUB,
      portCount: 4,
      devices: [DEVICE_TYPE.MOTOR, DEVICE_TYPE.MOTOR, DEVICE_TYPE.NONE, DEVICE_TYPE.NONE],
    });
    expect(decodeTelemetryPacket(hello)).toEqual({
      type: "hello",
      protocolVersion: 1,
      runtimeHash: 0xdeadbeef,
      hubType: HUB_TYPE.TECHNIC_HUB,
      portCount: 4,
      devices: [DEVICE_TYPE.MOTOR, DEVICE_TYPE.MOTOR, DEVICE_TYPE.NONE, DEVICE_TYPE.NONE],
    });

    const ack = encodeTelemetryPacket({
      type: "ack",
      seq: 42,
      status: ACK_STATUS.DONE,
      errorCode: 0,
    });
    expect(decodeTelemetryPacket(ack)).toEqual({
      type: "ack",
      seq: 42,
      status: ACK_STATUS.DONE,
      errorCode: 0,
    });

    const motorState = encodeTelemetryPacket({
      type: "motor_state",
      port: 1,
      angle: 120_000, // exceeds int16 max (32,767)
      speed: -640,
      load: 45,
      flags: MOTOR_STATE_FLAG.STALLED | MOTOR_STATE_FLAG.BUSY,
      stalled: true,
      busy: true,
    });
    expect(decodeTelemetryPacket(motorState)).toEqual({
      type: "motor_state",
      port: 1,
      angle: 120_000,
      speed: -640,
      load: 45,
      flags: MOTOR_STATE_FLAG.STALLED | MOTOR_STATE_FLAG.BUSY,
      stalled: true,
      busy: true,
    });

    const portState = encodeTelemetryPacket({
      type: "port_state",
      port: 2,
      deviceType: DEVICE_TYPE.MOTOR,
    });
    expect(decodeTelemetryPacket(portState)).toEqual({
      type: "port_state",
      port: 2,
      deviceType: DEVICE_TYPE.MOTOR,
    });

    const runAngle = encodeMotorRunAnglePayload(0, 500, 90_000, "hold");
    const view = new DataView(runAngle.buffer);
    expect(view.getUint8(0)).toBe(0);
    expect(view.getInt16(1, true)).toBe(500);
    expect(view.getInt32(3, true)).toBe(90_000);
    expect(view.getUint8(7)).toBe(2);
  });

  it("round-trips Force, Color, Ultrasonic, and Color and Distance Sensor packets", () => {
    const force = encodeTelemetryPacket({
      type: "force_sensor_state",
      port: 2,
      forceN: 6.4,
      distanceMm: 5.1,
      touched: true,
      pressed: true,
    });
    expect(decodeTelemetryPacket(force)).toEqual({
      type: "force_sensor_state",
      port: 2,
      forceN: 6.4,
      distanceMm: 5.1,
      touched: true,
      pressed: true,
    });

    const color = encodeTelemetryPacket({
      type: "color_sensor_state",
      port: 3,
      h: 214,
      s: 90,
      v: 82,
      reflection: 44,
      colorCode: SENSOR_COLOR.BLUE,
    });
    expect(decodeTelemetryPacket(color)).toEqual({
      type: "color_sensor_state",
      port: 3,
      h: 214,
      s: 90,
      v: 82,
      reflection: 44,
      colorCode: SENSOR_COLOR.BLUE,
    });

    const ultra = encodeTelemetryPacket({
      type: "ultrasonic_sensor_state",
      port: 4,
      distanceMm: 1234,
      presence: true,
    });
    expect(decodeTelemetryPacket(ultra)).toEqual({
      type: "ultrasonic_sensor_state",
      port: 4,
      distanceMm: 1234,
      presence: true,
    });

    const colorDist = encodeTelemetryPacket({
      type: "color_distance_sensor_state",
      port: 5,
      h: 135,
      s: 82,
      v: 74,
      reflection: 51,
      distancePct: 37,
      colorCode: SENSOR_COLOR.GREEN,
    });
    expect(decodeTelemetryPacket(colorDist)).toEqual({
      type: "color_distance_sensor_state",
      port: 5,
      h: 135,
      s: 82,
      v: 74,
      reflection: 51,
      distancePct: 37,
      colorCode: SENSOR_COLOR.GREEN,
    });
  });

  it("encodes display and speaker payloads with clamping and validation", () => {
    const img = encodeDisplayImagePayload([
      -10, 0, 50, 100, 150, 0, 0, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 75,
    ]);
    expect(img.length).toBe(25);
    expect(img[0]).toBe(0);
    expect(img[2]).toBe(50);
    expect(img[4]).toBe(100);
    expect(img[24]).toBe(75);
    expect(() => encodeDisplayImagePayload([1, 2, 3])).toThrow(RangeError);

    expect(Array.from(encodeDisplayPixelPayload(2, 3, 120))).toEqual([2, 3, 100]);
    expect(encodeDisplayOffPayload().length).toBe(0);

    expect(Array.from(encodeSpeakerVolumePayload(130))).toEqual([100]);
    expect(Array.from(encodeSpeakerPlayPayload([]))).toEqual([0]);

    const indefinite = encodeSpeakerPlayPayload([{ frequency: 880, durationMs: -1 }]);
    const indefiniteView = new DataView(indefinite.buffer);
    expect(indefiniteView.getUint8(0)).toBe(1);
    expect(indefiniteView.getUint16(1, true)).toBe(880);
    expect(indefiniteView.getUint16(3, true)).toBe(SPEAKER_DURATION_INDEFINITE);

    const tones = encodeSpeakerPlayPayload([
      { frequency: 440, durationMs: 120 },
      { frequency: 0, durationMs: 30 },
      { frequency: 880, durationMs: 250 },
    ]);
    const tonesView = new DataView(tones.buffer);
    expect(tonesView.getUint8(0)).toBe(3);
    expect(tonesView.getUint16(1, true)).toBe(440);
    expect(tonesView.getUint16(3, true)).toBe(120);
    expect(tonesView.getUint16(5, true)).toBe(0);
    expect(tonesView.getUint16(7, true)).toBe(30);
    expect(tonesView.getUint16(9, true)).toBe(880);
    expect(tonesView.getUint16(11, true)).toBe(250);
  });

  it("parses Pybricks musical note syntax into tones", () => {
    const tones = parseNotesToTones(["A4/4_", "C#5/8.", "R/8", "Bb4/4"], 120);
    // At 120 BPM: quarter note = 500ms, dotted eighth = 375ms, eighth = 250ms
    expect(tones[0]).toEqual({ frequency: 440, durationMs: 500 }); // tied, no articulation gap
    expect(tones[1]).toEqual({ frequency: 554, durationMs: 328 }); // C#5 dotted 8th (87.5%)
    expect(tones[2]).toEqual({ frequency: 0, durationMs: 47 }); // gap
    expect(tones[3]).toEqual({ frequency: 0, durationMs: 250 }); // rest
    expect(tones[4]).toEqual({ frequency: 466, durationMs: 500 }); // last note, no trailing gap
    expect(tones).toHaveLength(5);

    expect(() => parseNotesToTones(["Z4/4"])).toThrow(/Invalid note syntax/);
    expect(() => parseNotesToTones(["C/4"])).toThrow(/Missing octave/);
  });
});
