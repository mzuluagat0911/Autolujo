// Cierres mensuales de cartera (corte extendido por empresa al cerrar el mes).

import { createServerSupabase } from "@/lib/supabase/server";
import { finMes, inicioMes } from "./fecha";
import { mesClave } from "./metas-cobranza";

export type CierreMesCartera = {
  /** Mes que se cierra (YYYY-MM-01). Los pagos hasta la hora de corte caen en finMes(mes). */
  mes: string;
  /** Día en que ocurre el corte extendido (normalmente el 1 del mes siguiente). */
  fechaCorte: string;
  /** Hora de corte Panamá HH:MM (inclusivo) para AUTOLUJO. */
  horaAutolujo: string;
  /** Hora de corte Panamá HH:MM (inclusivo) para KOWUA. */
  horaKowua: string;
  /** Hora de corte Panamá HH:MM (inclusivo) para GOLD. */
  horaGold: string;
  nota: string | null;
  updatedAt: string | null;
};

/** Respaldo inicial de noviembre 2026 mientras se aplica la migración 0070. */
const CIERRES_BASE: CierreMesCartera[] = [
  {
    mes: "2026-11-01",
    fechaCorte: "2026-12-01",
    horaAutolujo: "18:09",
    horaKowua: "18:02",
    horaGold: "18:05",
    nota: "Cierre noviembre 2026",
    updatedAt: null,
  },
];

const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function horaValida(h: string): boolean {
  return RE_HORA.test(h.trim());
}

/** Último día del mes cerrado (donde caen los pagos del cierre). */
export function diaDestinoCierre(cierre: CierreMesCartera): string {
  return finMes(inicioMes(cierre.mes));
}

export async function listarCierresMes(limite = 24): Promise<CierreMesCartera[]> {
  try {
    const sb = createServerSupabase();
    const { data, error } = await sb
      .from("cierres_mes_cartera")
      .select("mes, fecha_corte, hora_autolujo, hora_kowua, hora_gold, nota, updated_at")
      .order("mes", { ascending: false })
      .limit(limite);
    if (error) {
      if (/cierres_mes_cartera|does not exist|schema cache/i.test(error.message)) {
        return CIERRES_BASE;
      }
      return CIERRES_BASE;
    }
    const filas: CierreMesCartera[] = ((data ?? []) as {
      mes: string;
      fecha_corte: string;
      hora_autolujo: string;
      hora_kowua: string;
      hora_gold: string;
      nota: string | null;
      updated_at: string | null;
    }[]).map((r) => ({
      mes: String(r.mes).slice(0, 10),
      fechaCorte: String(r.fecha_corte).slice(0, 10),
      horaAutolujo: String(r.hora_autolujo ?? "12:00").slice(0, 5),
      horaKowua: String(r.hora_kowua ?? "12:00").slice(0, 5),
      horaGold: String(r.hora_gold ?? "12:00").slice(0, 5),
      nota: r.nota,
      updatedAt: r.updated_at,
    }));
    // Si la tabla existe pero aún no tiene noviembre 2026, asegurar el respaldo.
    for (const base of CIERRES_BASE) {
      if (!filas.some((f) => f.mes === base.mes)) filas.push(base);
    }
    filas.sort((a, b) => (a.mes < b.mes ? 1 : -1));
    return filas;
  } catch {
    return CIERRES_BASE;
  }
}

export async function upsertCierreMes(opts: {
  mes: string;
  fechaCorte: string;
  horaAutolujo: string;
  horaKowua: string;
  horaGold: string;
  nota?: string | null;
  creadoPor?: string | null;
}): Promise<{ ok: boolean; msg: string }> {
  const mes = mesClave(opts.mes);
  const fechaCorte = opts.fechaCorte.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaCorte)) {
    return { ok: false, msg: "Indica la fecha de corte (AAAA-MM-DD)." };
  }
  const al = opts.horaAutolujo.trim().slice(0, 5);
  const kw = opts.horaKowua.trim().slice(0, 5);
  const gd = opts.horaGold.trim().slice(0, 5);
  if (!horaValida(al) || !horaValida(kw) || !horaValida(gd)) {
    return { ok: false, msg: "Las horas deben tener formato HH:MM (24 horas, ej. 18:05)." };
  }

  const sb = createServerSupabase();
  const { error } = await sb.from("cierres_mes_cartera").upsert(
    {
      mes,
      fecha_corte: fechaCorte,
      hora_autolujo: al,
      hora_kowua: kw,
      hora_gold: gd,
      nota: opts.nota?.trim() || null,
      creado_por: opts.creadoPor ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "mes" },
  );
  if (error) {
    if (/cierres_mes_cartera|does not exist|schema cache/i.test(error.message)) {
      return {
        ok: false,
        msg: "Falta aplicar la migración 0070 en Supabase (tabla cierres_mes_cartera).",
      };
    }
    return { ok: false, msg: error.message };
  }
  return { ok: true, msg: "Cierre de mes guardado." };
}
