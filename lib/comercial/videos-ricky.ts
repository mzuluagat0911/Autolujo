import { sendVideo } from "@/lib/whatsapp/client";
import { idMensajeEnviado } from "./entrega";
import { historialParaLucia, registrarSalidaComercial } from "./chats";

export type VideoRickyId = "bienvenida" | "beneficios" | "requisitos" | "modelos" | "cita";

export const VIDEOS_RICKY: Record<
  VideoRickyId,
  { archivo: string; nombre: string; marca: string }
> = {
  bienvenida: {
    archivo: "/videos-ricky/bienvenida.mp4",
    nombre: "Bienvenida",
    marca: "🎥 Video de bienvenida.",
  },
  beneficios: {
    archivo: "/videos-ricky/beneficios.mp4",
    nombre: "Beneficios",
    marca: "🎥 Video de beneficios.",
  },
  requisitos: {
    archivo: "/videos-ricky/requisitos.mp4",
    nombre: "Requisitos",
    marca: "🎥 Video de requisitos.",
  },
  modelos: {
    archivo: "/videos-ricky/modelos-letras-abonos.mp4",
    nombre: "Modelos, letras y abonos",
    marca: "🎥 Video de modelos, letras y abonos.",
  },
  cita: {
    archivo: "/videos-ricky/cita-prevalidacion.mp4",
    nombre: "Cita y prevalidación",
    marca: "🎥 Video de cita y prevalidación.",
  },
};

const ORDEN: VideoRickyId[] = ["bienvenida", "beneficios", "requisitos", "modelos", "cita"];

function plano(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Cartera, mantenimiento, revisión o Panapass de quien ya es cliente. No es el chat de venta. */
export function consultaDeClienteActual(texto: string): boolean {
  const t = plano(texto);
  if (!t) return false;
  if (/\bpanapass\b|\bpana pass\b/.test(t)) return true;
  if (/\bestado de cuenta\b|\bcomprobante\b|\bya pague\b|\bhice el pago\b|\bmi pago\b|\bletra atrasada\b|\bestoy atrasad/.test(t)) {
    return true;
  }
  if (/\bkit de tiempos\b|\brevision mensual\b|\bme toca (el )?mantenimiento\b|\bmantenimiento de mi\b|\bcuando me toca\b/.test(t)) {
    return true;
  }
  return false;
}

function nombroVideo(t: string): VideoRickyId[] {
  const pideArchivo = /\bvideo\b|\bmov\b|\barchivo\b/.test(t);
  if (!pideArchivo && !/bienvenida mov|beneficios mov|requisitos mov/.test(t)) return [];
  const ids: VideoRickyId[] = [];
  if (/\bbienvenida\b/.test(t)) ids.push("bienvenida");
  if (/\bbeneficios\b/.test(t)) ids.push("beneficios");
  if (/\brequisitos\b/.test(t)) ids.push("requisitos");
  if (/modelos|letras y abonos/.test(t)) ids.push("modelos");
  if (/\bcita\b|prevalidacion/.test(t)) ids.push("cita");
  return ids;
}

function temasPedidos(t: string): VideoRickyId[] {
  const ids: VideoRickyId[] = [];
  if (/\bbeneficios?\b|\bventajas?\b|que ofrecen|que incluye|que gano|por que elegir autolujo|beneficios del plan/.test(t)) {
    ids.push("beneficios");
  }
  if (
    /\brequisitos?\b|\bdocumentos?\b|\bpapeles\b|que necesito|que piden|\bcedula\b|\bcarne\b|record policivo|recibo publico|edad minima/.test(
      t,
    )
  ) {
    ids.push("requisitos");
  }
  if (
    /\bmodelos?\b|carros disponibles|que carros tienen|que carros tiene|que carros hay|tipo de carros?|\bvehiculos?\b|\bprecios?\b|cuanto cuesta|\bletras?\b|\bcuotas?\b|\babonos?\b|abono inicial|\binicial\b|cuanto debo pagar|ver carros/.test(
      t,
    )
  ) {
    ids.push("modelos");
  }
  if (
    /\bcitas?\b|\bagendar\b|programar cita|prevalidacion|prevalidar|precalificacion|quiero una cita|ir a la oficina|iniciar el proceso|si quiero agendar/.test(
      t,
    )
  ) {
    ids.push("cita");
  }
  return ids;
}

function esSaludoOInfoGeneral(t: string): boolean {
  if (!t) return false;
  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches)\b/.test(t)) return true;
  if (/\b(informacion|estoy interesado|quiero informacion|bienvenida|mas informacion)\b/.test(t)) return true;
  return false;
}

function pideElVideoOtraVez(t: string): boolean {
  return (
    (/\b(otra vez|de nuevo|nuevamente|repiteme|mandame|enviame|manda|envia|mandeme|envieme)\b/.test(t) &&
      /\bvideos?\b/.test(t)) ||
    /\b(el video|los videos)\b/.test(t)
  );
}

function yaSalio(historial: { direccion: "in" | "out"; texto: string }[], id: VideoRickyId): boolean {
  const marca = VIDEOS_RICKY[id].marca;
  return historial.some((m) => m.direccion === "out" && m.texto.includes(marca));
}

function videosYaEnviados(historial: { direccion: "in" | "out"; texto: string }[]): VideoRickyId[] {
  return ORDEN.filter((id) => yaSalio(historial, id));
}

/**
 * Qué video de Ricky sale con este mensaje.
 * Si saluda y pregunta un tema, sale el del tema. Si no hay claridad, no sale ninguno.
 */
export function videosParaMensaje(
  texto: string,
  historial: { direccion: "in" | "out"; texto: string }[],
): VideoRickyId[] {
  const t = plano(texto.replace(/^🎤\s*/, ""));
  if (!t || consultaDeClienteActual(texto)) return [];

  const nombrados = nombroVideo(t);
  const temas = temasPedidos(t);
  const otraVez = pideElVideoOtraVez(t);

  let pedidos: VideoRickyId[] = [];
  if (nombrados.length > 0) pedidos = nombrados;
  else if (temas.length > 0) pedidos = temas;
  else if (otraVez) {
    const enviados = videosYaEnviados(historial);
    if (enviados.length === 1) pedidos = enviados;
  } else if (esSaludoOInfoGeneral(t) && !yaSalio(historial, "bienvenida")) {
    // El texto de bienvenida ya quedó en el historial cuando toca mandar el video.
    pedidos = ["bienvenida"];
  }

  const vistos = new Set<VideoRickyId>();
  const salida: VideoRickyId[] = [];
  for (const id of ORDEN) {
    if (!pedidos.includes(id) || vistos.has(id)) continue;
    const forzar = otraVez || nombrados.includes(id);
    if (!forzar && yaSalio(historial, id)) continue;
    vistos.add(id);
    salida.push(id);
  }
  return salida;
}

function origenVideoPublico(): string {
  const raw = process.env.VIDEO_SEDE_PUBLIC_ORIGIN?.trim();
  if (raw) return raw.replace(/\/$/, "");
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (prod) return `https://${prod.replace(/^https?:\/\//, "")}`;
  return "https://autolujopanama.com";
}

export async function mandarVideosRicky(
  to: string,
  conversacionId: string | null,
  textoCliente: string,
  phoneId: string | undefined,
  envia: boolean,
): Promise<void> {
  if (!envia || !phoneId || !textoCliente.trim()) return;
  const historial = conversacionId
    ? await historialParaLucia(conversacionId).catch(() => [])
    : [{ direccion: "in" as const, texto: textoCliente }];
  const ids = videosParaMensaje(textoCliente, historial);
  for (const id of ids) {
    const video = VIDEOS_RICKY[id];
    try {
      const json = await sendVideo(to, `${origenVideoPublico()}${video.archivo}`, video.nombre, phoneId);
      if (!conversacionId) continue;
      await registrarSalidaComercial(conversacionId, video.marca, {
        autor: "sistema",
        waMessageId: idMensajeEnviado(json),
      });
    } catch (e) {
      console.error("[videos-ricky]", video.nombre, e instanceof Error ? e.message : e);
    }
  }
}
