/**
 * Fees are computed in integers (grams and paisa) and only converted back at the end.
 * Weights allow 3 decimals and prices 2, which validation enforces.
 */
export function feeInMinorUnits(weightKg: number, pricePerKg: number): number {
  const grams = BigInt(Math.round(weightKg * 1000));
  const price = BigInt(Math.round(pricePerKg * 100));
  return Number((grams * price + 500n) / 1000n); // half-up
}
export const toMajor = (minor: number) => minor / 100;
export const toGrams = (kg: number) => Math.round(kg * 1000);
export const sumKg = (values: number[]) => values.reduce((sum, v) => sum + toGrams(v), 0) / 1000;
