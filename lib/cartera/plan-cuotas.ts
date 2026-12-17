// Cuántas letras del plan ya corrieron y cuántas faltan.
// Una cuota es un día de lunes a sábado (el domingo no abre letra, salvo el
// contrato que cobra la letra diaria también el domingo).
// Cuenta el calendario del contrato, no el saldo de hoy.

import { correLetraNueva, type TerminosCuota } from "./cuota";
import { sumarDias } from "./fecha";

/** Unas diez semanas de letra. Debajo de esto el carro está por terminar. */
export const UMBRAL_POR_TERMINAR = 60;

export function letrasCorridas(inicio: string, hoy: string, terminos?: TerminosCuota): number {
  const ini = inicio.slice(0, 10);
  const fin = hoy.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ini) || !/^\d{4}-\d{2}-\d{2}$/.test(fin)) return 0;
  if (fin < ini) return 0;
  let n = 0;
  for (let fecha = ini, i = 0; fecha <= fin && i < 8000; i++) {
    if (correLetraNueva(terminos, fecha)) n++;
    fecha = sumarDias(fecha, 1);
  }
  return n;
}

export function planDeCuotas(opts: {
  total: number | null | undefined;
  inicio: string | null | undefined;
  hoy: string;
  terminos?: TerminosCuota;
}): { total: number; corridas: number; faltan: number } | null {
  const total = Number(opts.total);
  const inicio = opts.inicio?.slice(0, 10) ?? "";
  if (!Number.isFinite(total) || total <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return null;
  const corridas = letrasCorridas(inicio, opts.hoy, opts.terminos);
  return { total: Math.round(total), corridas, faltan: Math.round(total) - corridas };
}

export function textoFaltanPlan(faltan: number): string {
  if (faltan > 1) return `Faltan ${faltan.toLocaleString("es-PA")}`;
  if (faltan === 1) return "Falta 1";
  if (faltan === 0) return "Hoy es la última";
  const n = Math.abs(faltan);
  return n === 1 ? "Pasó hace 1 cuota" : `Pasó hace ${n.toLocaleString("es-PA")} cuotas`;
}
