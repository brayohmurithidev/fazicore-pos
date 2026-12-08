// Quantities (stock levels, cart lines, sale lines) can be fractional so a
// shop can sell by the kilo or litre. The server keeps three decimals and
// sends whole numbers as plain integers.

export const round3 = (v: number): number => Math.round(v * 1000) / 1000

/** `5` for whole quantities, otherwise up to three decimals: `2.5`, `0.125`. */
export function fmtQty(value: number): string {
  const v = round3(value)
  return String(v)
}

/** Money for a line: price x quantity, to the cent. */
export const lineAmount = (price: number, qty: number): number =>
  Math.round(price * qty * 100) / 100

/** Largest quantity of a product that stock covers, in the unit being sold.
 *  Measured units keep fractions; counted units round down to whole items. */
export function stockCoverage(baseStock: number, factor: number, measured: boolean): number {
  const raw = baseStock / factor
  return measured ? Math.floor(round3(raw) * 1000) / 1000 : Math.floor(round3(raw))
}

const MEASURED = new Set([
  'kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms',
  'g', 'gm', 'gram', 'grams',
  'l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters',
  'ml', 'm', 'meter', 'meters', 'metre', 'metres', 'cm', 'lb', 'lbs',
])

/** Units that are measured, not counted. These accept a typed-in quantity like 2.5. */
export const isMeasuredUnit = (unit?: string | null): boolean =>
  MEASURED.has((unit ?? '').trim().toLowerCase())
