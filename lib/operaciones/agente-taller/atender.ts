// Atiende un WhatsApp del taller. La ficha y el código deciden. Haiku solo redacta.

import { fechaConDia, hoyPanama } from "@/lib/cartera/fecha";
import { normalizarTelefono } from "@/lib/cartera/telefono";
import { idMensajeEnviado } from "@/lib/comercial/entrega";
import { feriadoNacional } from "@/lib/comercial/feriados";
import { createServerSupabase } from "@/lib/supabase/server";
import { sendText } from "@/lib/whatsapp/client";
import { crearCitaTaller, etiquetaTipoCita } from "../agenda";
import { guardarMensajeMantenimiento } from "../chats";
import { fechaAbiertaTaller } from "../confirmar-cita";
import { etiquetaSedeTaller } from "../sede-entrega";
import { phoneIdMantenimiento } from "../whatsapp";
import {
  buscarHecho,
  claseDeTipo,
  clasePedida,
  decidirMensaje,
  tipoDeClase,
  planDeAccion,
  type Decision,
} from "./decidir";
import { cargarFicha, type FichaTaller } from "./ficha";
import { hablarTaller } from "./hablar";
import { redactar, type ContextoFrase } from "./redactar";

async function responder(wa: string, texto: string) {
  const phoneId = phoneIdMantenimiento();
  if (!phoneId) return;
  let enviado: unknown;
  try {
    enviado = await sendText(wa, texto, phoneId);
  } catch (e) {
    console.error("[taller] respuesta", e instanceof Error ? e.message : e);
    return;
  }
  await guardarMensajeMantenimiento({
    waNumero: wa,
    texto,
    direccion: "out",
    waMessageId: idMensajeEnviado(enviado),
  });
}

async function cerrarPropuesta(id: string, estado: "confirmada" | "rechazada" | "vencida", citaId?: string) {
  const sb = createServerSupabase();
  const patch: Record<string, unknown> = { estado, updated_at: new Date().toISOString() };
  if (citaId) patch.cita_id = citaId;
  await sb.from("propuestas_cita_taller").update(patch).eq("id", id).eq("estado", "enviada");
}

export async function atenderMensajeTaller(input: { waNumero: string; texto: string }): Promise<void> {
  const wa = normalizarTelefono(input.waNumero);
  const texto = input.texto.trim();
  if (!wa || !texto || texto.startsWith("[") || texto.startsWith("🎤") || texto.startsWith("📷")) return;

  const hoy = hoyPanama();
  const decision = decidirMensaje(texto, hoy);
  const ficha = await cargarFicha(wa, hoy);
  const frase = await armarFrase(texto, hoy, decision, ficha);
  const propuesta = ficha.propuesta;
  const pedida = clasePedida(texto);
  if (frase.citaId && propuesta) {
    const misma = ficha.aviso?.tipo === propuesta.tipo;
    await cerrarPropuesta(propuesta.id, misma ? "confirmada" : "vencida", misma ? frase.citaId : undefined);
  } else if (decision.intencion === "rechaza" && propuesta) {
    await cerrarPropuesta(propuesta.id, "rechazada");
  } else if (frase.cerrarComoHecho && propuesta && (!pedida || pedida === claseDeTipo(propuesta.tipo))) {
    await cerrarPropuesta(propuesta.id, "vencida");
  } else if (propuesta && propuesta.fecha < hoy && !frase.citaId) {
    await cerrarPropuesta(propuesta.id, "vencida");
  }
  await responder(wa, frase.texto);
}

async function armarFrase(
  texto: string,
  hoy: string,
  decision: Decision,
  ficha: FichaTaller,
): Promise<{ texto: string; citaId: string | null; cerrarComoHecho: boolean }> {
  const aviso = ficha.aviso;
  const clase = clasePedida(texto);
  const claseAviso = aviso ? claseDeTipo(aviso.tipo) : null;
  const mismoServicio = decision.intencion === "ya_hecho" && (!clase || clase === claseAviso);
  const hecho = decision.intencion === "ya_hecho" ? buscarHecho(texto, ficha.hechos, hoy) : null;
  let plan = planDeAccion(decision, aviso ? { fecha: aviso.fecha, pasada: aviso.pasada } : null, hoy);
  if (!aviso?.vehiculoId) plan = { escribir: false, fecha: null };

  let fechaAgenda = plan.fecha;
  let festivo: string | null = null;
  if (plan.escribir && plan.fecha) {
    festivo = feriadoNacional(plan.fecha);
    fechaAgenda = fechaAbiertaTaller(plan.fecha);
    if (fechaAgenda < hoy) plan = { escribir: false, fecha: null };
  }

  let citaId: string | null = null;
  let agendo = false;
  if (plan.escribir && fechaAgenda && aviso) {
    const escrita = await escribirCita(aviso, fechaAgenda, decision);
    citaId = escrita.id;
    agendo = escrita.ok;
    if (!escrita.ok) fechaAgenda = null;
  }

  const ctx: ContextoFrase = {
    decision,
    servicio: aviso ? etiquetaTipoCita(aviso.tipo) : null,
    tipo: aviso?.tipo ?? null,
    hora: decision.hora ?? aviso?.hora ?? null,
    sede: aviso?.sede ? etiquetaSedeTaller(aviso.sede) : ficha.sede ? etiquetaSedeTaller(ficha.sede) : null,
    avisoFecha: aviso?.fecha ?? null,
    avisoPasada: aviso?.pasada ?? false,
    agendo,
    fechaAgenda: agendo ? fechaAgenda : null,
    festivo: agendo ? festivo : null,
    hecho,
    mismoServicio,
    preguntaTipo: decision.intencion === "pregunta" ? tipoDeClase(clase) : null,
  };
  if (ctx.sede === "Sin sede") ctx.sede = null;
  const borrador = redactar(ctx);
  const prohibida = fechaProhibida(ficha, hoy, agendo ? fechaAgenda : null);
  const salida = await hablarTaller({
    borrador,
    ficha: ficha.texto,
    agendo,
    fechaAgenda: agendo ? fechaAgenda : null,
    fechaProhibida: prohibida,
  });
  return { texto: salida, citaId: agendo ? citaId : null, cerrarComoHecho: mismoServicio && !agendo };
}

function fechaProhibida(ficha: FichaTaller, hoy: string, fechaAgenda: string | null): string | null {
  const fechas = [ficha.aviso?.pasada ? ficha.aviso.fecha : null, ficha.propuesta && ficha.propuesta.fecha < hoy ? ficha.propuesta.fecha : null];
  const pasada = fechas.find((f) => f && f !== fechaAgenda);
  return pasada ? fechaConDia(pasada).replace(/^[^ ]+ /, "") : null;
}

async function escribirCita(
  aviso: NonNullable<FichaTaller["aviso"]>,
  fecha: string,
  decision: Decision,
): Promise<{ ok: boolean; id: string | null }> {
  const sb = createServerSupabase();
  const hora = decision.hora ?? aviso.hora;
  const { data: ya } = await sb
    .from("citas_taller")
    .select("id")
    .eq("vehiculo_id", aviso.vehiculoId)
    .eq("tipo", aviso.tipo)
    .eq("fecha", fecha)
    .in("estado", ["programada", "llego", "hecha"])
    .limit(1)
    .maybeSingle();
  const previa = (ya as { id: string } | null)?.id ?? null;
  if (previa) return { ok: true, id: previa };

  const { data: abierta } = await sb
    .from("citas_taller")
    .select("id, estado")
    .eq("vehiculo_id", aviso.vehiculoId)
    .eq("tipo", aviso.tipo)
    .in("estado", ["programada", "llego"])
    .order("fecha", { ascending: true })
    .limit(1)
    .maybeSingle();
  const abiertaId = (abierta as { id: string; estado: string } | null)?.id ?? null;
  if (abiertaId) {
    if ((abierta as { estado: string }).estado === "programada") {
      await sb
        .from("citas_taller")
        .update({
          fecha,
          hora_texto: hora,
          updated_at: new Date().toISOString(),
        })
        .eq("id", abiertaId);
    }
    return { ok: true, id: abiertaId };
  }

  const creada = await crearCitaTaller({
    vehiculoId: aviso.vehiculoId,
    clienteId: aviso.clienteId,
    tipo: aviso.tipo,
    fecha,
    horaTexto: hora,
    sucursal: aviso.sede,
    trabajo: aviso.trabajo,
    montoCliente: aviso.monto,
    comentario: "Confirmada por WhatsApp.",
  });
  if (!creada.ok) {
    console.error("[taller] crear", creada.msg);
    return { ok: false, id: null };
  }
  return { ok: true, id: creada.id };
}
