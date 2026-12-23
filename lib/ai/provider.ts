import { createOpenRouter } from "@openrouter/ai-sdk-provider";

// Capa provider-agnostic. Hoy vía OpenRouter; mañana se cambia sin tocar el resto.
const apiKey = process.env.OPENROUTER_API_KEY ?? "";

export const openrouter = createOpenRouter({ apiKey });

// Modelos configurables por env — los afinamos con el benchmark de comprobantes.
// VISION          = lector por defecto (barato, rápido).
// VISION_FALLBACK = modelo más fuerte para comprobantes difíciles (confianza baja).
// TEXTO           = el agente conversacional / operativo.
export const MODELO_VISION = process.env.AI_MODEL_VISION ?? "google/gemini-2.5-flash";
export const MODELO_VISION_FALLBACK =
  process.env.AI_MODEL_VISION_FALLBACK ?? "anthropic/claude-haiku-4.5";
export const MODELO_TEXTO = process.env.AI_MODEL_TEXTO ?? "google/gemini-2.5-flash";
// COMERCIAL = agente de ventas (Lucía). Sonnet lee el chat completo y no
// cambia el día ni la sede cuando el cliente ya los dijo. Si no se setea,
// no hereda el Flash de cobranza.
export const MODELO_COMERCIAL = process.env.AI_MODEL_COMERCIAL ?? "anthropic/claude-sonnet-5.5";
// Si Sonnet no arma la respuesta, entra Flash. No hereda el de cobranza.
export const MODELO_COMERCIAL_FALLBACK =
  process.env.AI_MODEL_COMERCIAL_FALLBACK ?? "google/gemini-2.5-flash";
// ASISTENTE = el del equipo, dentro de la plataforma. Perilla aparte
// (AI_MODEL_ASISTENTE). No hereda el de cobranza: el equipo le pide
// investigar un carro, y Flash se queda corto.
export const MODELO_ASISTENTE =
  process.env.AI_MODEL_ASISTENTE ?? "anthropic/claude-sonnet-5.5";
// TALLER = WhatsApp de mantenimiento (+507 6623-6501). Haiku redacta corto
// y respeta la ficha. Flash entra solo si Haiku no arma la frase.
export const MODELO_TALLER = process.env.AI_MODEL_TALLER ?? "anthropic/claude-haiku-4.5";
export const MODELO_TALLER_FALLBACK =
  process.env.AI_MODEL_TALLER_FALLBACK ?? "google/gemini-2.5-flash";

/** Modelo para leer comprobantes (visión) — barato por defecto. */
export function modeloVision() {
  return openrouter(MODELO_VISION);
}

/** Modelo de respaldo para comprobantes difíciles (segunda opinión). */
export function modeloVisionFallback() {
  return openrouter(MODELO_VISION_FALLBACK);
}

/** Modelo para conversación / operativa del agente de cobranza (Claudia). */
export function modeloTexto() {
  return openrouter(MODELO_TEXTO);
}

/** Modelo del agente comercial (Lucía). Perilla aparte vía AI_MODEL_COMERCIAL. */
export function modeloComercial() {
  return openrouter(MODELO_COMERCIAL);
}

/** Segundo modelo de Lucía. Entra solo si el primero no arma la respuesta. */
export function modeloComercialFallback() {
  return openrouter(MODELO_COMERCIAL_FALLBACK);
}

/** Modelo del asistente interno del equipo. Perilla aparte vía AI_MODEL_ASISTENTE. */
export function modeloAsistente() {
  return openrouter(MODELO_ASISTENTE);
}

/** Modelo del WhatsApp de taller. Perilla aparte vía AI_MODEL_TALLER. */
export function modeloTaller() {
  return openrouter(MODELO_TALLER);
}

/** Si Haiku no redacta, habla Flash. No toca cobranza ni al asistente. */
export function modeloTallerFallback() {
  return openrouter(MODELO_TALLER_FALLBACK);
}
