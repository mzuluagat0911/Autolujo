import { createServerSupabase } from "@/lib/supabase/server";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { hoyPanama } from "@/lib/cartera/fecha";
import {
  conceptosDe,
  etiquetasConceptos,
  novedadesDe,
  parseAlistamiento,
  tituloMovimiento,
  type Alistamiento,
  type ConceptoAlistamiento,
} from "./alistamiento-formato";
import { anclarVisitaCarro, type TipoCitaAncla } from "./ancla-visita";
import { extensionFoto, tipoFoto } from "./foto-archivo";

const BUCKET = "comprobantes";

export type CarroAlistamiento = {
  id: string;
  etiqueta: string;
  placa: string;
  modelo: string;
  conductor: string;
  /** Sin contrato activo (improductivo, taller, etc.). */
  sinCliente: boolean;
};

export type FilaAlistamiento = {
  id: string;
  fecha: string;
  km: number | null;
  carro: string;
  concepto: string;
  encargado: string;
  novedades: number;
  multaAseo: boolean;
};

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null;
  return Array.isArray(v) ? v[0] ?? null : v;
}

/** Misma idea que la agenda: flota sin cliente sigue pudiendo alistarse. */
const ETIQUETA_SIN_CLIENTE: Record<string, string> = {
  improductivo: "improductivo",
  alistamiento: "alistamiento",
  almacenamiento: "almacenamiento",
  chapisteria: "chapistería",
  mantenimiento: "mantenimiento",
  mecanica: "mecánica",
  colision: "colisión",
  grua: "grúa",
  por_entregar: "por entregar",
};

/**
 * Carros para Movimiento diario: flota útil (no entregado/pagado/PT/terminación).
 * Con contrato activo → conductor. Sin cliente (improductivo, taller, etc.) → marca del estado.
 */
export async function carrosParaAlistamiento(): Promise<CarroAlistamiento[]> {
  const sb = createServerSupabase();
  const { fueraDeFlota } = await import("@/lib/cartera/pausa-productiva");

  type VehRow = {
    id: string;
    numero: string;
    placa: string | null;
    modelo: string | null;
    estado: string;
    empresa: { codigo: string } | { codigo: string }[] | null;
  };
  const vehiculos: VehRow[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const pagina = await sb
      .from("vehiculos")
      .select("id, numero, placa, modelo, estado, empresa:empresas(codigo)")
      .order("numero")
      .range(from, from + 999);
    if (pagina.error) break;
    const chunk = (pagina.data ?? []) as unknown as VehRow[];
    vehiculos.push(...chunk);
    if (chunk.length < 1000) break;
  }

  const enFlota = vehiculos.filter((v) => !fueraDeFlota(v.estado));
  const ids = enFlota.map((v) => v.id);
  const porContrato = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const lote = ids.slice(i, i + 200);
    if (!lote.length) continue;
    const { data } = await sb
      .from("contratos")
      .select("vehiculo_id, cliente:clientes(nombre)")
      .in("vehiculo_id", lote)
      .eq("estado", "activo");
    for (const r of (data ?? []) as unknown as {
      vehiculo_id: string;
      cliente: { nombre: string } | { nombre: string }[] | null;
    }[]) {
      if (porContrato.has(r.vehiculo_id)) continue;
      porContrato.set(r.vehiculo_id, (uno(r.cliente)?.nombre ?? "").trim());
    }
  }

  const out: CarroAlistamiento[] = [];
  for (const veh of enFlota) {
    const emp = uno(veh.empresa);
    const carro = etiquetaCarroUi(emp?.codigo, veh.numero);
    const cliente = porContrato.get(veh.id);
    const marca = !cliente ? ETIQUETA_SIN_CLIENTE[veh.estado] ?? "sin cliente" : null;
    out.push({
      id: veh.id,
      etiqueta: marca ? `${carro} · ${marca}` : carro,
      placa: (veh.placa ?? "").trim(),
      modelo: (veh.modelo ?? "").trim(),
      conductor: cliente || marca || "",
      sinCliente: !cliente,
    });
  }
  out.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es", { numeric: true }));
  return out;
}

export async function guardarAlistamiento(input: {
  vehiculoId: string;
  fecha: string;
  km: number | null;
  ficha: Alistamiento;
}): Promise<{ ok: true; id: string } | { ok: false; msg: string }> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculo_eventos")
    .insert({
      vehiculo_id: input.vehiculoId,
      fecha: input.fecha || hoyPanama(),
      km: input.km,
      tipo: "revision",
      titulo: tituloMovimiento(input.ficha),
      detalle: JSON.stringify(input.ficha),
      origen: "alistamiento",
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, msg: error?.message ?? "No pude guardar el formato." };
  await anclarAlistamiento(input.vehiculoId, input.fecha || hoyPanama(), input.km, input.ficha);
  return { ok: true, id: (data as { id: string }).id };
}

export async function actualizarAlistamiento(input: {
  id: string;
  vehiculoId: string;
  fecha: string;
  km: number | null;
  ficha: Alistamiento;
}): Promise<{ ok: true } | { ok: false; msg: string }> {
  const sb = createServerSupabase();
  const { error } = await sb
    .from("vehiculo_eventos")
    .update({
      vehiculo_id: input.vehiculoId,
      fecha: input.fecha || hoyPanama(),
      km: input.km,
      titulo: tituloMovimiento(input.ficha),
      detalle: JSON.stringify(input.ficha),
    })
    .eq("id", input.id)
    .eq("origen", "alistamiento");
  if (error) return { ok: false, msg: error.message };
  await anclarAlistamiento(input.vehiculoId, input.fecha || hoyPanama(), input.km, input.ficha);
  return { ok: true };
}

async function anclarAlistamiento(
  vehiculoId: string,
  fecha: string,
  km: number | null,
  ficha: Alistamiento,
) {
  const conceptos = conceptosDe(ficha);
  const tipos: TipoCitaAncla[] = [];
  if (conceptos.includes("revision")) tipos.push("revision_mensual");
  if (conceptos.includes("mantenimiento")) tipos.push("mantenimiento_6000");
  if (conceptos.includes("mecanica")) tipos.push("mecanica");
  if (tipos.length === 0) return;
  await anclarVisitaCarro({
    vehiculoId,
    fecha,
    km,
    revision: conceptos.includes("revision"),
    mantenimiento: conceptos.includes("mantenimiento"),
    tiposCita: tipos,
  });
}

export async function ponerFotosAlistamiento(id: string, ficha: Alistamiento): Promise<{ ok: true } | { ok: false; msg: string }> {
  const sb = createServerSupabase();
  const { error } = await sb
    .from("vehiculo_eventos")
    .update({ detalle: JSON.stringify(ficha) })
    .eq("id", id)
    .eq("origen", "alistamiento");
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function borrarAlistamiento(id: string): Promise<void> {
  const sb = createServerSupabase();
  await sb.from("vehiculo_eventos").delete().eq("id", id).eq("origen", "alistamiento");
}

export async function buscarAlistamientoDuplicado(input: {
  vehiculoId: string;
  fecha: string;
  encargado: string;
  intentoId?: string;
}): Promise<{ id: string; motivo: "intento" | "reciente" } | null> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("vehiculo_eventos")
    .select("id, detalle, created_at")
    .eq("origen", "alistamiento")
    .eq("vehiculo_id", input.vehiculoId)
    .eq("fecha", input.fecha)
    .order("created_at", { ascending: false })
    .limit(15);

  const ahora = Date.now();
  const encNorm = input.encargado.trim().toLowerCase();
  const intento = (input.intentoId ?? "").trim();

  for (const row of (data ?? []) as { id: string; detalle: string | null; created_at: string }[]) {
    const ficha = parseAlistamiento(row.detalle);
    if (!ficha) continue;
    if (intento && ficha.intentoId && ficha.intentoId === intento) {
      return { id: row.id, motivo: "intento" };
    }
    const creadoMs = Date.parse(row.created_at);
    const haceMs = Number.isFinite(creadoMs) ? ahora - creadoMs : Infinity;
    if (
      encNorm.length >= 2 &&
      haceMs >= 0 &&
      haceMs <= 10 * 60 * 1000 &&
      ficha.encargado.trim().toLowerCase() === encNorm
    ) {
      return { id: row.id, motivo: "reciente" };
    }
  }
  return null;
}

export async function subirUnaFotoAlistamiento(
  intentoId: string,
  file: { bytes: Buffer; mime: string },
): Promise<string> {
  const sb = createServerSupabase();
  const ext = extensionFoto(file.mime);
  const limpio = intentoId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "sin-id";
  const rand = Math.random().toString(36).slice(2, 8);
  const path = `alistamiento/pre/${limpio}/${Date.now()}-${rand}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, file.bytes, {
    contentType: tipoFoto(file.mime, ext),
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return path;
}

export async function eliminarAlistamientoConMotivo(input: {
  id: string;
  motivo: string;
  eliminadoPor: string;
}): Promise<{ ok: true; vehiculoId: string } | { ok: false; msg: string }> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("vehiculo_eventos")
    .select("id, vehiculo_id, detalle")
    .eq("id", input.id)
    .eq("origen", "alistamiento")
    .maybeSingle();
  if (!data) return { ok: false, msg: "Ese movimiento ya no existe." };
  const row = data as { id: string; vehiculo_id: string; detalle: string | null };
  const ficha = parseAlistamiento(row.detalle);
  const paths = (ficha?.fotos ?? []).map((f) => f.path).filter(Boolean);
  if (paths.length > 0) {
    await sb.storage.from(BUCKET).remove(paths);
  }
  const { error } = await sb
    .from("vehiculo_eventos")
    .delete()
    .eq("id", input.id)
    .eq("origen", "alistamiento");
  if (error) return { ok: false, msg: error.message };
  console.info("[alistamiento] eliminado", {
    id: input.id,
    vehiculoId: row.vehiculo_id,
    por: input.eliminadoPor,
    motivo: input.motivo,
    fotosBorradas: paths.length,
  });
  return { ok: true, vehiculoId: row.vehiculo_id };
}

export async function subirFotosAlistamiento(
  id: string,
  files: { bytes: Buffer; mime: string; etiqueta: string }[],
): Promise<{ etiqueta: string; path: string }[]> {
  const sb = createServerSupabase();
  const out: { etiqueta: string; path: string }[] = [];
  const stamp = Date.now();
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!;
    const ext = extensionFoto(f.mime);
    const path = `alistamiento/${id}/${stamp}-${i}.${ext}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, f.bytes, {
      contentType: tipoFoto(f.mime, ext),
      upsert: false,
    });
    if (error) throw new Error(error.message);
    out.push({ etiqueta: f.etiqueta, path });
  }
  return out;
}

export type FiltrosAlistamiento = {
  desde?: string | null;
  hasta?: string | null;
  concepto?: ConceptoAlistamiento | null;
  q?: string | null;
};

export async function listarAlistamientos(filtros: FiltrosAlistamiento = {}): Promise<FilaAlistamiento[]> {
  const sb = createServerSupabase();
  let consulta = sb
    .from("vehiculo_eventos")
    .select("id, fecha, km, detalle, vehiculo:vehiculos(numero, empresa:empresas(codigo))")
    .eq("origen", "alistamiento");
  if (filtros.desde) consulta = consulta.gte("fecha", filtros.desde);
  if (filtros.hasta) consulta = consulta.lte("fecha", filtros.hasta);
  const { data } = await consulta
    .order("fecha", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1000);
  const needle = (filtros.q ?? "").trim().toLowerCase();
  const filas: FilaAlistamiento[] = [];
  for (const row of (data ?? []) as unknown as {
    id: string;
    fecha: string;
    km: number | null;
    detalle: string | null;
    vehiculo: { numero: string; empresa: { codigo: string } | { codigo: string }[] | null } | null;
  }[]) {
    const ficha = parseAlistamiento(row.detalle);
    if (!ficha) continue;
    if (filtros.concepto && !conceptosDe(ficha).includes(filtros.concepto)) continue;
    const veh = uno(row.vehiculo);
    const emp = uno(veh?.empresa ?? null);
    const carro = etiquetaCarroUi(emp?.codigo, veh?.numero);
    if (
      needle &&
      !`${carro} ${ficha.encargado} ${ficha.conductor} ${ficha.diagnostico ?? ""} ${ficha.detalleOtros ?? ""} ${ficha.observacion}`
        .toLowerCase()
        .includes(needle)
    ) {
      continue;
    }
    filas.push({
      id: row.id,
      fecha: String(row.fecha).slice(0, 10),
      km: row.km,
      carro,
      concepto: etiquetasConceptos(ficha),
      encargado: ficha.encargado,
      novedades: novedadesDe(ficha).length,
      multaAseo: ficha.multaAseo,
    });
  }
  return filas;
}

export async function alistamientoDe(id: string): Promise<{
  id: string;
  vehiculoId: string;
  fecha: string;
  km: number | null;
  carro: string;
  placa: string;
  modelo: string;
  ficha: Alistamiento;
  fotos: { etiqueta: string; url: string }[];
} | null> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("vehiculo_eventos")
    .select("id, vehiculo_id, fecha, km, detalle, vehiculo:vehiculos(numero, placa, modelo, empresa:empresas(codigo))")
    .eq("id", id)
    .eq("origen", "alistamiento")
    .maybeSingle();
  if (!data) return null;
  const row = data as unknown as {
    id: string;
    vehiculo_id: string;
    fecha: string;
    km: number | null;
    detalle: string | null;
    vehiculo: {
      numero: string;
      placa: string | null;
      modelo: string | null;
      empresa: { codigo: string } | { codigo: string }[] | null;
    } | null;
  };
  const ficha = parseAlistamiento(row.detalle);
  if (!ficha) return null;
  const veh = uno(row.vehiculo);
  const emp = uno(veh?.empresa ?? null);
  const paths = ficha.fotos.map((f) => f.path).filter(Boolean);
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: firmas } = await sb.storage.from(BUCKET).createSignedUrls(paths, 60 * 60);
    for (const f of firmas ?? []) {
      if (f.path && f.signedUrl) urls.set(f.path, f.signedUrl);
    }
  }
  return {
    id: row.id,
    vehiculoId: row.vehiculo_id,
    fecha: String(row.fecha).slice(0, 10),
    km: row.km,
    carro: etiquetaCarroUi(emp?.codigo, veh?.numero),
    placa: veh?.placa ?? "",
    modelo: veh?.modelo ?? "",
    ficha,
    fotos: ficha.fotos.map((f) => ({ etiqueta: f.etiqueta, url: urls.get(f.path) ?? "" })),
  };
}

export { conceptoValido } from "./alistamiento-formato";
