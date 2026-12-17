"use server";

import { sendAudioBytes, sendTemplate, sendText } from "@/lib/whatsapp/client";
import { wavANotaOpus } from "@/lib/whatsapp/nota-voz";
import {
  tomarChat,
  devolverAlAgente,
  registrarMensaje,
  ventanaAbierta,
  marcarLeida,
} from "@/lib/cartera/pipeline";
import { createServerSupabase } from "@/lib/supabase/server";
import { cobroHoyContrato } from "@/lib/cartera/cobro-hoy";
import { estadoCuentaContrato } from "@/lib/cartera/estado-cuenta";
import { estadosCuentaPanel } from "@/lib/cartera/estado-cuenta-cache";
import { revalidatePath } from "next/cache";
import type { ConversacionDetalle, ConversacionLista, Mensaje, VigiaChat } from "./types";
import { huellaBandeja } from "./pulso";
import { alertasGpsPendientes, marcarAlertaGpsVista } from "@/lib/gps/revisar-dia";
import { marcarAlertaSalidaVista, salidasAlertasPendientes, salidasPendientesAval } from "@/lib/cartera/salidas-aplicar";

export async function accionTomarChat(formData: FormData): Promise<{ ok: boolean; error?: string }> {
  const id = String(formData.get("conversacion_id") ?? "");
  if (!id) return { ok: false, error: "Falta la conversación." };
  try {
    await tomarChat(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo tomar el chat." };
  }
}

export async function accionDevolverAgente(
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  const id = String(formData.get("conversacion_id") ?? "");
  if (!id) return { ok: false, error: "Falta la conversación." };
  try {
    await devolverAlAgente(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo devolver el chat." };
  }
}

export async function accionMarcarLeida(conversacionId: string): Promise<void> {
  if (!conversacionId) return;
  await marcarLeida(conversacionId);
}

/** Envía una respuesta escrita por una persona del equipo (mismo hilo de WhatsApp). */
export async function enviarRespuestaHumana(
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  const id = String(formData.get("conversacion_id") ?? "");
  const texto = String(formData.get("texto") ?? "").trim();
  if (!id) return { ok: false, error: "Falta la conversación." };
  if (!texto) return { ok: false, error: "Escribe un mensaje." };

  try {
    const sb = createServerSupabase();
    const { data: conv, error } = await sb
      .from("conversaciones")
      .select("wa_numero, ultimo_entrante_at, modo")
      .eq("id", id)
      .single();
    if (error || !conv) return { ok: false, error: "No se encontró la conversación." };

    if ((conv.modo as string) !== "humano") {
      return { ok: false, error: "Primero toma el chat para poder escribir." };
    }

    if (!ventanaAbierta(conv.ultimo_entrante_at as string | null)) {
      return {
        ok: false,
        error:
          "La ventana de 24h está cerrada. El cliente debe escribir primero para poder responder.",
      };
    }

    await sendText(conv.wa_numero as string, texto);
    await registrarMensaje({
      conversacionId: id,
      direccion: "out",
      texto,
      enviadoPor: "Equipo",
    });

    // escalada_at se limpia junto con necesita_humano: si no, la próxima
    // escalada heredaría el reloj de esta y parecería vieja de entrada.
    await sb
      .from("conversaciones")
      .update({ necesita_humano: false, no_leidos: 0, escalada_at: null })
      .eq("id", id);

    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo enviar." };
  }
}

const PLANTILLAS_MORA = {
  mora_sin_respuesta:
    "📌 Apreciado cliente: hemos intentado comunicarnos con usted sin obtener respuesta. Por favor, comuníquese con nosotros a la brevedad para regularizar sus pagos.",
  mora_contacto_referencias:
    "📌 Apreciado cliente: al no recibir respuesta de su parte, procederemos a establecer contacto con las referencias registradas en su contrato.",
  mora_alerta_bloqueo:
    "⚠️ Apreciado cliente: el sistema registra una alerta por posible bloqueo de su carro debido al atraso en sus pagos. Le solicitamos realizar su pago a la brevedad para evitar esta situación.",
  mora_pago_pendiente:
    "⚠️ Apreciado cliente: aún no hemos recibido su pago. Por favor, regularice su cuenta a la brevedad y evite recargos innecesarios.",
  mora_pago_inmediato:
    "🚨 Apreciado cliente: Solicitamos realizar el pago de inmediato para evitar la aplicación de recargos y las acciones correspondientes según su contrato.",
  recarga_panapass: `Estimado cliente:

Le solicitamos realizar con carácter de urgencia la recarga de su Panapass y mantenerlo siempre con saldo positivo.

Recuerde que mantener un saldo negativo puede generar recargos adicionales a su cuenta, además de impedirnos realizar trámites importantes ante las entidades competentes.

Agradecemos atender esta solicitud de manera inmediata para evitar inconvenientes y cargos adicionales.`,
} as const;

export type PlantillaMora = keyof typeof PLANTILLAS_MORA;

/** Plantilla de mora o de Panapass. Sale aunque la ventana de 24h esté cerrada. */
export async function enviarPlantillaMora(
  conversacionId: string,
  nombre: string,
): Promise<{ ok: boolean; error?: string; texto?: string }> {
  const id = String(conversacionId ?? "").trim();
  const plantilla = PLANTILLAS_MORA[nombre as PlantillaMora];
  if (!id) return { ok: false, error: "Falta la conversación." };
  if (!plantilla) return { ok: false, error: "Esa plantilla no está habilitada." };

  try {
    const sb = createServerSupabase();
    const { data: conv, error } = await sb
      .from("conversaciones")
      .select("wa_numero, modo")
      .eq("id", id)
      .single();
    if (error || !conv) return { ok: false, error: "No se encontró la conversación." };
    if ((conv.modo as string) !== "humano") {
      return { ok: false, error: "Primero toma el chat para poder enviar la plantilla." };
    }

    await sendTemplate(conv.wa_numero as string, nombre, "es");
    await registrarMensaje({
      conversacionId: id,
      direccion: "out",
      texto: plantilla,
      enviadoPor: "Equipo",
    });
    await sb
      .from("conversaciones")
      .update({ necesita_humano: false, no_leidos: 0, escalada_at: null })
      .eq("id", id);
    return { ok: true, texto: plantilla };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo enviar la plantilla." };
  }
}

/** Envía una nota de voz desde el inbox (mismo hilo de WhatsApp). */
export async function enviarAudioHumano(
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  const id = String(formData.get("conversacion_id") ?? "");
  const file = formData.get("audio");
  if (!id) return { ok: false, error: "Falta la conversación." };
  if (!(file instanceof File) || file.size < 1) {
    return { ok: false, error: "Falta el audio." };
  }
  if (file.size > 16 * 1024 * 1024) {
    return { ok: false, error: "El audio es demasiado pesado (máx. 16 MB)." };
  }

  try {
    const sb = createServerSupabase();
    const { data: conv, error } = await sb
      .from("conversaciones")
      .select("wa_numero, ultimo_entrante_at, modo")
      .eq("id", id)
      .single();
    if (error || !conv) return { ok: false, error: "No se encontró la conversación." };

    if ((conv.modo as string) !== "humano") {
      return { ok: false, error: "Primero toma el chat para poder enviar audio." };
    }

    if (!ventanaAbierta(conv.ultimo_entrante_at as string | null)) {
      return {
        ok: false,
        error:
          "La ventana de 24h está cerrada. El cliente debe escribir primero para poder responder.",
      };
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    let ogg: Buffer;
    try {
      ogg = wavANotaOpus(bytes);
    } catch (e) {
      console.error("[enviarAudioHumano] opus", e);
      return { ok: false, error: e instanceof Error ? e.message : "No pude preparar la nota de voz." };
    }

    await sendAudioBytes(conv.wa_numero as string, ogg, "audio/ogg", "nota.ogg", true);

    const path = `chat-audio/${id}/${Date.now()}.wav`;
    const { error: upErr } = await sb.storage.from("comprobantes").upload(path, bytes, {
      contentType: "audio/wav",
      upsert: false,
    });
    if (upErr) {
      console.warn("[enviarAudioHumano] storage:", upErr.message);
    }

    await registrarMensaje({
      conversacionId: id,
      direccion: "out",
      tipo: "audio",
      texto: "🎤 Nota de voz",
      mediaUrl: upErr ? null : path,
      enviadoPor: "Equipo",
    });

    await sb
      .from("conversaciones")
      .update({ necesita_humano: false, no_leidos: 0, escalada_at: null })
      .eq("id", id);

    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo enviar el audio." };
  }
}

const SEL_LISTA =
  "id, wa_numero, etiqueta, ultimo_texto, ultimo_mensaje_at, no_leidos, estado, modo, necesita_humano, motivo_escalada, ultimo_entrante_at, cliente:clientes(nombre, cedula), vehiculo:vehiculos(numero, empresa:empresas(codigo))";

/** Sin joins. Sirve para saber si la bandeja cambió antes de volver a armarla. */
const SEL_VIGIA =
  "id, ultimo_texto, ultimo_mensaje_at, no_leidos, estado, modo, necesita_humano, motivo_escalada, ultimo_entrante_at";

const LIMITE_MENSAJES = 40;

type FilaMensaje = {
  id: string;
  direccion: "in" | "out";
  tipo: string;
  texto: string | null;
  media_url: string | null;
  enviado_por: string | null;
  created_at: string;
};

async function firmarMedios(
  sb: ReturnType<typeof createServerSupabase>,
  filas: FilaMensaje[],
): Promise<Mensaje[]> {
  const paths = [...new Set(filas.map((m) => m.media_url).filter((p): p is string => !!p))];
  const porPath = new Map<string, string>();
  if (paths.length > 0) {
    const { data } = await sb.storage.from("comprobantes").createSignedUrls(paths, 3600);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) porPath.set(item.path, item.signedUrl);
    }
  }
  return filas.map((m) => ({
    ...m,
    signedUrl: m.media_url ? (porPath.get(m.media_url) ?? null) : null,
  }));
}

/** Últimos mensajes, o la página anterior a `antesDe`. Una sola firma para todas las fotos. */
async function paginaMensajes(
  conversacionId: string,
  antesDe?: string,
): Promise<{ mensajes: Mensaje[]; hayAnteriores: boolean }> {
  const sb = createServerSupabase();
  const base = sb
    .from("mensajes")
    .select("id, direccion, tipo, texto, media_url, enviado_por, created_at")
    .eq("conversacion_id", conversacionId);
  const q = antesDe ? base.lt("created_at", antesDe) : base;
  const { data, error } = await q
    .order("created_at", { ascending: false })
    .limit(LIMITE_MENSAJES + 1);
  if (error) throw error;
  const filas = (data ?? []) as FilaMensaje[];
  const hayAnteriores = filas.length > LIMITE_MENSAJES;
  const pagina = filas.slice(0, LIMITE_MENSAJES).reverse();
  return { mensajes: await firmarMedios(sb, pagina), hayAnteriores };
}

/** Lista la bandeja (para refresco del cliente sin recargar toda la página). */
export async function cargarBandeja(): Promise<{
  convs: ConversacionLista[];
  error: string | null;
}> {
  try {
    const sb = createServerSupabase();
    const { data, error } = await sb
      .from("conversaciones")
      .select(SEL_LISTA)
      .order("necesita_humano", { ascending: false })
      .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
      .limit(400);
    if (error) throw error;
    return { convs: (data as unknown as ConversacionLista[]) ?? [], error: null };
  } catch (e) {
    return { convs: [], error: e instanceof Error ? e.message : "Error" };
  }
}

/**
 * Busca chats por carro aunque no estén en los últimos 400 de la bandeja.
 * Ej. "AL 53", "53 AL", "KW 152".
 */
export async function buscarConversacionesPorCarro(q: string): Promise<{
  convs: ConversacionLista[];
  error: string | null;
}> {
  const { parseBusquedaCarro } = await import("./utils");
  const { siglaEmpresa } = await import("@/lib/cartera/empresa");
  const parsed = parseBusquedaCarro(q);
  if (!parsed.numero) return { convs: [], error: null };
  try {
    const sb = createServerSupabase();
    const { data: vehs, error: veErr } = await sb
      .from("vehiculos")
      .select("id, numero, empresa:empresas(codigo)")
      .ilike("numero", parsed.numero)
      .limit(20);
    if (veErr) throw veErr;
    const vehiculos = ((vehs ?? []) as unknown as {
      id: string;
      numero: string;
      empresa: { codigo: string } | null;
    }[]).filter((v) => {
      if (!parsed.sigla) return true;
      return siglaEmpresa(v.empresa?.codigo) === parsed.sigla;
    });
    const ids = vehiculos.map((v) => v.id);
    let convs: ConversacionLista[] = [];
    if (ids.length > 0) {
      const { data, error } = await sb
        .from("conversaciones")
        .select(SEL_LISTA)
        .in("vehiculo_id", ids)
        .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
        .limit(50);
      if (error) throw error;
      convs = (data as unknown as ConversacionLista[]) ?? [];
    }
    // Sin vínculo de vehículo: a veces solo está la etiqueta "Carro 53".
    if (convs.length === 0) {
      const { data, error } = await sb
        .from("conversaciones")
        .select(SEL_LISTA)
        .ilike("etiqueta", `%${parsed.numero}%`)
        .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
        .limit(50);
      if (error) throw error;
      convs = ((data as unknown as ConversacionLista[]) ?? []).filter((c) => {
        if (!parsed.sigla) return true;
        const emp = siglaEmpresa(c.vehiculo?.empresa?.codigo);
        if (emp) return emp === parsed.sigla;
        return true;
      });
    }
    return { convs, error: null };
  } catch (e) {
    return { convs: [], error: e instanceof Error ? e.message : "Error" };
  }
}

/** Marcas livianas de cada chat. Si no cambiaron, la bandeja no se vuelve a armar. */
export async function vigilarBandeja(): Promise<{ filas: VigiaChat[]; error: string | null }> {
  const pulso = await pulsoBandeja(null);
  return { filas: pulso.filas, error: pulso.error };
}

/**
 * Un latido de la bandeja. Si la huella coincide, no viajan las filas:
 * el cliente no redibuja la lista.
 */
export async function pulsoBandeja(huella: string | null): Promise<{
  igual: boolean;
  huella: string;
  filas: VigiaChat[];
  error: string | null;
}> {
  try {
    const sb = createServerSupabase();
    const recientes = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await sb
      .from("conversaciones")
      .select(SEL_VIGIA)
      .gte("ultimo_mensaje_at", recientes)
      .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
      .limit(400);
    if (error) throw error;
    const filas = (data as unknown as VigiaChat[]) ?? [];
    const marca = huellaBandeja(filas);
    if (huella && huella === marca) return { igual: true, huella: marca, filas: [], error: null };
    return { igual: false, huella: marca, filas, error: null };
  } catch (e) {
    return {
      igual: false,
      huella: huella ?? "",
      filas: [],
      error: e instanceof Error ? e.message : "Error",
    };
  }
}

export type HiloRapido = {
  mensajes: Mensaje[];
  hayAnteriores: boolean;
  contrato_id: string | null;
  modo: "agente" | "humano";
  necesita_humano: boolean;
  motivo_escalada: string | null;
  ultimo_entrante_at: string | null;
  ultimo_texto: string | null;
  ultimo_mensaje_at: string | null;
  estado: string;
  error: string | null;
};

/** Mensajes del chat, en paralelo con la ficha corta. Sin el join del cliente. */
export async function cargarMensajesRapido(id: string): Promise<HiloRapido> {
  const vacio: HiloRapido = {
    mensajes: [],
    hayAnteriores: false,
    contrato_id: null,
    modo: "agente",
    necesita_humano: false,
    motivo_escalada: null,
    ultimo_entrante_at: null,
    ultimo_texto: null,
    ultimo_mensaje_at: null,
    estado: "",
    error: null,
  };
  if (!id) return { ...vacio, error: "Falta la conversación." };
  try {
    const sb = createServerSupabase();
    const [convRes, msgRes] = await Promise.all([
      sb
        .from("conversaciones")
        .select(
          "contrato_id, modo, necesita_humano, motivo_escalada, ultimo_entrante_at, ultimo_texto, ultimo_mensaje_at, estado",
        )
        .eq("id", id)
        .maybeSingle(),
      sb
        .from("mensajes")
        .select("id, direccion, tipo, texto, media_url, enviado_por, created_at")
        .eq("conversacion_id", id)
        .order("created_at", { ascending: false })
        .limit(LIMITE_MENSAJES + 1),
    ]);
    if (convRes.error) throw convRes.error;
    if (msgRes.error) throw msgRes.error;
    if (!convRes.data) return { ...vacio, error: "No se encontró la conversación." };
    const filas = (msgRes.data ?? []) as FilaMensaje[];
    const hayAnteriores = filas.length > LIMITE_MENSAJES;
    const pagina = filas.slice(0, LIMITE_MENSAJES).reverse();
    const mensajes = await firmarMedios(sb, pagina);
    const conv = convRes.data as {
      contrato_id: string | null;
      modo: "agente" | "humano";
      necesita_humano: boolean;
      motivo_escalada: string | null;
      ultimo_entrante_at: string | null;
      ultimo_texto: string | null;
      ultimo_mensaje_at: string | null;
      estado: string;
    };
    return { ...vacio, ...conv, mensajes, hayAnteriores, error: null };
  } catch (e) {
    return { ...vacio, error: e instanceof Error ? e.message : "No pude abrir el chat." };
  }
}

/** Hilo del chat, sin el cobro del día. Los últimos mensajes; el resto se pide al subir. */
export async function cargarHilo(
  id: string,
): Promise<{ detalle: ConversacionDetalle | null; error: string | null }> {
  try {
    const sb = createServerSupabase();
    const { data: conv, error } = await sb
      .from("conversaciones")
      .select(`${SEL_LISTA}, contrato_id`)
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!conv) return { detalle: null, error: null };

    const { mensajes, hayAnteriores } = await paginaMensajes(id);
    const base = conv as unknown as ConversacionLista & { contrato_id: string | null };
    const detalle: ConversacionDetalle = {
      ...base,
      saldo: null,
      mensajes,
      hayAnteriores,
      ventana_abierta: ventanaAbierta(base.ultimo_entrante_at),
    };
    return { detalle, error: null };
  } catch (e) {
    return { detalle: null, error: e instanceof Error ? e.message : "Error" };
  }
}

/** Mensajes desde una fecha, inclusive. Sirve para sumar lo nuevo sin recargar el hilo. */
export async function cargarMensajesDesde(
  id: string,
  desde: string,
): Promise<{ mensajes: Mensaje[]; error: string | null }> {
  if (!id || !desde) return { mensajes: [], error: null };
  try {
    const sb = createServerSupabase();
    const { data, error } = await sb
      .from("mensajes")
      .select("id, direccion, tipo, texto, media_url, enviado_por, created_at")
      .eq("conversacion_id", id)
      .gte("created_at", desde)
      .order("created_at", { ascending: true })
      .limit(80);
    if (error) throw error;
    return { mensajes: await firmarMedios(sb, (data ?? []) as FilaMensaje[]), error: null };
  } catch (e) {
    return { mensajes: [], error: e instanceof Error ? e.message : "No pude cargar los mensajes nuevos." };
  }
}

/** Página anterior del hilo, más vieja que el primer mensaje que ya se ve. */
export async function cargarMensajesAnteriores(
  id: string,
  antesDe: string,
): Promise<{ mensajes: Mensaje[]; hayAnteriores: boolean; error: string | null }> {
  if (!id || !antesDe) return { mensajes: [], hayAnteriores: false, error: null };
  try {
    const pagina = await paginaMensajes(id, antesDe);
    return { ...pagina, error: null };
  } catch (e) {
    return {
      mensajes: [],
      hayAnteriores: true,
      error: e instanceof Error ? e.message : "No pude cargar los mensajes anteriores.",
    };
  }
}

/** TOTAL a pagar hoy: la cifra del extracto del día. Si ese contrato no está ahí, se arma solo ese. */
export async function cargarSaldoChat(contratoId: string): Promise<number | null> {
  const id = String(contratoId ?? "").trim();
  if (!id) return null;
  try {
    const filas = await estadosCuentaPanel();
    const fila = filas.find((f) => f.contratoId === id);
    if (fila) return Math.round(fila.totalCobrarHoy * 100) / 100;
  } catch {
    /* el extracto del día no respondió; sigue el cálculo de este contrato */
  }
  try {
    const estado = await estadoCuentaContrato(id);
    if (!estado) return null;
    const cobro = await cobroHoyContrato(estado);
    return Math.round(cobro.totalCobrarHoy * 100) / 100;
  } catch {
    return null;
  }
}

/** Carga el detalle de una conversación (mensajes + saldo). */
export async function cargarDetalle(
  id: string,
): Promise<{ detalle: ConversacionDetalle | null; error: string | null }> {
  const hilo = await cargarHilo(id);
  if (!hilo.detalle) return hilo;
  const contratoId = hilo.detalle.contrato_id;
  if (!contratoId) return hilo;
  hilo.detalle.saldo = await cargarSaldoChat(contratoId);
  return hilo;
}

export type AlertaEscalada = {
  id: string;
  titulo: string;
  motivo: string | null;
  desde: string | null;
  preview: string | null;
  /** Cambia si hay un mensaje nuevo o se vuelve a escalar → la campana suena otra vez. */
  huella: string;
  clase?: "chat" | "comercial" | "gps" | "salida";
  href?: string;
};

/** Chats que Marcela (o el sistema) pasó a una persona y nadie ha tomado. */
export async function cargarAlertasEscalada(): Promise<AlertaEscalada[]> {
  try {
    const { sesionEquipo } = await import("@/lib/equipo/sesion");
    const { escuchaAvisos } = await import("@/lib/equipo/modulos");
    const yo = await sesionEquipo();
    const oye = escuchaAvisos(yo?.modulos ?? []);
    if (!oye.cartera && !oye.comercial) return [];
    const sb = createServerSupabase();
    const { data, error } = await sb
      .from("conversaciones")
      .select(
        "id, etiqueta, motivo_escalada, escalada_at, ultimo_texto, ultimo_mensaje_at, cliente:clientes(nombre), vehiculo:vehiculos(numero)",
      )
      .eq("necesita_humano", true)
      .order("escalada_at", { ascending: true, nullsFirst: false })
      .limit(80);
    if (error && oye.cartera) throw error;
    const chats = !oye.cartera
      ? []
      : ((data ?? []) as unknown as {
      id: string;
      etiqueta: string | null;
      motivo_escalada: string | null;
      escalada_at: string | null;
      ultimo_texto: string | null;
      ultimo_mensaje_at: string | null;
      cliente: { nombre: string } | null;
      vehiculo: { numero: string } | null;
    }[]).map((c) => ({
      id: c.id,
      titulo: c.vehiculo?.numero
        ? `Carro ${c.vehiculo.numero}`
        : c.etiqueta ?? c.cliente?.nombre ?? "Cliente",
      motivo: c.motivo_escalada,
      desde: c.escalada_at,
      preview: c.ultimo_texto,
      huella: [c.id, c.escalada_at ?? "", c.motivo_escalada ?? "", c.ultimo_mensaje_at ?? ""].join("|"),
      clase: "chat" as const,
      href: `/cartera/conversaciones/${c.id}`,
    }));
    let comercialesData: Record<string, unknown>[] | null = null;
    if (oye.comercial) {
      const consultaComercial = sb
        .from("conversaciones_comercial")
        .select("id, nombre, wa_numero, motivo, ultimo_texto, ultimo_mensaje_at, asesor_id")
        .eq("necesita_humano", true)
        .is("asesor_id", null)
        .order("ultimo_mensaje_at", { ascending: true, nullsFirst: false })
        .limit(80);
      const comercialesRes = await consultaComercial;
      comercialesData = comercialesRes.data as unknown as Record<string, unknown>[] | null;
      if (comercialesRes.error && /asesor_id/i.test(comercialesRes.error.message)) {
        const retry = await sb
          .from("conversaciones_comercial")
          .select("id, wa_numero, motivo, ultimo_texto, ultimo_mensaje_at")
          .eq("necesita_humano", true)
          .order("ultimo_mensaje_at", { ascending: true, nullsFirst: false })
          .limit(80);
        comercialesData = retry.data as unknown as Record<string, unknown>[] | null;
      }
    }
    const comerciales: AlertaEscalada[] = ((comercialesData ?? []) as unknown as {
      id: string;
      nombre?: string | null;
      wa_numero: string;
      motivo: string | null;
      ultimo_texto: string | null;
      ultimo_mensaje_at: string | null;
    }[]).map((c) => ({
      id: `comercial:${c.id}`,
      titulo: c.nombre || c.wa_numero || "Lead comercial",
      motivo: c.motivo,
      desde: c.ultimo_mensaje_at,
      preview: c.ultimo_texto,
      huella: [`comercial:${c.id}`, c.motivo ?? "", c.ultimo_mensaje_at ?? ""].join("|"),
      clase: "comercial" as const,
      href: `/comercial?chat=${encodeURIComponent(c.id)}`,
    }));
    const gps = await alertasGpsPendientes();
    const extras: AlertaEscalada[] = gps.map((g) => ({
      id: g.id,
      titulo: g.titulo,
      motivo: g.motivo,
      desde: g.desde,
      preview: null,
      huella: `${g.id}|${g.desde}|${g.motivo}`,
      clase: "gps" as const,
      href: hrefRastreo(g.titulo),
    }));
    const salidas = await salidasPendientesAval();
    const extrasSalida: AlertaEscalada[] = salidas.map((s) => ({
      id: s.id,
      titulo: s.titulo,
      motivo: s.motivo,
      desde: s.desde,
      preview: null,
      huella: `${s.id}|${s.desde}|${s.motivo}`,
      clase: "salida" as const,
      href: "/cartera/pagos",
    }));
    const ops = await salidasAlertasPendientes();
    const extrasOps: AlertaEscalada[] = ops.map((s) => ({
      id: s.id,
      titulo: s.titulo,
      motivo: s.motivo,
      desde: s.desde,
      preview: null,
      huella: `${s.id}|${s.desde}|${s.motivo}`,
      clase: s.tipo.startsWith("gps_") ? ("gps" as const) : ("salida" as const),
      href: s.tipo.startsWith("gps_") ? hrefRastreo(s.titulo) : "/cartera/pagos",
    }));
    return [
      ...comerciales,
      ...(oye.cartera ? [...extrasOps, ...extrasSalida, ...extras, ...chats] : []),
    ];
  } catch {
    return [];
  }
}

/** "Carro GOLD · G10" → /cartera/rastreo?carro=G10 */
function hrefRastreo(titulo: string): string {
  const m = /carro\s+(.+)$/i.exec(titulo.trim());
  const raw = (m?.[1] ?? titulo).split("·").pop()?.trim();
  if (!raw) return "/cartera/rastreo";
  return `/cartera/rastreo?carro=${encodeURIComponent(raw)}`;
}

export async function accionVerAlertaGps(id: string): Promise<void> {
  if (id.startsWith("salerta:")) {
    await marcarAlertaSalidaVista(id);
    revalidatePath("/cartera/rastreo");
    revalidatePath("/cartera/pagos");
    return;
  }
  await marcarAlertaGpsVista(id);
  revalidatePath("/cartera/rastreo");
}
