import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * El Word de muestra trae 003044. El siguiente es 003045.
 * Medianoche del 30 nov 2026 en Panamá: desde ahí, el primero que se creó
 * lleva 003045, el siguiente 003046, y así. Un contrato de antes se queda
 * con el número de la plantilla.
 */
const DESDE = "2026-11-30T05:00:00.000Z";
const BASE = 3044;

/** Número de 6 dígitos del contrato. Si ya está guardado, ese vale. */
export async function numeroDeContrato(sb: SupabaseClient, contratoId: string): Promise<string | null> {
  const leido = await sb.from("contratos").select("numero_contrato").eq("id", contratoId).maybeSingle();
  const columna = !leido.error;
  if (columna) {
    const actual = (leido.data as { numero_contrato?: string | null } | null)?.numero_contrato?.trim();
    if (actual) return actual;
  }

  const calculado = await numeroPorOrden(sb, contratoId);
  if (!calculado || !columna) return calculado;

  const guardado = await sb
    .from("contratos")
    .update({ numero_contrato: calculado })
    .eq("id", contratoId)
    .is("numero_contrato", null)
    .select("numero_contrato")
    .maybeSingle();
  if (!guardado.error) {
    const escrito = (guardado.data as { numero_contrato?: string | null } | null)?.numero_contrato?.trim();
    if (escrito) return escrito;
  }
  const otra = await sb.from("contratos").select("numero_contrato").eq("id", contratoId).maybeSingle();
  const ya = (otra.data as { numero_contrato?: string | null } | null)?.numero_contrato?.trim();
  return ya || calculado;
}

async function numeroPorOrden(sb: SupabaseClient, contratoId: string): Promise<string | null> {
  const fila = await sb.from("contratos").select("created_at").eq("id", contratoId).maybeSingle();
  if (fila.error || !fila.data) return null;
  const creado = String((fila.data as { created_at: string }).created_at);
  if (Number.isNaN(Date.parse(creado)) || Date.parse(creado) < Date.parse(DESDE)) return null;

  const antes = await sb
    .from("contratos")
    .select("id", { count: "exact", head: true })
    .gte("created_at", DESDE)
    .lt("created_at", creado);
  if (antes.error || antes.count == null) return null;

  const empate = await sb
    .from("contratos")
    .select("id", { count: "exact", head: true })
    .eq("created_at", creado)
    .lte("id", contratoId);
  if (empate.error || empate.count == null) return null;

  return String(BASE + antes.count + empate.count).padStart(6, "0");
}
