/** All monetary values are integer paise (1 INR = 100 paise). */

export const PAISE_PER_RUPEE = 100;

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * PAISE_PER_RUPEE);
}

export function paiseToRupees(paise: number): number {
  return Math.round(paise) / PAISE_PER_RUPEE;
}

export function formatPaise(paise: number, currency = "INR"): string {
  const amount = paiseToRupees(paise);
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function sumPaise(values: number[]): number {
  return values.reduce((total, value) => total + Math.round(value), 0);
}

/** Percentage of an integer paise amount, rounded to the nearest paise. */
export function percentOf(amountPaise: number, percent: number): number {
  return Math.round((amountPaise * percent) / 100);
}

export function clampNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/**
 * Distributes a whole-paise total across line items proportionally so the sum of
 * the parts always equals the whole (last line absorbs the rounding remainder).
 */
export function distributeProportionally(totalPaise: number, weights: number[]): number[] {
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum <= 0) return weights.map(() => 0);
  const parts = weights.map((weight) => Math.floor((totalPaise * weight) / weightSum));
  const remainder = totalPaise - parts.reduce((a, b) => a + b, 0);
  if (parts.length > 0) parts[parts.length - 1] = (parts[parts.length - 1] ?? 0) + remainder;
  return parts;
}
