// Decide qué quiso decir el cliente. No escribe la agenda ni arma la frase.
// "Ya lo hice el martes" es un hecho, no un cambio de día. "Buen día" es un saludo.

import { diaSemana, sumarDias } from "@/lib/cartera/fecha";
import type { TipoCitaTaller } from "../agenda";

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

export type Intencion =
  | "saludo"
  | "confirma"
  | "rechaza"
  | "mueve"
  | "ya_hecho"
  | "pregunta"
  | "no_clara";

export type Decision = {
  intencion: Intencion;
  fecha: string | null;
  hora: string | null;
};

export type HechoFicha = {
  clase: "full" | "kit" | "atf" | "revision";
  fecha: string;
  titulo: string;
};

export type AvisoLeido = {
  tipo: TipoCitaTaller;
  fecha: string;
  hora: string;
};

function plano(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[¿?¡!.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function proximo(hoy: string, dia: number): string {
  const delta = (dia - diaSemana(hoy) + 7) % 7;
  return sumarDias(hoy, delta);
}

function fechaValida(iso: string, dia: number): boolean {
  const prueba = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(prueba.getTime()) && prueba.getUTCDate() === dia;
}

/** Fecha de este año. Si ya pasó hace poco, se queda en este año y no salta al siguiente. */
function fechaDeMes(hoy: string, dia: number, mes: number): string | null {
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;
  const anio = Number(hoy.slice(0, 4));
  const iso = `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  if (!fechaValida(iso, dia)) return null;
  if (iso >= sumarDias(hoy, -45)) return iso;
  const siguiente = `${anio + 1}-${iso.slice(5)}`;
  return fechaValida(siguiente, dia) ? siguiente : null;
}

function horaDe(n: string): string | null {
  const am = n.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m)\b/);
  const suelto = n.match(/\ba las (\d{1,2})(?::(\d{2}))?\b/);
  const m = am ?? suelto;
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 12 && !am) return null;
  if (min > 59) return null;
  let turno: "a.m." | "p.m.";
  if (am) {
    const marca = am[3].replace(" ", "");
    const pm = marca.startsWith("p");
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
    turno = h >= 12 ? "p.m." : "a.m.";
    if (h === 0) h = 12;
    else if (h > 12) h -= 12;
  } else if (h >= 1 && h <= 7) {
    turno = "p.m.";
  } else if (h >= 8 && h <= 11) {
    turno = "a.m.";
  } else {
    return null;
  }
  const minutos = min ? `:${String(min).padStart(2, "0")}` : "";
  return `${h}${minutos} ${turno}`;
}

function fechaNombrada(n: string, hoy: string): string | null {
  if (/\bpasado manana\b/.test(n)) return sumarDias(hoy, 2);
  if (/\bmanana\b/.test(n)) return sumarDias(hoy, 1);
  const nombrado = n.match(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/,
  );
  if (nombrado) return fechaDeMes(hoy, Number(nombrado[1]), MESES.indexOf(nombrado[2]) + 1);
  const corta = n.match(/\b(\d{1,2})[/-](\d{1,2})\b/);
  if (corta) return fechaDeMes(hoy, Number(corta[1]), Number(corta[2]));
  return null;
}

function diaSemanaEnTexto(n: string): number | null {
  for (let i = 0; i < DIAS.length; i++) {
    if (new RegExp(`\\b${DIAS[i]}\\b`).test(n)) return i;
  }
  return null;
}

function pideCambio(n: string): boolean {
  return /\b(mejor|prefiero|puede ser|cambialo|cambiarla|pasalo|pasala|otro dia|otra fecha|lo paso|la paso)\b/.test(n);
}

function yaLoHizo(n: string): boolean {
  if (/\bya voy\b|\bya estoy\b|\bya casi\b|\bya mero\b/.test(n)) return false;
  if (/\bno (lo )?(hice|ise|fui|hicieron|isieron)\b/.test(n)) return false;
  if (/\bme (lo )?(hicieron|isieron)\b/.test(n)) return true;
  if (/\bya\b.{0,40}\b(hice|ise|hizo|hicimos|fui|hicieron|isieron)\b/.test(n)) return true;
  if (/\b(hice|ise|hicieron|isieron)\b/.test(n) && /\b(mantenimiento|revision|servicio|kit|full)\b/.test(n)) return true;
  return false;
}

function esSaludo(n: string): boolean {
  return /^(hola|buenas|buen dia|buenos dias|buena tarde|buenas tardes|buena noche|buenas noches|saludos|hey)( [a-z]{2,16})?$/.test(n);
}

function esPregunta(texto: string, n: string): boolean {
  if (/\?/.test(texto)) return true;
  return /\b(cuanto|cuando|donde|a que hora|que incluye|que es|como es|promocion|direccion|que le toca|que me toca|horario)\b/.test(n);
}

function niega(n: string): boolean {
  return /\bno (puedo|voy|podre)\b|\bno me sirve\b|\bcancel|\bno confirmo\b|\bno gracias\b/.test(n);
}

/** Fecha que el cliente pide para venir. Un día de la semana solo cuenta si pide cambiar o pone hora. */
function fechaPedida(n: string, hoy: string): { fecha: string; hora: string | null } | null {
  const hora = horaDe(n);
  const nombrada = fechaNombrada(n, hoy);
  const cambio = pideCambio(n);
  let fecha = nombrada;
  if (!fecha) {
    const dia = diaSemanaEnTexto(n);
    if (dia != null && (cambio || hora)) fecha = proximo(hoy, dia);
  }
  if (!fecha || fecha < hoy) return null;
  return { fecha, hora };
}

export function decidirMensaje(texto: string, hoy: string): Decision {
  const n = plano(texto);
  if (!n) return { intencion: "no_clara", fecha: null, hora: null };
  if (yaLoHizo(n)) return { intencion: "ya_hecho", fecha: null, hora: null };
  if (esSaludo(n)) return { intencion: "saludo", fecha: null, hora: null };

  const pedida = fechaPedida(n, hoy);
  const cambio = pideCambio(n);
  if (niega(n) && !(pedida && cambio)) return { intencion: "rechaza", fecha: null, hora: null };
  if (esPregunta(texto, n) && !cambio) return { intencion: "pregunta", fecha: pedida?.fecha ?? null, hora: pedida?.hora ?? null };
  if (pedida && (cambio || fechaNombrada(n, hoy) || pedida.hora)) {
    return { intencion: "mueve", fecha: pedida.fecha, hora: pedida.hora };
  }
  if (/^(si|ok|okay|okey|dale|confirmo|confirmado|de acuerdo|ahi estoy|ahi estare|ahi voy|ya voy|ya estoy|perfecto|listo|voy|claro|bueno|esta bien|va|nos vemos|cuenta conmigo)\b/.test(n)) {
    return { intencion: "confirma", fecha: null, hora: null };
  }
  return { intencion: "no_clara", fecha: null, hora: null };
}

export type PlanAccion = {
  escribir: boolean;
  fecha: string | null;
};

/** Solo se escribe cita si confirma un aviso de hoy en adelante, o pide un día futuro. */
export function planDeAccion(
  decision: Decision,
  aviso: { fecha: string; pasada: boolean } | null,
  hoy: string,
): PlanAccion {
  if (decision.intencion === "confirma") {
    if (!aviso || aviso.pasada || aviso.fecha < hoy) return { escribir: false, fecha: null };
    return { escribir: true, fecha: aviso.fecha };
  }
  if (decision.intencion === "mueve") {
    if (!decision.fecha || decision.fecha < hoy) return { escribir: false, fecha: null };
    return { escribir: true, fecha: decision.fecha };
  }
  return { escribir: false, fecha: null };
}

function horaDeAviso(texto: string, tipo: AvisoLeido["tipo"]): string {
  if (tipo === "mantenimiento_6000") return "de 9:00 a. m. a 2:00 p. m.";
  if (tipo === "revision_mensual") return "de 8:30 a. m. a 3:00 p. m.";
  return horaDe(plano(texto)) ?? "de 8:30 a. m. a 3:00 p. m.";
}

/** Lee la plantilla que sí salió. Una frase nuestra de "quedó agendada" no cuenta. */
export function avisoDesdeTexto(texto: string, hoy: string): AvisoLeido | null {
  const n = plano(texto);
  if (!n) return null;
  const esPlantilla =
    /para mantenimiento|valor del mantenimiento|cita de revision mensual|kit de tiempos|le recordamos su cita|es su cita/.test(n);
  if (!esPlantilla) return null;
  let tipo: AvisoLeido["tipo"] | null = null;
  if (/kit de tiempos/.test(n)) tipo = "kit_tiempos";
  else if (/revision mensual/.test(n)) tipo = "revision_mensual";
  else if (/mantenimiento/.test(n)) tipo = "mantenimiento_6000";
  if (!tipo) return null;
  const fecha = fechaNombrada(n, hoy);
  if (!fecha) return null;
  return { tipo, fecha, hora: horaDeAviso(texto, tipo) };
}

const CLASE_DE: Partial<Record<TipoCitaTaller, HechoFicha["clase"]>> = {
  revision_mensual: "revision",
  mantenimiento_6000: "full",
  kit_tiempos: "kit",
  atf: "atf",
};

export function clasePedida(texto: string): HechoFicha["clase"] | null {
  const n = plano(texto);
  if (/kit de tiempos|\bkit\b/.test(n)) return "kit";
  // El aceite de la caja manual no es el ATF de los 50.000 km.
  if (/\batf\b/.test(n)) return "atf";
  if (/aceite de transmision/.test(n) && !/manual/.test(n)) return "atf";
  if (/revision/.test(n) && !/mantenimiento/.test(n)) return "revision";
  if (/mantenimiento|full|6.?000|servicio/.test(n)) return "full";
  return null;
}

export function claseDeTipo(tipo: TipoCitaTaller): HechoFicha["clase"] | null {
  return CLASE_DE[tipo] ?? null;
}

const TIPO_DE: Record<HechoFicha["clase"], TipoCitaTaller> = {
  full: "mantenimiento_6000",
  revision: "revision_mensual",
  kit: "kit_tiempos",
  atf: "atf",
};

export function tipoDeClase(clase: HechoFicha["clase"] | null): TipoCitaTaller | null {
  return clase ? TIPO_DE[clase] : null;
}

/** La visita que el cliente dice que ya hizo, si está en la hoja. */
export function buscarHecho(texto: string, hechos: HechoFicha[], hoy: string): HechoFicha | null {
  const clase = clasePedida(texto);
  const n = plano(texto).replace(/\b\d{1,3}[.\s]?\d{3}\b/g, " ");
  const nombrada = fechaNombrada(n, hoy);
  const dia = nombrada
    ? Number(nombrada.slice(8, 10))
    : (() => {
        const m = n.match(/\b(\d{1,2})\b/);
        const num = m ? Number(m[1]) : null;
        return num != null && num >= 1 && num <= 31 ? num : null;
      })();
  const pool = clase ? hechos.filter((h) => h.clase === clase) : hechos;
  if (dia != null) {
    const porDia = pool.find((h) => Number(h.fecha.slice(8, 10)) === dia);
    if (porDia) return porDia;
    if (clase || nombrada) return null;
  }
  return pool[0] ?? null;
}
