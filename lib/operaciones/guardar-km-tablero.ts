import { hoyPanama } from "@/lib/cartera/fecha";
import { createServerSupabase } from "@/lib/supabase/server";
import { leerKmTablero } from "./km-tablero";

export type ResultadoKmTablero = { ok: true; msg: string; km: number } | { ok: false; msg: string };

/**
 * Deja el kilometraje real del tablero. Mantenimiento, kit y ATF parten de
 * este número. Desde hoy, si el GPS avanza de forma creíble, se suma ese avance.
 */
export async function guardarKmTablero(input: {
  vehiculoId: string;
  km: string | number | null | undefined;
}): Promise<ResultadoKmTablero> {
  const id = String(input.vehiculoId ?? "").trim();
  if (!id) return { ok: false, msg: "Falta el carro." };
  const km = leerKmTablero(input.km);
  if (km == null) return { ok: false, msg: "El kilometraje tiene que ser un número entero, sin decimales." };

  const sb = createServerSupabase();
  const { data: veh, error: leerErr } = await sb
    .from("vehiculos")
    .select("id, km_actual")
    .eq("id", id)
    .maybeSingle();
  if (leerErr) return { ok: false, msg: leerErr.message };
  if (!veh) return { ok: false, msg: "No encontré ese carro." };

  const anterior = (veh as { km_actual: number | null }).km_actual;
  const anteriorN = anterior == null ? null : Math.round(Number(anterior));
  if (anteriorN === km) {
    return { ok: true, msg: `El kilometraje ya estaba en ${km.toLocaleString("es-PA")} km.`, km };
  }

  const { error: updErr } = await sb.from("vehiculos").update({ km_actual: km }).eq("id", id);
  if (updErr) return { ok: false, msg: updErr.message };

  const hoy = hoyPanama();
  const { error: delErr } = await sb
    .from("vehiculo_eventos")
    .delete()
    .eq("vehiculo_id", id)
    .eq("origen", "informe")
    .eq("titulo", "Tablero informe");
  if (delErr) return { ok: false, msg: delErr.message };

  const { error: fotoErr } = await sb.from("vehiculo_eventos").insert({
    vehiculo_id: id,
    fecha: hoy,
    tipo: "otro",
    titulo: "Tablero informe",
    km,
    origen: "informe",
  });
  if (fotoErr) return { ok: false, msg: fotoErr.message };

  const detalle =
    anteriorN == null
      ? `Quedó el kilometraje del tablero: ${km.toLocaleString("es-PA")} km.`
      : `Antes ${anteriorN.toLocaleString("es-PA")} km. Quedó el del tablero: ${km.toLocaleString("es-PA")} km.`;
  const { error: hvErr } = await sb.from("vehiculo_eventos").insert({
    vehiculo_id: id,
    fecha: hoy,
    tipo: "otro",
    titulo: "Kilometraje corregido",
    detalle,
    km,
    origen: "manual",
  });
  if (hvErr) return { ok: false, msg: hvErr.message };

  return {
    ok: true,
    msg: `Kilometraje del tablero: ${km.toLocaleString("es-PA")} km.`,
    km,
  };
}
