// Ingreso de la empresa (intereses del banco y otros). No es un pago de carro.

import { createServerSupabase } from "@/lib/supabase/server";
import { empresaInforme } from "./informe-mes";

export const CONCEPTO_INGRESO_BASE = "Intereses bancos";

export type IngresoEmpresa = {
  id: string;
  fecha: string;
  monto: number;
  concepto: string;
  empresa: string;
};

const EMPRESAS = ["AUTOLUJO", "KOWUA", "GOLD"] as const;
export type CodigoEmpresaIngreso = (typeof EMPRESAS)[number];

export function esCodigoEmpresaIngreso(v: string): v is CodigoEmpresaIngreso {
  return (EMPRESAS as readonly string[]).includes(v);
}

function faltaTabla(message: string): boolean {
  return /ingresos_empresa|schema cache|could not find the table/i.test(message);
}

export async function ingresosEmpresa(desde?: string, hasta?: string): Promise<{
  filas: IngresoEmpresa[];
  conceptos: string[];
  error: string | null;
}> {
  const sb = createServerSupabase();
  let q = sb
    .from("ingresos_empresa")
    .select("id, fecha, monto, concepto, empresa:empresas(codigo)")
    .order("fecha", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200);
  if (desde) q = q.gte("fecha", desde);
  if (hasta) q = q.lte("fecha", hasta);
  const { data, error } = await q;
  if (error) {
    if (faltaTabla(error.message)) {
      return { filas: [], conceptos: [CONCEPTO_INGRESO_BASE], error: "Falta aplicar la migración 0069." };
    }
    return { filas: [], conceptos: [CONCEPTO_INGRESO_BASE], error: error.message };
  }
  const filas = ((data ?? []) as unknown as {
    id: string;
    fecha: string;
    monto: number | string;
    concepto: string;
    empresa: { codigo: string } | { codigo: string }[] | null;
  }[]).map((r) => {
    const emp = Array.isArray(r.empresa) ? r.empresa[0] : r.empresa;
    return {
      id: r.id,
      fecha: String(r.fecha).slice(0, 10),
      monto: Number(r.monto),
      concepto: r.concepto,
      empresa: empresaInforme(emp?.codigo),
    };
  });
  const conceptos = [...new Set([CONCEPTO_INGRESO_BASE, ...filas.map((f) => f.concepto)])];
  return { filas, conceptos, error: null };
}

export async function crearIngresoEmpresa(input: {
  empresa: CodigoEmpresaIngreso;
  fecha: string;
  monto: number;
  concepto: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const concepto = input.concepto.trim().replace(/\s+/g, " ");
  if (concepto.length < 2 || concepto.length > 80) {
    return { ok: false, error: "El concepto tiene que tener entre 2 y 80 caracteres." };
  }
  if (!Number.isFinite(input.monto) || input.monto <= 0) {
    return { ok: false, error: "El valor tiene que ser mayor que cero." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.fecha)) {
    return { ok: false, error: "La fecha no es válida." };
  }
  const sb = createServerSupabase();
  const { data: emp, error: empErr } = await sb
    .from("empresas")
    .select("id")
    .eq("codigo", input.empresa)
    .maybeSingle();
  if (empErr) return { ok: false, error: empErr.message };
  const empresaId = (emp as { id: string } | null)?.id;
  if (!empresaId) return { ok: false, error: "No encontré esa empresa." };
  const { data: creado, error } = await sb
    .from("ingresos_empresa")
    .insert({
      empresa_id: empresaId,
      fecha: input.fecha,
      monto: Math.round(input.monto * 100) / 100,
      concepto,
    })
    .select("id")
    .single();
  if (error) {
    if (faltaTabla(error.message)) return { ok: false, error: "Falta aplicar la migración 0069." };
    return { ok: false, error: error.message };
  }
  const id = (creado as { id: string } | null)?.id;
  if (!id) return { ok: false, error: "Se guardó, pero no pude abrir el recibo." };
  return { ok: true, id };
}
