"use server";

import { sesionEquipo } from "@/lib/equipo/sesion";
import {
  guardarMensajeMantenimiento,
  hiloMantenimiento,
  listarChatsMantenimiento,
  responderMantenimiento,
  ventanaWhatsAppAbierta,
} from "@/lib/operaciones/chats";
import { phoneIdMantenimiento } from "@/lib/operaciones/whatsapp";
import { createServerSupabase } from "@/lib/supabase/server";
import { sendAudioBytes } from "@/lib/whatsapp/client";
import { idMensajeEnviado } from "@/lib/comercial/entrega";
import { wavANotaOpus } from "@/lib/whatsapp/nota-voz";

async function puedeOperar() {
  const sesion = await sesionEquipo();
  if (!sesion) return { ok: false as const, error: "Tenés que iniciar sesión." };
  if (!sesion.modulos.includes("operaciones") && !sesion.modulos.includes("cartera")) {
    return { ok: false as const, error: "No tenés permiso de operaciones." };
  }
  return { ok: true as const, sesion };
}

export async function cargarBandejaMantenimiento() {
  return listarChatsMantenimiento();
}

export async function cargarHiloMantenimiento(conversacionId: string, antesDe?: string | null) {
  return hiloMantenimiento(conversacionId, antesDe);
}

export async function enviarRespuestaMantenimiento(formData: FormData) {
  const acceso = await puedeOperar();
  if (!acceso.ok) return acceso;
  return responderMantenimiento({
    conversacionId: String(formData.get("conversacion_id") ?? ""),
    texto: String(formData.get("texto") ?? ""),
    autorId: acceso.sesion.id,
  });
}

export async function enviarAudioMantenimiento(formData: FormData) {
  const acceso = await puedeOperar();
  if (!acceso.ok) return acceso;
  const id = String(formData.get("conversacion_id") ?? "");
  const file = formData.get("audio");
  if (!id) return { ok: false as const, error: "Falta la conversación." };
  if (!(file instanceof File) || file.size < 200) {
    return { ok: false as const, error: "La nota quedó vacía." };
  }
  if (file.size > 16 * 1024 * 1024) {
    return { ok: false as const, error: "El audio es demasiado pesado (máx. 16 MB)." };
  }
  const phoneId = phoneIdMantenimiento();
  if (!phoneId) return { ok: false as const, error: "Falta WHATSAPP_MANTENIMIENTO_PHONE_NUMBER_ID." };

  const sb = createServerSupabase();
  const { data: conv, error } = await sb
    .from("conversaciones_mantenimiento")
    .select("wa_numero, ultimo_entrante_at")
    .eq("id", id)
    .maybeSingle();
  if (error || !conv) return { ok: false as const, error: "No encontré el chat." };
  const fila = conv as { wa_numero: string; ultimo_entrante_at: string | null };
  if (!ventanaWhatsAppAbierta(fila.ultimo_entrante_at)) {
    return {
      ok: false as const,
      error: "La ventana de 24 horas está cerrada. El cliente tiene que escribir primero.",
    };
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const ogg = wavANotaOpus(bytes);
    const enviado = await sendAudioBytes(fila.wa_numero, ogg, "audio/ogg", "nota.ogg", true, phoneId);
    const path = `chat-audio/${id}/${Date.now()}.wav`;
    const { error: upErr } = await sb.storage.from("comprobantes").upload(path, bytes, {
      contentType: "audio/wav",
      upsert: false,
    });
    await guardarMensajeMantenimiento({
      waNumero: fila.wa_numero,
      texto: "🎤 Nota de voz",
      direccion: "out",
      tipo: "audio",
      mediaPath: upErr ? null : path,
      autorId: acceso.sesion.id,
      waMessageId: idMensajeEnviado(enviado),
    });
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "No se pudo enviar el audio." };
  }
}
