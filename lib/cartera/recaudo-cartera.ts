// Recaudo de cartera: misma regla exacta que el Informe diario e Informe general
// (corte de mediodía 12:00 Panamá, cierres extendidos de fin de mes por empresa,
// pagos con contrato conciliado/manual + pagos de ex clientes manuales EX_CLIENTE).

import { createServerSupabase } from "@/lib/supabase/server";
import { listarCierresMes } from "./cierres-mes";
import { siglaEmpresa } from "./empresa";
import { sumarDias } from "./fecha";
import { exClienteIdDeNotas, fechaInformeCartera } from "./informe-mes";
import { PAGADO } from "./pagos-dia";

export type PagoRecaudo = {
  fecha: string;
  monto: number;
  /** Código de empresa en base (AUTOLUJO / KOWUA / GOLD) o "—". */
  empresa: string;
  empresaId: string | null;
};

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

type EmpresaRef = { codigo?: string | null } | { codigo?: string | null }[] | null;

type PagoRow = {
  contrato_id: string | null;
  fecha: string;
  pagado_at: string | null;
  monto: number | null;
  notas: string | null;
  contrato:
    | {
        empresa_id: string | null;
        empresa: EmpresaRef;
        vehiculo:
          | { empresa_id?: string | null; empresa?: EmpresaRef }
          | { empresa_id?: string | null; empresa?: EmpresaRef }[]
          | null;
      }
    | {
        empresa_id: string | null;
        empresa: EmpresaRef;
        vehiculo:
          | { empresa_id?: string | null; empresa?: EmpresaRef }
          | { empresa_id?: string | null; empresa?: EmpresaRef }[]
          | null;
      }[]
    | null;
};

/**
 * Todos los pagos que cuentan para la meta / panel de cartera en el rango.
 * Usa exactamente la misma fecha contable que los informes Excel:
 * corte 12:00 Panamá + cierres mensuales por empresa + ex clientes manuales.
 */
export async function pagosRecaudoEntre(desde: string, hasta: string): Promise<PagoRecaudo[]> {
  const sb = createServerSupabase();
  const cierres = await listarCierresMes();
  const tope = sumarDias(hasta, 1);

  const out: PagoRecaudo[] = [];
  const exSinContrato: {
    exId: string;
    fechaGuardada: string;
    pagadoAt: string | null;
    monto: number;
  }[] = [];

  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await sb
      .from("pagos")
      .select(
        "contrato_id, fecha, pagado_at, monto, notas, contrato:contratos(empresa_id, empresa:empresas(codigo), vehiculo:vehiculos(empresa_id, empresa:empresas(codigo)))",
      )
      .gte("fecha", desde)
      .lte("fecha", tope)
      .in("estado_conciliacion", [...PAGADO])
      .order("id", { ascending: true })
      .range(offset, offset + 999);
    if (error) throw error;
    const chunk = (data ?? []) as unknown as PagoRow[];
    for (const p of chunk) {
      const fechaGuardada = String(p.fecha).slice(0, 10);
      const monto = Number(p.monto) || 0;
      if (!p.contrato_id) {
        const exId = exClienteIdDeNotas(p.notas);
        if (exId) {
          exSinContrato.push({ exId, fechaGuardada, pagadoAt: p.pagado_at, monto });
        }
        continue;
      }
      const c = uno(p.contrato);
      const veh = uno(c?.vehiculo);
      const empCodigo =
        (uno(c?.empresa)?.codigo ?? uno(veh?.empresa)?.codigo ?? "").trim().toUpperCase();
      const fechaContable = fechaInformeCartera(p.pagado_at, fechaGuardada, empCodigo, cierres);
      if (fechaContable < desde || fechaContable > hasta) continue;
      out.push({
        fecha: fechaContable,
        monto,
        empresa: empCodigo || "—",
        empresaId: c?.empresa_id ?? veh?.empresa_id ?? null,
      });
    }
    if (chunk.length < 1000) break;
  }

  if (exSinContrato.length) {
    const exIds = [...new Set(exSinContrato.map((x) => x.exId))];
    const { data: exRows } = await sb
      .from("ex_clientes")
      .select("id, empresa_id, empresa:empresas(codigo)")
      .in("id", exIds);
    const porEx = new Map<string, { empresa: string; empresaId: string | null }>();
    for (const r of exRows ?? []) {
      const emp = uno(r.empresa as EmpresaRef);
      const codigo = (emp?.codigo ?? "").trim().toUpperCase();
      if (codigo) {
        porEx.set(String(r.id), {
          empresa: codigo,
          empresaId: (r.empresa_id as string | null) ?? null,
        });
      }
    }
    for (const x of exSinContrato) {
      const info = porEx.get(x.exId);
      if (!info) continue;
      const fechaContable = fechaInformeCartera(x.pagadoAt, x.fechaGuardada, info.empresa, cierres);
      if (fechaContable < desde || fechaContable > hasta) continue;
      out.push({
        fecha: fechaContable,
        monto: x.monto,
        empresa: info.empresa,
        empresaId: info.empresaId,
      });
    }
  }

  return out;
}

/** Suma bruta de ingresos de cartera (meta del Resumen). */
export async function sumaRecaudoEntre(desde: string, hasta: string): Promise<number> {
  const filas = await pagosRecaudoEntre(desde, hasta);
  return r2(filas.reduce((a, p) => a + p.monto, 0));
}

export function filtroEmpresaRecaudo(
  filas: PagoRecaudo[],
  empresaIds: string[] | null,
): PagoRecaudo[] {
  if (!empresaIds?.length) return filas;
  const set = new Set(empresaIds);
  return filas.filter((p) => p.empresaId && set.has(p.empresaId));
}

export function siglaDeCodigoEmpresa(codigo: string): string {
  return siglaEmpresa(codigo) || codigo || "—";
}
