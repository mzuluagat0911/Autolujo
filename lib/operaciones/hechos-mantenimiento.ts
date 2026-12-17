// Mantenimientos y revisiones ya hechos. "Todos" incluye FULL, kit, ATF,
// revisión, alistamiento y el resto. No entra la marca de "próximo" del informe.

import { createServerSupabase } from "@/lib/supabase/server";
import { finMes, inicioMes, sumarDias } from "@/lib/cartera/fecha";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { etiquetaPausa } from "@/lib/cartera/pausa-productiva";
import { parseAlistamiento, resumenAlistamiento } from "@/lib/operaciones/alistamiento-formato";

export type PeriodoHechos = "dia" | "semana" | "mes";
export type ClaseHecho = "full" | "kit" | "atf" | "revision" | "alistamiento" | "otro";

export type HechoMantenimiento = {
  id: string;
  fecha: string;
  vehiculoId: string;
  carro: string;
  clase: ClaseHecho;
  titulo: string;
  resumen: string;
  km: number | null;
  lugar: string | null;
};

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export function rangoHechos(
  periodo: PeriodoHechos,
  ancla: string,
): { desde: string; hasta: string } {
  if (periodo === "dia") return { desde: ancla, hasta: ancla };
  if (periodo === "mes") return { desde: inicioMes(ancla), hasta: finMes(ancla) };
  const dow = new Date(`${ancla}T12:00:00Z`).getUTCDay();
  const diffLunes = dow === 0 ? -6 : 1 - dow;
  const desde = sumarDias(ancla, diffLunes);
  return { desde, hasta: sumarDias(desde, 6) };
}

export function claseDeMantenimiento(
  titulo: string | null | undefined,
  detalle: string | null | undefined,
  origen?: string | null,
  tipo?: string | null,
): ClaseHecho | null {
  const t = titulo ?? "";
  if (/pr[oó]ximo/i.test(t)) return null;
  if (origen === "alistamiento") return "alistamiento";
  const blob = `${t} ${detalle ?? ""}`;
  if (/\batf\b/i.test(blob)) return "atf";
  if (/kit de tiempos|^kit\b/i.test(t)) return "kit";
  if (/full|6[\.\s]?000/i.test(blob)) return "full";
  if (tipo === "revision" || /revisi/i.test(t)) return "revision";
  if (tipo === "mantenimiento") return "otro";
  return null;
}

/** Lo que se lee bajo el carro. Nunca el JSON del formato ni un código interno. */
export function resumenHecho(titulo: string, detalle: string | null): string {
  const ficha = parseAlistamiento(detalle);
  if (ficha) return resumenAlistamiento(ficha);
  const limpio = (detalle ?? "").replace(/\s+/g, " ").trim();
  if (!limpio || limpio.startsWith("{") || limpio.startsWith("[")) return "";
  const pausa = /^pausa-productiva:([a-z]+)(?::(\d{4}-\d{2}-\d{2}))?$/.exec(limpio);
  if (pausa) {
    const nombre = etiquetaPausa(pausa[1]);
    return pausa[2] ? `${nombre} hasta ${pausa[2]}` : nombre;
  }
  if (
    limpio.startsWith("inactivo:") ||
    limpio === "inactivo-anulado" ||
    limpio === "retorno-productivo" ||
    limpio.startsWith("caso-archivado:")
  ) {
    return "";
  }
  const sinTitulo = limpio.toLowerCase().startsWith(titulo.toLowerCase().slice(0, 16))
    ? limpio.slice(titulo.length).trim()
    : limpio;
  return sinTitulo.slice(0, 120);
}

export async function listarHechosMantenimiento(
  desde: string,
  hasta: string,
): Promise<HechoMantenimiento[]> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculo_eventos")
    .select(
      "id, fecha, tipo, titulo, detalle, km, lugar, origen, vehiculo_id, vehiculo:vehiculos(numero, empresa:empresas(codigo))",
    )
    .in("tipo", ["mantenimiento", "revision"])
    .gte("fecha", desde)
    .lte("fecha", hasta)
    .neq("origen", "informe")
    .order("fecha", { ascending: false })
    .limit(800);
  if (error || !data) return [];

  const out: HechoMantenimiento[] = [];
  for (const row of data as {
    id: string;
    fecha: string;
    tipo: string | null;
    titulo: string | null;
    detalle: string | null;
    km: number | null;
    lugar: string | null;
    origen: string | null;
    vehiculo_id: string;
    vehiculo:
      | {
          numero?: string;
          empresa?: { codigo?: string } | { codigo?: string }[] | null;
        }
      | {
          numero?: string;
          empresa?: { codigo?: string } | { codigo?: string }[] | null;
        }[]
      | null;
  }[]) {
    const clase = claseDeMantenimiento(row.titulo, row.detalle, row.origen, row.tipo);
    if (!clase) continue;
    const veh = uno(row.vehiculo);
    const emp = uno(veh?.empresa ?? null);
    const titulo = (row.titulo ?? "").trim() || "Mantenimiento";
    out.push({
      id: row.id,
      fecha: String(row.fecha).slice(0, 10),
      vehiculoId: row.vehiculo_id,
      carro: etiquetaCarroUi(emp?.codigo, veh?.numero ?? ""),
      clase,
      titulo,
      resumen: resumenHecho(titulo, row.detalle),
      km: row.km != null ? Number(row.km) : null,
      lugar: row.lugar?.trim() || null,
    });
  }
  return out;
}
