// Recaudo, huecos y movimiento del panel de cartera.
// El dinero sin pagar es el total del extracto. La letra que no corre
// es la cuota del día de un carro improductivo o en taller: no es "a pagar hoy".

import { unstable_cache } from "next/cache";
import { cuotaDeFecha } from "./cuota";
import { etiquetaSucursal } from "./sucursal";
import { createServerSupabase } from "@/lib/supabase/server";
import { finMes, inicioMes } from "./fecha";

export type RecaudoDia = { fecha: string; empresa: string; monto: number; pagos: number };

export type MovimientoDia = {
  fecha: string;
  tipo: "entrega" | "devolucion";
  carro: string;
  empresa: string;
  sucursal: string;
};

export type HuecoEmpresa = { empresa: string; carros: number; monto: number };

export type ImproductivoEmpresa = {
  estado: string;
  empresa: string;
  carros: number;
  letra: number;
};

export type PanelOperativo = {
  desde: string;
  hasta: string;
  empresas: string[];
  recaudo: RecaudoDia[];
  movimientos: MovimientoDia[];
  noPagos: HuecoEmpresa[];
  improductivos: ImproductivoEmpresa[];
  porEntregar: HuecoEmpresa[];
};

/** Flota que no produce letra hoy (taller / depósito / por asignar). */
const SIN_PRODUCIR = [
  "improductivo",
  "chapisteria",
  "mantenimiento",
  "mecanica",
  "colision",
  "alistamiento",
  "almacenamiento",
  "por_entregar",
] as const;

function uno<T>(valor: T | T[] | null | undefined): T | null {
  if (!valor) return null;
  return Array.isArray(valor) ? (valor[0] ?? null) : valor;
}

function codigoEmpresa(valor: unknown): string {
  const empresa = uno(valor as { codigo?: string | null } | { codigo?: string | null }[] | null);
  return (empresa?.codigo ?? "").trim().toUpperCase() || "—";
}

function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Carros activos con el extracto abierto. El monto es el total a cobrar hoy. */
export function noPagosDe(estados: {
  empresa: string | null;
  totalCobrarHoy?: number;
  inactivo?: boolean;
  enTaller?: boolean;
  devuelto?: boolean;
}[]): HuecoEmpresa[] {
  const mapa = new Map<string, HuecoEmpresa>();
  for (const e of estados) {
    if (e.inactivo || e.enTaller || e.devuelto) continue;
    const monto = Number(e.totalCobrarHoy) || 0;
    if (monto <= 0.009) continue;
    const empresa = (e.empresa ?? "—").toUpperCase();
    const cur = mapa.get(empresa) ?? { empresa, carros: 0, monto: 0 };
    cur.carros += 1;
    cur.monto += monto;
    mapa.set(empresa, cur);
  }
  return [...mapa.values()]
    .map((f) => ({ ...f, monto: redondear(f.monto) }))
    .sort((a, b) => b.monto - a.monto);
}

async function leerRecaudo(desde: string, hasta: string, empresaIds: string[] | null): Promise<RecaudoDia[]> {
  // Misma fuente que el Resumen: todo ingreso conciliado/manual va a cartera.
  const { filtroEmpresaRecaudo, pagosRecaudoEntre } = await import("./recaudo-cartera");
  const filas = filtroEmpresaRecaudo(await pagosRecaudoEntre(desde, hasta), empresaIds);
  const mapa = new Map<string, RecaudoDia>();
  for (const row of filas) {
    const empresa = row.empresa || "—";
    const clave = `${row.fecha}|${empresa}`;
    const cur = mapa.get(clave) ?? { fecha: row.fecha, empresa, monto: 0, pagos: 0 };
    cur.monto += row.monto;
    cur.pagos += 1;
    mapa.set(clave, cur);
  }
  return [...mapa.values()].map((f) => ({ ...f, monto: redondear(f.monto) }));
}

async function leerMovimientos(desde: string, hasta: string, empresaIds: string[] | null): Promise<MovimientoDia[]> {
  const sb = createServerSupabase();
  let contratosQ = sb
    .from("contratos")
    .select("fecha_inicio, vehiculo_id, vehiculo:vehiculos!inner(numero, empresa_id, empresa:empresas(codigo))")
    .gte("fecha_inicio", desde)
    .lte("fecha_inicio", hasta);
  if (empresaIds) contratosQ = contratosQ.in("vehiculo.empresa_id", empresaIds);

  let eventosQ = sb
    .from("vehiculo_eventos")
    .select("fecha, tipo, lugar, detalle, vehiculo_id, vehiculo:vehiculos!inner(numero, empresa_id, empresa:empresas(codigo))")
    .or("tipo.in.(contrato,devolucion),detalle.like.caso-archivado:%")
    .gte("fecha", desde)
    .lte("fecha", hasta);
  if (empresaIds) eventosQ = eventosQ.in("vehiculo.empresa_id", empresaIds);

  const [contratos, eventos] = await Promise.all([contratosQ, eventosQ]);
  if (contratos.error) throw new Error(contratos.error.message);
  if (eventos.error) throw new Error(eventos.error.message);

  const lugarEntrega = new Map<string, string | null>();
  const out: MovimientoDia[] = [];
  const devolucionVistas = new Set<string>();
  for (const row of (eventos.data ?? []) as unknown as {
    fecha: string;
    tipo: string;
    lugar: string | null;
    detalle: string | null;
    vehiculo_id: string;
    vehiculo: { numero: string; empresa: { codigo: string } | { codigo: string }[] | null } | { numero: string; empresa: { codigo: string } | { codigo: string }[] | null }[] | null;
  }[]) {
    const veh = uno(row.vehiculo);
    const carro = (veh?.numero ?? "").trim() || "—";
    const empresa = codigoEmpresa(veh?.empresa);
    const fecha = String(row.fecha).slice(0, 10);
    const det = row.detalle ?? "";
    if (row.tipo === "contrato" && !det.startsWith("caso-archivado:")) {
      lugarEntrega.set(`${row.vehiculo_id}|${fecha}`, row.lugar);
      continue;
    }
    if (row.tipo !== "devolucion" && !det.startsWith("caso-archivado:")) continue;
    const clave = `${row.vehiculo_id}|${fecha}`;
    if (devolucionVistas.has(clave)) continue;
    devolucionVistas.add(clave);
    out.push({
      fecha,
      tipo: "devolucion",
      carro,
      empresa,
      sucursal: etiquetaSucursal(row.lugar),
    });
  }

  for (const row of (contratos.data ?? []) as unknown as {
    fecha_inicio: string;
    vehiculo_id: string;
    vehiculo: { numero: string; empresa: { codigo: string } | { codigo: string }[] | null } | null;
  }[]) {
    const veh = uno(row.vehiculo);
    out.push({
      fecha: row.fecha_inicio,
      tipo: "entrega",
      carro: (veh?.numero ?? "").trim() || "—",
      empresa: codigoEmpresa(veh?.empresa),
      sucursal: etiquetaSucursal(lugarEntrega.get(`${row.vehiculo_id}|${row.fecha_inicio}`)),
    });
  }
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.carro.localeCompare(b.carro));
}

async function leerImproductivos(hoy: string, empresaIds: string[] | null): Promise<{
  improductivos: ImproductivoEmpresa[];
  porEntregar: HuecoEmpresa[];
}> {
  const sb = createServerSupabase();
  const sel =
    "estado, empresa_id, empresa:empresas(codigo), contratos(estado, letra_diaria, descuento_puntual, cobra_domingo, cuota_domingo)";
  // Colisión (u otro valor) puede no estar en el enum. Se saca solo ese
  // valor y se vuelve a pedir: si no, el reintento se llevaba también
  // mecánica y almacenamiento, que sí existen.
  let pedidos = [...SIN_PRODUCIR];
  const filas: unknown[] = [];
  let error: { message: string } | null = null;
  for (let intento = 0; intento < pedidos.length; intento++) {
    filas.length = 0;
    error = null;
    for (let from = 0; from < 20000; from += 1000) {
      let q = sb.from("vehiculos").select(sel).in("estado", pedidos).range(from, from + 999);
      if (empresaIds) q = q.in("empresa_id", empresaIds);
      const res = await q;
      if (res.error) {
        error = res.error;
        break;
      }
      const chunk = res.data ?? [];
      filas.push(...chunk);
      if (chunk.length < 1000) break;
    }
    if (!error) break;
    const malo = error.message.match(/invalid input value for enum[^:]*:\s*"([^"]+)"/i)?.[1];
    if (!malo || !(pedidos as string[]).includes(malo)) break;
    pedidos = pedidos.filter((e) => e !== malo);
    if (!pedidos.length) break;
  }
  if (error) throw new Error(error.message);

  const impro = new Map<string, ImproductivoEmpresa>();
  const espera = new Map<string, HuecoEmpresa>();
  for (const row of filas as {
    estado: string;
    empresa: { codigo: string } | { codigo: string }[] | null;
    contratos: {
      estado: string;
      letra_diaria: number | null;
      descuento_puntual: number | null;
      cobra_domingo: boolean | null;
      cuota_domingo: number | null;
    }[] | null;
  }[]) {
    const empresa = codigoEmpresa(row.empresa);
    if (row.estado === "por_entregar") {
      const curEsp = espera.get(empresa) ?? { empresa, carros: 0, monto: 0 };
      curEsp.carros += 1;
      espera.set(empresa, curEsp);
    }
    const contrato = (row.contratos ?? []).find((c) => c.estado === "activo");
    // Por entregar / sin contrato activo: no corre letra.
    const letra =
      row.estado === "por_entregar" || !contrato
        ? 0
        : cuotaDeFecha(
            {
              letra_diaria: Number(contrato.letra_diaria) || 0,
              descuento_puntual: Number(contrato.descuento_puntual) || 0,
              cobra_domingo: Boolean(contrato.cobra_domingo),
              cuota_domingo: Number(contrato.cuota_domingo) || 0,
            },
            hoy,
          );
    const clave = `${row.estado}|${empresa}`;
    const cur = impro.get(clave) ?? { estado: row.estado, empresa, carros: 0, letra: 0 };
    cur.carros += 1;
    cur.letra += letra;
    impro.set(clave, cur);
  }
  return {
    improductivos: [...impro.values()].map((f) => ({ ...f, letra: redondear(f.letra) })),
    porEntregar: [...espera.values()],
  };
}

type BaseOperativa = {
  desde: string;
  hasta: string;
  empresas: string[];
  recaudo: RecaudoDia[];
  movimientos: MovimientoDia[];
  improductivos: ImproductivoEmpresa[];
  porEntregar: HuecoEmpresa[];
};

async function leerBaseOperativa(hoy: string, empresasKey: string): Promise<BaseOperativa> {
  const empresaIds = empresasKey === "*" ? null : empresasKey.split(",").filter(Boolean);
  const desde = inicioMes(hoy);
  const hasta = hoy < finMes(hoy) ? hoy : finMes(hoy);
  const sb = createServerSupabase();
  let empresasQ = sb.from("empresas").select("codigo").order("codigo");
  if (empresaIds) empresasQ = empresasQ.in("id", empresaIds);
  const [recaudo, movimientos, flota, empresas] = await Promise.all([
    leerRecaudo(desde, hasta, empresaIds),
    leerMovimientos(desde, hasta, empresaIds),
    leerImproductivos(hoy, empresaIds),
    empresasQ,
  ]);
  if (empresas.error) throw new Error(empresas.error.message);
  return {
    desde,
    hasta,
    empresas: ((empresas.data ?? []) as { codigo: string }[]).map((e) => e.codigo.toUpperCase()),
    recaudo,
    movimientos,
    improductivos: flota.improductivos,
    porEntregar: flota.porEntregar,
  };
}

const baseOperativa = unstable_cache(leerBaseOperativa, ["panel-operativo-v6"], {
  // Corto: el panel debe reflejar pagos y cambios de estado al recargar.
  // La tag extracto-dia invalida al instante cuando hay abono o cambio de carro.
  revalidate: 30,
  tags: ["extracto-dia"],
});

/** Recaudo / improductivos / movimientos (cache 30 s + tag). Sin “sin pagar”. */
export async function leerPanelOperativoBase(opts: {
  hoy: string;
  empresaIds: string[] | null;
}): Promise<Omit<PanelOperativo, "noPagos">> {
  const empresasKey = opts.empresaIds?.length ? [...opts.empresaIds].sort().join(",") : "*";
  return baseOperativa(opts.hoy, empresasKey);
}

export function panelConNoPagos(
  base: Omit<PanelOperativo, "noPagos">,
  estados: Parameters<typeof noPagosDe>[0],
): PanelOperativo {
  return { ...base, noPagos: noPagosDe(estados) };
}

export async function leerPanelOperativo(opts: {
  hoy: string;
  empresaIds: string[] | null;
  estados: Parameters<typeof noPagosDe>[0];
}): Promise<PanelOperativo> {
  const base = await leerPanelOperativoBase(opts);
  return panelConNoPagos(base, opts.estados);
}
