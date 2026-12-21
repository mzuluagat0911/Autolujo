// Consultas con nombre. Cada una usa la misma regla que la pantalla.
// El modelo no elige columnas.

import { createServerSupabase } from "@/lib/supabase/server";
import { esAbonoInicial } from "@/lib/cartera/acuerdo";
import { etiquetaCarroUi, siglaEmpresa } from "@/lib/cartera/empresa";
import { listarExClientes } from "@/lib/cartera/ex-clientes";
import { hoyPanama, instantePanama, sumarDias } from "@/lib/cartera/fecha";
import { metaCobranzaDeMes } from "@/lib/cartera/metas-cobranza";
import { listarCasos, listarPolizas, polizasPorVencer, polizasVencidas } from "@/lib/seguros/datos";
import { etiquetaSeccion, nombreAseguradora } from "@/lib/seguros/modelo";
import { cobroDeCarro, pistaDeCarro } from "./cobro";
import { fichaDeCarro, planCuotasDe } from "./datos";
import type { Eleccion } from "./elegir";

type ContratoHit = { id: string; etiqueta: string; estado: string };

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

async function contratosDe(carro: string): Promise<{ error: string } | { contratos: ContratoHit[] }> {
  const pista = pistaDeCarro(carro);
  const sb = createServerSupabase();
  const { data: empresas, error: ee } = await sb.from("empresas").select("id, codigo");
  if (ee) return { error: "No pude leer las empresas." };
  const empId = pista.empresa
    ? (empresas ?? []).find((e) => String(e.codigo).toUpperCase() === pista.empresa)?.id
    : null;
  if (pista.empresa && !empId) return { error: "No encontré esa empresa." };
  let q = sb.from("vehiculos").select("id, numero, empresa_id").in("numero", pista.numeros);
  if (empId) q = q.eq("empresa_id", empId);
  const { data: vehs, error } = await q;
  if (error) return { error: "No pude buscar el carro." };
  if (!vehs?.length) return { error: `No hay un carro ${carro.trim()}.` };
  const porEmp = new Map((empresas ?? []).map((e) => [e.id, String(e.codigo)]));
  const { data: cons, error: ec } = await sb
    .from("contratos")
    .select("id, estado, vehiculo_id")
    .in("vehiculo_id", vehs.map((v) => v.id))
    .order("fecha_inicio", { ascending: false })
    .limit(8);
  if (ec) return { error: "No pude leer el contrato." };
  const porVeh = new Map(vehs.map((v) => [v.id, v]));
  const contratos = (cons ?? []).map((c) => {
    const veh = porVeh.get(c.vehiculo_id);
    return {
      id: String(c.id),
      estado: String(c.estado),
      etiqueta: etiquetaCarroUi(veh ? porEmp.get(veh.empresa_id) : null, veh?.numero),
    };
  });
  const activos = contratos.filter((c) => c.estado === "activo");
  return { contratos: activos.length ? activos.slice(0, 3) : contratos.slice(0, 1) };
}

function claveCargo(c: { fecha: string; tipo: string; monto: number }): string {
  return `${c.fecha}|${c.tipo}|${c.monto}`;
}

/** Si el mismo monto ya tiene un cargo enganchado al pago, el espejo no cuenta. */
function sinEspejo<T extends { fecha: string; tipo: string; monto: number; pago_id: string | null }>(filas: T[]): T[] {
  const conPago = new Set(filas.filter((c) => c.pago_id).map(claveCargo));
  return filas.filter((c) => c.pago_id || !conPago.has(claveCargo(c)));
}

export async function pagosDeCarro(carro: string, fecha?: string) {
  const hallados = await contratosDe(carro);
  if ("error" in hallados) return hallados;
  const sb = createServerSupabase();
  const ventana = fecha
    ? { desde: instantePanama(fecha, 12, 0), hasta: instantePanama(sumarDias(fecha, 1), 12, 0) }
    : null;
  const carros = [];
  for (const c of hallados.contratos) {
    let q = sb
      .from("pagos")
      .select("fecha, monto, metodo, estado_conciliacion, pagado_at")
      .eq("contrato_id", c.id)
      .in("estado_conciliacion", ["conciliado", "manual"])
      .order("pagado_at", { ascending: false })
      .limit(20);
    if (ventana) q = q.gte("pagado_at", ventana.desde.toISOString()).lt("pagado_at", ventana.hasta.toISOString());
    const { data, error } = await q;
    if (error) return { error: "No pude leer los pagos." };
    carros.push({
      carro: c.etiqueta,
      n: (data ?? []).length,
      pagos: (data ?? []).map((p) => ({
        fecha: p.fecha,
        monto: Number(p.monto) || 0,
        metodo: p.metodo,
        estado: p.estado_conciliacion,
      })),
    });
  }
  return {
    oficial: true,
    nota: fecha
      ? `Pagos conciliados o manuales del ${fecha}, ventana de las 12:00 a las 11:59 del día siguiente. Un pendiente no cuenta.`
      : "Últimos pagos conciliados o manuales. Un pendiente no cuenta.",
    carros,
  };
}

export async function cargosDeCarro(carro: string) {
  const hallados = await contratosDe(carro);
  if ("error" in hallados) return hallados;
  const sb = createServerSupabase();
  const carros = [];
  for (const c of hallados.contratos) {
    const { data, error } = await sb
      .from("cargos")
      .select("fecha, tipo, concepto, monto, pago_id")
      .eq("contrato_id", c.id)
      .neq("tipo", "renta")
      .order("fecha", { ascending: false })
      .limit(20);
    if (error) return { error: "No pude leer los cargos." };
    const crudos = (data ?? []).map((row) => ({
      fecha: String(row.fecha),
      tipo: String(row.tipo),
      concepto: row.concepto ? String(row.concepto) : null,
      monto: Number(row.monto) || 0,
      pago_id: (row.pago_id as string | null) ?? null,
    }));
    const limpios = sinEspejo(crudos);
    carros.push({
      carro: c.etiqueta,
      n: limpios.length,
      cargos: limpios.map((row) => ({
        fecha: row.fecha,
        tipo: row.tipo,
        concepto: row.concepto,
        monto: row.monto,
        conPago: Boolean(row.pago_id),
      })),
    });
  }
  return {
    oficial: true,
    nota: "Cargos aparte de la letra. Si el mismo monto ya estaba enganchado a un pago, el espejo no entra. Lo que se cobra hoy sigue siendo cobro_hoy.",
    carros,
  };
}

export async function acuerdosDeCarro(carro: string) {
  const hallados = await contratosDe(carro);
  if ("error" in hallados) return hallados;
  const sb = createServerSupabase();
  const carros = [];
  for (const c of hallados.contratos) {
    const { data, error } = await sb
      .from("acuerdos")
      .select("descripcion, monto_total, saldo, cuota_diaria, cuota_domingo, activo")
      .eq("contrato_id", c.id)
      .eq("activo", true);
    if (error) return { error: "No pude leer los acuerdos." };
    carros.push({
      carro: c.etiqueta,
      acuerdos: (data ?? []).map((a) => ({
        descripcion: a.descripcion,
        clase: esAbonoInicial(a) ? "abono inicial" : "acuerdo de pago",
        monto: Number(a.monto_total) || 0,
        saldo: Number(a.saldo) || 0,
        cuotaDiaria: Number(a.cuota_diaria) || 0,
        cuotaDomingo: Number(a.cuota_domingo) || 0,
      })),
    });
  }
  return {
    oficial: true,
    nota: "Solo acuerdos activos. La cuota de hoy del acuerdo sale de cobro_hoy, no de esta lista.",
    carros,
  };
}

export async function exClienteDe(opts: { carro?: string; nombre?: string }) {
  const { filas, error } = await listarExClientes();
  if (error) return { error };
  const pista = opts.carro ? pistaDeCarro(opts.carro) : null;
  const nombre = (opts.nombre ?? "").trim().toLowerCase();
  let lista = filas;
  if (pista) {
    const sigla = pista.empresa ? siglaEmpresa(pista.empresa) : "";
    lista = lista.filter((f) => {
      const carro = (f.carro ?? "").toUpperCase().replace(/\s+/g, "");
      const mismoNumero = pista.numeros.some((n) => carro.includes(n.toUpperCase()));
      const mismaEmpresa = !sigla || f.empresa === sigla || carro.includes(sigla);
      return mismoNumero && mismaEmpresa;
    });
  }
  if (nombre) {
    lista = lista.filter((f) => f.nombre.toLowerCase().includes(nombre));
  }
  const porEstado: Record<string, number> = {};
  for (const f of filas) porEstado[f.estado] = (porEstado[f.estado] ?? 0) + 1;
  return {
    oficial: true,
    nota: "Saldo y estado de Ex clientes. Sin teléfono ni cédula.",
    total: filas.length,
    porEstado,
    n: lista.length,
    filas: lista.slice(0, 20).map((f) => ({
      nombre: f.nombre,
      carro: f.carro,
      empresa: f.empresa,
      saldo: f.saldo,
      estado: f.estado,
      origen: f.origen,
      tieneContrato: Boolean(f.contratoId),
    })),
  };
}

export async function solicitudesDe(vista: "pendiente" | "aprobada") {
  const sb = createServerSupabase();
  let q = sb
    .from("solicitudes_contrato")
    .select("nombre, carro_numero, empresa_codigo, letra_diaria, sucursal, estado, fecha_inicio")
    .eq("estado", vista)
    .limit(200);
  q = vista === "aprobada" ? q.order("aprobado_at", { ascending: false }) : q.order("created_at", { ascending: false });
  const { data, error } = await q;
  if (error) {
    if (/solicitudes_contrato|schema cache/i.test(error.message)) {
      return { error: "Falta aplicar la migración de solicitudes de contrato." };
    }
    return { error: "No pude leer las solicitudes." };
  }
  const filas = data ?? [];
  return {
    oficial: true,
    nota:
      vista === "pendiente"
        ? "Solicitudes que cartera todavía no aprueba. Aprobar crea el cliente y el contrato."
        : "Solicitudes ya aprobadas. El contrato se imprime en Contratos aprobados.",
    n: filas.length,
    filas: filas.slice(0, 25).map((f) => ({
      nombre: f.nombre,
      carro: etiquetaCarroUi(f.empresa_codigo, f.carro_numero),
      letra: f.letra_diaria,
      sucursal: f.sucursal,
      estado: f.estado,
      fechaInicio: f.fecha_inicio,
    })),
  };
}

export async function citasDeCarro(carro: string) {
  const hallados = await contratosDe(carro);
  if ("error" in hallados) return hallados;
  const sb = createServerSupabase();
  const pista = pistaDeCarro(carro);
  const { data: empresas } = await sb.from("empresas").select("id, codigo");
  const empId = pista.empresa
    ? (empresas ?? []).find((e) => String(e.codigo).toUpperCase() === pista.empresa)?.id
    : null;
  let q = sb.from("vehiculos").select("id").in("numero", pista.numeros);
  if (empId) q = q.eq("empresa_id", empId);
  const { data: vehs, error } = await q;
  if (error || !vehs?.length) return { error: "No pude buscar el carro." };
  const { data, error: ec } = await sb
    .from("citas_taller")
    .select("tipo, fecha, hora_texto, sucursal, estado, trabajo, proxima_fecha")
    .in("vehiculo_id", vehs.map((v) => v.id))
    .order("fecha", { ascending: false })
    .limit(8);
  if (ec) return { error: "No pude leer la agenda." };
  return {
    oficial: true,
    nota: "Citas de la agenda. Llegó abre el registro de actividades; sin fotos la revisión no queda anclada.",
    carro: hallados.contratos[0]?.etiqueta ?? carro,
    citas: data ?? [],
  };
}

export async function hojaDeCarro(carro: string) {
  const pista = pistaDeCarro(carro);
  const sb = createServerSupabase();
  const { data: vehs, error } = await sb.from("vehiculos").select("id, numero, empresa:empresas(codigo)").in("numero", pista.numeros);
  if (error) return { error: "No pude buscar el carro." };
  const filas = ((vehs ?? []) as unknown as { id: string; numero: string; empresa: { codigo: string } | { codigo: string }[] | null }[]).filter(
    (v) => !pista.empresa || (uno(v.empresa)?.codigo ?? "").toUpperCase() === pista.empresa,
  );
  if (!filas.length) return { error: `No hay un carro ${carro.trim()}.` };
  const carros = [];
  for (const v of filas.slice(0, 3)) {
    const { data, error: ee } = await sb
      .from("vehiculo_eventos")
      .select("fecha, titulo, origen, tipo, km")
      .eq("vehiculo_id", v.id)
      .order("fecha", { ascending: false })
      .limit(8);
    if (ee) return { error: "No pude leer la hoja de vida." };
    carros.push({
      carro: etiquetaCarroUi(uno(v.empresa)?.codigo, v.numero),
      eventos: data ?? [],
    });
  }
  return { oficial: true, nota: "Últimos eventos de la hoja de vida. No incluye el detalle interno.", carros };
}

export async function inventarioDe(opts: { codigo?: string; sede?: "juan_diaz" | "chorrera" }) {
  const sb = createServerSupabase();
  let q = sb
    .from("inventario_items")
    .select("codigo, descripcion, rubro, precio_unitario, activo, inventario_stock(cantidad, sede)")
    .eq("activo", true)
    .limit(30);
  if (opts.codigo) q = q.ilike("codigo", `%${opts.codigo.replace(/[%_]/g, "")}%`);
  const { data, error } = await q;
  if (error) return { error: "No pude leer el inventario." };
  const items = ((data ?? []) as unknown as {
    codigo: string;
    descripcion: string;
    rubro: string;
    precio_unitario: number;
    inventario_stock: { cantidad: number; sede: string }[] | { cantidad: number; sede: string } | null;
  }[]).map((row) => {
    const stocks = Array.isArray(row.inventario_stock) ? row.inventario_stock : row.inventario_stock ? [row.inventario_stock] : [];
    const sedes = stocks
      .filter((s) => !opts.sede || s.sede === opts.sede)
      .map((s) => ({ sede: s.sede === "chorrera" ? "La Chorrera" : "Juan Díaz", cantidad: Number(s.cantidad) || 0 }));
    return {
      codigo: row.codigo,
      descripcion: row.descripcion,
      rubro: row.rubro,
      precio: Number(row.precio_unitario) || 0,
      sedes,
    };
  });
  return {
    oficial: true,
    nota: opts.codigo
      ? "Existencia por sede. Juan Díaz y La Chorrera son filas distintas."
      : "Sin código solo van los primeros activos. Pide el código para uno puntual.",
    n: items.length,
    items,
  };
}

export async function metaDeMes(mes?: string) {
  const clave = mes ?? hoyPanama();
  const meta = await metaCobranzaDeMes(clave);
  if (!meta) return { oficial: true, mes: clave.slice(0, 7), meta100: null, nota: "Ese mes no tiene meta cargada." };
  return {
    oficial: true,
    mes: meta.mes.slice(0, 7),
    meta100: meta.meta100,
    meta95: Math.round(meta.meta100 * 0.95 * 100) / 100,
    nota: "Es la Meta 100% de Resumen. El 95% es el 95 de esa cifra. El recaudo del mes no está aquí.",
  };
}

export async function polizaDeCarro(carro?: string) {
  const hoy = hoyPanama();
  let polizas;
  try {
    polizas = await listarPolizas();
  } catch {
    return { error: "No pude leer las pólizas." };
  }
  if (carro?.trim()) {
    const pista = pistaDeCarro(carro);
    const deEste = polizas.filter(
      (p) => pista.numeros.includes(p.numeroCarro) && (!pista.empresa || (p.empresa ?? "").toUpperCase() === pista.empresa),
    );
    return {
      oficial: true,
      nota: "La póliza se renueva una vez al año. El aviso sale desde 30 días antes.",
      carros: deEste.map((p) => ({
        carro: etiquetaCarroUi(p.empresa, p.numeroCarro),
        vence: p.vence,
        aseguradora: nombreAseguradora(p.aseguradora),
        vencida: p.vence < hoy,
      })),
    };
  }
  const porVencer = polizasPorVencer(polizas, hoy);
  const vencidas = polizasVencidas(polizas, hoy);
  return {
    oficial: true,
    nota: "Aviso desde 30 días antes del vencimiento.",
    porVencer: porVencer.length,
    vencidas: vencidas.length,
    lista: porVencer.slice(0, 20).map((p) => ({
      carro: etiquetaCarroUi(p.empresa, p.numeroCarro),
      vence: p.vence,
      aseguradora: nombreAseguradora(p.aseguradora),
    })),
  };
}

export async function choqueDeCarro(carro: string) {
  const pista = pistaDeCarro(carro);
  let casos;
  try {
    casos = await listarCasos();
  } catch {
    return { error: "No pude leer los choques." };
  }
  const deEste = casos.filter(
    (c) => pista.numeros.includes(c.numero) && (!pista.empresa || (c.empresa ?? "").toUpperCase() === pista.empresa),
  );
  return {
    oficial: true,
    nota: "Caso de choque de ese carro. El pulso del mes sigue en resumen_seguros.",
    n: deEste.length,
    casos: deEste.slice(0, 5).map((c) => ({
      carro: etiquetaCarroUi(c.empresa, c.numero),
      fecha: c.fecha,
      seccion: etiquetaSeccion(c.caso.seccion),
      via: c.caso.via,
      destino: c.caso.destinoCarro || null,
      montoFiniquito: c.caso.montoFiniquito,
      fechaPago: c.caso.fechaPago || null,
    })),
  };
}

export async function correrReceta(e: Eleccion): Promise<unknown> {
  switch (e.receta) {
    case "cobro_hoy":
      return e.carro ? cobroDeCarro(e.carro) : { error: "Falta el carro." };
    case "ficha_carro":
      return e.carro ? fichaDeCarro(e.carro) : { error: "Falta el carro." };
    case "plan_cuotas":
      return planCuotasDe({ carro: e.carro, nombre: e.nombre });
    case "pagos_carro":
      return e.carro ? pagosDeCarro(e.carro, e.fecha) : { error: "Falta el carro." };
    case "cargos_carro":
      return e.carro ? cargosDeCarro(e.carro) : { error: "Falta el carro." };
    case "acuerdos_carro":
      return e.carro ? acuerdosDeCarro(e.carro) : { error: "Falta el carro." };
    case "ex_cliente":
      return exClienteDe({ carro: e.carro, nombre: e.nombre });
    case "solicitudes":
      return solicitudesDe(e.vista ?? "pendiente");
    case "citas_carro":
      return e.carro ? citasDeCarro(e.carro) : { error: "Falta el carro." };
    case "hoja_carro":
      return e.carro ? hojaDeCarro(e.carro) : { error: "Falta el carro." };
    case "inventario":
      return inventarioDe({ codigo: e.codigo, sede: e.sede });
    case "meta_mes":
      return metaDeMes(e.mes ?? e.fecha);
    case "poliza_carro":
      return polizaDeCarro(e.carro);
    case "choque_carro":
      return e.carro ? choqueDeCarro(e.carro) : { error: "Falta el carro." };
    default:
      return { error: "Esa consulta no existe." };
  }
}
