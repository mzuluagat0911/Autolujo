// Las marcas de pausa, inactivo y devolución viven en `detalle` de la hoja de vida.
// Leerlas sin carro recorre la tabla entera, se cancela por timeout y deja el
// pool de la base sin conexiones: el ingreso y el panel se quedan colgados.
// Estas lecturas entran por el índice (vehiculo_id, fecha).

import { createServerSupabase } from "@/lib/supabase/server";

const PAGINA = 1000;
const LOTE = 40;

export type EventoMarca = {
  vehiculo_id: string;
  fecha: string;
  detalle: string;
  created_at: string;
};

export async function vehiculosEstado(): Promise<{ id: string; estado: string }[]> {
  const sb = createServerSupabase();
  const out: { id: string; estado: string }[] = [];
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await sb
      .from("vehiculos")
      .select("id, estado")
      .order("id", { ascending: true })
      .range(desde, desde + PAGINA - 1);
    if (error) throw new Error(error.message);
    const filas = (data ?? []) as { id: string; estado: string }[];
    out.push(...filas);
    if (filas.length < PAGINA) break;
  }
  return out;
}

/** Eventos de marca de esos carros, del más nuevo al más viejo. */
export async function eventosDeMarca(vehiculoIds: string[], filtroOr: string): Promise<EventoMarca[]> {
  const ids = [...new Set(vehiculoIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const sb = createServerSupabase();
  const out: EventoMarca[] = [];
  for (let i = 0; i < ids.length; i += LOTE) {
    const lote = ids.slice(i, i + LOTE);
    for (let desde = 0; ; desde += PAGINA) {
      const { data, error } = await sb
        .from("vehiculo_eventos")
        .select("vehiculo_id, fecha, detalle, created_at")
        .in("vehiculo_id", lote)
        .or(filtroOr)
        .order("vehiculo_id", { ascending: true })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(desde, desde + PAGINA - 1);
      if (error) throw new Error(error.message);
      const filas = (data ?? []) as EventoMarca[];
      out.push(...filas);
      if (filas.length < PAGINA) break;
    }
  }
  out.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  return out;
}
