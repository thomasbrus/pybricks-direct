import { HUB_TYPE, type HubTypeCode } from "../protocol/constants";

export interface BatteryCurvePoint {
  readonly voltageMv: number;
  readonly percentage: number;
}

/**
 * Open-circuit / light-load discharge curve for the LEGO 2S Li-ion rechargeable
 * packs (7.3 V nominal: 45610 2100 mAh on SPIKE Prime / Robot Inventor, and
 * 45612 630 mAh on SPIKE Essential).
 *
 * Li-ion cells have a flat mid-charge plateau (~7.36–8.00 V for 20–80%) and a
 * steep drop near empty. Anchored to Pybricks' Li-ion thresholds:
 * 6000 mV critical shutdown, 6800 mV low warning, 7200 mV OK, ~8300 mV full.
 */
export const LIION_2S_DISCHARGE_CURVE: readonly BatteryCurvePoint[] = [
  { voltageMv: 6000, percentage: 0 },
  { voltageMv: 6800, percentage: 5 },
  { voltageMv: 7200, percentage: 10 },
  { voltageMv: 7360, percentage: 20 },
  { voltageMv: 7440, percentage: 30 },
  { voltageMv: 7520, percentage: 40 },
  { voltageMv: 7620, percentage: 50 },
  { voltageMv: 7740, percentage: 60 },
  { voltageMv: 7860, percentage: 70 },
  { voltageMv: 8000, percentage: 80 },
  { voltageMv: 8160, percentage: 90 },
  { voltageMv: 8300, percentage: 100 },
];

export function isLiIonHubType(hubType: HubTypeCode): boolean {
  return (
    hubType === HUB_TYPE.PRIME_HUB ||
    hubType === HUB_TYPE.INVENTOR_HUB ||
    hubType === HUB_TYPE.ESSENTIAL_HUB
  );
}

export function calculateBatteryPercentage(
  voltageMv: number,
  hubType: HubTypeCode = HUB_TYPE.UNKNOWN
): number {
  if (!Number.isFinite(voltageMv)) return 0;

  if (isLiIonHubType(hubType)) {
    const first = LIION_2S_DISCHARGE_CURVE[0];
    const last = LIION_2S_DISCHARGE_CURVE[LIION_2S_DISCHARGE_CURVE.length - 1];
    if (!first || !last) return 0;
    if (voltageMv <= first.voltageMv) return first.percentage;
    if (voltageMv >= last.voltageMv) return last.percentage;

    for (let i = 1; i < LIION_2S_DISCHARGE_CURVE.length; i++) {
      const lower = LIION_2S_DISCHARGE_CURVE[i - 1];
      const upper = LIION_2S_DISCHARGE_CURVE[i];
      if (lower && upper && voltageMv <= upper.voltageMv) {
        const span = upper.voltageMv - lower.voltageMv;
        return Math.floor(
          lower.percentage +
            ((voltageMv - lower.voltageMv) * (upper.percentage - lower.percentage) + span / 2) /
              span
        );
      }
    }

    return last.percentage;
  }

  // Approximate 6xAA / AAA range (6000 mV - 8400 mV)
  const pct = Math.floor(((voltageMv - 6000) * 100) / 2400);
  if (pct < 0) return 0;
  if (pct > 100) return 100;
  return pct;
}
