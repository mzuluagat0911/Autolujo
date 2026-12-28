export type EntregaComercial = "enviado" | "entregado" | "leido" | "fallido";

const RANGO: Record<EntregaComercial, number> = {
  fallido: 0,
  enviado: 1,
  entregado: 2,
  leido: 3,
};

/** Meta manda sent, delivered, read o failed. No se baja un leído a entregado. */
export function entregaNueva(actual: string | null | undefined, estadoMeta: string): EntregaComercial | null {
  const mapa: Record<string, EntregaComercial> = {
    sent: "enviado",
    delivered: "entregado",
    read: "leido",
    failed: "fallido",
  };
  const siguiente = mapa[estadoMeta];
  if (!siguiente) return null;
  if (siguiente === "fallido") return actual === "fallido" ? null : "fallido";
  const previo = actual && actual in RANGO ? RANGO[actual as EntregaComercial] : 0;
  if (previo === 0 && actual === "fallido") return null;
  if (RANGO[siguiente] <= previo) return null;
  return siguiente;
}

export function idMensajeEnviado(json: unknown): string | null {
  const id = (json as { messages?: { id?: string }[] } | null)?.messages?.[0]?.id;
  return id?.trim() || null;
}

export type CobroMeta = {
  billable?: boolean;
  pricing_model?: string;
  type?: string;
  category?: string;
  subtype?: string;
};

/** Tarifas de Meta para Resto de Latinoamérica desde octubre de 2026, en dólares por mensaje entregado. */
const TARIFA_USD: Record<string, number> = {
  marketing: 0.074,
  marketing_lite: 0.074,
  utility: 0.0113,
  authentication: 0.0113,
  service: 0.0113,
};

/** Meta informa la categoría y si cobra. El valor en dólares sale de su tarifa publicada. */
export function cobroDeMeta(pricing: CobroMeta | null | undefined): {
  cobro_meta: CobroMeta;
  cobro_categoria: string | null;
  cobro_usd: number | null;
} | null {
  if (!pricing || typeof pricing !== "object") return null;
  const categoria = pricing.category?.trim().toLowerCase() || null;
  const tipo = pricing.type?.trim().toLowerCase() || "";
  const gratis =
    pricing.billable === false || tipo.startsWith("free") || pricing.subtype?.toLowerCase() === "free_tier";
  const tarifa = categoria ? TARIFA_USD[categoria] : undefined;
  return {
    cobro_meta: pricing,
    cobro_categoria: categoria,
    cobro_usd: gratis ? 0 : (tarifa ?? null),
  };
}
