import type { ConversacionLista } from "./types";
import { siglaEmpresa } from "@/lib/cartera/empresa";

export function esExCliente(c: { etiqueta?: string | null; motivo_escalada?: string | null }): boolean {
  return /^ex cliente\b/i.test(c.etiqueta ?? "") || /\bex cliente\b/i.test(c.motivo_escalada ?? "");
}

export function tituloConv(c: Pick<ConversacionLista, "vehiculo" | "etiqueta">): string {
  if (c.vehiculo) {
    const emp = siglaEmpresa(c.vehiculo.empresa?.codigo);
    return `${emp ? emp + " · " : ""}Carro ${c.vehiculo.numero}`;
  }
  return c.etiqueta ?? "Sin carro asignado";
}

/** "AL 53", "53 AL", "KW·152", "carro 152" → { sigla?, numero }. */
export function parseBusquedaCarro(q: string): { sigla: string | null; numero: string | null } {
  const t = q.trim().toLowerCase().replace(/[·•._\-]+/g, " ").replace(/\s+/g, " ");
  if (!t) return { sigla: null, numero: null };
  const m1 = /^(al|kw|gd)\s+(?:carro\s+)?([a-z0-9]+)$/i.exec(t);
  if (m1) return { sigla: m1[1]!.toUpperCase(), numero: m1[2]!.toUpperCase() };
  const m2 = /^(?:carro\s+)?([a-z0-9]+)\s+(al|kw|gd)$/i.exec(t);
  if (m2) return { sigla: m2[2]!.toUpperCase(), numero: m2[1]!.toUpperCase() };
  const m3 = /^(al|kw|gd)\s*([a-z0-9]+)$/i.exec(t.replace(/\s+/g, ""));
  if (m3 && m3[2] && m3[2].length <= 4) {
    return { sigla: m3[1]!.toUpperCase(), numero: m3[2]!.toUpperCase() };
  }
  const m4 = /^(?:carro\s+)?([a-z]?\d{1,4}[a-z]?)$/i.exec(t);
  if (m4) return { sigla: null, numero: m4[1]!.toUpperCase() };
  return { sigla: null, numero: null };
}

/**
 * Busca por texto libre O por "AL 53" / "53 KW".
 * Antes "AL 53" no calzaba con el título "AL · Carro 53" (el orden y el "Carro" lo rompían).
 */
export function coincideBusquedaConversacion(
  c: Pick<ConversacionLista, "wa_numero" | "etiqueta" | "ultimo_texto" | "cliente" | "vehiculo">,
  q: string,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    tituloConv(c),
    c.cliente?.nombre ?? "",
    c.wa_numero,
    c.etiqueta ?? "",
    c.ultimo_texto ?? "",
    c.vehiculo?.numero ?? "",
    siglaEmpresa(c.vehiculo?.empresa?.codigo),
  ]
    .join(" ")
    .toLowerCase();
  if (hay.includes(needle)) return true;

  const tokens = needle.replace(/[·•._\-]+/g, " ").split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => hay.includes(t))) return true;

  const parsed = parseBusquedaCarro(q);
  if (!parsed.numero) return false;
  const num = (c.vehiculo?.numero ?? "").toUpperCase();
  const numEtiqueta = (c.etiqueta ?? "").toUpperCase().replace(/^CARRO\s+/i, "").trim();
  const numOk =
    num === parsed.numero ||
    numEtiqueta === parsed.numero ||
    num.replace(/^G/, "") === parsed.numero.replace(/^G/, "");
  if (!numOk) return false;
  if (!parsed.sigla) return true;
  return siglaEmpresa(c.vehiculo?.empresa?.codigo) === parsed.sigla;
}

export function placaConv(c: Pick<ConversacionLista, "vehiculo" | "etiqueta">): string {
  if (c.vehiculo?.numero) return c.vehiculo.numero;
  if (c.etiqueta) {
    const digits = c.etiqueta.replace(/\D/g, "").slice(0, 4);
    return digits || "—";
  }
  return "—";
}

export function tiempoRelativo(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const ahora = Date.now();
  const diff = ahora - d.getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "ahora";
  if (min < 60) return `${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} h`;
  const dias = Math.floor(hrs / 24);
  if (dias < 7) return `${dias} d`;
  return d.toLocaleDateString("es-PA", { day: "2-digit", month: "short" });
}

export function horaMensaje(iso: string): string {
  return new Date(iso).toLocaleString("es-PA", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatSaldo(n: number | null): string {
  if (n == null) return "—";
  return `$${n.toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function telefonoBonito(wa: string): string {
  const digits = wa.replace(/\D/g, "");
  if (digits.startsWith("507") && digits.length === 11) {
    return `+507 ${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  return `+${digits}`;
}
