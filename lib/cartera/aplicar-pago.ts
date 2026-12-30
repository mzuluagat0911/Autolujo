// Árbol de un abono, lun–sáb:
// 1) Tajada del domingo pasado, si sigue sin pagar. Una sola, no el balde.
//    El próximo domingo no se abre. El sábado tampoco.
// 2) Recargo por no pago (la multa ya cargada, no un $5 inventado).
// 3) Compromiso de pago del día: solo el plan de adelante. El que sigue
//    (recogida u otro) espera a que ese saldo quede en cero. Excepción solo
//    si el equipo asigna el rubro a mano.
// 4) Recargo Cierre semana ($10), si está cargado. No es atraso ni letra.
// 5) Letras atrasadas.
// 6) Letra del día.
// 7) Abono inicial financiado. No es acuerdo de pago: va después de la letra.
// 8) Si sobra: días siguientes, cada uno acuerdo y luego letra, y al final el abono.
//    El próximo domingo no se llena, salvo que el pago traiga ese rubro.
//    Sábado: el sobrante no se adelanta solo.
//
// Préstamo abierto: el mismo árbol, el mismo orden. La letra del día (y la
// de los días siguientes) es la del carro prestado. Acuerdo, domingo, recargo,
// letras atrasadas y abono siguen en el carro anterior. Un comprobante se
// parte en dos pagos para que cada peso baje el contrato que corresponde.
//
// Domingo, si un acuerdo de pago todavía cobra ese día:
// 1) Ese acuerdo, antes que la letra atrasada. La tajada del contrato queda en $0.
// 2) Letra atrasada. No se abre letra nueva.
// 3) El excedente baja el saldo del plan y luego la letra siguiente. No llena el balde.
// Domingo, si el abono inicial es solo domingos: no hay tajada (el paquete entra
// el domingo después de cubrir el abono). Primero la letra atrasada, después el abono.
// Domingo, si ese plan ya no cobra el domingo:
// 1) La tajada del día, antes que la letra atrasada y que otro concepto.
// 2) Recargo, cuota de acuerdo que toque hoy, letra atrasada.
// 3) El excedente va a la letra siguiente, salvo que quede saldo de acuerdo
//    (baja el plan) o el pago traiga rubro domingo (adelanta el próximo
//    domingo, solo hasta el balde que queda). El atraso ya se comió en el 2.

import { createServerSupabase } from "@/lib/supabase/server";
import { distribuirPago } from "./rules";
import { cuotaDeFecha, letraDiariaEnDomingo, penalidadDe, type TerminosCuota } from "./cuota";
import { descuentoLetraDe } from "./descuento-letra";
import { calcularCifras, cubrioCuotaDelDia } from "./cifras";
import { cargosExtraPorContrato, partirCargosNoLetra } from "./extracto-desglose";
import { acuerdoCobraDomingo, cuotaAcuerdoHoy, esAbonoInicial, planAbonoInicial, planQueCobra, programadoAcuerdoDe, type AcuerdoActivo } from "./acuerdo";
import { soltarPaqueteDomingos } from "./domingos-aplazados";
import { devolucionDeVehiculo, devolucionVigente } from "./devolucion";
import { inactivacionDeVehiculo, inactivacionVigente } from "./inactivo";
import { pausaDeVehiculo, pausaVigente } from "./pausa-productiva";
import { vinculoPrestamoDe } from "./prestamo";
import { diaSemana, fechaContable, hoyPanama, pasoCorte, esPagoPuntual, esDomingo, domingoDelCiclo, rangoDiaPanama } from "./fecha";
import { tajadaDomingoQueFalta } from "./cifras";
import { atrasoAcuerdoPorContrato, pagoHoyContrato } from "./pagos-dia";
import type { AsignacionPago, Obligacion, ResultadoPago, TipoObligacion } from "./types";
import { asegurarCargosAcuerdoDelPago, abonoDeAltaYaCargado, borrarCargosAcuerdoDelPago } from "./espejo-acuerdo";

export { asegurarCargosAcuerdoDelPago, borrarCargosAcuerdoDelPago };
import {
  asegurarCargoSalida,
  borrarCargoSalidaDelPago,
  destinoDePago,
  idsVehiculoYCliente,
  upsertSalidaAutorizada,
} from "./salidas-aplicar";
import { destinoLibre, destinoPorNombre, partirMontoInterior, type DestinoInterior } from "./salidas-interior";
import { CARGO_DE_CONCEPTO, cubetaDeConcepto, decidirCargoDeConcepto } from "./rubros-pago";
import { lineaPagaExtension, motivoExtensionDe } from "./extension";
import { quitarCierreSiLaLetraQuedoCubierta } from "./cierre-semana";
import { asegurarLetraAdelantada } from "./devengo";

export const PRIORIDAD: Record<TipoObligacion, number> = {
  salida_interior: 5,
  recargo: 8,
  acuerdo: 12,
  cierre_semana: 15,
  saldo_anterior: 20,
  cuenta_diaria: 30,
  abono_inicial: 35,
  domingo: 6,
  mantenimiento: 41,
  panapass: 42,
  exceso_km: 44,
  ajuste: 45,
  recogida: 46,
  cobro_presencial: 40,
};

const ETIQUETA: Record<TipoObligacion, string> = {
  salida_interior: "salida al interior",
  acuerdo: "arreglo",
  abono_inicial: "abono inicial",
  saldo_anterior: "saldo anterior",
  recargo: "recargo",
  cuenta_diaria: "cuota de hoy",
  domingo: "domingo",
  mantenimiento: "mantenimiento",
  panapass: "panapass",
  cierre_semana: "Recargo Cierre semana",
  exceso_km: "exceso de kilometraje",
  ajuste: "ajuste",
  recogida: "recogida de vehículo",
  cobro_presencial: "cobro presencial",
};

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function diaSiguiente(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + n));
  return dt.toISOString().slice(0, 10);
}

/** Sobrante: días siguientes. En cada día, el acuerdo de pago, luego la letra, luego el abono inicial.
 *  `letraDesde`: no abre letra antes de fecha_inicio_letra. Con `letra` en 0 no adelanta cuenta. */
function adelantarDias(opts: {
  sobrante: number;
  acuerdos: AcuerdoActivo[];
  abono?: AcuerdoActivo | null;
  letra: number;
  desde: string;
  /** Primera fecha en la que puede nacer letra (fecha_inicio_letra). */
  letraDesde?: string | null;
}): { asignaciones: AsignacionPago[]; sobrante: number; aplicado: number } {
  let queda = r2(opts.sobrante);
  const saldos = new Map(opts.acuerdos.map((a) => [a.id, Math.max(Number(a.saldo) || 0, 0)]));
  if (opts.abono) saldos.set(opts.abono.id, Math.max(Number(opts.abono.saldo) || 0, 0));
  const asignaciones: AsignacionPago[] = [];
  let aplicado = 0;
  const pisoLetra = (opts.letraDesde ?? "").trim();
  for (let i = 1; i <= 14 && queda > 0.009; i++) {
    const fecha = diaSiguiente(opts.desde, i);
    const vivo = opts.acuerdos.find((a) => (saldos.get(a.id) ?? 0) > 0.009);
    if (vivo) {
      const a = vivo;
      const cupo = Math.min(cuotaAcuerdoHoy(a, fecha), saldos.get(a.id) ?? 0, queda);
      if (cupo > 0.009) {
        const toma = r2(cupo);
        asignaciones.push({
          tipo: "acuerdo",
          aplicado: toma,
          ref: a.id,
          etiqueta: `acuerdo ${fecha}`,
        });
        saldos.set(a.id, r2((saldos.get(a.id) ?? 0) - toma));
        queda = r2(queda - toma);
        aplicado = r2(aplicado + toma);
      }
    }
    const letraPermitida =
      opts.letra > 0.009 && (!pisoLetra || fecha >= pisoLetra);
    if (letraPermitida && queda > 0.009) {
      const toma = r2(Math.min(opts.letra, queda));
      asignaciones.push({ tipo: "cuenta_diaria", aplicado: toma, etiqueta: `letra ${fecha}` });
      queda = r2(queda - toma);
      aplicado = r2(aplicado + toma);
    }
    if (opts.abono && queda > 0.009) {
      const cupo = Math.min(cuotaAcuerdoHoy(opts.abono, fecha), saldos.get(opts.abono.id) ?? 0, queda);
      if (cupo > 0.009) {
        const toma = r2(cupo);
        asignaciones.push({
          tipo: "abono_inicial",
          aplicado: toma,
          ref: opts.abono.id,
          etiqueta: "abono inicial",
        });
        saldos.set(opts.abono.id, r2((saldos.get(opts.abono.id) ?? 0) - toma));
        queda = r2(queda - toma);
        aplicado = r2(aplicado + toma);
      }
    }
  }
  return { asignaciones, sobrante: queda, aplicado };
}

/** Excedente de un domingo, después de la tajada y de lo que ya está vencido.
 *  Rubro domingo: el balde, hasta donde quede. Si no, el saldo del acuerdo.
 *  Lo que aún sobre: letras siguientes, sin abrir otra tajada. */
export function partirSobranteDomingo(opts: {
  sobrante: number;
  ya: AsignacionPago[];
  acuerdos: AcuerdoActivo[];
  letra: number;
  desde: string;
  /** Primera fecha en la que puede nacer letra (fecha_inicio_letra). */
  letraDesde?: string | null;
  bucketNeto: number;
  adelantarDomingo: boolean;
}): { asignaciones: AsignacionPago[]; sobrante: number; aplicado: number } {
  let queda = r2(opts.sobrante);
  const extra: AsignacionPago[] = [];
  let aplicado = 0;
  const tomar = (asig: AsignacionPago) => {
    extra.push(asig);
    queda = r2(queda - asig.aplicado);
    aplicado = r2(aplicado + asig.aplicado);
  };

  if (opts.adelantarDomingo && queda > 0.009) {
    const yaDom = yaAplicado([...opts.ya, ...extra], "domingo");
    const cupo = r2(Math.max(opts.bucketNeto - yaDom, 0));
    const toma = r2(Math.min(queda, cupo));
    if (toma > 0.009) {
      tomar({ tipo: "domingo", aplicado: toma, etiqueta: ETIQUETA.domingo });
    }
  }

  if (queda > 0.009) {
    const todas = [...opts.ya, ...extra];
    for (const a of opts.acuerdos) {
      if (queda <= 0.009) break;
      const cupo = r2(Math.max((Number(a.saldo) || 0) - yaAplicado(todas, "acuerdo", a.id), 0));
      const toma = r2(Math.min(queda, cupo));
      if (toma <= 0.009) continue;
      tomar({
        tipo: "acuerdo",
        aplicado: toma,
        ref: a.id,
        etiqueta: a.descripcion?.trim() || "acuerdo",
      });
    }
  }

  if (queda > 0.009 && opts.letra > 0.009) {
    const adelanto = adelantarDias({
      sobrante: queda,
      acuerdos: [],
      letra: opts.letra,
      desde: opts.desde,
      letraDesde: opts.letraDesde,
    });
    extra.push(...adelanto.asignaciones);
    aplicado = r2(aplicado + adelanto.aplicado);
    queda = adelanto.sobrante;
  }

  return { asignaciones: extra, sobrante: queda, aplicado };
}

/**
 * El recargo cargado vive dentro del saldo de la letra. Al partir el pago se
 * saca de ahí: la línea de recargo va primero y la letra no se paga dos veces.
 * `yaFueraDeLaLetra` es la multa de hoy que el estado de cuenta ya restó.
 */
export function partirRecargoDeLaLetra(opts: {
  pendienteAnterior: number;
  cuotaHoy: number;
  recargoAbierto: number;
  yaFueraDeLaLetra?: number;
}): { pendienteAnterior: number; cuotaHoy: number; recargoHoy: number } {
  const recargoHoy = r2(Math.max(Number(opts.recargoAbierto) || 0, 0));
  const yaFuera = r2(Math.min(Math.max(Number(opts.yaFueraDeLaLetra) || 0, 0), recargoHoy));
  let dentro = r2(recargoHoy - yaFuera);
  let pendiente = r2(Math.max(Number(opts.pendienteAnterior) || 0, 0));
  let cuota = r2(Math.max(Number(opts.cuotaHoy) || 0, 0));
  const tomaPend = r2(Math.min(pendiente, dentro));
  pendiente = r2(pendiente - tomaPend);
  dentro = r2(dentro - tomaPend);
  const tomaCuota = r2(Math.min(cuota, dentro));
  cuota = r2(cuota - tomaCuota);
  return { pendienteAnterior: pendiente, cuotaHoy: cuota, recargoHoy };
}

/**
 * El Recargo Cierre semana vive dentro del saldo, pero no es letra atrasada.
 * Se saca de ahí y se cobra después del acuerdo y antes de las letras atrasadas.
 * Solo entra lo que todavía cabe en el saldo: un cargo ya cubierto no se vuelve a pedir.
 */
export function partirCierreDeLaLetra(opts: {
  pendienteAnterior: number;
  cierreAbierto: number;
}): { pendienteAnterior: number; cierreHoy: number } {
  const abierto = r2(Math.max(Number(opts.cierreAbierto) || 0, 0));
  const pendiente = r2(Math.max(Number(opts.pendienteAnterior) || 0, 0));
  const cierreHoy = r2(Math.min(pendiente, abierto));
  return { pendienteAnterior: r2(pendiente - cierreHoy), cierreHoy };
}

/** El pago del alta ya cobró su abono. Ese monto no es un pago del plan restante. */
export function pagoEsAltaContrato(pago: {
  asignaciones?: unknown;
  notas?: string | null;
}): boolean {
  const raw = pago.asignaciones;
  if (
    raw &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    (raw as { origen?: unknown }).origen === "alta_contrato"
  ) {
    return true;
  }
  return (pago.notas ?? "").startsWith("Alta de contrato");
}

/** Cuánto de un abono asignado debe bajar el plan que quedó al firmar. */
export function abonoQueBajaPlanRestante(opts: {
  altaContrato: boolean;
  aplicado: number;
}): number {
  if (opts.altaContrato) return 0;
  return Math.round(Math.max(Number(opts.aplicado) || 0, 0) * 100) / 100;
}

function esAbonoAsignado(a: { tipo?: string; etiqueta?: string | null }): boolean {
  const tipo = a.tipo ?? "";
  if (tipo === "abono_inicial" || tipo === "abono" || tipo === "afiliacion") return true;
  return tipo === "acuerdo" && /abono\s*inicial/i.test(a.etiqueta ?? "");
}

function yaAplicado(ya: AsignacionPago[], tipo: TipoObligacion, ref?: string): number {
  return r2(
    ya
      .filter((a) => {
        if (tipo === "abono_inicial") return esAbonoAsignado(a) && (ref ? !a.ref || a.ref === ref : true);
        return a.tipo === tipo && (ref ? a.ref === ref : true);
      })
      .reduce((s, a) => s + a.aplicado, 0),
  );
}

/** Lo que todavía falta, descontando abonos de hoy que ya se partieron. */
export function obligacionesRestantes(
  base: {
    acuerdos: { id: string; monto: number; etiqueta?: string }[];
    abono?: { id: string; monto: number } | null;
    pendienteAnterior: number;
    recargoHoy: number;
    cierreHoy?: number;
    cuotaHoy: number;
    domingoHoy?: number;
  },
  ya: AsignacionPago[],
): Obligacion[] {
  const out: Obligacion[] = [];
  for (const a of base.acuerdos) {
    const monto = r2(Math.max(a.monto - yaAplicado(ya, "acuerdo", a.id), 0));
    if (monto > 0.009) {
      out.push({
        tipo: "acuerdo",
        prioridad: PRIORIDAD.acuerdo,
        monto,
        ref: a.id,
        etiqueta: a.etiqueta ?? ETIQUETA.acuerdo,
      });
    }
  }
  if (base.abono && base.abono.monto > 0.009) {
    const monto = r2(Math.max(base.abono.monto - yaAplicado(ya, "abono_inicial", base.abono.id), 0));
    if (monto > 0.009) {
      out.push({
        tipo: "abono_inicial",
        prioridad: PRIORIDAD.abono_inicial,
        monto,
        ref: base.abono.id,
        etiqueta: ETIQUETA.abono_inicial,
      });
    }
  }
  const cierre = r2(Math.max((base.cierreHoy ?? 0) - yaAplicado(ya, "cierre_semana"), 0));
  if (cierre > 0.009) {
    out.push({
      tipo: "cierre_semana",
      prioridad: PRIORIDAD.cierre_semana,
      monto: cierre,
      etiqueta: ETIQUETA.cierre_semana,
    });
  }
  const pend = r2(Math.max(base.pendienteAnterior - yaAplicado(ya, "saldo_anterior"), 0));
  if (pend > 0.009) {
    out.push({ tipo: "saldo_anterior", prioridad: PRIORIDAD.saldo_anterior, monto: pend, etiqueta: ETIQUETA.saldo_anterior });
  }
  const rec = r2(Math.max(base.recargoHoy - yaAplicado(ya, "recargo"), 0));
  if (rec > 0.009) {
    out.push({ tipo: "recargo", prioridad: PRIORIDAD.recargo, monto: rec, etiqueta: ETIQUETA.recargo });
  }
  const cuota = r2(Math.max(base.cuotaHoy - yaAplicado(ya, "cuenta_diaria"), 0));
  if (cuota > 0.009) {
    out.push({ tipo: "cuenta_diaria", prioridad: PRIORIDAD.cuenta_diaria, monto: cuota, etiqueta: ETIQUETA.cuenta_diaria });
  }
  const dom = r2(Math.max((base.domingoHoy ?? 0) - yaAplicado(ya, "domingo"), 0));
  if (dom > 0.009) {
    out.push({
      tipo: "domingo",
      prioridad: PRIORIDAD.domingo,
      monto: dom,
      etiqueta: ETIQUETA.domingo,
    });
  }
  return out;
}

export function textoComoSeAplico(r: ResultadoPago, money: (n: number) => string): string {
  if (r.asignaciones.length === 0) {
    return r.sobrante > 0.009
      ? `El pago de ${money(r.sobrante)} quedó a favor; no había deudas abiertas.`
      : "No había deudas abiertas a las que aplicar el pago.";
  }
  const partes = r.asignaciones.map((a) => {
    const nombre = a.etiqueta ?? ETIQUETA[a.tipo];
    const prep = /^(cuota|cuenta|salida)\b/i.test(nombre) ? "a la" : "al";
    return `${money(a.aplicado)} ${prep} ${nombre}`;
  });
  let s = `Se aplicó así: ${partes.join(", ")}.`;
  if (r.sobrante > 0.009) s += ` Quedaron ${money(r.sobrante)} a favor.`;
  return s;
}

type PagoRow = {
  id: string;
  contrato_id: string | null;
  cliente_id?: string | null;
  monto: number;
  pagado_at: string;
  estado_conciliacion: string;
  asignaciones: ResultadoPago | AsignacionPago[] | null;
  notas: string | null;
  rubro?: string | null;
  destino_interior?: string | null;
};

function destinoDesdePago(p: PagoRow): DestinoInterior | null {
  const d = destinoDePago(p.destino_interior);
  if (d) return d;
  const m = /RUBRO:\s*salida_interior\s+(.+?)\s+\$/i.exec(p.notas ?? "");
  if (m?.[1]) return destinoPorNombre(m[1].trim()) ?? destinoLibre(m[1].trim(), Number(p.monto) || 0);
  if (p.rubro === "salida_interior" || p.destino_interior === "otro") {
    return destinoLibre("Otro destino", Number(p.monto) || 0);
  }
  return null;
}

function parseAsignaciones(raw: unknown): ResultadoPago | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as ResultadoPago;
  if (Array.isArray(o.asignaciones)) return o;
  if (Array.isArray(raw)) {
    const asignaciones = raw as AsignacionPago[];
    const totalAplicado = r2(asignaciones.reduce((s, a) => s + a.aplicado, 0));
    return { asignaciones, sobrante: 0, totalAplicado };
  }
  return null;
}

/** El abono inicial no es letra. Si el pago lo trae, el cargo entra al confirmar. */
export async function asegurarCargoAbonoDelPago(opts: {
  contratoId: string;
  pagoId: string;
  fecha: string;
  asignaciones: AsignacionPago[];
}): Promise<void> {
  const monto = r2(
    opts.asignaciones
      .filter((a) => String(a.tipo) === "abono" && (Number(a.aplicado) || 0) > 0.009)
      .reduce((s, a) => s + Number(a.aplicado), 0),
  );
  if (monto <= 0.009) return;
  if (
    await abonoDeAltaYaCargado({
      contratoId: opts.contratoId,
      pagoId: opts.pagoId,
      fecha: opts.fecha,
      monto,
    })
  ) {
    return;
  }
  const sb = createServerSupabase();
  const espejo = await sb
    .from("cargos")
    .select("id, concepto")
    .eq("pago_id", opts.pagoId)
    .eq("tipo", "acuerdo");
  const yaEspejo = ((espejo.data ?? []) as { concepto: string | null }[]).some((c) =>
    /abono\s*inicial/i.test(c.concepto ?? ""),
  );
  if (yaEspejo) return;
  const ya = await sb.from("cargos").select("id").eq("pago_id", opts.pagoId).eq("tipo", "afiliacion").limit(1);
  if (ya.error && !/pago_id/i.test(ya.error.message)) return;
  if ((ya.data ?? []).length > 0) return;
  const fila: Record<string, unknown> = {
    contrato_id: opts.contratoId,
    pago_id: opts.pagoId,
    fecha: opts.fecha,
    tipo: "afiliacion",
    concepto_codigo: "AFILIACION",
    concepto: "Abono inicial",
    monto,
  };
  const ins = await sb.from("cargos").insert(fila);
  if (ins.error && /pago_id|concepto_codigo/i.test(ins.error.message)) {
    delete fila.pago_id;
    delete fila.concepto_codigo;
    await sb.from("cargos").insert(fila);
  }
}

function esAsignacionCierre(a: AsignacionPago): boolean {
  if (a.tipo === "cierre_semana") return true;
  return /cierre(\s+de)?\s+semana/i.test(a.etiqueta ?? "");
}

function esAsignacionRecargo(a: AsignacionPago): boolean {
  if (esAsignacionCierre(a)) return false;
  if (a.tipo === "recargo") return true;
  return /recargo|por no pagar/i.test(a.etiqueta ?? "");
}

function esCargoRecargo(c: {
  tipo: string;
  concepto: string | null;
  concepto_codigo: string | null;
}): boolean {
  const codigo = (c.concepto_codigo ?? "").toUpperCase();
  if (codigo === "CIERRE_SEMANA" || /cierre(\s+de)?\s+semana/i.test(c.concepto ?? "")) return false;
  if (codigo === "PAGO_TARDE") return true;
  return c.tipo === "multa" && /recargo|por no pagar|pago despu[eé]s/i.test(c.concepto ?? "");
}

/** Multa de recargo que sigue abierta: la que ningún pago cubrió, ni nombrada ni dentro del saldo anterior. */
async function recargoAbiertoDelContrato(contratoId: string, excluirPagoId: string): Promise<number> {
  const { atribuirRecargos, lineasAsignadas } = await import("./recargo-cubierto");
  const sb = createServerSupabase();
  const [{ data: cargos }, { data: pagos }] = await Promise.all([
    sb
      .from("cargos")
      .select("id, fecha, monto, tipo, concepto, concepto_codigo, pago_id")
      .eq("contrato_id", contratoId)
      .eq("tipo", "multa"),
    sb
      .from("pagos")
      .select("id, fecha, monto, rubro, asignaciones")
      .eq("contrato_id", contratoId)
      .in("estado_conciliacion", ["conciliado", "manual"])
      .neq("id", excluirPagoId),
  ]);
  const { abierto } = atribuirRecargos(
    ((cargos ?? []) as {
      id: string;
      fecha: string | null;
      monto: number;
      tipo: string;
      concepto: string | null;
      concepto_codigo: string | null;
      pago_id: string | null;
    }[]).map((c) => ({
      id: c.id,
      fecha: c.fecha ?? "",
      monto: Number(c.monto) || 0,
      tipo: c.tipo,
      concepto: c.concepto,
      conceptoCodigo: c.concepto_codigo,
      pagoId: c.pago_id,
    })),
    ((pagos ?? []) as {
      id: string;
      fecha: string | null;
      monto: number;
      rubro: string | null;
      asignaciones: unknown;
    }[]).map((p) => {
      const lineas = lineasAsignadas(p.asignaciones);
      if (lineas.length === 0 && (p.rubro ?? "").toLowerCase() === "recargo") {
        lineas.push({ tipo: "recargo", etiqueta: "recargo", aplicado: Number(p.monto) || 0 });
      }
      return { id: p.id, fecha: p.fecha ?? "", lineas };
    }),
  );
  return abierto;
}

/** Recargo Cierre semana que ningún pago marcó todavía como ese concepto. */
async function cierreAbiertoDelContrato(contratoId: string, excluirPagoId: string): Promise<number> {
  const sb = createServerSupabase();
  const [{ data: cargos }, { data: pagos }] = await Promise.all([
    sb
      .from("cargos")
      .select("monto, concepto_codigo, pago_id")
      .eq("contrato_id", contratoId)
      .eq("concepto_codigo", "CIERRE_SEMANA"),
    sb
      .from("pagos")
      .select("id, monto, rubro, asignaciones")
      .eq("contrato_id", contratoId)
      .in("estado_conciliacion", ["conciliado", "manual"])
      .neq("id", excluirPagoId),
  ]);
  let abierto = 0;
  for (const c of (cargos ?? []) as { monto: number; pago_id: string | null }[]) {
    if (c.pago_id) continue;
    abierto = r2(abierto + (Number(c.monto) || 0));
  }
  if (abierto <= 0.009) return 0;
  for (const p of (pagos ?? []) as { monto: number; rubro: string | null; asignaciones: unknown }[]) {
    const parsed = parseAsignaciones(p.asignaciones);
    const marcado = parsed
      ? r2(parsed.asignaciones.filter(esAsignacionCierre).reduce((s, a) => s + (Number(a.aplicado) || 0), 0))
      : 0;
    const abono = marcado > 0.009 ? marcado : (p.rubro ?? "") === "cierre_semana" ? Number(p.monto) || 0 : 0;
    if (abono <= 0.009) continue;
    abierto = r2(Math.max(abierto - abono, 0));
  }
  return abierto;
}

/**
 * El recargo vive fuera de la letra, igual que el acuerdo: el pago baja el
 * saldo único. Si el equipo asigna una parte a recargo y no hay cargo que
 * la cubra, se carga esa diferencia para que no se descuente de la letra.
 * Si el cargo ya existe (lo cargó el equipo), no se duplica.
 */
export async function asegurarCargoRecargoDelPago(opts: {
  contratoId: string;
  pagoId: string;
  fecha: string;
  asignaciones: AsignacionPago[];
}): Promise<void> {
  const sb = createServerSupabase();
  const monto = r2(
    opts.asignaciones
      .filter(esAsignacionRecargo)
      .reduce((s, a) => s + (Number(a.aplicado) || 0), 0),
  );

  const { data: cargos } = await sb
    .from("cargos")
    .select("id, monto, tipo, concepto, concepto_codigo, pago_id")
    .eq("contrato_id", opts.contratoId);
  const recargos = ((cargos ?? []) as {
    id: string;
    monto: number;
    tipo: string;
    concepto: string | null;
    concepto_codigo: string | null;
    pago_id: string | null;
  }[]).filter(esCargoRecargo);
  const propios = recargos.filter((c) => c.pago_id === opts.pagoId);
  const ajenos = r2(
    recargos
      .filter((c) => c.pago_id !== opts.pagoId)
      .reduce((s, c) => s + (Number(c.monto) || 0), 0),
  );

  const { data: otros } = await sb
    .from("pagos")
    .select("id, asignaciones")
    .eq("contrato_id", opts.contratoId)
    .in("estado_conciliacion", ["conciliado", "manual"])
    .neq("id", opts.pagoId);
  let otrosAbonos = 0;
  for (const p of (otros ?? []) as { asignaciones: unknown }[]) {
    const parsed = parseAsignaciones(p.asignaciones);
    if (!parsed) continue;
    for (const a of parsed.asignaciones) {
      if (esAsignacionRecargo(a)) otrosAbonos += Number(a.aplicado) || 0;
    }
  }
  const libre = r2(Math.max(ajenos - r2(otrosAbonos), 0));
  const falta = r2(Math.max(monto - libre, 0));
  const sumaPropia = r2(propios.reduce((s, c) => s + (Number(c.monto) || 0), 0));
  if (Math.abs(sumaPropia - falta) < 0.05 && (falta > 0.009) === (propios.length > 0)) return;

  if (propios.length > 0) {
    await sb.from("cargos").delete().in("id", propios.map((c) => c.id));
  }
  if (falta <= 0.009) return;

  const fila: Record<string, unknown> = {
    contrato_id: opts.contratoId,
    fecha: opts.fecha,
    tipo: "multa",
    concepto: "Recargo",
    concepto_codigo: "PAGO_TARDE",
    monto: falta,
    pago_id: opts.pagoId,
  };
  const { error } = await sb.from("cargos").insert(fila);
  if (error && /pago_id|concepto_codigo/i.test(error.message)) {
    delete fila.pago_id;
    delete fila.concepto_codigo;
    const retry = await sb.from("cargos").insert(fila);
    if (retry.error) console.error("[aplicar-pago] cargo recargo:", retry.error.message);
  } else if (error) {
    console.error("[aplicar-pago] cargo recargo:", error.message);
  }
}

/**
 * Domingo, mantenimiento, panapass y el resto viven fuera de la letra.
 * Si el equipo asigna plata a uno:
 * 1) Si ya hay cargo suelto del alta (sin pago_id), se RECLAMA (no se duplica).
 * 2) Si no hay, se inserta solo la diferencia.
 * Panapass del alta + espejo del pago = se vuelve a cobrar (AL 328).
 */
export async function asegurarCargosConceptoDelPago(opts: {
  contratoId: string;
  pagoId: string;
  fecha: string;
  asignaciones: AsignacionPago[];
}): Promise<void> {
  const sb = createServerSupabase();
  const pedidos = new Map<string, number>();
  for (const a of opts.asignaciones) {
    // La extensión ya bajó su plan. El espejo tipo acuerdo la separa de la letra.
    // Si se trata como cargo suelto, reclama el alta y el pago se resta de la cuenta.
    if (lineaPagaExtension(a)) continue;
    const cubeta = cubetaDeConcepto(a.tipo, a.etiqueta);
    // El abono inicial lo cubre el cargo espejo (tipo acuerdo). Un cargo de
    // afiliación además le baja otra vez la letra y no toca el saldo del plan.
    if (cubeta === "abono inicial") continue;
    if (!cubeta || cubeta === "por no pagar" || !CARGO_DE_CONCEPTO[a.tipo]) continue;
    pedidos.set(cubeta, r2((pedidos.get(cubeta) ?? 0) + (Number(a.aplicado) || 0)));
  }

  const { data: cargos } = await sb
    .from("cargos")
    .select("id, monto, tipo, concepto, concepto_codigo, pago_id")
    .eq("contrato_id", opts.contratoId);
  const filas = (cargos ?? []) as {
    id: string;
    monto: number;
    tipo: string;
    concepto: string | null;
    concepto_codigo: string | null;
    pago_id: string | null;
  }[];

  const { data: otros } = await sb
    .from("pagos")
    .select("id, asignaciones")
    .eq("contrato_id", opts.contratoId)
    .in("estado_conciliacion", ["conciliado", "manual"])
    .neq("id", opts.pagoId);
  const abonoAjeno = new Map<string, number>();
  for (const p of (otros ?? []) as { asignaciones: unknown }[]) {
    const parsed = parseAsignaciones(p.asignaciones);
    if (!parsed) continue;
    for (const a of parsed.asignaciones) {
      const cubeta = cubetaDeConcepto(a.tipo, a.etiqueta);
      if (!cubeta || cubeta === "por no pagar") continue;
      abonoAjeno.set(cubeta, r2((abonoAjeno.get(cubeta) ?? 0) + (Number(a.aplicado) || 0)));
    }
  }

  const cubetas = new Set<string>([
    ...pedidos.keys(),
    ...filas
      .filter((c) => c.pago_id === opts.pagoId)
      .map((c) => cubetaDeCargoFila(c))
      .filter((c): c is string => Boolean(c) && c !== "por no pagar"),
  ]);

  for (const cubeta of cubetas) {
    const spec = Object.entries(CARGO_DE_CONCEPTO).find(
      ([tipo]) => cubetaDeConcepto(tipo, ETIQUETA[tipo as TipoObligacion]) === cubeta,
    )?.[1];
    if (!spec) continue;
    const monto = pedidos.get(cubeta) ?? 0;
    const deCubeta = filas.filter((c) => cubetaDeCargoFila(c) === cubeta);
    const propios = deCubeta.filter((c) => c.pago_id === opts.pagoId);
    const abiertos = deCubeta.filter((c) => !c.pago_id);
    const deOtrosPagos = deCubeta.filter((c) => c.pago_id && c.pago_id !== opts.pagoId);
    const sumaAbiertos = r2(abiertos.reduce((s, c) => s + (Number(c.monto) || 0), 0));
    const sumaOtros = r2(deOtrosPagos.reduce((s, c) => s + (Number(c.monto) || 0), 0));
    const decision = decidirCargoDeConcepto({
      asignado: monto,
      abiertos: sumaAbiertos,
      deOtrosPagos: sumaOtros,
      pagadoPorOtros: abonoAjeno.get(cubeta) ?? 0,
    });

    // Espejos viejos de este pago sobran si el alta ya cubre.
    if (decision.reclamarAbiertos || decision.faltaInsertar <= 0.009) {
      if (propios.length > 0) {
        await sb.from("cargos").delete().in("id", propios.map((c) => c.id));
      }
    }

    if (decision.reclamarAbiertos) {
      let resto = monto;
      for (const c of abiertos) {
        if (resto <= 0.009) break;
        await sb.from("cargos").update({ pago_id: opts.pagoId }).eq("id", c.id).is("pago_id", null);
        // Refleja en memoria por si la cubeta se repite (no debería).
        c.pago_id = opts.pagoId;
        resto = r2(resto - (Number(c.monto) || 0));
      }
      continue;
    }

    const falta = decision.faltaInsertar;
    const sumaPropia = r2(propios.reduce((s, c) => s + (Number(c.monto) || 0), 0));
    if (Math.abs(sumaPropia - falta) < 0.05 && (falta > 0.009) === (propios.length > 0)) continue;
    if (propios.length > 0) {
      await sb.from("cargos").delete().in("id", propios.map((c) => c.id));
    }
    if (falta <= 0.009) continue;
    const fila: Record<string, unknown> = {
      contrato_id: opts.contratoId,
      fecha: opts.fecha,
      tipo: spec.tipo,
      concepto: spec.concepto,
      monto: falta,
      pago_id: opts.pagoId,
    };
    if (spec.codigo) fila.concepto_codigo = spec.codigo;
    const { error } = await sb.from("cargos").insert(fila);
    if (error && /pago_id|concepto_codigo/i.test(error.message)) {
      delete fila.pago_id;
      delete fila.concepto_codigo;
      const retry = await sb.from("cargos").insert(fila);
      if (retry.error) console.error("[aplicar-pago] cargo concepto:", retry.error.message);
    } else if (error) {
      console.error("[aplicar-pago] cargo concepto:", error.message);
    }
  }
}

/** Al revertir un pago: suelta cargos del alta y borra espejos de concepto. */
export async function liberarCargosConceptoDelPago(pagoId: string): Promise<void> {
  if (!pagoId) return;
  const sb = createServerSupabase();
  const { data } = await sb
    .from("cargos")
    .select("id, contrato_id, monto, tipo, concepto, concepto_codigo, pago_id")
    .eq("pago_id", pagoId);
  const propios = (data ?? []) as {
    id: string;
    contrato_id: string;
    monto: number;
    tipo: string;
    concepto: string | null;
    concepto_codigo: string | null;
    pago_id: string | null;
  }[];
  if (propios.length === 0) return;

  const porContrato = new Map<string, typeof propios>();
  for (const c of propios) {
    if (c.tipo === "acuerdo" || c.tipo === "renta" || c.tipo === "cuenta_diaria") continue;
    const cubeta = cubetaDeCargoFila(c);
    if (!cubeta || cubeta === "por no pagar" || cubeta === "abono inicial") continue;
    const lista = porContrato.get(c.contrato_id) ?? [];
    lista.push(c);
    porContrato.set(c.contrato_id, lista);
  }

  for (const [contratoId, lista] of porContrato) {
    const { data: hermanos } = await sb
      .from("cargos")
      .select("id, monto, tipo, concepto, concepto_codigo, pago_id")
      .eq("contrato_id", contratoId);
    const todos = (hermanos ?? []) as {
      id: string;
      monto: number;
      tipo: string;
      concepto: string | null;
      concepto_codigo: string | null;
      pago_id: string | null;
    }[];
    for (const c of lista) {
      const cubeta = cubetaDeCargoFila(c);
      if (!cubeta) continue;
      const hayOtroAbierto = todos.some(
        (h) => h.id !== c.id && !h.pago_id && cubetaDeCargoFila(h) === cubeta,
      );
      if (hayOtroAbierto) {
        // Era espejo: el alta sigue suelto.
        await sb.from("cargos").delete().eq("id", c.id);
      } else {
        // Era el del alta reclamado: se suelta.
        await sb.from("cargos").update({ pago_id: null }).eq("id", c.id);
      }
    }
  }
}

export function cubetaDeCargoFila(c: {
  tipo: string;
  concepto: string | null;
  concepto_codigo: string | null;
}): string | null {
  // El espejo del acuerdo o de la extensión es tipo acuerdo. Aunque el
  // concepto diga Piratería, no es el cargo del alta y no se reclama ni se borra.
  if (c.tipo === "acuerdo") return null;
  const codigo = (c.concepto_codigo ?? "").toUpperCase();
  if (codigo === "DOMINGOS" || /\bdomingo\b/i.test(c.concepto ?? "")) return "domingo";
  if (codigo === "124" || /manten/i.test(c.concepto ?? "")) return "mantenimiento";
  if (codigo === "PANAPASS" || c.tipo === "panapass" || /panapass/i.test(c.concepto ?? "")) return "panapass";
  // El abono de la entrada ya es un cargo. Si esta lectura no lo ve, cada
  // guardado de la asignación vuelve a cargarlo (AL 323: $150 × 3).
  if (codigo === "AFILIACION" || c.tipo === "afiliacion" || /abono\s*inicial|afiliaci[oó]n/i.test(c.concepto ?? "")) {
    return "abono inicial";
  }
  if (codigo === "PIRATERIA" || /pirater/i.test(c.concepto ?? "")) return "piratería";
  if (codigo === "SEGURO_MENOR" || (/seguro/i.test(c.concepto ?? "") && /menor|edad/i.test(c.concepto ?? ""))) {
    return "seguro menor de edad";
  }
  if (codigo === "AREA_GEOGRAFICA" || /geogr[aá]fica/i.test(c.concepto ?? "")) return "área geográfica";
  if (codigo === "BENEFICIARIO" || /beneficiario/i.test(c.concepto ?? "")) return "beneficiario adicional";
  if (codigo === "EXTENSION" || /^extensi[oó]n\b/i.test(c.concepto ?? "")) return "extensión";
  if (codigo === "CIERRE_SEMANA" || /cierre(\s+de)?\s+semana/i.test(c.concepto ?? "")) return "cierre de semana";
  if (codigo === "122" || (/exceso/i.test(c.concepto ?? "") && /km|kilom/i.test(c.concepto ?? ""))) {
    return "exceso de kilometraje";
  }
  if (c.tipo === "ajuste" || /negociaci[oó]n|^ajuste\b/i.test(c.concepto ?? "")) return "ajuste";
  if (codigo === "RECOGIDA" || /recogida/i.test(c.concepto ?? "")) return "recogida de vehículo";
  if (codigo === "PRESENCIAL" || /presencial/i.test(c.concepto ?? "")) return "cobro presencial";
  return null;
}

async function asignacionesDeHoy(
  contratoId: string,
  fecha: string,
  excluirPagoId: string,
): Promise<AsignacionPago[]> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("pagos")
    .select("id, asignaciones, fecha, pagado_at")
    .eq("contrato_id", contratoId)
    .in("estado_conciliacion", ["conciliado", "manual"])
    .neq("id", excluirPagoId);
  const out: AsignacionPago[] = [];
  for (const p of (data ?? []) as { id: string; asignaciones: unknown; fecha: string; pagado_at: string }[]) {
    const dia = p.fecha || fechaContable(p.pagado_at);
    if (dia !== fecha) continue;
    const parsed = parseAsignaciones(p.asignaciones);
    if (parsed) out.push(...parsed.asignaciones);
  }
  return out;
}

function abonoDomingoMarcado(p: {
  monto: number;
  rubro?: string | null;
  asignaciones?: unknown;
}): number {
  const raw = p.asignaciones as
    | { asignaciones?: { etiqueta?: string; tipo?: string; aplicado?: number }[] }
    | { etiqueta?: string; tipo?: string; aplicado?: number }[]
    | null
    | undefined;
  const lineas = Array.isArray(raw) ? raw : (raw?.asignaciones ?? []);
  const marcado = lineas
    .filter((a) => a.tipo === "domingo" || /domingo/i.test(a.etiqueta ?? ""))
    .reduce((s, a) => s + (Number(a.aplicado) || 0), 0);
  if (marcado > 0.009) return Math.round(marcado * 100) / 100;
  if (p.rubro === "domingo") return Math.max(Number(p.monto) || 0, 0);
  return 0;
}

/** Tajada que todavía falta, antes de este pago.
 *  Domingo: la del día, tope una cuota, sobre el balde.
 *  Lun–sáb: la del domingo pasado, si sigue sin pagar. El resto del balde
 *  es el próximo domingo y no entra. */
async function tajadaDomingoAbierta(
  contratoId: string,
  fecha: string,
  excluirPagoId: string,
  cuota: number,
): Promise<{ tajada: number; bucketNeto: number }> {
  const sb = createServerSupabase();
  const hoyEsDom = esDomingo(fecha);
  const ciclo = domingoDelCiclo(fecha);
  const { desde: desdeHoy, hasta: hastaHoy } = rangoDiaPanama(fecha);
  const { desde: desdeCiclo } = rangoDiaPanama(ciclo);
  const [{ data: cargos }, { data: pagos }] = await Promise.all([
    sb.from("cargos").select("monto, fecha, concepto, concepto_codigo").eq("contrato_id", contratoId),
    sb
      .from("pagos")
      .select("id, monto, rubro, asignaciones, pagado_at")
      .eq("contrato_id", contratoId)
      .in("estado_conciliacion", ["conciliado", "manual"]),
  ]);
  let bucket = 0;
  let alCorte = 0;
  for (const c of (cargos ?? []) as {
    monto: number;
    fecha: string | null;
    concepto: string | null;
    concepto_codigo: string | null;
  }[]) {
    const codigo = (c.concepto_codigo ?? "").toUpperCase();
    if (codigo !== "DOMINGOS" && !/\bdomingo\b/i.test(c.concepto ?? "")) continue;
    const monto = Number(c.monto) || 0;
    bucket += monto;
    if (!c.fecha || c.fecha <= ciclo) alCorte += monto;
  }
  let pagadoHoy = 0;
  let pagadoCiclo = 0;
  let pagadoTotal = 0;
  for (const p of (pagos ?? []) as {
    id: string;
    monto: number;
    rubro?: string | null;
    asignaciones?: unknown;
    pagado_at: string;
  }[]) {
    if (p.id === excluirPagoId) continue;
    const abono = abonoDomingoMarcado(p);
    if (abono <= 0.009) continue;
    pagadoTotal += abono;
    const t = new Date(p.pagado_at).getTime();
    if (t >= desdeHoy.getTime() && t < hastaHoy.getTime()) pagadoHoy += abono;
    if (t >= desdeCiclo.getTime() && t < hastaHoy.getTime()) pagadoCiclo += abono;
  }
  const neto = Math.max(Math.round((bucket - pagadoTotal) * 100) / 100, 0);
  const netoCorte = Math.max(Math.round((alCorte - pagadoTotal) * 100) / 100, 0);
  return {
    bucketNeto: neto,
    tajada: tajadaDomingoQueFalta({
      bucketNeto: hoyEsDom ? neto : netoCorte,
      pagadoHoy: Math.round((hoyEsDom ? pagadoHoy : pagadoCiclo) * 100) / 100,
      cuota,
    }),
  };
}

function esLetraDePrestamo(a: AsignacionPago): boolean {
  return a.tipo === "cuenta_diaria";
}

/** Un comprobante, dos contratos. La letra queda en el prestado; lo demás en el anterior. */
async function partirMontoPrestamo(
  sb: ReturnType<typeof createServerSupabase>,
  pagoId: string,
  prestamoId: string,
  originalId: string,
  resultado: ResultadoPago,
): Promise<{
  pagoLetraId: string;
  pagoRestoId: string | null;
  asigsLetra: AsignacionPago[];
  asigsResto: AsignacionPago[];
} | null> {
  const { data: fila, error } = await sb.from("pagos").select("*").eq("id", pagoId).maybeSingle();
  if (error || !fila) return null;
  const base = fila as Record<string, unknown>;
  const monto = Number(base.monto) || 0;
  const asigsLetra = resultado.asignaciones.filter(esLetraDePrestamo);
  const asigsResto = resultado.asignaciones.filter((a) => !esLetraDePrestamo(a));
  const sumaLetra = r2(asigsLetra.reduce((s, a) => s + a.aplicado, 0));
  const sumaResto = r2(asigsResto.reduce((s, a) => s + a.aplicado, 0));
  const sobrante = r2(resultado.sobrante);
  const hueco = r2(Math.max(monto - sumaLetra - sumaResto - sobrante, 0));
  const montoLetra = r2(sumaLetra + sobrante + hueco);
  const montoResto = sumaResto;
  const payloadLetra: ResultadoPago = {
    asignaciones: asigsLetra,
    sobrante: r2(sobrante + hueco),
    totalAplicado: sumaLetra,
  };
  const payloadResto: ResultadoPago = { asignaciones: asigsResto, sobrante: 0, totalAplicado: sumaResto };
  const nota = "Mismo comprobante partido por el préstamo. La letra queda en el carro prestado y lo demás en el carro anterior.";

  async function crear(contratoDestino: string, montoParte: number, payload: ResultadoPago): Promise<string | null> {
    const { id: _id, created_at: _creado, movimiento_extracto_id: _mov, ...resto } = base;
    const { data, error: insErr } = await sb
      .from("pagos")
      .insert({
        ...resto,
        contrato_id: contratoDestino,
        monto: montoParte,
        asignaciones: payload,
        movimiento_extracto_id: null,
        notas: [base.notas, nota].filter(Boolean).join(" "),
      })
      .select("id")
      .single();
    if (insErr || !data) {
      console.error("[aplicar-pago] parte préstamo", insErr?.message);
      return null;
    }
    return (data as { id: string }).id;
  }

  if (montoResto <= 0.009) {
    const { error: upErr } = await sb
      .from("pagos")
      .update({ contrato_id: prestamoId, monto: montoLetra, asignaciones: payloadLetra })
      .eq("id", pagoId);
    if (upErr) return null;
    return { pagoLetraId: pagoId, pagoRestoId: null, asigsLetra, asigsResto };
  }
  if (montoLetra <= 0.009) {
    const { error: upErr } = await sb
      .from("pagos")
      .update({ contrato_id: originalId, monto: montoResto, asignaciones: payloadResto })
      .eq("id", pagoId);
    if (upErr) return null;
    return { pagoLetraId: pagoId, pagoRestoId: pagoId, asigsLetra, asigsResto };
  }

  const anclaEsPrestamo = String(base.contrato_id) === prestamoId;
  if (anclaEsPrestamo) {
    const otro = await crear(originalId, montoResto, payloadResto);
    if (!otro) return null;
    const { error: upErr } = await sb
      .from("pagos")
      .update({ monto: montoLetra, asignaciones: payloadLetra })
      .eq("id", pagoId);
    if (upErr) return null;
    return { pagoLetraId: pagoId, pagoRestoId: otro, asigsLetra, asigsResto };
  }
  const otro = await crear(prestamoId, montoLetra, payloadLetra);
  if (!otro) return null;
  const { error: upErr } = await sb
    .from("pagos")
    .update({ monto: montoResto, asignaciones: payloadResto })
    .eq("id", pagoId);
  if (upErr) return null;
  return { pagoLetraId: otro, pagoRestoId: pagoId, asigsLetra, asigsResto };
}

/**
 * Parte un pago que YA cuenta (conciliado o manual) y baja el saldo del arreglo.
 * Idempotente: si ya tiene `asignaciones`, no vuelve a tocar los acuerdos.
 */
export async function aplicarPagoEnObligaciones(pagoId: string): Promise<ResultadoPago | null> {
  if (!pagoId) return null;
  const sb = createServerSupabase();
  let q = await sb
    .from("pagos")
    .select("id, contrato_id, cliente_id, monto, pagado_at, estado_conciliacion, asignaciones, notas, rubro, destino_interior")
    .eq("id", pagoId)
    .maybeSingle();
  if (q.error && /rubro|destino_interior/i.test(q.error.message)) {
    q = await sb
      .from("pagos")
      .select("id, contrato_id, cliente_id, monto, pagado_at, estado_conciliacion, asignaciones, notas")
      .eq("id", pagoId)
      .maybeSingle();
  }
  if (q.error || !q.data) return null;
  const pago = q.data as PagoRow;
  if (!pago.contrato_id) return null;
  if (pago.estado_conciliacion !== "conciliado" && pago.estado_conciliacion !== "manual") {
    return null;
  }

  const dest = destinoDesdePago(pago);
  const ya = parseAsignaciones(pago.asignaciones);
  if (ya) {
    const espejo = await asegurarCargosAcuerdoDelPago({
      contratoId: pago.contrato_id,
      pagoId,
      fecha: fechaContable(pago.pagado_at),
      asignaciones: ya.asignaciones,
    });
    if (!espejo.ok) console.error("[aplicar-pago] cargo acuerdo:", espejo.error);
    await asegurarCargoAbonoDelPago({
      contratoId: pago.contrato_id,
      pagoId,
      fecha: fechaContable(pago.pagado_at),
      asignaciones: ya.asignaciones,
    });
    await asegurarLetraAdelantada({
      contratoId: pago.contrato_id,
      asignaciones: ya.asignaciones,
      // Solo materializa letras futuras si el equipo adelantó a propósito.
      permitirFuturo: pago.rubro === "cuenta",
    });
    // Si el pago ya estaba asignado a domingo u otro concepto y el cargo
    // no quedó, el pago se resta de la letra. Se vuelve a asegurar.
    await asegurarCargosConceptoDelPago({
      contratoId: pago.contrato_id,
      pagoId,
      fecha: fechaContable(pago.pagado_at),
      asignaciones: ya.asignaciones,
    });
    if (dest) {
      const interior = ya.asignaciones
        .filter((a) => a.tipo === "salida_interior")
        .reduce((s, a) => s + a.aplicado, 0);
      if (interior > 0.009) {
        const ids = await idsVehiculoYCliente(pago.contrato_id);
        await asegurarCargoSalida({
          contratoId: pago.contrato_id,
          pagoId,
          dest,
          monto: interior,
          fecha: fechaContable(pago.pagado_at),
        });
        await upsertSalidaAutorizada({
          contratoId: pago.contrato_id,
          vehiculoId: ids.vehiculoId,
          clienteId: pago.cliente_id ?? ids.clienteId,
          pagoId,
          dest,
          monto: interior,
          fecha: fechaContable(pago.pagado_at),
          estado: "autorizada",
          avalPor: pago.estado_conciliacion === "manual" ? "oficina" : "banco",
        });
      }
    }
    await quitarCierreSiLaLetraQuedoCubierta(pago.contrato_id);
    const { sincronizarSaldoExClientePorContrato } = await import("./ex-clientes-archivo");
    await sincronizarSaldoExClientePorContrato(pago.contrato_id).catch((e) =>
      console.error("[aplicar-pago] sync ex cliente", e),
    );
    return ya;
  }

  const fecha = fechaContable(pago.pagado_at);
  const anclaId = pago.contrato_id;
  const vinculoPago = await vinculoPrestamoDe(anclaId);
  const prestamoId =
    vinculoPago?.rol === "prestamo" ? anclaId : vinculoPago?.rol === "original" ? vinculoPago.otroId : null;
  const contratoId = vinculoPago?.rol === "prestamo" ? vinculoPago.otroId : anclaId;
  const monto = Number(pago.monto) || 0;

  let acuerdosData: unknown[] | null = null;
  {
    const full = await sb
      .from("acuerdos")
      .select("id, saldo, cuota_diaria, cuota_domingo, descripcion, frecuencia, fecha_especifica")
      .eq("contrato_id", contratoId)
      .eq("activo", true)
      .order("created_at", { ascending: true });
    if (full.error && /frecuencia|fecha_especifica/i.test(full.error.message)) {
      const retry = await sb
        .from("acuerdos")
        .select("id, saldo, cuota_diaria, cuota_domingo, descripcion")
        .eq("contrato_id", contratoId)
        .eq("activo", true);
      acuerdosData = retry.data as unknown[] | null;
    } else {
      acuerdosData = full.data as unknown[] | null;
    }
  }

  const [contratoRes, saldoRes, multaRes, rentaRes, otras, pagado, extrasNoLetra] = await Promise.all([
    sb.from("contratos")
      .select("letra_diaria, descuento_puntual, cobra_domingo, cuota_domingo, vehiculo_id, fecha_inicio_letra")
      .eq("id", contratoId)
      .maybeSingle(),
    sb.from("vw_saldo_contrato").select("saldo_actual").eq("contrato_id", contratoId).maybeSingle(),
    sb.from("cargos").select("id").eq("contrato_id", contratoId).eq("fecha", fecha)
      .eq("tipo", "multa").eq("concepto_codigo", "PAGO_TARDE").limit(1),
    sb.from("cargos").select("id").eq("contrato_id", contratoId).eq("fecha", fecha)
      .eq("tipo", "renta").limit(1),
    asignacionesDeHoy(contratoId, fecha, pagoId),
    pagoHoyContrato(contratoId, fecha),
    cargosExtraPorContrato([contratoId], fecha).then((m) => {
      const lineas = m.get(contratoId) ?? [];
      return { ...partirCargosNoLetra(lineas), lineas };
    }),
  ]);

  const contratoRow = contratoRes.data as (TerminosCuota & {
    vehiculo_id?: string | null;
    fecha_inicio_letra?: string | null;
  }) | null;
  const terminos = contratoRow;
  if (!terminos) return null;
  const [pausa, devolucion, inactivacion, descuentoLetra] = await Promise.all([
    pausaDeVehiculo(contratoRow?.vehiculo_id),
    devolucionDeVehiculo(contratoRow?.vehiculo_id),
    inactivacionDeVehiculo(contratoRow?.vehiculo_id),
    contratoRow?.vehiculo_id ? descuentoLetraDe(contratoRow.vehiculo_id, fecha) : Promise.resolve(0),
  ]);
  const enPausa = pausaVigente(pausa, fecha);
  const devuelto = devolucionVigente(devolucion, fecha);
  const inactivo = inactivacionVigente(inactivacion, fecha);
  // En taller el acuerdo se apaga. Con préstamo abierto, el del carro anterior sigue.
  const acuerdoSigue = enPausa && (await vinculoPrestamoDe(contratoId))?.rol === "original";
  const pausaAcuerdo = enPausa && !acuerdoSigue;
  const iniLetra = contratoRow?.fecha_inicio_letra?.trim() ?? "";
  const letraNoEmpieza = Boolean(iniLetra && fecha < iniLetra);
  const acuerdos = (acuerdosData ?? []) as AcuerdoActivo[];
  const letraDom = letraDiariaEnDomingo(terminos);
  const sinLetra = enPausa || devuelto || inactivo || letraNoEmpieza;
  const cuotaBase = sinLetra && (!esDomingo(fecha) || letraDom)
    ? 0
    : cuotaDeFecha(terminos, fecha);
  const cuotaHoy = Math.max(
    Math.round((cuotaBase - (esDomingo(fecha) && !letraDom ? 0 : descuentoLetra)) * 100) / 100,
    0,
  );
  const multaHoy = (multaRes.data?.length ?? 0) > 0;
  const hoyYaDevengado = (rentaRes.data?.length ?? 0) > 0;
  const saldoVista = Number((saldoRes.data as { saldo_actual: number } | null)?.saldo_actual ?? 0);
  const saldoAntes = saldoVista + monto;
  const pagadoHoyAntes = Math.max((pagado.pagado ?? 0) - monto, 0);
  const estePuntual = esPagoPuntual(pago.pagado_at, fecha);
  const pagadoPuntualAntes = Math.max((pagado.pagadoPuntual ?? 0) - (estePuntual ? monto : 0), 0);
  let atrasoAcuerdo = 0;
  if (!pausaAcuerdo && acuerdos.length > 0) {
    const mapaAtraso = await atrasoAcuerdoPorContrato(fecha, new Map([[contratoId, acuerdos]]));
    atrasoAcuerdo = mapaAtraso.get(contratoId) ?? 0;
  }
  // Solo el plan de adelante. Recogida y los que siguen esperan a que ese saldo llegue a cero.
  const acuerdosDePago = acuerdos.filter((a) => !esAbonoInicial(a));
  const abonoPlan = enPausa ? null : planAbonoInicial(acuerdos);
  const abonoHoy = abonoPlan ? cuotaAcuerdoHoy(abonoPlan, fecha) : 0;
  const planCobro = pausaAcuerdo ? null : planQueCobra(acuerdosDePago);
  const acuerdoHoy = planCobro ? programadoAcuerdoDe(acuerdos, fecha, atrasoAcuerdo) : 0;
  let preferencia: string | null = null;
  {
    const pref = await sb.from("contratos").select("prioridad_abono").eq("id", contratoId).maybeSingle();
    if (!pref.error) {
      const v = (pref.data as { prioridad_abono?: string | null } | null)?.prioridad_abono ?? null;
      preferencia = v && v !== "menor" ? v : null;
    }
  }
  const cobraAcuerdoHoy = !preferencia || preferencia === "acuerdo";
  const hoyEsDomingo = esDomingo(fecha);
  const letraDiaria = Math.max(Number(terminos.letra_diaria) || 0, 0);
  let letraPrestamo = 0;
  let letraHoyPrestamo = 0;
  let inicioPrestamo = "";
  if (prestamoId) {
    const pr = await sb
      .from("contratos")
      .select("letra_diaria, descuento_puntual, cobra_domingo, cuota_domingo, fecha_inicio_letra")
      .eq("id", prestamoId)
      .maybeSingle();
    const row = pr.data as (TerminosCuota & { fecha_inicio_letra?: string | null }) | null;
    if (row) {
      letraPrestamo = Math.max(Number(row.letra_diaria) || 0, 0);
      inicioPrestamo = row.fecha_inicio_letra?.trim() ?? "";
      letraHoyPrestamo = cuotaDeFecha(row, fecha);
    }
  }
  const pausaAdelanto = enPausa && !prestamoId;
  const domingoAbierto = await tajadaDomingoAbierta(
    contratoId,
    fecha,
    pagoId,
    Number(terminos.cuota_domingo) || 0,
  );
  const pausaDomingo = Boolean(
    (planCobro && acuerdoCobraDomingo(planCobro, fecha)) ||
    (abonoPlan && acuerdoCobraDomingo(abonoPlan, fecha)),
  );
  const domingoHoy = pausaDomingo || letraDom ? 0 : domingoAbierto.tajada;
  // Multa de “no pago” = solo letra; el acuerdo no entra a la meta puntual.
  const meta = cuotaHoy;
  const pagoPuntualAntes = cubrioCuotaDelDia(pagadoPuntualAntes, meta);
  const corte = fecha < hoyPanama() || pasoCorte();

  const cifras = calcularCifras({
    terminos,
    saldo: saldoAntes,
    pagoHoy: pagadoHoyAntes > 0.009,
    pagoPuntual: pagoPuntualAntes,
    pagadoHoy: pagadoHoyAntes,
    acuerdoHoy,
    faltaAcuerdo: acuerdoHoy,
    hoy: fecha,
    corte,
    multaHoyRegistrada: multaHoy,
    hoyYaDevengado,
    pendiente: false,
    diaLibre: sinLetra && (!hoyEsDomingo || letraDom),
    descuentoLetraHoy: hoyEsDomingo && !letraDom ? 0 : descuentoLetra,
    cargosFuturos: extrasNoLetra.futuro,
    cargosExtraEnSaldo: extrasNoLetra.debido,
  });

  // Lun–sáb: recargo cargado, luego la cuota de acuerdo. Domingo: la tajada va
  // primero (prioridad 6). El recargo no sale de cifras (ahí está en $0): es
  // la multa que sigue abierta, sacada del saldo de la letra.
  const recargoAbierto = await recargoAbiertoDelContrato(contratoId, pagoId);
  // La letra del árbol es la que sigue abierta, no la tarifa entera.
  // Si ayer ya adelantaron parte, eso ya está en el saldo y no se vuelve a cobrar.
  const letraHoyNeta = r2(Math.max(
    cifras.cuenta - cifras.faltaAcuerdo - cifras.pendienteAnterior - cifras.recargo,
    0,
  ));
  const cuotaArbol = hoyEsDomingo && !letraDom ? 0 : Math.min(cuotaHoy, letraHoyNeta);
  const letraSinRecargo = partirRecargoDeLaLetra({
    pendienteAnterior: cifras.pendienteAnterior,
    cuotaHoy: cuotaArbol,
    recargoAbierto,
    yaFueraDeLaLetra: multaHoy ? Math.min(penalidadDe(terminos), recargoAbierto) : 0,
  });
  const cierreAbierto = await cierreAbiertoDelContrato(contratoId, pagoId);
  const letraSinCierre = partirCierreDeLaLetra({
    pendienteAnterior: letraSinRecargo.pendienteAnterior,
    cierreAbierto,
  });
  const acuerdosBase = cobraAcuerdoHoy && planCobro && acuerdoHoy > 0.009
    ? [{
        id: planCobro.id,
        monto: acuerdoHoy,
        etiqueta: planCobro.descripcion?.trim() || "arreglo",
      }]
    : [];

  // El cargo del abono vive en el saldo, pero no es letra atrasada.
  // La caja de la letra solo se queda con lo que no cabe en esa línea.
  const abonoDentroDelAtraso = r2(
    extrasNoLetra.lineas
      .filter((x) => /abono/i.test(x.etiqueta))
      .reduce((s, x) => s + x.monto, 0),
  );
  const atrasoLetra = r2(
    Math.max(
      letraSinCierre.pendienteAnterior -
        Math.min(abonoDentroDelAtraso, letraSinCierre.pendienteAnterior),
      0,
    ),
  );

  const obligaciones = obligacionesRestantes(
    {
      acuerdos: acuerdosBase,
      abono: abonoPlan && abonoHoy > 0.009 ? { id: abonoPlan.id, monto: abonoHoy } : null,
      pendienteAnterior: atrasoLetra,
      recargoHoy: letraSinRecargo.recargoHoy,
      cierreHoy: letraSinCierre.cierreHoy,
      cuotaHoy: prestamoId ? letraHoyPrestamo : letraSinRecargo.cuotaHoy,
      domingoHoy,
    },
    otras,
  );

  let resultado: ResultadoPago;
  if (dest) {
    const { interior, resto } = partirMontoInterior(monto, dest.monto);
    const cola = resto > 0.009 ? distribuirPago(resto, obligaciones) : {
      asignaciones: [] as AsignacionPago[],
      sobrante: 0,
      totalAplicado: 0,
    };
    resultado = {
      asignaciones: [
        {
          tipo: "salida_interior",
          aplicado: interior,
          etiqueta: `salida a ${dest.nombre}`,
        },
        ...cola.asignaciones,
      ],
      sobrante: cola.sobrante,
      totalAplicado: r2(interior + cola.totalAplicado),
    };
  } else {
    resultado = distribuirPago(monto, obligaciones);
  }

  const rubroConcepto =
    pago.rubro === "recargo"
      ? "recargo"
      : pago.rubro && CARGO_DE_CONCEPTO[pago.rubro]
        ? pago.rubro
        : null;
  const rubroOtro = Boolean(rubroConcepto && rubroConcepto !== "domingo");
  if (hoyEsDomingo && resultado.sobrante > 0.009 && !rubroOtro) {
    const letraAdelantoDom =
      letraNoEmpieza && pago.rubro !== "cuenta" ? 0 : letraDiaria;
    const parte = partirSobranteDomingo({
      sobrante: resultado.sobrante,
      ya: resultado.asignaciones,
      acuerdos: acuerdosDePago,
      letra: prestamoId ? letraPrestamo : letraAdelantoDom,
      desde: fecha,
      letraDesde: prestamoId ? (inicioPrestamo || null) : (iniLetra || null),
      bucketNeto: domingoAbierto.bucketNeto,
      adelantarDomingo: pago.rubro === "domingo" && !pausaDomingo,
    });
    if (parte.aplicado > 0.009) {
      resultado = {
        asignaciones: [...resultado.asignaciones, ...parte.asignaciones],
        sobrante: parte.sobrante,
        totalAplicado: r2(resultado.totalAplicado + parte.aplicado),
      };
    }
  } else if (resultado.sobrante > 0.009 && rubroConcepto) {
    const toma = resultado.sobrante;
    resultado = {
      asignaciones: [
        ...resultado.asignaciones,
        {
          tipo: rubroConcepto as TipoObligacion,
          aplicado: toma,
          etiqueta: ETIQUETA[rubroConcepto as TipoObligacion],
        },
      ],
      sobrante: 0,
      totalAplicado: r2(resultado.totalAplicado + toma),
    };
  } else if (resultado.sobrante > 0.009 && pago.rubro === "acuerdo") {
    const plan = acuerdosDePago.find((a) => Number(a.saldo) > 0.009);
    if (plan) {
      const ya = yaAplicado(resultado.asignaciones, "acuerdo", plan.id);
      const cupo = r2(Math.max(Number(plan.saldo) - ya, 0));
      const toma = r2(Math.min(resultado.sobrante, cupo));
      const resto = r2(resultado.sobrante - toma);
      const restantes = acuerdosDePago.map((a) =>
        a.id === plan.id ? { ...a, saldo: r2(Number(a.saldo) - ya - toma) } : a,
      );
      // Rubro acuerdo: nunca abre letra antes de fecha_inicio_letra.
      const cola = resto > 0.009 && !pausaAdelanto
        ? adelantarDias({
            sobrante: resto,
            acuerdos: restantes,
            abono: abonoPlan,
            letra: prestamoId ? letraPrestamo : (letraNoEmpieza ? 0 : letraDiaria),
            desde: fecha,
            letraDesde: prestamoId ? (inicioPrestamo || null) : (iniLetra || null),
          })
        : { asignaciones: [] as AsignacionPago[], sobrante: pausaAdelanto ? resto : 0, aplicado: 0 };
      resultado = {
        asignaciones: [
          ...resultado.asignaciones,
          ...(toma > 0.009
            ? [{
                tipo: "acuerdo" as const,
                aplicado: toma,
                ref: plan.id,
                etiqueta: plan.descripcion?.trim() || "acuerdo",
              }]
            : []),
          ...cola.asignaciones,
        ],
        sobrante: cola.sobrante,
        totalAplicado: r2(resultado.totalAplicado + toma + cola.aplicado),
      };
    }
  } else if (
    resultado.sobrante > 0.009 &&
    diaSemana(fecha) === 6 &&
    pago.rubro !== "cuenta"
  ) {
    // Sábado sin decisión del equipo: no se asume letra ni domingo.
  } else if (resultado.sobrante > 0.009 && !pausaAdelanto) {
    // Si la letra aún no empieza, el sobrante NO abre letras futuras
    // (G48 / KW 111: reaplicar un alta convertía el abono en cuenta adelantada).
    // Solo con rubro "cuenta" el equipo pide adelantar a propósito.
    const letraAdelanto =
      prestamoId ? letraPrestamo : (letraNoEmpieza && pago.rubro !== "cuenta" ? 0 : letraDiaria);
    const adelanto = adelantarDias({
      sobrante: resultado.sobrante,
      acuerdos: acuerdosDePago,
      abono: abonoPlan,
      letra: letraAdelanto,
      desde: fecha,
      letraDesde: prestamoId ? (inicioPrestamo || null) : (iniLetra || null),
    });
    if (adelanto.aplicado > 0.009) {
      resultado = {
        asignaciones: [...resultado.asignaciones, ...adelanto.asignaciones],
        sobrante: adelanto.sobrante,
        totalAplicado: r2(resultado.totalAplicado + adelanto.aplicado),
      };
    }
  }

  const payload = {
    asignaciones: resultado.asignaciones,
    sobrante: resultado.sobrante,
    totalAplicado: resultado.totalAplicado,
  };

  let pagoLetraId = pagoId;
  let pagoRestoId: string | null = pagoId;
  let asigsLetra = resultado.asignaciones;
  let asigsResto = resultado.asignaciones;
  if (prestamoId) {
    const partes = await partirMontoPrestamo(sb, pagoId, prestamoId, contratoId, resultado);
    if (!partes) {
      console.error("[aplicar-pago] no pude partir el préstamo", pagoId);
      return resultado;
    }
    pagoLetraId = partes.pagoLetraId;
    pagoRestoId = partes.pagoRestoId;
    asigsLetra = partes.asigsLetra;
    asigsResto = partes.asigsResto;
  } else {
    const { error: errUp } = await sb
      .from("pagos")
      .update({ asignaciones: payload })
      .eq("id", pagoId);
    if (errUp && /asignaciones/i.test(errUp.message)) {
      const extra = `Aplicación: ${JSON.stringify(payload)}`;
      await sb
        .from("pagos")
        .update({ notas: [pago.notas, extra].filter(Boolean).join(" ") })
        .eq("id", pagoId);
    } else if (errUp) {
      console.error("[aplicar-pago] no pude guardar asignaciones", errUp.message);
      return resultado;
    }
  }

  const abonoPorPlan = new Map<string, number>();
  let abonoSinRef = 0;
  const altaContrato = pagoEsAltaContrato(pago);
  for (const a of resultado.asignaciones) {
    if (esAbonoAsignado(a)) {
      // El plan restante ya nació sin el abono del alta. Volver a restarlo lo apaga.
      const baja = abonoQueBajaPlanRestante({ altaContrato, aplicado: a.aplicado });
      if (baja <= 0.009) continue;
      if (a.ref) abonoPorPlan.set(a.ref, r2((abonoPorPlan.get(a.ref) ?? 0) + baja));
      else abonoSinRef = r2(abonoSinRef + baja);
      continue;
    }
    if (a.tipo !== "acuerdo" || !a.ref) continue;
    abonoPorPlan.set(a.ref, r2((abonoPorPlan.get(a.ref) ?? 0) + a.aplicado));
  }
  if (abonoSinRef > 0.009 && abonoPlan) {
    abonoPorPlan.set(abonoPlan.id, r2((abonoPorPlan.get(abonoPlan.id) ?? 0) + abonoSinRef));
  }
  for (const [ref, aplicado] of abonoPorPlan) {
    const actual = acuerdos.find((x) => x.id === ref);
    if (!actual) continue;
    const nuevo = r2(Math.max(Number(actual.saldo) - aplicado, 0));
    await sb.from("acuerdos").update({ saldo: nuevo, activo: nuevo > 0.009 }).eq("id", ref);
    if (nuevo <= 0.009) {
      await soltarPaqueteDomingos({ contratoId, desde: fecha, acuerdo: actual });
    }
  }

  if (pagoRestoId) {
    const espejo = await asegurarCargosAcuerdoDelPago({
      contratoId,
      pagoId: pagoRestoId,
      fecha,
      asignaciones: asigsResto,
    });
    if (!espejo.ok) console.error("[aplicar-pago] cargo acuerdo:", espejo.error);
    await asegurarCargoRecargoDelPago({
      contratoId,
      pagoId: pagoRestoId,
      fecha,
      asignaciones: asigsResto,
    });
    await asegurarCargosConceptoDelPago({
      contratoId,
      pagoId: pagoRestoId,
      fecha,
      asignaciones: asigsResto,
    });
  }
  await asegurarLetraAdelantada({
    contratoId: prestamoId ?? contratoId,
    asignaciones: asigsLetra,
    permitirFuturo: pago.rubro === "cuenta",
  });

  if (dest) {
    const interior = resultado.asignaciones
      .filter((a) => a.tipo === "salida_interior")
      .reduce((s, a) => s + a.aplicado, 0);
    const ids = await idsVehiculoYCliente(contratoId);
    await asegurarCargoSalida({
      contratoId,
      pagoId: pagoRestoId ?? pagoId,
      dest,
      monto: interior,
      fecha,
    });
    await upsertSalidaAutorizada({
      contratoId,
      vehiculoId: ids.vehiculoId,
      clienteId: pago.cliente_id ?? ids.clienteId,
      pagoId: pagoRestoId ?? pagoId,
      dest,
      monto: interior,
      fecha,
      estado: "autorizada",
      avalPor: pago.estado_conciliacion === "manual" ? "oficina" : "banco",
    });
  }

  await quitarCierreSiLaLetraQuedoCubierta(contratoId);
  const { sincronizarSaldoExClientePorContrato } = await import("./ex-clientes-archivo");
  await sincronizarSaldoExClientePorContrato(contratoId).catch((e) =>
    console.error("[aplicar-pago] sync ex cliente", e),
  );
  if (prestamoId && prestamoId !== contratoId) {
    await sincronizarSaldoExClientePorContrato(prestamoId).catch((e) =>
      console.error("[aplicar-pago] sync ex cliente prestamo", e),
    );
  }
  return resultado;
}

/** Si se rechaza el pago, se deshace lo aplicado al arreglo. */
export async function revertirPagoEnObligaciones(pagoId: string): Promise<void> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("pagos")
    .select("asignaciones, contrato_id")
    .eq("id", pagoId)
    .maybeSingle();
  const row = data as { asignaciones: unknown; contrato_id: string | null } | null;
  const parsed = parseAsignaciones(row?.asignaciones);
  if (!parsed) return;
  const contratoId = row?.contrato_id ?? null;
  const esAltaContrato =
    row?.asignaciones != null &&
    typeof row.asignaciones === "object" &&
    (row.asignaciones as { origen?: unknown }).origen === "alta_contrato";

  for (const a of parsed.asignaciones) {
    if (motivoExtensionDe(a.tipo)) {
      // Sin plan, el concepto fue un cargo suelto y no bajó la extensión.
      if (!a.ref) continue;
      const aplicado = Number(a.aplicado) || 0;
      if (aplicado <= 0.009) continue;
      const { data: ac } = await sb
        .from("acuerdos")
        .select("saldo")
        .eq("id", a.ref)
        .maybeSingle();
      const saldo = Number((ac as { saldo: number } | null)?.saldo ?? 0);
      await sb.from("acuerdos").update({ saldo: r2(saldo + aplicado), activo: true }).eq("id", a.ref);
      continue;
    }
    if (a.tipo === "acuerdo" && !esAbonoAsignado(a)) {
      const aplicado = Number(a.aplicado) || 0;
      if (aplicado <= 0.009) continue;
      if (a.ref) {
        const { data: ac } = await sb
          .from("acuerdos")
          .select("saldo, monto_total")
          .eq("id", a.ref)
          .maybeSingle();
        const saldo = Number((ac as { saldo: number } | null)?.saldo ?? 0);
        await sb.from("acuerdos").update({ saldo: r2(saldo + aplicado), activo: true }).eq("id", a.ref);
        continue;
      }
      // La reasignación vieja bajó el plan y no guardó a cuál. Se devuelve
      // al plan de pago más reciente que todavía puede recibirlo.
      if (!contratoId) continue;
      const { data: planes } = await sb
        .from("acuerdos")
        .select("id, saldo, descripcion")
        .eq("contrato_id", contratoId)
        .order("created_at", { ascending: false });
      const plan = ((planes ?? []) as {
        id: string;
        saldo: number;
        descripcion: string | null;
      }[]).find((p) => !/abono\s*inicial/i.test(p.descripcion ?? ""));
      if (!plan) continue;
      const nuevo = r2(Number(plan.saldo) + aplicado);
      await sb.from("acuerdos").update({ saldo: nuevo, activo: true }).eq("id", plan.id);
      continue;
    }
    if (!esAbonoAsignado(a)) continue;
    // El abono pagado en el alta de contrato nunca descontó del acuerdo de abono restante.
    if (esAltaContrato) continue;
    const aplicado = Number(a.aplicado) || 0;
    if (aplicado <= 0.009) continue;
    if (a.ref) {
      const { data: ac } = await sb
        .from("acuerdos")
        .select("saldo, monto_total")
        .eq("id", a.ref)
        .maybeSingle();
      const rec = ac as { saldo: number; monto_total: number } | null;
      const saldo = Number(rec?.saldo ?? 0);
      const total = Number(rec?.monto_total ?? 0);
      const nuevo = total > 0 ? Math.min(total, r2(saldo + aplicado)) : r2(saldo + aplicado);
      await sb.from("acuerdos").update({ saldo: nuevo, activo: nuevo > 0.009 }).eq("id", a.ref);
      continue;
    }
    if (!contratoId) continue;
    const { data: planes } = await sb
      .from("acuerdos")
      .select("id, saldo, monto_total, descripcion")
      .eq("contrato_id", contratoId)
      .ilike("descripcion", "%abono inicial%")
      .order("created_at", { ascending: true })
      .limit(1);
    const plan = ((planes ?? []) as { id: string; saldo: number; monto_total: number }[])[0];
    if (!plan) continue;
    const total = Number(plan.monto_total ?? 0);
    const nuevo = total > 0 ? Math.min(total, r2(Number(plan.saldo) + aplicado)) : r2(Number(plan.saldo) + aplicado);
    await sb
      .from("acuerdos")
      .update({ saldo: nuevo, activo: nuevo > 0.009 })
      .eq("id", plan.id);
  }

  await Promise.all([
    sb.from("pagos").update({ asignaciones: null, rubro: null, destino_interior: null }).eq("id", pagoId),
    borrarCargoSalidaDelPago(pagoId),
    borrarCargosAcuerdoDelPago(pagoId),
    liberarCargosConceptoDelPago(pagoId),
  ]);
  if (contratoId) {
    const { sincronizarSaldoExClientePorContrato } = await import("./ex-clientes-archivo");
    await sincronizarSaldoExClientePorContrato(contratoId).catch((e) =>
      console.error("[aplicar-pago] sync ex cliente revert", e),
    );
  }
}
