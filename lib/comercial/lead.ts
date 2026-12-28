import type { TemperaturaLead } from "./chats";

export type LecturaLead = {
  temperatura: TemperaturaLead;
  score: number;
  motivo: string;
};

const NEGATIVO =
  /\b(ya no (me )?interesa|no estoy interesad[oa]|no quiero (continuar|seguir)|no (me )?escrib(?:an|ir)?|no (me )?contact(?:en|ar)?|deje(n)? eso|no gracias|d[eé]jelo as[ií]|ya no gracias|no recibir mensajes|no (quiero )?recibir (m[aá]s )?mensajes|dejar de (escribirme|contactarme)|no me escriba(n)? m[aá]s)\b/i;
const CIERRE = /\b(agend|cita|ll[aá]m|separ|reserv|cerrar|firmar|sacar el carro|retirar)\b/i;
const URGENCIA = /\b(hoy|mañana|esta semana|de una vez|lo antes posible|ya)\b/i;
const CONCRETO = /\b(disponible|autom[aá]tico|manual|picanto|accent|kia|hyundai|modelo|año)\b/i;
const DECISION = /\b(requisit|abono|precio|cuota|letra|licencia|document|sede|ubicaci[oó]n)\b/i;

export function lecturaLeadConReglas(
  textos: string[],
  sugerida: LecturaLead,
): LecturaLead {
  const texto = textos.join("\n").slice(-5000);
  if (NEGATIVO.test(texto)) {
    return {
      temperatura: "frio",
      score: Math.min(sugerida.score, 15),
      motivo: "El lead expresó que no quiere continuar o no desea contacto.",
    };
  }

  let reglas = 20;
  const senales: string[] = [];
  if (CIERRE.test(texto)) {
    reglas += 35;
    senales.push("pidió avanzar, llamar o agendar");
  }
  if (URGENCIA.test(texto)) {
    reglas += 20;
    senales.push("mencionó una fecha cercana");
  }
  if (CONCRETO.test(texto)) {
    reglas += 15;
    senales.push("mostró interés concreto en un carro");
  }
  if (DECISION.test(texto)) {
    reglas += 10;
    senales.push("preguntó datos necesarios para decidir");
  }
  const combinado = Math.min(
    100,
    Math.max(0, Math.round(sugerida.score * 0.4 + Math.min(reglas, 100) * 0.6)),
  );
  const temperatura: TemperaturaLead =
    combinado >= 70 ? "caliente" : combinado >= 35 ? "tibio" : "frio";
  return {
    temperatura,
    score: combinado,
    motivo: senales.length
      ? `${sugerida.motivo} Señales verificadas: ${senales.join("; ")}.`
      : sugerida.motivo,
  };
}

export function esSolicitudNoContacto(textos: string[]): boolean {
  return NEGATIVO.test(textos.join("\n").slice(-5000));
}

export type AtajoRetomar = "agendar" | "ver_carros" | "no_contactar";

/** Botones de `retomar_venta`. Van por texto fijo, sin modelo. */
export function atajoBotonRetomar(texto: string): AtajoRetomar | null {
  const t = planoLead(texto);
  if (!t) return null;
  if (t === "si quiero agendar") return "agendar";
  if (t === "ver carros disponibles" || t === "ver carros") return "ver_carros";
  if (t === "no recibir mensajes") return "no_contactar";
  return null;
}

export function textoAtajoRetomar(atajo: AtajoRetomar): string {
  if (atajo === "agendar") {
    return "¿Le queda mejor Juan Díaz o La Chorrera? Si ya tiene día, se lo dejo.";
  }
  if (atajo === "ver_carros") {
    return "Tenemos Hyundai Grand i10 desde 2020 y Kia Soluto desde 2024. Letras desde $25. ¿Cuál le llama más?";
  }
  return "Listo, no le escribo más. Si cambia de opinión, aquí estamos.";
}

/** Solo lo que escribió la persona. Lo que mandó Lucía no sube ni baja el interés. */
export function textosDelCliente(historial: { direccion: "in" | "out"; texto: string }[]): string[] {
  return historial.filter((m) => m.direccion === "in").map((m) => m.texto);
}

const FRASE_NO_NOMBRE =
  /alabado|aleluya|bendicion|gloria a dios|dios es|sea el senor|fe amor|amor paz|productos|infraestructura|milanesa|\bchannel\b|\binavic\b|facebook user|usuario de facebook/;
const SOLO_NO_NOMBRE =
  /^(dios|jesus|cristo|amen|aleluya|senor|channel|oficial|official|user|unknown|negocio|empresa|productos)$/;

function planoLead(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Nombre del perfil de WhatsApp. Sin emojis, slogans ni apodos que no son de persona. */
export function nombreDeWhatsApp(valor: string | null | undefined): string | null {
  const limpio = (valor ?? "")
    .replace(/[^\p{L}\p{N}\s.'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (limpio.length < 2 || limpio.length > 80) return null;
  if (!/\p{L}/u.test(limpio)) return null;
  const plano = planoLead(limpio);
  if (!plano) return null;
  if (FRASE_NO_NOMBRE.test(plano) || SOLO_NO_NOMBRE.test(plano)) return null;
  const tokens = plano.split(" ").filter(Boolean);
  if (tokens.length > 4) return null;
  if (tokens.filter((t) => t.length === 1).length >= 2) return null;
  if (/\b(es|sea|somos|son|tiene|vive)\b/.test(plano)) return null;
  return limpio;
}

export const MOTIVO_PIDIO_ASESOR = "Pidió hablar con un asesor";

export type EtiquetaPendienteComercial = "documento" | "revision";

/** Por atender: documento para preaprobado, o una persona tiene que entrar. */
export function etiquetaPendienteComercial(
  necesitaHumano: boolean,
  motivo: string | null | undefined,
): EtiquetaPendienteComercial | null {
  if (!necesitaHumano) return null;
  const t = (motivo ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (/documento|preaprobado|licencia|paz y salvo|historial|record|cedula|c[eé]dula/.test(t)) {
    return "documento";
  }
  return "revision";
}

export function esPausaPorAsesor(motivo: string | null | undefined): boolean {
  return /pidi[oó] hablar con un (asesor|vendedor|agente|humano)|quiere (un |una )?(asesor|vendedor|agente)|que lo llamen|que lo llamaran|hablar por tel[eé]fono|pid[ei]ó? que lo llam/i.test(
    motivo ?? "",
  );
}

/** Pregunta si Lucía es un bot, no pide una persona. */
export function preguntaSiEsBot(texto: string): boolean {
  return /eres (un |una )?(bot|agente|ia|inteligencia)|es (un |una )?(bot|agente|ia)\b/.test(planoLead(texto));
}

/** Quiere un asesor, un humano o que lo llamen. Lucía da el teléfono y se calla. */
export function pideAsesorHumano(texto: string): boolean {
  if (preguntaSiEsBot(texto)) return false;
  const t = planoLead(texto);
  return (
    /habl(?:a|e|ale|arle|ame|en) con (un |una )?(agente|asesor|vendedor|persona|humano|alguien)/.test(t)
    || /pasar(me)? con (un |una )?(agente|asesor|vendedor|persona|humano)/.test(t)
    || /quiero (hablar con |un |una )?(asesor|agente|vendedor|persona)/.test(t)
    || /hablar con alguien|hablar por telefono/.test(t)
    || /un (asesor|vendedor|humano)( por favor)?$/.test(t)
    || /que me llamen|pueden llamarme|puede llamarme|necesito que me llamen|quiero que me llamen/.test(t)
    || /^(llameme|llamame)$/.test(t)
  );
}

export { INTENTO_ARCHIVO, horasHastaSeguimiento } from "./cadencia";

function plano(texto: string | null | undefined): string {
  return (texto ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** El carro que el cliente mencionó, sin las notas internas de la ficha. */
export function carroDeInteres(interes: string | null | undefined): string | null {
  const t = plano(interes);
  const i10 = /grand\s*i\s*10|\bi10\b|hyundai/.test(t);
  const soluto = /soluto|\bkia\b/.test(t);
  if (i10 && soluto) return "Hyundai Grand i10 o el Kia Soluto";
  const modelo = i10 ? "Hyundai Grand i10" : soluto ? "Kia Soluto" : null;
  if (!modelo) return null;
  const anios = [...new Set(t.match(/\b20[12]\d\b/g) ?? [])];
  return anios.length === 1 ? `${modelo} ${anios[0]}` : modelo;
}

function sedeDelLead(proximaAccion?: string | null, lugar?: string | null): string | null {
  const accion = plano(proximaAccion);
  const juan = /juan\s*diaz/.test(accion);
  const chorrera = /chorrera/.test(accion);
  if (juan !== chorrera) return juan ? "Juan Díaz" : "La Chorrera";
  const zona = plano(lugar).trim();
  if (/chorrera|arraijan|panama oeste|vacamonte|vista alegre|capira|chame|burunga|cerro silvestre/.test(zona)) return "La Chorrera";
  if (/juan diaz|san miguelito|tocumen|pedregal|pacora|ciudad de panama|^panama$|panama este|las cumbres|don bosco|mananitas|24 de diciembre|chepo/.test(zona)) return "Juan Díaz";
  return null;
}

/** Texto libre de seguimiento. Arma la frase con los datos del lead y nunca copia la nota interna. */
export function textoSeguimientoLead(opts: {
  nombre: string | null;
  proximaAccion: string | null;
  interes?: string | null;
  lugar?: string | null;
  intento: number;
}): string {
  const nombre = nombreDeWhatsApp(opts.nombre);
  const saludo = nombre ? `Hola, ${nombre}.` : "Hola.";
  const carro = carroDeInteres(opts.interes);
  const elCarro = carro ? `el ${carro}` : "el carro";
  const sede = sedeDelLead(opts.proximaAccion, opts.lugar);
  const accion = plano(opts.proximaAccion);

  if (opts.intento >= 2) {
    if (sede) return `${saludo} Si todavía le interesa ${elCarro}, le aparto una visita en ${sede}. ¿Qué día le queda bien?`;
    return `${saludo} Si todavía le interesa ${elCarro}, le aparto una visita. ¿Le queda mejor Juan Díaz o La Chorrera?`;
  }

  const nota = opts.proximaAccion?.replace(/\s+/g, " ").trim() ?? "";
  if (/^¿[^¿?]{6,140}\?$/.test(nota)) return `${saludo} ${nota}`;
  if (/\bano\b|\bmodelo\b|que carro prefiere|automatico|manual/.test(accion) && !/\b20[12]\d\b/.test(carro ?? "")) {
    return `${saludo} ¿Qué año o modelo le interesa? Con eso le digo la letra y el abono.`;
  }
  if (/requisito|documento/.test(accion)) {
    return `${saludo} ¿Le cuento los requisitos para ${elCarro} o prefiere que le deje una visita?`;
  }
  if (/abono|letra|presupuesto|precio|cuota/.test(accion)) {
    return `${saludo} ¿Le quedó alguna duda sobre la letra o el abono del ${carro ?? "carro"}? Si quiere, le dejo una visita para verlo.`;
  }
  if (sede) {
    return `${saludo} ¿Qué día y a qué hora le queda bien venir a ${sede} a ver ${elCarro}?`;
  }
  return `${saludo} Para ver ${elCarro}, ¿le queda mejor Juan Díaz o La Chorrera?`;
}

const CIERRE_DE_CHAT = [
  /(^|[.;:,]\s*)(cerrar|detener|finalizar|terminar)( (el|la))?( (conversaci|chat|lead|caso|contacto|seguimiento|puerta)| con | sin | cordial| amable|\s*\.|\s*$)/,
  /\by (cerrar|detener) (el |la )?(conversaci|chat|lead|caso)/,
  /\by cerrar con (empatia|cortesia|cordialidad|despedida)/,
  /(^|[.;:,]\s*|\by )(despedida|despedirse|despedir)\b/,
  /\bcierre (de(l)? )?(conversaci|chat|lead)|\bcierre natural/,
  /\b(no|ni|sin) insistir\b/,
  /\bno (volver a )?(escribir|contactar|continuar|seguir)/,
  /\bno contacto\b/,
  /\b(no|ni|sin) (enviar |mandar )?(mas )?seguimientos?\b|\bno hay seguimiento|\bdetener (los )?seguimientos/,
  /\bno (volver a )?(agendar|ofrecer|reagendar)\b|\bsin agendar\b/,
  /\bno aplica por (la )?edad\b|\b(lead|cliente) (descalificado|descartado|cerrado)\b/,
  /\b(cliente|lead) (se desp|cerro|rechazo)|\bla conversacion termino|\bdejar (la puerta abierta|abierta la puerta)\b/,
];

/** Lucía ya cerró la conversación: no se le programa seguimiento. */
export function conversacionCerrada(proximaAccion: string | null | undefined): boolean {
  const t = plano(proximaAccion).replace(/\s+/g, " ").trim();
  if (!t) return false;
  // "o cerrar la conversación" y "si no, cerrar" dejan la puerta abierta a seguir vendiendo.
  const firme = t
    .replace(/\b(o|si no,?|antes de) (cerrar|cierre|despedir)[^.;]*/g, " ")
    .replace(/\bcerrar[^.;]*? si no\b[^.;]*/g, " ")
    .replace(/\b(si|cuando) [^.;,]*no aplica[^.;]*/g, " ");
  if (/^(reiterar|confirmar|mantener)[^.;]*\by despedida\b/.test(firme)) return false;
  return CIERRE_DE_CHAT.some((re) => re.test(firme));
}
