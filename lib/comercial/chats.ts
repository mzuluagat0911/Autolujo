// Bandeja del WhatsApp de ventas. No lee ni escribe `conversaciones` de cartera.

import { parseRol } from "@/lib/equipo/modulos";
import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama, rangoDiaPanama } from "@/lib/cartera/fecha";
import { partirArchivo } from "./archivo";
import { atendidoHasta, marcaAtendida } from "./turno";
import { INTENTO_ARCHIVO, INTENTO_PLANTILLA, MARCA_FECHA_EQUIPO, proximoSeguimiento } from "./cadencia";
import { cobroDeMeta, entregaNueva, type CobroMeta } from "./entrega";
import { conversacionCerrada, esPausaPorAsesor, nombreDeWhatsApp } from "./lead";
import { lugarFueraDeZona } from "./voz";

const ETAPA_SIN_SEGUIMIENTO = new Set(["cita", "visito", "ganado", "perdido"]);
export const MOTIVO_ARCHIVO_SILENCIO = "No respondió después de los seguimientos.";

export type EtapaComercial = "nuevo" | "conversacion" | "cita" | "visito" | "ganado" | "perdido";
export type TemperaturaLead = "caliente" | "tibio" | "frio";
export type ModoAtencionComercial = "lucia" | "humano";
export type FiltroBandejaComercial =
  | "hoy"
  | "por_atender"
  | "mios"
  | "sin_asignar"
  | "calientes"
  | "tibios"
  | "frios"
  | "seguimiento"
  | "citas"
  | "cerrados"
  | "todos";

export type ChatComercial = {
  id: string;
  waNumero: string;
  nombre: string | null;
  ultimoTexto: string | null;
  ultimoMensajeAt: string | null;
  ultimoEntranteAt: string | null;
  noLeidos: number;
  necesitaHumano: boolean;
  motivo: string | null;
  anuncio: string | null;
  campanaId: string | null;
  etapa: EtapaComercial;
  temperatura: TemperaturaLead;
  temperaturaScore: number;
  temperaturaMotivo: string | null;
  asesorId: string | null;
  asesorNombre: string | null;
  modoAtencion: ModoAtencionComercial;
  interes: string | null;
  lugar: string | null;
  resumen: string | null;
  proximaAccion: string | null;
  seguimientoAt: string | null;
  intentosSeguimiento: number;
  resultado: string | null;
  motivoPerdida: string | null;
  observaciones: string | null;
  cerradoAt: string | null;
  updatedAt: string | null;
  borrador: string | null;
  citaFecha: string | null;
  citaHora: string | null;
  citaSede: string | null;
};

export type ConteosBandejaComercial = {
  hoy: number;
  por_atender: number;
  calientes: number;
  citas: number;
  mios: number;
};

export type MensajeComercial = {
  id: string;
  direccion: "in" | "out";
  texto: string | null;
  createdAt: string;
  autor: "cliente" | "lucia" | "humano" | "sistema";
  actorNombre: string | null;
  archivoUrl: string | null;
};

export type PaginaChatsComercial = {
  chats: ChatComercial[];
  siguienteCursor: string | null;
  error: string | null;
  crmDisponible: boolean;
  conteos: ConteosBandejaComercial;
};

const CHAT_SELECT_CRM =
  "id, wa_numero, nombre, ultimo_texto, ultimo_mensaje_at, ultimo_entrante_at, no_leidos, necesita_humano, motivo, anuncio, campana_id, etapa, temperatura, temperatura_score, temperatura_motivo, asesor_id, modo_atencion, interes, lugar, resumen, proxima_accion, observaciones, seguimiento_at, intentos_seguimiento, resultado, motivo_perdida, cerrado_at, updated_at, asesor:equipo!conversaciones_comercial_asesor_id_fkey(nombre)";
const CHAT_SELECT_SIN_NOTA =
  "id, wa_numero, nombre, ultimo_texto, ultimo_mensaje_at, ultimo_entrante_at, no_leidos, necesita_humano, motivo, anuncio, campana_id, etapa, temperatura, temperatura_score, temperatura_motivo, asesor_id, modo_atencion, interes, lugar, resumen, proxima_accion, seguimiento_at, intentos_seguimiento, resultado, motivo_perdida, cerrado_at, updated_at, asesor:equipo!conversaciones_comercial_asesor_id_fkey(nombre)";
const CHAT_SELECT_LEGACY =
  "id, wa_numero, ultimo_texto, ultimo_mensaje_at, ultimo_entrante_at, no_leidos, necesita_humano, motivo, anuncio, campana_id";
const MENSAJE_SELECT_CRM =
  "id, direccion, texto, created_at, autor, actor:equipo!mensajes_comercial_actor_id_fkey(nombre)";
const MENSAJE_SELECT_LEGACY = "id, direccion, texto, created_at";
const PAGE_SIZE = 50;
const CONTEOS_VACIOS: ConteosBandejaComercial = { hoy: 0, por_atender: 0, calientes: 0, citas: 0, mios: 0 };

function tablaAusente(message: string): boolean {
  return /conversaciones_comercial|mensajes_comercial|schema cache|could not find the table/i.test(message);
}

function codificarCursor(chat: ChatComercial): string | null {
  if (!chat.ultimoMensajeAt) return null;
  return Buffer.from(`${chat.ultimoMensajeAt}|${chat.id}`, "utf8").toString("base64url");
}

function decodificarCursor(cursor: string | null | undefined): { at: string; id: string } | null {
  if (!cursor) return null;
  try {
    const [at, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    return at && id ? { at, id } : null;
  } catch {
    return null;
  }
}

export async function listarChatsComercial(opts: {
  filtro?: FiltroBandejaComercial;
  asesorId?: string | null;
  buscar?: string;
  cursor?: string | null;
  limite?: number;
} = {}): Promise<PaginaChatsComercial> {
  try {
    const sb = createServerSupabase();
    const limite = Math.min(Math.max(opts.limite ?? PAGE_SIZE, 1), 100);
    const armar = (select: string) => {
      let query = sb
        .from("conversaciones_comercial")
        .select(select)
        .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .limit(limite + 1);

      const filtro = opts.filtro ?? "todos";
      if (filtro === "hoy") {
        query = query
          .is("cerrado_at", null)
          .gte("ultimo_entrante_at", rangoDiaPanama(hoyPanama()).desde.toISOString());
      } else if (filtro === "por_atender") {
        query = query.is("cerrado_at", null).eq("necesita_humano", true);
      } else if (filtro === "mios" && opts.asesorId) {
        query = query.eq("asesor_id", opts.asesorId).is("cerrado_at", null);
      } else if (filtro === "sin_asignar") {
        query = query.is("asesor_id", null).is("cerrado_at", null);
      } else if (filtro === "calientes") {
        query = query.eq("temperatura", "caliente").is("cerrado_at", null);
      } else if (filtro === "tibios") {
        query = query.eq("temperatura", "tibio").is("cerrado_at", null);
      } else if (filtro === "frios") {
        query = query.eq("temperatura", "frio").is("cerrado_at", null);
      } else if (filtro === "seguimiento") {
        query = query.not("seguimiento_at", "is", null).is("cerrado_at", null);
      } else if (filtro === "citas") {
        query = query.eq("etapa", "cita").is("cerrado_at", null);
      } else if (filtro === "cerrados") {
        query = query.not("cerrado_at", "is", null);
      } else {
        query = query.is("cerrado_at", null);
      }

      const buscar = (opts.buscar ?? "").trim().slice(0, 80);
      if (buscar) {
        const limpio = buscar.replace(/[%(),]/g, " ");
        query = query.or(`nombre.ilike.%${limpio}%,wa_numero.ilike.%${limpio}%,interes.ilike.%${limpio}%`);
      }

      const cursor = decodificarCursor(opts.cursor);
      if (cursor) {
        query = query.or(
          `ultimo_mensaje_at.lt.${cursor.at},and(ultimo_mensaje_at.eq.${cursor.at},id.lt.${cursor.id})`,
        );
      }
      return query;
    };

    const pedido = await armar(CHAT_SELECT_CRM);
    const usable =
      pedido.error && /observaciones/i.test(pedido.error.message) ? await armar(CHAT_SELECT_SIN_NOTA) : pedido;
    const data = (usable.data ?? null) as Record<string, unknown>[] | null;
    const error = usable.error;
    if (error && /nombre|etapa|temperatura|asesor_id|modo_atencion|seguimiento_at|schema cache|relationship/i.test(error.message)) {
      const retry = await sb
        .from("conversaciones_comercial")
        .select(CHAT_SELECT_LEGACY)
        .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
        .limit(limite);
      if (retry.error) {
        return { chats: [], siguienteCursor: null, error: retry.error.message, crmDisponible: false, conteos: CONTEOS_VACIOS };
      }
      return {
        chats: ((retry.data ?? []) as Record<string, unknown>[]).map(filaChat),
        siguienteCursor: null,
        error: "Falta aplicar la migración 0039 para activar el CRM completo.",
        crmDisponible: false,
        conteos: CONTEOS_VACIOS,
      };
    }
    if (error) {
      return {
        chats: [],
        siguienteCursor: null,
        error: tablaAusente(error.message)
          ? "Falta la migración 0037. Los chats de ventas todavía no tienen bandeja."
          : error.message,
        crmDisponible: false,
        conteos: CONTEOS_VACIOS,
      };
    }
    const filas = ((data ?? []) as Record<string, unknown>[]).map(filaChat);
    const hayMas = filas.length > limite;
    const recorte = hayMas ? filas.slice(0, limite) : filas;
    const [chats, conteos] = await Promise.all([
      anexarCitas(sb, recorte),
      opts.cursor ? Promise.resolve(CONTEOS_VACIOS) : contarFiltrosComercial(opts.asesorId),
    ]);
    return {
      chats,
      siguienteCursor: hayMas ? codificarCursor(chats[chats.length - 1]!) : null,
      error: null,
      crmDisponible: true,
      conteos,
    };
  } catch (e) {
    return {
      chats: [],
      siguienteCursor: null,
      error: e instanceof Error ? e.message : "No pude leer los chats de ventas.",
      crmDisponible: false,
      conteos: CONTEOS_VACIOS,
    };
  }
}

export async function contarFiltrosComercial(
  asesorId?: string | null,
): Promise<ConteosBandejaComercial> {
  try {
    const sb = createServerSupabase();
    const inicioHoy = rangoDiaPanama(hoyPanama()).desde.toISOString();
    const abiertos = () =>
      sb.from("conversaciones_comercial").select("id", { count: "exact", head: true }).is("cerrado_at", null);
    const [hoy, porAtender, calientes, citas, mios] = await Promise.all([
      abiertos().gte("ultimo_entrante_at", inicioHoy),
      abiertos().eq("necesita_humano", true),
      abiertos().eq("temperatura", "caliente"),
      abiertos().eq("etapa", "cita"),
      asesorId ? abiertos().eq("asesor_id", asesorId) : Promise.resolve({ count: 0 }),
    ]);
    return {
      hoy: hoy.count ?? 0,
      por_atender: porAtender.count ?? 0,
      calientes: calientes.count ?? 0,
      citas: citas.count ?? 0,
      mios: mios.count ?? 0,
    };
  } catch {
    return CONTEOS_VACIOS;
  }
}

async function anexarCitas(
  sb: ReturnType<typeof createServerSupabase>,
  chats: ChatComercial[],
): Promise<ChatComercial[]> {
  if (!chats.length) return chats;
  const { data, error } = await sb
    .from("citas_comercial")
    .select("conversacion_id, fecha, hora, sede")
    .in("conversacion_id", chats.map((c) => c.id))
    .eq("estado", "programada");
  if (error || !data?.length) {
    return chats.map((c) => ({ ...c, citaFecha: c.citaFecha, citaHora: c.citaHora, citaSede: c.citaSede }));
  }
  const map = new Map<string, { fecha: string; hora: string; sede: string }>();
  for (const row of data as { conversacion_id?: string; fecha?: string; hora?: string; sede?: string }[]) {
    const id = String(row.conversacion_id ?? "");
    if (!id || map.has(id)) continue;
    map.set(id, {
      fecha: String(row.fecha ?? "").slice(0, 10),
      hora: String(row.hora ?? "").slice(0, 5),
      sede: row.sede === "chorrera" ? "chorrera" : "juan_diaz",
    });
  }
  return chats.map((c) => {
    const cita = map.get(c.id);
    return cita
      ? { ...c, citaFecha: cita.fecha, citaHora: cita.hora, citaSede: cita.sede }
      : { ...c, citaFecha: null, citaHora: null, citaSede: null };
  });
}

export async function cambiosChatsComercial(desde: string): Promise<ChatComercial[]> {
  const fecha = new Date(desde);
  if (Number.isNaN(fecha.getTime())) return [];
  const corte = fecha.toISOString();
  const sb = createServerSupabase();
  const pedido = await sb
    .from("conversaciones_comercial")
    .select(CHAT_SELECT_CRM)
    .or(`ultimo_entrante_at.gt.${corte},and(necesita_humano.eq.true,updated_at.gt.${corte}),and(modo_atencion.eq.humano,updated_at.gt.${corte})`)
    .order("updated_at", { ascending: true })
    .limit(40);
  const usable = pedido.error && /observaciones/i.test(pedido.error.message)
    ? await sb
        .from("conversaciones_comercial")
        .select(CHAT_SELECT_SIN_NOTA)
        .or(`ultimo_entrante_at.gt.${corte},and(necesita_humano.eq.true,updated_at.gt.${corte}),and(modo_atencion.eq.humano,updated_at.gt.${corte})`)
        .order("updated_at", { ascending: true })
        .limit(40)
    : pedido;
  const data = (usable.data ?? null) as Record<string, unknown>[] | null;
  const error = usable.error;
  if (error) return [];
  return anexarCitas(sb, ((data ?? []) as Record<string, unknown>[]).map(filaChat));
}

export async function hiloComercial(
  id: string,
  opts: { antesDe?: string | null; limite?: number } = {},
): Promise<{ chat: ChatComercial | null; mensajes: MensajeComercial[]; hayMas: boolean }> {
  const sb = createServerSupabase();
  const { data: raw } = await sb.from("conversaciones_comercial").select("*").eq("id", id).maybeSingle();
  if (!raw) return { chat: null, mensajes: [], hayMas: false };
  const limite = Math.min(Math.max(opts.limite ?? 50, 1), 100);
  let query = sb
    .from("mensajes_comercial")
    .select(MENSAJE_SELECT_CRM)
    .eq("conversacion_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limite + 1);
  if (opts.antesDe) query = query.lt("created_at", opts.antesDe);
  const principal = await query;
  let filas = (principal.data ?? []) as unknown as Record<string, unknown>[];
  if (principal.error && /autor|actor_id|relationship|schema cache/i.test(principal.error.message)) {
    let legacy = sb
      .from("mensajes_comercial")
      .select(MENSAJE_SELECT_LEGACY)
      .eq("conversacion_id", id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limite + 1);
    if (opts.antesDe) legacy = legacy.lt("created_at", opts.antesDe);
    const retry = await legacy;
    filas = (retry.data ?? []) as unknown as Record<string, unknown>[];
  }
  const hayMas = filas.length > limite;
  const pagina = (hayMas ? filas.slice(0, limite) : filas).reverse();
  const mensajes = await firmarFotos(sb, pagina.map(filaMensaje));
  const [chat] = await anexarCitas(sb, [filaChat(raw as Record<string, unknown>)]);
  return {
    chat: chat ?? null,
    mensajes,
    hayMas,
  };
}

/** Baja el hilo hasta el primer mensaje, de una vez. */
export async function hiloDesdeElInicio(
  id: string,
): Promise<{ chat: ChatComercial | null; mensajes: MensajeComercial[]; hayMas: boolean }> {
  const primero = await hiloComercial(id, { limite: 100 });
  if (!primero.chat) return primero;
  let mensajes = primero.mensajes;
  let hayMas = primero.hayMas;
  for (let i = 0; hayMas && i < 20; i++) {
    const antes = mensajes[0]?.createdAt;
    if (!antes) break;
    const pagina = await hiloComercial(id, { antesDe: antes, limite: 100 });
    if (!pagina.mensajes.length) break;
    const vistos = new Set(mensajes.map((m) => m.id));
    const viejos = pagina.mensajes.filter((m) => !vistos.has(m.id));
    if (!viejos.length) break;
    mensajes = [...viejos, ...mensajes];
    hayMas = pagina.hayMas;
  }
  return { chat: primero.chat, mensajes, hayMas };
}

export async function mensajesNuevosComercial(
  conversacionId: string,
  desde: string,
): Promise<MensajeComercial[]> {
  const fecha = new Date(desde);
  if (Number.isNaN(fecha.getTime())) return [];
  const sb = createServerSupabase();
  const principal = await sb
    .from("mensajes_comercial")
    .select(MENSAJE_SELECT_CRM)
    .eq("conversacion_id", conversacionId)
    .gt("created_at", fecha.toISOString())
    .order("created_at", { ascending: true })
    .limit(100);
  let filas = (principal.data ?? []) as unknown as Record<string, unknown>[];
  if (principal.error && /autor|actor_id|relationship|schema cache/i.test(principal.error.message)) {
    const retry = await sb
      .from("mensajes_comercial")
      .select(MENSAJE_SELECT_LEGACY)
      .eq("conversacion_id", conversacionId)
      .gt("created_at", fecha.toISOString())
      .order("created_at", { ascending: true })
      .limit(100);
    filas = (retry.data ?? []) as unknown as Record<string, unknown>[];
  }
  return firmarFotos(sb, filas.map(filaMensaje));
}

/** Lo que Lucía tiene que leer antes de contestar: interés, resumen y qué falta. */
export async function textoEstadoLead(conversacionId: string): Promise<string> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("conversaciones_comercial")
    .select("nombre, temperatura, temperatura_motivo, resumen, interes, lugar, proxima_accion, etapa, necesita_humano, motivo")
    .eq("id", conversacionId)
    .maybeSingle();
  if (!data) return "";
  const temperatura = String(data.temperatura ?? "tibio");
  const nivel =
    temperatura === "caliente"
      ? "CALIENTE, muy interesado"
      : temperatura === "frio"
        ? "FRÍO, poco interesado"
        : "TIBIO, interesado a medias";
  return [
    "ESTADO DEL LEAD (léelo antes de responder; no se lo leas al cliente):",
    `Interés: ${nivel}.`,
    data.etapa ? `Etapa: ${data.etapa}.` : "",
    nombreDeWhatsApp(String(data.nombre ?? ""))
      ? `Nombre para decirle: ${nombreDeWhatsApp(String(data.nombre ?? ""))}. Sin emojis ni símbolos.`
      : "No uses el apodo de WhatsApp; no parece un nombre de persona. Pídelo al agendar.",
    data.interes ? `Busca: ${data.interes}.` : "",
    data.lugar ? `Lugar: ${data.lugar}.` : "",
    data.resumen ? `Resumen: ${data.resumen}` : "",
    data.temperatura_motivo ? `Por qué: ${data.temperatura_motivo}` : "",
    data.proxima_accion ? `Falta: ${data.proxima_accion}.` : "",
    data.necesita_humano
      ? esPausaPorAsesor(String(data.motivo ?? ""))
        ? "El cliente pidió un asesor. NO escribas más. El equipo lo toma."
        : `Ya pediste ayuda al equipo${data.motivo ? `: ${data.motivo}` : ""}. Sigues en el chat hasta que lo tomen.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** True si ya entró otro mensaje de la persona después de este. La respuesta la da el más nuevo. */
export async function entradaFueSuperada(conversacionId: string, waMessageId: string | null): Promise<boolean> {
  if (!waMessageId) return false;
  const sb = createServerSupabase();
  const { data } = await sb
    .from("mensajes_comercial")
    .select("wa_message_id")
    .eq("conversacion_id", conversacionId)
    .eq("direccion", "in")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const ultimo = (data as { wa_message_id?: string | null } | null)?.wa_message_id;
  return Boolean(ultimo && ultimo !== waMessageId);
}

export async function historialParaLucia(
  conversacionId: string,
): Promise<{ direccion: "in" | "out"; texto: string; creado?: string; id?: string | null }[]> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("mensajes_comercial")
    .select("direccion, texto, created_at, wa_message_id")
    .eq("conversacion_id", conversacionId)
    .order("created_at", { ascending: false })
    .limit(40);
  return ((data ?? []) as { direccion: string; texto: string | null; created_at?: string | null; wa_message_id?: string | null }[])
    .reverse()
    .map((m) => ({ ...m, texto: partirArchivo(m.texto).texto }))
    .filter((m) => (m.texto ?? "").trim())
    .map((m) => ({
      direccion: m.direccion === "out" ? "out" : "in",
      texto: m.texto!.trim(),
      creado: m.created_at ?? undefined,
      id: m.wa_message_id ?? null,
    }));
}

/** Abre el hilo de ventas y guarda el mensaje entrante. No toca cartera. */
export async function registrarEntradaComercial(opts: {
  waNumero: string;
  texto: string;
  waMessageId?: string | null;
  anuncio?: string | null;
  campanaId?: string | null;
  ctwaClid?: string | null;
  campanaUrl?: string | null;
  nombre?: string | null;
}): Promise<{ conversacionId: string | null; repetido: boolean; error: string | null }> {
  try {
    const sb = createServerSupabase();
    if (opts.waMessageId) {
      const { data: ya } = await sb
        .from("mensajes_comercial")
        .select("id")
        .eq("wa_message_id", opts.waMessageId)
        .maybeSingle();
      if (ya) return { conversacionId: null, repetido: true, error: null };
    }

    let previaRes = await sb
      .from("conversaciones_comercial")
      .select("id, anuncio, no_leidos, campana_id, etapa, modo_atencion, nombre")
      .eq("wa_numero", opts.waNumero)
      .maybeSingle();
    if (previaRes.error && /campana_id|etapa|modo_atencion/i.test(previaRes.error.message)) {
      previaRes = await sb
        .from("conversaciones_comercial")
        .select("id, anuncio, no_leidos")
        .eq("wa_numero", opts.waNumero)
        .maybeSingle();
    }
    const previa = previaRes.data;
    const ahora = new Date().toISOString();
    let conversacionId = (previa as { id: string } | null)?.id ?? null;
    if (!conversacionId) {
      const nuevo = {
        wa_numero: opts.waNumero,
        nombre: opts.nombre ?? null,
        anuncio: opts.anuncio ?? null,
        campana_id: opts.campanaId ?? null,
        ctwa_clid: opts.ctwaClid ?? null,
        campana_url: opts.campanaUrl ?? null,
        ultimo_mensaje_at: ahora,
        ultimo_entrante_at: ahora,
        ultimo_texto: (partirArchivo(opts.texto).texto ?? opts.texto).slice(0, 240),
        no_leidos: 1,
      };
      let ins = await sb.from("conversaciones_comercial").insert(nuevo).select("id").single();
      if (ins.error && /campana_id|ctwa_clid|campana_url/i.test(ins.error.message)) {
        const { campana_id: _c, ctwa_clid: _t, campana_url: _u, ...sinCampana } = nuevo;
        ins = await sb.from("conversaciones_comercial").insert(sinCampana).select("id").single();
      }
      if (ins.error && /duplicate|23505/i.test(ins.error.message)) {
        const otra = await sb
          .from("conversaciones_comercial")
          .select("id, no_leidos, nombre")
          .eq("wa_numero", opts.waNumero)
          .maybeSingle();
        if (!otra.data) return { conversacionId: null, repetido: false, error: ins.error.message };
        conversacionId = (otra.data as { id: string }).id;
        const yaNombre = (otra.data as { nombre?: string | null }).nombre;
        await sb
          .from("conversaciones_comercial")
          .update({
            ultimo_mensaje_at: ahora,
            ultimo_entrante_at: ahora,
            ultimo_texto: (partirArchivo(opts.texto).texto ?? opts.texto).slice(0, 240),
            no_leidos: ((otra.data as { no_leidos?: number }).no_leidos ?? 0) + 1,
            ...(!yaNombre && opts.nombre ? { nombre: opts.nombre } : {}),
            updated_at: ahora,
          })
          .eq("id", conversacionId);
      } else if (ins.error) {
        return { conversacionId: null, repetido: false, error: ins.error.message };
      } else {
        conversacionId = (ins.data as { id: string }).id;
      }
    } else {
      const prev = previa as {
        anuncio: string | null;
        no_leidos: number;
        campana_id?: string | null;
        nombre?: string | null;
      };
      const patch = {
        ultimo_mensaje_at: ahora,
        ultimo_entrante_at: ahora,
        ultimo_texto: (partirArchivo(opts.texto).texto ?? opts.texto).slice(0, 240),
        no_leidos: (prev.no_leidos ?? 0) + 1,
        ...(!prev.nombre && opts.nombre ? { nombre: opts.nombre } : {}),
        anuncio: prev.anuncio ?? opts.anuncio ?? null,
        campana_id: prev.campana_id ?? opts.campanaId ?? null,
        ctwa_clid: opts.ctwaClid ?? undefined,
        campana_url: opts.campanaUrl ?? undefined,
        updated_at: ahora,
      };
      const upd = await sb.from("conversaciones_comercial").update(patch).eq("id", conversacionId);
      if (upd.error && /campana_id|ctwa_clid|campana_url|updated_at/i.test(upd.error.message)) {
        const { campana_id: _c, ctwa_clid: _t, campana_url: _u, updated_at: _a, ...sinCampana } = patch;
        await sb.from("conversaciones_comercial").update(sinCampana).eq("id", conversacionId);
      }
    }

    const msg = await sb.from("mensajes_comercial").insert({
      conversacion_id: conversacionId,
      direccion: "in",
      texto: opts.texto,
      wa_message_id: opts.waMessageId ?? null,
    });
    if (msg.error) {
      if (/duplicate|23505/i.test(msg.error.message)) {
        return { conversacionId, repetido: true, error: null };
      }
      return { conversacionId, repetido: false, error: msg.error.message };
    }
    await sb
      .from("seguimientos_comercial")
      .update({
        estado: "cancelado",
        motivo_cancelado: "El lead respondió.",
        updated_at: ahora,
      })
      .eq("conversacion_id", conversacionId)
      .eq("estado", "pendiente");
    return { conversacionId, repetido: false, error: null };
  } catch (e) {
    return { conversacionId: null, repetido: false, error: e instanceof Error ? e.message : "No pude guardar el chat." };
  }
}

export async function guardarBorradorComercial(conversacionId: string, texto: string): Promise<void> {
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  const guardado = await sb
    .from("conversaciones_comercial")
    .update({
      borrador: texto.slice(0, 2000),
      proxima_accion: "Revisar el borrador de Lucía",
      updated_at: ahora,
    })
    .eq("id", conversacionId);
  if (guardado.error && /borrador/i.test(guardado.error.message)) {
    await sb
      .from("conversaciones_comercial")
      .update({
        proxima_accion: `Borrador: ${texto.slice(0, 220)}`,
        updated_at: ahora,
      })
      .eq("id", conversacionId);
  }
}

export async function limpiarBorradorComercial(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  const limpio = await sb
    .from("conversaciones_comercial")
    .update({ borrador: null, updated_at: new Date().toISOString() })
    .eq("id", conversacionId);
  if (limpio.error && /borrador/i.test(limpio.error.message)) return;
}

export async function registrarEntregasComercial(
  estados: { id?: string; status?: string; pricing?: CobroMeta }[],
): Promise<void> {
  const sb = createServerSupabase();
  for (const estado of estados) {
    if (!estado.id || !estado.status) continue;
    const cobro = estado.status === "failed" ? null : cobroDeMeta(estado.pricing);
    if (cobro) {
      const guardado = await sb.from("mensajes_comercial").update(cobro).eq("wa_message_id", estado.id);
      if (guardado.error) console.error("[cobro-meta] no guardé el cobro:", guardado.error.message);
    }
    const actual = await sb
      .from("mensajes_comercial")
      .select("entrega")
      .eq("wa_message_id", estado.id)
      .maybeSingle();
    if (actual.error) return;
    const siguiente = entregaNueva(actual.data?.entrega as string | null, estado.status);
    if (!siguiente) continue;
    const patch = await sb
      .from("mensajes_comercial")
      .update({ entrega: siguiente, entrega_at: new Date().toISOString() })
      .eq("wa_message_id", estado.id);
    if (patch.error && /entrega/i.test(patch.error.message)) return;
  }
}

export async function registrarSalidaComercial(
  conversacionId: string,
  texto: string,
  opts: { autor?: "lucia" | "humano" | "sistema"; actorId?: string | null; waMessageId?: string | null } = {},
): Promise<MensajeComercial | null> {
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  let insertado = await sb
    .from("mensajes_comercial")
    .insert({
      conversacion_id: conversacionId,
      direccion: "out",
      texto,
      autor: opts.autor ?? "lucia",
      actor_id: opts.actorId ?? null,
      ...(opts.waMessageId ? { wa_message_id: opts.waMessageId } : {}),
    })
    .select(MENSAJE_SELECT_CRM)
    .single();
  if (insertado.error && /autor|actor_id|relationship|schema cache/i.test(insertado.error.message)) {
    insertado = await sb
      .from("mensajes_comercial")
      .insert({
        conversacion_id: conversacionId,
        direccion: "out",
        texto,
      })
      .select(MENSAJE_SELECT_LEGACY)
      .single();
  }
  const { data: previa } = await sb
    .from("conversaciones_comercial")
    .select("primera_respuesta_at")
    .eq("id", conversacionId)
    .maybeSingle();
  const actualizado = await sb
    .from("conversaciones_comercial")
    .update({
      ultimo_mensaje_at: ahora,
      ultimo_texto: texto.slice(0, 240),
      updated_at: ahora,
      ...(!previa?.primera_respuesta_at ? { primera_respuesta_at: ahora } : {}),
    })
    .eq("id", conversacionId);
  if (actualizado.error && /primera_respuesta_at/i.test(actualizado.error.message)) {
    const sinRespuesta = await sb
      .from("conversaciones_comercial")
      .update({ ultimo_mensaje_at: ahora, ultimo_texto: texto.slice(0, 240), updated_at: ahora })
      .eq("id", conversacionId);
    if (sinRespuesta.error && /updated_at/i.test(sinRespuesta.error.message)) {
      await sb
        .from("conversaciones_comercial")
        .update({ ultimo_mensaje_at: ahora, ultimo_texto: texto.slice(0, 240) })
        .eq("id", conversacionId);
    }
  } else if (actualizado.error && /updated_at/i.test(actualizado.error.message)) {
    await sb
      .from("conversaciones_comercial")
      .update({ ultimo_mensaje_at: ahora, ultimo_texto: texto.slice(0, 240) })
      .eq("id", conversacionId);
  }
  if (insertado.error || !insertado.data) return null;
  if (opts.autor === "humano" && opts.actorId) {
    await registrarEventoComercial(conversacionId, "mensaje", opts.actorId, {
      texto: texto.replace(/\s+/g, " ").trim().slice(0, 160),
    });
  }
  return filaMensaje(insertado.data as Record<string, unknown>);
}

export async function marcarEscaladaComercial(conversacionId: string, motivo: string | null): Promise<void> {
  const sb = createServerSupabase();
  const actualizado = await sb
    .from("conversaciones_comercial")
    .update({
      necesita_humano: true,
      motivo: motivo ?? "Pasar a ventas",
      proxima_accion: motivo ?? "Atender este lead",
      updated_at: new Date().toISOString(),
    })
    .eq("id", conversacionId);
  if (actualizado.error && /modo_atencion|proxima_accion|updated_at/i.test(actualizado.error.message)) {
    await sb
      .from("conversaciones_comercial")
      .update({ necesita_humano: true, motivo: motivo ?? "Pasar a ventas" })
      .eq("id", conversacionId);
  }
}

export async function marcarChatComercialLeido(id: string): Promise<void> {
  const sb = createServerSupabase();
  await sb.from("conversaciones_comercial").update({ no_leidos: 0 }).eq("id", id);
}

export type AsesorComercial = { id: string; nombre: string; rol: string };

export async function listarAsesoresComerciales(): Promise<AsesorComercial[]> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("equipo")
    .select("id, nombre, rol")
    .eq("activo", true)
    .order("nombre");
  return ((data ?? []) as AsesorComercial[]).filter((a) => parseRol(a.rol).includes("comercial"));
}

export async function registrarEventoComercial(
  conversacionId: string,
  tipo: string,
  actorId: string | null,
  detalle: Record<string, unknown> = {},
): Promise<void> {
  const sb = createServerSupabase();
  await sb.from("eventos_comercial").insert({
    conversacion_id: conversacionId,
    actor_id: actorId,
    tipo,
    detalle,
  });
}

export async function tomarChatComercial(
  conversacionId: string,
  asesorId: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  const { data: previa } = await sb
    .from("conversaciones_comercial")
    .select("etapa")
    .eq("id", conversacionId)
    .maybeSingle();
  const etapaActual = String(previa?.etapa ?? "");
  const etapa = ETAPA_SIN_SEGUIMIENTO.has(etapaActual) ? etapaActual : "conversacion";
  const { data, error } = await sb
    .from("conversaciones_comercial")
    .update({
      asesor_id: asesorId,
      modo_atencion: "humano",
      necesita_humano: false,
      motivo: null,
      etapa,
      updated_at: ahora,
    })
    .eq("id", conversacionId)
    .or(`asesor_id.is.null,asesor_id.eq.${asesorId}`)
    .select("id")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "Otro asesor ya tomó este chat." };
  await cancelarSeguimientosComercial(conversacionId, "Un asesor tomó el chat.");
  await registrarEventoComercial(conversacionId, "chat_tomado", asesorId);
  return { ok: true };
}

export async function devolverChatComercial(
  conversacionId: string,
  actorId: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = createServerSupabase();
  const { error } = await sb
    .from("conversaciones_comercial")
    .update({
      modo_atencion: "lucia",
      necesita_humano: false,
      motivo: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", conversacionId);
  if (error) return { ok: false, error: error.message };
  await registrarEventoComercial(conversacionId, "chat_devuelto", actorId);
  return { ok: true };
}

export async function actualizarFichaComercial(opts: {
  conversacionId: string;
  actorId: string;
  nombre?: string | null;
  etapa?: EtapaComercial;
  temperatura?: TemperaturaLead;
  interes?: string | null;
  lugar?: string | null;
  proximaAccion?: string | null;
  seguimientoAt?: string | null;
  resultado?: string | null;
  motivoPerdida?: string | null;
  observaciones?: string | null;
  asesorId?: string | null;
  modoAtencion?: ModoAtencionComercial;
}): Promise<{ ok: boolean; error?: string }> {
  const sb = createServerSupabase();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if ("nombre" in opts) patch.nombre = opts.nombre || null;
  if (opts.etapa) patch.etapa = opts.etapa;
  if (opts.temperatura) patch.temperatura = opts.temperatura;
  if ("interes" in opts) patch.interes = opts.interes || null;
  if ("lugar" in opts) patch.lugar = opts.lugar || null;
  if ("proximaAccion" in opts) patch.proxima_accion = opts.proximaAccion || null;
  if ("observaciones" in opts) patch.observaciones = opts.observaciones?.slice(0, 2000) || null;
  if ("seguimientoAt" in opts) patch.seguimiento_at = opts.seguimientoAt || null;
  if ("resultado" in opts) patch.resultado = opts.resultado || null;
  if ("motivoPerdida" in opts) patch.motivo_perdida = opts.motivoPerdida || null;
  if ("asesorId" in opts) patch.asesor_id = opts.asesorId || null;
  if (opts.modoAtencion) patch.modo_atencion = opts.modoAtencion;
  if (opts.etapa === "ganado" || opts.etapa === "perdido") {
    patch.cerrado_at = new Date().toISOString();
    patch.seguimiento_at = null;
  } else if (opts.etapa) {
    patch.cerrado_at = null;
  }
  let guardado = await sb.from("conversaciones_comercial").update(patch).eq("id", opts.conversacionId);
  let notaPendiente = false;
  if (guardado.error && /observaciones/i.test(guardado.error.message)) {
    notaPendiente = "observaciones" in patch;
    const sinNota = { ...patch };
    delete sinNota.observaciones;
    guardado = await sb.from("conversaciones_comercial").update(sinNota).eq("id", opts.conversacionId);
  }
  if (guardado.error) return { ok: false, error: guardado.error.message };
  if (opts.etapa === "ganado" || opts.etapa === "perdido") {
    await cancelarSeguimientosComercial(opts.conversacionId, `Lead cerrado como ${opts.etapa}.`);
  } else if ("seguimientoAt" in opts) {
    await aplicarFechaDeSeguimiento(opts.conversacionId, opts.seguimientoAt ?? null);
  }
  const detalle: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(patch)) {
    if (clave === "updated_at" || clave === "cerrado_at") continue;
    if (notaPendiente && clave === "observaciones") continue;
    detalle[clave] = clave === "observaciones" ? String(valor ?? "").slice(0, 400) : valor;
  }
  await registrarEventoComercial(opts.conversacionId, "ficha_actualizada", opts.actorId, detalle);
  if (notaPendiente) {
    return { ok: false, error: "Guardé la ficha, menos las observaciones. Falta aplicar la migración 0051." };
  }
  return { ok: true };
}

export async function guardarAnalisisComercial(opts: {
  conversacionId: string;
  temperatura: TemperaturaLead;
  score: number;
  motivo: string;
  resumen: string;
  interes?: string | null;
  lugar?: string | null;
  proximaAccion: string;
}): Promise<void> {
  const sb = createServerSupabase();
  const { data: actual } = await sb
    .from("conversaciones_comercial")
    .select("etapa")
    .eq("id", opts.conversacionId)
    .maybeSingle();
  const etapa = String(actual?.etapa ?? "");
  const patch: Record<string, unknown> = {
    temperatura: opts.temperatura,
    temperatura_score: Math.min(Math.max(Math.round(opts.score), 0), 100),
    temperatura_motivo: opts.motivo.slice(0, 500),
    resumen: opts.resumen.slice(0, 1000),
    interes: opts.interes?.slice(0, 240) || null,
    lugar: opts.lugar?.slice(0, 160) || null,
    proxima_accion: opts.proximaAccion.slice(0, 300),
    updated_at: new Date().toISOString(),
  };
  if (!ETAPA_SIN_SEGUIMIENTO.has(etapa)) patch.etapa = "conversacion";
  await sb.from("conversaciones_comercial").update(patch).eq("id", opts.conversacionId);
}

export async function luciaPuedeResponder(conversacionId: string): Promise<boolean> {
  const sb = createServerSupabase();
  const primero = await sb
    .from("conversaciones_comercial")
    .select("modo_atencion, cerrado_at, motivo")
    .eq("id", conversacionId)
    .maybeSingle();
  const res = primero.error && /motivo/i.test(primero.error.message)
    ? await sb
        .from("conversaciones_comercial")
        .select("modo_atencion, cerrado_at")
        .eq("id", conversacionId)
        .maybeSingle()
    : primero;
  if (res.error && /modo_atencion|cerrado_at/i.test(res.error.message)) return true;
  const data = res.data as {
    modo_atencion?: string | null;
    cerrado_at?: string | null;
    motivo?: string | null;
  } | null;
  if (!data || data.modo_atencion === "humano" || data.cerrado_at) return false;
  if (esPausaPorAsesor(data.motivo)) return false;
  return true;
}

export async function cancelarSeguimientosComercial(
  conversacionId: string,
  motivo: string,
): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("seguimientos_comercial")
    .update({
      estado: "cancelado",
      motivo_cancelado: motivo.slice(0, 300),
      updated_at: new Date().toISOString(),
    })
    .eq("conversacion_id", conversacionId)
    .eq("estado", "pendiente");
  await sb
    .from("conversaciones_comercial")
    .update({ seguimiento_at: null, updated_at: new Date().toISOString() })
    .eq("id", conversacionId);
}

export async function cerrarLeadSinContacto(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  await cancelarSeguimientosComercial(conversacionId, "El lead pidió no recibir más mensajes.");
  await sb
    .from("conversaciones_comercial")
    .update({
      etapa: "perdido",
      resultado: "No contactar",
      motivo_perdida: "Pidió no recibir más mensajes.",
      modo_atencion: "humano",
      cerrado_at: ahora,
      seguimiento_at: null,
      updated_at: ahora,
    })
    .eq("id", conversacionId);
  await registrarEventoComercial(conversacionId, "opt_out", null);
}

export async function reabrirSiArchivadoPorSilencio(conversacionId: string): Promise<boolean> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("conversaciones_comercial")
    .select("cerrado_at, motivo_perdida, modo_atencion")
    .eq("id", conversacionId)
    .maybeSingle();
  if (!data?.cerrado_at) return true;
  if (data.modo_atencion === "humano" || data.motivo_perdida !== MOTIVO_ARCHIVO_SILENCIO) return false;
  await sb
    .from("conversaciones_comercial")
    .update({
      etapa: "conversacion",
      resultado: null,
      motivo_perdida: null,
      cerrado_at: null,
      intentos_seguimiento: 0,
      seguimiento_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", conversacionId);
  return true;
}

export async function reiniciarCadenciaSeguimiento(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  await cancelarSeguimientosComercial(
    conversacionId,
    "El cliente escribió. La cadencia vuelve a empezar.",
  );
  await sb
    .from("conversaciones_comercial")
    .update({ intentos_seguimiento: 0, updated_at: new Date().toISOString() })
    .eq("id", conversacionId);
}

export async function archivarLeadSinRespuesta(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  await cancelarSeguimientosComercial(conversacionId, "Se archivó el chat: no respondió.");
  await sb
    .from("conversaciones_comercial")
    .update({
      etapa: "perdido",
      resultado: "Sin respuesta",
      motivo_perdida: MOTIVO_ARCHIVO_SILENCIO,
      cerrado_at: ahora,
      seguimiento_at: null,
      updated_at: ahora,
    })
    .eq("id", conversacionId);
  await registrarEventoComercial(conversacionId, "archivado_sin_respuesta", null);
}

async function tieneCitaAbierta(
  sb: ReturnType<typeof createServerSupabase>,
  conversacionId: string,
): Promise<boolean> {
  const { data, error } = await sb
    .from("citas_comercial")
    .select("id")
    .eq("conversacion_id", conversacionId)
    .eq("estado", "programada")
    .limit(1);
  if (error) return false;
  return Boolean(data?.length);
}

/**
 * La fecha de la ficha. Con Lucía, el próximo mensaje sale a esa hora.
 * Con una persona, se apaga el envío automático y la fecha queda de recordatorio.
 * Vacía no toca la cadencia.
 */
export async function aplicarFechaDeSeguimiento(
  conversacionId: string,
  cuando: string | null,
): Promise<void> {
  if (!cuando) return;
  const fecha = new Date(cuando);
  if (Number.isNaN(fecha.getTime())) return;
  const sb = createServerSupabase();
  const { data } = await sb
    .from("conversaciones_comercial")
    .select("modo_atencion, etapa, cerrado_at, intentos_seguimiento")
    .eq("id", conversacionId)
    .maybeSingle();
  if (!data || data.cerrado_at) return;
  const ahora = new Date().toISOString();
  const { data: previo } = await sb
    .from("seguimientos_comercial")
    .select("programado_at, plantilla, intento")
    .eq("conversacion_id", conversacionId)
    .eq("estado", "pendiente")
    .limit(1)
    .maybeSingle();
  // Guardar la ficha sin mover la fecha no convierte el envío automático en una fecha del equipo.
  const mismaFecha = previo && Math.abs(new Date(previo.programado_at).getTime() - fecha.getTime()) < 60_000;
  const marca = mismaFecha ? (previo.plantilla ?? null) : MARCA_FECHA_EQUIPO;
  const apagarEnvio =
    data.modo_atencion !== "lucia" || ETAPA_SIN_SEGUIMIENTO.has(String(data.etapa ?? ""));
  await sb
    .from("seguimientos_comercial")
    .update({
      estado: "cancelado",
      motivo_cancelado: apagarEnvio
        ? "El seguimiento lo retoma el equipo."
        : "La fecha la puso el equipo.",
      updated_at: ahora,
    })
    .eq("conversacion_id", conversacionId)
    .eq("estado", "pendiente");
  if (apagarEnvio || fecha.getTime() < Date.now() - 60_000) return;
  const siguiente = Math.max(1, Number(data.intentos_seguimiento ?? 0) + 1);
  const intento = mismaFecha
    ? Math.min(INTENTO_ARCHIVO, Number(previo.intento))
    : Math.min(INTENTO_PLANTILLA, siguiente);
  const { data: ya } = await sb
    .from("seguimientos_comercial")
    .select("estado")
    .eq("conversacion_id", conversacionId)
    .eq("intento", intento)
    .maybeSingle();
  if (ya?.estado === "enviado" || ya?.estado === "enviando") return;
  await sb.from("seguimientos_comercial").upsert(
    {
      conversacion_id: conversacionId,
      programado_at: fecha.toISOString(),
      estado: "pendiente",
      intento,
      texto: null,
      plantilla: marca,
      enviado_at: null,
      motivo_cancelado: null,
      error: null,
      updated_at: ahora,
    },
    { onConflict: "conversacion_id,intento" },
  );
}

export async function programarSiguienteSeguimiento(
  conversacionId: string,
  temperatura: TemperaturaLead,
): Promise<void> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("conversaciones_comercial")
    .select("intentos_seguimiento, modo_atencion, cerrado_at, etapa, lugar, proxima_accion, ultimo_entrante_at")
    .eq("id", conversacionId)
    .maybeSingle();
  if (!data || data.modo_atencion === "humano" || data.cerrado_at) return;
  if (ETAPA_SIN_SEGUIMIENTO.has(String(data.etapa ?? ""))) return;
  if (lugarFueraDeZona(String(data.lugar ?? "")) || /fuera de (zona|cobertura)/i.test(String(data.proxima_accion ?? ""))) {
    await cancelarSeguimientosComercial(conversacionId, "El lead quedó fuera de zona.");
    return;
  }
  if (conversacionCerrada(data.proxima_accion as string | null)) {
    await cancelarSeguimientosComercial(conversacionId, "Lucía cerró la conversación.");
    return;
  }
  if (await tieneCitaAbierta(sb, conversacionId)) return;
  const { intento, at: programado } = proximoSeguimiento({
    temperatura,
    intento: Number(data.intentos_seguimiento ?? 0) + 1,
    ultimoEntrante: (data.ultimo_entrante_at as string | null) ?? null,
  });
  await cancelarSeguimientosComercial(conversacionId, "Se recalculó la cadencia.");
  const { error } = await sb.from("seguimientos_comercial").upsert(
    {
      conversacion_id: conversacionId,
      programado_at: programado,
      estado: "pendiente",
      intento,
      texto: null,
      plantilla: null,
      enviado_at: null,
      motivo_cancelado: null,
      error: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "conversacion_id,intento" },
  );
  if (error) console.error("[seguimiento] no programé el siguiente:", error.message);
  if (!error) {
    await sb
      .from("conversaciones_comercial")
      .update({ seguimiento_at: programado, updated_at: new Date().toISOString() })
      .eq("id", conversacionId);
  }
}

function filaMensaje(row: Record<string, unknown>): MensajeComercial & { archivoPath: string | null } {
  const actorRaw = row.actor;
  const actor = Array.isArray(actorRaw) ? actorRaw[0] : actorRaw;
  const direccion = row.direccion === "out" ? "out" : "in";
  const autorRaw = String(row.autor ?? "");
  const autor: MensajeComercial["autor"] =
    direccion === "in"
      ? "cliente"
      : autorRaw === "humano" || autorRaw === "sistema"
        ? autorRaw
        : "lucia";
  const partes = partirArchivo((row.texto as string | null) ?? null);
  return {
    id: String(row.id),
    direccion,
    texto: partes.texto,
    createdAt: String(row.created_at ?? ""),
    autor,
    actorNombre:
      actor && typeof actor === "object"
        ? ((actor as { nombre?: string | null }).nombre ?? null)
        : null,
    archivoUrl: null,
    archivoPath: partes.archivo,
  };
}

async function firmarFotos(
  sb: ReturnType<typeof createServerSupabase>,
  mensajes: (MensajeComercial & { archivoPath?: string | null })[],
): Promise<MensajeComercial[]> {
  const paths = [...new Set(mensajes.map((m) => m.archivoPath).filter((p): p is string => !!p))];
  const porPath = new Map<string, string>();
  if (paths.length > 0) {
    const { data } = await sb.storage.from("comprobantes").createSignedUrls(paths, 3600);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) porPath.set(item.path, item.signedUrl);
    }
  }
  return mensajes.map(({ archivoPath, ...resto }) => ({
    ...resto,
    archivoUrl: archivoPath ? (porPath.get(archivoPath) ?? null) : null,
  }));
}

function filaChat(row: Record<string, unknown>): ChatComercial {
  const asesorRaw = row.asesor;
  const asesor = Array.isArray(asesorRaw) ? asesorRaw[0] : asesorRaw;
  return {
    id: String(row.id),
    waNumero: String(row.wa_numero ?? ""),
    nombre: (row.nombre as string | null) ?? null,
    ultimoTexto: (row.ultimo_texto as string | null) ?? null,
    ultimoMensajeAt: (row.ultimo_mensaje_at as string | null) ?? null,
    ultimoEntranteAt: (row.ultimo_entrante_at as string | null) ?? null,
    noLeidos: Number(row.no_leidos ?? 0),
    necesitaHumano: Boolean(row.necesita_humano),
    motivo: (row.motivo as string | null) ?? null,
    anuncio: (row.anuncio as string | null) ?? null,
    campanaId: (row.campana_id as string | null) ?? null,
    etapa: esEtapa(row.etapa) ? row.etapa : "nuevo",
    temperatura: esTemperatura(row.temperatura) ? row.temperatura : "tibio",
    temperaturaScore: Math.min(Math.max(Number(row.temperatura_score ?? 40), 0), 100),
    temperaturaMotivo: (row.temperatura_motivo as string | null) ?? null,
    asesorId: (row.asesor_id as string | null) ?? null,
    asesorNombre:
      asesor && typeof asesor === "object"
        ? ((asesor as { nombre?: string | null }).nombre ?? null)
        : null,
    modoAtencion: row.modo_atencion === "humano" ? "humano" : "lucia",
    interes: (row.interes as string | null) ?? null,
    lugar: (row.lugar as string | null) ?? null,
    resumen: (row.resumen as string | null) ?? null,
    proximaAccion: (row.proxima_accion as string | null) ?? null,
    seguimientoAt: (row.seguimiento_at as string | null) ?? null,
    intentosSeguimiento: Number(row.intentos_seguimiento ?? 0),
    resultado: (row.resultado as string | null) ?? null,
    motivoPerdida: (row.motivo_perdida as string | null) ?? null,
    observaciones: (row.observaciones as string | null) ?? null,
    cerradoAt: (row.cerrado_at as string | null) ?? null,
    updatedAt: (row.updated_at as string | null) ?? null,
    borrador: (row.borrador as string | null) ?? null,
    citaFecha: null,
    citaHora: null,
    citaSede: null,
  };
}

function esEtapa(value: unknown): value is EtapaComercial {
  return ["nuevo", "conversacion", "cita", "visito", "ganado", "perdido"].includes(String(value));
}

function esTemperatura(value: unknown): value is TemperaturaLead {
  return ["caliente", "tibio", "frio"].includes(String(value));
}

function sinColumnaTurno(mensaje: string): boolean {
  return /lucia_turno|schema cache/i.test(mensaje);
}

/** Una sola respuesta en curso por chat. El segundo mensaje espera este turno. */
export async function reclamarTurnoLucia(
  conversacionId: string,
  marca: string,
): Promise<"mio" | "ocupado" | "sin_candado"> {
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  const hasta = new Date(Date.now() + 110_000).toISOString();
  const { data, error } = await sb
    .from("conversaciones_comercial")
    .update({ lucia_turno: marca, lucia_turno_hasta: hasta })
    .eq("id", conversacionId)
    .or(`lucia_turno_hasta.is.null,lucia_turno_hasta.lt."${ahora}",lucia_turno.eq."${marca}"`)
    .select("id");
  if (error) {
    if (!sinColumnaTurno(error.message)) console.error("[comercial] turno", error.message);
    return "sin_candado";
  }
  return data?.length ? "mio" : "ocupado";
}

/** Toma el turno y devuelve hasta qué mensaje del cliente contestó el turno anterior. */
export async function reclamarTurnoConAtendido(
  conversacionId: string,
  marca: string,
): Promise<{ turno: "mio" | "ocupado" | "sin_candado"; atendido: string | null }> {
  const sb = createServerSupabase();
  for (let i = 0; i < 3; i++) {
    const { data: previo, error: errorPrevio } = await sb
      .from("conversaciones_comercial")
      .select("lucia_turno, lucia_turno_hasta")
      .eq("id", conversacionId)
      .maybeSingle();
    if (errorPrevio || !previo) return { turno: await reclamarTurnoLucia(conversacionId, marca), atendido: null };
    const ahora = new Date().toISOString();
    const anterior = (previo.lucia_turno as string | null) ?? null;
    const vence = (previo.lucia_turno_hasta as string | null) ?? null;
    if (vence && Date.parse(vence) >= Date.parse(ahora) && anterior !== marca) return { turno: "ocupado", atendido: null };
    let q = sb
      .from("conversaciones_comercial")
      .update({ lucia_turno: marca, lucia_turno_hasta: new Date(Date.now() + 110_000).toISOString() })
      .eq("id", conversacionId);
    q = anterior == null ? q.is("lucia_turno", null) : q.eq("lucia_turno", anterior);
    q = vence == null ? q.is("lucia_turno_hasta", null) : q.eq("lucia_turno_hasta", vence);
    const { data, error } = await q.select("id");
    if (error) {
      console.error("[comercial] turno", error.message);
      return { turno: await reclamarTurnoLucia(conversacionId, marca), atendido: null };
    }
    if (data?.length) return { turno: "mio", atendido: atendidoHasta(anterior) };
  }
  return { turno: "ocupado", atendido: null };
}

export async function soltarTurnoLucia(conversacionId: string, marca: string, atendido?: string | null): Promise<void> {
  const sb = createServerSupabase();
  const { error } = await sb
    .from("conversaciones_comercial")
    .update({ lucia_turno: marcaAtendida(atendido), lucia_turno_hasta: null })
    .eq("id", conversacionId)
    .eq("lucia_turno", marca);
  if (error && !sinColumnaTurno(error.message)) console.error("[comercial] soltar turno", error.message);
}

/** El último mensaje saliente ya dijo exactamente esto. No lo mandamos otra vez. */
export async function salidaRecienteIgual(conversacionId: string, texto: string): Promise<boolean> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("mensajes_comercial")
    .select("texto")
    .eq("conversacion_id", conversacionId)
    .eq("direccion", "out")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const ultimo = (data as { texto?: string | null } | null)?.texto ?? "";
  if (!ultimo) return false;
  return ultimo.replace(/\s+/g, " ").trim() === texto.replace(/\s+/g, " ").trim();
}
