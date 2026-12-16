import { createServerSupabase } from "@/lib/supabase/server";
import { listarCierresMes, type CierreMesCartera } from "./cierres-mes";
import { estadosCuentaPanelVivo } from "./estado-cuenta-cache";
import { hoyPanama, sumarDias } from "./fecha";
import { metaCobranzaDeMes } from "./metas-cobranza";
import {
  empresaInforme,
  exClienteIdDeNotas,
  fechaInformeCartera,
  filasDeIngresos,
  filasDePagosExClientes,
  aplicarDetalleExtracto,
  detalleDesdeExtracto,
  detalleDesdeSaldoCierre,
  filasDelInforme,
  metaDelInforme,
  tramosDeEventos,
  unirIngresos,
  type CargoInforme,
  type CarroInforme,
  type FilaInforme,
  type MetaInforme,
  type PagoInforme,
} from "./informe-mes";
import { libroInforme } from "./informe-xlsx";
import { ingresosEmpresa } from "./ingresos-empresa";
import { esExtension } from "./extension";

type Sb = ReturnType<typeof createServerSupabase>;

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

async function contratosActivos(sb: Sb): Promise<CarroInforme[]> {
  const filas = await paginas<Record<string, unknown>>((a, b) =>
    sb
      .from("contratos")
      .select(
        "id, fecha_inicio, vehiculo:vehiculos(id, numero, estado, empresa:empresas(codigo)), cliente:clientes(nombre)",
      )
      .eq("estado", "activo")
      .range(a, b),
  );
  return filas.map(carroDe).filter((c): c is CarroInforme => Boolean(c));
}

// Improductivo, taller y por entregar. Si el contrato sigue activo ya entra
// arriba. Si no, se toma el más reciente para que el saldo igual salga.
const ESTADOS_IMPRODUCTIVOS = [
  "improductivo",
  "por_entregar",
  "chapisteria",
  "mantenimiento",
  "alistamiento",
  "almacenamiento",
] as const;

const SEL_CONTRATO =
  "id, estado, fecha_inicio, vehiculo_id, vehiculo:vehiculos(id, numero, estado, empresa:empresas(codigo)), cliente:clientes(nombre)";

async function contratosImproductivos(sb: Sb): Promise<CarroInforme[]> {
  const vehs = await paginas<{ id: string }>((a, b) =>
    sb.from("vehiculos").select("id").in("estado", [...ESTADOS_IMPRODUCTIVOS]).range(a, b),
  );
  const ids = vehs.map((v) => v.id);
  if (!ids.length) return [];

  type Fila = Record<string, unknown> & { estado?: string; fecha_inicio?: string | null; vehiculo_id?: string };
  const filas: Fila[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    const lote = ids.slice(i, i + 80);
    const { data, error } = await sb.from("contratos").select(SEL_CONTRATO).in("vehiculo_id", lote);
    if (error) throw new Error(error.message);
    filas.push(...((data ?? []) as Fila[]));
  }

  const porVeh = new Map<string, Fila[]>();
  for (const row of filas) {
    const vehiculoId = String(row.vehiculo_id ?? "");
    if (!vehiculoId) continue;
    const lista = porVeh.get(vehiculoId) ?? [];
    lista.push(row);
    porVeh.set(vehiculoId, lista);
  }

  const out: CarroInforme[] = [];
  for (const lista of porVeh.values()) {
    const activo = lista.find((c) => c.estado === "activo");
    const elegido =
      activo ??
      [...lista].sort((a, b) => String(b.fecha_inicio ?? "").localeCompare(String(a.fecha_inicio ?? "")))[0];
    if (!elegido) continue;
    const carro = carroDe(elegido);
    if (carro) out.push(carro);
  }
  return out;
}

function carroDe(row: Record<string, unknown>): CarroInforme | null {
  const veh = uno(row.vehiculo as { id?: string | null; numero?: string | null; estado?: string | null; empresa?: unknown } | null);
  const emp = uno(veh?.empresa as { codigo?: string | null } | null);
  const cli = uno(row.cliente as { nombre?: string | null } | null);
  const numero = String(veh?.numero ?? "").trim();
  const empresa = empresaInforme(emp?.codigo ?? null);
  if (!numero || !empresa) return null;
  return {
    id: String(row.id),
    numero,
    empresa,
    conductor: String(cli?.nombre ?? "").trim() || "Sin nombre",
    desdeContrato: String(row.fecha_inicio ?? ""),
    vehiculoId: String(veh?.id ?? ""),
    estadoVehiculo: String(veh?.estado ?? ""),
  };
}

async function contratosPorId(sb: Sb, ids: string[]): Promise<CarroInforme[]> {
  const out: CarroInforme[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    const lote = ids.slice(i, i + 80);
    const { data, error } = await sb
      .from("contratos")
      .select("id, fecha_inicio, vehiculo:vehiculos(id, numero, estado, empresa:empresas(codigo)), cliente:clientes(nombre)")
      .in("id", lote);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      const carro = carroDe(row as Record<string, unknown>);
      if (carro) out.push(carro);
    }
  }
  return out;
}

function cargoDe(c: Record<string, unknown>): CargoInforme {
  return {
    contratoId: String(c.contrato_id),
    fecha: String(c.fecha).slice(0, 10),
    tipo: String(c.tipo ?? ""),
    concepto: (c.concepto as string | null) ?? null,
    codigo: (c.concepto_codigo as string | null) ?? null,
    monto: Number(c.monto) || 0,
    acuerdoId: (c.acuerdo_id as string | null) ?? null,
  };
}

/** El cargo espejo dice "Acuerdo de pago". Si el plan es extensión, el informe usa esa descripción. */
async function nombrarExtensiones(sb: Sb, cargos: CargoInforme[]): Promise<void> {
  const ids = [...new Set(cargos.map((c) => c.acuerdoId).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  const desc = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 80) {
    const lote = ids.slice(i, i + 80);
    const { data, error } = await sb.from("acuerdos").select("id, descripcion").in("id", lote);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { id: string; descripcion: string | null }[]) {
      if (esExtension(r.descripcion)) desc.set(r.id, String(r.descripcion).trim());
    }
  }
  for (const c of cargos) {
    const nombre = c.acuerdoId ? desc.get(c.acuerdoId) : null;
    if (nombre) c.concepto = nombre;
  }
}

async function cargosEntre(sb: Sb, desde: string | null, hasta: string | null): Promise<CargoInforme[]> {
  const filas = await paginas<Record<string, unknown>>((a, b) => {
    let q = sb.from("cargos").select("contrato_id, fecha, tipo, concepto, concepto_codigo, monto, acuerdo_id");
    if (desde) q = q.gte("fecha", desde);
    if (hasta) q = q.lte("fecha", hasta);
    return q.range(a, b);
  });
  return filas.map(cargoDe);
}

function empresaDePagoRow(p: Record<string, unknown>): string | null {
  const con = uno(
    p.contrato as
      | {
          empresa?: { codigo?: string | null } | { codigo?: string | null }[] | null;
          vehiculo?: { empresa?: { codigo?: string | null } | { codigo?: string | null }[] | null } | null;
        }
      | null,
  );
  return uno(con?.empresa)?.codigo ?? uno(uno(con?.vehiculo)?.empresa)?.codigo ?? null;
}

function pagoInformeDe(
  p: Record<string, unknown>,
  empresa?: string | null,
  cierres?: CierreMesCartera[] | null,
): PagoInforme {
  const guardada = String(p.fecha).slice(0, 10);
  const pagadoAt = (p.pagado_at as string | null) ?? null;
  const emp = empresa ?? empresaDePagoRow(p);
  return {
    contratoId: String(p.contrato_id),
    fecha: fechaInformeCartera(pagadoAt, guardada, emp, cierres),
    pagadoAt,
    monto: Number(p.monto) || 0,
    metodo: (p.metodo as string | null) ?? null,
    notas: (p.notas as string | null) ?? null,
    rubro: (p.rubro as string | null) ?? null,
    asignaciones: lineas(p.asignaciones),
  };
}

async function pagosEntre(
  sb: Sb,
  desde: string | null,
  hasta: string | null,
  cierres: CierreMesCartera[],
): Promise<PagoInforme[]> {
  const tope = hasta ? sumarDias(hasta, 1) : null;
  const filas = await paginas<Record<string, unknown>>((a, b) => {
    let q = sb
      .from("pagos")
      .select(
        "contrato_id, fecha, pagado_at, monto, metodo, notas, rubro, asignaciones, estado_conciliacion, contrato:contratos(empresa:empresas(codigo), vehiculo:vehiculos(empresa:empresas(codigo)))",
      )
      .in("estado_conciliacion", ["conciliado", "manual"]);
    if (desde) q = q.gte("fecha", desde);
    if (tope) q = q.lte("fecha", tope);
    return q.range(a, b);
  });
  return filas
    .filter((p) => p.contrato_id)
    .map((p) => pagoInformeDe(p, undefined, cierres))
    .filter((p) => (!desde || p.fecha >= desde) && (!hasta || p.fecha <= hasta));
}

async function ponerTramos(sb: Sb, carros: CarroInforme[]): Promise<void> {
  const ids = [...new Set(carros.map((c) => c.vehiculoId).filter((id): id is string => Boolean(id)))];
  const eventos = new Map<string, { fecha: string; detalle: string; created_at?: string }[]>();
  for (let i = 0; i < ids.length; i += 80) {
    const lote = ids.slice(i, i + 80);
    const filas = await paginas<Record<string, unknown>>((a, b) =>
      sb
        .from("vehiculo_eventos")
        .select("vehiculo_id, fecha, detalle, created_at")
        .in("vehiculo_id", lote)
        .or(
          "detalle.like.pausa-productiva:%,detalle.like.inactivo:%,detalle.like.caso-archivado:%,detalle.eq.retorno-productivo,detalle.eq.inactivo-anulado",
        )
        .range(a, b),
    );
    for (const row of filas) {
      const id = String(row.vehiculo_id ?? "");
      if (!id) continue;
      const lista = eventos.get(id) ?? [];
      lista.push({
        fecha: String(row.fecha ?? ""),
        detalle: String(row.detalle ?? ""),
        created_at: (row.created_at as string | null) ?? undefined,
      });
      eventos.set(id, lista);
    }
  }
  for (const carro of carros) {
    carro.tramos = tramosDeEventos(eventos.get(carro.vehiculoId ?? "") ?? [], carro.estadoVehiculo, carro.id);
  }
}

async function antesDelMes(
  sb: Sb,
  carros: CarroInforme[],
  desde: string,
  cierres: CierreMesCartera[],
): Promise<{ cargos: CargoInforme[]; pagos: PagoInforme[] }> {
  const ids = carros.map((c) => c.id);
  const empPorContrato = new Map(carros.map((c) => [c.id, c.empresa]));
  const cargos: CargoInforme[] = [];
  const pagos: PagoInforme[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    const lote = ids.slice(i, i + 80);
    const [c, p] = await Promise.all([
      paginas<Record<string, unknown>>((a, b) =>
        sb
          .from("cargos")
          .select("contrato_id, fecha, tipo, concepto, concepto_codigo, monto, acuerdo_id")
          .in("contrato_id", lote)
          .lt("fecha", desde)
          .range(a, b),
      ),
      paginas<Record<string, unknown>>((a, b) =>
        sb
          .from("pagos")
          .select("contrato_id, fecha, pagado_at, monto, metodo, notas, rubro, asignaciones")
          .in("contrato_id", lote)
          .in("estado_conciliacion", ["conciliado", "manual"])
          .lte("fecha", desde)
          .range(a, b),
      ),
    ]);
    for (const row of c) cargos.push(cargoDe(row));
    for (const row of p) {
      const emp = empPorContrato.get(String(row.contrato_id)) ?? null;
      const pago = pagoInformeDe(row, emp, cierres);
      if (pago.fecha < desde) pagos.push(pago);
    }
  }
  return { cargos, pagos };
}

async function pagosExClientesEntre(
  sb: Sb,
  desde: string,
  hasta: string,
  cierres: CierreMesCartera[],
): Promise<FilaInforme[]> {
  const tope = sumarDias(hasta, 1);
  const filas = await paginas<Record<string, unknown>>((a, b) =>
    sb
      .from("pagos")
      .select("fecha, pagado_at, monto, metodo, notas")
      .is("contrato_id", null)
      .in("estado_conciliacion", ["conciliado", "manual"])
      .ilike("notas", "%EX_CLIENTE:%")
      .gte("fecha", desde)
      .lte("fecha", tope)
      .range(a, b),
  );
  const conEx = filas
    .map((p) => {
      const exId = exClienteIdDeNotas(p.notas as string | null);
      if (!exId) return null;
      return {
        exId,
        fechaGuardada: String(p.fecha).slice(0, 10),
        pagadoAt: (p.pagado_at as string | null) ?? null,
        monto: Number(p.monto) || 0,
        metodo: (p.metodo as string | null) ?? null,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  if (!conEx.length) return [];

  const exIds = [...new Set(conEx.map((x) => x.exId))];
  const { data: exRows } = await sb
    .from("ex_clientes")
    .select("id, nombre, carro, empresa:empresas(codigo)")
    .in("id", exIds);
  const porEx = new Map<string, { nombre: string; carro: string; empresa: string }>();
  for (const r of exRows ?? []) {
    const emp = uno(r.empresa as { codigo?: string | null } | { codigo?: string | null }[] | null);
    porEx.set(String(r.id), {
      nombre: String(r.nombre ?? "").trim() || "Ex cliente",
      carro: String(r.carro ?? "").trim(),
      empresa: String(emp?.codigo ?? ""),
    });
  }
  return filasDePagosExClientes(
    conEx
      .map((x) => {
        const info = porEx.get(x.exId);
        if (!info || !info.empresa) return null;
        const fecha = fechaInformeCartera(x.pagadoAt, x.fechaGuardada, info.empresa, cierres);
        if (fecha < desde || fecha > hasta) return null;
        return {
          fecha,
          pagadoAt: x.pagadoAt,
          empresa: info.empresa,
          carro: info.carro,
          conductor: info.nombre,
          monto: x.monto,
          metodo: x.metodo,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x)),
  );
}

export async function datosInforme(
  desde: string,
  hasta: string,
): Promise<{ filas: FilaInforme[]; meta: MetaInforme; cuotaExtracto: Map<string, number> }> {
  const sb = createServerSupabase();
  const cierres = await listarCierresMes();
  const [activos, improductivos, delMesCargos, delMesPagos, filasExClientes, metaRow] = await Promise.all([
    contratosActivos(sb),
    contratosImproductivos(sb),
    cargosEntre(sb, desde, hasta),
    pagosEntre(sb, desde, hasta, cierres),
    pagosExClientesEntre(sb, desde, hasta, cierres),
    metaCobranzaDeMes(hasta),
  ]);
  const porId = new Map(activos.map((c) => [c.id, c]));
  for (const carro of improductivos) if (!porId.has(carro.id)) porId.set(carro.id, carro);
  const faltan = new Set<string>();
  for (const c of delMesCargos) if (!porId.has(c.contratoId)) faltan.add(c.contratoId);
  for (const p of delMesPagos) if (!porId.has(p.contratoId)) faltan.add(p.contratoId);
  if (faltan.size) {
    for (const carro of await contratosPorId(sb, [...faltan])) porId.set(carro.id, carro);
  }
  const carros = [...porId.values()];
  const [previo] = await Promise.all([
    antesDelMes(sb, carros, desde, cierres),
    ponerTramos(sb, carros),
  ]);
  const cargos = [...previo.cargos, ...delMesCargos];
  await nombrarExtensiones(sb, cargos);
  const filas = filasDelInforme(
    carros,
    cargos,
    [...previo.pagos, ...delMesPagos],
    desde,
    hasta,
  );
  const cuotaExtracto = await alinearDetallesInforme(filas, carros, desde, hasta, cierres);
  const ingresos = await ingresosEmpresa(desde, hasta);
  const conIngreso = unirIngresos(filas, [...filasExClientes, ...filasDeIngresos(ingresos.filas)]);
  const flota = new Set(conIngreso.filter((f) => f.carro.trim()).map((f) => `${f.empresa}|${f.carro}`)).size;
  return {
    filas: conIngreso,
    meta: metaDelInforme(desde, hasta, metaRow?.meta100 ?? null, metaRow?.nota ?? null, flota),
    cuotaExtracto,
  };
}

function r2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function claveCarro(empresa: string, numero: string): string {
  return `${empresa}|${numero.trim()}`;
}

/** Saldo y acuerdos al cierre de `corte` (misma idea que INFORME NOCHE). */
async function saldosAlCierre(
  sb: Sb,
  contratoIds: string[],
  corte: string,
  cierres: CierreMesCartera[],
): Promise<Map<string, { saldo: number; acuerdos: number }>> {
  const saldoMap = new Map<string, number>();
  const acuerdoMap = new Map<string, number>();
  for (let i = 0; i < contratoIds.length; i += 80) {
    const lote = contratoIds.slice(i, i + 80);
    const [saldos, acuerdos] = await Promise.all([
      sb.from("vw_saldo_contrato").select("contrato_id, saldo_actual").in("contrato_id", lote),
      sb.from("acuerdos").select("contrato_id, saldo").eq("activo", true).in("contrato_id", lote),
    ]);
    for (const s of (saldos.data ?? []) as { contrato_id: string; saldo_actual: number }[]) {
      saldoMap.set(s.contrato_id, Number(s.saldo_actual) || 0);
    }
    for (const a of (acuerdos.data ?? []) as { contrato_id: string; saldo: number }[]) {
      acuerdoMap.set(
        a.contrato_id,
        r2((acuerdoMap.get(a.contrato_id) ?? 0) + (Number(a.saldo) || 0)),
      );
    }
  }

  const hoy = hoyPanama();
  if (corte < hoy) {
    const cargosDespues = new Map<string, number>();
    const pagosDespues = new Map<string, number>();
    for (let i = 0; i < contratoIds.length; i += 80) {
      const lote = contratoIds.slice(i, i + 80);
      const [cargosTail, pagosTail] = await Promise.all([
        paginas<{ contrato_id: string; monto: number }>((a, b) =>
          sb
            .from("cargos")
            .select("contrato_id, monto")
            .in("contrato_id", lote)
            .gt("fecha", corte)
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
            .gt("fecha", corte)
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
        const emp = empresaDePagoRow(p);
        const dia = fechaInformeCartera(
          (p.pagado_at as string | null) ?? null,
          String(p.fecha).slice(0, 10),
          emp,
          cierres,
        );
        if (dia <= corte) continue;
        pagosDespues.set(
          String(p.contrato_id),
          r2((pagosDespues.get(String(p.contrato_id)) ?? 0) + (Number(p.monto) || 0)),
        );
      }
    }
    for (const id of contratoIds) {
      saldoMap.set(
        id,
        r2((saldoMap.get(id) ?? 0) - (cargosDespues.get(id) ?? 0) + (pagosDespues.get(id) ?? 0)),
      );
    }
  }

  const out = new Map<string, { saldo: number; acuerdos: number }>();
  for (const id of contratoIds) {
    out.set(id, {
      saldo: saldoMap.get(id) ?? 0,
      acuerdos: acuerdoMap.get(id) ?? 0,
    });
  }
  return out;
}

/**
 * DETALLES:
 * - Día de hoy → extracto vivo (estado de cuenta / totalCobrarHoy).
 * - Día ya cerrado → saldo al corte de esa fecha (NOCHE), NO el extracto de hoy.
 *   Usar el de hoy en un informe del 14 dejaba NO PAGO a quien ese día estaba al día.
 * Improductivo/taller (tramos) no se pisan.
 */
async function alinearDetallesInforme(
  filas: FilaInforme[],
  carros: CarroInforme[],
  desde: string,
  hasta: string,
  cierres: CierreMesCartera[],
): Promise<Map<string, number>> {
  const cuotaExtracto = new Map<string, number>();
  const hoy = hoyPanama();
  const sb = createServerSupabase();

  // —— Hoy: panel ——
  const filasHoy = filas.filter((f) => f.fecha === hoy);
  if (filasHoy.length && hoy >= desde && hoy <= hasta) {
    const panel = await estadosCuentaPanelVivo();
    const estadoHoy = new Map<
      string,
      "ADELANTADO" | "AL DIA" | "NO PAGO" | "IMPRODUCTIVO"
    >();
    for (const e of panel) {
      const emp = empresaInforme(e.empresa);
      const carro = String(e.vehiculoNumero ?? "").trim();
      if (!emp || !carro) continue;
      const key = claveCarro(emp, carro);
      const det = detalleDesdeExtracto(e);
      estadoHoy.set(key, det);
      if (det === "ADELANTADO" || det === "AL DIA" || det === "IMPRODUCTIVO") {
        cuotaExtracto.set(key, 0);
      } else {
        const deLinea = (e.lineasCobro ?? [])
          .filter((l) => !l.aviso && l.etiqueta === "cuenta")
          .reduce((s, l) => s + (Number(l.monto) || 0), 0);
        const cuenta =
          deLinea > 0.009
            ? deLinea
            : Math.max(Number(e.totalCobrarHoy) || Number(e.cuenta) || 0, 0);
        cuotaExtracto.set(key, Math.round(cuenta * 100) / 100);
      }
    }
    aplicarDetalleExtracto(filasHoy, estadoHoy);
  }

  // —— Días cerrados: saldo al corte de cada fecha ——
  const fechasCerradas = [...new Set(filas.map((f) => f.fecha).filter((f) => f < hoy))].sort();
  if (!fechasCerradas.length) return cuotaExtracto;

  const ids = [...new Set(carros.map((c) => c.id).filter(Boolean))];
  if (!ids.length) return cuotaExtracto;

  for (const corte of fechasCerradas) {
    const libros = await saldosAlCierre(sb, ids, corte, cierres);
    const estadoCorte = new Map<
      string,
      "ADELANTADO" | "AL DIA" | "NO PAGO" | "IMPRODUCTIVO"
    >();
    for (const c of carros) {
      const key = claveCarro(c.empresa, c.numero);
      const filaDia = filas.find((f) => f.fecha === corte && claveCarro(f.empresa, f.carro) === key);
      if (!filaDia || filaDia.letra <= 0.009) continue;
      if (
        filaDia.detalle &&
        filaDia.detalle !== "NO PAGO" &&
        filaDia.detalle !== "AL DIA" &&
        filaDia.detalle !== "ADELANTADO"
      ) {
        continue;
      }
      const abono = filaDia.general + filaDia.efect > 0.009 || filaDia.pagos.Cuota > 0.009;
      if (abono) {
        filaDia.detalle = "";
        continue;
      }
      const libro = libros.get(c.id) ?? { saldo: 0, acuerdos: 0 };
      estadoCorte.set(
        key,
        detalleDesdeSaldoCierre(libro.saldo, filaDia.letra, libro.acuerdos),
      );
    }
    const delDia = filas.filter((f) => f.fecha === corte);
    aplicarDetalleExtracto(delDia, estadoCorte);
  }

  return cuotaExtracto;
}

export async function archivoInforme(desde: string, hasta: string): Promise<Buffer> {
  const { filas, meta, cuotaExtracto } = await datosInforme(desde, hasta);
  return libroInforme(filas, meta, desde, hasta, cuotaExtracto);
}
