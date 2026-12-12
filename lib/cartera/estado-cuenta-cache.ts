// Lectura del panel de cartera. Vive aparte de estado-cuenta.ts porque ese
// archivo lo importa la tabla del navegador, y next/cache no puede ir ahí.
// El cron de cobro (estadosCuentaHoy) no pasa por aquí: manda en vivo.
//
// Una sola entrada para toda la flota. No se anida otra caché adentro:
// eso deja la página colgada. Un abono vacía esta entrada y la siguiente
// visita la rearma una vez.
//
// El panel no necesita lineasCobro/desglose: guarda un slim aparte (mismo TAG)
// para no deserializar la flota entera en cada visita al panel.

import { revalidateTag, unstable_cache } from "next/cache";
import type { EstadoCuentaFila } from "@/app/cartera/estados-cuenta/types";
import { cobroHoyDe } from "./cobro-hoy";
import {
  armarEstadosAlcance,
  esAdelantado,
  gravedadSituacion,
  type EstadoCuenta,
} from "./estado-cuenta";
import { cargosExtraPorContrato, creditoLetraAdelantadaPorContrato, vistaAcuerdosPorContrato } from "./extracto-desglose";
import { hoyPanama } from "./fecha";
import { conLectura } from "./pagos-flota";

const TAG_DIA = "extracto-dia";
const HORAS = 60 * 60 * 18;

export type FilaPanelSlim = {
  contratoId: string;
  empresa: string | null;
  saldoVista: number;
  totalCobrarHoy: number;
  diasAdelantados: number;
  inactivo: boolean;
  enTaller: boolean;
  devuelto: boolean;
};

export type KpisExtractoPanel = {
  contratosActivos: number;
  saldoLibro: number;
  aCobrarHoy: number;
  cubiertos: number;
  sinCubrirN: number;
  sinCubrirMonto: number;
  adelantados: number;
  slim: FilaPanelSlim[];
};

async function enriquecer(base: EstadoCuenta[]): Promise<EstadoCuentaFila[]> {
  const ids = base.map((e) => e.contratoId);
  const [vistaMap, extrasMap, creditoMap] = await Promise.all([
    vistaAcuerdosPorContrato(ids),
    cargosExtraPorContrato(ids),
    creditoLetraAdelantadaPorContrato(ids),
  ]);
  return base.map((e) => {
    const vista = vistaMap.get(e.contratoId);
    const extras = extrasMap.get(e.contratoId) ?? [];
    const cobro = cobroHoyDe(e, {
      acuerdoSaldo: vista?.saldo ?? 0,
      extras,
      enEspera: vista?.espera ?? [],
      planes: vista?.planes ?? [],
      creditoLetra: creditoMap.get(e.contratoId) ?? 0,
    });
    return {
      ...e,
      acuerdoSaldo: vista?.saldo ?? 0,
      planesAcuerdo: vista?.planes ?? [],
      extras,
      totalCobrarHoy: cobro.totalCobrarHoy,
      lineasCobro: cobro.lineas,
      desgloseCobro: cobro.desglose,
    };
  });
}

function ordenar(filas: EstadoCuentaFila[]): EstadoCuentaFila[] {
  return [...filas].sort((a, b) => gravedadSituacion(b) - gravedadSituacion(a));
}

async function armarFlota(): Promise<EstadoCuentaFila[]> {
  return conLectura(async () => ordenar(await enriquecer(await armarEstadosAlcance())));
}

export function slimPanelDe(filas: EstadoCuentaFila[]): FilaPanelSlim[] {
  return filas.map((e) => ({
    contratoId: e.contratoId,
    empresa: e.empresa,
    saldoVista: e.saldoVista,
    totalCobrarHoy: e.totalCobrarHoy,
    diasAdelantados: e.diasAdelantados,
    inactivo: e.inactivo,
    enTaller: e.enTaller,
    devuelto: e.devuelto,
  }));
}

function agregarKpis(vivos: FilaPanelSlim[]): Omit<KpisExtractoPanel, "slim"> & { slim: FilaPanelSlim[] } {
  let aCobrarHoy = 0;
  let cubiertos = 0;
  let sinCubrirN = 0;
  let sinCubrirMonto = 0;
  let adelantados = 0;
  let saldoLibro = 0;

  for (const e of vivos) {
    saldoLibro += Math.max(Number(e.saldoVista) || 0, 0);
    if (esAdelantado(e)) adelantados += 1;
    const t = e.totalCobrarHoy;
    if (t > 0.009) {
      aCobrarHoy += t;
      sinCubrirN += 1;
      sinCubrirMonto += t;
    } else {
      cubiertos += 1;
    }
  }

  return {
    contratosActivos: vivos.length,
    saldoLibro: Math.round(saldoLibro * 100) / 100,
    aCobrarHoy: Math.round(aCobrarHoy * 100) / 100,
    cubiertos,
    sinCubrirN,
    sinCubrirMonto: Math.round(sinCubrirMonto * 100) / 100,
    adelantados,
    slim: vivos,
  };
}

const flotaDelDia = unstable_cache(
  async (_hoy: string) => armarFlota(),
  ["extracto-flota-v14"],
  { revalidate: HORAS, tags: [TAG_DIA] },
);

/** Solo lo que el panel necesita del extracto (payload chico, mismo TAG). */
const slimDelDia = unstable_cache(
  async (_hoy: string) => slimPanelDe(await armarFlota()),
  ["extracto-slim-v1"],
  { revalidate: HORAS, tags: [TAG_DIA] },
);

/** Extracto del día sin caché (informes / scripts). */
export async function estadosCuentaPanelVivo(): Promise<EstadoCuentaFila[]> {
  return armarFlota();
}

/** Extracto del día. Una lectura; si se vació, se arma una vez. */
export async function estadosCuentaPanel(): Promise<EstadoCuentaFila[]> {
  try {
    return await flotaDelDia(hoyPanama());
  } catch {
    // Fuera de Next (scripts) o sin incrementalCache: misma flota en vivo.
    return estadosCuentaPanelVivo();
  }
}

/** Filas slim del extracto (panel / noPagos). No trae lineasCobro. */
export async function filasPanelSlim(): Promise<FilaPanelSlim[]> {
  try {
    return await slimDelDia(hoyPanama());
  } catch {
    return slimPanelDe(await estadosCuentaPanelVivo());
  }
}

/** KPIs + slim filtrados por alcance. Fuente: slim cacheado, no la flota completa. */
export async function kpisExtractoPanel(contratoIds: string[] | null): Promise<KpisExtractoPanel> {
  const todas = await filasPanelSlim();
  const vivos =
    contratoIds === null ? todas : todas.filter((e) => contratoIds.includes(e.contratoId));
  return agregarKpis(vivos);
}

/** Alta, pago, cargo, alcance o devengo: la siguiente visita rearma la flota. */
export async function invalidarLecturaEstados(_contratoId?: string | null) {
  revalidateTag(TAG_DIA);
}
