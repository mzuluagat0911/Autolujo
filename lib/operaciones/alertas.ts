// Alertas de operaciones: semáforo de licencias, mantenimiento por km y
// revisado/placa. Todo defensivo: si la migración 0018 aún no corrió (columnas
// inexistentes) o no hay datos, devuelve `disponible: false` sin romper la UI.

import { cache } from "react";
import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama, sumarDias } from "@/lib/cartera/fecha";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { fueraDeFlota } from "@/lib/cartera/pausa-productiva";
import {
  avanceGpsDesde,
  evaluarMarcaInforme,
  kmDesdeServicio,
  type LecturaOdo,
} from "./km-servicio";

export const KM_MANTENIMIENTO = 6000;
export const KM_AVISO = 5000; // "pronto" antes de llegar a los 6.000
/** Kit de tiempo: la primera vez a los 100.000 km. Después, cada 60.000. */
export const KM_KIT_PRIMERA = 100_000;
export const KM_KIT_TIEMPO = 60_000;
export const KM_KIT_AVISO = 5_000;
export const KM_KIT_HOLGURA = 5_000; // hasta +5k se considera “por hacer”
/** Aceite ATF y filtro del carro nuevo. No es el kit de tiempos. */
export const KM_ATF = 50_000;


export type NivelSemaforo = "vencido" | "rojo" | "amarillo" | "verde";

export function nivelPorDias(dias: number): NivelSemaforo {
  if (dias < 0) return "vencido";
  if (dias <= 30) return "rojo";
  if (dias <= 90) return "amarillo";
  return "verde";
}

function diasHasta(fecha: string, hoy: string): number {
  const a = new Date(`${fecha}T00:00:00Z`).getTime();
  const b = new Date(`${hoy}T00:00:00Z`).getTime();
  return Math.round((a - b) / 86400000);
}

/** Mapa vehiculo_id → cliente (contrato activo), para saber a quién citar/avisar. */
const clientePorVehiculoActivo = cache(async function clientePorVehiculoActivo(): Promise<
  Map<string, { nombre: string; contacto: string | null }>
> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("contratos")
    .select("vehiculo_id, cliente:clientes(nombre, whatsapp, telefono)")
    .eq("estado", "activo");
  const out = new Map<string, { nombre: string; contacto: string | null }>();
  for (const r of (data ?? []) as unknown as { vehiculo_id: string; cliente: { nombre: string; whatsapp: string | null; telefono: string | null } | null }[]) {
    if (r.vehiculo_id && r.cliente) {
      out.set(r.vehiculo_id, { nombre: r.cliente.nombre, contacto: r.cliente.whatsapp ?? r.cliente.telefono ?? null });
    }
  }
  return out;
});

export type LicenciaItem = {
  id: string;
  nombre: string;
  contacto: string | null;
  fecha: string;
  dias: number;
  nivel: NivelSemaforo;
  carro: string | null;
  vehiculoId: string | null;
  /** Contrato vigente. Sin eso, la licencia es de alguien que ya no está en la flota. */
  activo: boolean;
};

/** Mapa cliente_id → carro del contrato activo. */
const carroPorClienteActivo = cache(async function carroPorClienteActivo(): Promise<
  Map<string, { etiqueta: string; vehiculoId: string }>
> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("contratos")
    .select("cliente_id, vehiculo:vehiculos(id, numero, empresa:empresas(codigo))")
    .eq("estado", "activo");
  const out = new Map<string, { etiqueta: string; vehiculoId: string }>();
  for (const r of (data ?? []) as unknown as {
    cliente_id: string;
    vehiculo: {
      id: string;
      numero: string;
      empresa: { codigo: string } | { codigo: string }[] | null;
    } | null;
  }[]) {
    if (!r.cliente_id || !r.vehiculo) continue;
    const empRaw = r.vehiculo.empresa;
    const emp = Array.isArray(empRaw) ? empRaw[0]?.codigo ?? null : empRaw?.codigo ?? null;
    out.set(r.cliente_id, {
      etiqueta: etiquetaCarroUi(emp, r.vehiculo.numero),
      vehiculoId: r.vehiculo.id,
    });
  }
  return out;
});

export async function licenciasSemaforo(): Promise<{ disponible: boolean; items: LicenciaItem[] }> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("clientes")
    .select("id, nombre, whatsapp, telefono, fecha_vencimiento_licencia")
    .not("fecha_vencimiento_licencia", "is", null);
  if (error) return { disponible: false, items: [] };

  const carros = await carroPorClienteActivo();
  const hoy = hoyPanama();
  const items = ((data ?? []) as unknown as {
    id: string;
    nombre: string;
    whatsapp: string | null;
    telefono: string | null;
    fecha_vencimiento_licencia: string;
  }[])
    .map((c) => {
      const dias = diasHasta(c.fecha_vencimiento_licencia, hoy);
      const carro = carros.get(c.id);
      return {
        id: c.id,
        nombre: c.nombre,
        contacto: c.whatsapp ?? c.telefono ?? null,
        fecha: c.fecha_vencimiento_licencia,
        dias,
        nivel: nivelPorDias(dias),
        carro: carro?.etiqueta ?? null,
        vehiculoId: carro?.vehiculoId ?? null,
        activo: carro != null,
      };
    })
    .sort((a, b) => a.dias - b.dias);
  return { disponible: true, items };
}

export type MantenimientoItem = {
  vehiculoId: string;
  vehiculoNumero: string; empresa: string | null; cliente: string | null; contacto: string | null;
  desde: string; kmDesde: number; faltan: number;
  estado: "vencido" | "pronto" | "ok";
  /** gps = el tablero más lo que avanzó el aparato. tablero = la foto, sin avance de GPS. */
  fuente: "gps" | "tablero";
};

type FotoTablero = { fecha: string; km: number };

const anclasInforme = cache(async function anclasInforme(): Promise<{
  fotos: Map<string, FotoTablero>;
  marcas: Map<string, number>;
  citas: Map<string, string>;
}> {
  const vacio = { fotos: new Map<string, FotoTablero>(), marcas: new Map<string, number>(), citas: new Map<string, string>() };
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculo_eventos")
    .select("vehiculo_id, titulo, fecha, km")
    .eq("origen", "informe")
    .in("titulo", ["Tablero informe", "Próximo kit", "Cita de revisión"]);
  if (error) return vacio;
  for (const r of (data ?? []) as { vehiculo_id: string; titulo: string; fecha: string; km: number | null }[]) {
    if (r.titulo === "Tablero informe" && r.km != null) vacio.fotos.set(r.vehiculo_id, { fecha: r.fecha, km: Number(r.km) });
    if (r.titulo === "Próximo kit" && r.km != null) vacio.marcas.set(r.vehiculo_id, Number(r.km));
    if (r.titulo === "Cita de revisión" && r.fecha) vacio.citas.set(r.vehiculo_id, r.fecha);
  }
  return vacio;
});

type FilaOdo = { vehiculo_id: string | null; fecha: string; odometro_fin: number | null };

/** Un día cabe en una página; si no, sigue. Un .limit() de la flota se corta en 1.000 y se pierde el GPS reciente. */
async function odometrosDeFecha(
  sb: ReturnType<typeof createServerSupabase>,
  fecha: string,
): Promise<FilaOdo[]> {
  const out: FilaOdo[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb
      .from("gps_dias")
      .select("vehiculo_id, fecha, odometro_fin")
      .eq("fecha", fecha)
      .not("odometro_fin", "is", null)
      .range(desde, desde + 999);
    if (error) return out;
    const chunk = (data ?? []) as FilaOdo[];
    out.push(...chunk);
    if (chunk.length < 1000) break;
  }
  return out;
}

/**
 * Solo lo que sirve para km desde servicio: última semana (avance vivo) +
 * fechas de foto de tablero. Antes se paginaba todo gps_dias desde jul-2026.
 */
const odometrosGps = cache(async function odometrosGps(): Promise<Map<string, LecturaOdo[]>> {
  const sb = createServerSupabase();
  const hoy = hoyPanama();
  const anclas = await anclasInforme();
  const fechas = new Set<string>();
  for (let i = 0; i < 7; i++) fechas.add(sumarDias(hoy, -i));
  for (const f of anclas.fotos.values()) {
    if (f.fecha) fechas.add(String(f.fecha).slice(0, 10));
  }
  const listaFechas = [...fechas];
  if (listaFechas.length === 0) return new Map();

  const porDia = await Promise.all(listaFechas.map((fecha) => odometrosDeFecha(sb, fecha)));
  const filas = porDia.flat();

  const map = new Map<string, LecturaOdo[]>();
  for (const r of filas) {
    if (!r.vehiculo_id || !(Number(r.odometro_fin) > 0)) continue;
    const lista = map.get(r.vehiculo_id) ?? [];
    lista.push({ fecha: r.fecha, odometro: Number(r.odometro_fin) });
    map.set(r.vehiculo_id, lista);
  }
  return map;
});

function kmVivo(
  id: string,
  kmActual: number | null,
  fotos: Map<string, FotoTablero>,
  lecturas: Map<string, LecturaOdo[]>,
): number | null {
  if (kmActual == null || !Number.isFinite(Number(kmActual))) return null;
  const base = Math.round(Number(kmActual));
  const foto = fotos.get(id);
  if (!foto || Math.abs(foto.km - base) > 1) return base;
  return base + avanceGpsDesde(lecturas.get(id) ?? [], foto.fecha);
}

/**
 * Km desde el último FULL = odómetro del tablero menos el del servicio.
 * Desde la foto del tablero se suma lo que avanzó el odómetro del GPS.
 */
export async function mantenimientoKm(): Promise<{ disponible: boolean; items: MantenimientoItem[] }> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculos")
    .select("id, numero, fecha_ultimo_mantenimiento, km_actual, km_ultimo_mantenimiento, empresa:empresas(codigo)")
    .not("fecha_ultimo_mantenimiento", "is", null);
  if (error) return { disponible: false, items: [] };
  const vehs = (data ?? []) as unknown as {
    id: string;
    numero: string;
    fecha_ultimo_mantenimiento: string;
    km_actual: number | null;
    km_ultimo_mantenimiento: number | null;
    empresa: { codigo: string } | null;
  }[];
  if (vehs.length === 0) return { disponible: true, items: [] };

  const [clientes, anclas, lecturas] = await Promise.all([
    clientePorVehiculoActivo(),
    anclasInforme(),
    odometrosGps(),
  ]);
  const items = vehs
    .map((v) => {
      const foto = anclas.fotos.get(v.id);
      const kmActual = v.km_actual == null ? null : Number(v.km_actual);
      const fechaTablero = foto && kmActual != null && Math.abs(foto.km - Math.round(kmActual)) <= 1 ? foto.fecha : null;
      const cuenta = kmDesdeServicio({
        fechaServicio: v.fecha_ultimo_mantenimiento,
        kmTablero: kmActual,
        kmEnServicio: v.km_ultimo_mantenimiento == null ? null : Number(v.km_ultimo_mantenimiento),
        lecturas: lecturas.get(v.id) ?? [],
        fechaTablero,
      });
      const kmDesde = cuenta?.km ?? 0;
      const faltan = KM_MANTENIMIENTO - kmDesde;
      const estado: MantenimientoItem["estado"] =
        kmDesde >= KM_MANTENIMIENTO ? "vencido" : kmDesde >= KM_AVISO ? "pronto" : "ok";
      const c = clientes.get(v.id);
      return {
        vehiculoId: v.id,
        vehiculoNumero: v.numero,
        empresa: v.empresa?.codigo ?? null,
        cliente: c?.nombre ?? null,
        contacto: c?.contacto ?? null,
        desde: v.fecha_ultimo_mantenimiento,
        kmDesde,
        faltan,
        estado,
        fuente: cuenta?.fuente ?? "tablero",
      };
    })
    .sort((a, b) => b.kmDesde - a.kmDesde);
  return { disponible: true, items };
}

export type KitTiempoItem = {
  vehiculoId: string;
  vehiculoNumero: string;
  empresa: string | null;
  cliente: string | null;
  contacto: string | null;
  kmActual: number;
  marcaKm: number;
  faltan: number;
  estado: "vencido" | "pronto" | "ok";
};

/** Próxima marca de kit: 100.000 la primera vez, después cada 60.000. */
export function evaluarKitTiempo(kmActual: number): {
  marcaKm: number;
  faltan: number;
  estado: KitTiempoItem["estado"];
} {
  const km = Math.max(0, Math.round(kmActual));
  if (km < KM_KIT_PRIMERA) {
    const faltan = KM_KIT_PRIMERA - km;
    return {
      marcaKm: KM_KIT_PRIMERA,
      faltan,
      estado: faltan <= KM_KIT_AVISO ? "pronto" : "ok",
    };
  }
  const pasadas = Math.floor((km - KM_KIT_PRIMERA) / KM_KIT_TIEMPO);
  const ultima = KM_KIT_PRIMERA + pasadas * KM_KIT_TIEMPO;
  const siguiente = ultima + KM_KIT_TIEMPO;
  if (km <= ultima + KM_KIT_HOLGURA) {
    return { marcaKm: ultima, faltan: ultima - km, estado: "vencido" };
  }
  const faltan = siguiente - km;
  return {
    marcaKm: siguiente,
    faltan,
    estado: faltan <= KM_KIT_AVISO ? "pronto" : "ok",
  };
}

/** El modelo trae la caja. Un carro manual no lleva el ATF de los 50.000. */
export function esTransmisionManual(modelo: string | null | undefined): boolean {
  return /\bmanual\b/i.test(modelo ?? "");
}

/** Aceite ATF y filtro a los 50.000 km. Se cita 5.000 antes y hasta 5.000 después. */
export function evaluarAceiteAtf(
  kmActual: number,
  opts?: { manual?: boolean; hecho?: boolean },
): {
  marcaKm: number;
  faltan: number;
  estado: KitTiempoItem["estado"];
} {
  const km = Math.max(0, Math.round(kmActual));
  const faltan = KM_ATF - km;
  if (opts?.manual || opts?.hecho) {
    return { marcaKm: KM_ATF, faltan, estado: "ok" };
  }
  if (km >= KM_ATF && km <= KM_ATF + KM_KIT_HOLGURA) {
    return { marcaKm: KM_ATF, faltan, estado: "vencido" };
  }
  if (faltan >= 0 && faltan <= KM_KIT_AVISO) {
    return { marcaKm: KM_ATF, faltan, estado: "pronto" };
  }
  return { marcaKm: KM_ATF, faltan, estado: "ok" };
}

async function citasPorKm(
  evaluar: (km: number) => { marcaKm: number; faltan: number; estado: KitTiempoItem["estado"] },
  usarMarcaInforme = false,
): Promise<{ disponible: boolean; items: KitTiempoItem[] }> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculos")
    .select("id, numero, km_actual, estado, empresa:empresas(codigo)")
    .not("km_actual", "is", null)
    .neq("estado", "entregado");
  if (error) return { disponible: false, items: [] };

  const [clientes, anclas, lecturas] = await Promise.all([
    clientePorVehiculoActivo(),
    anclasInforme(),
    odometrosGps(),
  ]);
  const items = ((data ?? []) as unknown as {
    id: string;
    numero: string;
    km_actual: number;
    estado: string | null;
    empresa: { codigo: string } | null;
  }[])
    .filter((v) => !fueraDeFlota(v.estado))
    .map((v) => {
      const km = kmVivo(v.id, Number(v.km_actual), anclas.fotos, lecturas);
      const base = km ?? Math.round(Number(v.km_actual));
      const marca = usarMarcaInforme ? anclas.marcas.get(v.id) : undefined;
      const delInforme = marca != null ? evaluarMarcaInforme(base, marca, KM_KIT_AVISO, KM_KIT_HOLGURA) : null;
      const ev = delInforme && delInforme !== "usar_escala" ? delInforme : evaluar(base);
      const c = clientes.get(v.id);
      return {
        vehiculoId: v.id,
        vehiculoNumero: v.numero,
        empresa: v.empresa?.codigo ?? null,
        cliente: c?.nombre ?? null,
        contacto: c?.contacto ?? null,
        kmActual: base,
        marcaKm: ev.marcaKm,
        faltan: ev.faltan,
        estado: ev.estado,
      };
    })
    .filter((i) => i.estado !== "ok")
    .sort((a, b) => a.faltan - b.faltan);

  return { disponible: true, items };
}

export function kitTiempoKm() {
  return citasPorKm(evaluarKitTiempo, true);
}

async function carrosConAtfHecho(): Promise<Set<string>> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("registros_taller")
    .select("vehiculo_id, tipo, actividades");
  if (error) {
    const retry = await sb.from("registros_taller").select("vehiculo_id, tipo");
    if (retry.error) return new Set();
    return new Set(
      ((retry.data ?? []) as { vehiculo_id: string | null; tipo: string | null }[])
        .filter((r) => r.vehiculo_id && r.tipo === "atf")
        .map((r) => r.vehiculo_id as string),
    );
  }
  const hechos = new Set<string>();
  for (const r of (data ?? []) as {
    vehiculo_id: string | null;
    tipo: string | null;
    actividades: unknown;
  }[]) {
    if (!r.vehiculo_id) continue;
    const acts = Array.isArray(r.actividades) ? r.actividades.map(String) : [];
    if (r.tipo === "atf" || acts.includes("atf")) hechos.add(r.vehiculo_id);
  }
  return hechos;
}

export async function aceiteAtfKm(): Promise<{ disponible: boolean; items: KitTiempoItem[] }> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculos")
    .select("id, numero, km_actual, estado, modelo, empresa:empresas(codigo)")
    .not("km_actual", "is", null)
    .neq("estado", "entregado");
  if (error) return { disponible: false, items: [] };

  const [clientes, anclas, lecturas, hechos] = await Promise.all([
    clientePorVehiculoActivo(),
    anclasInforme(),
    odometrosGps(),
    carrosConAtfHecho(),
  ]);
  const items = ((data ?? []) as unknown as {
    id: string;
    numero: string;
    km_actual: number;
    estado: string | null;
    modelo: string | null;
    empresa: { codigo: string } | null;
  }[])
    .filter((v) => !fueraDeFlota(v.estado))
    .map((v) => {
      const km = kmVivo(v.id, Number(v.km_actual), anclas.fotos, lecturas);
      const base = km ?? Math.round(Number(v.km_actual));
      const manual = esTransmisionManual(v.modelo);
      // En un manual, un registro marcado ATF suele ser el aceite de la caja.
      // No apaga la alerta de un automático, y el manual ni siquiera entra.
      const ev = evaluarAceiteAtf(base, {
        manual,
        hecho: !manual && hechos.has(v.id),
      });
      const c = clientes.get(v.id);
      return {
        vehiculoId: v.id,
        vehiculoNumero: v.numero,
        empresa: v.empresa?.codigo ?? null,
        cliente: c?.nombre ?? null,
        contacto: c?.contacto ?? null,
        kmActual: base,
        marcaKm: ev.marcaKm,
        faltan: ev.faltan,
        estado: ev.estado,
      };
    })
    .filter((i) => i.estado !== "ok")
    .sort((a, b) => a.faltan - b.faltan);

  return { disponible: true, items };
}

/** Días desde la última revisión mensual hasta que toca otra (≈ 1 mes). */
export const DIAS_REVISION_MENSUAL = 30;
export const DIAS_REVISION_AVISO = 7;

export type RevisionMensualItem = {
  vehiculoId: string;
  vehiculoNumero: string;
  empresa: string | null;
  cliente: string | null;
  contacto: string | null;
  ultima: string;
  diasDesde: number;
  faltan: number;
  estado: "vencido" | "pronto" | "ok";
  /** Cita del calendario del informe, si ese día todavía no se atendió. */
  cita: string | null;
};

/** Revisión mensual: una vez al mes, distinta del FULL y del kit. */
export async function revisionMensual(): Promise<{
  disponible: boolean;
  items: RevisionMensualItem[];
}> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculos")
    .select("id, numero, fecha_ultima_revision, estado, empresa:empresas(codigo)")
    .not("fecha_ultima_revision", "is", null);
  if (error) return { disponible: false, items: [] };

  const [clientes, anclas] = await Promise.all([clientePorVehiculoActivo(), anclasInforme()]);
  const hoy = hoyPanama();
  const items = ((data ?? []) as unknown as {
    id: string;
    numero: string;
    fecha_ultima_revision: string;
    estado: string | null;
    empresa: { codigo: string } | null;
  }[])
    .filter((v) => !fueraDeFlota(v.estado))
    .map((v) => {
      const diasDesde = -diasHasta(v.fecha_ultima_revision, hoy);
      const cita = anclas.citas.get(v.id) ?? null;
      const citaPendiente = cita != null && cita > v.fecha_ultima_revision;
      const faltan = citaPendiente ? diasHasta(cita, hoy) : DIAS_REVISION_MENSUAL - diasDesde;
      const estado: RevisionMensualItem["estado"] =
        faltan <= 0 ? "vencido" : faltan <= DIAS_REVISION_AVISO ? "pronto" : "ok";
      const c = clientes.get(v.id);
      return {
        vehiculoId: v.id,
        vehiculoNumero: v.numero,
        empresa: v.empresa?.codigo ?? null,
        cliente: c?.nombre ?? null,
        contacto: c?.contacto ?? null,
        ultima: v.fecha_ultima_revision,
        diasDesde,
        faltan,
        estado,
        cita: citaPendiente ? cita : null,
      };
    })
    .sort((a, b) => a.faltan - b.faltan);

  return { disponible: true, items };
}

export type RevisadoItem = { vehiculoNumero: string; empresa: string | null; cliente: string | null; contacto: string | null; fecha: string; dias: number; nivel: NivelSemaforo };

export async function revisadoSemaforo(): Promise<{ disponible: boolean; items: RevisadoItem[] }> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculos")
    .select("id, numero, revisado_vence, empresa:empresas(codigo)")
    .not("revisado_vence", "is", null);
  if (error) return { disponible: false, items: [] };
  const clientes = await clientePorVehiculoActivo();
  const hoy = hoyPanama();
  const items = ((data ?? []) as unknown as { id: string; numero: string; revisado_vence: string; empresa: { codigo: string } | null }[])
    .map((v) => {
      const dias = diasHasta(v.revisado_vence, hoy);
      const c = clientes.get(v.id);
      return { vehiculoNumero: v.numero, empresa: v.empresa?.codigo ?? null, cliente: c?.nombre ?? null, contacto: c?.contacto ?? null, fecha: v.revisado_vence, dias, nivel: nivelPorDias(dias) };
    })
    .sort((a, b) => a.dias - b.dias);
  return { disponible: true, items };
}
