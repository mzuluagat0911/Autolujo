// Frase fija. Sale tal cual si el modelo no está, y es el límite de lo que el modelo puede decir.

import { fechaConDia } from "@/lib/cartera/fecha";
import { etiquetaTipoCita, type TipoCitaTaller } from "../agenda";
import type { Decision, HechoFicha } from "./decidir";

export type ContextoFrase = {
  decision: Decision;
  servicio: string | null;
  tipo: TipoCitaTaller | null;
  hora: string | null;
  sede: string | null;
  avisoFecha: string | null;
  avisoPasada: boolean;
  agendo: boolean;
  fechaAgenda: string | null;
  festivo: string | null;
  hecho: HechoFicha | null;
  mismoServicio: boolean;
  preguntaTipo: TipoCitaTaller | null;
};

export function horaHablada(hora: string | null, tipo: TipoCitaTaller | null): string | null {
  const h = (hora ?? "").replace(/\s+/g, " ").trim();
  if (/entre\s*9/i.test(h) || (tipo === "mantenimiento_6000" && !h)) return "de 9:00 a. m. a 2:00 p. m.";
  if (/8[:.]30/i.test(h) || (tipo === "revision_mensual" && !h)) return "de 8:30 a. m. a 3:00 p. m.";
  if (/^entre /i.test(h)) return "de 9:00 a. m. a 2:00 p. m.";
  if (/^de /i.test(h)) return h.replace(/a\.m\./gi, "a. m.").replace(/p\.m\./gi, "p. m.");
  return h || null;
}

/** "viernes 18 de diciembre, de 9:00 a. m. a 2:00 p. m." Nunca "a las de". */
export function fraseCuando(fecha: string, hora: string | null, tipo: TipoCitaTaller | null): string {
  const dia = fechaConDia(fecha);
  const hablada = horaHablada(hora, tipo);
  if (!hablada) return dia;
  if (/^(de |entre )/i.test(hablada)) return `${dia}, ${hablada}`;
  return `${dia} a las ${hablada}`;
}

function servicioDe(ctx: ContextoFrase): string {
  if (ctx.servicio) return ctx.servicio.toLowerCase();
  if (ctx.tipo) return etiquetaTipoCita(ctx.tipo).toLowerCase();
  return "cita de taller";
}

function donde(ctx: ContextoFrase): string {
  return ctx.sede ? `, en ${ctx.sede}` : "";
}

function datoDelServicio(tipo: TipoCitaTaller | null): string {
  if (tipo === "revision_mensual") {
    return "La revisión mensual es una vez al mes. No es el mantenimiento de los 6.000 km. El horario es de 8:30 a. m. a 3:00 p. m.";
  }
  if (tipo === "mantenimiento_6000") {
    return "El mantenimiento es cada 6.000 km. Son $60 de contado. Si tiene la promoción, no paga. El horario es de 9:00 a. m. a 2:00 p. m.";
  }
  if (tipo === "kit_tiempos") {
    return "El kit de tiempos va la primera vez a los 100.000 km y después cada 60.000. No es la revisión mensual ni el mantenimiento de los 6.000 km.";
  }
  if (tipo === "atf") {
    return "El aceite ATF va a los 50.000 km. No es el mantenimiento de los 6.000 km.";
  }
  return "La revisión mensual es una vez al mes. El mantenimiento es cada 6.000 km. El kit de tiempos va a los 100.000 y después cada 60.000.";
}

export function redactar(ctx: ContextoFrase): string {
  const servicio = servicioDe(ctx);
  const cuando = ctx.fechaAgenda ? fraseCuando(ctx.fechaAgenda, ctx.hora, ctx.tipo) : null;
  const aviso = ctx.avisoFecha && !ctx.avisoPasada ? fraseCuando(ctx.avisoFecha, ctx.hora, ctx.tipo) : null;
  const sitio = donde(ctx);

  if (ctx.agendo && cuando) {
    const avisoFestivo = ctx.festivo && ctx.decision.fecha
      ? `El ${fechaConDia(ctx.decision.fecha)} es ${ctx.festivo} y el taller no abre. `
      : "";
    return `${avisoFestivo}Listo. Quedó agendada su ${servicio} para el ${cuando}${sitio}.`;
  }

  if (ctx.decision.intencion === "ya_hecho") {
    const hecho = ctx.hecho
      ? `En la hoja figura ${ctx.hecho.titulo.toLowerCase()} el ${fechaConDia(ctx.hecho.fecha)}.`
      : "Recibí que ya se lo hicieron. Néstor lo revisa en la hoja y no le dejo otra cita por ese trabajo.";
    if (aviso && !ctx.mismoServicio) {
      return `${hecho} Su ${servicio} sigue para el ${aviso}${sitio}. Si le queda, me confirma.`;
    }
    return hecho;
  }

  if (ctx.decision.intencion === "saludo") {
    if (aviso) {
      return `Buen día. Su ${servicio} es el ${aviso}${sitio}. Si le queda ese día, me confirma. Si prefiere otro, escríbalo.`;
    }
    return "Buen día. Dígame qué día le queda y se la dejo.";
  }

  if (ctx.decision.intencion === "rechaza") {
    return "Entendido. No dejamos la cita. Cuando pueda, nos escribe y la coordinamos.";
  }

  if (ctx.decision.intencion === "pregunta") {
    const dato = datoDelServicio(ctx.preguntaTipo ?? ctx.tipo);
    if (aviso && ctx.preguntaTipo && ctx.tipo && ctx.preguntaTipo !== ctx.tipo) {
      return `${dato} Aparte, su ${servicio} sigue para el ${aviso}${sitio}.`;
    }
    if (aviso) return `${dato} Su ${servicio} está para el ${aviso}${sitio}.`;
    return dato;
  }

  if (ctx.decision.intencion === "mueve" && !ctx.agendo) {
    return aviso
      ? `Ese día ya pasó. Su ${servicio} está para el ${aviso}${sitio}. Si prefiere otro, escríbalo.`
      : "Ese día ya pasó. Dígame qué día le queda y se la dejo.";
  }

  if (ctx.decision.intencion === "confirma" && !ctx.agendo) {
    if (ctx.avisoPasada || !ctx.avisoFecha) return "Ese aviso ya pasó. Dígame qué día le queda y se la dejo.";
    return "Recibí su mensaje. Néstor le confirma la cita en un momento.";
  }

  if (aviso) {
    return `¿Me confirma si puede venir el ${aviso}${sitio}? Si prefiere otro día, escríbalo.`;
  }
  return "Dígame qué día le queda y se la dejo.";
}
