// Reparto del recaudo del informe general. La fila del ex cliente usa las mismas columnas que la empresa.

import { partirPago, type PagoInforme } from "../informe-mes";

export type FilaRecaudo = {
  etiqueta: string;
  cuentas: number;
  abonos: number;
  acuerdos: number;
  mantenimientos: number;
  panapassMultas: number;
  otras: number;
  efectivo: number;
  banco: number;
};

export type PagoRecaudo = {
  pago: PagoInforme;
  empresa: "AUTOLUJO" | "KOWUA" | "GOLD" | null;
  empresaCorta: "AL" | "KW" | "GOLD" | null;
  contratoEstado: string;
  /** El pago es de después de la salida, o un cobro manual de ex cliente. */
  comoExcliente?: boolean;
};

/**
 * Ex cliente solo si el cobro es posterior a la salida, o si es un pago manual sin contrato.
 * La cuota que pagó mientras todavía tenía el carro queda en la empresa, aunque el contrato ya esté cerrado.
 */
export function pagoEsDeExcliente(opts: {
  contratoEstado: string;
  fechaPago: string;
  fechaSalida: string | null;
}): boolean {
  if (opts.contratoEstado === "ex_cliente") return true;
  if (opts.contratoEstado === "activo") return false;
  if (!opts.fechaSalida) return false;
  return opts.fechaPago > opts.fechaSalida;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function filaVacia(etiqueta: string): FilaRecaudo {
  return {
    etiqueta,
    cuentas: 0,
    abonos: 0,
    acuerdos: 0,
    mantenimientos: 0,
    panapassMultas: 0,
    otras: 0,
    efectivo: 0,
    banco: 0,
  };
}

function sumarPago(fila: FilaRecaudo, pago: PagoInforme) {
  const parte = partirPago(pago);
  fila.cuentas = r2(fila.cuentas + parte.pagos.Cuota + parte.pagos.Domingos);
  fila.abonos = r2(fila.abonos + parte.pagos["Abono inicial financiado"]);
  fila.acuerdos = r2(fila.acuerdos + parte.pagos["Acuerdo de pago reparaciones"]);
  fila.mantenimientos = r2(fila.mantenimientos + parte.pagos.Mantenimiento);
  fila.panapassMultas = r2(
    fila.panapassMultas + parte.pagos.Panapass + parte.pagos["Multas X Pagar tarde $5"],
  );
  fila.otras = r2(
    fila.otras + parte.pagos["Exceso Km"] + parte.pagos["Seguro menor de edad"] + parte.pagos.Otras,
  );
  fila.efectivo = r2(fila.efectivo + parte.efect);
  fila.banco = r2(fila.banco + parte.general);
}

/** EXCLIENTE es el cobro de después de la salida, partido por concepto. */
export function acumularRecaudo(pagos: PagoRecaudo[]): FilaRecaudo[] {
  const porEmpresa = new Map<string, FilaRecaudo>([
    ["AUTOLUJO", filaVacia("AUTOLUJO")],
    ["KOWUA", filaVacia("KOWUA")],
    ["GOLD", filaVacia("GOLD")],
  ]);
  const ex = new Map<string, FilaRecaudo>([
    ["EXCLIENTE AL", filaVacia("EXCLIENTE AL")],
    ["EXCLIENTE KW", filaVacia("EXCLIENTE KW")],
    ["EXCLIENTE GD", filaVacia("EXCLIENTE GD")],
  ]);
  const recargos = filaVacia("RECARGOS FINANCIEROS");

  for (const item of pagos) {
    const deExcliente =
      item.comoExcliente ??
      pagoEsDeExcliente({
        contratoEstado: item.contratoEstado,
        fechaPago: item.pago.fecha,
        fechaSalida: null,
      });
    if (deExcliente && item.empresaCorta) {
      const clave =
        item.empresaCorta === "AL"
          ? "EXCLIENTE AL"
          : item.empresaCorta === "KW"
            ? "EXCLIENTE KW"
            : "EXCLIENTE GD";
      sumarPago(ex.get(clave)!, item.pago);
      continue;
    }
    const tipos = (item.pago.asignaciones ?? []).map((a) => a.tipo.toLowerCase());
    const esRecargoFin =
      /recargo\s*financ/i.test(item.pago.notas ?? "") ||
      /recargo\s*financ/i.test(item.pago.rubro ?? "") ||
      tipos.some((t) => /recargo_financ|financiero/.test(t));
    if (esRecargoFin) {
      sumarPago(recargos, item.pago);
      continue;
    }
    if (!item.empresa) continue;
    sumarPago(porEmpresa.get(item.empresa)!, item.pago);
  }

  return [
    porEmpresa.get("AUTOLUJO")!,
    porEmpresa.get("KOWUA")!,
    porEmpresa.get("GOLD")!,
    recargos,
    ex.get("EXCLIENTE AL")!,
    ex.get("EXCLIENTE KW")!,
    ex.get("EXCLIENTE GD")!,
  ];
}
