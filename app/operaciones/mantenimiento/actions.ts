"use server";

import { revalidatePath } from "next/cache";
import { sesionEquipo } from "@/lib/equipo/sesion";
import { crearCitaTaller, type TipoCitaTaller } from "@/lib/operaciones/agenda";
import { notificarCitaAgendada } from "@/lib/operaciones/aviso-citas";
import { sedeEntregaDelCarro, type SedeTaller } from "@/lib/operaciones/sede-entrega";

export type ResultadoAgendar =
  | { ok: true; whatsappEnviado: boolean; msg: string; fecha: string }
  | { ok: false; msg: string };

export async function agendarYNotificarAction(formData: FormData): Promise<ResultadoAgendar> {
  const sesion = await sesionEquipo();
  if (!sesion) return { ok: false, msg: "Tenés que iniciar sesión." };
  if (!sesion.modulos.includes("operaciones") && !sesion.modulos.includes("cartera")) {
    return { ok: false, msg: "No tenés permiso de operaciones." };
  }

  const vehiculoId = String(formData.get("vehiculo_id") ?? "").trim();
  const tipo = String(formData.get("tipo") ?? "").trim() as TipoCitaTaller;
  const fecha = String(formData.get("fecha") ?? "").trim();
  const horaTexto = String(formData.get("hora_texto") ?? "").trim() || null;
  const sucursalRaw = String(formData.get("sucursal") ?? "").trim();
  const trabajo = String(formData.get("trabajo") ?? "").trim() || null;
  const montoRaw = String(formData.get("monto_cliente") ?? "").trim();
  const montoCliente = montoRaw ? Number(montoRaw.replace(",", ".")) : null;

  let sucursal: SedeTaller | null =
    sucursalRaw === "juan_diaz" || sucursalRaw === "chorrera" ? sucursalRaw : null;
  if (!sucursal && vehiculoId) {
    sucursal = await sedeEntregaDelCarro(vehiculoId);
  }
  if (!sucursal) {
    return { ok: false, msg: "Ese carro no tiene sede de entrega. Elegí Juan Díaz o La Chorrera." };
  }

  const creada = await crearCitaTaller({
    vehiculoId,
    tipo,
    fecha,
    horaTexto,
    sucursal,
    trabajo,
    montoCliente: montoCliente != null && Number.isFinite(montoCliente) ? montoCliente : null,
    creadoPor: sesion.id,
  });
  if (!creada.ok) return { ok: false, msg: creada.msg };

  // Improductivo / alistamiento / sin contrato activo: se cita el carro, no al cliente.
  const { createServerSupabase } = await import("@/lib/supabase/server");
  const sb = createServerSupabase();
  const { data: contratoActivo } = await sb
    .from("contratos")
    .select("id")
    .eq("vehiculo_id", vehiculoId)
    .eq("estado", "activo")
    .limit(1)
    .maybeSingle();
  if (!contratoActivo) {
    revalidatePath("/operaciones/agenda");
    revalidatePath("/operaciones/mantenimiento");
    return {
      ok: true,
      whatsappEnviado: false,
      fecha,
      msg: `${creada.msg} Sin cliente activo: no se envió WhatsApp.`,
    };
  }

  const aviso = await notificarCitaAgendada({
    vehiculoId,
    tipo,
    fecha,
    horaTexto,
    sucursal,
    trabajo,
    montoCliente: montoCliente != null && Number.isFinite(montoCliente) ? montoCliente : null,
  });

  revalidatePath("/operaciones/agenda");
  revalidatePath("/operaciones/mantenimiento");

  if (aviso.enviado) {
    return {
      ok: true,
      whatsappEnviado: true,
      fecha,
      msg: `${creada.msg} WhatsApp enviado al cliente.`,
    };
  }
  return {
    ok: true,
    whatsappEnviado: false,
    fecha,
    msg: `${creada.msg} No salió el WhatsApp (${aviso.motivo}).`,
  };
}
