import type { TemperaturaLead } from "./chats";

/**
 * Cadencia de Lucía. Las horas se cuentan desde el último mensaje del cliente.
 * 1 y 2 salen como texto libre dentro de las 24 horas. 3 es la única plantilla. 4 archiva.
 */
export const INTENTO_PLANTILLA = 3;
export const INTENTO_ARCHIVO = 4;
export const TOPE_PLANTILLAS_MES = 3;
export const DIAS_SIN_RESPUESTA = 7;
export const MARCA_FECHA_EQUIPO = "fecha_equipo";

const HORA = 60 * 60 * 1000;
const PANAMA = -5 * HORA;
const ABRE = 8;
const CIERRA = 18.5;
/** Margen para que el texto libre alcance a salir antes de que cierre la ventana. */
const LIMITE_LIBRE = 23 * HORA;

export function horasHastaSeguimiento(temperatura: TemperaturaLead, intento: number): number | null {
  if (intento === 1) return temperatura === "caliente" ? 3 : temperatura === "frio" ? 6 : 4;
  if (intento === 2) return 20;
  if (intento === INTENTO_PLANTILLA) return 48;
  if (intento === INTENTO_ARCHIVO) return 96;
  return null;
}

function horaPanama(ms: number): number {
  const d = new Date(ms + PANAMA);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}

function enHoraPanama(ms: number, hora: number, dias = 0): number {
  const d = new Date(ms + PANAMA);
  const base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + dias);
  return base + hora * HORA - PANAMA;
}

/** El cron de seguimientos corre de 8:00 a 18:30, hora de Panamá. */
const TURNO = HORA / 2;

function dentroDeHorario(ms: number): number {
  const turno = Math.ceil(ms / TURNO) * TURNO;
  const h = horaPanama(turno);
  if (h < ABRE) return enHoraPanama(turno, ABRE);
  if (h > CIERRA) return enHoraPanama(turno, ABRE, 1);
  return turno;
}

function ultimoTurnoAntes(ms: number): number {
  const turno = Math.floor(ms / TURNO) * TURNO;
  const h = horaPanama(turno);
  if (h < ABRE) return enHoraPanama(turno, CIERRA, -1);
  if (h > CIERRA) return enHoraPanama(turno, CIERRA);
  return turno;
}

/**
 * Cuándo sale el siguiente paso. Si un texto libre ya no cabe en las 24 horas,
 * se salta a la plantilla.
 */
export function proximoSeguimiento(opts: {
  temperatura: TemperaturaLead;
  intento: number;
  ultimoEntrante: string | null;
  ahora?: number;
}): { intento: number; at: string } {
  const ahora = opts.ahora ?? Date.now();
  const base = opts.ultimoEntrante ? new Date(opts.ultimoEntrante).getTime() : ahora;
  let intento = Math.max(1, opts.intento);
  if (intento > INTENTO_ARCHIVO) intento = INTENTO_ARCHIVO;

  while (intento < INTENTO_PLANTILLA) {
    const horas = horasHastaSeguimiento(opts.temperatura, intento)!;
    const minimo = ahora + (intento === 1 ? 0.5 : 3) * HORA;
    const limite = base + LIMITE_LIBRE;
    let at = dentroDeHorario(Math.max(base + horas * HORA, minimo));
    if (at > limite) at = ultimoTurnoAntes(limite);
    if (at >= minimo && at <= limite) return { intento, at: new Date(at).toISOString() };
    intento += 1;
  }

  const horas = horasHastaSeguimiento(opts.temperatura, intento)!;
  const espera = intento === INTENTO_ARCHIVO ? 48 : 12;
  const at = dentroDeHorario(Math.max(base + horas * HORA, ahora + espera * HORA));
  return { intento, at: new Date(at).toISOString() };
}

export function cabeTextoLibre(ultimoEntrante: string | null, ahora = Date.now()): boolean {
  if (!ultimoEntrante) return false;
  return ahora - new Date(ultimoEntrante).getTime() < 23.5 * HORA;
}

export function silencioLargo(ultimoEntrante: string | null, ahora = Date.now()): boolean {
  if (!ultimoEntrante) return true;
  return ahora - new Date(ultimoEntrante).getTime() > DIAS_SIN_RESPUESTA * 24 * HORA;
}

/** Inicio del mes en curso, hora de Panamá. */
export function inicioMesPanama(ahora = Date.now()): string {
  const d = new Date(ahora + PANAMA);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - PANAMA).toISOString();
}

/** Qué plantilla aprobada sale según cuántas lleva el cliente en el mes. */
export function plantillaDelMes(enviadas: number): number {
  return [2, 4, 7][Math.min(enviadas, 2)];
}
