import { hoyPanama } from "@/lib/cartera/fecha";
import { createServerSupabase } from "@/lib/supabase/server";
import { sendTemplate, sendText } from "@/lib/whatsapp/client";
import {
  DIAS_SIN_RESPUESTA,
  INTENTO_ARCHIVO,
  INTENTO_PLANTILLA,
  MARCA_FECHA_EQUIPO,
  TOPE_PLANTILLAS_MES,
  cabeTextoLibre,
  inicioMesPanama,
  plantillaDelMes,
  silencioLargo,
} from "./cadencia";
import { idMensajeEnviado } from "./entrega";
import { enviosAutomaticos, modoAgente, numeroEnPiloto } from "./piloto";
import { contarPlantillasSeguimiento, plantillaAunNoLista, plantillaSeguimiento } from "./plantillas";
import { conversacionCerrada, textoSeguimientoLead } from "./lead";
import { lugarFueraDeZona } from "./voz";
import {
  MOTIVO_ARCHIVO_SILENCIO,
  archivarLeadSinRespuesta,
  programarSiguienteSeguimiento,
  registrarSalidaComercial,
  type TemperaturaLead,
} from "./chats";

type Seguimiento = {
  id: string;
  conversacion_id: string;
  intento: number;
  plantilla: string | null;
};

type ConversacionSeguimiento = {
  id: string;
  wa_numero: string;
  nombre: string | null;
  proxima_accion: string | null;
  interes: string | null;
  etapa: string | null;
  temperatura: TemperaturaLead;
  ultimo_entrante_at: string | null;
  modo_atencion: string;
  cerrado_at: string | null;
  lugar: string | null;
};

type Db = ReturnType<typeof createServerSupabase>;

const ETAPA_SIN_SEGUIMIENTO = new Set(["cita", "visito", "ganado", "perdido"]);
const HORA = 60 * 60 * 1000;
const MOTIVO_ARCHIVO = "Se archivó el chat: no respondió.";

function fueraDeZona(c: Pick<ConversacionSeguimiento, "lugar" | "proxima_accion"> | undefined): boolean {
  return lugarFueraDeZona(c?.lugar ?? "") || /fuera de (zona|cobertura)/i.test(c?.proxima_accion ?? "");
}

async function conCitaAbierta(sb: Db, ids: string[]): Promise<Set<string> | null> {
  const conCita = new Set<string>();
  if (ids.length === 0) return conCita;
  const abiertas = await sb
    .from("citas_comercial")
    .select("conversacion_id")
    .in("conversacion_id", ids)
    .eq("estado", "programada")
    .gte("fecha", hoyPanama());
  if (abiertas.error) return null;
  for (const row of (abiertas.data ?? []) as { conversacion_id: string | null }[]) {
    if (row.conversacion_id) conCita.add(row.conversacion_id);
  }
  return conCita;
}

type PendienteConChat = Seguimiento & {
  programado_at: string;
  chat: ConversacionSeguimiento | ConversacionSeguimiento[] | null;
};

const PENDIENTE_CON_CHAT =
  "id, conversacion_id, intento, plantilla, programado_at, chat:conversaciones_comercial!inner(id, wa_numero, nombre, proxima_accion, interes, etapa, temperatura, ultimo_entrante_at, modo_atencion, cerrado_at, lugar)";

function chatDe(p: PendienteConChat): ConversacionSeguimiento | null {
  return (Array.isArray(p.chat) ? p.chat[0] : p.chat) ?? null;
}

/**
 * Ajusta la cola que venía de la cadencia larga: archiva los chats con más de
 * una semana en silencio y los que ya pasaron del tercer paso, y reprograma el resto.
 */
async function ajustarColaAnterior(sb: Db): Promise<number> {
  const inicio = new Date().toISOString();
  const corte = new Date(Date.now() - DIAS_SIN_RESPUESTA * 24 * HORA).toISOString();
  const sinMarca = `plantilla.is.null,plantilla.neq.${MARCA_FECHA_EQUIPO}`;
  const [viejos, largos, cortos] = await Promise.all([
    sb
      .from("seguimientos_comercial")
      .select(PENDIENTE_CON_CHAT)
      .eq("estado", "pendiente")
      .or(sinMarca)
      .lt("chat.ultimo_entrante_at", corte)
      .eq("chat.modo_atencion", "lucia")
      .is("chat.cerrado_at", null)
      .not("chat.etapa", "in", "(cita,visito,ganado,perdido)")
      .limit(200),
    sb
      .from("seguimientos_comercial")
      .select(PENDIENTE_CON_CHAT)
      .eq("estado", "pendiente")
      .or(sinMarca)
      .gt("intento", INTENTO_ARCHIVO)
      .eq("chat.modo_atencion", "lucia")
      .is("chat.cerrado_at", null)
      .not("chat.etapa", "in", "(cita,visito,ganado,perdido)")
      .limit(100),
    sb
      .from("seguimientos_comercial")
      .select(PENDIENTE_CON_CHAT)
      .eq("estado", "pendiente")
      .or(sinMarca)
      .lte("intento", INTENTO_PLANTILLA)
      .gte("chat.ultimo_entrante_at", corte)
      .limit(1000),
  ]);

  const candidatos = new Map<string, ConversacionSeguimiento>();
  const descartar: string[] = [];
  for (const p of [...(viejos.data ?? []), ...(largos.data ?? [])] as unknown as PendienteConChat[]) {
    const c = chatDe(p);
    if (!c || !numeroEnPiloto(c.wa_numero)) continue;
    if (ETAPA_SIN_SEGUIMIENTO.has(c.etapa ?? "")) continue;
    if (fueraDeZona(c)) {
      descartar.push(p.id);
      continue;
    }
    candidatos.set(c.id, c);
  }

  if (descartar.length > 0) {
    await sb
      .from("seguimientos_comercial")
      .update({ estado: "cancelado", motivo_cancelado: "El lead quedó fuera de zona.", updated_at: new Date().toISOString() })
      .in("id", descartar)
      .eq("estado", "pendiente");
  }

  let archivados = 0;
  const ids = [...candidatos.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    const citas = await conCitaAbierta(sb, lote);
    if (!citas) break;
    const archivar = lote.filter((id) => !citas.has(id));
    if (archivar.length === 0) continue;
    const ahora = new Date().toISOString();
    const cerrados = await sb
      .from("conversaciones_comercial")
      .update({
        etapa: "perdido",
        resultado: "Sin respuesta",
        motivo_perdida: MOTIVO_ARCHIVO_SILENCIO,
        cerrado_at: ahora,
        seguimiento_at: null,
        updated_at: ahora,
      })
      .in("id", archivar)
      .lt("ultimo_entrante_at", inicio)
      .is("cerrado_at", null)
      .eq("modo_atencion", "lucia")
      .select("id");
    if (cerrados.error) break;
    const hechos = ((cerrados.data ?? []) as { id: string }[]).map((r) => r.id);
    if (hechos.length === 0) continue;
    await sb
      .from("seguimientos_comercial")
      .update({ estado: "cancelado", motivo_cancelado: MOTIVO_ARCHIVO, updated_at: ahora })
      .in("conversacion_id", hechos)
      .eq("estado", "pendiente");
    await sb
      .from("eventos_comercial")
      .insert(hechos.map((id) => ({ conversacion_id: id, actor_id: null, tipo: "archivado_sin_respuesta", detalle: {} })));
    archivados += hechos.length;
  }

  const desfasados = ((cortos.data ?? []) as unknown as PendienteConChat[]).filter((p) => {
    const c = chatDe(p);
    if (!c?.ultimo_entrante_at || candidatos.has(c.id)) return false;
    const horas = (new Date(p.programado_at).getTime() - new Date(c.ultimo_entrante_at).getTime()) / HORA;
    if (p.intento < INTENTO_PLANTILLA) return horas > 23.5;
    // Una plantilla nueva nunca queda a más de un día de su turno.
    return horas > 72 && new Date(p.programado_at).getTime() - Date.now() > 30 * HORA;
  });
  const lote = desfasados.slice(0, 150);
  for (let i = 0; i < lote.length; i += 10) {
    await Promise.all(
      lote.slice(i, i + 10).map(async (p) => {
        const c = chatDe(p)!;
        await programarSiguienteSeguimiento(c.id, c.temperatura);
        await sb
          .from("seguimientos_comercial")
          .update({ estado: "cancelado", motivo_cancelado: "El lead ya no admite seguimiento automático.", updated_at: new Date().toISOString() })
          .eq("id", p.id)
          .eq("estado", "pendiente")
          .eq("programado_at", p.programado_at);
      }),
    );
  }
  return archivados;
}

async function plantillasDelMes(sb: Db, conversacionId: string): Promise<number | null> {
  const desde = inicioMesPanama();
  const margen = new Date(new Date(desde).getTime() - 24 * HORA).toISOString();
  const { data, error } = await sb
    .from("mensajes_comercial")
    .select("direccion, texto, created_at, autor, entrega")
    .eq("conversacion_id", conversacionId)
    .gte("created_at", margen)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error || !data) return null;
  if (data.length >= 1000) return TOPE_PLANTILLAS_MES;
  return contarPlantillasSeguimiento(data, desde);
}

export async function ejecutarSeguimientosComercial(): Promise<{
  enviados: number;
  cancelados: number;
  archivados: number;
  fallidos: number;
  pausado?: boolean;
}> {
  if (!enviosAutomaticos() || modoAgente() !== "on") {
    return { enviados: 0, cancelados: 0, archivados: 0, fallidos: 0, pausado: true };
  }
  const sb = createServerSupabase();
  const ahora = new Date().toISOString();
  const haceDiezMin = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  await sb
    .from("seguimientos_comercial")
    .update({ estado: "pendiente", updated_at: ahora })
    .eq("estado", "enviando")
    .lt("updated_at", haceDiezMin);

  let archivados = await ajustarColaAnterior(sb);

  const { data, error } = await sb
    .from("seguimientos_comercial")
    .select("id, conversacion_id, intento, plantilla")
    .eq("estado", "pendiente")
    .lte("programado_at", ahora)
    .order("programado_at", { ascending: true })
    .limit(120);
  if (error || !data?.length) return { enviados: 0, cancelados: 0, archivados, fallidos: error ? 1 : 0 };

  const seguimientos = data as Seguimiento[];
  const ids = [...new Set(seguimientos.map((s) => s.conversacion_id))];
  const { data: conversaciones } = await sb
    .from("conversaciones_comercial")
    .select("id, wa_numero, nombre, proxima_accion, interes, etapa, temperatura, ultimo_entrante_at, modo_atencion, cerrado_at, lugar")
    .in("id", ids);
  const porId = new Map(
    ((conversaciones ?? []) as ConversacionSeguimiento[]).map((c) => [c.id, c]),
  );

  let enviados = 0;
  let cancelados = 0;
  let fallidos = 0;
  const conCita = (await conCitaAbierta(sb, ids)) ?? new Set<string>();
  const phoneId = process.env.WHATSAPP_COMERCIAL_PHONE_NUMBER_ID;

  const archivar = async (seguimiento: Seguimiento, motivo = MOTIVO_ARCHIVO) => {
    await archivarLeadSinRespuesta(seguimiento.conversacion_id);
    await sb
      .from("seguimientos_comercial")
      .update({ estado: "cancelado", motivo_cancelado: motivo, updated_at: new Date().toISOString() })
      .eq("id", seguimiento.id);
    archivados += 1;
  };

  for (const seguimiento of seguimientos) {
    const c = porId.get(seguimiento.conversacion_id);
    if (c && !numeroEnPiloto(c.wa_numero)) continue;
    const sinSeguimiento =
      ETAPA_SIN_SEGUIMIENTO.has(c?.etapa ?? "") || conCita.has(seguimiento.conversacion_id) || fueraDeZona(c);
    const despedido = seguimiento.plantilla !== MARCA_FECHA_EQUIPO && conversacionCerrada(c?.proxima_accion);
    if (!c || c.modo_atencion === "humano" || c.cerrado_at || sinSeguimiento || despedido) {
      await sb
        .from("seguimientos_comercial")
        .update({
          estado: "cancelado",
          motivo_cancelado: despedido ? "Lucía cerró la conversación." : "El lead ya no admite seguimiento automático.",
          updated_at: new Date().toISOString(),
        })
        .eq("id", seguimiento.id)
        .eq("estado", "pendiente");
      if (c) {
        await sb
          .from("conversaciones_comercial")
          .update({ seguimiento_at: null, updated_at: new Date().toISOString() })
          .eq("id", c.id);
      }
      cancelados += 1;
      continue;
    }

    const reclamado = await sb
      .from("seguimientos_comercial")
      .update({ estado: "enviando", updated_at: new Date().toISOString() })
      .eq("id", seguimiento.id)
      .eq("estado", "pendiente")
      .select("id")
      .maybeSingle();
    if (!reclamado.data) continue;

    const delEquipo = seguimiento.plantilla === MARCA_FECHA_EQUIPO;
    if (seguimiento.intento >= INTENTO_ARCHIVO || (!delEquipo && silencioLargo(c.ultimo_entrante_at))) {
      await archivar(seguimiento);
      continue;
    }

    const libre = cabeTextoLibre(c.ultimo_entrante_at);
    if (!libre && seguimiento.intento < INTENTO_PLANTILLA && !delEquipo) {
      // El texto libre ya no cabe en las 24 horas: pasa a la plantilla en su fecha.
      await sb
        .from("seguimientos_comercial")
        .update({
          estado: "cancelado",
          motivo_cancelado: "Se cerró la ventana de 24 horas.",
          updated_at: new Date().toISOString(),
        })
        .eq("id", seguimiento.id);
      await sb
        .from("conversaciones_comercial")
        .update({ intentos_seguimiento: INTENTO_PLANTILLA - 1, updated_at: new Date().toISOString() })
        .eq("id", c.id);
      await programarSiguienteSeguimiento(c.id, c.temperatura);
      cancelados += 1;
      continue;
    }

    let texto = textoSeguimientoLead({
      nombre: c.nombre,
      proximaAccion: c.proxima_accion,
      interes: c.interes,
      lugar: c.lugar,
      intento: seguimiento.intento,
    });
    let plantilla: ReturnType<typeof plantillaSeguimiento> | null = null;
    if (!libre) {
      const usadas = await plantillasDelMes(sb, c.id);
      if (usadas == null) {
        await sb
          .from("seguimientos_comercial")
          .update({ estado: "pendiente", updated_at: new Date().toISOString() })
          .eq("id", seguimiento.id);
        continue;
      }
      if (usadas >= TOPE_PLANTILLAS_MES) {
        await archivar(seguimiento, `Se archivó el chat: ya recibió ${TOPE_PLANTILLAS_MES} plantillas este mes.`);
        continue;
      }
      plantilla = plantillaSeguimiento(c.nombre, plantillaDelMes(usadas));
      texto = plantilla.texto;
    }

    try {
      if (!phoneId) throw new Error("Falta WHATSAPP_COMERCIAL_PHONE_NUMBER_ID.");
      const json = plantilla
        ? await sendTemplate(c.wa_numero, plantilla.name, "es", plantilla.componentes, phoneId)
        : await sendText(c.wa_numero, texto, phoneId);
      await registrarSalidaComercial(c.id, texto, { waMessageId: idMensajeEnviado(json) });
      await sb
        .from("seguimientos_comercial")
        .update({
          estado: "enviado",
          texto,
          plantilla: plantilla?.name ?? null,
          enviado_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", seguimiento.id);
      await sb
        .from("conversaciones_comercial")
        .update({
          intentos_seguimiento: plantilla ? INTENTO_PLANTILLA : seguimiento.intento,
          ultimo_seguimiento_at: new Date().toISOString(),
          seguimiento_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", c.id);
      enviados += 1;
      await programarSiguienteSeguimiento(c.id, c.temperatura);
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : "No se pudo enviar.";
      if (plantilla && plantillaAunNoLista(mensaje)) {
        await sb
          .from("seguimientos_comercial")
          .update({
            estado: "pendiente",
            error: mensaje.slice(0, 1000),
            updated_at: new Date().toISOString(),
          })
          .eq("id", seguimiento.id);
        continue;
      }
      await sb
        .from("seguimientos_comercial")
        .update({
          estado: "fallido",
          error: mensaje.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq("id", seguimiento.id);
      await sb
        .from("conversaciones_comercial")
        .update({ seguimiento_at: null, updated_at: new Date().toISOString() })
        .eq("id", c.id);
      fallidos += 1;
    }
  }

  return { enviados, cancelados, archivados, fallidos };
}
