import type { NextRequest } from "next/server";
import crypto from "node:crypto";
import { sendText, downloadMedia } from "@/lib/whatsapp/client";
import { leerComprobantes, type Comprobante } from "@/lib/ai/comprobante";
import {
  obtenerConversacion,
  registrarMensaje,
  procesarPagoComprobante,
  subirComprobante,
  subirAudioChat,
  reclamarMensajeEntrante,
  completarMensaje,
  idImagenPorRetomar,
  mediaDeMensaje,
  bajarArchivoComprobante,
  tomarLecturaImagen,
  cerrarLecturaImagen,
  soltarLecturaImagen,
  historialReciente,
  marcarEscalada,
  marcarNecesitaHumano,
  marcarPendienteDeRespuesta,
  notasRecientes,
  hayImagenEntranteReciente,
  llegoEntranteDespues,
  llegoImagenDespues,
  resumenContrato,
  anexarCarroAComprobantePendiente,
  type Conversacion,
} from "@/lib/cartera/pipeline";
import { responderAgente } from "@/lib/ai/agente";
import { MENSAJE_FALLA_AGENTE, MOTIVO_FALLA_AGENTE, NOTA_FALLA_AGENTE } from "@/lib/ai/identidad";
import { exClienteSinContratoActivo, marcarChatExCliente } from "@/lib/cartera/ex-clientes-cobro";
import { hablaDeChoque, reportarChoqueDesdeChat } from "@/lib/seguros/datos";
import { responderComercial } from "@/lib/ai/agente-comercial";
import { textoConArchivo } from "@/lib/comercial/archivo";
import { esClicDeAnuncio, esSaludoDeClienteNuevo, MENSAJE_BIENVENIDA, sinBienvenidaRepetida } from "@/lib/comercial/bienvenida";
import {
  clienteSeRetira,
  conRespuestaDeAbono,
  lugarFueraDeZona,
  MENSAJE_ASESOR,
  mensajeNaturalLucia,
  mensajeSiFallaLucia,
  mensajeSiSeRepite,
} from "@/lib/comercial/voz";
import { entradaYaAtendida, historialConEntradaAlFinal, ultimaEntrada } from "@/lib/comercial/turno";
import {
  ajustarMensajeDeCita,
  afirmaCitaAgendada,
  clienteHablaDeOtraCosa,
  convieneEsperarOtroMensaje,
  clienteCorrigeLaCita,
  corregirFechaEnTexto,
  esSaludoCorto,
  fechaCitaCoherente,
  fechaDichaPorElCliente,
  historialDelTramo,
  mensajeSaludoConCita,
  mensajeSiCitaNoQuedo,
  pedidoDesdeChat,
  preguntaPorElDiaDeLaCita,
  repiteCitaPorDuda,
  textoDeLaCitaAbierta,
} from "@/lib/comercial/cita-pedido";
import { esDocumentoRequisito, guardarFotoComercial } from "@/lib/comercial/documento";
import { textoInventario } from "@/lib/comercial/inventario";
import { notaPanapass } from "@/lib/comercial/panapass-consulta";
import { sedeDesdeTexto, sedePorId, textoSedes, validarHorario } from "@/lib/comercial/sedes";
import { aplicarPedidoCita, citaAbierta } from "@/lib/comercial/citas";
import { enviarVideoSede, pideUbicacion, sedesParaVideo } from "@/lib/comercial/video-sede";
import { mandarVideosRicky } from "@/lib/comercial/videos-ricky";
import {
  atajoBotonRetomar,
  esSolicitudNoContacto,
  lecturaLeadConReglas,
  MOTIVO_PIDIO_ASESOR,
  nombreDeWhatsApp,
  pideAsesorHumano,
  textoAtajoRetomar,
  textosDelCliente,
} from "@/lib/comercial/lead";
import { fechaConDia, hoyPanama, horaPanama, fueraHorarioOperativo, sumarDias } from "@/lib/cartera/fecha";
import { textoJornadaHoy } from "@/lib/comercial/feriados";
import {
  cerrarLeadSinContacto,
  guardarAnalisisComercial,
  entradaFueSuperada,
  reclamarTurnoConAtendido,
  reclamarTurnoLucia,
  salidaRecienteIgual,
  soltarTurnoLucia,
  historialParaLucia,
  hiloComercial,
  luciaPuedeResponder,
  reabrirSiArchivadoPorSilencio,
  reiniciarCadenciaSeguimiento,
  textoEstadoLead,
  marcarEscaladaComercial,
  cancelarSeguimientosComercial,
  programarSiguienteSeguimiento,
  guardarBorradorComercial,
  registrarEntradaComercial,
  registrarEntregasComercial,
  registrarSalidaComercial,
} from "@/lib/comercial/chats";
import { idMensajeEnviado } from "@/lib/comercial/entrega";
import { decisionPiloto } from "@/lib/comercial/piloto";
import { revisarRespuesta, montosDelTexto } from "@/lib/ai/guard";
import { responderExCliente } from "@/lib/ai/agente-excliente";
import { respuestaSalidaEstricta } from "@/lib/cartera/salidas-interior";
import { consultarPagoMencionado, corregirRespuestaPago } from "@/lib/cartera/consulta-pago";
import { destinarCharla } from "@/lib/ai/filtro-charla";
import { transcribirAudio } from "@/lib/ai/transcribir";
import { FRASE_PEDIR_CONFIRMACION } from "@/lib/cartera/comprobante-validacion";
import { envioPausadoConversacion } from "@/lib/cartera/envio-pausa";

type Conv = Conversacion;

/** Pie de atención fuera de 8:00 a.m. – 7:00 p.m. (validación queda para Claudia). */
function pieFueraHorarioCartera(): string | null {
  if (!fueraHorarioOperativo()) return null;
  return "Nuestro horario de atención es de 8:00 a.m. a 7:00 p.m. Cuando Claudia empiece su día valida su pago y le confirma.";
}

function conPieHorario(base: string): string {
  const pie = pieFueraHorarioCartera();
  return pie ? `${base} ${pie}` : base;
}

export const runtime = "nodejs";
// La foto se guarda en los primeros segundos, dentro de este tope.
// Si la lectura se corta, Meta reintenta y se retoma la misma foto.
export const maxDuration = 120;

/** La foto todavía la está leyendo otra ejecución. Meta tiene que volver a llamar. */
class ComprobanteEnProceso extends Error {
  constructor() {
    super("COMPROBANTE_EN_PROCESO");
    this.name = "ComprobanteEnProceso";
  }
}

// Número del agente COMERCIAL (Lucía). Los mensajes que entren a este
// phone_number_id se atienden con ventas, no con cobranza (Claudia).
// Si no está seteado (ej. local sin la env), todo va a cartera como siempre.
const PHONE_ID_COMERCIAL = process.env.WHATSAPP_COMERCIAL_PHONE_NUMBER_ID;
// Número de mantenimiento (revisiones / kit). No abre chat de cobro ni de Lucía.
const PHONE_ID_MANTENIMIENTO = process.env.WHATSAPP_MANTENIMIENTO_PHONE_NUMBER_ID;

// ---------------------------------------------------------------------------
// GET — verificación del webhook (handshake de Meta).
// Meta llama con hub.mode, hub.verify_token y hub.challenge.
// ---------------------------------------------------------------------------
export function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");

  if (mode === "subscribe" && token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) {
    return new Response(challenge ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

// ---------------------------------------------------------------------------
// POST — recepción de eventos (mensajes entrantes).
// Verifica la firma HMAC con el App Secret, luego procesa.
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest) {
  const raw = await req.text();

  if (!verificarFirma(raw, req.headers.get("x-hub-signature-256"))) {
    return new Response("Invalid signature", { status: 401 });
  }

  let payload: WebhookPayload;
  try {
    payload = JSON.parse(raw) as WebhookPayload;
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }

  // 200 cuando el evento quedó resuelto. 503 solo si una foto sigue en lectura:
  // Meta vuelve a llamar y se retoma, sin duplicar el pago.
  try {
    await procesar(payload);
  } catch (e) {
    if (e instanceof ComprobanteEnProceso) {
      return new Response("retry", { status: 503 });
    }
    console.error("[whatsapp/webhook] error procesando:", e);
  }

  return new Response("EVENT_RECEIVED", { status: 200 });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function verificarFirma(raw: string, signature: string | null): boolean {
  const secret = process.env.META_APP_SECRET;
  if (!secret) {
    // Sin secret, cualquiera puede inyectar mensajes falsos y manejar al
    // agente. En dev se deja pasar; en producción se cierra.
    if (process.env.NODE_ENV === "production") {
      console.error("[whatsapp/webhook] falta META_APP_SECRET: se rechaza el evento.");
      return false;
    }
    return true;
  }
  if (!signature) return false;
  const expected =
    "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function procesar(payload: WebhookPayload) {
  const value = payload?.entry?.[0]?.changes?.[0]?.value;
  const phoneIdEntrante = value?.metadata?.phone_number_id;
  const esComercial = !!PHONE_ID_COMERCIAL && phoneIdEntrante === PHONE_ID_COMERCIAL;
  const esMantenimiento =
    !!PHONE_ID_MANTENIMIENTO && phoneIdEntrante?.trim() === PHONE_ID_MANTENIMIENTO.trim();
  if (esComercial && Array.isArray(value?.statuses)) {
    await registrarEntregasComercial(value.statuses);
  }
  if (esMantenimiento && Array.isArray(value?.statuses)) {
    const { registrarEntregasMantenimiento } = await import("@/lib/operaciones/chats");
    await registrarEntregasMantenimiento(value.statuses);
  }
  const messages = value?.messages;
  if (!Array.isArray(messages)) return;

  // Mantenimiento: bandeja propia (Operaciones). No pasa a Claudia ni a Lucía.
  if (esMantenimiento) {
    const { guardarMensajeMantenimiento } = await import("@/lib/operaciones/chats");
    const perfilesMant = new Map(
      (value?.contacts ?? []).map((c) => [String(c.wa_id ?? ""), c.profile?.name ?? ""]),
    );
    await Promise.all(
      messages.map(async (msg) => {
        if (!msg.from) return;
        const tipoEntrada = msg.type === "audio" ? "audio" : msg.type === "image" ? "image" : "text";
        const texto =
          msg.text?.body ??
          msg.button?.text ??
          msg.interactive?.button_reply?.title ??
          msg.interactive?.list_reply?.title ??
          msg.image?.caption ??
          (tipoEntrada === "audio" ? "🎤 Nota de voz" : tipoEntrada === "image" ? "📷 Foto" : null);
        try {
          const guardado = await guardarMensajeMantenimiento({
            waNumero: msg.from,
            texto,
            direccion: "in",
            tipo: tipoEntrada,
            waMessageId: msg.id ?? null,
            nombrePerfil: perfilesMant.get(msg.from) || null,
          });
          if (guardado?.mensajeId && tipoEntrada !== "text") {
            const mediaId = msg.audio?.id ?? msg.image?.id;
            if (mediaId) {
              try {
                const bytes = await downloadMedia(mediaId);
                const mime = msg.audio?.mime_type ?? msg.image?.mime_type ?? "";
                const path = tipoEntrada === "audio"
                  ? await subirAudioChat(guardado.conversacionId, bytes, mime || "audio/ogg")
                  : await subirComprobante(bytes, mime || "image/jpeg");
                const { adjuntarMediaMantenimiento } = await import("@/lib/operaciones/chats");
                await adjuntarMediaMantenimiento(guardado.mensajeId, tipoEntrada, path);
              } catch (mediaErr) {
                console.error("[whatsapp/webhook] media mantenimiento", mediaErr);
              }
            }
          }
          if (texto && !texto.startsWith("[") && !texto.startsWith("🎤") && !texto.startsWith("📷")) {
            const { atenderRespuestaCita } = await import("@/lib/operaciones/confirmar-cita");
            await atenderRespuestaCita({ waNumero: msg.from, texto });
          }
        } catch (e) {
          console.error("[whatsapp/webhook] mantenimiento:", e);
        }
      }),
    );
    return;
  }

  const perfiles = new Map(
    (value?.contacts ?? []).map((c) => [String(c.wa_id ?? ""), c.profile?.name ?? ""]),
  );

  if (esComercial) {
    await Promise.all(
      messages.map(async (msg) => {
        if (!msg.from) return;
        msg.nombrePerfil = perfiles.get(msg.from) || null;
        try {
          await manejarMensajeComercial(msg);
        } catch (e) {
          console.error("[whatsapp/webhook] error en mensaje:", e);
        }
      }),
    );
    return;
  }

  for (const msg of messages) {
    if (!msg.from) continue;
    try {
      await manejarMensaje(msg);
    } catch (e) {
      if (e instanceof ComprobanteEnProceso) throw e;
      console.error("[whatsapp/webhook] error en mensaje:", e);
    }
  }
}

// Agente COMERCIAL (Lucía). El mensaje entra al número de ventas y se guarda
// en conversaciones_comercial. No abre un hilo en la bandeja de cobranza.
async function manejarMensajeComercial(msg: WhatsAppMessage) {
  const boton = textoDeBoton(msg);
  if (boton) {
    await atenderTextoComercial(msg, boton);
    return;
  }
  const tipo = tipoMensaje(msg);

  if (tipo === "audio") {
    const dicho = await textoDeAudioComercial(msg);
    if (!dicho) return;
    await atenderTextoComercial(msg, dicho);
    return;
  }
  if (tipo === "image") {
    await atenderFotoComercial(msg);
    return;
  }
  if (tipo === "ack") return;
  if (tipo !== "text") {
    await avisarMedioComercial(
      msg,
      "Mándemelo por escrito y le cuento. ¿Qué carro está buscando?",
      null,
      etiquetaDeMedio(msg.type),
    );
    return;
  }

  const texto = msg.text?.body ?? "";
  if (!texto.trim()) return;
  await atenderTextoComercial(msg, texto.trim());
}

async function atenderTextoComercial(msg: WhatsAppMessage, texto: string, nota?: string) {
  const from = msg.from as string;
  const campana = datosCampana(msg);
  const anuncio = campana.anuncio;
  const guardado = await registrarEntradaComercial({
    waNumero: from,
    texto: texto.trim(),
    waMessageId: msg.id ?? null,
    anuncio,
    campanaId: campana.campanaId,
    ctwaClid: campana.ctwaClid,
    campanaUrl: campana.campanaUrl,
    nombre: nombreDeWhatsApp(msg.nombrePerfil),
  });
  if (guardado.repetido) return;
  if (guardado.error) console.error("[whatsapp/webhook] chat comercial:", guardado.error);
  if (guardado.conversacionId && !(await retomarCadencia(guardado.conversacionId))) return;
  const decision = decisionPiloto(from);
  if (!decision.responde) return;
  const atajo = atajoBotonRetomar(texto);
  if (!atajo && convieneEsperarOtroMensaje(texto)) {
    await new Promise((resolver) => setTimeout(resolver, 2000));
    if (guardado.conversacionId && (await entradaFueSuperada(guardado.conversacionId, msg.id ?? null))) {
      return;
    }
  }
  if (atajo) {
    if (!(guardado.conversacionId && (await entradaFueSuperada(guardado.conversacionId, msg.id ?? null)))) {
      await responderAtajoComercial({
        from,
        conversacionId: guardado.conversacionId,
        atajo,
        texto,
        envia: decision.envia,
        marca: msg.id ?? "",
      });
    }
    return;
  }

  let yaSalio = false;
  let modeloIntentado = false;
  let salidaLista: string | null = null;
  let turnoMio = false;
  let atendidoAntes: string | null = null;
  let atendido: string | null = null;
  const marca = msg.id ?? "";
  try {
    if (guardado.conversacionId && marca) {
      let reclamo = await reclamarTurnoConAtendido(guardado.conversacionId, marca);
      for (let espera = 0; reclamo.turno === "ocupado" && espera < 90; espera++) {
        await new Promise((resolver) => setTimeout(resolver, 1000));
        reclamo = await reclamarTurnoConAtendido(guardado.conversacionId, marca);
      }
      if (reclamo.turno === "mio") turnoMio = true;
      if (reclamo.turno === "ocupado") return;
      atendidoAntes = reclamo.atendido;
      atendido = atendidoAntes;
    }
  try {
    for (let vuelta = 0; vuelta < 3; vuelta++) {
    const leido = guardado.conversacionId
      ? await historialParaLucia(guardado.conversacionId)
      : [{ direccion: "in" as const, texto: texto.trim() }];
    if (vuelta === 0 && marca && entradaYaAtendida(leido, marca, atendidoAntes)) return;
    const cubre = ultimaEntrada(leido);
    const historial = marca ? historialConEntradaAlFinal(leido, marca, atendidoAntes) : leido;
    const entradas = historial.filter((m) => m.direccion === "in");
    const ultimo = entradas[entradas.length - 1]?.texto?.trim() || texto;
    const anterior = entradas.length >= 2 ? entradas[entradas.length - 2].texto : null;
    const hayMas = Boolean(
      guardado.conversacionId && (await entradaFueSuperada(guardado.conversacionId, msg.id ?? null)),
    );
    const cierra = !hayMas || vuelta === 2;
    if (!cierra) continue;
    atendido = cubre ?? atendidoAntes;
    if (pideAsesorHumano(ultimo)) {
      if (guardado.conversacionId) {
        await marcarEscaladaComercial(guardado.conversacionId, MOTIVO_PIDIO_ASESOR);
        await cancelarSeguimientosComercial(guardado.conversacionId, MOTIVO_PIDIO_ASESOR);
      }
      if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, MENSAJE_ASESOR))) {
        await mandarVideosRicky(from, guardado.conversacionId, ultimo, PHONE_ID_COMERCIAL, decision.envia);
        return;
      }
      await entregarRespuestaComercial(from, guardado.conversacionId, MENSAJE_ASESOR, decision.envia, ultimo);
      return;
    }
    if (esSaludoDeClienteNuevo(historial)) {
      if (guardado.conversacionId) {
        await guardarAnalisisComercial({
          conversacionId: guardado.conversacionId,
          temperatura: "tibio",
          score: 45,
          motivo: "Cliente nuevo: solo saludó.",
          resumen: "Llegó el saludo. Se dejó la bienvenida con la oferta vigente.",
          proximaAccion: "Esperar si pide requisitos o cita.",
        });
      }
      if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, MENSAJE_BIENVENIDA))) {
        await mandarVideosRicky(from, guardado.conversacionId, ultimo, PHONE_ID_COMERCIAL, decision.envia);
        return;
      }
      await entregarRespuestaComercial(from, guardado.conversacionId, MENSAJE_BIENVENIDA, decision.envia, ultimo);
      if (decision.envia && guardado.conversacionId) {
        await programarSiguienteSeguimiento(guardado.conversacionId, "tibio");
      }
      return;
    }
    const citaPrevia = guardado.conversacionId
      ? await citaAbierta(guardado.conversacionId).catch(() => null)
      : null;
    if (citaPrevia && esSaludoCorto(ultimo)) {
      const saludo = mensajeSaludoConCita({
        fecha: citaPrevia.fecha,
        hora: citaPrevia.hora,
        sede: citaPrevia.sede,
        hoy: hoyPanama(),
        ahora: horaPanama(),
      });
      if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, saludo))) {
        await mandarVideosRicky(from, guardado.conversacionId, ultimo, PHONE_ID_COMERCIAL, decision.envia);
        return;
      }
      await entregarRespuestaComercial(from, guardado.conversacionId, saludo, decision.envia, ultimo);
      return;
    }
    if (citaPrevia && clienteCorrigeLaCita(ultimo)) {
      const fechaDicha = fechaDichaPorElCliente(
        historialDelTramo(historial).filter((m) => m.direccion === "in").map((m) => m.texto),
        hoyPanama(),
      );
      const rechazoSinDia = /no era|no es enero|no para enero|nopara enero|no seria|no es hoy|no es ese dia|no es el \d{1,2}|enero no|no \d{1,2} de enero/.test(
        ultimo.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
      );
      if (!fechaDicha || (fechaDicha === citaPrevia.fecha && rechazoSinDia)) {
        const pideDia = "Esa fecha no quedó. ¿Qué día le queda mejor para la visita?";
        if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, pideDia))) {
          await mandarVideosRicky(from, guardado.conversacionId, ultimo, PHONE_ID_COMERCIAL, decision.envia);
          return;
        }
        await entregarRespuestaComercial(from, guardado.conversacionId, pideDia, decision.envia, ultimo);
        return;
      }
    }
    if (
      citaPrevia
      && !clienteCorrigeLaCita(ultimo)
      && (preguntaPorElDiaDeLaCita(ultimo) || repiteCitaPorDuda(ultimo, anterior))
    ) {
      if (
        vuelta < 2 &&
        guardado.conversacionId &&
        (await entradaFueSuperada(guardado.conversacionId, msg.id ?? null))
      ) {
        continue;
      }
      const tarjeta = textoDeLaCitaAbierta({
        nombre: citaPrevia.nombre,
        fecha: citaPrevia.fecha,
        hora: citaPrevia.hora,
        sede: citaPrevia.sede,
        hoy: hoyPanama(),
      });
      if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, tarjeta))) {
        await mandarVideosRicky(from, guardado.conversacionId, ultimo, PHONE_ID_COMERCIAL, decision.envia);
        return;
      }
      await entregarRespuestaComercial(from, guardado.conversacionId, tarjeta, decision.envia, ultimo);
      return;
    }
    const hayHistorial = historial.some((m) => m.direccion === "out");
    const base = await contextoParaLucia(guardado.conversacionId, msg, texto);
    const extraClic = esClicDeAnuncio(ultimo) && hayHistorial
      ? "El último mensaje es el BOTÓN DEL ANUNCIO de Meta. NO es una pregunta nueva. NO mandes la bienvenida ni la política. Sigue el último tema del historial. Si ya hay cita, no la vuelvas a pedir."
      : "";
    const contexto = [base, nota, extraClic].filter(Boolean).join("\n");
    modeloIntentado = true;
    const r = await responderComercial({
      historial: historial.length > 0 ? historial : [{ direccion: "in", texto: texto.trim() }],
      contexto,
    });
    const dichos = textosDelCliente(historial);
    const lectura = lecturaLeadConReglas(dichos, {
      temperatura: r.lead.temperatura,
      score: r.lead.score,
      motivo: r.lead.motivo,
    });
    const optOut = esSolicitudNoContacto(dichos);
    if (guardado.conversacionId) {
      await guardarAnalisisComercial({
        conversacionId: guardado.conversacionId,
        temperatura: lectura.temperatura,
        score: lectura.score,
        motivo: lectura.motivo,
        resumen: r.lead.resumen,
        interes: r.lead.interes,
        lugar: r.lead.lugar,
        proximaAccion: r.lead.proxima_accion,
      });
    }
    const voz = {
      hayCita: Boolean(citaPrevia),
      hayHistorial,
      citaFecha: citaPrevia?.fecha ?? null,
      citaHora: citaPrevia?.hora ?? null,
      citaSede: citaPrevia?.sede ?? null,
      hoy: hoyPanama(),
      ahora: horaPanama(),
    };
    let salida = sinBienvenidaRepetida(
      ajustarMensajeDeCita(mensajeNaturalLucia(r.mensaje, ultimo, voz), {
        hoy: hoyPanama(),
        fechaCita: citaPrevia?.fecha ?? null,
        cliente: ultimo,
      }),
      historial,
    );
    if (!decision.envia) {
      if (guardado.conversacionId) {
        await guardarBorradorComercial(guardado.conversacionId, salida);
        if (r.pasar_a_humano) await marcarEscaladaComercial(guardado.conversacionId, r.motivo);
        if (optOut) await cerrarLeadSinContacto(guardado.conversacionId);
      }
      return;
    }
    if (
      vuelta < 2 &&
      guardado.conversacionId &&
      (await entradaFueSuperada(guardado.conversacionId, msg.id ?? null))
    ) {
      continue;
    }
    const tramo = historialDelTramo(historial);
    const textosCliente = tramo.filter((m) => m.direccion === "in").map((m) => m.texto);
    const textosTodos = tramo.map((m) => m.texto);
    salida = corregirFechaEnTexto(salida, hoyPanama(), textosCliente);
    let agendo = false;
    const guardarCita = async (pedido: NonNullable<typeof r.cita>) => {
      if (!guardado.conversacionId) return;
      const hilo = await hiloComercial(guardado.conversacionId);
      const aplicada = await aplicarPedidoCita({
        conversacionId: guardado.conversacionId,
        waNumero: from,
        pedido,
        anuncio: anuncio ?? hilo.chat?.anuncio ?? null,
        campanaId: campana.campanaId ?? hilo.chat?.campanaId ?? null,
        textoCliente: ultimo,
        textosCliente,
        textosTodos,
        historial,
      });
      if (aplicada.agendo) {
        agendo = true;
        if (aplicada.mensaje) salida = aplicada.mensaje;
      } else if (aplicada.mensaje && !clienteHablaDeOtraCosa(ultimo)) {
        salida = aplicada.mensaje;
      }
    };
    if (guardado.conversacionId && r.cita && r.cita.accion !== "ninguna") {
      await guardarCita(r.cita);
    }
    if (guardado.conversacionId && citaPrevia && !agendo) {
      const fechaDicha = fechaDichaPorElCliente(textosCliente, hoyPanama());
      const nombroOtroDia = Boolean(fechaDicha && fechaDicha !== citaPrevia.fecha);
      if (nombroOtroDia && (clienteCorrigeLaCita(ultimo) || fechaDichaPorElCliente([ultimo], hoyPanama()))) {
        await guardarCita({
          accion: "reagendar",
          nombre: citaPrevia.nombre,
          sede: citaPrevia.sede,
          fecha: fechaDicha,
          hora: citaPrevia.hora,
          lugar: citaPrevia.lugar,
          celular: citaPrevia.celular,
        });
      }
    }
    // El texto puede decir que la cita quedó aunque la ficha no la haya guardado.
    // Se arma con lo que ya dijo el chat. No se vuelve a llamar al modelo.
    if (guardado.conversacionId && !agendo && afirmaCitaAgendada(salida)) {
      const hilo = await hiloComercial(guardado.conversacionId);
      const delChat = pedidoDesdeChat({
        historial,
        hoy: hoyPanama(),
        nombre: hilo.chat?.nombre ?? null,
        lugar: hilo.chat?.lugar ?? null,
      });
      if (delChat) await guardarCita(delChat);
      const abiertaAhora = agendo ? true : await citaAbierta(guardado.conversacionId).catch(() => null);
      if (!abiertaAhora) salida = mensajeSiCitaNoQuedo();
    }
    if (!agendo && afirmaCitaAgendada(salida)) {
      const sede = sedeDesdeTexto(salida) ?? sedeDesdeTexto(textosTodos.join(" "));
      const hora = salida.match(/\b(\d{1,2}):(\d{2})\b/);
      const fecha = fechaCitaCoherente({
        fecha: null,
        textosCliente,
        textosTodos,
        hoy: hoyPanama(),
      });
      if (sede && hora && fecha) {
        const fuera = validarHorario(sede, fecha, `${hora[1].padStart(2, "0")}:${hora[2]}`);
        if (fuera) salida = fuera;
      }
    }
    salida = conRespuestaDeAbono(salida, ultimo, agendo);
    if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, salida))) {
      const otra = mensajeSiSeRepite({
        hayCita: Boolean(citaPrevia) || agendo,
        sede: citaPrevia?.sede ?? sedeDesdeTexto(ultimo),
        cliente: ultimo,
      });
      if (!otra) return;
      salida = otra;
      if (await salidaRecienteIgual(guardado.conversacionId, salida)) return;
    }
    salidaLista = salida;
    const enviado = await enviarComercial(from, salida);
    if (enviado) yaSalio = true;
    else atendido = atendidoAntes;
    if (enviado) {
      await mandarVideosRicky(from, guardado.conversacionId, ultimo, PHONE_ID_COMERCIAL, decision.envia);
    }
    const pedidoVideo = pideUbicacion(ultimo) ? ultimo : texto;
    if (enviado && PHONE_ID_COMERCIAL && pideUbicacion(pedidoVideo)) {
      const cita = guardado.conversacionId ? await citaAbierta(guardado.conversacionId).catch(() => null) : null;
      for (const sede of sedesParaVideo(pedidoVideo, cita?.sede ?? null)) {
        try {
          await enviarVideoSede(from, sede, PHONE_ID_COMERCIAL, guardado.conversacionId);
        } catch (e) {
          console.error("[whatsapp/webhook] video sede:", e instanceof Error ? e.message : e);
        }
      }
    }
    if (guardado.conversacionId) {
      if (enviado) {
        await registrarSalidaComercial(guardado.conversacionId, salida, {
          waMessageId: enviado === "ok" ? null : enviado,
        });
      }
      if (r.pasar_a_humano) await marcarEscaladaComercial(guardado.conversacionId, r.motivo);
      if (optOut) await cerrarLeadSinContacto(guardado.conversacionId);
      const sinSeguimiento =
        clienteSeRetira(ultimo) ||
        lugarFueraDeZona(ultimo) ||
        /no tenemos cobertura/i.test(salida);
      if (sinSeguimiento) {
        await cancelarSeguimientosComercial(
          guardado.conversacionId,
          clienteSeRetira(ultimo) ? "El lead no quiso seguir." : "El lead quedó fuera de zona.",
        );
      } else if (
        enviado &&
        !optOut &&
        !r.pasar_a_humano &&
        !agendo
      ) {
        await programarSiguienteSeguimiento(guardado.conversacionId, lectura.temperatura);
      }
    }
    break;
    }
  } catch (e) {
    console.error("[whatsapp/webhook] agente comercial falló:", e);
    if (yaSalio) return;
    if (guardado.conversacionId && (await entradaFueSuperada(guardado.conversacionId, msg.id ?? null))) {
      atendido = atendidoAntes;
      return;
    }
    // Si Lucía ya armó la respuesta, se manda esa. No se vuelve a llamar al modelo.
    if (modeloIntentado) {
      if (salidaLista) {
        try {
          await entregarRespuestaComercial(from, guardado.conversacionId, salidaLista, decision.envia, texto);
          return;
        } catch (reintento) {
          console.error("[whatsapp/webhook] no se pudo mandar la respuesta ya armada:", reintento);
        }
      }
    } else try {
      const leido = guardado.conversacionId
        ? await historialParaLucia(guardado.conversacionId)
        : [{ direccion: "in" as const, texto: texto.trim() }];
      if (marca && entradaYaAtendida(leido, marca, atendidoAntes)) return;
      atendido = ultimaEntrada(leido) ?? atendidoAntes;
      const historial = marca ? historialConEntradaAlFinal(leido, marca, atendidoAntes) : leido;
      const contexto = await contextoParaLucia(guardado.conversacionId, msg, texto);
      modeloIntentado = true;
      const r = await responderComercial({
        historial: historial.length > 0 ? historial : [{ direccion: "in", texto: texto.trim() }],
        contexto,
      });
      let salida = sinBienvenidaRepetida(mensajeNaturalLucia(r.mensaje, texto, { hayHistorial: true }), historial);
      const tramo = historialDelTramo(historial);
      const textosCliente = tramo.filter((m) => m.direccion === "in").map((m) => m.texto);
      const textosTodos = tramo.map((m) => m.texto);
      salida = corregirFechaEnTexto(salida, hoyPanama(), textosCliente);
      let agendo = false;
      if (decision.envia && guardado.conversacionId && r.cita && r.cita.accion !== "ninguna") {
        const hilo = await hiloComercial(guardado.conversacionId);
        const aplicada = await aplicarPedidoCita({
          conversacionId: guardado.conversacionId,
          waNumero: from,
          pedido: r.cita,
          anuncio: hilo.chat?.anuncio ?? null,
          campanaId: hilo.chat?.campanaId ?? null,
          textoCliente: texto,
          textosCliente,
          textosTodos,
          historial,
        });
        if (aplicada.agendo) {
          agendo = true;
          if (aplicada.mensaje) salida = aplicada.mensaje;
        }
      }
      if (decision.envia && guardado.conversacionId && !agendo && afirmaCitaAgendada(salida)) {
        const delChat = pedidoDesdeChat({
          historial,
          hoy: hoyPanama(),
        });
        if (delChat) {
          const hilo = await hiloComercial(guardado.conversacionId);
          const aplicada = await aplicarPedidoCita({
            conversacionId: guardado.conversacionId,
            waNumero: from,
            pedido: delChat,
            anuncio: hilo.chat?.anuncio ?? null,
            campanaId: hilo.chat?.campanaId ?? null,
            textoCliente: texto,
            textosCliente,
            textosTodos,
            historial,
          });
          if (aplicada.agendo) {
            agendo = true;
            if (aplicada.mensaje) salida = aplicada.mensaje;
          }
        }
        const abiertaAhora = agendo ? true : await citaAbierta(guardado.conversacionId).catch(() => null);
        if (!abiertaAhora) salida = mensajeSiCitaNoQuedo();
      }
      salida = conRespuestaDeAbono(salida, texto, agendo);
      await entregarRespuestaComercial(
        from,
        guardado.conversacionId,
        salida,
        decision.envia,
        texto,
      );
      if (decision.envia && guardado.conversacionId && !agendo) {
        await programarSiguienteSeguimiento(guardado.conversacionId, "tibio");
      }
      return;
    } catch (reintento) {
      console.error("[whatsapp/webhook] reintento comercial falló:", reintento);
    }
    let fallo = mensajeSiFallaLucia(texto);
    if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, fallo))) {
      const citaFallo = guardado.conversacionId
        ? await citaAbierta(guardado.conversacionId).catch(() => null)
        : null;
      const otra = mensajeSiSeRepite({
        hayCita: Boolean(citaFallo),
        cliente: texto,
        sede: citaFallo?.sede ?? sedeDesdeTexto(texto),
      });
      if (!otra) return;
      fallo = otra;
      if (await salidaRecienteIgual(guardado.conversacionId, fallo)) return;
    }
    await entregarRespuestaComercial(from, guardado.conversacionId, fallo, decision.envia, texto);
    if (decision.envia && guardado.conversacionId) {
      await programarSiguienteSeguimiento(guardado.conversacionId, "tibio");
    }
  }
  } finally {
    if (turnoMio && guardado.conversacionId && marca) {
      await soltarTurnoLucia(guardado.conversacionId, marca, atendido);
    }
  }
}

async function retomarCadencia(conversacionId: string): Promise<boolean> {
  await reabrirSiArchivadoPorSilencio(conversacionId);
  if (!(await luciaPuedeResponder(conversacionId))) return false;
  await reiniciarCadenciaSeguimiento(conversacionId);
  return true;
}

async function textoDeAudioComercial(msg: WhatsAppMessage): Promise<string | null> {
  const mediaId = msg.audio?.id;
  if (!mediaId) {
    await avisarMedioComercial(msg, "Recibí su audio pero no pude abrirlo. ¿Me lo escribe?", null, "🎤 Nota de voz");
    return null;
  }
  try {
    const bytes = await downloadMedia(mediaId);
    const dicho = (await transcribirAudio(bytes, msg.audio?.mime_type))?.trim();
    if (!dicho) {
      await avisarMedioComercial(msg, "Lo escuché, pero no entendí bien el audio. ¿Me lo escribe?", null, "🎤 Nota de voz");
      return null;
    }
    return `🎤 ${dicho}`;
  } catch (e) {
    console.error("[whatsapp/webhook] audio comercial:", e instanceof Error ? e.message : e);
    await avisarMedioComercial(msg, "Lo escuché, pero no entendí bien el audio. ¿Me lo escribe?", null, "🎤 Nota de voz");
    return null;
  }
}

async function atenderFotoComercial(msg: WhatsAppMessage) {
  const image = msg.image;
  const mediaId = image?.id;
  if (!mediaId) {
    await avisarMedioComercial(msg, "No pude abrir esa foto. ¿Me la reenvía?");
    return;
  }
  let bytes: Buffer;
  try {
    bytes = await downloadMedia(mediaId);
  } catch (e) {
    console.error("[whatsapp/webhook] foto comercial:", e instanceof Error ? e.message : e);
    await avisarMedioComercial(msg, "No pude abrir esa foto. ¿Me la reenvía?");
    return;
  }
  const mime = image?.mime_type ?? "image/jpeg";
  const lectura = await esDocumentoRequisito(bytes, mime);
  let path: string | null = null;
  try {
    path = await guardarFotoComercial(bytes, mime);
  } catch (e) {
    console.error("[whatsapp/webhook] guardar foto comercial:", e instanceof Error ? e.message : e);
  }
  const caption = image?.caption?.trim();
  if (!lectura.esDocumento) {
    const visible = caption ? `📷 Foto. ${caption}` : "📷 Foto";
    await atenderTextoComercial(
      msg,
      textoConArchivo(visible, path),
      "El cliente mandó una foto de un carro o un anuncio. NO digas que no puedes verla. Si pregunta precio, da la letra de esa fila si nombra el modelo; si no, dile que en la visita se confirma. Nunca inventes un automático.",
    );
    return;
  }
  const que = lectura.que ? ` (${lectura.que})` : "";
  const visible = caption
    ? `📷 Documento para preaprobado${que}. ${caption}`
    : `📷 Documento para preaprobado${que}`;
  const guardado = await registrarEntradaComercial({
    waNumero: msg.from as string,
    texto: textoConArchivo(visible, path),
    waMessageId: msg.id ?? null,
    anuncio: datosCampana(msg).anuncio,
    campanaId: datosCampana(msg).campanaId,
    ctwaClid: datosCampana(msg).ctwaClid,
    campanaUrl: datosCampana(msg).campanaUrl,
    nombre: nombreDeWhatsApp(msg.nombrePerfil),
  });
  if (guardado.repetido) return;
  if (guardado.error) console.error("[whatsapp/webhook] documento comercial:", guardado.error);
  const sigue = guardado.conversacionId ? await retomarCadencia(guardado.conversacionId) : false;
  if (guardado.conversacionId) {
    await marcarEscaladaComercial(
      guardado.conversacionId,
      `Preaprobado: llegó un documento${que}. El equipo valida historial y récord.`,
    );
  }
  if (!sigue) return;
  const avisoDoc =
    "Recibí su documento. El equipo lo revisa para la preaprobación. Yo sigo aquí: si quiere, adelantamos la cita.";
  const marcaDoc = msg.id ?? "";
  let turnoDoc = false;
  try {
    if (guardado.conversacionId && marcaDoc) {
      const turno = await reclamarTurnoLucia(guardado.conversacionId, marcaDoc);
      if (turno === "ocupado") return;
      if (turno === "mio") turnoDoc = true;
    }
    if (guardado.conversacionId && (await salidaRecienteIgual(guardado.conversacionId, avisoDoc))) {
      return;
    }
    await avisarMedioComercial(msg, avisoDoc, guardado.conversacionId);
    if (guardado.conversacionId) {
      await cancelarSeguimientosComercial(guardado.conversacionId, "Llegó un documento. El equipo lo revisa.");
    }
  } finally {
    if (turnoDoc && guardado.conversacionId && marcaDoc) {
      await soltarTurnoLucia(guardado.conversacionId, marcaDoc);
    }
  }
}

async function avisarMedioComercial(
  msg: WhatsAppMessage,
  aviso: string,
  conversacionYaGuardada?: string | null,
  entrada?: string,
) {
  const from = msg.from as string;
  let conversacionId = conversacionYaGuardada ?? null;
  const registroNuevo = !conversacionYaGuardada;
  if (!conversacionId) {
    const campana = datosCampana(msg);
    const guardado = await registrarEntradaComercial({
      waNumero: from,
      texto: entrada?.trim() || "Mensaje",
      waMessageId: msg.id ?? null,
      anuncio: campana.anuncio,
      campanaId: campana.campanaId,
      ctwaClid: campana.ctwaClid,
      campanaUrl: campana.campanaUrl,
      nombre: nombreDeWhatsApp(msg.nombrePerfil),
    });
    if (guardado.repetido) return;
    conversacionId = guardado.conversacionId;
  }
  const decision = decisionPiloto(from);
  if (!conversacionId) return;
  if (registroNuevo && !(await retomarCadencia(conversacionId))) return;
  if (!decision.envia) {
    if (decision.responde) await guardarBorradorComercial(conversacionId, aviso);
    return;
  }
  if (await salidaRecienteIgual(conversacionId, aviso)) return;
  const enviado = await enviarComercial(from, aviso);
  if (enviado) {
    await registrarSalidaComercial(conversacionId, aviso, {
      waMessageId: enviado === "ok" ? null : enviado,
    });
    if (registroNuevo) await programarSiguienteSeguimiento(conversacionId, "tibio");
  }
}

function datosCampana(msg: WhatsAppMessage): {
  anuncio: string | null;
  campanaId: string | null;
  ctwaClid: string | null;
  campanaUrl: string | null;
} {
  const ref = msg.referral;
  return {
    anuncio: ref?.headline?.trim() || null,
    campanaId: ref?.source_id?.trim() || null,
    ctwaClid: ref?.ctwa_clid?.trim() || null,
    campanaUrl: ref?.source_url?.trim() || null,
  };
}

/** Inventario, sedes, campaña y cita abierta. Lucía no inventa lo que no está aquí. */
function proximosDiasCita(hoy: string): string {
  const lineas = ["PRÓXIMOS DÍAS (la fecha de la cita sale de aquí):"];
  for (let i = 0; i <= 45; i++) {
    const fecha = sumarDias(hoy, i);
    lineas.push(`- ${fechaConDia(fecha)} (${fecha})`);
  }
  return lineas.join("\n");
}

async function contextoParaLucia(conversacionId: string | null, msg: WhatsAppMessage, dicho = ""): Promise<string> {
  const campana = datosCampana(msg);
  const hoy = hoyPanama();
  const ahora = horaPanama();
  const partes = [
    `Hoy en Panamá: ${fechaConDia(hoy)} (${hoy}). Hora ${ahora}.`,
    proximosDiasCita(hoy),
    textoJornadaHoy(hoy) ?? "",
    textoSedes(hoy),
    await textoInventario(),
  ];
  const panapass = await notaPanapass(dicho || msg.text?.body || "", msg.from ?? null);
  if (panapass) partes.push(panapass);
  if (campana.anuncio || campana.campanaId) {
    partes.push(
      "LEAD DE CAMPAÑA DE META. Llegó tocando este anuncio.",
      campana.anuncio ? `Anuncio: "${campana.anuncio}"` : "",
      campana.campanaId ? `Id de la campaña: ${campana.campanaId}` : "",
      "Engánchalo con lo que vio, sin leerle el id.",
    );
  }
  if (conversacionId) {
    const estado = await textoEstadoLead(conversacionId);
    if (estado) partes.push(estado);
    const cita = await citaAbierta(conversacionId).catch(() => null);
    if (cita) {
      const cuando =
        cita.fecha === hoy
          ? `HOY, ${fechaConDia(cita.fecha)}. Di "hoy". Prohibido decir que es mañana.`
          : cita.fecha === sumarDias(hoy, 1)
            ? `MAÑANA, ${fechaConDia(cita.fecha)}.`
            : `el ${fechaConDia(cita.fecha)} (${cita.fecha}).`;
      const nombre = nombreDeWhatsApp(cita.nombre);
      partes.push(
        `CITA ABIERTA: ${cuando} Hora ${cita.hora}. Sede ${sedePorId(cita.sede)?.nombre ?? cita.sede}. Lugar ${cita.lugar ?? "sin decir"}. Confirmación ${cita.confirmacion}.`,
        nombre ? `Nombre para decirle: ${nombre}. Sin emojis ni símbolos.` : "No uses el apodo de WhatsApp.",
        "CITA YA AGENDADA. Prohibido preguntar «¿le agendo?» o pedir sede, día u hora otra vez. accion = ninguna salvo que pida cambiarla. Primera frase = lo que preguntó ahora.",
        cita.fecha === hoy && ahora >= cita.hora.slice(0, 5)
          ? "La hora de la cita de HOY ya pasó o está en curso. NO confirmes de nuevo ni leas la dirección. Pregunta cómo le fue o si quiere reagendar."
          : cita.fecha === hoy
            ? "La cita es HOY más tarde. Si solo saluda: «Lo esperamos a las X.» Sin dirección ni reconfirmación."
            : cita.fecha < hoy
              ? "La cita ya era de otro día. Pregunta si pudo ir o si quiere otra fecha. No reconfirmes."
              : "",
        "Esa visita sigue en esa sede. Si preguntan otra cosa, responde eso y no ofrezcas moverla.",
      );
    }
  }
  return partes.filter(Boolean).join("\n");
}

async function responderAtajoComercial(opts: {
  from: string;
  conversacionId: string | null;
  atajo: NonNullable<ReturnType<typeof atajoBotonRetomar>>;
  texto: string;
  envia: boolean;
  marca: string;
}): Promise<void> {
  const salida = textoAtajoRetomar(opts.atajo);
  let turnoMio = false;
  try {
    if (opts.conversacionId && opts.marca) {
      const turno = await reclamarTurnoLucia(opts.conversacionId, opts.marca);
      if (turno === "ocupado") return;
      if (turno === "mio") turnoMio = true;
    }
    if (opts.conversacionId && (await salidaRecienteIgual(opts.conversacionId, salida))) {
      await mandarVideosRicky(opts.from, opts.conversacionId, opts.texto, PHONE_ID_COMERCIAL, opts.envia);
      return;
    }
    await entregarRespuestaComercial(opts.from, opts.conversacionId, salida, opts.envia, opts.texto);
    if (!opts.conversacionId) return;
    if (opts.atajo === "no_contactar") {
      await cerrarLeadSinContacto(opts.conversacionId);
      return;
    }
    await guardarAnalisisComercial({
      conversacionId: opts.conversacionId,
      temperatura: opts.atajo === "agendar" ? "caliente" : "tibio",
      score: opts.atajo === "agendar" ? 80 : 45,
      motivo: opts.atajo === "agendar" ? "Pidió agendar desde la plantilla." : "Pidió ver carros desde la plantilla.",
      resumen: opts.atajo === "agendar" ? "Quiere cita. Falta sede o día." : "Pidió ver carros. Falta modelo y sede.",
      interes: null,
      lugar: null,
      proximaAccion: opts.atajo === "agendar" ? "Pedir sede y día." : "Confirmar carro y sede.",
    });
    await programarSiguienteSeguimiento(opts.conversacionId, opts.atajo === "agendar" ? "caliente" : "tibio");
  } finally {
    if (opts.conversacionId && turnoMio) await soltarTurnoLucia(opts.conversacionId, opts.marca);
  }
}

/** Manda un texto DESDE el número comercial (no el de cartera). */
async function enviarComercial(to: string, texto: string): Promise<string | null> {
  try {
    const json = await sendText(to, texto, PHONE_ID_COMERCIAL);
    return idMensajeEnviado(json) ?? "ok";
  } catch (e) {
    console.error("[whatsapp/webhook] sendText comercial falló:", e);
    return null;
  }
}

async function entregarRespuestaComercial(
  to: string,
  conversacionId: string | null,
  texto: string,
  envia: boolean,
  textoCliente?: string,
) {
  if (!envia) {
    if (conversacionId) await guardarBorradorComercial(conversacionId, texto);
    return;
  }
  const enviado = await enviarComercial(to, texto);
  if (enviado && conversacionId) {
    await registrarSalidaComercial(conversacionId, texto, {
      waMessageId: enviado === "ok" ? null : enviado,
    });
  }
  if (enviado && textoCliente) {
    await mandarVideosRicky(to, conversacionId, textoCliente, PHONE_ID_COMERCIAL, envia);
  }
}

// Responde y deja registrado el mensaje saliente en la conversación.
// Si el envío falla, deja el ERROR guardado en la conversación para diagnóstico.
async function responder(conversacionId: string, from: string, texto: string, pagoId?: string) {
  if (await envioPausadoConversacion(conversacionId)) return;
  try {
    await sendText(from, texto);
    await registrarMensaje({ conversacionId, direccion: "out", texto, pagoId: pagoId ?? null });
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    console.error("[whatsapp/webhook] sendText falló:", err);
    await registrarMensaje({
      conversacionId, direccion: "out", tipo: "system",
      texto: `⚠️ ENVÍO FALLÓ: ${err}`,
    });
    await marcarPendienteDeRespuesta(conversacionId, "No se pudo enviar la respuesta por WhatsApp.");
  }
}

/**
 * Se le prometió al cliente que alguien le escribe. Deja la conversación en
 * la cola de pendientes para que la promesa tenga dueño; sin esto el chat se
 * queda mudo y nadie se entera.
 */
async function responderYEscalar(
  conversacionId: string,
  from: string,
  texto: string,
  motivo: string,
) {
  await responder(conversacionId, from, texto);
  await marcarPendienteDeRespuesta(conversacionId, motivo);
}

async function manejarMensaje(msg: WhatsAppMessage) {
  const from = msg.from as string;
  const conv = await obtenerConversacion(from);

  const tipo = tipoMensaje(msg);
  const texto =
    tipo === "text" ? msg.text?.body ?? "" :
    tipo === "image" ? "📷 Comprobante" :
    tipo === "audio" ? "🎤 Nota de voz" :
    tipo === "ack" ? "👍" : `[${msg.type ?? "mensaje"}]`;

  // Candado de idempotencia: reclama el mensaje ANTES de trabajo pesado.
  // Si Meta reintenta, el segundo choca con el unique y sale sin reprocesar.
  let mensajeId = await reclamarMensajeEntrante({
    conversacionId: conv.id, waMessageId: msg.id,
    tipo: tipo === "image" ? "image" : tipo === "audio" ? "audio" : "text",
    texto,
  });
  if (!mensajeId && tipo === "image" && msg.id) {
    // La foto ya estaba anotada, pero se cortó antes de guardarla o de leerla.
    mensajeId = await idImagenPorRetomar(msg.id);
  }
  if (!mensajeId) return;

  // Si una persona del equipo tomó el chat, el agente no escribe.
  // La foto igual se guarda y se registra: si no, el comprobante desaparece.
  if (conv.modo === "humano" && tipo !== "image") {
    await marcarNecesitaHumano(conv.id);
    return;
  }

  if (tipo === "text") {
    const cuerpo = msg.text?.body ?? "";
    // Coalesce "foto + caption": si este texto suena a que anuncia un comprobante
    // ("aquí el pago", "envío comprobante"…), espera la ventana y, si en ella llegó
    // una imagen, no respondas — el lector de comprobante contesta por los dos.
    if (pareceCaptionDeAdjunto(cuerpo)) {
      await new Promise((r) => setTimeout(r, VENTANA_ADJUNTO_MS));
      if (await hayImagenEntranteReciente(conv.id, VENTANA_ADJUNTO_MS * 2)) return;
    }
    // Si acabamos de preguntar "¿de qué carro?" y responden G45 / 144, anotá el
    // carro en el comprobante pendiente (sigue en revisión; no se aplica solo).
    const anexado = await anexarCarroAComprobantePendiente(conv, cuerpo);
    if (anexado) {
      await responder(
        conv.id,
        from,
        conPieHorario(
          `Listo, anoté el carro ${anexado}. El comprobante quedó en revisión del equipo.`,
        ),
      );
      return;
    }
    if (await textoEnSilencio(conv.id, cuerpo)) return;
    if (await laFotoContestaEsteTexto(conv.id, cuerpo)) return;
    // Ráfaga: hola + foto + "ya pagué". Espera un silencio corto y, si llegó
    // algo más nuevo o una foto, este texto no contesta.
    await esperarRafaga();
    if (await llegoEntranteDespues(conv.id, mensajeId)) return;
    if (await laFotoContestaEsteTexto(conv.id, cuerpo)) return;
    await responderConAgente(conv, from, undefined, mensajeId);
  } else if (tipo === "image") {
    await procesarComprobante(conv, from, msg, mensajeId, conv.modo === "humano");
  } else if (tipo === "audio") {
    await procesarAudio(conv, from, msg, mensajeId);
  } else if (tipo === "ack") {
    // Sticker / reacción: mismo trato que un "ok". No se escala ni se gasta el modelo.
    return;
  } else {
    await responderYEscalar(
      conv.id,
      from,
      "Eso no me abre bien. ¿Me lo escribe o me manda foto?",
      `Mensaje de tipo "${msg.type ?? "desconocido"}" que el agente no puede leer.`,
    );
  }
}

// Ventana de gracia para juntar una foto con su textito (caption). 3–5s.
const VENTANA_ADJUNTO_MS = 4000;

// Silencio tras el cual se contesta una sola vez. Un minuto entero no cabe:
// el webhook se corta a los 60s y la respuesta se perdería.
const VENTANA_RAFAGA_MS = 20_000;

function esperarRafaga(): Promise<void> {
  return new Promise((r) => setTimeout(r, VENTANA_RAFAGA_MS));
}

/** La foto ya registró el pago. Contesta solo si no llegó otra foto después. */
async function fotoSigueSiendoLaQueContesta(
  conversacionId: string,
  mensajeId: string,
): Promise<boolean> {
  await esperarRafaga();
  return !(await llegoImagenDespues(conversacionId, mensajeId));
}

/** "ok", "gracias" y emoji no se contestan. "ok" a una pregunta del agente sí. */
async function textoEnSilencio(conversacionId: string, cuerpo: string): Promise<boolean> {
  const historial = await historialReciente(conversacionId, 6);
  const ultimoSaliente = [...historial].reverse().find((m) => m.direccion === "out")?.texto ?? null;
  return destinarCharla(cuerpo, ultimoSaliente).destinar === "silencio";
}

/** Hola / "ya pagué" junto a una foto: contesta la foto, no el texto. Una pregunta sí. */
async function laFotoContestaEsteTexto(conversacionId: string, cuerpo: string): Promise<boolean> {
  const t = cuerpo.trim();
  if (/[?¿]/.test(t) || t.length > 80) return false;
  return hayImagenEntranteReciente(conversacionId, VENTANA_RAFAGA_MS);
}

// Texto que suena a "te estoy mandando el comprobante" (el caption de una foto).
const ANUNCIA_ADJUNTO =
  /comprobante|transferenc|dep[óo]sit|adjunt|captura|pantallazo|voucher|recibo|(?:te|le)\s+(?:lo\s+)?(?:mand|env[íi]|paso|comparto)|env[íi]o|ah[íi]\s+(?:va|te|le|est)|aqu[íi]\s+(?:est|va|le|te|tien)|ya\s+pagu|hice\s+el\s+pago|acabo\s+de\s+pagar|mira/i;

/** ¿Este texto parece solo el caption de una foto que viene? (corto, sin pregunta). */
function pareceCaptionDeAdjunto(texto: string): boolean {
  const t = (texto ?? "").trim();
  if (t.length === 0 || t.length > 80) return false; // largo = conversación real
  if (/[?¿]/.test(t)) return false;                  // si pregunta algo, hay que responder
  return ANUNCIA_ADJUNTO.test(t);
}

function etiquetaDeMedio(tipo: string | undefined): string {
  if (tipo === "video") return "🎥 Video";
  if (tipo === "document") return "📄 Documento";
  if (tipo === "location") return "📍 Ubicación";
  if (tipo === "contacts") return "👤 Contacto";
  return "Mensaje";
}

function textoDeBoton(msg: WhatsAppMessage): string | null {
  if (msg.type === "button") {
    const t = msg.button?.text?.trim() || msg.button?.payload?.trim();
    return t || null;
  }
  if (msg.type === "interactive") {
    const t =
      msg.interactive?.button_reply?.title?.trim() ||
      msg.interactive?.list_reply?.title?.trim();
    return t || null;
  }
  return null;
}

function tipoMensaje(msg: WhatsAppMessage): "text" | "image" | "audio" | "ack" | "otro" {
  if (msg.type === "sticker" || msg.type === "reaction") return "ack";
  if (msg.type === "button" || msg.type === "interactive") return "otro";
  if (msg.type === "text" || msg.text?.body) return "text";
  if (msg.type === "image" || msg.image?.id) return "image";
  // Cloud API: notas de voz = type "audio". A veces llega voice/ptt.
  if (msg.type === "audio" || msg.type === "voice" || msg.type === "ptt" || msg.audio?.id) {
    return "audio";
  }
  return "otro";
}

// El agente conversa; si el caso lo amerita, escala a una persona del equipo.
async function responderConAgente(
  conv: Conv,
  from: string,
  extraTurno?: { direccion: "in" | "out"; texto: string },
  mensajeId?: string,
) {
  try {
    const ex = await exClienteSinContratoActivo(from);
    const historial = await historialReciente(conv.id, 10);
    if (extraTurno) {
      const last = historial[historial.length - 1];
      if (last?.direccion === "in" && /nota de voz/i.test(last.texto)) {
        last.texto = extraTurno.texto;
      } else {
        historial.push(extraTurno);
      }
    }

    const textoCliente =
      extraTurno?.texto ??
      [...historial].reverse().find((m) => m.direccion === "in")?.texto ??
      "";
    const ultimoSaliente =
      [...historial].reverse().find((m) => m.direccion === "out")?.texto ?? null;
    const dest = destinarCharla(textoCliente, ultimoSaliente);
    if (dest.destinar === "silencio") return;
    if (dest.destinar === "canned") {
      await responder(conv.id, from, dest.mensaje);
      return;
    }

    if (ex) {
      await marcarChatExCliente(conv.id, ex.carro);
      const mencionados = montosDelTexto(textoCliente);
      const contextoEx = mencionados.length
        ? `${ex.contexto}\nCifras que el cliente mencionó en este mensaje: ${mencionados.map((n) => `$${n}`).join(", ")}.`
        : ex.contexto;
      const brutaEx = await responderExCliente({ historial, contexto: contextoEx });
      const revisadaEx = revisarRespuesta(brutaEx, contextoEx);
      if (revisadaEx.intervino) {
        console.warn(`[whatsapp/webhook] guard ex cliente (${revisadaEx.intervino}): ${revisadaEx.detalle}`);
      }
      const rEx = revisadaEx.respuesta;
      if (rEx.pasar_a_humano) {
        await marcarEscalada(conv.id, rEx.motivo ?? "Ex cliente: el equipo tiene que ver este mensaje.");
      }
      if (mensajeId && (await llegoEntranteDespues(conv.id, mensajeId))) return;
      await responder(conv.id, from, rEx.mensaje);
      return;
    }

    // Contexto con cifras REALES si la conversación está vinculada a un contrato.
    let contexto = conv.etiqueta ? `El cliente está vinculado al ${conv.etiqueta}.` : undefined;
    if (conv.contrato_id) {
      const resumen = await resumenContrato(conv.contrato_id);
      if (resumen) contexto = resumen;
    }
    // Lo que registró el equipo por fuera del chat (ej. un pago en oficina).
    const notas = await notasRecientes(conv.id);
    if (notas.length) {
      contexto = `${contexto ?? ""}\n\nREGISTROS INTERNOS RECIENTES (el equipo los anotó; tenlos en cuenta):\n${notas
        .map((n) => `- ${n}`)
        .join("\n")}`.trim();
    }
    const consulta = conv.contrato_id
      ? await consultarPagoMencionado(conv.contrato_id, textoCliente)
      : null;
    if (consulta) contexto = `${contexto ?? ""}\n\n${consulta.bloque}`.trim();
    const bruta = await responderAgente({ historial, contexto });

    // El prompt pide; el guard verifica. Nada sale sin pasar por aquí.
    const revisada = revisarRespuesta(bruta, contexto);
    const { intervino, detalle } = revisada;
    const mensajePago = consulta && intervino
      ? consulta.frase
      : corregirRespuestaPago(revisada.respuesta.mensaje, consulta);
    const r = respuestaSalidaEstricta(textoCliente, { ...revisada.respuesta, mensaje: mensajePago });
    if (intervino) {
      console.warn(`[whatsapp/webhook] guard (${intervino}): ${detalle}`);
      await registrarMensaje({
        conversacionId: conv.id,
        direccion: "out",
        tipo: "system",
        texto: `🛡️ Respuesta bloqueada (${intervino}): ${detalle}`,
      });
    }

    if (r.pasar_a_humano) await marcarEscalada(conv.id, r.motivo ?? null);
    if (r.pasar_a_humano && conv.contrato_id && hablaDeChoque(textoCliente)) {
      await reportarChoqueDesdeChat({
        contratoId: conv.contrato_id,
        conversacionId: conv.id,
        texto: textoCliente,
      }).catch((e) => console.error("[whatsapp/webhook] caso de choque:", e));
    }
    if (mensajeId && (await llegoEntranteDespues(conv.id, mensajeId))) return;
    await responder(conv.id, from, r.mensaje);
  } catch (e) {
    console.error("[whatsapp/webhook] agente falló:", e);
    const detalle = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 400);
    await registrarMensaje({
      conversacionId: conv.id,
      direccion: "out",
      tipo: "system",
      texto: `${NOTA_FALLA_AGENTE}: ${detalle}`,
    }).catch(() => undefined);
    await responderYEscalar(
      conv.id,
      from,
      MENSAJE_FALLA_AGENTE,
      MOTIVO_FALLA_AGENTE,
    );
  }
}

// Descarga la nota de voz, la guarda para el equipo, la transcribe y responde.
async function procesarAudio(conv: Conv, from: string, msg: WhatsAppMessage, mensajeId: string) {
  const mediaId = msg.audio?.id;
  if (!mediaId) {
    await responderYEscalar(
      conv.id,
      from,
      "Recibí su audio pero no pude abrirlo. ¿Me lo escribe o me lo reenvía?",
      "Llegó una nota de voz que no se pudo descargar.",
    );
    return;
  }
  try {
    const mime = msg.audio?.mime_type ?? "audio/ogg";
    const bytes = await downloadMedia(mediaId);
    let mediaUrl: string | null = null;
    try {
      mediaUrl = await subirAudioChat(conv.id, bytes, mime);
    } catch (upErr) {
      console.error("[whatsapp/webhook] subir audio falló:", upErr);
    }
    const transcript = await transcribirAudio(bytes, mime);
    await completarMensaje(mensajeId, {
      tipo: "audio",
      mediaUrl,
      texto: transcript?.trim() || "🎤 Nota de voz",
    });
    const dicho = transcript?.trim() || "";
    if (dicho && (await textoEnSilencio(conv.id, dicho))) return;
    await esperarRafaga();
    if (await llegoEntranteDespues(conv.id, mensajeId)) return;
    if (await laFotoContestaEsteTexto(conv.id, dicho)) return;
    await responderConAgente(
      conv,
      from,
      { direccion: "in", texto: dicho || "🎤 Nota de voz" },
      mensajeId,
    );
  } catch (e) {
    console.error("[whatsapp/webhook] transcribir audio falló:", e);
    await responderYEscalar(
      conv.id,
      from,
      "Lo escuché, pero no pude entender bien el audio. ¿Me lo escribe en un mensajito?",
      "No se pudo transcribir una nota de voz.",
    );
  }
}

/** Baja la foto y la deja en el chat antes de leerla. Si ya estaba, la reutiliza. */
async function asegurarFotoGuardada(
  mensajeId: string,
  mediaId: string,
  mime: string,
): Promise<{ bytes: Buffer; path: string }> {
  const ya = await mediaDeMensaje(mensajeId);
  if (ya) {
    const guardado = await bajarArchivoComprobante(ya);
    if (guardado) return { bytes: guardado, path: ya };
  }
  const bytes = await downloadMedia(mediaId);
  const path = await subirComprobante(bytes, mime);
  await completarMensaje(mensajeId, { mediaUrl: path });
  return { bytes, path };
}

// Primero guarda la foto en el chat. Después la lee y registra el pago.
// Si se corta a mitad, el archivo ya se ve y el reintento de Meta sigue la lectura.
async function procesarComprobante(
  conv: Conv,
  from: string,
  msg: WhatsAppMessage,
  mensajeId: string,
  callado = false,
) {
  const conversacionId = conv.id;
  const image = msg.image;
  const mediaId = image?.id;
  if (!mediaId) {
    if (callado) {
      await marcarNecesitaHumano(conversacionId);
      return;
    }
    await responderYEscalar(
      conversacionId,
      from,
      "No pude abrir esa foto. ¿Me la reenvía?",
      "Llegó una imagen que no se pudo descargar.",
    );
    return;
  }
  const mime = image?.mime_type ?? "image/jpeg";

  const avisar = async (texto: string, pagoId?: string) => {
    if (callado) {
      await marcarNecesitaHumano(conversacionId);
      return;
    }
    await responder(conversacionId, from, texto, pagoId);
  };

  try {
    const { bytes, path } = await asegurarFotoGuardada(mensajeId, mediaId, mime);
    const turno = await tomarLecturaImagen(mensajeId);
    if (turno === "lista") return;
    if (turno === "ocupada") throw new ComprobanteEnProceso();

    const lista = (await leerComprobantes(bytes, mime)).filter((x) => x.es_comprobante);

    // Ninguna lectura es comprobante → no creamos pago. La foto sí queda en el chat.
    if (lista.length === 0) {
      await cerrarLecturaImagen(mensajeId, null);
      if (callado || !(await fotoSigueSiendoLaQueContesta(conversacionId, mensajeId))) return;
      await avisar(
        "Esa foto no se ve como comprobante. Mándeme la captura de la transferencia donde se vea el monto.",
      );
      return;
    }

    const items: { c: Comprobante; res: Awaited<ReturnType<typeof procesarPagoComprobante>> }[] = [];
    for (const c of lista) {
      const res = await procesarPagoComprobante({ conversacion: conv, comprobante: c, bytes, mime, path });
      items.push({ c, res });
    }

    const primerPago = items.find((it) => it.res.pagoId)?.res.pagoId ?? null;
    await cerrarLecturaImagen(mensajeId, primerPago);

    if (items.length === 1) {
      const { c, res } = items[0];
      const { respuesta, escalarMotivo } = armarRespuestaComprobante(c, res);
      if (!callado && (await fotoSigueSiendoLaQueContesta(conversacionId, mensajeId))) {
        await avisar(respuesta, res.pagoId ?? undefined);
      } else if (callado) {
        await marcarNecesitaHumano(conversacionId);
      }
      if (escalarMotivo) await marcarPendienteDeRespuesta(conversacionId, escalarMotivo);
      return;
    }

    const lineas = items.map(({ c, res }) => lineaComprobante(c, res));
    const motivos = items
      .map(({ c, res }) => armarRespuestaComprobante(c, res).escalarMotivo)
      .filter((m): m is string => !!m);
    const cabeza = `Vi ${items.length} comprobantes en esa foto.`;
    const cola = fueraHorarioOperativo()
      ? pieFueraHorarioCartera()!
      : motivos.length
        ? "Hay uno que reviso yo y le escribo."
        : "Los cruzo con el banco y le confirmo.";
    if (!callado && (await fotoSigueSiendoLaQueContesta(conversacionId, mensajeId))) {
      await avisar(`${cabeza}\n${lineas.join("\n")}\n${cola}`, primerPago ?? undefined);
    } else if (callado) {
      await marcarNecesitaHumano(conversacionId);
    }
    if (motivos.length) {
      await marcarPendienteDeRespuesta(conversacionId, `Foto con varios comprobantes: ${motivos.join(" · ")}`);
    }
  } catch (e) {
    if (e instanceof ComprobanteEnProceso) throw e;
    console.error("[whatsapp/webhook] error procesando comprobante:", e);
    // Ya se leyó (hay pago o la lectura se cerró): el fallo fue al contestar.
    if (!msg.id || !(await idImagenPorRetomar(msg.id))) return;
    const guardada = await mediaDeMensaje(mensajeId);
    if (!guardada) throw new ComprobanteEnProceso();
    // No se sella la foto ni se le dice al cliente que no se leyó. El modelo
    // se cayó: Meta vuelve a llamar, se relee la misma imagen y el pago entra
    // a Comprobantes. Sellar acá lo dejaba fuera de la cola para siempre.
    await soltarLecturaImagen(mensajeId);
    throw new ComprobanteEnProceso();
  }
}

type ResPago = Awaited<ReturnType<typeof procesarPagoComprobante>>;

/** Respuesta al cliente para UN comprobante ya procesado. No confirma "al día".
 *  Fuera de horario: el pago ya quedó en plataforma; avisa que Claudia valida al día. */
function armarRespuestaComprobante(c: Comprobante, res: ResPago): { respuesta: string; escalarMotivo: string | null } {
  const monto = c.monto != null ? `$${c.monto.toFixed(2)}` : null;
  const alerta = (codigo: string) => res.veredicto.alertas.some((a) => a.codigo === codigo);
  const fuera = fueraHorarioOperativo();

  if (alerta("hora_distinta")) {
    return {
      respuesta: conPieHorario(
        `Vi otro comprobante${monto ? ` de ${monto}` : ""} a una hora distinta, pero sin número de confirmación. El equipo lo revisa antes de aplicarlo.`,
      ),
      escalarMotivo: "Segundo comprobante del mismo monto, sin referencia y con otra hora. Revisar antes de aplicar.",
    };
  }

  if (res.estadoConciliacion === "duplicado") {
    const pedir = alerta("pedir_referencia");
    const reenvio = alerta("reenvio_dia");
    return {
      respuesta: pedir
        ? `Ese monto ya me aparece hoy y en esta captura no se ve el número de confirmación. ${FRASE_PEDIR_CONFIRMACION}`
        : reenvio
          ? "Esa captura es la del pago que ya tengo. No se ve otra hora ni otro número de confirmación, así que no registro un segundo pago."
          : "Ese comprobante ya me aparece. Si fue otro pago, mándeme esa captura.",
      escalarMotivo: null,
    };
  }
  if (alerta("cuenta_otra_empresa")) {
    return {
      respuesta: conPieHorario(
        "Ese depósito fue a otra cuenta de las nuestras, no a la del carro. Ya quedó registrado para revisión.",
      ),
      escalarMotivo: "Comprobante a la cuenta de otra empresa (no la del carro).",
    };
  }
  if (alerta("cuenta_ajena")) {
    return {
      respuesta: conPieHorario(
        "Esa transferencia no fue a la cuenta del carro. Revise el número de cuenta. Ya quedó registrado para revisión.",
      ),
      escalarMotivo: "Comprobante a una cuenta que no es de la empresa.",
    };
  }
  if (alerta("moneda_no_esperada")) {
    return {
      respuesta: conPieHorario("Ese comprobante no se ve en dólares. Ya quedó registrado para revisión."),
      escalarMotivo: "Comprobante en moneda distinta a USD.",
    };
  }
  if (alerta("fecha_vieja") || alerta("fecha_futura")) {
    return {
      respuesta: conPieHorario(
        "Vi el comprobante pero la fecha no me cuadra con hoy. Ya quedó registrado para revisión.",
      ),
      escalarMotivo: "La fecha del comprobante no cuadra (viejo o futuro).",
    };
  }
  if (res.salida) {
    return {
      respuesta: fuera
        ? conPieHorario(
            `Vi el comprobante de ${monto} de la salida a ${res.salida.destino}. Ese pago va a la salida al interior, no a la cuota. Ya quedó registrado.`,
          )
        : `Vi el comprobante de ${monto} de la salida a ${res.salida.destino}. Ese pago va a la salida al interior, no a la cuota. El equipo le da el aval en un momento.`,
      escalarMotivo: null,
    };
  }
  if (res.resolucion.estado === "sin_carro") {
    return {
      respuesta: conPieHorario(
        `Vi el comprobante${monto ? ` de ${monto}` : ""}. ¿De qué carro es? Ya quedó registrado para revisión del equipo.`,
      ),
      escalarMotivo: "Comprobante sin carro claro — revisión en Pagos.",
    };
  }
  if (res.resolucion.estado === "ambiguo" || res.resolucion.estado === "sin_contrato") {
    return {
      respuesta: conPieHorario(
        `Vi el comprobante${monto ? ` de ${monto}` : ""}. Ya quedó registrado para revisión del equipo.`,
      ),
      escalarMotivo:
        res.resolucion.estado === "ambiguo"
          ? "Comprobante ambiguo o desde otro número — revisión en Pagos."
          : "Comprobante sin contrato activo — revisión en Pagos.",
    };
  }
  if (res.resolucion.estado === "ok" && res.resolucion.contratoId) {
    const carro = res.resolucion.etiqueta ?? "su carro";
    if (fuera) {
      return {
        respuesta: conPieHorario(
          `Vi el comprobante${monto ? ` de ${monto}` : ""} del ${carro}. Ya quedó registrado en la plataforma.`,
        ),
        escalarMotivo: null,
      };
    }
    return {
      respuesta: `Vi el comprobante de ${monto} del ${carro}. Lo cruzo con el banco y le confirmo.`,
      escalarMotivo: null,
    };
  }
  if (!monto || c.confianza === "baja") {
    return {
      respuesta: fuera
        ? conPieHorario("Vi el comprobante. Ya quedó registrado en la plataforma.")
        : "Vi el comprobante. Lo cruzo con el banco y le confirmo.",
      escalarMotivo: null,
    };
  }
  return {
    respuesta: fuera
      ? conPieHorario(`Vi el comprobante de ${monto}. Ya quedó registrado en la plataforma.`)
      : `Vi el comprobante de ${monto}. Lo cruzo con el banco y le confirmo.`,
    escalarMotivo: null,
  };
}

/** Línea corta de un comprobante para el resumen cuando llegan varios en una foto. */
function lineaComprobante(c: Comprobante, res: ResPago): string {
  const monto = c.monto != null ? `$${c.monto.toFixed(2)}` : "monto ?";
  const alerta = (codigo: string) => res.veredicto.alertas.some((a) => a.codigo === codigo);
  if (res.estadoConciliacion === "duplicado") {
    return alerta("pedir_referencia") ? `${monto} falta el número de confirmación` : `${monto} ya estaba`;
  }
  if (alerta("hora_distinta")) return `${monto} otra hora, lo revisa el equipo`;
  if (alerta("cuenta_otra_empresa")) return `${monto} fue a otra empresa`;
  if (alerta("cuenta_ajena")) return `${monto} no es nuestra cuenta`;
  if (alerta("moneda_no_esperada")) return `${monto} no está en dólares`;
  if (alerta("fecha_vieja") || alerta("fecha_futura")) return `${monto} fecha rara`;
  if (res.resolucion.estado === "ok" && res.resolucion.contratoId) return `${monto} del ${res.resolucion.etiqueta ?? "carro"}`;
  if (res.resolucion.estado === "sin_carro") return `${monto} ¿de qué carro?`;
  if (res.resolucion.estado === "ambiguo") return `${monto} a revisión`;
  return `${monto}`;
}

// ---------------------------------------------------------------------------
// Tipos mínimos del payload de WhatsApp
// ---------------------------------------------------------------------------
type WhatsAppMessage = {
  id?: string;
  from?: string;
  type?: string | "text" | "image" | "audio" | "voice" | "ptt" | "sticker" | "reaction" | "button" | "interactive";
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string };
  };
  image?: { id?: string; mime_type?: string; caption?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
  // Click-to-WhatsApp: Meta adjunta de qué anuncio vino el lead (solo en el
  // primer mensaje tras tocar el anuncio). Oro para ventas: qué carro/campaña vio.
  nombrePerfil?: string | null;
  referral?: {
    source_url?: string;
    source_id?: string;
    source_type?: string; // "ad" | "post"
    headline?: string;
    body?: string;
    media_type?: string;
    image_url?: string;
    video_url?: string;
    thumbnail_url?: string;
    ctwa_clid?: string;
  };
};

type WebhookPayload = {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: WhatsAppMessage[];
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        metadata?: { phone_number_id?: string; display_phone_number?: string };
        statuses?: {
          id?: string;
          status?: string;
          errors?: { title?: string; message?: string }[];
          pricing?: { billable?: boolean; pricing_model?: string; type?: string; category?: string; subtype?: string };
        }[];
      };
    }>;
  }>;
};
