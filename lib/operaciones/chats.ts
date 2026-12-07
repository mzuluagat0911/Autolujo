// Bandeja del WhatsApp de mantenimiento (+507 6623-6501). No mezcla cobro ni comercial.

import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { createServerSupabase } from "@/lib/supabase/server";
import { normalizarTelefono } from "@/lib/cartera/telefono";
import { sendText } from "@/lib/whatsapp/client";
import { phoneIdMantenimiento } from "./whatsapp";

export type ChatMantenimiento = {
  id: string;
  waNumero: string;
  nombre: string | null;
  carro: string | null;
  ultimoTexto: string | null;
  ultimoMensajeAt: string | null;
  ultimoEntranteAt: string | null;
  noLeidos: number;
  respondio: boolean;
};

export type MensajeMantenimiento = {
  id: string;
  direccion: "in" | "out";
  tipo: "text" | "audio" | "image" | "system";
  texto: string | null;
  mediaUrl: string | null;
  createdAt: string;
  autorNombre: string | null;
};

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

function tablaAusente(message: string): boolean {
  return /conversaciones_mantenimiento|mensajes_mantenimiento|schema cache|could not find the table/i.test(
    message,
  );
}

export async function listarChatsMantenimiento(): Promise<{
  chats: ChatMantenimiento[];
  error: string | null;
}> {
  const sb = createServerSupabase();
  const filas: Record<string, unknown>[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb
      .from("conversaciones_mantenimiento")
      .select("id, wa_numero, nombre, ultimo_texto, ultimo_mensaje_at, ultimo_entrante_at, no_leidos, vehiculo:vehiculos(numero, empresa:empresas(codigo))")
      .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
      .range(desde, desde + 999);
    if (error) {
      if (tablaAusente(error.message)) {
        return { chats: [], error: "Falta aplicar la migración 0058 (chats de mantenimiento)." };
      }
      return { chats: [], error: error.message };
    }
    const lote = (data ?? []) as Record<string, unknown>[];
    filas.push(...lote);
    if (lote.length < 1000) break;
  }
  return {
    chats: filas.map((r) => {
      const veh = uno(r.vehiculo as { numero: string; empresa: { codigo: string } | { codigo: string }[] | null } | null);
      const emp = uno(veh?.empresa ?? null);
      return {
        id: String(r.id),
        waNumero: String(r.wa_numero ?? ""),
        nombre: (r.nombre as string | null) ?? null,
        carro: veh ? etiquetaCarroUi(emp?.codigo, veh.numero) : null,
        ultimoTexto: (r.ultimo_texto as string | null) ?? null,
        ultimoMensajeAt: (r.ultimo_mensaje_at as string | null) ?? null,
        ultimoEntranteAt: (r.ultimo_entrante_at as string | null) ?? null,
        noLeidos: Number(r.no_leidos) || 0,
        respondio: Boolean(r.ultimo_entrante_at),
      };
    }),
    error: null,
  };
}

const PAGINA_HILO = 80;

function faltaColumnaMedia(message: string): boolean {
  return /tipo|media_path|schema cache|could not find the column/i.test(message);
}

/** WhatsApp solo deja texto libre 24 h después del último mensaje del cliente. */
export function ventanaWhatsAppAbierta(iso: string | null, ahora = Date.now()): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && ahora - t < 24 * 60 * 60 * 1000;
}

export async function hiloMantenimiento(
  conversacionId: string,
  antesDe?: string | null,
): Promise<{
  mensajes: MensajeMantenimiento[];
  hayAnteriores: boolean;
  error: string | null;
}> {
  const sb = createServerSupabase();
  if (!antesDe) {
    await sb.from("conversaciones_mantenimiento").update({ no_leidos: 0 }).eq("id", conversacionId);
  }
  const campos = "id, direccion, texto, tipo, media_path, created_at, autor:equipo!mensajes_mantenimiento_autor_id_fkey(nombre)";
  const base = "id, direccion, texto, created_at, autor:equipo!mensajes_mantenimiento_autor_id_fkey(nombre)";
  let conMedia = true;
  let q = sb
    .from("mensajes_mantenimiento")
    .select(campos)
    .eq("conversacion_id", conversacionId)
    .order("created_at", { ascending: false })
    .limit(PAGINA_HILO + 1);
  if (antesDe) q = q.lt("created_at", antesDe);
  let { data, error } = await q;
  if (error && faltaColumnaMedia(error.message)) {
    conMedia = false;
    let q2 = sb
      .from("mensajes_mantenimiento")
      .select(base)
      .eq("conversacion_id", conversacionId)
      .order("created_at", { ascending: false })
      .limit(PAGINA_HILO + 1);
    if (antesDe) q2 = q2.lt("created_at", antesDe);
    const segundo = await q2;
    data = (segundo.data ?? null) as typeof data;
    error = segundo.error;
  }
  if (error) return { mensajes: [], hayAnteriores: false, error: error.message };

  const crudos = ((data ?? []) as Record<string, unknown>[]).slice().reverse();
  const hayAnteriores = crudos.length > PAGINA_HILO;
  const pagina = hayAnteriores ? crudos.slice(crudos.length - PAGINA_HILO) : crudos;
  const paths = conMedia
    ? pagina.map((r) => (r.media_path as string | null) ?? "").filter(Boolean)
    : [];
  const firmas = new Map<string, string>();
  if (paths.length) {
    const { data: urls } = await sb.storage.from("comprobantes").createSignedUrls(paths, 3600);
    for (const item of urls ?? []) {
      if (item.path && item.signedUrl) firmas.set(item.path, item.signedUrl);
    }
  }
  return {
    hayAnteriores,
    error: null,
    mensajes: pagina.map((r) => {
      const autor = uno(r.autor as { nombre?: string } | { nombre?: string }[] | null);
      const path = conMedia ? ((r.media_path as string | null) ?? null) : null;
      const tipo = (conMedia ? r.tipo : "text") as MensajeMantenimiento["tipo"];
      return {
        id: String(r.id),
        direccion: r.direccion as "in" | "out",
        tipo: tipo === "audio" || tipo === "image" || tipo === "system" ? tipo : "text",
        texto: (r.texto as string | null) ?? null,
        mediaUrl: path ? (firmas.get(path) ?? null) : null,
        createdAt: String(r.created_at ?? ""),
        autorNombre: autor?.nombre ?? null,
      };
    }),
  };
}

/** Entrante o saliente desde el webhook / la bandeja. */
async function vinculoDelNumero(wa: string): Promise<{ vehiculoId: string | null; nombre: string | null }> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("propuestas_cita_taller")
    .select("vehiculo_id, cliente:clientes(nombre)")
    .eq("wa_numero", wa)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const fila = data as { vehiculo_id?: string | null; cliente?: { nombre?: string | null } | { nombre?: string | null }[] | null } | null;
  const cli = uno(fila?.cliente ?? null);
  return { vehiculoId: fila?.vehiculo_id ?? null, nombre: cli?.nombre?.trim() || null };
}

export async function guardarMensajeMantenimiento(input: {
  waNumero: string;
  texto: string | null;
  direccion: "in" | "out";
  waMessageId?: string | null;
  nombrePerfil?: string | null;
  nombreCliente?: string | null;
  vehiculoId?: string | null;
  tipo?: "text" | "audio" | "image" | "system";
  mediaPath?: string | null;
  autorId?: string | null;
}): Promise<{ conversacionId: string; mensajeId: string | null } | null> {
  const wa = normalizarTelefono(input.waNumero) ?? String(input.waNumero ?? "").replace(/\D/g, "");
  if (!wa) return null;
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  const pedido = {
    vehiculoId: input.vehiculoId ?? null,
    nombre: input.nombreCliente?.trim() || null,
  };
  const vinculo = pedido.vehiculoId ? pedido : await vinculoDelNumero(wa);
  const nombre = vinculo.nombre || input.nombrePerfil?.trim() || null;

  const { data: prev } = await sb
    .from("conversaciones_mantenimiento")
    .select("id, no_leidos, nombre, vehiculo_id")
    .eq("wa_numero", wa)
    .maybeSingle();

  let conversacionId = (prev as { id: string } | null)?.id ?? null;
  if (!conversacionId) {
    const { data: creada, error } = await sb
      .from("conversaciones_mantenimiento")
      .insert({
        wa_numero: wa,
        nombre,
        vehiculo_id: vinculo.vehiculoId,
        ultimo_mensaje_at: ahora,
        ultimo_entrante_at: input.direccion === "in" ? ahora : null,
        ultimo_texto: (input.texto ?? "").slice(0, 280) || null,
        no_leidos: input.direccion === "in" ? 1 : 0,
        updated_at: ahora,
      })
      .select("id")
      .single();
    if (error || !creada) {
      console.error("[mant-chat] crear conv", error?.message);
      return null;
    }
    conversacionId = (creada as { id: string }).id;
  } else {
    const noLeidos = Number((prev as { no_leidos?: number }).no_leidos) || 0;
    const patch: Record<string, unknown> = {
      ultimo_mensaje_at: ahora,
      ultimo_texto: (input.texto ?? "").slice(0, 280) || null,
      updated_at: ahora,
    };
    if (input.direccion === "in") {
      patch.ultimo_entrante_at = ahora;
      patch.no_leidos = noLeidos + 1;
    }
    const previa = prev as { nombre?: string | null; vehiculo_id?: string | null };
    if (!previa.vehiculo_id && vinculo.vehiculoId) patch.vehiculo_id = vinculo.vehiculoId;
    if (!previa.nombre && nombre) patch.nombre = nombre;
    await sb.from("conversaciones_mantenimiento").update(patch).eq("id", conversacionId);
  }

  if (input.waMessageId) {
    const { data: dup } = await sb
      .from("mensajes_mantenimiento")
      .select("id")
      .eq("wa_message_id", input.waMessageId)
      .maybeSingle();
    if (dup) return { conversacionId, mensajeId: String((dup as { id: string }).id) };
  }

  const fila = {
    conversacion_id: conversacionId,
    direccion: input.direccion,
    texto: input.texto,
    wa_message_id: input.waMessageId ?? null,
    autor_id: input.autorId ?? null,
    tipo: input.tipo ?? "text",
    media_path: input.mediaPath ?? null,
  };
  let { data: creado, error: mErr } = await sb.from("mensajes_mantenimiento").insert(fila).select("id").single();
  if (mErr && faltaColumnaMedia(mErr.message)) {
    const { tipo: _t, media_path: _m, ...sinMedia } = fila;
    const segundo = await sb.from("mensajes_mantenimiento").insert(sinMedia).select("id").single();
    creado = segundo.data;
    mErr = segundo.error;
  }
  if (mErr) console.error("[mant-chat] mensaje", mErr.message);
  return { conversacionId, mensajeId: creado ? String((creado as { id: string }).id) : null };
}

export async function adjuntarMediaMantenimiento(
  mensajeId: string,
  tipo: "audio" | "image",
  mediaPath: string,
) {
  const sb = createServerSupabase();
  const { error } = await sb
    .from("mensajes_mantenimiento")
    .update({ tipo, media_path: mediaPath })
    .eq("id", mensajeId);
  if (error && !faltaColumnaMedia(error.message)) console.error("[mant-chat] media", error.message);
}

export async function responderMantenimiento(input: {
  conversacionId: string;
  texto: string;
  autorId?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const texto = input.texto.trim();
  if (!texto) return { ok: false, error: "Escribí el mensaje." };
  const phoneId = phoneIdMantenimiento();
  if (!phoneId) return { ok: false, error: "Falta WHATSAPP_MANTENIMIENTO_PHONE_NUMBER_ID." };

  const sb = createServerSupabase();
  const { data: conv, error } = await sb
    .from("conversaciones_mantenimiento")
    .select("id, wa_numero, ultimo_entrante_at")
    .eq("id", input.conversacionId)
    .maybeSingle();
  if (error || !conv) return { ok: false, error: error?.message ?? "No encontré el chat." };
  const fila = conv as { wa_numero: string; ultimo_entrante_at: string | null };
  if (!ventanaWhatsAppAbierta(fila.ultimo_entrante_at)) {
    return {
      ok: false,
      error: "La ventana de 24 horas está cerrada. El cliente tiene que escribir primero para poder responderle.",
    };
  }

  const to = String(fila.wa_numero);
  try {
    await sendText(to, texto, phoneId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo enviar por WhatsApp." };
  }

  await guardarMensajeMantenimiento({
    waNumero: to,
    texto,
    direccion: "out",
    autorId: input.autorId ?? null,
  });
  return { ok: true };
}
