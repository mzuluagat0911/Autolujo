import ExcelJS from "exceljs";
import {
  CONCEPTOS,
  HOJA_BASE,
  type FilaInforme,
  type MetaInforme,
  carrosDe,
  conductoresDe,
  fechasDe,
  pagoDe,
  totalDeudaDe,
} from "./informe-mes";

const BASE = `'${HOJA_BASE}'`;

function letraCol(n: number): string {
  let s = "";
  let x = n;
  while (x > 0) {
    const m = (x - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fechaCelda(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

/** Fecha + primera hora de pago (Panamá) para la pestaña inicial del informe diario. */
function fechaHoraCelda(iso: string, horas: string[]): { value: Date; fmt: string } {
  const hm = horas[0];
  if (!hm) return { value: fechaCelda(iso), fmt: "yyyy-mm-dd" };
  const [h, m] = hm.split(":").map(Number);
  const [y, mo, d] = iso.split("-").map(Number);
  return {
    value: new Date(Date.UTC(y, mo - 1, d, h || 0, m || 0)),
    fmt: "yyyy-mm-dd hh:mm",
  };
}

function monto(n: number): number | null {
  return Math.abs(n) > 0.009 ? r2(n) : null;
}

function rango(col: string, ultima: number): string {
  return `${BASE}!$${col}$2:$${col}$${ultima}`;
}

export async function libroInforme(
  filas: FilaInforme[],
  meta: MetaInforme,
  desde: string,
  hasta: string,
  cuotaExtracto?: Map<string, number>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AutoLujo";
  wb.calcProperties.fullCalcOnLoad = true;
  const ultima = Math.max(filas.length + 1, 2);
  hojaBase(wb, filas);
  hojaMeta(wb, meta, hasta, ultima, filas.reduce((s, f) => s + pagoDe(f), 0));
  hojaExtracto(wb, filas, ultima, cuotaExtracto);
  hojaCalculo(wb, filas, ultima);
  hojaRecaudo(wb, filas, desde, hasta, ultima);
  hojaPago(wb, filas, desde, hasta, ultima);
  hojaDeuda(wb, filas, desde, hasta, ultima);
  hojaDiscri(wb, filas, desde, hasta, ultima);
  hojaIngresos(wb, filas);
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

function hojaBase(wb: ExcelJS.Workbook, filas: FilaInforme[]) {
  const ws = wb.addWorksheet(HOJA_BASE);
  const headers = [
    "Fecha",
    "# Carro",
    "Empresa",
    "Conductor",
    "Hora",
    "Fecha informe",
    "Fecha y hora real",
    "Letras diarias",
    "PAGO",
    "DETALLES DEL PAGO",
    "General",
    "Efect",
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
    "TOTAL DEUDA",
    "Deuda Cuota 2023",
    "Deuda Abono inicial financiado",
    "Deuda Domingos",
    "Deuda Seguro menor de edad",
    "Deuda Multas X Pagar tarde $5",
    "Deuda Exceso Km",
    "Deuda Mantenimiento",
    "Deuda Acuerdo reparaciones",
    "Deuda Panapass",
    "Deuda Otras",
    "Observaciones",
    "Concepto ingreso",
    "Valor ingreso",
  ];
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: "A1", to: "AJ1" };

  filas.forEach((fila, i) => {
    const r = i + 2;
    const row = ws.getRow(r);
    // Fecha con hora (corte 12:00 Panamá): así se ve por qué un pago cayó en ese día.
    const fh = fechaHoraCelda(fila.fecha, fila.horasPago);
    row.getCell(1).value = fh.value;
    row.getCell(1).numFmt = fh.fmt;
    row.getCell(2).value = /^\d+$/.test(fila.carro) ? Number(fila.carro) : fila.carro;
    row.getCell(3).value = fila.empresa;
    row.getCell(4).value = fila.conductor;
    row.getCell(5).value = fila.horasPago.length ? fila.horasPago.join(", ") : null;
    row.getCell(6).value = fechaCelda(fila.fecha);
    row.getCell(6).numFmt = "yyyy-mm-dd";
    row.getCell(7).value = fila.fechasReales.length ? fila.fechasReales.join(", ") : null;
    row.getCell(8).value = monto(fila.letra);
    row.getCell(9).value = { formula: `SUM(K${r}:L${r})`, result: r2(pagoDe(fila)) };
    row.getCell(10).value = fila.detalle || null;
    row.getCell(11).value = monto(fila.general);
    row.getCell(12).value = monto(fila.efect);
    CONCEPTOS.forEach((concepto, k) => {
      row.getCell(13 + k).value = monto(fila.pagos[concepto]);
      row.getCell(24 + k).value = monto(fila.deudas[concepto]);
    });
    row.getCell(23).value = {
      formula: `SUM(X${r}:AG${r})-(SUM(M${r}:V${r}))+H${r}`,
      result: r2(totalDeudaDe(fila)),
    };
    if (fila.ingresoConcepto) {
      row.getCell(35).value = fila.ingresoConcepto;
      row.getCell(36).value = monto(fila.ingresoMonto ?? 0);
      row.getCell(36).numFmt = "#,##0.00";
    }
    for (const col of [8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33]) {
      row.getCell(col).numFmt = "#,##0.00";
    }
  });
  ws.getColumn(1).width = 16;
  ws.getColumn(4).width = 36;
  ws.getColumn(5).width = 14;
  ws.getColumn(6).width = 16;
  ws.getColumn(7).width = 22;
  ws.getColumn(10).width = 28;
  ws.getColumn(35).width = 24;
  ws.getColumn(36).width = 16;
  for (let c = 8; c <= 33; c++) if (c !== 10) ws.getColumn(c).width = 16;
}

function hojaMeta(wb: ExcelJS.Workbook, meta: MetaInforme, hasta: string, ultima: number, acumulado: number) {
  const ws = wb.addWorksheet("META");
  ws.addRow([
    "Fecha",
    "Dias_laborados",
    "Meta real",
    "Meta diaria",
    "Acumulado_Real",
    "Acumulado_Ideal",
    "%Meta_real",
    "%Meta_ideal",
    "Diferencia_Meta",
    "%Diferencia_Meta",
    "FLOTA X MES",
    "Nota",
  ]);
  ws.getRow(1).font = { bold: true };
  const pago = rango("I", ultima);
  // Columna F ("Fecha informe") tiene la fecha limpia sin hora; A tiene fecha+hora.
  const fechas = rango("F", ultima);
  const acum = r2(acumulado);
  const tieneMeta = meta.meta != null && meta.meta > 0;
  const diaria = meta.diasMes > 0 && tieneMeta ? meta.meta! / meta.diasMes : 0;
  const ideal = diaria * meta.dias;
  const pctReal = tieneMeta ? acum / meta.meta! : "";
  const pctIdeal = tieneMeta ? ideal / meta.meta! : "";
  const diff = tieneMeta ? r2(acum - ideal) : "";
  const pctDiff = typeof pctReal === "number" && typeof pctIdeal === "number" ? pctReal - pctIdeal : "";

  ws.getCell("A2").value = fechaCelda(meta.mes);
  ws.getCell("A2").numFmt = "yyyy-mm-dd";
  ws.getCell("B2").value = meta.dias;
  ws.getCell("C2").value = meta.meta ?? null;
  ws.getCell("N2").value = hasta;
  ws.getCell("O2").value = meta.diasMes;
  ws.getCell("D2").value = {
    formula: `IF(OR(C2="",O2=0),"",C2/O2)`,
    result: tieneMeta ? r2(diaria) : "",
  };
  ws.getCell("E2").value = {
    formula: `SUMIFS(${pago},${fechas},">="&A2,${fechas},"<="&DATE(${hasta.slice(0, 4)},${Number(hasta.slice(5, 7))},${Number(hasta.slice(8, 10))}))`,
    result: acum,
  };
  ws.getCell("F2").value = { formula: `IF(D2="","",D2*B2)`, result: tieneMeta ? r2(ideal) : "" };
  ws.getCell("G2").value = { formula: `IF(OR(C2="",C2=0),"",E2/C2)`, result: pctReal };
  ws.getCell("H2").value = { formula: `IF(OR(C2="",C2=0),"",F2/C2)`, result: pctIdeal };
  ws.getCell("I2").value = { formula: `IF(C2="","",E2-F2)`, result: diff };
  ws.getCell("J2").value = { formula: `IF(OR(G2="",H2=""),"",G2-H2)`, result: pctDiff };
  ws.getCell("K2").value = meta.flota;
  ws.getCell("L2").value = meta.nota || null;
  ws.getCell("M1").value = "Días del mes";
  ws.getCell("O1").value = "Días hábiles del mes";
  ws.getCell("N1").value = "Hasta";
  for (const col of ["C", "D", "E", "F", "I"]) ws.getCell(`${col}2`).numFmt = "#,##0.00";
  for (const col of ["G", "H", "J"]) ws.getCell(`${col}2`).numFmt = "0.00%";

  // Filas adicionales: meta al 95% (fila 3) y al 90% (fila 4).
  const escenarios: { fila: number; factor: number; etiqueta: string }[] = [
    { fila: 3, factor: 0.95, etiqueta: "Meta al 95%" },
    { fila: 4, factor: 0.9, etiqueta: "Meta al 90%" },
  ];
  for (const esc of escenarios) {
    const r = esc.fila;
    const metaEsc = tieneMeta ? r2(meta.meta! * esc.factor) : null;
    const diariaEsc = meta.diasMes > 0 && metaEsc != null ? metaEsc / meta.diasMes : 0;
    const idealEsc = diariaEsc * meta.dias;
    const pctRealEsc = metaEsc != null && metaEsc > 0 ? acum / metaEsc : "";
    const pctIdealEsc = metaEsc != null && metaEsc > 0 ? idealEsc / metaEsc : "";
    const diffEsc = metaEsc != null ? r2(acum - idealEsc) : "";
    const pctDiffEsc =
      typeof pctRealEsc === "number" && typeof pctIdealEsc === "number" ? pctRealEsc - pctIdealEsc : "";

    ws.getCell(`A${r}`).value = fechaCelda(meta.mes);
    ws.getCell(`A${r}`).numFmt = "yyyy-mm-dd";
    ws.getCell(`B${r}`).value = meta.dias;
    ws.getCell(`C${r}`).value = tieneMeta
      ? { formula: `C2*${esc.factor}`, result: metaEsc! }
      : null;
    ws.getCell(`D${r}`).value = {
      formula: `IF(OR(C${r}="",$O$2=0),"",C${r}/$O$2)`,
      result: metaEsc != null ? r2(diariaEsc) : "",
    };
    ws.getCell(`E${r}`).value = { formula: "E2", result: acum };
    ws.getCell(`F${r}`).value = {
      formula: `IF(D${r}="","",D${r}*B${r})`,
      result: metaEsc != null ? r2(idealEsc) : "",
    };
    ws.getCell(`G${r}`).value = {
      formula: `IF(OR(C${r}="",C${r}=0),"",E${r}/C${r})`,
      result: pctRealEsc,
    };
    ws.getCell(`H${r}`).value = {
      formula: `IF(OR(C${r}="",C${r}=0),"",F${r}/C${r})`,
      result: pctIdealEsc,
    };
    ws.getCell(`I${r}`).value = {
      formula: `IF(C${r}="","",E${r}-F${r})`,
      result: diffEsc,
    };
    ws.getCell(`J${r}`).value = {
      formula: `IF(OR(G${r}="",H${r}=""),"",G${r}-H${r})`,
      result: pctDiffEsc,
    };
    ws.getCell(`K${r}`).value = meta.flota;
    ws.getCell(`L${r}`).value = esc.etiqueta;
    for (const col of ["C", "D", "E", "F", "I"]) ws.getCell(`${col}${r}`).numFmt = "#,##0.00";
    for (const col of ["G", "H", "J"]) ws.getCell(`${col}${r}`).numFmt = "0.00%";
  }

  ws.getColumn(4).width = 16;
  ws.getColumn(5).width = 18;
  ws.getColumn(12).width = 42;
}

function sumifsConcepto(
  col: string,
  ultima: number,
  empresaCelda: string,
  carroCelda: string,
): string {
  return `SUMIFS(${rango(col, ultima)},${rango("C", ultima)},${empresaCelda},${rango("B", ultima)},${carroCelda})`;
}

function hojaExtracto(
  wb: ExcelJS.Workbook,
  filas: FilaInforme[],
  ultima: number,
  cuotaExtracto?: Map<string, number>,
) {
  const ws = wb.addWorksheet("EXTRACTO_CARRO");
  const headers = ["# Carro", "Empresa", "Conductor", ...CONCEPTOS, "TOTAL DEUDA"];
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const carros = carrosDe(filas);
  const porCarro = new Map<string, FilaInforme[]>();
  for (const f of filas) {
    const k = `${f.empresa}|${f.carro}`;
    const lista = porCarro.get(k);
    if (lista) lista.push(f);
    else porCarro.set(k, [f]);
  }
  // Columnas de INFORME: H letra, M-V pagos, X-AG deudas. Misma posición que CONCEPTOS.
  const colPago = CONCEPTOS.map((_, i) => letraCol(13 + i));
  const colDeuda = CONCEPTOS.map((_, i) => letraCol(24 + i));
  carros.forEach((carro, i) => {
    const r = i + 2;
    const clave = `${carro.empresa}|${carro.carro}`;
    const delCarro = porCarro.get(clave) ?? [];
    ws.getCell(r, 1).value = /^\d+$/.test(carro.carro) ? Number(carro.carro) : carro.carro;
    ws.getCell(r, 2).value = carro.empresa;
    ws.getCell(r, 3).value = carro.conductor;
    let totalFila = 0;
    CONCEPTOS.forEach((concepto, k) => {
      if (concepto === "Cuota" && cuotaExtracto?.has(clave)) {
        const val = r2(cuotaExtracto.get(clave)!);
        totalFila += val;
        ws.getCell(r, 4 + k).value = val;
        ws.getCell(r, 4 + k).numFmt = "#,##0.00";
        return;
      }
      const deuda = sumifsConcepto(colDeuda[k], ultima, `$B${r}`, `$A${r}`);
      const pago = sumifsConcepto(colPago[k], ultima, `$B${r}`, `$A${r}`);
      const letra =
        concepto === "Cuota" ? `+${sumifsConcepto("H", ultima, `$B${r}`, `$A${r}`)}` : "";
      const val = r2(
        delCarro.reduce(
          (s, f) => s + f.deudas[concepto] - f.pagos[concepto] + (concepto === "Cuota" ? f.letra : 0),
          0,
        ),
      );
      totalFila += val;
      ws.getCell(r, 4 + k).value = { formula: `${deuda}-${pago}${letra}`, result: val };
      ws.getCell(r, 4 + k).numFmt = "#,##0.00";
    });
    const fin = letraCol(3 + CONCEPTOS.length);
    ws.getCell(r, 4 + CONCEPTOS.length).value = {
      formula: `SUM(D${r}:${fin}${r})`,
      result: r2(totalFila),
    };
    ws.getCell(r, 4 + CONCEPTOS.length).numFmt = "#,##0.00";
  });
  ws.getColumn(3).width = 36;
  ws.autoFilter = { from: "A1", to: `${letraCol(headers.length)}1` };
}

function hojaCalculo(wb: ExcelJS.Workbook, filas: FilaInforme[], ultima: number) {
  const ws = wb.addWorksheet("CALCULO_EXTRACTO");
  ws.getCell("A1").value = "Empresa";
  ws.getCell("B1").value = "(Todas)";
  ws.getCell("A2").value = "# Carro";
  ws.getCell("B2").value = "(Todas)";
  const headers = [
    "Etiquetas de fila",
    "Suma de Letras diarias",
    "Suma de PAGO",
    "Suma de Cuota",
    ...CONCEPTOS.slice(1).map((c) => `Suma de ${c}`),
    "Suma de Deuda Cuota 2023",
    ...CONCEPTOS.slice(1).map((c) => `Suma de Deuda ${c.replace("Acuerdo de pago reparaciones", "Acuerdo reparaciones")}`),
  ];
  // Encabezado en la fila 4, como la dinámica original.
  headers.forEach((h, i) => {
    ws.getCell(4, i + 1).value = h;
    ws.getCell(4, i + 1).font = { bold: true };
  });
  const nombres = conductoresDe(filas);
  const porNombre = new Map<string, FilaInforme[]>();
  for (const f of filas) {
    const lista = porNombre.get(f.conductor);
    if (lista) lista.push(f);
    else porNombre.set(f.conductor, [f]);
  }
  const colPago = ["M", ...CONCEPTOS.slice(1).map((_, i) => letraCol(14 + i))];
  const colDeuda = CONCEPTOS.map((_, i) => letraCol(24 + i));
  nombres.forEach((nombre, i) => {
    const r = 5 + i;
    const delNombre = porNombre.get(nombre) ?? [];
    ws.getCell(r, 1).value = nombre;
    const suma = (col: string) =>
      `SUMIF(${rango("D", ultima)},A${r},${rango(col, ultima)})`;
    ws.getCell(r, 2).value = {
      formula: suma("H"),
      result: r2(delNombre.reduce((s, f) => s + f.letra, 0)),
    };
    ws.getCell(r, 3).value = {
      formula: suma("I"),
      result: r2(delNombre.reduce((s, f) => s + pagoDe(f), 0)),
    };
    ws.getCell(r, 3).numFmt = "#,##0.00";
    colPago.forEach((col, k) => {
      const concepto = CONCEPTOS[k]!;
      ws.getCell(r, 4 + k).value = {
        formula: suma(col),
        result: r2(delNombre.reduce((s, f) => s + f.pagos[concepto], 0)),
      };
      ws.getCell(r, 4 + k).numFmt = "#,##0.00";
    });
    colDeuda.forEach((col, k) => {
      const concepto = CONCEPTOS[k]!;
      ws.getCell(r, 4 + colPago.length + k).value = {
        formula: suma(col),
        result: r2(delNombre.reduce((s, f) => s + f.deudas[concepto], 0)),
      };
      ws.getCell(r, 4 + colPago.length + k).numFmt = "#,##0.00";
    });
    ws.getCell(r, 2).numFmt = "#,##0.00";
  });
  ws.getColumn(1).width = 36;
}

function marcaRango(ws: ExcelJS.Worksheet, desde: string, hasta: string) {
  ws.getCell("A1").value = "Desde";
  ws.getCell("B1").value = fechaCelda(desde);
  ws.getCell("B1").numFmt = "yyyy-mm-dd";
  ws.getCell("C1").value = "Hasta";
  ws.getCell("D1").value = fechaCelda(hasta);
  ws.getCell("D1").numFmt = "yyyy-mm-dd";
}

function hojaRecaudo(wb: ExcelJS.Workbook, filas: FilaInforme[], desde: string, hasta: string, ultima: number) {
  const ws = wb.addWorksheet("TOTAL_RECAUDO");
  marcaRango(ws, desde, hasta);
  ws.getCell("A3").value = "Suma de PAGO";
  const empresas = ["AUTOLUJO", "KW", "GOLD"];
  ws.getCell("A4").value = "Etiquetas de fila";
  empresas.forEach((e, i) => {
    ws.getCell(4, i + 2).value = e;
  });
  ws.getCell(4, 5).value = "Total general";
  ws.getRow(4).font = { bold: true };
  const fechas = fechasDe(filas);
  const totalesCol = [0, 0, 0, 0];
  fechas.forEach((fecha, i) => {
    const r = 5 + i;
    const delDia = filas.filter((f) => f.fecha === fecha);
    ws.getCell(r, 1).value = fechaCelda(fecha);
    ws.getCell(r, 1).numFmt = "yyyy-mm-dd";
    let sumaFila = 0;
    empresas.forEach((empresa, k) => {
      const val = r2(delDia.filter((f) => f.empresa === empresa).reduce((s, f) => s + pagoDe(f), 0));
      sumaFila += val;
      totalesCol[k] += val;
      ws.getCell(r, 2 + k).value = {
        formula: `SUMIFS(${rango("I", ultima)},${rango("F", ultima)},A${r},${rango("C", ultima)},${letraCol(2 + k)}$4)`,
        result: val,
      };
      ws.getCell(r, 2 + k).numFmt = "#,##0.00";
    });
    const filaR = r2(sumaFila);
    totalesCol[3] += filaR;
    ws.getCell(r, 5).value = { formula: `SUM(B${r}:D${r})`, result: filaR };
    ws.getCell(r, 5).numFmt = "#,##0.00";
  });
  const total = 5 + fechas.length;
  ws.getCell(total, 1).value = "Total general";
  ws.getCell(total, 1).font = { bold: true };
  for (let c = 2; c <= 5; c++) {
    const col = letraCol(c);
    ws.getCell(total, c).value = fechas.length
      ? { formula: `SUM(${col}5:${col}${total - 1})`, result: r2(totalesCol[c - 2]!) }
      : 0;
    ws.getCell(total, c).numFmt = "#,##0.00";
    ws.getCell(total, c).font = { bold: true };
  }
}

function hojaPago(wb: ExcelJS.Workbook, filas: FilaInforme[], desde: string, hasta: string, ultima: number) {
  const ws = wb.addWorksheet("TOTAL_PAGO_RECAUDO");
  marcaRango(ws, desde, hasta);
  ws.getCell("A2").value = "Empresa";
  ws.getCell("B2").value = "(Todas)";
  ws.getCell("A4").value = "Etiquetas de fila";
  ws.getCell("B4").value = "Suma de General";
  ws.getCell("C4").value = "Suma de Efect";
  ws.getCell("D4").value = "Suma de PAGO";
  ws.getRow(4).font = { bold: true };
  const fechas = fechasDe(filas);
  let totGen = 0;
  let totEf = 0;
  fechas.forEach((fecha, i) => {
    const r = 5 + i;
    const delDia = filas.filter((f) => f.fecha === fecha);
    const gen = r2(delDia.reduce((s, f) => s + f.general, 0));
    const ef = r2(delDia.reduce((s, f) => s + f.efect, 0));
    const tot = r2(gen + ef);
    totGen += gen;
    totEf += ef;
    ws.getCell(r, 1).value = fechaCelda(fecha);
    ws.getCell(r, 1).numFmt = "yyyy-mm-dd";
    ws.getCell(r, 2).value = {
      formula: `SUMIF(${rango("F", ultima)},A${r},${rango("K", ultima)})`,
      result: gen,
    };
    ws.getCell(r, 3).value = {
      formula: `SUMIF(${rango("F", ultima)},A${r},${rango("L", ultima)})`,
      result: ef,
    };
    ws.getCell(r, 4).value = { formula: `SUM(B${r}:C${r})`, result: tot };
    for (const c of [2, 3, 4]) ws.getCell(r, c).numFmt = "#,##0.00";
  });
  const total = 5 + fechas.length;
  ws.getCell(total, 1).value = "Total general";
  ws.getCell(total, 1).font = { bold: true };
  const totales = [r2(totGen), r2(totEf), r2(totGen + totEf)];
  for (let c = 2; c <= 4; c++) {
    const col = letraCol(c);
    ws.getCell(total, c).value = fechas.length
      ? { formula: `SUM(${col}5:${col}${total - 1})`, result: totales[c - 2]! }
      : 0;
    ws.getCell(total, c).numFmt = "#,##0.00";
  }
}

function hojaDeuda(wb: ExcelJS.Workbook, filas: FilaInforme[], desde: string, hasta: string, ultima: number) {
  const ws = wb.addWorksheet("TOTAL_DEUDA");
  marcaRango(ws, desde, hasta);
  ws.getCell("A2").value = "Empresa";
  ws.getCell("B2").value = "(Todas)";
  ws.getCell("A4").value = "Suma de TOTAL DEUDA";
  const carros = carrosDe(filas);
  const porFechaCarro = new Map<string, number>();
  for (const f of filas) {
    const k = `${f.fecha}|${f.empresa}|${f.carro}`;
    porFechaCarro.set(k, r2((porFechaCarro.get(k) ?? 0) + totalDeudaDe(f)));
  }
  carros.forEach((carro, i) => {
    const col = 2 + i;
    ws.getCell(3, col).value = carro.empresa;
    ws.getCell(4, col).value = /^\d+$/.test(carro.carro) ? Number(carro.carro) : carro.carro;
  });
  ws.getRow(4).font = { bold: true };
  const fechas = fechasDe(filas);
  fechas.forEach((fecha, i) => {
    const r = 5 + i;
    ws.getCell(r, 1).value = fechaCelda(fecha);
    ws.getCell(r, 1).numFmt = "yyyy-mm-dd";
    carros.forEach((carro, k) => {
      const col = 2 + k;
      const letra = letraCol(col);
      const val = porFechaCarro.get(`${fecha}|${carro.empresa}|${carro.carro}`) ?? 0;
      ws.getCell(r, col).value = {
        formula: `SUMIFS(${rango("W", ultima)},${rango("F", ultima)},$A${r},${rango("C", ultima)},${letra}$3,${rango("B", ultima)},${letra}$4)`,
        result: val,
      };
      ws.getCell(r, col).numFmt = "#,##0.00";
    });
  });
  ws.getColumn(1).width = 22;
}

function hojaDiscri(wb: ExcelJS.Workbook, filas: FilaInforme[], desde: string, hasta: string, ultima: number) {
  const ws = wb.addWorksheet("TOTAL_RECAUDO_DISCRI");
  marcaRango(ws, desde, hasta);
  ws.getCell("E1").value = "Empresa";
  ws.getCell("F1").value = "(Varios elementos)";
  const headers = [
    "Etiquetas de fila",
    ...CONCEPTOS.map((c) => `Suma de ${c}`),
    "Ex clientes",
    "Suma de PAGO",
  ];
  headers.forEach((h, i) => {
    ws.getCell(3, i + 1).value = h;
    ws.getCell(3, i + 1).font = { bold: true };
  });
  const fechas = fechasDe(filas);
  const colPago = CONCEPTOS.map((_, i) => letraCol(13 + i));
  const totalesCol = new Array<number>(CONCEPTOS.length + 2).fill(0);
  const colEx = 2 + CONCEPTOS.length;
  const colTotalPago = 3 + CONCEPTOS.length;
  fechas.forEach((fecha, i) => {
    const r = 4 + i;
    const delDia = filas.filter((f) => f.fecha === fecha);
    const delDiaActivos = delDia.filter((f) => f.detalle !== "EX-CLIENTES");
    const delDiaEx = delDia.filter((f) => f.detalle === "EX-CLIENTES");
    ws.getCell(r, 1).value = fechaCelda(fecha);
    ws.getCell(r, 1).numFmt = "yyyy-mm-dd";
    colPago.forEach((col, k) => {
      const concepto = CONCEPTOS[k]!;
      const val = r2(delDiaActivos.reduce((s, f) => s + f.pagos[concepto], 0));
      totalesCol[k] += val;
      ws.getCell(r, 2 + k).value = {
        formula: `SUMIFS(${rango(col, ultima)},${rango("F", ultima)},A${r},${rango("J", ultima)},"<>EX-CLIENTES")`,
        result: val,
      };
      ws.getCell(r, 2 + k).numFmt = "#,##0.00";
    });
    const valEx = r2(delDiaEx.reduce((s, f) => s + pagoDe(f), 0));
    totalesCol[CONCEPTOS.length] += valEx;
    ws.getCell(r, colEx).value = {
      formula: `SUMIFS(${rango("I", ultima)},${rango("F", ultima)},A${r},${rango("J", ultima)},"EX-CLIENTES")`,
      result: valEx,
    };
    ws.getCell(r, colEx).numFmt = "#,##0.00";

    const valPago = r2(delDia.reduce((s, f) => s + pagoDe(f), 0));
    totalesCol[CONCEPTOS.length + 1] += valPago;
    ws.getCell(r, colTotalPago).value = {
      formula: `SUMIF(${rango("F", ultima)},A${r},${rango("I", ultima)})`,
      result: valPago,
    };
    ws.getCell(r, colTotalPago).numFmt = "#,##0.00";
  });
  const total = 4 + fechas.length;
  ws.getCell(total, 1).value = "Total general";
  ws.getCell(total, 1).font = { bold: true };
  for (let c = 2; c <= colTotalPago; c++) {
    const col = letraCol(c);
    ws.getCell(total, c).value = fechas.length
      ? { formula: `SUM(${col}4:${col}${total - 1})`, result: r2(totalesCol[c - 2]!) }
      : 0;
    ws.getCell(total, c).numFmt = "#,##0.00";
    ws.getCell(total, c).font = { bold: true };
  }
}

function hojaIngresos(wb: ExcelJS.Workbook, filas: FilaInforme[]) {
  const ws = wb.addWorksheet("INGRESOS");
  ws.addRow(["Fecha", "Empresa", "Concepto", "Valor"]);
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const ingresos = filas.filter((f) => f.ingresoConcepto && (f.ingresoMonto ?? 0) > 0.009);
  ingresos.forEach((fila, i) => {
    const r = i + 2;
    ws.getCell(r, 1).value = fechaCelda(fila.fecha);
    ws.getCell(r, 1).numFmt = "yyyy-mm-dd";
    ws.getCell(r, 2).value = fila.empresa;
    ws.getCell(r, 3).value = fila.ingresoConcepto;
    ws.getCell(r, 4).value = monto(fila.ingresoMonto ?? 0);
    ws.getCell(r, 4).numFmt = "#,##0.00";
  });
  ws.autoFilter = { from: "A1", to: "D1" };
  ws.getColumn(1).width = 16;
  ws.getColumn(2).width = 16;
  ws.getColumn(3).width = 28;
  ws.getColumn(4).width = 14;
}
