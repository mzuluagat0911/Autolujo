/** Kilometraje del tablero. El GPS a veces se descontrola; este es el número real del carro. */

export const KM_TABLERO_MAX = 2_000_000;

export function leerKmTablero(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) return null;
    if (raw < 0 || raw > KM_TABLERO_MAX) return null;
    return raw;
  }
  const s = String(raw ?? "")
    .trim()
    .replace(/\s+/g, "");
  if (!s) return null;
  if (!/^\d{1,7}$/.test(s) && !/^\d{1,3}([.,]\d{3})+$/.test(s)) return null;
  const n = Number(s.replace(/[.,]/g, ""));
  if (!Number.isInteger(n) || n < 0 || n > KM_TABLERO_MAX) return null;
  return n;
}
