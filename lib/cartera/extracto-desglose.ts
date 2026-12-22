// Desglose del extracto diario (plantilla `extracto_detalle`).
// Arma las líneas que ve el cliente: cuenta, recargos, acuerdos, cargos extras.
//
// TOTAL A PAGAR HOY = letra/recargo/cierre + UN solo concepto
// (el del carro, o el de menor valor). El mensaje lista el resto como pendiente.
//
// Anti-duplicado: un cargo extra (mant/otros/cierre) solo se resta de “cuenta”
// hasta donde quepa en pendienteAnterior. La letra/cuota de hoy no se toca.
// Un cargo con fecha posterior a hoy es aviso: no entra al total y no abre la letra.
// Cargos históricos ya absorbidos por pagos (saldo arrastrado = 0) no vacían
// el extracto ni se listan como pendientes fantasmas.
//
// Acuerdos: UNA sola línea con la cuota del día + saldo al lado.

import { createServerSupabase } from "@/lib/supabase/server";
import { money, type EstadoCuenta } from "./estado-cuenta";
import { domingoPausadoPorPlanes, esAbonoInicial } from "./acuerdo";
import { esDomingo, fechaLarga, hoyPanama } from "./fecha";
import { conceptoSinMarca, leerPlanCargo, rebanadaDelDia } from "./recargo-montos";
import { tajadaDomingoQueFalta } from "./cifras";
import {
  candidatosDesdeExtracto,
  elegirExtraDelDia,
  esCargoBase,
  esEtiquetaDomingo,
  totalConUnExtra,
  type ItemExtraElegido,
} from "./prioridad-extras";
import { atribuirRecargos, lineasAsignadas } from "./recargo-cubierto";
import { cierreCubiertoPorSaldoAnterior, pagosParaCierre, type CargoCierre } from "./cierre-cubierto";
import { cubetaDeConcepto } from "./rubros-pago";
import { pagosCompartidos } from "./pagos-puente";
import { leerPagosDirecto } from "./pagos-leer";

export type LineaExtracto = {
  etiqueta: string;
  monto: number;
  /** Solo aviso: no lleva $ delante ni suma al total. */
  aviso?: boolean;
  /** Está en el saldo, pero se cobra en una fecha posterior. No entra al total de hoy. */
  reserva?: number;
  /**
   * Cuota que entra hoy si el cargo tiene diario/domingo. El `monto` sigue
   * siendo el saldo, para no contarlo como letra. Si falta, hoy entra el saldo.
   */
  cobrarHoy?: number;
  cuotaDiaria?: number;
  cuotaDomingo?: number;
};

const SKIP_CODIGOS = new Set(["PAGO_TARDE"]);

/** Etiquetas cortas para el WhatsApp, según código o texto del cargo. */
export function etiquetaCargo(concepto: string | null, codigo: string | null, tipo: string): string {
  const limpio = conceptoSinMarca(concepto);
  concepto = limpio || null;
  const c = (codigo ?? "").toUpperCase();
  if (c === "CIERRE_SEMANA") return "Recargo Cierre semana";
  if (c === "122") return "exceso de kilometraje";
  if (c === "123") return "gastos administrativos";
  if (c === "124") return "mantenimiento";
  if (c === "127" || c === "SALIDA_LIMITE") return "multa salida sin autorización";
  if (c === "SALIDA_INT") return (concepto ?? "salida al interior").trim() || "salida al interior";
  if (c === "COBRO_DOM") return "recogida del vehículo";
  if (c === "APERTURA") return "apertura remota";
  if (c === "DOMINGOS") return "domingo";
  if (c === "PANAPASS") return "panapass";
  if (c === "AFILIACION") return "abono inicial";
  if (c === "EXTENSION") return "extensión";
  if (c === "PIRATERIA") return "piratería";
  if (c === "SEGURO_MENOR") return "seguro menor de edad";
  if (c === "AREA_GEOGRAFICA") return "área geográfica";
  if (c === "BENEFICIARIO") return "beneficiario adicional";
  if (tipo === "panapass") return "panapass";
  if (tipo === "afiliacion") return "abono inicial";
  const t = (concepto ?? "").trim().toLowerCase();
  if (!t) return tipo || "cargo";
  if (/panapass/.test(t)) return "panapass";
  if (/abono\s*inicial|afiliaci[oó]n/.test(t)) return "abono inicial";
  if (/mantenimiento/.test(t)) return "mantenimiento";
  if (/cierre(\s+de)?\s+semana/.test(t)) return "Recargo Cierre semana";
  if (/exceso/.test(t) && /km|kilom/.test(t)) return "exceso de kilometraje";
  if (/recogida|domicilio/.test(t)) return "recogida del vehículo";
  if (/presencial/.test(t)) return "cobro presencial";
  if (/domingo/.test(t)) return "domingo";
  if (/penonom/.test(t)) return "extensión a penonomé";
  if (/extensi[oó]n/.test(t) && /contrato/.test(t)) return "extensión en el contrato";
  if (/pirater/.test(t)) return "piratería";
  if (/seguro/.test(t) && /edad|menor/.test(t)) return "seguro menor de edad";
  if (/geogr[aá]fica/.test(t)) return "área geográfica";
  if (/beneficiario/.test(t)) return "beneficiario adicional";
  if (/aguadulce|agua\s*dulce/.test(t)) return "salida a aguadulce";
  return concepto!.trim();
}

/**
 * Parte cuenta vs recargo del total de hoy (sin el arreglo del día).
 *
 * “Por no pagar” SOLO si hay recargo real: línea “por no pagar a tiempo”
 * o `e.recargo` (corte ya pasado / multa PAGO_TARDE). Nunca encajar el saldo
 * en N letras + K×$5: eso etiqueta atraso de letra como recargo.
 * Ejemplo G20 (24 sep 2026): saldo $165 con letra $35 y penalidad $5 cuadraba
 * en $140 + $25. No había ni una multa PAGO_TARDE; los $25 eran deuda.
 */
function cuentaYRecargo(e: EstadoCuenta): { cuenta: number; recargo: number } {
  const acuerdoEnTotal = Math.max(
    Number((e as EstadoCuenta & { faltaAcuerdo?: number }).faltaAcuerdo) || 0,
    0,
  );
  const base = Math.max(e.totalHoy - acuerdoEnTotal, 0);
  const deLinea = e.lineas.find((l) => l.concepto === "por no pagar a tiempo");
  const recargo = deLinea && deLinea.monto > 0.009 ? deLinea.monto : Math.max(e.recargo, 0);
  return { cuenta: Math.max(base - recargo, 0), recargo };
}

export type ExtractoArmado = {
  lineas: LineaExtracto[];
  /** Monto que se pide HOY (letra + recargo/cierre + un ítem extra). */
  totalCobrarHoy: number;
  /** Ítem adicional elegido hoy, o null. */
  extraElegido: ItemExtraElegido | null;
};

/** Líneas + total con la regla de un solo ítem adicional. */
export function armarExtractoDiario(
  e: EstadoCuenta,
  opts?: {
    acuerdoSaldo?: number;
    extras?: LineaExtracto[];
    preferencia?: string | null;
    /** Planes que esperan detrás del que se está cobrando. No suman. */
    enEspera?: { etiqueta: string; saldo: number }[];
    /** Planes activos. Si el de adelante cobra el domingo, la tajada se pausa. */
    planes?: PlanAcuerdoVista[];
    /** ISO YYYY-MM-DD del día del extracto (para saber si es domingo). */
    hoy?: string;
    /**
     * Letras ya pagadas de un día que todavía no tiene cargo.
     * Ese saldo a favor no paga mantenimiento, recargo ni cierre.
     */
    creditoLetra?: number;
  },
): ExtractoArmado {
  const extrasAll = (opts?.extras ?? []).filter((x) => x.monto > 0.009);
  // Domingo vive en domingoSaldo (aparte): no se resta de la letra.
  const extrasDomingo = extrasAll.filter((x) => esEtiquetaDomingo(x.etiqueta));
  const extrasParaSaldo = extrasAll.filter((x) => !esEtiquetaDomingo(x.etiqueta));
  const hoyIso =
    opts?.hoy ??
    (e as EstadoCuenta & { hoyIso?: string }).hoyIso ??
    hoyPanama();
  const hoyEsDomingo = esDomingo(hoyIso);

  const baldeDomingo = extrasDomingo.reduce((s, x) => s + x.monto, 0);
  const cuotaDom =
    Math.max(Number(e.cuotaDomingo) || 0, 0) ||
    Math.max(Number(e.cuotaHoy) || 0, 0);
  const pagadoDomingoHoy = Math.max(
    Number((e as EstadoCuenta & { pagadoDomingoHoy?: number }).pagadoDomingoHoy) || 0,
    0,
  );
  const pagadoDomingoCiclo = Math.max(
    Number((e as EstadoCuenta & { pagadoDomingoCiclo?: number }).pagadoDomingoCiclo) || 0,
    0,
  );
  // El domingo se cobra el domingo. Lun–vie solo reaparece la tajada si
  // ese domingo quedó sin pagar. Si ya la pagaron, o el balde está fechado
  // para el próximo domingo, el resto es aviso y no se suma a la letra.
  const alCorteRaw = (e as EstadoCuenta & { domingoAlCorte?: number }).domingoAlCorte;
  const bucketTajada =
    typeof alCorteRaw === "number"
      ? Math.min(Math.max(alCorteRaw, 0), baldeDomingo)
      : baldeDomingo;
  const tajada = tajadaDomingoQueFalta({
    bucketNeto: bucketTajada,
    pagadoHoy: hoyEsDomingo ? pagadoDomingoHoy : pagadoDomingoCiclo,
    cuota: cuotaDom,
  });

  // Árbol domingo:
  // - Domingo calendario: tajada = cobro del día (base), resto aviso.
  // - Si el plan de adelante todavía cobra el domingo, esa tajada queda en $0
  //   y el cobro del día es el acuerdo más la letra atrasada.
  // - Lun–sáb: la tajada del domingo pasado entra al total si sigue sin pagar.
  //   El sábado no abre el domingo que viene. Tajada ya pagada: solo aviso.
  const pausaDomingo = domingoPausadoPorPlanes(opts?.planes, hoyIso);
  const letraEnDomingo = Boolean(e.cobraDomingo) && !(Number(e.cuotaDomingo) > 0.009);
  const domingoComoBase = hoyEsDomingo && tajada > 0.009 && !pausaDomingo && !letraEnDomingo;
  const tajadaEntreSemana = !hoyEsDomingo && tajada > 0.009;

  // Un cargo “otros/mant” del ledger solo está dentro de totalHoy si cabe en el
  // saldo arrastrado (pendienteAnterior). Si ya se pagó vía el saldo agregado,
  // el monto histórico del cargo NO debe vaciar la letra de hoy (caso G23 $50).
  const pa = Math.max(Number(e.pendienteAnterior) || 0, 0);
  const partes = partesSaldoAnterior({ pendienteAnterior: pa, extras: extrasParaSaldo });
  const extrasEmbebidos = partes.filter((p) => p.etiqueta !== "cuotas atrasadas");
  const embebidosSum = extrasEmbebidos.reduce((s, x) => s + x.monto, 0);
  // El adelanto de letra ya bajó el saldo. Se devuelve al cargo que se comió
  // (mantenimiento, recargo, cierre). La letra a favor no se cobra hoy.
  const rescatado = montoRescatadoPorAdelantoLetra({
    extras: extrasParaSaldo,
    embebidos: extrasEmbebidos,
    creditoLetra: opts?.creditoLetra ?? 0,
    saldoVista: Number(e.saldoVista) || 0,
  });
  for (const [etiqueta, mas] of rescatado) {
    const hit = extrasEmbebidos.find((x) => x.etiqueta === etiqueta);
    if (hit) hit.monto = Math.round((hit.monto + mas) * 100) / 100;
    else extrasEmbebidos.push({ etiqueta, monto: mas });
  }

  const extrasBase = extrasEmbebidos.filter(
    (x) => esCargoBase(x.etiqueta) && !/abono/i.test(x.etiqueta),
  );
  const extrasCompetidores = extrasEmbebidos.filter((x) => !esCargoBase(x.etiqueta));
  const planPorEtiqueta = new Map<string, LineaExtracto>();
  for (const x of extrasParaSaldo) {
    if (x.cobrarHoy == null) continue;
    planPorEtiqueta.set(x.etiqueta, x);
  }
  const conCuota = (etiqueta: string, embebido: number) => {
    const plan = planPorEtiqueta.get(etiqueta);
    if (!plan || plan.cobrarHoy == null) return { cobra: embebido, resto: 0, plan };
    const cobra = Math.min(embebido, plan.cobrarHoy);
    return { cobra, resto: Math.round((embebido - cobra) * 100) / 100, plan };
  };

  let { cuenta, recargo } = cuentaYRecargo(e);
  // Solo descontar lo embebido en pendienteAnterior (anti-duplicado real).
  cuenta = Math.max(cuenta - embebidosSum, 0);

  // Domingo: no se abre letra nueva. "cuenta" es solo atraso de letra.
  // La tajada va en la línea domingo. Un pot fechado para el próximo domingo
  // no se disfraza de cuenta (KW 176).
  if (hoyEsDomingo && !letraEnDomingo) {
    cuenta = Math.max(pa - embebidosSum, 0);
  }

  const lineasBase: LineaExtracto[] = [];
  if (cuenta > 0.009) lineasBase.push({ etiqueta: "cuenta", monto: cuenta });
  if (domingoComoBase || tajadaEntreSemana) {
    lineasBase.push({ etiqueta: "domingo", monto: tajada });
  }
  const planAbono = (opts?.planes ?? []).find(
    (p) => esAbonoInicial({ descripcion: p.etiqueta }) && p.saldo > 0.009,
  );
  const saldoAbono = planAbono?.saldo ?? 0;
  const abonoHoy = Math.max(Number(e.abonoInicialHoy) || 0, 0);
  if (abonoHoy > 0.009) {
    // Igual que el acuerdo: lo de hoy en el monto, el total que falta entre paréntesis.
    const etiqueta =
      saldoAbono > abonoHoy + 0.009
        ? `abono inicial (saldo ${money(saldoAbono)})`
        : "abono inicial";
    lineasBase.push({ etiqueta, monto: abonoHoy });
  }

  // El abono de hoy ya está neto en el saldo / totalHoy: no se re-suma como
  // “abono” (eso duplicaba y, con acuerdo, hacía creer que la letra bajaba).

  if (recargo > 0.009) lineasBase.push({ etiqueta: "por no pagar", monto: recargo });

  for (const x of extrasBase) {
    lineasBase.push(x);
  }

  const baseMonto = lineasBase.reduce((s, l) => s + l.monto, 0);

  const candidatos = candidatosDesdeExtracto({
    acuerdoHoy: Math.max(Number(e.faltaAcuerdo) || 0, 0),
    acuerdoSaldo: opts?.acuerdoSaldo,
    extras: extrasCompetidores.map((x) => {
      const { cobra } = conCuota(x.etiqueta, x.monto);
      return { etiqueta: x.etiqueta, monto: cobra, saldo: x.monto };
    }),
    domingoTajada: 0,
    domingoBalde: baldeDomingo,
  });
  const extraElegido = elegirExtraDelDia(candidatos, opts?.preferencia);
  const totalCobrarHoy = Math.round(totalConUnExtra(baseMonto, extraElegido) * 100) / 100;

  const out: LineaExtracto[] = [...lineasBase];

  // Acuerdos: si el carro tiene plan, SIEMPRE se lista.
  // - faltaAcuerdo > 0 → línea con $ y SUMA al total (extraElegido).
  // - cuota ya cubierta → aviso con saldo, sin $ de cobro (no se cobra 2 veces).
  const acuerdoHoy = Math.max(Number(e.acuerdoHoy) || 0, 0);
  const faltaAcuerdo = Math.max(Number(e.faltaAcuerdo) || 0, 0);
  const saldoAcuerdo = Math.max(Number(opts?.acuerdoSaldo) || 0, 0);
  if (faltaAcuerdo > 0.009) {
    const cobrando =
      extraElegido?.categoria === "acuerdo" &&
      Math.abs(extraElegido.montoHoy - faltaAcuerdo) < 0.05;
    const etiquetaBase =
      saldoAcuerdo > faltaAcuerdo + 0.009
        ? `acuerdos (saldo ${money(saldoAcuerdo)})`
        : "acuerdos";
    out.push({
      etiqueta: cobrando ? etiquetaBase : `${etiquetaBase} (pendiente)`,
      monto: faltaAcuerdo,
    });
  } else if (!hoyEsDomingo && (acuerdoHoy > 0.009 || saldoAcuerdo > 0.009)) {
    out.push({
      etiqueta:
        saldoAcuerdo > 0.009
          ? `acuerdos (saldo ${money(saldoAcuerdo)})`
          : "acuerdos",
      monto: 0,
      aviso: true,
    });
  }

  if (abonoHoy <= 0.009 && saldoAbono > 0.009) {
    out.push({
      etiqueta: `abono inicial (saldo ${money(saldoAbono)})`,
      monto: 0,
      aviso: true,
    });
  }

  for (const espera of opts?.enEspera ?? []) {
    if (espera.saldo <= 0.009) continue;
    out.push({
      etiqueta: `${espera.etiqueta} (saldo ${money(espera.saldo)})`,
      monto: 0,
      aviso: true,
    });
  }

  for (const x of extrasCompetidores) {
    const baseEtiqueta = x.etiqueta.replace(/\s*\(pendiente\)\s*$/i, "");
    const { cobra, resto, plan } = conCuota(baseEtiqueta, x.monto);
    const esElegido =
      extraElegido != null &&
      extraElegido.categoria !== "acuerdo" &&
      extraElegido.categoria !== "domingo" &&
      extraElegido.etiqueta === baseEtiqueta &&
      Math.abs(extraElegido.montoHoy - cobra) < 0.05;
    if (cobra > 0.009) {
      out.push({
        etiqueta: esElegido ? baseEtiqueta : `${baseEtiqueta} (pendiente)`,
        monto: cobra,
      });
    }
    if (resto > 0.009) {
      const diaria = plan?.cuotaDiaria;
      const dom = plan?.cuotaDomingo;
      const ritmo =
        diaria != null && dom != null
          ? `, ${money(diaria)} entre semana y ${money(dom)} el domingo`
          : "";
      out.push({
        etiqueta: `${baseEtiqueta}, saldo ${money(resto)}${ritmo}`,
        monto: resto,
        aviso: true,
      });
    }
  }

  // La tajada ya está en la base, o el acuerdo la dejó en cero.
  if (pausaDomingo && baldeDomingo > 0.009) {
    out.push({
      etiqueta: `domingo pausado: ${money(baldeDomingo)}`,
      monto: baldeDomingo,
      aviso: true,
    });
  } else if (domingoComoBase || tajadaEntreSemana) {
    const resto = Math.round((baldeDomingo - tajada) * 100) / 100;
    if (resto > 0.009) {
      out.push({
        etiqueta: `domingo pendiente: ${money(resto)}`,
        monto: resto,
        aviso: true,
      });
    }
  } else if (baldeDomingo > 0.009) {
    out.push({
      etiqueta: `domingo pendiente: ${money(baldeDomingo)}`,
      monto: baldeDomingo,
      aviso: true,
    });
  }

  for (const x of opts?.extras ?? []) {
    if ((x.reserva ?? 0) <= 0.009) continue;
    out.push({ etiqueta: x.etiqueta, monto: 0, aviso: true, reserva: x.reserva });
  }

  if (out.length === 0 && totalCobrarHoy > 0.009) {
    out.push({ etiqueta: "cuenta", monto: totalCobrarHoy });
  }
  return { lineas: out, totalCobrarHoy, extraElegido };
}

/** Compat: solo líneas (mismo criterio visual que `armarExtractoDiario`). */
export function lineasExtractoBase(
  e: EstadoCuenta,
  opts?: { acuerdoSaldo?: number; extras?: LineaExtracto[] },
): LineaExtracto[] {
  return armarExtractoDiario(e, opts).lineas;
}

/** Une líneas para la variable Meta (sin saltos: Meta no los acepta en params). */
export function textoDesgloseExtracto(lineas: LineaExtracto[]): string {
  return lineas
    .map((l) => (l.aviso || l.monto <= 0.009 ? l.etiqueta : `${money(l.monto)} ${l.etiqueta}`))
    .join(" · ");
}

export async function acuerdoSaldoContrato(contratoId: string): Promise<number> {
  const det = await detalleAcuerdosContrato(contratoId);
  return det.saldo;
}

export type PlanAcuerdoVista = {
  etiqueta: string;
  saldo: number;
  montoTotal: number;
  cuotaDiaria: number;
  cuotaDomingo: number;
  frecuencia: string;
  fecha: string | null;
  /** El que se cobra. Los demás esperan a que este quede en cero. */
  cobra: boolean;
};

export async function detalleAcuerdosContrato(
  contratoId: string,
): Promise<{ saldo: number; espera: { etiqueta: string; saldo: number }[]; planes: PlanAcuerdoVista[] }> {
  const map = await partirAcuerdosPorContrato([contratoId]);
  return map.get(contratoId) ?? { saldo: 0, espera: [], planes: [] };
}

export async function preferenciaAbonoContrato(contratoId: string): Promise<string | null> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("contratos")
    .select("prioridad_abono")
    .eq("id", contratoId)
    .maybeSingle();
  if (error) return null;
  const v = (data as { prioridad_abono?: string | null } | null)?.prioridad_abono ?? null;
  return v && v !== "menor" ? v : null;
}

/** Misma lista que el cron: el recargo ya asignado en un pago no vuelve a salir. */
export async function cargosExtraAgrupados(contratoId: string): Promise<LineaExtracto[]> {
  const map = await cargosExtraPorContrato([contratoId]);
  return map.get(contratoId) ?? [];
}

export async function acuerdosSaldoPorContrato(
  contratoIds: string[],
): Promise<Map<string, number>> {
  const partidos = await partirAcuerdosPorContrato(contratoIds);
  const out = new Map<string, number>();
  for (const [id, p] of partidos) out.set(id, p.saldo);
  return out;
}

export async function acuerdosEnEsperaPorContrato(
  contratoIds: string[],
): Promise<Map<string, { etiqueta: string; saldo: number }[]>> {
  const partidos = await partirAcuerdosPorContrato(contratoIds);
  const out = new Map<string, { etiqueta: string; saldo: number }[]>();
  for (const [id, p] of partidos) {
    if (p.espera.length) out.set(id, p.espera);
  }
  return out;
}

export async function vistaAcuerdosPorContrato(
  contratoIds: string[],
): Promise<Map<string, { saldo: number; espera: { etiqueta: string; saldo: number }[]; planes: PlanAcuerdoVista[] }>> {
  return partirAcuerdosPorContrato(contratoIds);
}

/** El saldo que se cobra es el del plan más antiguo que aún debe.
 *  Los demás quedan en espera y no entran al total. */
async function partirAcuerdosPorContrato(
  contratoIds: string[],
): Promise<Map<string, { saldo: number; espera: { etiqueta: string; saldo: number }[]; planes: PlanAcuerdoVista[] }>> {
  const out = new Map<string, { saldo: number; espera: { etiqueta: string; saldo: number }[]; planes: PlanAcuerdoVista[] }>();
  const ids = contratoIds.filter(Boolean);
  if (ids.length === 0) return out;
  const sb = createServerSupabase();
  const { data } = await sb
    .from("acuerdos")
    .select("contrato_id, saldo, monto_total, descripcion, cuota_diaria, cuota_domingo, frecuencia, fecha_especifica, created_at")
    .in("contrato_id", ids)
    .eq("activo", true)
    .order("created_at", { ascending: true });
  const porId = new Map<string, {
    saldo: number;
    montoTotal: number;
    descripcion: string | null;
    cuotaDiaria: number;
    cuotaDomingo: number;
    frecuencia: string;
    fecha: string | null;
  }[]>();
  for (const a of (data ?? []) as {
    contrato_id: string;
    saldo: number;
    monto_total: number | null;
    descripcion: string | null;
    cuota_diaria: number | null;
    cuota_domingo: number | null;
    frecuencia: string | null;
    fecha_especifica: string | null;
  }[]) {
    const lista = porId.get(a.contrato_id) ?? [];
    lista.push({
      saldo: Math.max(Number(a.saldo) || 0, 0),
      montoTotal: Math.max(Number(a.monto_total) || 0, 0),
      descripcion: a.descripcion,
      cuotaDiaria: Math.max(Number(a.cuota_diaria) || 0, 0),
      cuotaDomingo: Math.max(Number(a.cuota_domingo) || 0, 0),
      frecuencia: a.frecuencia || "dia",
      fecha: a.fecha_especifica?.slice(0, 10) ?? null,
    });
    porId.set(a.contrato_id, lista);
  }
  for (const [id, lista] of porId) {
    const vivos = lista.filter((a) => a.saldo > 0.009);
    const acuerdos = vivos.filter((a) => !esAbonoInicial({ descripcion: a.descripcion }));
    const abonos = vivos.filter((a) => esAbonoInicial({ descripcion: a.descripcion }));
    const primero = acuerdos[0];
    out.set(id, {
      saldo: primero?.saldo ?? 0,
      espera: acuerdos.slice(1).map((a) => ({
        etiqueta: (a.descripcion ?? "acuerdo en espera").trim() || "acuerdo en espera",
        saldo: a.saldo,
      })),
      planes: [
        ...acuerdos.map((a, i) => ({
          etiqueta: (a.descripcion ?? "Acuerdo de pago").trim() || "Acuerdo de pago",
          saldo: a.saldo,
          montoTotal: a.montoTotal,
          cuotaDiaria: a.cuotaDiaria,
          cuotaDomingo: a.cuotaDomingo,
          frecuencia: a.frecuencia,
          fecha: a.fecha,
          cobra: i === 0,
        })),
        ...abonos.map((a) => ({
          etiqueta: "abono inicial",
          saldo: a.saldo,
          montoTotal: a.montoTotal,
          cuotaDiaria: a.cuotaDiaria,
          cuotaDomingo: a.cuotaDomingo,
          frecuencia: a.frecuencia,
          fecha: a.fecha,
          cobra: false,
        })),
      ],
    });
  }
  return out;
}

type AcumExtra = {
  debido: number;
  futuro: number;
  vence: string | null;
  /** Suma de las cuotas de hoy. Igual a `debido` si el cargo no tiene plan. */
  cobrarHoy: number;
  cuotaDiaria?: number;
  cuotaDomingo?: number;
  cuotasMixtas?: boolean;
};

function centavos(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Fecha en la que el cargo entra al cobro. La marca [[f:]] manda; si no, la fecha del cargo. */
function venceCargo(concepto: string | null, fecha: string | null, hoy: string): string {
  const plan = leerPlanCargo(concepto);
  const marca = plan.fecha ?? "";
  const fila = String(fecha ?? "").slice(0, 10);
  const v = /^\d{4}-\d{2}-\d{2}$/.test(marca) ? marca : fila;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : hoy;
}

/**
 * Separa lo que ya se cobra de lo que está fechado para después.
 * `debido` sigue dentro del saldo de hoy. `futuro` no abre la letra.
 */
export function partirCargosNoLetra(lineas: LineaExtracto[]): { debido: number; futuro: number } {
  let debido = 0;
  let futuro = 0;
  for (const l of lineas) {
    if (esEtiquetaDomingo(l.etiqueta)) continue;
    if ((l.reserva ?? 0) > 0.009) futuro += l.reserva ?? 0;
    else debido += l.monto;
  }
  return { debido: centavos(debido), futuro: centavos(futuro) };
}

/**
 * Trae todas las filas. Una sola consulta se corta en 1.000 y lo que sobra
 * desaparece sin aviso: así el extracto volvió a cobrar domingos y
 * mantenimientos ya pagos. Se lee por tandas de contratos, y cada tanda
 * sigue de página en página hasta que la página viene corta.
 *
 * El total de la letra no sale de aquí. Sale del saldo que ya está en la
 * base. Aquí solo entran los carros que todavía tienen un cargo abierto
 * (mantenimiento, domingo, recargo…), no el historial de toda la flota.
 */
async function leerPorPaginas<T>(
  ids: string[],
  pedir: (
    lote: string[],
    desde: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  const TAMANO = 20;
  for (let i = 0; i < ids.length; i += TAMANO) {
    const lote = ids.slice(i, i + TAMANO);
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await pedir(lote, desde);
      if (error) throw new Error(error.message);
      const chunk = data ?? [];
      rows.push(...chunk);
      if (chunk.length < 1000) break;
    }
  }
  return rows;
}

/** Recargo de las 7 p.m. que todavía no está pagado, por contrato. */
async function recargoAbiertoPorContrato(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const sb = createServerSupabase();
  const cargos = await leerPorPaginas<{
    id: string;
    contrato_id: string;
    fecha: string | null;
    monto: number;
    tipo: string | null;
    concepto: string | null;
    concepto_codigo: string | null;
    pago_id: string | null;
  }>(ids, (lote, desde) =>
    sb
      .from("cargos")
      .select("id, contrato_id, fecha, monto, tipo, concepto, concepto_codigo, pago_id")
      .eq("tipo", "multa")
      .in("contrato_id", lote)
      .order("id", { ascending: true })
      .range(desde, desde + 999),
  );
  const conRecargoAbierto = [
    ...new Set(
      cargos.filter((c) => !c.pago_id).map((c) => c.contrato_id).filter(Boolean),
    ),
  ];
  const pagos = await pagosCompartidos(conRecargoAbierto, leerPagosDirecto);
  const cargosPor = new Map<string, Parameters<typeof atribuirRecargos>[0]>();
  for (const c of cargos) {
    const lista = cargosPor.get(c.contrato_id) ?? [];
    lista.push({
      id: c.id,
      fecha: c.fecha ?? "",
      monto: Number(c.monto) || 0,
      tipo: c.tipo ?? "multa",
      concepto: c.concepto,
      conceptoCodigo: c.concepto_codigo,
      pagoId: c.pago_id,
    });
    cargosPor.set(c.contrato_id, lista);
  }
  const pagosPor = new Map<string, Parameters<typeof atribuirRecargos>[1]>();
  for (const p of pagos) {
    if (!p.contrato_id) continue;
    const lineas = lineasAsignadas(p.asignaciones);
    if (lineas.length === 0 && (p.rubro ?? "").toLowerCase() === "recargo") {
      lineas.push({ tipo: "recargo", etiqueta: "recargo", aplicado: Number(p.monto) || 0 });
    }
    const lista = pagosPor.get(p.contrato_id) ?? [];
    lista.push({ id: p.id, fecha: p.fecha ?? "", lineas });
    pagosPor.set(p.contrato_id, lista);
  }
  for (const id of new Set([...cargosPor.keys(), ...pagosPor.keys()])) {
    const { abierto } = atribuirRecargos(cargosPor.get(id) ?? [], pagosPor.get(id) ?? []);
    if (abierto > 0.009) out.set(id, abierto);
  }
  return out;
}

export async function cargosExtraPorContrato(
  contratoIds: string[],
  hoy = hoyPanama(),
): Promise<Map<string, LineaExtracto[]>> {
  const out = new Map<string, LineaExtracto[]>();
  const ids = contratoIds.filter(Boolean);
  if (ids.length === 0) return out;
  const sb = createServerSupabase();
  const data = await leerPorPaginas<{
    contrato_id: string;
    tipo: string;
    concepto: string | null;
    concepto_codigo: string | null;
    monto: number;
    pago_id: string | null;
    fecha: string | null;
    created_at: string | null;
  }>(ids, (lote, desde) =>
    sb
      .from("cargos")
      .select("contrato_id, tipo, concepto, concepto_codigo, monto, pago_id, fecha, created_at")
      .in("contrato_id", lote)
      .not("tipo", "in", "(renta,cuenta_diaria)")
      .order("id", { ascending: true })
      .range(desde, desde + 999),
  );

  const maps = new Map<string, Map<string, AcumExtra>>();
  const cierresPor = new Map<string, CargoCierre[]>();
  for (const f of data) {
    const codigo = (f.concepto_codigo ?? "").toUpperCase();
    if ((f.concepto ?? "").includes("[[qc]]")) continue;
    if (f.tipo === "acuerdo" && !/abono\s*inicial/i.test(f.concepto ?? "")) continue;
    const monto = Number(f.monto) || 0;
    if (monto <= 0.009) continue;
    const crudo = etiquetaCargo(f.concepto, f.concepto_codigo, f.tipo);
    const esCierre =
      codigo === "CIERRE_SEMANA" || /cierre(\s+de)?\s+semana/i.test(`${crudo} ${f.concepto ?? ""}`);
    const esRecargo =
      !esCierre &&
      (codigo === "PAGO_TARDE" ||
        esEtiquetaRecargo(crudo) ||
        (f.tipo === "multa" && /recargo|por no pagar|pago despu[eé]s/i.test(f.concepto ?? "")));
    if (esRecargo && f.pago_id) continue;
    if (!esRecargo && SKIP_CODIGOS.has(codigo)) continue;
    // Un solo balde: el pago ya cruzado se resta aquí, y lo que queda
    // sale como “por no pagar”, no metido en la letra.
    const et = esRecargo ? "por no pagar" : crudo;
    const vence = venceCargo(f.concepto, f.fecha, hoy);
    const futuro = !esEtiquetaDomingo(crudo) && vence > hoy;
    if (esCierre && !futuro) {
      const lista = cierresPor.get(f.contrato_id) ?? [];
      lista.push({ fecha: f.fecha ?? "", createdAt: f.created_at, monto });
      cierresPor.set(f.contrato_id, lista);
    }
    const m = maps.get(f.contrato_id) ?? new Map<string, AcumExtra>();
    const prev = m.get(et) ?? { debido: 0, futuro: 0, vence: null, cobrarHoy: 0 };
    if (futuro) {
      prev.futuro = centavos(prev.futuro + monto);
      if (!prev.vence || vence < prev.vence) prev.vence = vence;
    } else {
      prev.debido = centavos(prev.debido + monto);
      prev.cobrarHoy = centavos(prev.cobrarHoy + rebanadaDelDia(f.concepto, monto, hoy));
      const plan = leerPlanCargo(f.concepto);
      const tieneCuota =
        plan.modo === "diario" &&
        ((plan.diario ?? 0) > 0.009 || (plan.domingo ?? 0) > 0.009);
      if (tieneCuota && !prev.cuotasMixtas) {
        const d = plan.diario ?? 0;
        const s = plan.domingo ?? 0;
        if (prev.cuotaDiaria == null && prev.cuotaDomingo == null) {
          prev.cuotaDiaria = d;
          prev.cuotaDomingo = s;
        } else if (prev.cuotaDiaria !== d || prev.cuotaDomingo !== s) {
          prev.cuotaDiaria = undefined;
          prev.cuotaDomingo = undefined;
          prev.cuotasMixtas = true;
        }
      }
    }
    m.set(et, prev);
    maps.set(f.contrato_id, m);
  }
  // Si un pago ya cubrió el concepto (recargo, domingo, mantenimiento, …),
  // ese monto no se vuelve a discriminar. Primero lo vencido, luego lo futuro.
  // El recargo de las 7 p.m. que ya se pagó (aunque el pago diga “saldo anterior”)
  // no vuelve al estado de cuenta: solo queda el que sigue abierto.
  // El cierre de semana igual: un saldo anterior posterior lo cubre aunque
  // la asignación no lo haya nombrado.
  const idsCierre = [...cierresPor.keys()];
  const [abonos, abiertoRecargo, pagosCierre] = await Promise.all([
    abonosExtraPorContrato([...maps.keys()]),
    recargoAbiertoPorContrato(ids),
    idsCierre.length ? pagosCompartidos(idsCierre, leerPagosDirecto) : Promise.resolve([]),
  ]);
  const pagosCierrePor = new Map<string, ReturnType<typeof pagosParaCierre>>();
  for (const p of pagosCierre) {
    if (!p.contrato_id) continue;
    const lista = pagosCierrePor.get(p.contrato_id) ?? [];
    lista.push(...pagosParaCierre([p]));
    pagosCierrePor.set(p.contrato_id, lista);
  }
  for (const [id, m] of maps) {
    const porCubeta = new Map(abonos.get(id) ?? []);
    const extraCierre = cierreCubiertoPorSaldoAnterior(cierresPor.get(id) ?? [], pagosCierrePor.get(id) ?? []);
    if (extraCierre > 0.009) {
      porCubeta.set("cierre de semana", centavos((porCubeta.get("cierre de semana") ?? 0) + extraCierre));
    }
    const lineas: LineaExtracto[] = [];
    for (const [etiqueta, acum] of m) {
      const cubeta = cubetaDeConcepto("", etiqueta);
      let debido = acum.debido;
      let futuro = acum.futuro;
      if (etiqueta === "por no pagar") {
        debido = abiertoRecargo.get(id) ?? 0;
        futuro = 0;
      }
      let abono = etiqueta === "por no pagar" ? 0 : cubeta ? (porCubeta.get(cubeta) ?? 0) : 0;
      if (abono > 0.009 && debido > 0.009) {
        const toma = Math.min(debido, abono);
        debido = centavos(debido - toma);
        abono = centavos(abono - toma);
      }
      if (abono > 0.009 && futuro > 0.009) {
        const toma = Math.min(futuro, abono);
        futuro = centavos(futuro - toma);
        abono = centavos(abono - toma);
      }
      if (cubeta) porCubeta.set(cubeta, abono);
      if (debido > 0.009) {
        const cobrarHoy = centavos(Math.min(acum.cobrarHoy, debido));
        lineas.push({
          etiqueta,
          monto: debido,
          ...(cobrarHoy + 0.009 < debido
            ? {
                cobrarHoy,
                cuotaDiaria: acum.cuotaDiaria,
                cuotaDomingo: acum.cuotaDomingo,
              }
            : {}),
        });
      }
      if (futuro > 0.009 && acum.vence) {
        lineas.push({
          etiqueta: `${etiqueta} (se cobra el ${fechaLarga(acum.vence)}, saldo ${money(futuro)})`,
          monto: 0,
          aviso: true,
          reserva: futuro,
        });
      }
    }
    if (lineas.length > 0) out.set(id, lineas);
  }
  return out;
}

function esEtiquetaRecargo(etiqueta: string): boolean {
  if (/cierre(\s+de)?\s+semana/i.test(etiqueta)) return false;
  return /recargo|por no pagar/i.test(etiqueta);
}

function lineasDeAsignaciones(
  raw: unknown,
): { tipo?: string; etiqueta?: string; aplicado?: number }[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray((raw as { asignaciones?: unknown }).asignaciones)) {
    return (raw as { asignaciones: { tipo?: string; etiqueta?: string; aplicado?: number }[] }).asignaciones;
  }
  return [];
}

async function abonosExtraPorContrato(ids: string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  if (ids.length === 0) return out;
  const data = await pagosCompartidos(ids, leerPagosDirecto);
  for (const p of data) {
    if (!p.contrato_id) continue;
    const cubetas = out.get(p.contrato_id) ?? new Map<string, number>();
    for (const a of lineasDeAsignaciones(p.asignaciones)) {
      const cubeta = cubetaDeConcepto(a.tipo ?? "", a.etiqueta);
      if (!cubeta) continue;
      const suma = Math.max(Number(a.aplicado) || 0, 0);
      if (suma <= 0.009) continue;
      cubetas.set(cubeta, Math.round(((cubetas.get(cubeta) ?? 0) + suma) * 100) / 100);
    }
    if (cubetas.size > 0) out.set(p.contrato_id, cubetas);
  }
  return out;
}

/**
 * Lo que un adelanto de letra le quitó a otro concepto.
 * El saldo a favor que todavía sobra (saldo negativo) no se vuelve a cobrar.
 */
export function montoRescatadoPorAdelantoLetra(opts: {
  extras: { etiqueta: string; monto: number }[];
  embebidos: { etiqueta: string; monto: number }[];
  creditoLetra: number;
  saldoVista: number;
}): Map<string, number> {
  const out = new Map<string, number>();
  const aFavorQueSobra = Math.max(-(Number(opts.saldoVista) || 0), 0);
  let bolsa = Math.max((Number(opts.creditoLetra) || 0) - aFavorQueSobra, 0);
  if (bolsa <= 0.009) return out;

  const mostrado = new Map<string, number>();
  for (const x of opts.embebidos) {
    mostrado.set(x.etiqueta, (mostrado.get(x.etiqueta) ?? 0) + x.monto);
  }
  const orden = [...opts.extras]
    .filter((x) => x.monto > 0.009 && !/abono/i.test(x.etiqueta) && !esEtiquetaDomingo(x.etiqueta))
    .sort((a, b) => {
      const rank = (et: string) => {
        if (esCargoBase(et)) return 0;
        if (/manten/i.test(et)) return 1;
        return 2;
      };
      const ra = rank(a.etiqueta);
      const rb = rank(b.etiqueta);
      if (ra !== rb) return ra - rb;
      return a.monto - b.monto;
    });
  for (const x of orden) {
    if (bolsa <= 0.009) break;
    const gap = Math.max(x.monto - (mostrado.get(x.etiqueta) ?? 0), 0);
    if (gap <= 0.009) continue;
    const toma = Math.min(gap, bolsa);
    out.set(x.etiqueta, Math.round(((out.get(x.etiqueta) ?? 0) + toma) * 100) / 100);
    bolsa = Math.round((bolsa - toma) * 100) / 100;
  }
  return out;
}

/** Letras pagadas de un día futuro que todavía no tiene su cargo. */
export async function creditoLetraAdelantadaPorContrato(
  contratoIds: string[],
  hoy = hoyPanama(),
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = contratoIds.filter(Boolean);
  if (ids.length === 0) return out;
  const sb = createServerSupabase();
  const [pagos, rentas] = await Promise.all([
    pagosCompartidos(ids, leerPagosDirecto),
    leerPorPaginas<{ contrato_id: string; fecha: string | null; monto: number }>(ids, (lote, desde) =>
      sb
        .from("cargos")
        .select("contrato_id, fecha, monto")
        .in("contrato_id", lote)
        .eq("tipo", "renta")
        .gt("fecha", hoy)
        .order("id", { ascending: true })
        .range(desde, desde + 999),
    ),
  ]);
  const rentaPorDia = new Map<string, number>();
  for (const c of rentas) {
    const fecha = String(c.fecha ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
    const clave = `${c.contrato_id}|${fecha}`;
    rentaPorDia.set(clave, Math.round(((rentaPorDia.get(clave) ?? 0) + (Number(c.monto) || 0)) * 100) / 100);
  }
  const asignado = new Map<string, number>();
  for (const p of pagos) {
    if (!p.contrato_id) continue;
    for (const a of lineasDeAsignaciones(p.asignaciones)) {
      const tipo = (a.tipo ?? "").toLowerCase();
      if (tipo !== "cuenta_diaria" && tipo !== "cuenta") continue;
      const m = /^letra (\d{4}-\d{2}-\d{2})$/i.exec(a.etiqueta ?? "");
      if (!m || m[1] <= hoy) continue;
      const clave = `${p.contrato_id}|${m[1]}`;
      asignado.set(clave, Math.round(((asignado.get(clave) ?? 0) + (Number(a.aplicado) || 0)) * 100) / 100);
    }
  }
  for (const [clave, monto] of asignado) {
    const cubierto = rentaPorDia.get(clave) ?? 0;
    const credito = Math.round((monto - cubierto) * 100) / 100;
    if (credito <= 0.009) continue;
    const contratoId = clave.slice(0, clave.lastIndexOf("|"));
    out.set(contratoId, Math.round(((out.get(contratoId) ?? 0) + credito) * 100) / 100);
  }
  return out;
}

/**
 * Parte el saldo anterior en cuotas atrasadas y cargos vivos del ledger
 * (mantenimiento, panapass, cierre). La suma de las partes cabe en pendienteAnterior.
 * Primero el cierre, luego el mantenimiento, luego el resto de menor a mayor.
 */
export function partesSaldoAnterior(opts: {
  pendienteAnterior: number;
  extras: LineaExtracto[];
}): LineaExtracto[] {
  let resto = Math.round((Number(opts.pendienteAnterior) || 0) * 100) / 100;
  if (resto <= 0.009) return [];

  const partes: LineaExtracto[] = [];
  const extras = [...(opts.extras ?? [])]
    .filter((x) => x.monto > 0.009)
    .sort((a, b) => {
      const rank = (et: string) => {
        if (esCargoBase(et)) return 0;
        if (/manten/i.test(et)) return 1;
        return 2;
      };
      const ra = rank(a.etiqueta);
      const rb = rank(b.etiqueta);
      if (ra !== rb) return ra - rb;
      return a.monto - b.monto;
    });

  for (const x of extras) {
    if (resto <= 0.009) break;
    const take = Math.min(x.monto, resto);
    if (take <= 0.009) continue;
    partes.push({ etiqueta: x.etiqueta, monto: Math.round(take * 100) / 100 });
    resto = Math.round((resto - take) * 100) / 100;
  }

  if (resto > 0.009) {
    partes.unshift({ etiqueta: "cuotas atrasadas", monto: resto });
  }

  return partes;
}
