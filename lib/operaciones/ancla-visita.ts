// Cuando un formulario de taller queda guardado, el carro tiene que quedar
// anclado y la cita abierta de ese servicio tiene que cerrarse. Si no, el
// informe lo vuelve a marcar y se agenda otra cita igual.

import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama, sumarDias } from "@/lib/cartera/fecha";

export type TipoCitaAncla =
  | "revision_mensual"
  | "mantenimiento_6000"
  | "kit_tiempos"
  | "atf"
  | "mecanica";

/** El concepto del formato de alistamiento, y la cita que le corresponde. */
export function tiposCitaDeConcepto(concepto: string): TipoCitaAncla[] {
  if (concepto === "revision") return ["revision_mensual"];
  if (concepto === "mantenimiento") return ["mantenimiento_6000"];
  return [];
}

/** Una visita de estos días cierra la cita abierta. Un formato viejo no toca la agenda de ahora. */
export function visitaCierraCitas(fecha: string, hoy = hoyPanama()): boolean {
  return fecha >= sumarDias(hoy, -3);
}

/** El ancla solo avanza. Un evento anterior no borra una visita más nueva. */
export function anclaAvanza(fechaNueva: string, fechaActual: string | null | undefined): boolean {
  if (!fechaActual) return true;
  return fechaNueva >= String(fechaActual).slice(0, 10);
}

export async function cerrarCitasAbiertas(input: {
  vehiculoId: string;
  tipos: readonly string[];
  km?: number | null;
  exceptoId?: string | null;
}): Promise<void> {
  if (!input.vehiculoId || input.tipos.length === 0) return;
  const sb = createServerSupabase();
  let q = sb
    .from("citas_taller")
    .update({
      estado: "hecha",
      km_al_atender: input.km ?? null,
      atendido_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("vehiculo_id", input.vehiculoId)
    .in("tipo", [...input.tipos])
    .in("estado", ["programada", "llego"]);
  if (input.exceptoId) q = q.neq("id", input.exceptoId);
  await q;
}

/** Revisión o mantenimiento: actualiza el carro y, si la visita es de ahora, cierra la cita abierta. */
export async function anclarVisitaCarro(input: {
  vehiculoId: string;
  fecha: string;
  km: number | null;
  revision?: boolean;
  mantenimiento?: boolean;
  tiposCita?: readonly string[];
}): Promise<void> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("vehiculos")
    .select("fecha_ultima_revision, fecha_ultimo_mantenimiento")
    .eq("id", input.vehiculoId)
    .maybeSingle();
  const carro = data as {
    fecha_ultima_revision: string | null;
    fecha_ultimo_mantenimiento: string | null;
  } | null;

  if (input.revision && anclaAvanza(input.fecha, carro?.fecha_ultima_revision)) {
    await sb.from("vehiculos").update({ fecha_ultima_revision: input.fecha }).eq("id", input.vehiculoId);
  }
  if (input.mantenimiento && anclaAvanza(input.fecha, carro?.fecha_ultimo_mantenimiento)) {
    const patch: Record<string, unknown> = { fecha_ultimo_mantenimiento: input.fecha };
    if (input.km != null) patch.km_ultimo_mantenimiento = Math.round(input.km);
    await sb.from("vehiculos").update(patch).eq("id", input.vehiculoId);
  }

  const tipos = input.tiposCita ?? [
    ...(input.revision ? ["revision_mensual"] : []),
    ...(input.mantenimiento ? ["mantenimiento_6000"] : []),
  ];
  if (tipos.length && visitaCierraCitas(input.fecha)) {
    await cerrarCitasAbiertas({
      vehiculoId: input.vehiculoId,
      tipos,
      km: input.km,
    });
  }
}
