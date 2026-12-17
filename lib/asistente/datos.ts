// Consultas con nombre. Salen de las mismas funciones que las pantallas.
// El modelo no arma el filtro: pide ficha_carro o plan_cuotas.

import { createServerSupabase } from "@/lib/supabase/server";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { hoyPanama } from "@/lib/cartera/fecha";
import { planDeCuotas, textoFaltanPlan, UMBRAL_POR_TERMINAR } from "@/lib/cartera/plan-cuotas";
import { pistaDeCarro } from "./cobro";

type EmpresaJoin = { codigo: string } | { codigo: string }[] | null;
type VehiculoFicha = {
  id: string;
  numero: string;
  placa: string | null;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  color: string | null;
  tipo: string | null;
  chasis: string | null;
  numero_motor: string | null;
  km_actual: number | null;
  panapass: string | null;
  estado: string;
  empresa_id: string;
};

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

const FICHA_COMPLETA =
  "id, numero, placa, marca, modelo, anio, color, tipo, chasis, numero_motor, km_actual, panapass, estado, empresa_id";
const FICHA_CORTA = "id, numero, placa, marca, modelo, anio, km_actual, estado, empresa_id";

async function empresasDe() {
  const sb = createServerSupabase();
  const { data, error } = await sb.from("empresas").select("id, codigo");
  if (error) return { error: "No pude leer las empresas." as const };
  return { empresas: data ?? [] };
}

async function vehiculosDe(carro: string): Promise<{ filas: VehiculoFicha[] } | { error: string }> {
  const pista = pistaDeCarro(carro);
  const base = await empresasDe();
  if ("error" in base && base.error) return { error: base.error };
  const empId = pista.empresa
    ? base.empresas.find((e) => String(e.codigo).toUpperCase() === pista.empresa)?.id
    : null;
  if (pista.empresa && !empId) return { error: "No encontré esa empresa." };

  const sb = createServerSupabase();
  const pedir = async (cols: string) => {
    let q = sb.from("vehiculos").select(cols).in("numero", pista.numeros);
    if (empId) q = q.eq("empresa_id", empId);
    return q;
  };

  let res = await pedir(FICHA_COMPLETA);
  let completa = true;
  if (res.error && /chasis|numero_motor|tipo|color|panapass/i.test(res.error.message)) {
    res = await pedir(FICHA_CORTA);
    completa = false;
  }
  if (res.error) return { error: "No pude buscar el carro." };

  let filas = ((res.data ?? []) as unknown as Partial<VehiculoFicha>[]).map((r) => ({
    id: String(r.id),
    numero: String(r.numero ?? ""),
    placa: r.placa ?? null,
    marca: r.marca ?? null,
    modelo: r.modelo ?? null,
    anio: r.anio ?? null,
    color: completa ? r.color ?? null : null,
    tipo: completa ? r.tipo ?? null : null,
    chasis: completa ? r.chasis ?? null : null,
    numero_motor: completa ? r.numero_motor ?? null : null,
    km_actual: r.km_actual ?? null,
    panapass: completa ? r.panapass ?? null : null,
    estado: String(r.estado ?? ""),
    empresa_id: String(r.empresa_id ?? ""),
  }));

  const needle = carro.trim().replace(/[^a-z0-9]/gi, "");
  if (filas.length === 0 && completa && /[a-z]/i.test(needle) && needle.length >= 6) {
    const { data, error } = await sb
      .from("vehiculos")
      .select(FICHA_COMPLETA)
      .or(`chasis.ilike.%${needle}%,numero_motor.ilike.%${needle}%`)
      .limit(5);
    if (!error && data?.length) {
      filas = (data as unknown as VehiculoFicha[]).map((r) => ({
        ...r,
        id: String(r.id),
        numero: String(r.numero ?? ""),
        empresa_id: String(r.empresa_id ?? ""),
        estado: String(r.estado ?? ""),
      }));
    }
  }

  if (filas.length === 0) return { error: `No hay un carro ${carro.trim()}.` };
  return { filas };
}

function vacio(v: string | number | null | undefined): string | number | null {
  if (v == null) return null;
  if (typeof v === "string" && !v.trim()) return null;
  return v;
}

/** Placa, chasis, motor, color, tipo y el resto de la ficha que se ve en Carros. */
export async function fichaDeCarro(carro: string) {
  const hallados = await vehiculosDe(carro);
  if ("error" in hallados) return hallados;
  const base = await empresasDe();
  if ("error" in base) return base;
  const porEmp = new Map(base.empresas.map((e) => [String(e.id), String(e.codigo)]));
  return {
    nota: "Es la ficha de Carros. Si un campo viene null, no está cargado.",
    carros: hallados.filas.map((v) => ({
      carro: etiquetaCarroUi(porEmp.get(v.empresa_id), v.numero),
      estado: v.estado,
      placa: vacio(v.placa),
      marca: vacio(v.marca),
      modelo: vacio(v.modelo),
      anio: v.anio,
      color: vacio(v.color),
      tipo: vacio(v.tipo),
      chasis: vacio(v.chasis),
      motor: vacio(v.numero_motor),
      panapass: vacio(v.panapass),
      km: v.km_actual,
    })),
  };
}

type ContratoPlan = {
  fecha_inicio: string | null;
  fecha_inicio_letra: string | null;
  num_cuotas_total: number | null;
  cobra_domingo: boolean | null;
  cuota_domingo: number | null;
  letra_diaria: number | null;
  cliente: { nombre: string | null } | { nombre: string | null }[] | null;
  vehiculo: { numero: string; empresa: EmpresaJoin } | { numero: string; empresa: EmpresaJoin }[] | null;
};

const SELECT_PLAN =
  "fecha_inicio, fecha_inicio_letra, num_cuotas_total, cobra_domingo, cuota_domingo, letra_diaria, cliente:clientes(nombre), vehiculo:vehiculos(numero, empresa:empresas(codigo))";
const SELECT_PLAN_CORTO =
  "fecha_inicio, num_cuotas_total, cobra_domingo, cuota_domingo, letra_diaria, cliente:clientes(nombre), vehiculo:vehiculos(numero, empresa:empresas(codigo))";

function tarjetaPlan(f: ReturnType<typeof filaPlan>) {
  if (!f.plan) {
    return { carro: f.carro, nombre: f.nombre, total: null, texto: "El contrato no tiene el total de cuotas cargado." };
  }
  return {
    carro: f.carro,
    nombre: f.nombre,
    total: f.plan.total,
    corridas: f.plan.corridas,
    faltan: f.plan.faltan,
    texto: textoFaltanPlan(f.plan.faltan),
  };
}

function filaPlan(row: ContratoPlan, hoy: string, conLetra: boolean) {
  const veh = uno(row.vehiculo);
  const emp = uno(veh?.empresa ?? null);
  const plan = planDeCuotas({
    total: row.num_cuotas_total,
    inicio: (conLetra ? row.fecha_inicio_letra : null) || row.fecha_inicio,
    hoy,
    terminos: {
      letra_diaria: Number(row.letra_diaria) || 0,
      descuento_puntual: 0,
      cobra_domingo: row.cobra_domingo,
      cuota_domingo: row.cuota_domingo,
    },
  });
  return {
    carro: etiquetaCarroUi(emp?.codigo, veh?.numero),
    nombre: (uno(row.cliente)?.nombre ?? "").trim() || null,
    plan,
  };
}

/**
 * Cuotas del plan. Con carro: ese contrato. Sin carro: quienes están por terminar
 * (60 letras o menos, o el plan ya cumplido). No es lo que deben hoy.
 */
export async function planCuotasDe(opts: { carro?: string; nombre?: string }) {
  const hoy = hoyPanama();
  const sb = createServerSupabase();
  const nota =
    "Letras de lunes a sábado desde que empezó la letra, contra el total del contrato. No es el saldo de hoy. Por terminar = 60 o menos, o el número ya se cumplió.";

  if (opts.carro?.trim()) {
    const hallados = await vehiculosDe(opts.carro);
    if ("error" in hallados) return hallados;
    const ids = hallados.filas.map((v) => v.id);
    let conLetra = true;
    const primero = await sb.from("contratos").select(SELECT_PLAN).in("vehiculo_id", ids).eq("estado", "activo");
    let filasRaw: unknown = primero.data;
    if (primero.error && /fecha_inicio_letra/i.test(primero.error.message)) {
      conLetra = false;
      const segundo = await sb.from("contratos").select(SELECT_PLAN_CORTO).in("vehiculo_id", ids).eq("estado", "activo");
      if (segundo.error) return { error: "No pude leer el contrato." };
      filasRaw = segundo.data;
    } else if (primero.error) {
      return { error: "No pude leer el contrato." };
    }
    const filas = ((filasRaw ?? []) as ContratoPlan[]).map((row) => filaPlan(row, hoy, conLetra));
    if (filas.length === 0) return { error: `El carro ${opts.carro.trim()} no tiene un contrato activo.` };
    return { nota, carros: filas.map((f) => tarjetaPlan(f)) };
  }

  const nombre = opts.nombre?.trim().replace(/[%_,]/g, "").slice(0, 80);
  if (nombre && nombre.length >= 3) {
    const gente = await sb.from("clientes").select("id").ilike("nombre", `%${nombre}%`).limit(8);
    if (gente.error) return { error: "No pude buscar ese cliente." };
    const ids = ((gente.data ?? []) as { id: string }[]).map((c) => c.id);
    if (ids.length === 0) return { error: `No encontré un cliente que se llame ${nombre}.` };
    let conLetraNombre = true;
    const primero = await sb.from("contratos").select(SELECT_PLAN).in("cliente_id", ids).eq("estado", "activo");
    let filasRaw: unknown = primero.data;
    if (primero.error && /fecha_inicio_letra/i.test(primero.error.message)) {
      conLetraNombre = false;
      const segundo = await sb.from("contratos").select(SELECT_PLAN_CORTO).in("cliente_id", ids).eq("estado", "activo");
      if (segundo.error) return { error: "No pude leer el contrato." };
      filasRaw = segundo.data;
    } else if (primero.error) {
      return { error: "No pude leer el contrato." };
    }
    const filas = ((filasRaw ?? []) as ContratoPlan[]).map((row) => filaPlan(row, hoy, conLetraNombre));
    if (filas.length === 0) return { error: `${nombre} no tiene un contrato activo.` };
    return { nota, busqueda: nombre, carros: filas.map((f) => tarjetaPlan(f)) };
  }

  const activos: ContratoPlan[] = [];
  let conLetra = true;
  let cols = SELECT_PLAN;
  for (let desde = 0; desde < 5000; ) {
    const res = await sb.from("contratos").select(cols).eq("estado", "activo").range(desde, desde + 999);
    if (res.error && conLetra && /fecha_inicio_letra/i.test(res.error.message)) {
      conLetra = false;
      cols = SELECT_PLAN_CORTO;
      continue;
    }
    if (res.error) return { error: "No pude leer los contratos." };
    const pagina = (res.data ?? []) as unknown as ContratoPlan[];
    activos.push(...pagina);
    if (pagina.length < 1000) break;
    desde += 1000;
  }

  let sinTotal = 0;
  const cerca = [];
  for (const row of activos) {
    const f = filaPlan(row, hoy, conLetra);
    if (!f.plan) {
      sinTotal += 1;
      continue;
    }
    if (f.plan.faltan > UMBRAL_POR_TERMINAR) continue;
    cerca.push({
      carro: f.carro,
      nombre: f.nombre,
      total: f.plan.total,
      corridas: f.plan.corridas,
      faltan: f.plan.faltan,
      texto: textoFaltanPlan(f.plan.faltan),
    });
  }
  cerca.sort((a, b) => a.faltan - b.faltan);
  return {
    nota,
    umbral: UMBRAL_POR_TERMINAR,
    sinTotal,
    n: cerca.length,
    carros: cerca,
  };
}
