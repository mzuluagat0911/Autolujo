import { generateObject } from "ai";
import type { z } from "zod";
import {
  MODELO_TEXTO,
  MODELO_TEXTO_FALLBACK,
  modeloTexto,
  opcionesModelo,
  razonamientoObligatorio,
  temperaturaModelo,
} from "./provider";

export type TurnoClaudia = { direccion: "in" | "out"; texto: string };
type MensajeModelo = { role: "user" | "assistant"; content: string };

/** El webhook espera 20 s la ráfaga y tiene 120 s en total. */
const TOPE_POR_MODELO_MS = 30_000;

/** El prompt fijo va solo para que se pueda cachear. El contexto del cliente abre el turno. */
export function mensajesClaudia(contexto: string, historial: TurnoClaudia[]): MensajeModelo[] {
  const turnos: MensajeModelo[] = historial
    .filter((m) => m.texto.trim())
    .map((m) => ({ role: m.direccion === "in" ? "user" : "assistant", content: m.texto }));
  const mensajes: MensajeModelo[] = [
    { role: "user", content: `CONTEXTO DEL SISTEMA. No es un mensaje del cliente.\n${contexto}` },
    ...turnos,
  ];
  if (mensajes[mensajes.length - 1].role === "assistant") {
    mensajes.push({ role: "user", content: "Responde al último mensaje del cliente." });
  }
  return mensajes;
}

/** Si el modelo razona siempre, ese razonamiento también sale del límite. */
export function topeSalidaClaudia(modelo: string): number {
  return razonamientoObligatorio(modelo) ? 2400 : 1000;
}

export function detalleErrorClaudia(e: unknown): string {
  if (!(e instanceof Error)) return String(e).slice(0, 200);
  const extra = e as Error & { finishReason?: string; statusCode?: number };
  return [e.message, extra.statusCode, extra.finishReason]
    .filter(Boolean)
    .join(" | ")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

/** Un intento con el modelo principal y, si falla, uno con el de respaldo. */
export async function conRespaldoClaudia<T>(
  pedir: (modelo: string) => Promise<T>,
  principal = MODELO_TEXTO,
  respaldo = MODELO_TEXTO_FALLBACK,
): Promise<T> {
  try {
    return await pedir(principal);
  } catch (e) {
    const primero = `${principal}: ${detalleErrorClaudia(e)}`;
    console.error("[claudia] turno:", primero);
    try {
      return await pedir(respaldo);
    } catch (e2) {
      const segundo = `${respaldo}: ${detalleErrorClaudia(e2)}`;
      console.error("[claudia] turno, modelo de respaldo:", segundo);
      throw new Error(`${primero} // ${segundo}`);
    }
  }
}

export function generarTurnoClaudia<T extends { mensaje: string }>(opts: {
  schema: z.ZodType<T>;
  system: string;
  contexto: string;
  historial: TurnoClaudia[];
}): Promise<T> {
  const messages = mensajesClaudia(opts.contexto, opts.historial);
  return conRespaldoClaudia(async (modelo) => {
    const { object } = await generateObject({
      model: modeloTexto(modelo),
      schema: opts.schema,
      system: opts.system,
      messages,
      maxOutputTokens: topeSalidaClaudia(modelo),
      providerOptions: opcionesModelo(modelo),
      ...temperaturaModelo(modelo, 0.4),
      maxRetries: 1,
      timeout: TOPE_POR_MODELO_MS,
    });
    const respuesta = object as T;
    if (!respuesta.mensaje.trim()) throw new Error("El modelo devolvió un mensaje vacío.");
    return respuesta;
  });
}
