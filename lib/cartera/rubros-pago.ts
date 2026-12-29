/** Rubros que el equipo puede marcar al registrar un pago a mano. */
export type RubroPago =
  | "cuenta"
  | "recargo"
  | "mantenimiento"
  | "panapass"
  | "domingo"
  | "cierre_semana"
  | "acuerdo"
  | "exceso_km"
  | "ajuste"
  | "recogida"
  | "cobro_presencial"
  | "salida_interior";

export const RUBROS_PAGO: { value: RubroPago; label: string }[] = [
  { value: "cuenta", label: "Cuota / cuenta" },
  { value: "recargo", label: "Recargo (pago tarde)" },
  { value: "mantenimiento", label: "Mantenimiento" },
  { value: "acuerdo", label: "Acuerdo / arreglo" },
  { value: "panapass", label: "Panapass" },
  { value: "domingo", label: "Domingo" },
  { value: "cierre_semana", label: "Recargo Cierre semana" },
  { value: "exceso_km", label: "Exceso de km" },
  { value: "ajuste", label: "Negociación / ajuste" },
  { value: "recogida", label: "Recogida de vehículo" },
  { value: "cobro_presencial", label: "Cobro presencial" },
];

export function etiquetaRubro(rubro: string | null | undefined): string {
  if (!rubro || rubro === "cuenta") return "cuota / cuenta";
  if (rubro === "salida_interior") return "salida al interior";
  const hit = RUBROS_PAGO.find((r) => r.value === rubro);
  return hit?.label.toLowerCase() ?? rubro;
}

export function esRubroConcepto(v: string): v is Exclude<RubroPago, "salida_interior"> {
  return RUBROS_PAGO.some((r) => r.value === v);
}

/**
 * Conceptos que el equipo puede poner al reasignar un pago o al cargar un cargo.
 * `cubeta` es la etiqueta con la que el extracto los agrupa. Si es null, es letra.
 */
export const CONCEPTOS_PAGO = [
  { value: "cuenta_diaria", label: "Cuota / letra", cubeta: null },
  { value: "saldo_anterior", label: "Saldo anterior", cubeta: null },
  { value: "acuerdo", label: "Arreglo / acuerdo", cubeta: null },
  { value: "recargo", label: "Recargo", cubeta: "por no pagar" },
  { value: "abono", label: "Abono inicial", cubeta: "abono inicial" },
  { value: "domingo", label: "Domingo", cubeta: "domingo" },
  { value: "mantenimiento", label: "Mantenimiento", cubeta: "mantenimiento" },
  { value: "panapass", label: "Panapass", cubeta: "panapass" },
  { value: "cierre_semana", label: "Recargo Cierre semana", cubeta: "cierre de semana" },
  { value: "exceso_km", label: "Exceso de km", cubeta: "exceso de kilometraje" },
  { value: "ajuste", label: "Negociación / ajuste", cubeta: "ajuste" },
  { value: "recogida", label: "Recogida de vehículo", cubeta: "recogida de vehículo" },
  { value: "cobro_presencial", label: "Cobro presencial", cubeta: "cobro presencial" },
  { value: "salida_interior", label: "Salida al interior", cubeta: "salida al interior" },
  { value: "pirateria", label: "Piratería", cubeta: "piratería" },
  { value: "seguro_menor", label: "Seguro menor de edad", cubeta: "seguro menor de edad" },
  { value: "area_geografica", label: "Área geográfica", cubeta: "área geográfica" },
  { value: "beneficiario", label: "Beneficiario adicional", cubeta: "beneficiario adicional" },
] as const;

export const CUBETA_SALIDA = "salida al interior";

export type ConceptoPago = (typeof CONCEPTOS_PAGO)[number]["value"];

/** El alta guarda la letra y el domingo adelantados con otro nombre. */
const ALIAS_CONCEPTO: Record<string, ConceptoPago> = {
  prepago_letra: "cuenta_diaria",
  prepago_domingo: "domingo",
  afiliacion: "abono",
  abono_inicial: "abono",
  cuenta: "cuenta_diaria",
};

export function conceptoCanonico(tipo: string | null | undefined): ConceptoPago | null {
  const t = (tipo ?? "").trim().toLowerCase();
  const directo = CONCEPTOS_PAGO.find((c) => c.value === t);
  if (directo) return directo.value;
  return ALIAS_CONCEPTO[t] ?? null;
}

/** Cargo que se crea si asignan el concepto y no había uno pendiente que lo cubra. */
export const CARGO_DE_CONCEPTO: Record<
  string,
  { tipo: string; codigo: string | null; concepto: string }
> = {
  abono: { tipo: "afiliacion", codigo: "AFILIACION", concepto: "Abono inicial" },
  extension: { tipo: "otras", codigo: "EXTENSION", concepto: "Extensión" },
  domingo: { tipo: "otras", codigo: "DOMINGOS", concepto: "Domingo" },
  mantenimiento: { tipo: "otras", codigo: "124", concepto: "Mantenimiento" },
  panapass: { tipo: "panapass", codigo: "PANAPASS", concepto: "Panapass" },
  cierre_semana: { tipo: "multa", codigo: "CIERRE_SEMANA", concepto: "Recargo Cierre semana" },
  exceso_km: { tipo: "exceso_km", codigo: "122", concepto: "Exceso de kilometraje" },
  ajuste: { tipo: "ajuste", codigo: null, concepto: "Ajuste / negociación" },
  recogida: { tipo: "otras", codigo: "RECOGIDA", concepto: "Recogida de vehículo" },
  cobro_presencial: { tipo: "otras", codigo: "PRESENCIAL", concepto: "Cobro presencial" },
  pirateria: { tipo: "otras", codigo: "PIRATERIA", concepto: "Piratería" },
  seguro_menor: { tipo: "otras", codigo: "SEGURO_MENOR", concepto: "Seguro menor de edad" },
  area_geografica: { tipo: "otras", codigo: "AREA_GEOGRAFICA", concepto: "Área geográfica" },
  beneficiario: { tipo: "otras", codigo: "BENEFICIARIO", concepto: "Beneficiario adicional" },
};

/**
 * Si el alta (u otro cargo suelto) ya cubre lo asignado, se reclama ese cargo.
 * No se inserta espejo: panapass/domingo duplicados vuelven a cobrarse.
 */
export function decidirCargoDeConcepto(opts: {
  asignado: number;
  abiertos: number;
  deOtrosPagos: number;
  pagadoPorOtros: number;
}): { reclamarAbiertos: boolean; faltaInsertar: number } {
  const asignado = Math.round(Math.max(opts.asignado, 0) * 100) / 100;
  if (asignado <= 0.009) return { reclamarAbiertos: false, faltaInsertar: 0 };
  const abiertos = Math.round(Math.max(opts.abiertos, 0) * 100) / 100;
  if (abiertos + 0.009 >= asignado) {
    return { reclamarAbiertos: true, faltaInsertar: 0 };
  }
  const deOtros = Math.round(Math.max(opts.deOtrosPagos, 0) * 100) / 100;
  const pagadoOtros = Math.round(Math.max(opts.pagadoPorOtros, 0) * 100) / 100;
  const libre = Math.round(Math.max(abiertos + deOtros - pagadoOtros, 0) * 100) / 100;
  const falta = Math.round(Math.max(asignado - libre, 0) * 100) / 100;
  return { reclamarAbiertos: false, faltaInsertar: falta };
}

export function cubetaDeConcepto(tipo: string, etiqueta?: string | null): string | null {
  const t = (tipo ?? "").toLowerCase();
  // Alta de contrato: mismos baldes que el extracto.
  if (t === "abono" || t === "abono_inicial" || t === "afiliacion") return "abono inicial";
  if (t === "prepago_domingo") return "domingo";
  if (t === "prepago_letra") return null; // es letra, no un extra
  if (t === "salida_interior") return CUBETA_SALIDA;
  // El pago de un acuerdo o de una extensión baja el plan y lleva su propio
  // cargo espejo. La etiqueta puede decir Piratería o Área geográfica: eso no
  // lo convierte en el cargo del alta. Si se lee así, el espejo se borra y el
  // pago se resta de la letra (AL 61, KW 162).
  if (t === "acuerdo") {
    const etAcuerdo = (etiqueta ?? "").trim().toLowerCase();
    if (/abono\s*inicial|afiliaci[oó]n/.test(etAcuerdo)) return "abono inicial";
    return null;
  }
  const hit = CONCEPTOS_PAGO.find((c) => c.value === t);
  if (hit?.cubeta) return hit.cubeta;
  const et = (etiqueta ?? "").trim().toLowerCase();
  if (/salida/.test(et) && !/sin autoriz/.test(et)) return CUBETA_SALIDA;
  if (/cierre(\s+de)?\s+semana/.test(et)) return "cierre de semana";
  if (/recargo|por no pagar/.test(et)) return "por no pagar";
  if (/abono\s*inicial|afiliaci[oó]n/.test(et)) return "abono inicial";
  if (/pirater/.test(et)) return "piratería";
  if (/seguro/.test(et) && /menor|edad/.test(et)) return "seguro menor de edad";
  if (/geogr[aá]fica/.test(et)) return "área geográfica";
  if (/beneficiario/.test(et)) return "beneficiario adicional";
  if (/^extensi[oó]n$/.test(et) || et.startsWith("extensión ·") || et.startsWith("extension ·")) return "extensión";
  if (/domingo/.test(et)) return "domingo";
  if (/manten/.test(et)) return "mantenimiento";
  if (/panapass/.test(et)) return "panapass";
  if (/exceso/.test(et) && /km|kilom/.test(et)) return "exceso de kilometraje";
  if (/negociaci[oó]n|^ajuste\b/.test(et)) return "ajuste";
  if (/recogida/.test(et)) return "recogida de vehículo";
  if (/presencial/.test(et)) return "cobro presencial";
  if (t === "extension") return "extensión";
  return null;
}
