// Informe con la misma forma que INFORME OCTUBRE.xlsx.
//
// Una fila por carro y día, entre las fechas que elijan. El primer día
// arrastra el saldo anterior en las columnas de deuda. La letra del día va
// aparte. El extracto de cada concepto es lo cargado menos lo pagado. En la
// cuota se suma además la letra del rango.

import { tajadaDomingoQueFalta } from "./cifras";
import { etiquetaCargo } from "./extracto-desglose";
import { esAlDiaHoy } from "./estado-cuenta";
import { esExtension, motivoDeExtension } from "./extension";
import { diasHabilesEnRango, domingoDelCiclo, finMes, horaPanama, inicioMes, instantePanama, partesPagoPanama, sumarDias } from "./fecha";
import type { CierreMesCartera } from "./cierres-mes";

export const HOJA_BASE = "INFORME_2025";

export const CONCEPTOS = [
  "Cuota",
  "Abono inicial financiado",
  "Domingos",
  "Seguro menor de edad",
  "Multas X Pagar tarde $5",
  "Exceso Km",
  "Mantenimiento",
  "Acuerdo de pago reparaciones",
  "Panapass",
  "Otras",
] as const;

export type ConceptoInforme = (typeof CONCEPTOS)[number];

export type MontosInforme = Record<ConceptoInforme, number>;

export type FilaInforme = {
  fecha: string;
  /** Horas de Panamá de los pagos de ese día (HH:MM), por el corte de mediodía. */
  horasPago: string[];
  /** Fecha y hora real de Panamá de cada pago de ese día ("YYYY-MM-DD HH:MM"). */
  fechasReales: string[];
  carro: string;
  empresa: string;
  conductor: string;
  letra: number;
  general: number;
  efect: number;
  detalle: string;
  pagos: MontosInforme;
  deudas: MontosInforme;
  /** Ingreso de la empresa, sin carro. No entra en el pago ni en la deuda. */
  ingresoConcepto?: string | null;
  ingresoMonto?: number;
};

export type TramoInforme = {
  /** Primer día con esta etiqueta. */
  desde: string;
  /** Primer día en que ya no aplica. Vacío = sigue. */
  hasta: string | null;
  etiqueta: string;
};

export type CarroInforme = {
  id: string;
  numero: string;
  empresa: string;
  conductor: string;
  /** Día en que empieza el contrato. Antes de esto no hay fila. */
  desdeContrato: string;
  vehiculoId?: string;
  estadoVehiculo?: string;
  /** Chapistería, mecánica, ex cliente y el resto, por fechas. */
  tramos?: TramoInforme[];
  /** Saldo con el que arranca el contrato, antes del primer cargo. */
  saldoInicial?: number;
  /** Tajada de un domingo. Lo que sobre del balde es el próximo, no atraso. */
  cuotaDomingo?: number;
};

export type CargoInforme = {
  contratoId: string;
  fecha: string;
  tipo: string;
  concepto: string | null;
  codigo: string | null;
  monto: number;
  /** Plan de acuerdos. Si es una extensión, la deuda no va a reparaciones. */
  acuerdoId?: string | null;
};

export type PagoInforme = {
  contratoId: string;
  fecha: string;
  /** Instantáneo real del pago (para mostrar hora en el Excel). */
  pagadoAt: string | null;
  monto: number;
  metodo: string | null;
  notas: string | null;
  rubro: string | null;
  asignaciones: { tipo: string; aplicado: number; etiqueta?: string | null }[] | null;
};

/**
 * Cartera cierra el día anterior a las 12:00. En el informe, un pago de las
 * 11:59 queda en el día de ayer. Desde las 12:00 queda en el día en que entró.
 * Si ese día tiene cierre de mes configurado para la empresa (p. ej. 1 de dic
 * hasta 18:05 para GOLD), todo pago hasta esa hora (inclusive) cae en el último
 * día del mes cerrado. Sin hora, se respeta la fecha guardada.
 */
export function fechaInformeCartera(
  pagadoAt: string | null | undefined,
  fechaGuardada: string,
  empresa?: string | null,
  cierres?: CierreMesCartera[] | null,
): string {
  const guardada = fechaGuardada.slice(0, 10);
  if (!pagadoAt) return guardada;
  const instante = new Date(pagadoAt);
  if (Number.isNaN(instante.getTime())) return guardada;
  const { fecha, hora } = partesPagoPanama(instante);
  if (cierres?.length) {
    const cierre = cierres.find((c) => c.fechaCorte === fecha);
    if (cierre) {
      const emp = empresaInforme(empresa);
      const corte =
        emp === "AUTOLUJO"
          ? cierre.horaAutolujo
          : emp === "KW"
            ? cierre.horaKowua
            : emp === "GOLD"
              ? cierre.horaGold
              : null;
      if (corte) {
        const hm = horaPanama(instante);
        return hm <= corte ? finMes(inicioMes(cierre.mes)) : fecha;
      }
    }
  }
  if (hora < 12) return sumarDias(fecha, -1);
  return fecha;
}

/**
 * Pagos que entran en el informe de [desde, hasta].
 * El día D va de las 12:00 de D a las 11:59 del día siguiente.
 * El informe del 15: 15 12:00 → 16 11:59.
 */
export function ventanaPagosInforme(desde: string, hasta: string): { desde: Date; hasta: Date } {
  return {
    desde: instantePanama(desde, 12, 0),
    hasta: instantePanama(sumarDias(hasta, 1), 12, 0),
  };
}

/** Hora de Panamá del pago, para la columna Fecha del informe diario. */
export function horaInformePago(pagadoAt: string | null | undefined): string | null {
  if (!pagadoAt) return null;
  const instante = new Date(pagadoAt);
  if (Number.isNaN(instante.getTime())) return null;
  return horaPanama(instante);
}

/** Fecha y hora real de Panamá, "YYYY-MM-DD HH:MM". */
export function fechaHoraRealPago(pagadoAt: string | null | undefined): string | null {
  if (!pagadoAt) return null;
  const instante = new Date(pagadoAt);
  if (Number.isNaN(instante.getTime())) return null;
  return `${partesPagoPanama(instante).fecha} ${horaPanama(instante)}`;
}

export type MetaInforme = {
  mes: string;
  dias: number;
  diasMes: number;
  meta: number | null;
  nota: string;
  flota: number;
};

const ORDEN_EMPRESA = ["AUTOLUJO", "KW", "GOLD"];

export function empresaInforme(codigo: string | null | undefined): string {
  const u = (codigo ?? "").trim().toUpperCase();
  if (u === "KW" || u === "KOWUA" || u.includes("KOWUA")) return "KW";
  if (u === "GD" || u.includes("GOLD")) return "GOLD";
  if (u === "AL" || u.includes("AUTOLUJO")) return "AUTOLUJO";
  return u;
}

export function montosVacios(): MontosInforme {
  return {
    Cuota: 0,
    "Abono inicial financiado": 0,
    Domingos: 0,
    "Seguro menor de edad": 0,
    "Multas X Pagar tarde $5": 0,
    "Exceso Km": 0,
    Mantenimiento: 0,
    "Acuerdo de pago reparaciones": 0,
    Panapass: 0,
    Otras: 0,
  };
}

function r2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function sumar(m: MontosInforme): number {
  return r2(CONCEPTOS.reduce((s, c) => s + m[c], 0));
}

/**
 * Piratería, área geográfica y beneficiario son extensión, no reparación.
 * En el informe van a Otras. El seguro de menor tiene su propia columna.
 */
export function cubetaInformeExtension(texto: string | null | undefined): ConceptoInforme | null {
  const raw = (texto ?? "").trim();
  if (!raw) return null;
  if (esExtension(raw)) {
    return motivoDeExtension(raw) === "seguro_menor" ? "Seguro menor de edad" : "Otras";
  }
  const t = raw.toLowerCase();
  if (t === "seguro_menor" || t === "seguro menor de edad") return "Seguro menor de edad";
  if (
    t === "pirateria" ||
    t === "piratería" ||
    t === "area_geografica" ||
    t === "área geográfica" ||
    t === "beneficiario" ||
    t === "beneficiario adicional"
  ) {
    return "Otras";
  }
  return null;
}

/** La letra diaria no entra en "Deuda Cuota": el extracto la suma aparte. */
export function conceptoDeCargo(
  tipo: string | null | undefined,
  concepto: string | null | undefined,
  codigo: string | null | undefined,
): "letra" | ConceptoInforme {
  const t = (tipo ?? "").trim().toLowerCase();
  if (t === "renta" || t === "cuenta_diaria") return "letra";
  const c = (codigo ?? "").trim().toUpperCase();
  const texto = `${concepto ?? ""} ${c}`;
  if (c === "PAGO_TARDE" || (t === "multa" && /tarde|por no pagar/i.test(texto) && !/cierre/i.test(texto))) {
    return "Multas X Pagar tarde $5";
  }
  const et = etiquetaCargo(concepto ?? null, codigo ?? null, tipo ?? "").toLowerCase();
  if (et === "abono inicial" || /abono\s*inicial/i.test(texto)) return "Abono inicial financiado";
  const extension = cubetaInformeExtension(concepto) ?? cubetaInformeExtension(et);
  if (extension) return extension;
  if (t === "acuerdo") return "Acuerdo de pago reparaciones";
  if (et === "domingo" || c === "DOMINGO" || /domingo/i.test(texto)) return "Domingos";
  if (et === "seguro menor de edad" || et === "seguro menor edad") return "Seguro menor de edad";
  if (et === "exceso de kilometraje") return "Exceso Km";
  if (et === "mantenimiento") return "Mantenimiento";
  if (et === "panapass") return "Panapass";
  if (/acuerdo|arreglo|reparac/.test(et)) return "Acuerdo de pago reparaciones";
  if (/recargo/.test(et) && !/cierre/.test(et)) return "Multas X Pagar tarde $5";
  return "Otras";
}

export function conceptoDeAsignacion(
  tipo: string | null | undefined,
  etiqueta?: string | null,
): ConceptoInforme {
  const extension = cubetaInformeExtension(etiqueta) ?? cubetaInformeExtension(tipo);
  if (extension) return extension;
  switch ((tipo ?? "").trim().toLowerCase()) {
    case "cuenta_diaria":
    case "cuenta":
    case "saldo_anterior":
    case "prepago_letra":
      return "Cuota";
    case "abono":
    case "abono_inicial":
    case "afiliacion":
      return "Abono inicial financiado";
    case "domingo":
    case "cuota_domingo":
      return "Domingos";
    case "recargo":
      return "Multas X Pagar tarde $5";
    case "exceso_km":
      return "Exceso Km";
    case "mantenimiento":
      return "Mantenimiento";
    case "acuerdo":
      return "Acuerdo de pago reparaciones";
    case "panapass":
      return "Panapass";
    default:
      return "Otras";
  }
}

/** El pago queda repartido y la suma de conceptos iguala el monto. */
export function partirPago(pago: PagoInforme): { general: number; efect: number; pagos: MontosInforme } {
  const monto = r2(pago.monto);
  const pagos = montosVacios();
  let usado = 0;
  const lineas = pago.asignaciones ?? [];
  if (lineas.length) {
    for (const linea of lineas) {
      const n = r2(linea.aplicado);
      if (Math.abs(n) <= 0.009) continue;
      const cubeta = conceptoDeAsignacion(linea.tipo, linea.etiqueta);
      pagos[cubeta] = r2(pagos[cubeta] + n);
      usado = r2(usado + n);
    }
  } else if (pago.rubro) {
    pagos[conceptoDeAsignacion(pago.rubro)] = monto;
    usado = monto;
  }
  const resta = r2(monto - usado);
  if (Math.abs(resta) > 0.009) pagos.Cuota = r2(pagos.Cuota + resta);
  const efect = (pago.metodo ?? "").toLowerCase() === "efectivo";
  return { general: efect ? 0 : monto, efect: efect ? monto : 0, pagos };
}

function etiquetaEstado(estado: string | null | undefined): string | null {
  switch ((estado ?? "").trim()) {
    case "chapisteria":
      return "CHAPISTERIA";
    case "mantenimiento":
      return "MECANICA";
    case "colision":
      return "COLISION";
    case "mecanica":
      return "MECANICA";
    case "grua":
      return "GRUA";
    case "perdida_total":
      return "PERDIDA TOTAL";
    case "terminacion":
      return "TERMINACION";
    case "pagado":
      return "PAGADO";
    case "por_entregar":
      return "X ENTREGAR";
    case "improductivo":
      return "IMPRODUCTIVO";
    case "alistamiento":
      return "ALISTAMIENTO";
    case "almacenamiento":
      return "ALMACENAMIENTO";
    default:
      return null;
  }
}

const ETIQUETA_PAUSA: Record<string, string> = {
  chapisteria: "CHAPISTERIA",
  mantenimiento: "MECANICA",
  colision: "COLISION",
  mecanica: "MECANICA",
  grua: "GRUA",
  alistamiento: "ALISTAMIENTO",
  almacenamiento: "ALMACENAMIENTO",
};

function fechaTramo(v: string | undefined): v is string {
  return Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
}

/**
 * Tramos de detalle a partir de los eventos del carro.
 * Taller y improductivo salen de la pausa. Ex cliente, del archivo del caso.
 * Por entregar no tiene fecha de ingreso: cubre el rango y cede el día si hay otra etiqueta.
 */
export function tramosDeEventos(
  eventos: { fecha: string; detalle: string; created_at?: string }[],
  estadoActual: string | null | undefined,
  contratoId: string,
): TramoInforme[] {
  const orden = [...eventos].sort((a, b) => (a.created_at ?? a.fecha).localeCompare(b.created_at ?? b.fecha));
  const tramos: TramoInforme[] = [];
  let abierto: TramoInforme | null = null;
  const cerrar = (hasta: string | null) => {
    if (!abierto) return;
    tramos.push({ ...abierto, hasta: abierto.hasta ?? hasta });
    abierto = null;
  };
  for (const ev of orden) {
    const det = String(ev.detalle ?? "").split("\n")[0].trim();
    const dia = String(ev.fecha ?? "").slice(0, 10);
    if (det === "retorno-productivo") {
      cerrar(fechaTramo(dia) ? dia : null);
      continue;
    }
    if (det === "inactivo-anulado") {
      if (abierto?.etiqueta === "IMPRODUCTIVO" || abierto?.etiqueta === "OTROS") abierto = null;
      else cerrar(fechaTramo(dia) ? dia : null);
      continue;
    }
    if (det.startsWith("pausa-productiva:")) {
      const [, estado, hasta] = det.split(":");
      const etiqueta = ETIQUETA_PAUSA[estado];
      if (!etiqueta || !fechaTramo(dia)) continue;
      cerrar(dia);
      abierto = { desde: dia, hasta: fechaTramo(hasta) ? hasta : null, etiqueta };
      continue;
    }
    if (det.startsWith("inactivo:")) {
      const [desde, hasta] = det.slice("inactivo:".length).split(":");
      if (!fechaTramo(desde)) continue;
      cerrar(desde);
      abierto = { desde, hasta: fechaTramo(hasta) ? hasta : null, etiqueta: "IMPRODUCTIVO" };
      continue;
    }
    if (det.startsWith("caso-archivado:")) {
      const [fecha, id] = det.slice("caso-archivado:".length).split(":");
      if (!fechaTramo(fecha) || id !== contratoId) continue;
      tramos.push({ desde: fecha, hasta: null, etiqueta: "EX-CLIENTES" });
    }
  }
  if (abierto) {
    const productivo = estadoActual === "activo" || estadoActual === "entregado" || estadoActual === "por_entregar";
    if (!(productivo && !abierto.hasta)) tramos.push(abierto);
  }
  if (estadoActual === "por_entregar") {
    tramos.push({ desde: "0001-01-01", hasta: null, etiqueta: "X ENTREGAR" });
  }
  // Improductivo sin evento `inactivo:`: igual debe salir en DETALLES (109, G09, G24).
  // Taller sigue saliendo solo de pausa-productiva (tiene fecha de inicio real).
  const est = etiquetaEstado(estadoActual);
  if (
    (est === "IMPRODUCTIVO" || est === "ALISTAMIENTO" || est === "ALMACENAMIENTO") &&
    !tramos.some((t) => (t.etiqueta === est || t.etiqueta === "OTROS") && !t.hasta)
  ) {
    tramos.push({ desde: "0001-01-01", hasta: null, etiqueta: est });
  }
  return tramos;
}

/** La etiqueta del día. Ex cliente gana sobre taller o por entregar. */
export function etiquetaDelDia(carro: CarroInforme, fecha: string): string | null {
  let situacion: { desde: string; etiqueta: string } | null = null;
  let exCliente = false;
  for (const t of carro.tramos ?? []) {
    if (fecha < t.desde) continue;
    if (t.hasta && fecha >= t.hasta) continue;
    if (t.etiqueta === "EX-CLIENTES") {
      exCliente = true;
      continue;
    }
    if (!situacion || t.desde >= situacion.desde) situacion = { desde: t.desde, etiqueta: t.etiqueta };
  }
  if (exCliente) return "EX-CLIENTES";
  return situacion?.etiqueta ?? null;
}

/**
 * ¿La letra del extracto ya está cubierta? Misma regla que el panel:
 * adelantado, o nada a cobrar hoy (`totalCobrarHoy`), o sin línea cuenta.
 */
export function letraCubiertaEnExtracto(e: {
  diasAdelantados?: number | null;
  totalCobrarHoy?: number | null;
  cuenta?: number | null;
  lineasCobro?: { aviso?: boolean; etiqueta: string; monto: number }[] | null;
}): boolean {
  if ((Number(e.diasAdelantados) || 0) >= 1) return true;
  // Lo que ve el panel: si hay algo a cobrar hoy, no está cubierta.
  if (e.totalCobrarHoy != null) return Number(e.totalCobrarHoy) <= 0.009;
  const deLinea = (e.lineasCobro ?? [])
    .filter((l) => !l.aviso && l.etiqueta === "cuenta")
    .reduce((s, l) => s + (Number(l.monto) || 0), 0);
  const cuenta = deLinea > 0.009 ? deLinea : Math.max(Number(e.cuenta) || 0, 0);
  return cuenta <= 0.009;
}

/**
 * Regla de DETALLES en el extracto de hoy:
 * - ADELANTADO: al menos un día de letra por delante.
 * - AL DIA: la letra de hoy está en cero.
 * - NO PAGO: la letra de hoy sigue debiendo.
 * Taller e inactivo siguen como IMPRODUCTIVO.
 */
export function detalleDesdeExtracto(e: {
  diasAdelantados?: number | null;
  totalCobrarHoy?: number | null;
  inactivo?: boolean | null;
  enTaller?: boolean | null;
  cuenta?: number | null;
  lineasCobro?: { aviso?: boolean; etiqueta: string; monto: number }[] | null;
  pagoPuntual?: boolean;
  totalHoy?: number | null;
  acuerdoHoy?: number | null;
  faltaAcuerdo?: number | null;
  pendienteAnterior?: number | null;
  pagadoHoy?: number | null;
}): "AL DIA" | "ADELANTADO" | "NO PAGO" | "IMPRODUCTIVO" {
  if (e.inactivo) return "IMPRODUCTIVO";
  if (e.enTaller) return "IMPRODUCTIVO";
  if ((Number(e.diasAdelantados) || 0) >= 1) return "ADELANTADO";
  if (typeof e.pagoPuntual === "boolean" && e.totalHoy != null) {
    const situacion = {
      diasAdelantados: Number(e.diasAdelantados) || 0,
      pagoPuntual: e.pagoPuntual,
      totalHoy: Number(e.totalHoy) || 0,
      acuerdoHoy: Number(e.acuerdoHoy) || 0,
      pendienteAnterior: Number(e.pendienteAnterior) || 0,
      pagadoHoy: Number(e.pagadoHoy) || 0,
      faltaAcuerdo: Number(e.faltaAcuerdo) || 0,
    };
    if (esAlDiaHoy(situacion as Parameters<typeof esAlDiaHoy>[0])) return "AL DIA";
  }
  if (letraCubiertaEnExtracto(e)) return "AL DIA";
  return "NO PAGO";
}

/**
 * Saldo de la letra al cierre del día:
 * - por debajo de cero, aunque sea un centavo → ADELANTADO
 * - cero → AL DIA
 * - todavía debe → NO PAGO
 */
export function detalleDesdeSaldoCierre(
  saldo: number,
  _letra: number = 0,
  acuerdos: number = 0,
): "AL DIA" | "ADELANTADO" | "NO PAGO" {
  const saldoN = Number(saldo) || 0;
  if (saldoN < -0.009) return "ADELANTADO";
  const acuerdosN = Math.max(Number(acuerdos) || 0, 0);
  const debeLetra = Math.max(saldoN - acuerdosN, 0);
  if (debeLetra <= 0.009) return "AL DIA";
  return "NO PAGO";
}

/**
 * ¿Queda ≥1 letra de crédito tras cubrir la del día? Misma idea que
 * `diasAdelantadosDe` / `esAdelantado` del extracto.
 */
export function diasCreditoTrasLetra(saldoCuota: number, letra: number): number {
  const credito = Math.max(-saldoCuota, 0);
  if (letra <= 0.009) return 0;
  return Math.floor((credito + 1e-9) / letra);
}

/**
 * Del balde de domingos, solo la tajada del domingo que ya pasó y sigue sin pagar.
 * El resto es el próximo domingo: no es saldo atrasado.
 */
export function domingoAtrasadoAl(
  cargos: CargoInforme[],
  pagos: PagoInforme[],
  dia: string,
  cuotaDomingo: number,
): number {
  const corte = domingoDelCiclo(dia);
  let alCorte = 0;
  for (const c of cargos) {
    if (c.fecha > dia) continue;
    if (conceptoDeCargo(c.tipo, c.concepto, c.codigo) !== "Domingos") continue;
    if (c.fecha <= corte) alCorte = r2(alCorte + c.monto);
  }
  let pagado = 0;
  let pagadoCiclo = 0;
  for (const p of pagos) {
    if (p.fecha > dia) continue;
    const abono = partirPago(p).pagos.Domingos;
    if (abono <= 0.009) continue;
    pagado = r2(pagado + abono);
    if (p.fecha >= corte) pagadoCiclo = r2(pagadoCiclo + abono);
  }
  return tajadaDomingoQueFalta({
    bucketNeto: r2(Math.max(alCorte - pagado, 0)),
    pagadoHoy: pagadoCiclo,
    cuota: cuotaDomingo,
  });
}

/**
 * Lo que sí está atrasado, aparte de la letra.
 * El próximo domingo no entra. Un crédito de letra tapa acuerdo, abono y el
 * resto, y no tapa el mantenimiento.
 */
export function otrosAtrasados(
  saldoCuota: number,
  saldoOtros: MontosInforme,
  tajadaDomingo: number,
): number {
  const credito = Math.max(-saldoCuota, 0);
  const mant = Math.max(saldoOtros.Mantenimiento, 0);
  let absorbible = 0;
  for (const c of CONCEPTOS) {
    if (c === "Cuota" || c === "Domingos" || c === "Mantenimiento") continue;
    absorbible = r2(absorbible + Math.max(saldoOtros[c], 0));
  }
  return r2(mant + Math.max(r2(absorbible - credito), 0) + tajadaDomingo);
}

/**
 * DETALLES DEL PAGO.
 * Primero: ¿hubo pago en la ventana de ese día (12:00 → 11:59 del día siguiente)?
 * Si no hubo pago y queda saldo atrasado → NO PAGO.
 * El próximo domingo no es atraso.
 * Si no hubo pago y la letra está en cero → AL DIA.
 * Si no hubo pago y hay letras por delante → ADELANTADO.
 * Si hubo pago y todavía queda saldo atrasado → celda vacía.
 * Chapistería, mecánica y el resto de categorías del carro ocupan la celda.
 */
export function detalleInforme(
  carro: CarroInforme,
  fecha: string,
  /** Letra diaria de referencia, para contar cuántas quedan por delante. */
  letra: number,
  pagoCuota: number,
  saldoCuota: number,
  _cubiertaExtracto?: boolean | null,
  _adelantadoExtracto?: boolean | null,
  /** Suma de lo abonado ese día (General+Efect). Si falta, solo cuenta pagoCuota. */
  pagoTotal?: number | null,
  /** Lo que sigue debiendo en acuerdo, domingo u otro concepto que no es la letra. */
  saldoOtros?: number | null,
): string {
  const etiqueta = etiquetaDelDia(carro, fecha);
  if (etiqueta) return etiqueta;
  const pago = (Number(pagoTotal) || 0) > 0.009 || pagoCuota > 0.009;
  const otros = Math.max(Number(saldoOtros) || 0, 0);
  const debe = saldoCuota > 0.009 || otros > 0.009;
  if (debe && !pago) return "NO PAGO";
  if (!debe && diasCreditoTrasLetra(saldoCuota, letra) >= 1) return "ADELANTADO";
  if (!debe) return "AL DIA";
  return "";
}

/**
 * Pisa DETALLES de hoy con el estado de cuenta.
 * AL DIA y ADELANTADO se escriben. NO PAGO solo si ese día no hubo abono:
 * si pagó y la letra sigue debiendo, la celda queda vacía.
 */
export function aplicarDetalleExtracto(
  filas: FilaInforme[],
  estadoExtracto: Map<string, "" | "ADELANTADO" | "AL DIA" | "NO PAGO" | "IMPRODUCTIVO">,
): void {
  for (const f of filas) {
    const key = `${f.empresa}|${f.carro.trim()}`;
    const estado = estadoExtracto.get(key);
    if (estado === undefined) continue;
    if (
      f.detalle &&
      f.detalle !== "NO PAGO" &&
      f.detalle !== "AL DIA" &&
      f.detalle !== "ADELANTADO" &&
      estado !== "IMPRODUCTIVO"
    ) {
      continue;
    }
    if (estado === "IMPRODUCTIVO") {
      f.detalle = "IMPRODUCTIVO";
      continue;
    }
    if (estado === "AL DIA" || estado === "ADELANTADO") {
      f.detalle = estado;
      continue;
    }
    const abono = f.general + f.efect > 0.009 || f.pagos.Cuota > 0.009;
    if (abono) {
      f.detalle = "";
      continue;
    }
    if (f.letra > 0.009 && estado === "NO PAGO") f.detalle = "NO PAGO";
  }
}

/**
 * ¿El panel lo muestra al día (o adelantado, o nada que cobrar)?
 * Taller o inactivo de hoy no cuenta: con $0 a cobrar, igual está al día.
 */
export function alDiaEnExtracto(e: Parameters<typeof detalleDesdeExtracto>[0]): boolean {
  const det = detalleDesdeExtracto({ ...e, inactivo: false, enTaller: false });
  return det === "AL DIA" || det === "ADELANTADO";
}

/**
 * El panel dice al día, adelantado o nada que cobrar.
 * Esos no llevan NO PAGO, aunque hayan abonado un día después.
 * Quien el panel no marca al día se queda NO PAGO.
 */
export function sacarAlDiaDeNoPagos(filas: FilaInforme[], alDia: ReadonlySet<string>): void {
  for (const f of filas) {
    if (f.detalle !== "NO PAGO") continue;
    const key = `${f.empresa}|${f.carro.trim()}`;
    if (!alDia.has(key)) continue;
    f.detalle = "";
  }
}

function cmpCarro(a: FilaInforme, b: FilaInforme): number {
  if (a.fecha !== b.fecha) return a.fecha < b.fecha ? -1 : 1;
  const ea = ORDEN_EMPRESA.indexOf(a.empresa);
  const eb = ORDEN_EMPRESA.indexOf(b.empresa);
  if (ea !== eb) return (ea < 0 ? 99 : ea) - (eb < 0 ? 99 : eb);
  return a.carro.localeCompare(b.carro, "es", { numeric: true, sensitivity: "base" });
}

export function filasDelInforme(
  carros: CarroInforme[],
  cargos: CargoInforme[],
  pagos: PagoInforme[],
  desde: string,
  hasta: string,
): FilaInforme[] {
  const cargosDe = new Map<string, CargoInforme[]>();
  const pagosDe = new Map<string, PagoInforme[]>();
  for (const c of cargos) {
    const lista = cargosDe.get(c.contratoId) ?? [];
    lista.push(c);
    cargosDe.set(c.contratoId, lista);
  }
  for (const p of pagos) {
    const lista = pagosDe.get(p.contratoId) ?? [];
    lista.push(p);
    pagosDe.set(p.contratoId, lista);
  }

  const filas: FilaInforme[] = [];
  for (const carro of carros) {
    if (!carro.numero.trim() || !carro.empresa) continue;
    const alta = carro.desdeContrato || desde;
    const cargosCarro = cargosDe.get(carro.id) ?? [];
    const pagosCarro = pagosDe.get(carro.id) ?? [];
    // Si un pago o cargo cayó antes de fecha_inicio (p. ej. pago antes de las
    // 12:00 que por corte de banco queda el día anterior), igual entra en ese día.
    let primerMovPrevio: string | null = null;
    for (const p of pagosCarro) {
      if (p.fecha >= desde && p.fecha <= hasta && p.fecha < alta) {
        if (!primerMovPrevio || p.fecha < primerMovPrevio) primerMovPrevio = p.fecha;
      }
    }
    for (const c of cargosCarro) {
      if (c.fecha >= desde && c.fecha <= hasta && c.fecha < alta) {
        if (!primerMovPrevio || c.fecha < primerMovPrevio) primerMovPrevio = c.fecha;
      }
    }
    const inicioBase = alta > desde ? alta : desde;
    const inicio = primerMovPrevio && primerMovPrevio < inicioBase ? primerMovPrevio : inicioBase;
    if (inicio > hasta) continue;

    const apertura = montosVacios();
    apertura.Cuota = r2(Number(carro.saldoInicial) || 0);
    for (const c of cargosCarro) {
      if (c.fecha >= inicio) continue;
      const cual = conceptoDeCargo(c.tipo, c.concepto, c.codigo);
      const cubeta = cual === "letra" ? "Cuota" : cual;
      apertura[cubeta] = r2(apertura[cubeta] + c.monto);
    }
    for (const p of pagosCarro) {
      if (p.fecha >= inicio) continue;
      const parte = partirPago(p);
      for (const concepto of CONCEPTOS) {
        apertura[concepto] = r2(apertura[concepto] - parte.pagos[concepto]);
      }
    }

    let dia = inicio;
    let primero = true;
    let saldoCuota = apertura.Cuota;
    const saldoOtros = montosVacios();
    for (const concepto of CONCEPTOS) {
      if (concepto !== "Cuota") saldoOtros[concepto] = apertura[concepto];
    }
    let letraRef = 0;
    let letraRefFecha = "";
    for (const c of cargosCarro) {
      if (c.fecha >= inicio) continue;
      if (conceptoDeCargo(c.tipo, c.concepto, c.codigo) !== "letra" || c.monto <= 0.009) continue;
      if (c.fecha >= letraRefFecha) {
        letraRefFecha = c.fecha;
        letraRef = c.monto;
      }
    }
    while (dia <= hasta) {
      const cargosDia = cargosCarro.filter((c) => c.fecha === dia);
      const pagosDelDia = pagosCarro.filter((p) => p.fecha === dia);
      if (dia < alta && !cargosDia.length && !pagosDelDia.length) {
        dia = sumarDias(dia, 1);
        continue;
      }
      const deudas = montosVacios();
      const pagosDia = montosVacios();
      let letra = 0;
      let general = 0;
      let efect = 0;
      const horasPago: string[] = [];
      const fechasReales: string[] = [];
      if (primero) {
        for (const concepto of CONCEPTOS) deudas[concepto] = apertura[concepto];
        primero = false;
      }
      for (const c of cargosDia) {
        const cual = conceptoDeCargo(c.tipo, c.concepto, c.codigo);
        if (cual === "letra") letra = r2(letra + c.monto);
        else {
          deudas[cual] = r2(deudas[cual] + c.monto);
          saldoOtros[cual] = r2(saldoOtros[cual] + c.monto);
        }
      }
      for (const p of pagosDelDia) {
        const parte = partirPago(p);
        general = r2(general + parte.general);
        efect = r2(efect + parte.efect);
        for (const concepto of CONCEPTOS) pagosDia[concepto] = r2(pagosDia[concepto] + parte.pagos[concepto]);
        const hm = horaInformePago(p.pagadoAt);
        if (hm && !horasPago.includes(hm)) horasPago.push(hm);
        const real = fechaHoraRealPago(p.pagadoAt);
        if (real && !fechasReales.includes(real)) fechasReales.push(real);
      }
      horasPago.sort();
      fechasReales.sort();
      saldoCuota = r2(saldoCuota + letra - pagosDia.Cuota);
      for (const concepto of CONCEPTOS) {
        if (concepto === "Cuota") continue;
        saldoOtros[concepto] = r2(saldoOtros[concepto] - pagosDia[concepto]);
      }
      if (letra > 0.009) letraRef = letra;
      const otros = otrosAtrasados(
        saldoCuota,
        saldoOtros,
        domingoAtrasadoAl(cargosCarro, pagosCarro, dia, Number(carro.cuotaDomingo) || 0),
      );
      const detalle = detalleInforme(
        carro,
        dia,
        letraRef || letra,
        pagosDia.Cuota,
        saldoCuota,
        undefined,
        undefined,
        r2(general + efect),
        otros,
      );
      filas.push({
        fecha: dia,
        horasPago,
        fechasReales,
        carro: carro.numero.trim(),
        empresa: carro.empresa,
        conductor: carro.conductor.trim(),
        letra: r2(letra),
        general: r2(general),
        efect: r2(efect),
        detalle,
        pagos: pagosDia,
        deudas,
      });
      dia = sumarDias(dia, 1);
    }
  }
  filas.sort(cmpCarro);
  return filas;
}

export function unirIngresos(filas: FilaInforme[], extras: FilaInforme[]): FilaInforme[] {
  if (!extras.length) return filas;
  return [...filas, ...extras].sort(cmpCarro);
}

export function filasDeIngresos(
  ingresos: { fecha: string; empresa: string; concepto: string; monto: number }[],
): FilaInforme[] {
  return ingresos.map((i) => ({
    fecha: i.fecha.slice(0, 10),
    horasPago: [],
    fechasReales: [],
    carro: "",
    empresa: empresaInforme(i.empresa),
    conductor: "",
    letra: 0,
    general: 0,
    efect: 0,
    detalle: i.concepto,
    pagos: montosVacios(),
    deudas: montosVacios(),
    ingresoConcepto: i.concepto,
    ingresoMonto: Math.round(i.monto * 100) / 100,
  }));
}

const RE_EX_CLIENTE = /EX_CLIENTE:([0-9a-f-]{36})/i;

export function exClienteIdDeNotas(notas: string | null | undefined): string | null {
  const m = (notas ?? "").match(RE_EX_CLIENTE);
  return m ? m[1] : null;
}

/** Filas del informe diario para pagos de ex clientes manuales (sin contrato_id). */
export function filasDePagosExClientes(
  pagos: {
    fecha: string;
    pagadoAt: string | null;
    empresa: string;
    carro: string;
    conductor: string;
    monto: number;
    metodo: string | null;
  }[],
): FilaInforme[] {
  const mapa = new Map<string, FilaInforme>();
  for (const p of pagos) {
    const empresa = empresaInforme(p.empresa);
    if (!empresa) continue;
    const carro = p.carro.trim().toUpperCase() || "EX-CLIENTE";
    const conductor = p.conductor.trim() || "Ex cliente";
    const clave = `${p.fecha}|${empresa}|${carro}|${conductor}`;
    let fila = mapa.get(clave);
    if (!fila) {
      fila = {
        fecha: p.fecha,
        horasPago: [],
        fechasReales: [],
        carro,
        empresa,
        conductor,
        letra: 0,
        general: 0,
        efect: 0,
        detalle: "EX-CLIENTES",
        pagos: montosVacios(),
        deudas: montosVacios(),
      };
      mapa.set(clave, fila);
    }
    const monto = r2(p.monto);
    const esEfect = (p.metodo ?? "").toLowerCase() === "efectivo";
    if (esEfect) fila.efect = r2(fila.efect + monto);
    else fila.general = r2(fila.general + monto);
    fila.pagos["Acuerdo de pago reparaciones"] = r2(fila.pagos["Acuerdo de pago reparaciones"] + monto);
    const hm = horaInformePago(p.pagadoAt);
    if (hm && !fila.horasPago.includes(hm)) fila.horasPago.push(hm);
    const real = fechaHoraRealPago(p.pagadoAt);
    if (real && !fila.fechasReales.includes(real)) fila.fechasReales.push(real);
  }
  for (const f of mapa.values()) {
    f.horasPago.sort();
    f.fechasReales.sort();
  }
  return [...mapa.values()];
}

export function pagoDe(fila: FilaInforme): number {
  return r2(fila.general + fila.efect);
}

export function totalDeudaDe(fila: FilaInforme): number {
  return r2(sumar(fila.deudas) - sumar(fila.pagos) + fila.letra);
}

/** Deuda del carro al corte, con la misma cuenta del extracto. */
export function deudaDeCarro(filas: FilaInforme[], empresa: string, carro: string): MontosInforme & { total: number } {
  const deudas = montosVacios();
  let letras = 0;
  const pagos = montosVacios();
  for (const fila of filas) {
    if (fila.empresa !== empresa || fila.carro !== carro) continue;
    letras = r2(letras + fila.letra);
    for (const concepto of CONCEPTOS) {
      deudas[concepto] = r2(deudas[concepto] + fila.deudas[concepto]);
      pagos[concepto] = r2(pagos[concepto] + fila.pagos[concepto]);
    }
  }
  const neto = montosVacios();
  for (const concepto of CONCEPTOS) neto[concepto] = r2(deudas[concepto] - pagos[concepto]);
  neto.Cuota = r2(neto.Cuota + letras);
  return { ...neto, total: sumar(neto) };
}

export function metaDelInforme(
  desde: string,
  hasta: string,
  meta: number | null,
  nota: string | null,
  flota: number,
): MetaInforme {
  const mes = inicioMes(hasta);
  const cruza = inicioMes(desde) !== mes;
  const base = nota?.trim() || (meta != null && meta > 0 ? "" : "Sin meta cargada en la plataforma");
  return {
    mes: desde,
    dias: diasHabilesEnRango(desde, hasta),
    diasMes: diasHabilesEnRango(mes, finMes(hasta)),
    meta: meta != null && meta > 0 ? r2(meta) : null,
    nota: cruza ? [base, "El rango cruza meses. La meta es la del mes del corte."].filter(Boolean).join(" ") : base,
    flota,
  };
}

export function conductoresDe(filas: FilaInforme[]): string[] {
  return [...new Set(filas.map((f) => f.conductor).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "es", { sensitivity: "base" }),
  );
}

export function carrosDe(filas: FilaInforme[]): { empresa: string; carro: string; conductor: string }[] {
  const vistos = new Map<string, { empresa: string; carro: string; conductor: string; fecha: string }>();
  for (const fila of filas) {
    if (!fila.carro.trim()) continue;
    const clave = `${fila.empresa}|${fila.carro}`;
    const previo = vistos.get(clave);
    if (!previo || fila.fecha >= previo.fecha) {
      vistos.set(clave, {
        empresa: fila.empresa,
        carro: fila.carro,
        conductor: fila.conductor,
        fecha: fila.fecha,
      });
    }
  }
  return [...vistos.values()].sort((a, b) => {
    const ea = ORDEN_EMPRESA.indexOf(a.empresa);
    const eb = ORDEN_EMPRESA.indexOf(b.empresa);
    if (ea !== eb) return (ea < 0 ? 99 : ea) - (eb < 0 ? 99 : eb);
    return a.carro.localeCompare(b.carro, "es", { numeric: true, sensitivity: "base" });
  });
}

export function fechasDe(filas: FilaInforme[]): string[] {
  return [...new Set(filas.map((f) => f.fecha))].sort();
}
