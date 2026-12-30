// Asienta un desglose ya guardado: baja abono, extensión y acuerdo, y deja
// el cargo que separa esos pesos de la letra.

import { createServerSupabase } from "@/lib/supabase/server";
import {
  abonoQueBajaPlanRestante,
  asegurarCargoRecargoDelPago,
  asegurarCargosAcuerdoDelPago,
  asegurarCargosConceptoDelPago,
  pagoEsAltaContrato,
} from "./aplicar-pago";
import { asegurarLetraAdelantada } from "./devengo";
import { motivoExtensionDe, tomarSaldoExtension } from "./extension";
import { fechaContable } from "./fecha";
import { sincronizarSalidaReasignada } from "./salidas-aplicar";
import type { TipoObligacion } from "./types";

type Linea = {
  tipo: string;
  aplicado: number;
  etiqueta?: string;
  ref?: string;
};

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function esAbono(tipo: string): boolean {
  return tipo === "abono" || tipo === "abono_inicial" || tipo === "afiliacion";
}

export async function asentarAsignacionesGuardadas(opts: {
  pagoId: string;
  contratoId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const pagoId = String(opts.pagoId ?? "").trim();
  const contratoId = String(opts.contratoId ?? "").trim();
  if (!pagoId || !contratoId) return { ok: false, error: "Faltan datos." };

  const sb = createServerSupabase();
  const { data: p, error } = await sb
    .from("pagos")
    .select("id, contrato_id, pagado_at, notas, asignaciones")
    .eq("id", pagoId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!p || (p as { contrato_id: string | null }).contrato_id !== contratoId) {
    return { ok: false, error: "El pago no pertenece a este contrato." };
  }

  const raw = (p as { asignaciones?: unknown }).asignaciones;
  const prev =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as { asignaciones?: Linea[]; sobrante?: number; totalAplicado?: number; origen?: string })
      : null;
  if (!prev?.asignaciones?.length) return { ok: true };
  const asignaciones: Linea[] = (prev.asignaciones ?? []).map((a) => ({
    tipo: a.tipo,
    aplicado: r2(Number(a.aplicado) || 0),
    etiqueta: a.etiqueta,
    ref: a.ref,
  }));
  const payload = {
    asignaciones,
    sobrante: r2(Number(prev?.sobrante) || 0),
    totalAplicado: r2(Number(prev?.totalAplicado) || asignaciones.reduce((s, a) => s + a.aplicado, 0)),
    ...(prev?.origen ? { origen: prev.origen } : {}),
  };

  const { data: planes } = await sb
    .from("acuerdos")
    .select("id, saldo, descripcion")
    .eq("contrato_id", contratoId)
    .eq("activo", true)
    .order("created_at", { ascending: true });
  const vivos = (planes ?? []) as { id: string; saldo: number; descripcion: string | null }[];
  const altaContrato = pagoEsAltaContrato({
    asignaciones: raw,
    notas: (p as { notas: string | null }).notas,
  });
  const planAbono = vivos.find((a) => /abono\s*inicial/i.test(a.descripcion ?? ""));
  if (!altaContrato && planAbono && asignaciones.some((a) => esAbono(a.tipo))) {
    for (const a of asignaciones) {
      if (!esAbono(a.tipo)) continue;
      a.tipo = "abono_inicial";
      a.ref = planAbono.id;
    }
  }
  const restoAbono = abonoQueBajaPlanRestante({
    altaContrato,
    aplicado: asignaciones.filter((a) => esAbono(a.tipo)).reduce((s, a) => s + a.aplicado, 0),
  });
  if (restoAbono > 0.009 && planAbono) {
    const saldo = Math.max(Number(planAbono.saldo) || 0, 0);
    const take = r2(Math.min(saldo, restoAbono));
    const nuevo = r2(saldo - take);
    await sb.from("acuerdos").update({ saldo: nuevo, activo: nuevo > 0.009 }).eq("id", planAbono.id);
    planAbono.saldo = nuevo;
  }

  const lineasConPlan: Linea[] = [];
  for (const a of asignaciones) {
    // El alta ya cargó piratería o área geográfica como cargo. Ese pago no baja
    // la extensión que quedó para después.
    if (!altaContrato && motivoExtensionDe(a.tipo)) {
      const { partes, resto } = tomarSaldoExtension(a.tipo, a.aplicado, vivos);
      for (const parte of partes) {
        const plan = vivos.find((p) => p.id === parte.ref);
        const saldo = Math.max(Number(plan?.saldo) || 0, 0);
        await sb.from("acuerdos").update({ saldo, activo: saldo > 0.009 }).eq("id", parte.ref);
        lineasConPlan.push({
          tipo: a.tipo,
          aplicado: parte.aplicado,
          etiqueta: parte.descripcion,
          ref: parte.ref,
        });
      }
      if (resto > 0.009) lineasConPlan.push({ tipo: a.tipo, aplicado: resto, etiqueta: a.etiqueta });
      continue;
    }
    if (a.tipo !== "acuerdo") {
      lineasConPlan.push(a);
      continue;
    }
    let resto = a.aplicado;
    for (const plan of vivos) {
      if (resto <= 0.009) break;
      if (/abono\s*inicial/i.test(plan.descripcion ?? "")) continue;
      if (planAbono && plan.id === planAbono.id) continue;
      const saldo = Math.max(Number(plan.saldo) || 0, 0);
      if (saldo <= 0.009) continue;
      const take = r2(Math.min(saldo, resto));
      const nuevo = r2(saldo - take);
      await sb.from("acuerdos").update({ saldo: nuevo, activo: nuevo > 0.009 }).eq("id", plan.id);
      plan.saldo = nuevo;
      lineasConPlan.push({ ...a, aplicado: take, ref: plan.id });
      resto = r2(resto - take);
    }
    if (resto > 0.009) lineasConPlan.push({ ...a, aplicado: resto, ref: undefined });
  }

  payload.asignaciones = lineasConPlan;
  const { error: errUp } = await sb.from("pagos").update({ asignaciones: payload }).eq("id", pagoId);
  if (errUp) return { ok: false, error: errUp.message };

  const lineasPago = lineasConPlan.map((a) => ({
    tipo: a.tipo as TipoObligacion,
    aplicado: a.aplicado,
    etiqueta: a.etiqueta,
    ref: a.ref,
  }));
  const fechaPago = fechaContable((p as { pagado_at: string }).pagado_at);
  await asegurarCargoRecargoDelPago({
    contratoId,
    pagoId,
    fecha: fechaPago,
    asignaciones: lineasPago,
  });
  await asegurarCargosConceptoDelPago({
    contratoId,
    pagoId,
    fecha: fechaPago,
    asignaciones: lineasPago,
  });
  const espejo = await asegurarCargosAcuerdoDelPago({
    contratoId,
    pagoId,
    fecha: fechaPago,
    asignaciones: lineasPago,
  });
  await asegurarLetraAdelantada({ contratoId, asignaciones: lineasPago });
  await sincronizarSalidaReasignada({
    pagoId,
    contratoId,
    lineas: lineasConPlan,
    fecha: fechaPago,
    avalPor: "reasignacion",
  });
  if (!espejo.ok) {
    return { ok: false, error: `El pago quedó reasignado, pero el cargo del acuerdo no se pudo crear: ${espejo.error}` };
  }
  return { ok: true };
}
