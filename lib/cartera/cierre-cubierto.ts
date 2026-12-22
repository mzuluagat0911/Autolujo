// El cierre de semana vive dentro del saldo. Un pago posterior marcado
// “saldo anterior” lo cubre en el árbol (va antes que la letra atrasada),
// aunque la asignación no lo nombre. Si no se cruza, el extracto vuelve
// a partir la letra de hoy y cobra otra vez esos $10.

import { esLineaSaldoAnterior, lineasAsignadas, type LineaAplicada } from "./recargo-cubierto";

export type CargoCierre = {
  fecha: string;
  createdAt?: string | null;
  monto: number;
};

export type PagoParaCierre = {
  id: string;
  fecha: string;
  createdAt?: string | null;
  rubro?: string | null;
  monto?: number;
  lineas: LineaAplicada[];
};

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function esLineaCierre(a: { tipo?: string | null; etiqueta?: string | null }): boolean {
  const tipo = (a.tipo ?? "").toLowerCase();
  if (tipo === "cierre_semana") return true;
  return /cierre(\s+de)?\s+semana/i.test(a.etiqueta ?? "");
}

/** El cargo ya existía cuando entró el pago. El mismo día cuenta si el pago es posterior. */
function cargoYaEstaba(
  cargo: { fecha: string; createdAt?: string | null },
  pago: { fecha: string; createdAt?: string | null },
): boolean {
  const fechaCargo = (cargo.fecha ?? "").slice(0, 10);
  const fechaPago = (pago.fecha ?? "").slice(0, 10);
  if (!fechaCargo || !fechaPago) return false;
  if (fechaCargo < fechaPago) return true;
  if (fechaCargo > fechaPago) return false;
  const creadoCargo = (cargo.createdAt ?? "").trim();
  const creadoPago = (pago.createdAt ?? "").trim();
  if (creadoCargo && creadoPago) return creadoCargo <= creadoPago;
  return true;
}

function lineasDelPago(p: PagoParaCierre): LineaAplicada[] {
  if (p.lineas.length > 0) return p.lineas;
  if ((p.rubro ?? "").toLowerCase() === "cierre_semana") {
    const aplicado = r2(Math.max(Number(p.monto) || 0, 0));
    if (aplicado > 0.009) return [{ tipo: "cierre_semana", etiqueta: "Recargo Cierre semana", aplicado }];
  }
  return [];
}

/**
 * Lo que los pagos de “saldo anterior” le quitaron a un cierre que seguía abierto.
 * Las asignaciones explícitas a cierre se cruzan primero y no se vuelven a contar.
 */
export function cierreCubiertoPorSaldoAnterior(cargos: CargoCierre[], pagos: PagoParaCierre[]): number {
  const abiertos = cargos
    .map((c) => ({
      fecha: (c.fecha ?? "").slice(0, 10),
      createdAt: c.createdAt ?? null,
      resta: r2(Math.max(Number(c.monto) || 0, 0)),
    }))
    .filter((c) => c.resta > 0.009 && c.fecha)
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));

  const ordenados = [...pagos].sort(
    (a, b) =>
      (a.fecha ?? "").localeCompare(b.fecha ?? "") ||
      (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
      a.id.localeCompare(b.id),
  );

  function tomar(monto: number, pago: PagoParaCierre): number {
    let queda = r2(Math.max(monto, 0));
    let tomado = 0;
    if (queda <= 0.009) return 0;
    for (const c of abiertos) {
      if (queda <= 0.009) break;
      if (c.resta <= 0.009) continue;
      if (!cargoYaEstaba(c, pago)) continue;
      const toma = r2(Math.min(c.resta, queda));
      if (toma <= 0.009) continue;
      c.resta = r2(c.resta - toma);
      queda = r2(queda - toma);
      tomado = r2(tomado + toma);
    }
    return tomado;
  }

  let porSaldo = 0;
  for (const p of ordenados) {
    const lineas = lineasDelPago(p);
    const explicito = r2(lineas.filter(esLineaCierre).reduce((s, a) => s + a.aplicado, 0));
    tomar(explicito, p);
    const saldo = r2(lineas.filter(esLineaSaldoAnterior).reduce((s, a) => s + a.aplicado, 0));
    porSaldo = r2(porSaldo + tomar(saldo, p));
  }
  return porSaldo;
}

export function pagosParaCierre(
  pagos: {
    id: string;
    fecha: string;
    created_at?: string | null;
    createdAt?: string | null;
    rubro?: string | null;
    monto?: number;
    asignaciones?: unknown;
  }[],
): PagoParaCierre[] {
  return pagos.map((p) => ({
    id: p.id,
    fecha: p.fecha ?? "",
    createdAt: p.createdAt ?? p.created_at ?? null,
    rubro: p.rubro ?? null,
    monto: Number(p.monto) || 0,
    lineas: lineasAsignadas(p.asignaciones),
  }));
}
