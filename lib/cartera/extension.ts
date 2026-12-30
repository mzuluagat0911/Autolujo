// Extensión: un plan con motivo, cobrado con la misma forma que un acuerdo.
// Se guarda en acuerdos. La descripción lleva el motivo para no pedir columna nueva.

export const MOTIVOS_EXTENSION = [
  { id: "seguro_menor", label: "Seguro menor de edad" },
  { id: "area_geografica", label: "Área geográfica" },
  { id: "beneficiario", label: "Beneficiario adicional" },
  { id: "pirateria", label: "Piratería" },
] as const;

export type MotivoExtension = (typeof MOTIVOS_EXTENSION)[number]["id"];

const PREFIJO = "Extensión · ";

export function esExtension(descripcion: string | null | undefined): boolean {
  return String(descripcion ?? "").trim().startsWith(PREFIJO);
}

export function motivoDeExtension(descripcion: string | null | undefined): MotivoExtension | null {
  const texto = String(descripcion ?? "").trim();
  if (!texto.startsWith(PREFIJO)) return null;
  const label = texto.slice(PREFIJO.length).trim();
  return MOTIVOS_EXTENSION.find((m) => m.label === label)?.id ?? null;
}

export function descripcionExtension(motivo: MotivoExtension): string {
  const label = MOTIVOS_EXTENSION.find((m) => m.id === motivo)?.label ?? MOTIVOS_EXTENSION[0].label;
  return `${PREFIJO}${label}`;
}

/** Concepto del desglose de pagos para cada motivo. */
export const CONCEPTO_DE_EXTENSION = {
  pirateria: "pirateria",
  seguro_menor: "seguro_menor",
  area_geografica: "area_geografica",
  beneficiario: "beneficiario",
} as const satisfies Record<MotivoExtension, string>;

export function motivoExtensionDe(valor: unknown): MotivoExtension | null {
  const id = String(valor ?? "").trim();
  return MOTIVOS_EXTENSION.some((m) => m.id === id) ? (id as MotivoExtension) : null;
}

export type PlanExtensionSaldo = {
  id: string;
  saldo: number;
  descripcion: string | null;
};

/**
 * Parte un concepto de extensión (área geográfica, piratería, seguro menor,
 * beneficiario) contra el plan de ese motivo. El acuerdo de pago no entra aquí.
 * Lo que no cabe en el plan queda como resto, para el cargo suelto.
 */
export function tomarSaldoExtension(
  tipo: string,
  aplicado: number,
  planes: PlanExtensionSaldo[],
): { partes: { ref: string; aplicado: number; descripcion: string }[]; resto: number } {
  const motivo = motivoExtensionDe(tipo);
  const monto = Math.round(Math.max(Number(aplicado) || 0, 0) * 100) / 100;
  if (!motivo || monto <= 0.009) return { partes: [], resto: monto };
  let resto = monto;
  const partes: { ref: string; aplicado: number; descripcion: string }[] = [];
  for (const plan of planes) {
    if (resto <= 0.009) break;
    if (motivoDeExtension(plan.descripcion) !== motivo) continue;
    const saldo = Math.max(Number(plan.saldo) || 0, 0);
    if (saldo <= 0.009) continue;
    const take = Math.round(Math.min(saldo, resto) * 100) / 100;
    partes.push({
      ref: plan.id,
      aplicado: take,
      descripcion: String(plan.descripcion ?? "").trim() || descripcionExtension(motivo),
    });
    plan.saldo = Math.round((saldo - take) * 100) / 100;
    resto = Math.round((resto - take) * 100) / 100;
  }
  return { partes, resto };
}

/** La línea ya bajó la extensión: lleva el plan y no es un cargo suelto. */
export function lineaPagaExtension(a: { tipo?: string | null; ref?: string | null }): boolean {
  return Boolean(motivoExtensionDe(a.tipo) && String(a.ref ?? "").trim());
}
