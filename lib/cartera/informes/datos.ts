// Datos vivos para INFORMES.xlsx (misma estructura de pestañas).

import { createServerSupabase } from "@/lib/supabase/server";
import {
  diaSemana,
  diasHabilesEnRango,
  finMes,
  hoyPanama,
  inicioMes,
  sumarDias,
} from "../fecha";
import {
  empresaInforme,
  exClienteIdDeNotas,
  fechaInformeCartera,
  letraCubiertaEnExtracto,
  tramosDeEventos,
  type PagoInforme,
} from "../informe-mes";
import { diasLaboradosMeta } from "./meta-dias";
import { acumularRecaudo, pagoEsDeExcliente, type FilaRecaudo, type PagoRecaudo } from "./recaudo";
import { letraInformeDeCarro } from "./letras-flota";

export type { FilaRecaudo };
import { listarCierresMes } from "../cierres-mes";
import { estadosCuentaPanelVivo } from "../estado-cuenta-cache";
import { metaCobranzaDeMes } from "../metas-cobranza";
import { eventosDeMarca } from "../eventos-marca";
import { fueraDeFlota } from "../pausa-productiva";
import { etiquetaSucursal } from "../sucursal";

export type FilaImproductivo = {
  fecha: string;
  carro: string;
  valorCuota: number;
  condicion: string;
  anio: number | null;
  dias: number;
};

export type FilaNoPago = {
  carro: string;
  cliente: string;
  cuotaDiaria: number;
  deudaCuota: number;
  deudaAcuerdos: number;
  otrasMultas: number;
};

export type FilaLetra = {
  empresa: "AL" | "KW" | "GOLD";
  letra: number;
  cantidad: number;
};

export type MovimientoSede = {
  fecha: string;
  tipo: "entrega" | "devolucion";
  sede: "PANAMA" | "CHORRERA" | null;
};

export type BloqueNoche = {
  empresa: "AL" | "KW" | "GOLD";
  cantidad: number;
  valor: number;
};

export type MesMovimiento = {
  mesIni: string;
  mesNombre: string;
  /** Día 27 del mes (corte del cuadro histórico), o fin de mes si es más corto. */
  corte27: string;
  entregasPanama: number;
  entregasChorrera: number;
  devoluciones: number;
};

export type DatosInformes = {
  desde: string;
  hasta: string;
  mesIni: string;
  mesFin: string;
  mesNombre: string;
  diasMesCalendario: number;
  recaudo: FilaRecaudo[];
  improductivos: FilaImproductivo[];
  movimientos: MovimientoSede[];
  historicoMeses: MesMovimiento[];
  noPagos: FilaNoPago[];
  meta: {
    mes: string;
    diasLaborados: number;
    diasMes: number;
    meta100: number | null;
    meta95: number | null;
    acumuladoReal: number;
    flota: number;
  };
  letras: FilaLetra[];
  noche: {
    fecha: string;
    noPago: BloqueNoche[];
    alDia: BloqueNoche[];
    improductivos: BloqueNoche[];
    recaudo: BloqueNoche[];
  };
};

const MESES = [
  "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
  "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
];

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

function lineas(raw: unknown): { tipo: string; aplicado: number }[] | null {
  if (!raw) return null;
  let o: unknown = raw;
  if (typeof raw === "string") {
    try {
      o = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (Array.isArray(o)) return o as { tipo: string; aplicado: number }[];
  if (o && typeof o === "object" && Array.isArray((o as { asignaciones?: unknown }).asignaciones)) {
    return (o as { asignaciones: { tipo: string; aplicado: number }[] }).asignaciones;
  }
  return null;
}

async function paginas<T>(
  leer: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  const tam = 1000;
  for (let desde = 0; ; desde += tam) {
    const { data, error } = await leer(desde, desde + tam - 1);
    if (error) throw new Error(error.message);
    const filas = data ?? [];
    out.push(...filas);
    if (filas.length < tam) break;
  }
  return out;
}

function empresaRecaudo(codigo: string | null | undefined): PagoRecaudo["empresa"] {
  const e = empresaInforme(codigo);
  if (e === "AUTOLUJO") return "AUTOLUJO";
  if (e === "KW") return "KOWUA";
  if (e === "GOLD") return "GOLD";
  return null;
}

function empresaCorta(codigo: string | null | undefined): PagoRecaudo["empresaCorta"] {
  const e = empresaInforme(codigo);
  if (e === "AUTOLUJO") return "AL";
  if (e === "KW") return "KW";
  if (e === "GOLD") return "GOLD";
  return null;
}

function sedeDeLugar(lugar: string | null | undefined): "PANAMA" | "CHORRERA" | null {
  const n = etiquetaSucursal(lugar);
  if (/chorrera/i.test(n)) return "CHORRERA";
  if (/juan|díaz|diaz|panam/i.test(n)) return "PANAMA";
  return null;
}

/** Entrega sin sucursal registrada: cuenta en Panamá para no perder el carro del total. */
function sedeEntrega(lugar: string | null | undefined): "PANAMA" | "CHORRERA" {
  return sedeDeLugar(lugar) ?? "PANAMA";
}

/**
 * Carros que cuentan en META / INFORME NOCHE.
 * Fuera: pagado/pérdida/terminación/entregado, sin placa, 9999 de prueba, GOLD con número raro (ej. "05").
 */
function cuentaEnFlotaInforme(v: {
  numero: string;
  placa?: string | null;
  estado: string;
  empresa?: { codigo?: string } | { codigo?: string }[] | null;
}): boolean {
  if (fueraDeFlota(v.estado)) return false;
  const numero = String(v.numero ?? "").trim();
  if (!numero || numero === "9999") return false;
  if (!(v.placa ?? "").trim()) return false;
  const emp = (uno(v.empresa)?.codigo ?? "").toUpperCase();
  if (emp === "GOLD" && !/^G\d+$/i.test(numero)) return false;
  return true;
}

function condicionDe(etiqueta: string | null | undefined, estado: string | null | undefined): string | null {
  const e = (etiqueta ?? "").toUpperCase();
  if (e === "CHAPISTERIA") return "CHAPISTERIA";
  if (e === "MECANICA" || e === "COLISION" || e === "GRUA") return "MECANICA";
  if (e === "X ENTREGAR") return "X ENTREGAR";
  if (e === "ALISTAMIENTO") return "ALISTAMIENTO";
  if (e === "ALMACENAMIENTO" || e === "OTROS" || e === "IMPRODUCTIVO") return "ALMACENAMIENTO";
  const est = (estado ?? "").toLowerCase();
  if (est === "chapisteria") return "CHAPISTERIA";
  if (est === "mantenimiento" || est === "mecanica" || est === "colision" || est === "grua") return "MECANICA";
  if (est === "por_entregar") return "X ENTREGAR";
  if (est === "improductivo" || est === "almacenamiento") return "ALMACENAMIENTO";
  if (est === "alistamiento") return "ALISTAMIENTO";
  return null;
}

function fechaPanamaDe(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Panama",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

/**
 * La salida es la ficha de ex cliente. Si no hay ficha, el día en que el carro
 * pasó al contrato siguiente. Sin ninguna de las dos, el cobro sigue en la empresa.
 */
async function marcarCobrosDeExcliente(
  sb: ReturnType<typeof createServerSupabase>,
  pagos: { pago: PagoInforme; contratoEstado: string; comoExcliente?: boolean }[],
) {
  for (const p of pagos) {
    if (p.contratoEstado === "ex_cliente") p.comoExcliente = true;
    else if (p.contratoEstado === "activo") p.comoExcliente = false;
  }
  const cerrados = pagos.filter(
    (p) => p.contratoEstado !== "activo" && p.contratoEstado !== "ex_cliente" && p.pago.contratoId,
  );
  const ids = [...new Set(cerrados.map((p) => p.pago.contratoId))];
  if (!ids.length) return;

  const salidaPorContrato = new Map<string, string>();
  const exRows = await paginas<{ contrato_id: string | null; created_at: string | null }>((a, b) =>
    sb.from("ex_clientes").select("contrato_id, created_at").in("contrato_id", ids).range(a, b),
  );
  for (const row of exRows) {
    if (!row.contrato_id || !row.created_at) continue;
    const dia = fechaPanamaDe(row.created_at);
    const prev = salidaPorContrato.get(row.contrato_id);
    if (!prev || dia < prev) salidaPorContrato.set(row.contrato_id, dia);
  }

  const sinFicha = ids.filter((id) => !salidaPorContrato.has(id));
  if (sinFicha.length) {
    const propios = await paginas<{ id: string; vehiculo_id: string | null; fecha_inicio: string | null }>((a, b) =>
      sb.from("contratos").select("id, vehiculo_id, fecha_inicio").in("id", sinFicha).range(a, b),
    );
    const vehIds = [...new Set(propios.map((c) => c.vehiculo_id).filter((id): id is string => Boolean(id)))];
    const hermanos = vehIds.length
      ? await paginas<{ vehiculo_id: string | null; fecha_inicio: string | null }>((a, b) =>
          sb.from("contratos").select("vehiculo_id, fecha_inicio").in("vehiculo_id", vehIds).range(a, b),
        )
      : [];
    for (const c of propios) {
      if (!c.vehiculo_id || !c.fecha_inicio) continue;
      const siguiente = hermanos
        .map((h) => (h.vehiculo_id === c.vehiculo_id ? h.fecha_inicio : null))
        .filter((f): f is string => Boolean(f && f > c.fecha_inicio!))
        .sort()[0];
      if (siguiente) salidaPorContrato.set(c.id, siguiente);
    }
  }

  for (const p of cerrados) {
    p.comoExcliente = pagoEsDeExcliente({
      contratoEstado: p.contratoEstado,
      fechaPago: p.pago.fecha,
      fechaSalida: salidaPorContrato.get(p.pago.contratoId) ?? null,
    });
  }
}

export async function cargarDatosInformes(desde: string, hasta: string): Promise<DatosInformes> {
  const sb = createServerSupabase();
  const mesIni = inicioMes(hasta);
  const mesFin = finMes(hasta);
  const mesNombre = MESES[Number(hasta.slice(5, 7)) - 1] ?? hasta.slice(0, 7);

  const tope = sumarDias(hasta, 1);
  const [cierres, pagosRaw] = await Promise.all([
    listarCierresMes(),
    paginas<Record<string, unknown>>((a, b) =>
      sb
        .from("pagos")
        .select(
          "contrato_id, fecha, pagado_at, monto, metodo, notas, rubro, asignaciones, estado_conciliacion, contrato:contratos(estado, empresa:empresas(codigo), vehiculo:vehiculos(numero, anio, estado, empresa:empresas(codigo)), cliente:clientes(nombre), letra_diaria)",
        )
        .in("estado_conciliacion", ["conciliado", "manual"])
        .gte("fecha", desde)
        .lte("fecha", tope)
        .range(a, b),
    ),
  ]);

  const pagos: {
    pago: PagoInforme;
    empresa: ReturnType<typeof empresaRecaudo>;
    empresaCorta: ReturnType<typeof empresaCorta>;
    contratoEstado: string;
    comoExcliente?: boolean;
  }[] = [];
  /**
   * Hizo un abono en la fecha del corte, a cualquier concepto.
   * Cuenta la fecha en que el equipo registró el pago y también el día contable
   * (12:00 → 11:59). Un pago de las 9 a. m. del 12 es pago del 12 para NO PAGOS,
   * aunque el recaudo lo deje en el 11. Domingo, acuerdo o mantenimiento también
   * sacan al carro: pagó algo, aunque siga debiendo letras.
   */
  const pagoEnCorte = new Set<string>();

  const exSinContrato: { exId: string; fechaGuardada: string; pagadoAt: string | null; pago: PagoInforme }[] = [];

  for (const row of pagosRaw) {
    const pagadoAt = (row.pagado_at as string | null) ?? null;
    const fechaGuardada = String(row.fecha).slice(0, 10);
    if (!row.contrato_id) {
      const exId = exClienteIdDeNotas((row.notas as string | null) ?? null);
      if (exId) {
        exSinContrato.push({
          exId,
          fechaGuardada,
          pagadoAt,
          pago: {
            contratoId: "",
            fecha: fechaGuardada,
            pagadoAt,
            monto: Number(row.monto) || 0,
            metodo: (row.metodo as string | null) ?? null,
            notas: (row.notas as string | null) ?? null,
            rubro: (row.rubro as string | null) ?? null,
            asignaciones: lineas(row.asignaciones),
          },
        });
      }
      continue;
    }
    const con = uno(row.contrato as {
      estado?: string;
      empresa?: { codigo?: string } | { codigo?: string }[] | null;
      vehiculo?: { empresa?: { codigo?: string } | { codigo?: string }[] | null } | null;
    } | null);
    const codEmpresa = uno(con?.empresa)?.codigo ?? uno(uno(con?.vehiculo)?.empresa)?.codigo ?? null;
    const pago: PagoInforme = {
      contratoId: String(row.contrato_id),
      fecha: fechaInformeCartera(pagadoAt, fechaGuardada, codEmpresa, cierres),
      pagadoAt,
      monto: Number(row.monto) || 0,
      metodo: (row.metodo as string | null) ?? null,
      notas: (row.notas as string | null) ?? null,
      rubro: (row.rubro as string | null) ?? null,
      asignaciones: lineas(row.asignaciones),
    };
    const estadoContrato = String(con?.estado ?? "activo");
    if (
      estadoContrato === "activo" &&
      (pago.fecha === hasta || fechaGuardada === hasta) &&
      pago.monto > 0.009
    ) {
      pagoEnCorte.add(pago.contratoId);
    }
    if (pago.fecha < desde || pago.fecha > hasta) continue;
    const emp = empresaRecaudo(codEmpresa);
    const corta = empresaCorta(codEmpresa);
    pagos.push({
      pago,
      empresa: emp,
      empresaCorta: corta,
      contratoEstado: estadoContrato,
    });
  }

  if (exSinContrato.length) {
    const exIds = [...new Set(exSinContrato.map((x) => x.exId))];
    const { data: exRows } = await sb
      .from("ex_clientes")
      .select("id, empresa:empresas(codigo)")
      .in("id", exIds);
    const empPorEx = new Map<string, string>();
    for (const r of exRows ?? []) {
      const emp = uno(r.empresa as { codigo?: string | null } | { codigo?: string | null }[] | null);
      if (emp?.codigo) empPorEx.set(String(r.id), emp.codigo);
    }
    for (const { exId, fechaGuardada, pagadoAt, pago } of exSinContrato) {
      const cod = empPorEx.get(exId) ?? null;
      if (!cod) continue;
      pago.fecha = fechaInformeCartera(pagadoAt, fechaGuardada, cod, cierres);
      if (pago.fecha < desde || pago.fecha > hasta) continue;
      pagos.push({
        pago,
        empresa: empresaRecaudo(cod),
        empresaCorta: empresaCorta(cod),
        contratoEstado: "ex_cliente",
        comoExcliente: true,
      });
    }
  }

  await marcarCobrosDeExcliente(sb, pagos);
  const recaudo = acumularRecaudo(pagos);

  // —— Improductivos día a día ——
  const vehs = await paginas<{
    id: string;
    numero: string;
    placa: string | null;
    anio: number | null;
    estado: string;
    empresa: { codigo: string } | { codigo: string }[] | null;
    contratos: { id: string; estado: string; fecha_inicio: string | null; letra_diaria: number | null }[] | null;
  }>((a, b) =>
    sb
      .from("vehiculos")
      .select(
        "id, numero, placa, anio, estado, empresa:empresas(codigo), contratos(id, estado, fecha_inicio, letra_diaria)",
      )
      .range(a, b),
  );

  const eventos = await eventosDeMarca(
    vehs.map((v) => v.id),
    "detalle.like.pausa-productiva:%,detalle.like.inactivo:%,detalle.like.caso-archivado:%,detalle.eq.retorno-productivo,detalle.eq.inactivo-anulado",
  );
  const porVeh = new Map<string, { fecha: string; detalle: string; created_at?: string }[]>();
  for (const ev of eventos) {
    const lista = porVeh.get(ev.vehiculo_id) ?? [];
    lista.push({ fecha: ev.fecha, detalle: ev.detalle, created_at: ev.created_at });
    porVeh.set(ev.vehiculo_id, lista);
  }

  const improductivos: FilaImproductivo[] = [];
  for (const v of vehs) {
    const contratos = v.contratos ?? [];
    const activo = contratos.find((c) => c.estado === "activo");
    const elegido =
      activo ??
      [...contratos].sort((a, b) => String(b.fecha_inicio ?? "").localeCompare(String(a.fecha_inicio ?? "")))[0];
    if (!elegido) continue;
    const tramos = tramosDeEventos(porVeh.get(v.id) ?? [], v.estado, elegido.id);
    const letra = Number(elegido.letra_diaria) || 0;
    for (let d = desde; d <= hasta; d = sumarDias(d, 1)) {
      const tramo = tramos.find((t) => t.desde <= d && (!t.hasta || t.hasta > d));
      const cond = tramo
        ? condicionDe(tramo.etiqueta, null)
        : v.estado === "activo"
          ? null
          : condicionDe(null, v.estado);
      if (!cond) continue;
      improductivos.push({
        fecha: d,
        carro: String(v.numero ?? "").trim() || "—",
        valorCuota: letra,
        condicion: cond,
        anio: v.anio == null ? null : Number(v.anio),
        dias: 1,
      });
    }
  }
  improductivos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.carro.localeCompare(b.carro));

  // —— Entregas / devoluciones (mes actual + 3 meses atrás para el histórico) ——
  // Entrega = cada contrato por fecha_inicio; la sede sale del evento tipo "contrato"
  // del mismo día (registrarEntrega). Sin sucursal → Panamá, para no perder el carro.
  // Devolución = sacar al cliente del carro: caso archivado, o evento tipo "devolucion"
  // (estado Entregado / hoja de vida). Un carro un día cuenta una sola vez.
  const histDesde = inicioMes(sumarDias(mesIni, -100));
  const histHasta = hasta < mesFin ? hasta : mesFin;
  const contratosMes = await paginas<{
    fecha_inicio: string;
    vehiculo_id: string;
  }>((a, b) =>
    sb
      .from("contratos")
      .select("fecha_inicio, vehiculo_id")
      .gte("fecha_inicio", histDesde)
      .lte("fecha_inicio", histHasta)
      .range(a, b),
  );
  const eventosMov = await paginas<{
    fecha: string;
    tipo: string;
    lugar: string | null;
    vehiculo_id: string;
    titulo: string | null;
    detalle: string | null;
  }>((a, b) =>
    sb
      .from("vehiculo_eventos")
      .select("fecha, tipo, lugar, vehiculo_id, titulo, detalle")
      .or("tipo.in.(contrato,devolucion),detalle.like.caso-archivado:%")
      .gte("fecha", histDesde)
      .lte("fecha", histHasta)
      .range(a, b),
  );
  const lugarEntrega = new Map<string, string | null>();
  const movimientos: MovimientoSede[] = [];
  const devolucionVistas = new Set<string>();
  for (const ev of eventosMov) {
    const fechaEv = ev.fecha.slice(0, 10);
    const det = ev.detalle ?? "";
    if (ev.tipo === "contrato" || /entrega/i.test(ev.titulo ?? "")) {
      if (!det.startsWith("caso-archivado:")) {
        lugarEntrega.set(`${ev.vehiculo_id}|${fechaEv}`, ev.lugar);
        continue;
      }
    }
    const esDevolucion =
      ev.tipo === "devolucion" ||
      det.startsWith("caso-archivado:") ||
      /devol/i.test(ev.titulo ?? "");
    if (!esDevolucion) continue;
    const clave = `${ev.vehiculo_id}|${fechaEv}`;
    if (devolucionVistas.has(clave)) continue;
    devolucionVistas.add(clave);
    movimientos.push({
      fecha: fechaEv,
      tipo: "devolucion",
      sede: sedeDeLugar(ev.lugar),
    });
  }
  for (const c of contratosMes) {
    const fecha = String(c.fecha_inicio).slice(0, 10);
    if (fecha > histHasta) continue;
    movimientos.push({
      fecha,
      tipo: "entrega",
      sede: sedeEntrega(lugarEntrega.get(`${c.vehiculo_id}|${fecha}`)),
    });
  }

  const historicoMeses: MesMovimiento[] = [];
  for (let i = 3; i >= 0; i--) {
    const y = Number(mesIni.slice(0, 4));
    const m = Number(mesIni.slice(5, 7)) - 1 - i;
    const dt = new Date(Date.UTC(y, m, 1));
    const mi = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const mf = finMes(mi);
    const corte27 = `${mi.slice(0, 8)}27`;
    const corte = corte27 <= mf ? corte27 : mf;
    const tope = mi === mesIni ? (hasta < corte ? hasta : corte) : corte;
    let ep = 0;
    let ec = 0;
    let dev = 0;
    for (const mov of movimientos) {
      if (mov.fecha < mi || mov.fecha > tope) continue;
      if (mov.tipo === "entrega") {
        if ((mov.sede ?? "PANAMA") === "CHORRERA") ec += 1;
        else ep += 1;
      } else {
        dev += 1;
      }
    }
    historicoMeses.push({
      mesIni: mi,
      mesNombre: MESES[Number(mi.slice(5, 7)) - 1] ?? mi,
      corte27: tope,
      entregasPanama: ep,
      entregasChorrera: ec,
      devoluciones: dev,
    });
  }

  // —— No pagos (corte = hasta) ——
  // Misma regla que INFORME NOCHE / manual: solo letra descubierta y sin abono
  // ese día. Acuerdos o multas viejas no meten al carro si la letra ya estaba en $0.
  // Taller / improductivo del día del corte (tramos) tampoco entra.
  const fueraProdEnCorte = new Set<string>();
  for (const v of vehs) {
    const contratos = v.contratos ?? [];
    const activoImpro = contratos.find((c) => c.estado === "activo");
    const elegidoImpro =
      activoImpro ??
      [...contratos].sort((a, b) =>
        String(b.fecha_inicio ?? "").localeCompare(String(a.fecha_inicio ?? "")),
      )[0];
    if (!elegidoImpro) continue;
    const tramos = tramosDeEventos(porVeh.get(v.id) ?? [], v.estado, elegidoImpro.id);
    const tramo = tramos.find((t) => t.desde <= hasta && (!t.hasta || t.hasta > hasta));
    const cond = tramo
      ? condicionDe(tramo.etiqueta, null)
      : condicionDe(null, v.estado);
    if (cond) fueraProdEnCorte.add(v.id);
  }

  const activos = await paginas<{
    id: string;
    letra_diaria: number | null;
    cliente: { nombre: string } | { nombre: string }[] | null;
    vehiculo:
      | { id: string; numero: string; estado: string }
      | { id: string; numero: string; estado: string }[]
      | null;
  }>((a, b) =>
    sb
      .from("contratos")
      .select("id, letra_diaria, cliente:clientes(nombre), vehiculo:vehiculos(id, numero, estado)")
      .eq("estado", "activo")
      .range(a, b),
  );
  const idsActivos = activos.map((c) => c.id);
  const saldoMap = new Map<string, number>();
  const acuerdoMap = new Map<string, number>();
  const multaMap = new Map<string, number>();
  for (let i = 0; i < idsActivos.length; i += 80) {
    const lote = idsActivos.slice(i, i + 80);
    const [saldos, acuerdos, multas] = await Promise.all([
      sb.from("vw_saldo_contrato").select("contrato_id, saldo_actual").in("contrato_id", lote),
      sb.from("acuerdos").select("contrato_id, saldo").eq("activo", true).in("contrato_id", lote),
      sb
        .from("cargos")
        .select("contrato_id, monto, tipo, concepto")
        .in("contrato_id", lote)
        .in("tipo", ["multa", "recargo", "otras"]),
    ]);
    for (const s of (saldos.data ?? []) as { contrato_id: string; saldo_actual: number }[]) {
      saldoMap.set(s.contrato_id, Number(s.saldo_actual) || 0);
    }
    for (const a of (acuerdos.data ?? []) as { contrato_id: string; saldo: number }[]) {
      acuerdoMap.set(a.contrato_id, r2((acuerdoMap.get(a.contrato_id) ?? 0) + (Number(a.saldo) || 0)));
    }
    for (const m of (multas.data ?? []) as {
      contrato_id: string;
      monto: number;
      tipo: string;
      concepto: string | null;
    }[]) {
      const et = `${m.tipo} ${m.concepto ?? ""}`.toLowerCase();
      if (!/multa|recargo|tarde|panapass|menor|exceso/.test(et)) continue;
      if (/acuerdo|abono|renta|letra|domingo/.test(et) && !/multa|recargo|tarde/.test(et)) continue;
      multaMap.set(m.contrato_id, r2((multaMap.get(m.contrato_id) ?? 0) + (Number(m.monto) || 0)));
    }
  }

  // Día ya cerrado: el saldo de hoy trae letras de después. NO PAGOS y NOCHE
  // usan el libro al cierre de `hasta` (se devuelven cargos y pagos posteriores).
  // Un pago de la mañana siguiente que el corte de las 12:00 deja en `hasta` se queda.
  if (hasta < hoyPanama()) {
    const cargosDespues = new Map<string, number>();
    const pagosDespues = new Map<string, number>();
    for (let i = 0; i < idsActivos.length; i += 80) {
      const lote = idsActivos.slice(i, i + 80);
      const [cargosTail, pagosTail] = await Promise.all([
        paginas<{ contrato_id: string; monto: number }>((a, b) =>
          sb
            .from("cargos")
            .select("contrato_id, monto")
            .in("contrato_id", lote)
            .gt("fecha", hasta)
            .range(a, b),
        ),
        paginas<Record<string, unknown>>((a, b) =>
          sb
            .from("pagos")
            .select(
              "contrato_id, fecha, pagado_at, monto, contrato:contratos(empresa:empresas(codigo), vehiculo:vehiculos(empresa:empresas(codigo)))",
            )
            .in("contrato_id", lote)
            .in("estado_conciliacion", ["conciliado", "manual"])
            .gt("fecha", hasta)
            .range(a, b),
        ),
      ]);
      for (const c of cargosTail) {
        cargosDespues.set(
          c.contrato_id,
          r2((cargosDespues.get(c.contrato_id) ?? 0) + (Number(c.monto) || 0)),
        );
      }
      for (const p of pagosTail) {
        const con = uno(
          p.contrato as {
            empresa?: { codigo?: string } | { codigo?: string }[] | null;
            vehiculo?: {
              empresa?: { codigo?: string } | { codigo?: string }[] | null;
            } | null;
          } | null,
        );
        const cod =
          uno(con?.empresa)?.codigo ?? uno(uno(con?.vehiculo)?.empresa)?.codigo ?? null;
        const dia = fechaInformeCartera(
          (p.pagado_at as string | null) ?? null,
          String(p.fecha).slice(0, 10),
          cod,
          cierres,
        );
        if (dia <= hasta) continue;
        pagosDespues.set(
          String(p.contrato_id),
          r2((pagosDespues.get(String(p.contrato_id)) ?? 0) + (Number(p.monto) || 0)),
        );
      }
    }
    for (const id of idsActivos) {
      saldoMap.set(
        id,
        r2((saldoMap.get(id) ?? 0) - (cargosDespues.get(id) ?? 0) + (pagosDespues.get(id) ?? 0)),
      );
    }
  }

  /** Extracto de hoy: letra cubierta / monto por cobrar. Una sola lectura para NO PAGOS y NOCHE. */
  const letraPorCobrarHoy = new Map<string, number>();
  if (hasta === hoyPanama()) {
    const panel = await estadosCuentaPanelVivo();
    for (const e of panel) {
      if (letraCubiertaEnExtracto(e)) {
        letraPorCobrarHoy.set(e.contratoId, 0);
        continue;
      }
      const deLinea = (e.lineasCobro ?? [])
        .filter((l) => !l.aviso && l.etiqueta === "cuenta")
        .reduce((s, l) => s + (Number(l.monto) || 0), 0);
      const cuenta = deLinea > 0.009 ? deLinea : Math.max(Number(e.cuenta) || 0, 0);
      letraPorCobrarHoy.set(e.contratoId, cuenta);
    }
  }

  const noPagos: FilaNoPago[] = [];
  for (const c of activos) {
    const veh = uno(c.vehiculo);
    if (!veh || veh.estado !== "activo") continue;
    if (fueraProdEnCorte.has(veh.id)) continue;
    if (condicionDe(null, veh.estado)) continue;
    if (pagoEnCorte.has(c.id)) continue;
    if (letraPorCobrarHoy.has(c.id) && letraPorCobrarHoy.get(c.id)! <= 0.009) continue;
    const saldo = saldoMap.get(c.id) ?? 0;
    const acuerdos = acuerdoMap.get(c.id) ?? 0;
    const otras = multaMap.get(c.id) ?? 0;
    // Letra al cierre de `hasta` (saldo de ese día menos acuerdos abiertos).
    // Si la letra ya estaba en $0 / adelantada, no es NO PAGO aunque haya acuerdo o multa.
    let deudaCuota: number;
    if (letraPorCobrarHoy.has(c.id)) {
      deudaCuota = letraPorCobrarHoy.get(c.id)!;
    } else {
      deudaCuota = r2(Math.max(saldo - acuerdos, 0));
    }
    if (deudaCuota <= 0.009) continue;
    noPagos.push({
      carro: String(veh.numero ?? "").trim() || "—",
      cliente: String(uno(c.cliente)?.nombre ?? "").trim() || "—",
      cuotaDiaria: Number(c.letra_diaria) || 0,
      deudaCuota,
      deudaAcuerdos: acuerdos,
      otrasMultas: otras,
    });
  }
  noPagos.sort((a, b) => a.carro.localeCompare(b.carro, undefined, { numeric: true }));

  // —— Letras reales ——
  const letrasCorr = new Map<string, FilaLetra>();
  for (const v of vehs) {
    if (!cuentaEnFlotaInforme(v)) continue;
    const emp = empresaCorta(uno(v.empresa)?.codigo ?? null);
    if (!emp) continue;
    // Todos los carros de la flota, también taller, alistamiento y los que quedaron sin contrato.
    const letra = letraInformeDeCarro(v.contratos);
    const clave = `${emp}|${letra}`;
    const cur = letrasCorr.get(clave) ?? { empresa: emp, letra, cantidad: 0 };
    cur.cantidad += 1;
    letrasCorr.set(clave, cur);
  }
  const letras = [...letrasCorr.values()].sort(
    (a, b) => a.empresa.localeCompare(b.empresa) || a.letra - b.letra,
  );

  // —— Meta ——
  const metaRow = await metaCobranzaDeMes(hasta);
  const diasMes = diasHabilesEnRango(mesIni, mesFin);
  // El tablero cuenta el día de hoy: el recaudo de hoy ya está en el acumulado.
  const diasLaborados = diasLaboradosMeta(mesIni, hasta, hoyPanama());
  const acumuladoReal = r2(
    pagos.filter((p) => p.pago.fecha >= mesIni && p.pago.fecha <= hasta).reduce((s, p) => s + p.pago.monto, 0),
  );
  // FLOTA X MES = misma base que INFORME NOCHE (sin pruebas ni fantasmas).
  const flotaVehs = vehs.filter((v) => cuentaEnFlotaInforme(v));
  const flota = flotaVehs.length;
  const meta100 = metaRow?.meta100 ?? null;

  // —— Informe noche (corte = hasta) ——
  // Misma regla que NO PAGOS del diario:
  // Ventana 12:00 del día anterior → 11:59 del día del corte.
  // AL DÍA = abonó algo en esa ventana (cualquier concepto), o al cierre
  //   la letra ya estaba en $0 / adelantada (“nada que cobrar”).
  //   Si el corte es hoy, manda el extracto.
  // NO PAGO = no abonó nada en la ventana y al cierre debía.
  // IMPRODUCTIVOS = mecánica, chapistería, por entregar, etc.
  const nocheEmp: ("AL" | "KW" | "GOLD")[] = ["AL", "KW", "GOLD"];
  const noPagoN: Record<string, BloqueNoche> = Object.fromEntries(
    nocheEmp.map((e) => [e, { empresa: e, cantidad: 0, valor: 0 }]),
  );
  const alDiaN: Record<string, BloqueNoche> = Object.fromEntries(
    nocheEmp.map((e) => [e, { empresa: e, cantidad: 0, valor: 0 }]),
  );
  const improN: Record<string, BloqueNoche> = Object.fromEntries(
    nocheEmp.map((e) => [e, { empresa: e, cantidad: 0, valor: 0 }]),
  );
  const recaudoN: Record<string, BloqueNoche> = Object.fromEntries(
    nocheEmp.map((e) => [e, { empresa: e, cantidad: 0, valor: 0 }]),
  );

  for (const v of flotaVehs) {
    const emp = empresaCorta(uno(v.empresa)?.codigo ?? null);
    if (!emp) continue;
    const activo = (v.contratos ?? []).find((c) => c.estado === "activo");
    const letra = Number(activo?.letra_diaria) || 0;
    const cond = condicionDe(null, v.estado);
    // Sin contrato activo (libre / por asignar) o en taller/improductivo → IMPRODUCTIVOS.
    if (cond || !activo) {
      improN[emp].cantidad += 1;
      improN[emp].valor = r2(improN[emp].valor + letra);
      continue;
    }
    if (v.estado !== "activo") continue;

    const abonoLetra = pagoEnCorte.has(activo.id);
    let debeLetra: number;
    if (letraPorCobrarHoy.has(activo.id)) {
      debeLetra = letraPorCobrarHoy.get(activo.id)!;
    } else {
      // Fecha pasada: libro de letra al cierre de ese día (saldo − acuerdos).
      debeLetra = Math.max((saldoMap.get(activo.id) ?? 0) - (acuerdoMap.get(activo.id) ?? 0), 0);
    }

    // Misma regla que el diario alineado al extracto.
    if (abonoLetra || debeLetra <= 0.009) {
      alDiaN[emp].cantidad += 1;
      alDiaN[emp].valor = r2(alDiaN[emp].valor + letra);
    } else {
      noPagoN[emp].cantidad += 1;
      noPagoN[emp].valor = r2(noPagoN[emp].valor + debeLetra);
    }
  }
  for (const p of pagos) {
    if (p.pago.fecha !== hasta || !p.empresaCorta || p.contratoEstado !== "activo") continue;
    recaudoN[p.empresaCorta].cantidad += 1;
    recaudoN[p.empresaCorta].valor = r2(recaudoN[p.empresaCorta].valor + p.pago.monto);
  }

  return {
    desde,
    hasta,
    mesIni,
    mesFin,
    mesNombre,
    diasMesCalendario: Number(mesFin.slice(8, 10)),
    recaudo,
    improductivos,
    movimientos,
    historicoMeses,
    noPagos,
    meta: {
      mes: mesIni,
      diasLaborados,
      diasMes,
      meta100,
      meta95: meta100 != null ? r2(meta100 * 0.95) : null,
      acumuladoReal,
      flota,
    },
    letras,
    noche: {
      fecha: hasta,
      noPago: nocheEmp.map((e) => noPagoN[e]),
      alDia: nocheEmp.map((e) => alDiaN[e]),
      improductivos: nocheEmp.map((e) => improN[e]),
      recaudo: nocheEmp.map((e) => recaudoN[e]),
    },
  };
}
