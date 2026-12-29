"use server";

import { revalidatePath } from "next/cache";
import { invalidarLecturaEstados } from "@/lib/cartera/estado-cuenta-cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama, pagadoAtDesdeForm, fechaContable } from "@/lib/cartera/fecha";
import { enviarEstadoCuentaPrueba } from "@/lib/cartera/envios";
import type { FrecuenciaAcuerdo } from "@/lib/cartera/acuerdo";
import { fechaConDiaSemana } from "@/lib/cartera/acuerdo";
import {
  historialPagosContrato,
  type PagoHistorial,
} from "@/lib/cartera/historial-pagos";
import {
  abonoQueBajaPlanRestante,
  aplicarPagoEnObligaciones,
  pagoEsAltaContrato,
  revertirPagoEnObligaciones,
} from "@/lib/cartera/aplicar-pago";
import { soltarPaqueteDomingos } from "@/lib/cartera/domingos-aplazados";
import { sincronizarSalidaReasignada } from "@/lib/cartera/salidas-aplicar";
import { recalcularRecargo } from "@/lib/cartera/devengo";
import { esExtension } from "@/lib/cartera/extension";
import type { EstadoCuentaFila } from "./types";
import {
  conceptoSinMarca,
  esCargoConCuota,
  leerPlanCargo,
  marcarConceptoRecargo,
  marcarFechaEspecifica,
} from "@/lib/cartera/recargo-montos";
import { CONCEPTOS_PAGO, conceptoCanonico } from "@/lib/cartera/rubros-pago";
import { historicoDeContrato, movimientosDelDia } from "@/lib/cartera/historico-cuenta";
import { guardarDiaHistorico } from "@/lib/cartera/historico-editar";
import { cargosPendientesActivos } from "@/lib/cartera/cargos-ajustables";
import type { TipoObligacion } from "@/lib/cartera/types";

const FRECUENCIAS_OK = new Set<FrecuenciaAcuerdo>([
  "dia",
  "domingo",
  "semana",
  "quincena",
  "mes",
  "fecha",
]);

function normalizarFrecuencia(v: unknown): FrecuenciaAcuerdo {
  const s = String(v ?? "dia").trim().toLowerCase();
  return FRECUENCIAS_OK.has(s as FrecuenciaAcuerdo) ? (s as FrecuenciaAcuerdo) : "dia";
}

function fechaONull(v: unknown): string | null {
  const s = String(v ?? "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export type ResultadoPrueba = { ok: boolean; error?: string; preview?: string } | null;

export async function accionEnviarPrueba(
  _prev: ResultadoPrueba,
  formData: FormData,
): Promise<ResultadoPrueba> {
  const carro = String(formData.get("carro") ?? "").trim();
  const numero = String(formData.get("numero") ?? "").trim();
  if (!carro) return { ok: false, error: "Indica el número de carro." };
  return enviarEstadoCuentaPrueba(carro, numero || undefined);
}

export type CargoEditable = {
  id: string;
  fecha: string;
  tipo: string;
  concepto: string;
  concepto_codigo: string | null;
  monto: number;
  cubierto?: number;
  monto_diario?: number | null;
  monto_domingo?: number | null;
  /** diario = lun–sáb y domingo registrados. fecha = el saldo completo ese día. */
  modo_cobro?: "diario" | "fecha" | null;
  pago_id?: string | null;
};

export type AcuerdoEditable = {
  id: string;
  tipo: string;
  descripcion: string;
  /** De qué es el acuerdo (choque, deducible, etc.). */
  comentario: string;
  saldo: number;
  cuota_diaria: number;
  cuota_domingo: number;
  monto_total: number;
  activo: boolean;
  frecuencia: FrecuenciaAcuerdo;
  fecha_especifica: string | null;
  /** Por qué se suspendió o canceló. */
  motivo_cierre: string;
  cerrado_at: string | null;
  yaInactivo?: boolean;
};

export type LedgerEditable = {
  contratoId: string;
  letraDiaria: number;
  numCuotasTotal: number | null;
  cuotasPagadas: number | null;
  cargos: CargoEditable[];
  acuerdos: AcuerdoEditable[];
  /** null = menor valor. */
  prioridadAbono: string | null;
};

export type CargoDraft = {
  /** null = nuevo */
  id: string | null;
  fecha: string;
  tipo: string;
  concepto: string;
  concepto_codigo: string | null;
  monto: number;
  /** Lo ya pagado de este cargo. Al guardar se suma de nuevo al monto. */
  cubierto?: number;
  /** Recargo: cuota de lun–sáb. Si viene, el monto que entra es el del día de la fecha. */
  monto_diario?: number | null;
  /** Recargo: cuota del domingo. */
  monto_domingo?: number | null;
  /** fecha = el saldo completo ese día. diario = cuotas registradas, el débito sigue siendo el saldo. */
  modo_cobro?: "diario" | "fecha" | null;
  borrar?: boolean;
};

export type AcuerdoDraft = {
  id: string | null;
  tipo: string;
  descripcion: string;
  comentario: string;
  saldo: number;
  cuota_diaria: number;
  cuota_domingo: number;
  monto_total: number;
  activo: boolean;
  frecuencia: FrecuenciaAcuerdo;
  fecha_especifica: string | null;
  motivo_cierre: string;
  cerrado_at: string | null;
  /** Ya estaba suspendido al abrir. Guardar no pide otro motivo. */
  yaInactivo?: boolean;
  borrar?: boolean;
};

export type GuardarLedgerInput = {
  contratoId: string;
  letraDiaria: number;
  numCuotasTotal: number | null;
  cuotasPagadas: number | null;
  cargos: CargoDraft[];
  acuerdos: AcuerdoDraft[];
  prioridadAbono?: string | null;
  nota?: string;
};

const TIPOS_CARGO_OK = new Set([
  "otras",
  "multa",
  "panapass",
  "afiliacion",
  "siniestro",
  "ajuste",
  "acuerdo",
  "exceso_km",
]);

function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

/** Cargos editables (no renta diaria) + acuerdos del contrato. */
async function prioridadAbonoDe(
  sb: ReturnType<typeof createServerSupabase>,
  contratoId: string,
): Promise<string | null> {
  const { data, error } = await sb
    .from("contratos")
    .select("prioridad_abono")
    .eq("id", contratoId)
    .maybeSingle();
  if (error) return null;
  const v = (data as { prioridad_abono?: string | null } | null)?.prioridad_abono;
  return v && v !== "menor" ? v : null;
}

export async function cargarLedgerEditable(contratoId: string): Promise<
  { ok: true; data: LedgerEditable } | { ok: false; error: string }
> {
  if (!contratoId) return { ok: false, error: "Contrato inválido." };
  const sb = createServerSupabase();

  const { data: con, error: conErr } = await sb
    .from("contratos")
    .select("id, letra_diaria, num_cuotas_total, cuotas_pagadas")
    .eq("id", contratoId)
    .maybeSingle();

  let row = con as {
    id: string;
    letra_diaria: number;
    num_cuotas_total: number | null;
    cuotas_pagadas?: number | null;
  } | null;

  if (conErr && /cuotas_pagadas/i.test(conErr.message)) {
    const retry = await sb
      .from("contratos")
      .select("id, letra_diaria, num_cuotas_total")
      .eq("id", contratoId)
      .maybeSingle();
    row = retry.data
      ? { ...(retry.data as { id: string; letra_diaria: number; num_cuotas_total: number | null }), cuotas_pagadas: null }
      : null;
  } else if (conErr) {
    return { ok: false, error: conErr.message };
  }
  if (!row) return { ok: false, error: "Contrato no encontrado." };

  const cargosData: CargoEditable[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error: carErr } = await sb
      .from("cargos")
      .select("id, fecha, tipo, concepto, concepto_codigo, monto, pago_id")
      .eq("contrato_id", contratoId)
      .not("tipo", "in", "(renta,cuenta_diaria)")
      .order("fecha", { ascending: false })
      .range(desde, desde + 999);
    if (carErr) return { ok: false, error: carErr.message };
    const chunk = (data ?? []) as CargoEditable[];
    cargosData.push(...chunk);
    if (chunk.length < 1000) break;
  }

  const cargosCrudos = cargosData.filter(
    (c) => !(c.concepto ?? "").includes("[[qc]]"),
  );
  const { data: pagosCubiertos } = await sb
    .from("pagos")
    .select("id, fecha, asignaciones")
    .eq("contrato_id", contratoId)
    .in("estado_conciliacion", ["conciliado", "manual"]);
  const cargosPendientes = cargosPendientesActivos(
    cargosCrudos,
    (pagosCubiertos ?? []) as { asignaciones: unknown }[],
  );

  const acuSelFull =
    "id, tipo, descripcion, comentario, saldo, cuota_diaria, cuota_domingo, monto_total, activo, frecuencia, fecha_especifica, motivo_cierre, cerrado_at";
  const acuSelBase =
    "id, tipo, descripcion, saldo, cuota_diaria, cuota_domingo, monto_total, activo, frecuencia, fecha_especifica";
  let acuData: unknown[] | null = null;
  let acuErr: { message: string } | null = null;
  {
    const res = await sb
      .from("acuerdos")
      .select(acuSelFull)
      .eq("contrato_id", contratoId)
      .order("created_at", { ascending: false });
    acuData = res.data as unknown[] | null;
    acuErr = res.error;
  }

  if (acuErr && /comentario|motivo_cierre|cerrado_at/i.test(acuErr.message)) {
    const retry = await sb
      .from("acuerdos")
      .select(acuSelBase)
      .eq("contrato_id", contratoId)
      .order("created_at", { ascending: false });
    acuData = retry.data as unknown[] | null;
    acuErr = retry.error;
  }

  if (acuErr && /frecuencia|fecha_especifica/i.test(acuErr.message)) {
    const retry = await sb
      .from("acuerdos")
      .select("id, tipo, descripcion, saldo, cuota_diaria, cuota_domingo, monto_total, activo")
      .eq("contrato_id", contratoId)
      .order("created_at", { ascending: false });
    acuData = retry.data as unknown[] | null;
    acuErr = retry.error;
  }

  if (acuErr) return { ok: false, error: acuErr.message };

  return {
    ok: true,
    data: {
      contratoId: row.id,
      letraDiaria: Number(row.letra_diaria) || 0,
      numCuotasTotal: row.num_cuotas_total != null ? Number(row.num_cuotas_total) : null,
      cuotasPagadas: row.cuotas_pagadas != null ? Number(row.cuotas_pagadas) : null,
      cargos: cargosPendientes.map((c) => {
        const plan = leerPlanCargo(c.concepto);
        const conCuota = esCargoConCuota(c);
        const modo = plan.modo === "fecha" ? "fecha" : conCuota ? "diario" : null;
        const bruto = Number(c.monto) || 0;
        const cubierto = Math.max(Number(c.cubierto) || 0, 0);
        return {
          id: c.id,
          fecha: plan.fecha ?? String(c.fecha).slice(0, 10),
          tipo: c.tipo,
          concepto: conceptoSinMarca(c.concepto ?? ""),
          concepto_codigo: c.concepto_codigo ?? null,
          monto: Math.round((bruto - cubierto) * 100) / 100,
          cubierto,
          monto_diario: modo === "diario" ? (plan.diario ?? 0) : null,
          monto_domingo: modo === "diario" ? (plan.domingo ?? 0) : null,
          modo_cobro: modo,
        };
      }),
      acuerdos: ((acuData ?? []) as AcuerdoEditable[])
        .filter((a) => {
          if ((Number(a.saldo) || 0) <= 0.009) return false;
          if (a.activo !== false) return true;
          const motivo = String((a as { motivo_cierre?: string | null }).motivo_cierre ?? "").trim();
          const cerrado = (a as { cerrado_at?: string | null }).cerrado_at;
          return !motivo && !cerrado;
        })
        .map((a) => ({
        id: a.id,
        tipo: a.tipo,
        descripcion: a.descripcion ?? "",
        comentario: String((a as { comentario?: string | null }).comentario ?? ""),
        saldo: Number(a.saldo) || 0,
        cuota_diaria: Number(a.cuota_diaria) || 0,
        cuota_domingo: Number(a.cuota_domingo) || 0,
        monto_total: Number(a.monto_total) || 0,
        activo: Boolean(a.activo),
        frecuencia: normalizarFrecuencia(
          (a as { frecuencia?: string }).frecuencia,
        ),
        fecha_especifica: fechaONull(
          (a as { fecha_especifica?: string | null }).fecha_especifica,
        ),
        motivo_cierre: String((a as { motivo_cierre?: string | null }).motivo_cierre ?? ""),
        cerrado_at: (a as { cerrado_at?: string | null }).cerrado_at ?? null,
        yaInactivo: a.activo === false,
      })),
      prioridadAbono: await prioridadAbonoDe(sb, contratoId),
    },
  };
}

/** Persiste excepciones / negociaciones del popup de estado de cuenta. */
export async function guardarLedgerEditable(
  input: GuardarLedgerInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const contratoId = String(input.contratoId || "").trim();
  if (!contratoId) return { ok: false, error: "Contrato inválido." };

  const sb = createServerSupabase();
  const hoy = hoyPanama();

  const patchContrato: Record<string, number | null> = {
    letra_diaria: Math.max(n(input.letraDiaria), 0),
  };
  if (input.numCuotasTotal != null && Number.isFinite(input.numCuotasTotal)) {
    patchContrato.num_cuotas_total = Math.max(Math.round(input.numCuotasTotal), 0);
  }
  if (input.cuotasPagadas != null && Number.isFinite(input.cuotasPagadas)) {
    patchContrato.cuotas_pagadas = Math.max(n(input.cuotasPagadas), 0);
  }

  {
    const { error } = await sb.from("contratos").update(patchContrato).eq("id", contratoId);
    if (error && /cuotas_pagadas/i.test(error.message)) {
      const { cuotas_pagadas: _c, ...sin } = patchContrato;
      const retry = await sb.from("contratos").update(sin).eq("id", contratoId);
      if (retry.error) return { ok: false, error: retry.error.message };
    } else if (error) {
      return { ok: false, error: error.message };
    }
  }
  if (input.prioridadAbono !== undefined) {
    const valor =
      input.prioridadAbono && input.prioridadAbono !== "menor" ? input.prioridadAbono : null;
    const { error } = await sb.from("contratos").update({ prioridad_abono: valor }).eq("id", contratoId);
    if (error && !/prioridad_abono/i.test(error.message)) return { ok: false, error: error.message };
  }

  for (const c of input.cargos ?? []) {
    if (c.borrar && c.id) {
      const { error } = await sb.from("cargos").delete().eq("id", c.id).eq("contrato_id", contratoId);
      if (error) return { ok: false, error: `Borrar cargo: ${error.message}` };
      continue;
    }
    if (c.borrar) continue;

    const tipo = TIPOS_CARGO_OK.has(c.tipo) ? c.tipo : "otras";
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(c.fecha) ? c.fecha : hoy;
    const codigo = c.concepto_codigo ? String(c.concepto_codigo).trim() || null : null;
    const conCuota = esCargoConCuota({ tipo, concepto: c.concepto, concepto_codigo: codigo });
    const diario = n(c.monto_diario);
    const domingo = n(c.monto_domingo);
    const monto = Math.round((n(c.monto) + Math.max(n(c.cubierto), 0)) * 100) / 100;
    const conceptoBase = conceptoSinMarca(String(c.concepto || "").trim() || tipo);
    const enFecha = conCuota && c.modo_cobro === "fecha";
    const concepto = enFecha
      ? marcarFechaEspecifica(conceptoBase, fecha)
      : conCuota && (diario > 0.009 || domingo > 0.009)
        ? marcarConceptoRecargo(conceptoBase, diario, domingo)
        : conceptoBase;

    if (c.id) {
      const body: Record<string, unknown> = {
        fecha,
        tipo,
        concepto,
        monto,
      };
      if (codigo) body.concepto_codigo = codigo;
      const { error } = await sb.from("cargos").update(body).eq("id", c.id).eq("contrato_id", contratoId);
      if (error && /concepto_codigo/i.test(error.message)) {
        const { concepto_codigo: _x, ...sin } = body;
        const retry = await sb.from("cargos").update(sin).eq("id", c.id).eq("contrato_id", contratoId);
        if (retry.error) return { ok: false, error: `Actualizar cargo: ${retry.error.message}` };
      } else if (error) {
        return { ok: false, error: `Actualizar cargo: ${error.message}` };
      }
    } else {
      if (Math.abs(monto) <= 0.009) continue;
      const body: Record<string, unknown> = {
        contrato_id: contratoId,
        fecha,
        tipo,
        concepto,
        monto,
      };
      if (codigo) body.concepto_codigo = codigo;
      const { error } = await sb.from("cargos").insert(body);
      if (error && /concepto_codigo/i.test(error.message)) {
        const { concepto_codigo: _x, ...sin } = body;
        const retry = await sb.from("cargos").insert(sin);
        if (retry.error) return { ok: false, error: `Crear cargo: ${retry.error.message}` };
      } else if (error) {
        return { ok: false, error: `Crear cargo: ${error.message}` };
      }
    }
  }

  for (const a of input.acuerdos ?? []) {
    const comentario = String(a.comentario ?? "").trim();
    const motivoCierre = String(a.motivo_cierre ?? "").trim();
    const cerrar = Boolean(a.borrar) || (a.activo === false && !a.yaInactivo);

    if (cerrar && a.id) {
      if (!motivoCierre) {
        return {
          ok: false,
          error: "Para suspender o quitar un acuerdo, indicá el motivo (ej. absolución en audiencia).",
        };
      }
      const cierreBody: Record<string, unknown> = {
        activo: false,
        motivo_cierre: motivoCierre,
        cerrado_at: new Date().toISOString(),
      };
      if (comentario) cierreBody.comentario = comentario;
      let { error } = await sb
        .from("acuerdos")
        .update(cierreBody)
        .eq("id", a.id)
        .eq("contrato_id", contratoId);
      if (error && /motivo_cierre|cerrado_at|comentario/i.test(error.message)) {
        const nota = ` — suspendido: ${motivoCierre}`;
        const desc = String(a.descripcion || "Acuerdo de pago").replace(/\s*—\s*suspendido:.*/i, "");
        const retry = await sb
          .from("acuerdos")
          .update({ activo: false, descripcion: `${desc}${nota}`.slice(0, 500) })
          .eq("id", a.id)
          .eq("contrato_id", contratoId);
        error = retry.error;
      }
      if (error) return { ok: false, error: `Desactivar acuerdo: ${error.message}` };
      continue;
    }
    if (a.borrar) continue;

    if (!a.id && !comentario && !esExtension(a.descripcion)) {
      return {
        ok: false,
        error: "En cada acuerdo de pago nuevo poné un comentario: de qué es (choque, deducible, etc.).",
      };
    }

    const tipo = ["dano", "financiamiento", "otro"].includes(a.tipo) ? a.tipo : "otro";
    const frecuencia = normalizarFrecuencia(a.frecuencia);
    const fecha_especifica = fechaONull(a.fecha_especifica);
    const saldoAcuerdo = Math.max(n(a.saldo), 0);
    const totalAcuerdo = Math.max(n(a.monto_total) || saldoAcuerdo, 0);
    if (saldoAcuerdo - totalAcuerdo > 0.009) {
      return {
        ok: false,
        error: "El saldo del acuerdo no puede ser mayor que el total.",
      };
    }
    const body: Record<string, unknown> = {
      tipo,
      descripcion: String(a.descripcion || "").trim() || null,
      comentario: comentario || null,
      saldo: saldoAcuerdo,
      cuota_diaria: Math.max(n(a.cuota_diaria), 0),
      cuota_domingo: Math.max(n(a.cuota_domingo), 0),
      monto_total: totalAcuerdo,
      activo: a.activo !== false,
      frecuencia,
      fecha_especifica,
      motivo_cierre: null,
      cerrado_at: null,
    };

    if (a.id) {
      let { error } = await sb.from("acuerdos").update(body).eq("id", a.id).eq("contrato_id", contratoId);
      if (error && /comentario|motivo_cierre|cerrado_at/i.test(error.message)) {
        const { comentario: _c, motivo_cierre: _m, cerrado_at: _z, ...sinCom } = body;
        const desc =
          comentario && body.descripcion
            ? `${body.descripcion} — ${comentario}`.slice(0, 500)
            : body.descripcion;
        const retry = await sb
          .from("acuerdos")
          .update({ ...sinCom, descripcion: desc })
          .eq("id", a.id)
          .eq("contrato_id", contratoId);
        error = retry.error;
      }
      if (error && /frecuencia|fecha_especifica|check/i.test(error.message)) {
        const fallback = { ...body };
        if (frecuencia === "domingo") {
          fallback.frecuencia = "semana";
          fallback.fecha_especifica = fecha_especifica ?? fechaConDiaSemana(hoyPanama(), 0);
        }
        const { frecuencia: _f, fecha_especifica: _fe, comentario: _c, motivo_cierre: _m, cerrado_at: _z, ...sin } =
          fallback;
        const retryFull = await sb.from("acuerdos").update(fallback).eq("id", a.id).eq("contrato_id", contratoId);
        if (retryFull.error) {
          const retry = await sb.from("acuerdos").update(sin).eq("id", a.id).eq("contrato_id", contratoId);
          if (retry.error) return { ok: false, error: `Actualizar acuerdo: ${retry.error.message}` };
        }
      } else if (error) {
        return { ok: false, error: `Actualizar acuerdo: ${error.message}` };
      }
      if (Number(body.saldo) <= 0.009) {
        await soltarPaqueteDomingos({
          contratoId,
          desde: hoyPanama(),
          acuerdo: {
            descripcion: body.descripcion as string | null,
            frecuencia,
            cuota_diaria: Number(body.cuota_diaria),
            cuota_domingo: Number(body.cuota_domingo),
          },
        });
      }
    } else {
      if (Number(body.saldo) <= 0.009 && Number(body.cuota_diaria) <= 0.009) continue;
      const insertBody: Record<string, unknown> = {
        contrato_id: contratoId,
        ...body,
        monto_total:
          Number(body.monto_total) > 0.009 ? body.monto_total : body.saldo,
      };
      let { error } = await sb.from("acuerdos").insert(insertBody);
      if (error && /comentario|motivo_cierre|cerrado_at/i.test(error.message)) {
        const { comentario: _c, motivo_cierre: _m, cerrado_at: _z, ...sinCom } = insertBody;
        const desc =
          comentario && insertBody.descripcion
            ? `${insertBody.descripcion} — ${comentario}`.slice(0, 500)
            : insertBody.descripcion;
        const retry = await sb.from("acuerdos").insert({ ...sinCom, descripcion: desc });
        error = retry.error;
      }
      if (error && /frecuencia|fecha_especifica|check/i.test(error.message)) {
        const fallback = { ...insertBody };
        if (frecuencia === "domingo") {
          fallback.frecuencia = "semana";
          fallback.fecha_especifica = fecha_especifica ?? fechaConDiaSemana(hoyPanama(), 0);
        }
        const { frecuencia: _f, fecha_especifica: _fe, comentario: _c, motivo_cierre: _m, cerrado_at: _z, ...sin } =
          fallback;
        const retryFull = await sb.from("acuerdos").insert(fallback);
        if (retryFull.error) {
          const retry = await sb.from("acuerdos").insert(sin);
          if (retry.error) return { ok: false, error: `Crear acuerdo: ${retry.error.message}` };
        }
      } else if (error) {
        return { ok: false, error: `Crear acuerdo: ${error.message}` };
      }
    }
  }

  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera");
  await invalidarLecturaEstados(contratoId);
  return { ok: true };
}

export type { PagoHistorial };

/** Histórico de pagos del contrato (discriminado por asignaciones). */
export async function cargarHistorialPagos(
  contratoId: string,
): Promise<{ ok: boolean; pagos: PagoHistorial[]; error?: string }> {
  const id = String(contratoId ?? "").trim();
  if (!id) return { ok: false, pagos: [], error: "Falta el contrato." };
  try {
    const pagos = await historialPagosContrato(id);
    return { ok: true, pagos };
  } catch (e) {
    return {
      ok: false,
      pagos: [],
      error: e instanceof Error ? e.message : "No pude cargar el historial.",
    };
  }
}

export type ResultadoEditarPago = { ok: boolean; msg: string; pagoId?: string };

const ESTADOS_PAGO = new Set(["conciliado", "manual", "pendiente", "rechazado"]);
const METODOS_PAGO = new Set(["transferencia", "efectivo", "tarjeta"]);

/**
 * Edita un pago desde el historial del estado de cuenta.
 * Si el pago ya estaba aplicado, revierte el waterfall, guarda y vuelve a aplicar
 * cuando el nuevo estado cuenta (conciliado/manual).
 */
export async function editarPagoHistorial(
  _prev: ResultadoEditarPago | null,
  formData: FormData,
): Promise<ResultadoEditarPago> {
  const pagoId = String(formData.get("pago_id") ?? "").trim();
  const contratoId = String(formData.get("contrato_id") ?? "").trim();
  const montoRaw = String(formData.get("monto") ?? "").replace(",", ".").trim();
  const fecha = String(formData.get("fecha") ?? "").trim();
  const hora = String(formData.get("hora") ?? "").trim() || "12:00";
  const metodo = String(formData.get("metodo") ?? "").trim().toLowerCase();
  const referencia = String(formData.get("referencia") ?? "").trim() || null;
  const estado = String(formData.get("estado") ?? "").trim().toLowerCase();
  const notasExtra = String(formData.get("notas") ?? "").trim();

  if (!pagoId) return { ok: false, msg: "Falta el pago." };
  if (!contratoId) return { ok: false, msg: "Falta el contrato." };
  const monto = Number(montoRaw);
  if (!Number.isFinite(monto) || monto <= 0) return { ok: false, msg: "Monto inválido." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, msg: "Fecha inválida." };
  if (!/^\d{2}:\d{2}$/.test(hora)) return { ok: false, msg: "Hora inválida (HH:MM)." };
  if (!METODOS_PAGO.has(metodo)) return { ok: false, msg: "Método inválido." };
  if (!ESTADOS_PAGO.has(estado)) return { ok: false, msg: "Estado inválido." };

  const sb = createServerSupabase();
  const { data: actual, error: errGet } = await sb
    .from("pagos")
    .select("id, contrato_id, estado_conciliacion, notas, asignaciones, pagado_at, monto")
    .eq("id", pagoId)
    .maybeSingle();
  if (errGet) return { ok: false, msg: errGet.message };
  if (!actual) return { ok: false, msg: "No encontré ese pago." };
  if ((actual as { contrato_id: string | null }).contrato_id !== contratoId) {
    return { ok: false, msg: "El pago no pertenece a este contrato." };
  }

  const prevEstado = String((actual as { estado_conciliacion: string }).estado_conciliacion);
  const contabaAntes = prevEstado === "conciliado" || prevEstado === "manual";
  const contaraDespues = estado === "conciliado" || estado === "manual";
  const prevAsignaciones = (actual as { asignaciones?: unknown }).asignaciones;
  const prevMonto = Number((actual as { monto?: number }).monto);

  // Siempre deshacer waterfall previo antes de mutar montos/fecha/estado.
  if (contabaAntes || prevAsignaciones) {
    try {
      await revertirPagoEnObligaciones(pagoId);
    } catch (e) {
      console.error("[editarPagoHistorial] revertir", e);
    }
  }

  const pagadoAt = pagadoAtDesdeForm(fecha, hora);
  const notasPrev = String((actual as { notas: string | null }).notas ?? "").trim();
  const notaEdit = `Editado en estado de cuenta (${hoyPanama()}).`;
  const notas = [notasPrev.replace(/\s*·\s*Editado en estado de cuenta[^·]*/g, "").trim(), notaEdit, notasExtra]
    .filter(Boolean)
    .join(" · ");

  // Si el desglose ya traía abono del alta y el monto no cambió, se conserva.
  // Si no, el waterfall volvía a abrir letras futuras con el “sobrante” (G48).
  const desglose = prevAsignaciones && typeof prevAsignaciones === "object" ? prevAsignaciones : null;
  const lineasPrev = Array.isArray((desglose as { asignaciones?: unknown } | null)?.asignaciones)
    ? ((desglose as { asignaciones: { tipo?: string; aplicado?: number }[] }).asignaciones)
    : Array.isArray(desglose)
      ? (desglose as { tipo?: string; aplicado?: number }[])
      : [];
  const tieneAbonoAlta = lineasPrev.some(
    (a) => a.tipo === "abono" || a.tipo === "abono_inicial" || a.tipo === "afiliacion",
  );
  const mismoMonto = Number.isFinite(prevMonto) && Math.abs(prevMonto - monto) < 0.05;
  const conservarDesglose = Boolean(tieneAbonoAlta && mismoMonto && desglose);

  const { error: errUp } = await sb
    .from("pagos")
    .update({
      monto,
      fecha,
      pagado_at: pagadoAt,
      metodo,
      referencia,
      estado_conciliacion: estado,
      notas,
      asignaciones: conservarDesglose ? desglose : null,
    })
    .eq("id", pagoId);
  if (errUp) return { ok: false, msg: errUp.message };

  if (contaraDespues) {
    try {
      await aplicarPagoEnObligaciones(pagoId);
    } catch (e) {
      console.error("[editarPagoHistorial] aplicar", e);
      return {
        ok: false,
        msg: e instanceof Error ? e.message : "Guardé el pago pero no pude reaplicar el desglose.",
      };
    }
  }

  try {
    await recalcularRecargo(contratoId, fecha);
    const prevFecha = fechaContable((actual as { pagado_at: string }).pagado_at);
    if (prevFecha !== fecha) await recalcularRecargo(contratoId, prevFecha);
  } catch (e) {
    console.error("[editarPagoHistorial] recargo", e);
  }

  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  await invalidarLecturaEstados(contratoId);
  return { ok: true, msg: contaraDespues ? "Pago guardado y desglose reaplicado." : "Pago guardado." };
}

/** Solo vuelve a correr el waterfall (útil si quedó sin discriminado). */
export async function reaplicarPagoHistorial(pagoId: string, contratoId: string): Promise<ResultadoEditarPago> {
  const id = String(pagoId ?? "").trim();
  const cid = String(contratoId ?? "").trim();
  if (!id || !cid) return { ok: false, msg: "Faltan datos." };

  const sb = createServerSupabase();
  const { data: p, error } = await sb
    .from("pagos")
    .select("id, contrato_id, estado_conciliacion, pagado_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, msg: error.message };
  if (!p || (p as { contrato_id: string | null }).contrato_id !== cid) {
    return { ok: false, msg: "El pago no pertenece a este contrato." };
  }
  const est = String((p as { estado_conciliacion: string }).estado_conciliacion);
  if (est !== "conciliado" && est !== "manual") {
    return { ok: false, msg: "Solo se reaplica si el pago está conciliado o manual." };
  }

  try {
    await revertirPagoEnObligaciones(id);
    await aplicarPagoEnObligaciones(id);
    await recalcularRecargo(cid, fechaContable((p as { pagado_at: string }).pagado_at));
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : "No pude reaplicar." };
  }

  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  await invalidarLecturaEstados(cid);
  return { ok: true, msg: "Desglose reaplicado." };
}

const TIPOS_ASIG = new Set<string>(CONCEPTOS_PAGO.map((c) => c.value));

const ETIQUETA_ASIG: Record<string, string> = Object.fromEntries(
  CONCEPTOS_PAGO.map((c) => [c.value, c.label.toLowerCase()]),
);

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Guarda a mano cómo se partió el pago (reasignar conceptos).
 * Revierte el waterfall previo, escribe las líneas y ajusta saldos de acuerdo.
 */
export async function guardarAsignacionesHistorial(opts: {
  pagoId: string;
  contratoId: string;
  lineas: { tipo: string; aplicado: number; etiqueta?: string }[];
  sobrante?: number;
}): Promise<ResultadoEditarPago> {
  const pagoId = String(opts.pagoId ?? "").trim();
  const contratoId = String(opts.contratoId ?? "").trim();
  if (!pagoId || !contratoId) return { ok: false, msg: "Faltan datos." };

  const sb = createServerSupabase();
  const { data: p, error } = await sb
    .from("pagos")
    .select("id, contrato_id, monto, estado_conciliacion, pagado_at, notas, asignaciones")
    .eq("id", pagoId)
    .maybeSingle();
  if (error) return { ok: false, msg: error.message };
  if (!p || (p as { contrato_id: string | null }).contrato_id !== contratoId) {
    return { ok: false, msg: "El pago no pertenece a este contrato." };
  }
  const est = String((p as { estado_conciliacion: string }).estado_conciliacion);
  if (est !== "conciliado" && est !== "manual") {
    return { ok: false, msg: "Solo se reasigna si el pago ya cuenta (manual/conciliado)." };
  }

  const monto = Number((p as { monto: number }).monto) || 0;
  const lineas = (opts.lineas ?? [])
    .map((l) => ({
      tipo: conceptoCanonico(l.tipo) ?? "",
      aplicado: r2(Number(String(l.aplicado).replace(",", ".")) || 0),
      etiqueta: (l.etiqueta ?? "").trim() || undefined,
    }))
    .filter((l) => l.aplicado > 0.009 && TIPOS_ASIG.has(l.tipo));

  const suma = r2(lineas.reduce((s, l) => s + l.aplicado, 0));
  let sobrante = opts.sobrante != null ? r2(Number(opts.sobrante) || 0) : r2(monto - suma);
  if (sobrante < -0.009) return { ok: false, msg: "La suma de conceptos supera el monto del pago." };
  if (sobrante < 0) sobrante = 0;
  if (Math.abs(suma + sobrante - monto) > 0.05) {
    return {
      ok: false,
      msg: `La suma ($${suma}) + sobrante ($${sobrante}) debe igualar el pago ($${monto}).`,
    };
  }

  try {
    await revertirPagoEnObligaciones(pagoId);
  } catch (e) {
    console.error("[guardarAsignaciones] revertir", e);
  }

  const asignaciones = lineas.map((l) => ({
    tipo: l.tipo,
    aplicado: l.aplicado,
    etiqueta: l.etiqueta || ETIQUETA_ASIG[l.tipo] || l.tipo,
    ref: undefined as string | undefined,
  }));
  const prev = (p as { asignaciones?: unknown }).asignaciones;
  const origen =
    prev && typeof prev === "object" && !Array.isArray(prev)
      ? (prev as { origen?: string }).origen
      : undefined;
  const payload = {
    asignaciones,
    sobrante,
    totalAplicado: suma,
    ...(origen ? { origen } : {}),
  };

  const notasPrev = String((p as { notas: string | null }).notas ?? "").trim();
  const nota = `Asignación manual en estado de cuenta (${hoyPanama()}).`;
  const notas = [notasPrev.replace(/\s*·\s*Asignación manual en estado de cuenta[^·]*/g, "").trim(), nota]
    .filter(Boolean)
    .join(" · ");

  const { error: errUp } = await sb
    .from("pagos")
    .update({ asignaciones: payload, notas })
    .eq("id", pagoId);
  if (errUp) return { ok: false, msg: errUp.message };

  const { data: planes } = await sb
    .from("acuerdos")
    .select("id, saldo, descripcion")
    .eq("contrato_id", contratoId)
    .eq("activo", true)
    .order("created_at", { ascending: true });
  const vivos = (planes ?? []) as { id: string; saldo: number; descripcion: string | null }[];
  const esAbono = (tipo: string) =>
    tipo === "abono" || tipo === "abono_inicial" || tipo === "afiliacion";

  // El abono inicial baja SU plan. No se reparte entre los acuerdos de pago.
  // El del alta ya quedó fuera de ese plan: reasignarlo no lo vuelve a restar.
  const altaContrato = pagoEsAltaContrato({
    asignaciones: origen ? { origen } : prev,
    notas: notasPrev,
  });
  let restoAbono = abonoQueBajaPlanRestante({
    altaContrato,
    aplicado: asignaciones.filter((a) => esAbono(a.tipo)).reduce((s, a) => s + a.aplicado, 0),
  });
  const planAbono = vivos.find((a) => /abono\s*inicial/i.test(a.descripcion ?? ""));
  if (!altaContrato && planAbono && asignaciones.some((a) => esAbono(a.tipo))) {
    for (const a of asignaciones) {
      if (!esAbono(a.tipo)) continue;
      a.tipo = "abono_inicial";
      a.ref = planAbono.id;
    }
    await sb.from("pagos").update({ asignaciones: payload }).eq("id", pagoId);
  }
  if (restoAbono > 0.009 && planAbono) {
    const saldo = Math.max(Number(planAbono.saldo) || 0, 0);
    const take = r2(Math.min(saldo, restoAbono));
    const nuevo = r2(saldo - take);
    await sb.from("acuerdos").update({ saldo: nuevo, activo: nuevo > 0.009 }).eq("id", planAbono.id);
  }

  // Baja saldos de acuerdos de pago (el abono inicial no entra) y deja
  // en cada línea el plan que bajó, para poder devolverlo si se revierte.
  const lineasConPlan: typeof asignaciones = [];
  for (const a of asignaciones) {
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
  asignaciones.splice(0, asignaciones.length, ...lineasConPlan);
  await sb.from("pagos").update({ asignaciones: payload }).eq("id", pagoId);

  const { asegurarCargosAcuerdoDelPago, asegurarCargoRecargoDelPago, asegurarCargosConceptoDelPago } = await import("@/lib/cartera/aplicar-pago");
  const lineasPago = asignaciones.map((a) => ({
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
  const { asegurarLetraAdelantada } = await import("@/lib/cartera/devengo");
  await asegurarLetraAdelantada({ contratoId, asignaciones: lineasPago });
  await sincronizarSalidaReasignada({
    pagoId,
    contratoId,
    lineas: asignaciones,
    fecha: fechaPago,
    avalPor: "reasignacion",
  });

  try {
    await recalcularRecargo(contratoId, fechaContable((p as { pagado_at: string }).pagado_at));
  } catch (e) {
    console.error("[guardarAsignaciones] recargo", e);
  }

  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  await invalidarLecturaEstados(contratoId);
  if (!espejo.ok) {
    return { ok: false, msg: `El pago quedó reasignado, pero el cargo del acuerdo no se pudo crear: ${espejo.error}` };
  }
  return { ok: true, msg: "Conceptos reasignados." };
}

/** Registra un pago anterior (u hoy) desde el historial. */
export async function agregarPagoHistorial(
  _prev: ResultadoEditarPago | null,
  formData: FormData,
): Promise<ResultadoEditarPago> {
  const contratoId = String(formData.get("contrato_id") ?? "").trim();
  const montoRaw = String(formData.get("monto") ?? "").replace(",", ".").trim();
  const fecha = String(formData.get("fecha") ?? "").trim() || hoyPanama();
  const hora = String(formData.get("hora") ?? "").trim() || "12:00";
  const metodo = String(formData.get("metodo") ?? "transferencia").trim().toLowerCase();
  const referencia = String(formData.get("referencia") ?? "").trim() || null;
  const notasExtra = String(formData.get("notas") ?? "").trim();

  if (!contratoId) return { ok: false, msg: "Falta el contrato." };
  const monto = Number(montoRaw);
  if (!Number.isFinite(monto) || monto <= 0) return { ok: false, msg: "Monto inválido." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, msg: "Fecha inválida." };
  if (!METODOS_PAGO.has(metodo)) return { ok: false, msg: "Método inválido." };

  const sb = createServerSupabase();
  const { data: c, error: errC } = await sb
    .from("contratos")
    .select("id, cliente_id, vehiculo:vehiculos(numero)")
    .eq("id", contratoId)
    .maybeSingle();
  if (errC) return { ok: false, msg: errC.message };
  if (!c) return { ok: false, msg: "No encontré el contrato." };

  const numero =
    (c as { vehiculo?: { numero?: string } | null }).vehiculo?.numero ?? null;
  const pagadoAt = pagadoAtDesdeForm(fecha, hora);
  const notas = [
    `Pago agregado en estado de cuenta (${hoyPanama()}).`,
    notasExtra,
  ]
    .filter(Boolean)
    .join(" · ");

  const { data: inserted, error: errIns } = await sb
    .from("pagos")
    .insert({
      contrato_id: contratoId,
      cliente_id: (c as { cliente_id: string | null }).cliente_id,
      fecha,
      pagado_at: pagadoAt,
      monto,
      metodo,
      numero_carro: numero,
      origen: "manual",
      estado_conciliacion: "manual",
      referencia,
      notas,
    })
    .select("id")
    .single();
  if (errIns) return { ok: false, msg: errIns.message };

  const pagoId = (inserted as { id: string }).id;
  try {
    await aplicarPagoEnObligaciones(pagoId);
    await recalcularRecargo(contratoId, fecha);
  } catch (e) {
    console.error("[agregarPagoHistorial] aplicar", e);
    return {
      ok: false,
      msg: e instanceof Error ? e.message : "Creé el pago pero no pude aplicar el desglose.",
    };
  }

  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  await invalidarLecturaEstados(contratoId);
  return { ok: true, msg: "Pago agregado y aplicado.", pagoId };
}

/** Elimina un pago del historial (revierte acuerdos y borra la fila). */
export async function eliminarPagoHistorial(
  pagoId: string,
  contratoId: string,
): Promise<ResultadoEditarPago> {
  const id = String(pagoId ?? "").trim();
  const cid = String(contratoId ?? "").trim();
  if (!id || !cid) return { ok: false, msg: "Faltan datos." };

  const sb = createServerSupabase();
  const { data: p, error } = await sb
    .from("pagos")
    .select("id, contrato_id, pagado_at, estado_conciliacion")
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, msg: error.message };
  if (!p || (p as { contrato_id: string | null }).contrato_id !== cid) {
    return { ok: false, msg: "El pago no pertenece a este contrato." };
  }

  try {
    await revertirPagoEnObligaciones(id);
  } catch (e) {
    console.error("[eliminarPagoHistorial] revertir", e);
  }

  // Desvincular mensajes que apunten al pago
  await sb.from("mensajes").update({ pago_id: null }).eq("pago_id", id);

  const { error: errDel } = await sb.from("pagos").delete().eq("id", id);
  if (errDel) {
    // Fallback: marcar rechazado si hay FKs
    const { error: errUp } = await sb
      .from("pagos")
      .update({
        estado_conciliacion: "rechazado",
        asignaciones: null,
        notas: `Eliminado en estado de cuenta (${hoyPanama()}).`,
      })
      .eq("id", id);
    if (errUp) return { ok: false, msg: errDel.message };
  }

  try {
    await recalcularRecargo(cid, fechaContable((p as { pagado_at: string }).pagado_at));
  } catch (e) {
    console.error("[eliminarPagoHistorial] recargo", e);
  }

  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  await invalidarLecturaEstados(cid);
  return { ok: true, msg: "Pago eliminado." };
}

/** Acuerdos ya suspendidos/cerrados: comentario + motivo para trazabilidad en el detalle. */
export type AcuerdoCerradoVista = {
  id: string;
  descripcion: string;
  comentario: string;
  motivo_cierre: string;
  monto_total: number;
  saldo: number;
  cerrado_at: string | null;
  created_at: string | null;
};

export async function acuerdosCerradosDelContrato(
  contratoId: string,
): Promise<{ ok: true; filas: AcuerdoCerradoVista[] } | { ok: false; error: string }> {
  const id = String(contratoId ?? "").trim();
  if (!id) return { ok: false, error: "Falta el contrato." };
  const sb = createServerSupabase();
  const selFull =
    "id, descripcion, comentario, motivo_cierre, monto_total, saldo, cerrado_at, created_at, activo";
  const selBase = "id, descripcion, monto_total, saldo, created_at, activo";
  let { data, error } = await sb
    .from("acuerdos")
    .select(selFull)
    .eq("contrato_id", id)
    .eq("activo", false)
    .order("cerrado_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error && /comentario|motivo_cierre|cerrado_at/i.test(error.message)) {
    const retry = await sb
      .from("acuerdos")
      .select(selBase)
      .eq("contrato_id", id)
      .eq("activo", false)
      .order("created_at", { ascending: false });
    data = retry.data as typeof data;
    error = retry.error;
  }
  if (error) return { ok: false, error: error.message };

  const filas: AcuerdoCerradoVista[] = ((data ?? []) as Record<string, unknown>[])
    .filter((a) => !esExtension(String(a.descripcion ?? "")))
    .map((a) => ({
      id: String(a.id),
      descripcion: String(a.descripcion ?? "Acuerdo de pago"),
      comentario: String(a.comentario ?? ""),
      motivo_cierre: String(a.motivo_cierre ?? ""),
      monto_total: Number(a.monto_total) || 0,
      saldo: Number(a.saldo) || 0,
      cerrado_at: (a.cerrado_at as string | null) ?? null,
      created_at: (a.created_at as string | null) ?? null,
    }));
  return { ok: true, filas };
}

/** Misma lectura que el mensaje de las 10: saldo, desglose y recargo ya cruzado. */
export async function filaEstadoEnVivo(
  contratoId: string,
): Promise<{ ok: true; fila: EstadoCuentaFila } | { ok: false; error: string }> {
  const id = String(contratoId ?? "").trim();
  if (!id) return { ok: false, error: "Falta el contrato." };
  try {
    const { estadoCuentaContrato } = await import("@/lib/cartera/estado-cuenta");
    const { enrichExtracto } = await import("@/lib/cartera/envios");
    const { cobroHoyDe } = await import("@/lib/cartera/cobro-hoy");
    const e = await estadoCuentaContrato(id);
    if (!e) return { ok: false, error: "No encontré el contrato." };
    const ctx = await enrichExtracto(e);
    const cobro = cobroHoyDe(e, ctx);
    const fila: EstadoCuentaFila = {
      ...e,
      acuerdoSaldo: ctx.acuerdoSaldo,
      planesAcuerdo: ctx.planes ?? [],
      extras: ctx.extras,
      totalCobrarHoy: cobro.totalCobrarHoy,
      lineasCobro: cobro.lineas,
      desgloseCobro: cobro.desglose,
    };
    return { ok: true, fila };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "No pude leer el estado." };
  }
}

/** Día a día desde que entra el cliente. Incluye recargos ya pagados. */
export async function historicoCompleto(contratoId: string) {
  return historicoDeContrato(contratoId);
}

export async function movimientosHistoricoDia(contratoId: string, fecha: string) {
  return movimientosDelDia(contratoId, fecha);
}

export async function guardarHistoricoDia(input: {
  contratoId: string;
  fecha: string;
  cargos: { id: string; monto: number }[];
  pagos: { id: string; monto: number; lineas: { tipo: string; aplicado: number }[] }[];
  nuevoCargo?: { tipo: string; concepto: string; monto: number } | null;
}) {
  return guardarDiaHistorico(input);
}

export type PreviewMensajeResultado = {
  ok: boolean;
  texto?: string;
  totalCobrarHoy?: number;
  seEnvia?: boolean;
  carro?: string;
  cliente?: string;
  alDia?: boolean;
  error?: string;
};

/**
 * Vista previa en vivo de la letra diaria (misma lógica del cron).
 * Recalcula el estado del contrato desde DB — refleja pagos y ajustes recién hechos.
 */
export async function previewMensajeLetraDiaria(
  contratoId: string,
): Promise<PreviewMensajeResultado> {
  const id = String(contratoId ?? "").trim();
  if (!id) return { ok: false, error: "Falta el contrato." };

  try {
    const { estadoCuentaContrato } = await import("@/lib/cartera/estado-cuenta");
    const { enrichExtracto } = await import("@/lib/cartera/envios");
    const {
      previewEstadoCuenta,
      estaAlDia,
      totalCobrarHoyExtracto,
    } = await import("@/lib/cartera/extracto-preview");
    const { etiquetaCarroUi } = await import("@/lib/cartera/empresa");

    const e = await estadoCuentaContrato(id);
    if (!e) return { ok: false, error: "No encontré el contrato." };

    const ctx = await enrichExtracto(e);
    const total = totalCobrarHoyExtracto(e, ctx);
    return {
      ok: true,
      texto: previewEstadoCuenta(e, ctx),
      totalCobrarHoy: total,
      seEnvia: total > 0.009,
      carro: etiquetaCarroUi(e.empresa, e.vehiculoNumero),
      cliente: e.clienteNombre,
      alDia: estaAlDia(e),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "No pude armar el mensaje.",
    };
  }
}

/** Carros improductivos y por entregar que el extracto del día no lista. */
export async function complementoInforme(yaEnPanel: string[]) {
  const { reporteImproductivos } = await import("@/lib/cartera/improductivos-reporte");
  const { ultimosPagosPorContrato } = await import("@/lib/cartera/ultimos-pagos");
  const reporte = await reporteImproductivos(yaEnPanel);
  const ultimos = await ultimosPagosPorContrato(reporte.extra.map((e) => e.contratoId));
  return { ...reporte, ultimos };
}
