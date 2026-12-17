import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  aplicarDetalleExtracto,
  alDiaEnExtracto,
  conceptoDeAsignacion,
  conceptoDeCargo,
  detalleDesdeExtracto,
  detalleDesdeSaldoCierre,
  sacarAlDiaDeNoPagos,
  detalleInforme,
  deudaDeCarro,
  fechaInformeCartera,
  ventanaPagosInforme,
  filasDelInforme,
  metaDelInforme,
  montosVacios,
  pagoDe,
  partirPago,
  totalDeudaDe,
  tramosDeEventos,
  unirIngresos,
  filasDeIngresos,
  type CargoInforme,
  type CarroInforme,
  type FilaInforme,
  type PagoInforme,
} from "../lib/cartera/informe-mes.ts";
import { libroInforme } from "../lib/cartera/informe-xlsx.ts";

const carro: CarroInforme = {
  id: "c1",
  numero: "166",
  empresa: "KW",
  conductor: "KEVIN",
  desdeContrato: "2026-09-01",
};

const cargos: CargoInforme[] = [
  { contratoId: "c1", fecha: "2026-09-30", tipo: "renta", concepto: "Cuota diaria", codigo: null, monto: 100 },
  { contratoId: "c1", fecha: "2026-10-01", tipo: "renta", concepto: "Cuota diaria", codigo: null, monto: 30 },
  { contratoId: "c1", fecha: "2026-10-01", tipo: "afiliacion", concepto: "Abono inicial", codigo: "AFILIACION", monto: 50 },
];
const pagos: PagoInforme[] = [
  {
    contratoId: "c1",
    fecha: "2026-09-20",
    pagadoAt: "2026-09-20T20:15:00.000Z",
    monto: 40,
    metodo: "transferencia",
    notas: null,
    rubro: null,
    asignaciones: [{ tipo: "cuenta_diaria", aplicado: 40 }],
  },
  {
    contratoId: "c1",
    fecha: "2026-10-01",
    pagadoAt: "2026-10-01T19:30:00.000Z",
    monto: 80,
    metodo: "efectivo",
    notas: null,
    rubro: null,
    asignaciones: [
      { tipo: "cuenta_diaria", aplicado: 30 },
      { tipo: "abono", aplicado: 50 },
    ],
  },
];

assert.equal(conceptoDeAsignacion("acuerdo", "Extensión · Piratería"), "Otras");
assert.equal(conceptoDeAsignacion("acuerdo", "Extensión · Área geográfica"), "Otras");
assert.equal(conceptoDeAsignacion("acuerdo", "Extensión · Seguro menor de edad"), "Seguro menor de edad");
assert.equal(conceptoDeAsignacion("acuerdo", "choque"), "Acuerdo de pago reparaciones");
assert.equal(conceptoDeCargo("acuerdo", "Extensión · Piratería", null), "Otras");
assert.equal(conceptoDeCargo("acuerdo", "Acuerdo de pago", null), "Acuerdo de pago reparaciones");

const parte = partirPago(pagos[1]);
assert.equal(parte.efect, 80);
assert.equal(parte.general, 0);
assert.equal(parte.pagos.Cuota, 30);
assert.equal(parte.pagos["Abono inicial financiado"], 50);

const filas = filasDelInforme([carro], cargos, pagos, "2026-10-01", "2026-10-02");
assert.equal(filas.length, 2);
const dia1 = filas[0];
assert.equal(dia1.fecha, "2026-10-01");
assert.deepEqual(dia1.fechasReales, ["2026-10-01 14:30"]);
assert.equal(dia1.letra, 30);
assert.equal(dia1.deudas.Cuota, 60);
assert.equal(dia1.deudas["Abono inicial financiado"], 50);
assert.equal(pagoDe(dia1), 80);
assert.equal(totalDeudaDe(dia1), 60);
const deuda = deudaDeCarro(filas, "KW", "166");
assert.equal(deuda.Cuota, 60);
assert.equal(deuda["Abono inicial financiado"], 0);
assert.equal(deuda.total, 60);

const soloDia = filasDelInforme([carro], cargos, pagos, "2026-10-02", "2026-10-02");
assert.equal(soloDia.length, 1);
assert.equal(soloDia[0].fecha, "2026-10-02");
assert.equal(soloDia[0].deudas.Cuota, 60);
assert.equal(soloDia[0].deudas["Abono inicial financiado"], 0);

const meta = metaDelInforme("2026-10-01", "2026-10-02", null, null, 1);
assert.equal(meta.meta, null);
assert.equal(meta.mes, "2026-10-01");
assert.match(meta.nota, /Sin meta/);

const buf = await libroInforme(filas, meta, "2026-10-01", "2026-10-02");
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(buf as never);
assert.deepEqual(wb.worksheets.map((w) => w.name), [
  "INFORME_2025",
  "META",
  "EXTRACTO_CARRO",
  "CALCULO_EXTRACTO",
  "TOTAL_RECAUDO",
  "TOTAL_PAGO_RECAUDO",
  "TOTAL_DEUDA",
  "TOTAL_RECAUDO_DISCRI",
  "INGRESOS",
]);
const base = wb.getWorksheet("INFORME_2025")!;
assert.equal(base.getCell("F1").value, "Fecha informe");
assert.equal(base.getCell("G1").value, "Fecha y hora real");
assert.equal(base.getCell("G2").value, "2026-10-01 14:30");
assert.equal(base.getCell("I2").formula, "SUM(K2:L2)");
assert.equal(base.getCell("W2").formula, "SUM(X2:AG2)-(SUM(M2:V2))+H2");
assert.equal(base.getCell("AI1").value, "Concepto ingreso");
assert.equal(base.getCell("AJ1").value, "Valor ingreso");
const conIngreso = unirIngresos(
  filas,
  filasDeIngresos([{ fecha: "2026-10-01", empresa: "KOWUA", concepto: "Intereses bancos", monto: 12.5 }]),
);
const bufIngreso = await libroInforme(conIngreso, meta, "2026-10-01", "2026-10-02");
const wbIngreso = new ExcelJS.Workbook();
await wbIngreso.xlsx.load(bufIngreso as never);
const baseIngreso = wbIngreso.getWorksheet("INFORME_2025")!;
const filaIngreso = baseIngreso.getColumn(35).values.findIndex((v) => v === "Intereses bancos");
assert.ok(filaIngreso > 1);
assert.equal(baseIngreso.getCell(filaIngreso, 36).value, 12.5);
assert.equal(baseIngreso.getCell(filaIngreso, 10).value, "Intereses bancos");
assert.equal(pagoDe(conIngreso.find((f) => f.ingresoConcepto)!), 0);
const hojaIngresos = wbIngreso.getWorksheet("INGRESOS")!;
assert.equal(hojaIngresos.getCell("C2").value, "Intereses bancos");
assert.equal(hojaIngresos.getCell("D2").value, 12.5);
const extracto = wb.getWorksheet("EXTRACTO_CARRO")!;
assert.equal(extracto.getCell("A2").value, 166);
assert.equal(extracto.getCell("B2").value, "KW");
assert.match(String(extracto.getCell("D2").formula), /SUMIFS/);
const metaHoja = wb.getWorksheet("META")!;
assert.equal(metaHoja.getCell("C2").value, null);
assert.match(String(metaHoja.getCell("E2").formula), /SUMIFS/);

assert.equal(fechaInformeCartera("2026-10-23T16:59:00.000Z", "2026-10-23"), "2026-10-22");
assert.equal(fechaInformeCartera("2026-10-23T17:00:00.000Z", "2026-10-23"), "2026-10-23");

// Informe del 15: pagos desde el 15 a las 12:00 hasta el 16 a las 11:59.
const ventana15 = ventanaPagosInforme("2026-12-15", "2026-12-15");
assert.equal(ventana15.desde.toISOString(), "2026-12-15T17:00:00.000Z");
assert.equal(ventana15.hasta.toISOString(), "2026-12-16T17:00:00.000Z");
const g20: CarroInforme = {
  id: "g20",
  numero: "G20",
  empresa: "GOLD",
  conductor: "ALI",
  desdeContrato: "2026-12-01",
};
const pagoSeisQuince: PagoInforme = {
  contratoId: "g20",
  fecha: fechaInformeCartera("2026-12-15T23:15:03.575Z", "2026-12-15", "GOLD"),
  pagadoAt: "2026-12-15T23:15:03.575Z",
  monto: 33,
  metodo: "transferencia",
  notas: null,
  rubro: null,
  asignaciones: [{ tipo: "cuenta_diaria", aplicado: 33 }],
};
assert.equal(pagoSeisQuince.fecha, "2026-12-15");
const filaG20 = filasDelInforme(
  [g20],
  [{ contratoId: "g20", fecha: "2026-12-15", tipo: "renta", concepto: "Cuota diaria", codigo: null, monto: 33 }],
  [pagoSeisQuince],
  "2026-12-15",
  "2026-12-15",
);
assert.equal(filaG20[0].general, 33);
assert.equal(filaG20[0].detalle, "AL DIA");
const sinPago = filasDelInforme(
  [g20],
  [{ contratoId: "g20", fecha: "2026-12-15", tipo: "renta", concepto: "Cuota diaria", codigo: null, monto: 33 }],
  [],
  "2026-12-15",
  "2026-12-15",
);
assert.equal(sinPago[0].detalle, "NO PAGO");
assert.equal(fechaInformeCartera("2026-10-22T20:00:00.000Z", "2026-10-22"), "2026-10-22");
assert.equal(fechaInformeCartera(null, "2026-10-23"), "2026-10-23");

const pagoManana: PagoInforme = {
  contratoId: "c1",
  fecha: "2026-10-01",
  pagadoAt: "2026-10-02T15:32:00.000Z",
  monto: 10,
  metodo: "efectivo",
  notas: null,
  rubro: null,
  asignaciones: [{ tipo: "cuenta_diaria", aplicado: 10 }],
};
const corte = filasDelInforme([carro], [], [pagoManana], "2026-10-01", "2026-10-02");
assert.deepEqual(corte.find((f) => f.fecha === "2026-10-01")?.fechasReales, ["2026-10-02 10:32"]);
assert.deepEqual(corte.find((f) => f.fecha === "2026-10-02")?.fechasReales, []);

// Pagó a las 6:59 del 15. El corte lo deja en el 14: el 15 no tiene pago y sigue NO PAGO.
const pagoAntesMediodia: PagoInforme = {
  contratoId: "c56",
  fecha: "2026-12-14",
  pagadoAt: "2026-12-15T11:59:00.000Z",
  monto: 30,
  metodo: "yappy",
  notas: null,
  rubro: null,
  asignaciones: [{ tipo: "saldo_anterior", aplicado: 30 }],
};
const carroManana: CarroInforme = {
  id: "c56",
  numero: "56",
  empresa: "AUTOLUJO",
  conductor: "ALEXIS",
  desdeContrato: "2026-12-01",
};
const deudaPrevia: CargoInforme = {
  contratoId: "c56",
  fecha: "2026-12-01",
  tipo: "renta",
  concepto: "Cuota diaria",
  codigo: null,
  monto: 30,
};
const letraQuince: CargoInforme = {
  contratoId: "c56",
  fecha: "2026-12-15",
  tipo: "renta",
  concepto: "Cuota diaria",
  codigo: null,
  monto: 30,
};
const filaQuince = filasDelInforme(
  [carroManana],
  [deudaPrevia, letraQuince],
  [pagoAntesMediodia],
  "2026-12-15",
  "2026-12-15",
);
assert.equal(filaQuince.length, 1);
assert.equal(filaQuince[0].general + filaQuince[0].efect, 0);
assert.equal(filaQuince[0].detalle, "NO PAGO");

const adelantado: CarroInforme = {
  id: "c2",
  numero: "69",
  empresa: "AUTOLUJO",
  conductor: "ANA",
  desdeContrato: "2026-10-01",
};
const letrasAdelanto: CargoInforme[] = [1, 2, 3, 4].map((d) => ({
  contratoId: "c2",
  fecha: `2026-10-0${d}`,
  tipo: "renta",
  concepto: "Cuota diaria",
  codigo: null,
  monto: 30,
}));
const pagoAdelanto: PagoInforme = {
  contratoId: "c2",
  fecha: "2026-10-01",
  pagadoAt: "2026-10-01T18:00:00.000Z",
  monto: 90,
  metodo: "transferencia",
  notas: "lectura ia del comprobante",
  rubro: null,
  asignaciones: [{ tipo: "cuenta_diaria", aplicado: 90 }],
};
const diasAdelanto = filasDelInforme([adelantado], letrasAdelanto, [pagoAdelanto], "2026-10-01", "2026-10-04");
// $90 el día 1: crédito, crédito, cero, debe.
assert.deepEqual(diasAdelanto.map((f) => f.detalle), ["ADELANTADO", "ADELANTADO", "AL DIA", "NO PAGO"]);

// $75: un día completo por delante, luego un saldo menor a una letra (al día), después debe.
const pagoParcial: PagoInforme = {
  ...pagoAdelanto,
  monto: 75,
  asignaciones: [{ tipo: "cuenta_diaria", aplicado: 75 }],
};
const diasParcial = filasDelInforme([adelantado], letrasAdelanto, [pagoParcial], "2026-10-01", "2026-10-04");
assert.deepEqual(diasParcial.map((f) => f.detalle), ["ADELANTADO", "AL DIA", "NO PAGO", "NO PAGO"]);

// Adelantado es al menos una letra. Un centavo a favor, con nada que cobrar, es al día.
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 0, -0.01), "AL DIA");
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 0, -30), "ADELANTADO");
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 0, 0), "AL DIA");
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 0, 30), "NO PAGO");
// Debe y ese día pagó: celda vacía.
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 10, 20), "");
// Domingo pendiente y no pagó: NO PAGO. Si pagó y el domingo sigue: vacío.
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 0, 0, null, null, 0, 10), "NO PAGO");
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 0, 0, null, null, 30, 10), "");

// Abono a mantenimiento ese día: debe y pagó, celda vacía.
assert.equal(detalleInforme(adelantado, "2026-10-02", 30, 0, 30, null, null, 20), "");

// Letra sin pagar: NO PAGO. Pagó la letra y el domingo de ese jueves es el próximo: AL DIA.
// Pagó letra y domingo: AL DIA.
const domingoCargo: CargoInforme = {
  contratoId: "c2",
  fecha: "2026-10-01",
  tipo: "domingo",
  concepto: "Domingo",
  codigo: "DOMINGO",
  monto: 10,
};
const sinPagarDomingo = filasDelInforme(
  [adelantado],
  [letrasAdelanto[0], domingoCargo],
  [],
  "2026-10-01",
  "2026-10-01",
);
assert.equal(sinPagarDomingo[0].detalle, "NO PAGO");
const pagoSoloLetra: PagoInforme = {
  ...pagoAdelanto,
  monto: 30,
  asignaciones: [{ tipo: "cuenta_diaria", aplicado: 30 }],
};
const pagoYDomingo = filasDelInforme(
  [adelantado],
  [letrasAdelanto[0], domingoCargo],
  [pagoSoloLetra],
  "2026-10-01",
  "2026-10-01",
);
assert.equal(pagoYDomingo[0].detalle, "AL DIA");
const pagoTodo: PagoInforme = {
  ...pagoAdelanto,
  monto: 40,
  asignaciones: [
    { tipo: "cuenta_diaria", aplicado: 30 },
    { tipo: "domingo", aplicado: 10 },
  ],
};
const alDiaConDomingo = filasDelInforme(
  [adelantado],
  [letrasAdelanto[0], domingoCargo],
  [pagoTodo],
  "2026-10-01",
  "2026-10-01",
);
assert.equal(alDiaConDomingo[0].detalle, "AL DIA");

// Balde de 3 domingos. El del domingo ya se pagó: lo que queda es el próximo, no atraso.
const conDomingos: CarroInforme = { ...adelantado, id: "cdom", cuotaDomingo: 30 };
const baldeDomingos: CargoInforme = {
  contratoId: "cdom",
  fecha: "2026-12-01",
  tipo: "otras",
  concepto: "Domingos (3 × $30)",
  codigo: "DOMINGOS",
  monto: 90,
};
const pagoTajada: PagoInforme = {
  contratoId: "cdom",
  fecha: "2026-12-13",
  pagadoAt: "2026-12-13T22:32:00.000Z",
  monto: 30,
  metodo: "transferencia",
  notas: null,
  rubro: null,
  asignaciones: [{ tipo: "domingo", aplicado: 30 }],
};
const proximo = filasDelInforme([conDomingos], [baldeDomingos], [pagoTajada], "2026-12-15", "2026-12-15");
assert.equal(proximo[0].detalle, "AL DIA");

// La tajada del domingo pasado sigue abierta: eso sí es atraso.
const domingoVencido = filasDelInforme(
  [conDomingos],
  [{ ...baldeDomingos, monto: 30, fecha: "2026-12-13" }],
  [],
  "2026-12-15",
  "2026-12-15",
);
assert.equal(domingoVencido[0].detalle, "NO PAGO");

// El saldo inicial a favor no se pierde. 97 de letra contra 326 a favor es adelantado.
const conInicial: CarroInforme = { ...adelantado, id: "cini", saldoInicial: -326 };
const letras93: CargoInforme[] = [1, 2, 3].map((d) => ({
  contratoId: "cini",
  fecha: `2026-12-1${d}`,
  tipo: "renta",
  concepto: "Cuota diaria",
  codigo: null,
  monto: 33,
}));
const adelantadoReal = filasDelInforme([conInicial], letras93, [], "2026-12-15", "2026-12-15");
assert.equal(adelantadoReal[0].detalle, "ADELANTADO");

// Crédito de letra que deja la cuenta en cero tapa el ajuste. El mantenimiento no.
const cubierto: CarroInforme = { ...adelantado, id: "ccub", saldoInicial: -20 };
const ajuste: CargoInforme = {
  contratoId: "ccub",
  fecha: "2026-11-17",
  tipo: "acuerdo",
  concepto: "Ajuste cuenta 17 nov",
  codigo: null,
  monto: 20,
};
const letraCubierta: CargoInforme = {
  contratoId: "ccub",
  fecha: "2026-12-15",
  tipo: "renta",
  concepto: "Cuota diaria",
  codigo: null,
  monto: 30,
};
const pagoLetraCubierta: PagoInforme = {
  contratoId: "ccub",
  fecha: "2026-12-15",
  pagadoAt: "2026-12-15T18:00:00.000Z",
  monto: 30,
  metodo: "transferencia",
  notas: null,
  rubro: null,
  asignaciones: [{ tipo: "cuenta_diaria", aplicado: 30 }],
};
assert.equal(
  filasDelInforme([cubierto], [ajuste, letraCubierta], [pagoLetraCubierta], "2026-12-15", "2026-12-15")[0].detalle,
  "AL DIA",
);

const conMant: CarroInforme = { ...adelantado, id: "cmant", saldoInicial: -133 };
const mant: CargoInforme = {
  contratoId: "cmant",
  fecha: "2026-11-13",
  tipo: "otras",
  concepto: "Mantenimiento",
  codigo: "124",
  monto: 41.88,
};
assert.equal(filasDelInforme([conMant], [mant], [], "2026-12-15", "2026-12-15")[0].detalle, "NO PAGO");

const enTaller: CarroInforme = {
  ...adelantado,
  id: "c3",
  estadoVehiculo: "chapisteria",
  tramos: tramosDeEventos(
    [{ fecha: "2026-10-02", detalle: "pausa-productiva:chapisteria", created_at: "2026-10-02T12:00:00Z" }],
    "chapisteria",
    "c3",
  ),
};
const diasTaller = filasDelInforme(
  [enTaller],
  letrasAdelanto.map((c) => ({ ...c, contratoId: "c3" })),
  [{ ...pagoAdelanto, contratoId: "c3" }],
  "2026-10-01",
  "2026-10-04",
);
assert.deepEqual(diasTaller.map((f) => f.detalle), ["ADELANTADO", "CHAPISTERIA", "CHAPISTERIA", "CHAPISTERIA"]);

const improductivo: CarroInforme = {
  ...adelantado,
  id: "c3b",
  estadoVehiculo: "improductivo",
  tramos: tramosDeEventos(
    [{ fecha: "2026-10-02", detalle: "inactivo:2026-10-02", created_at: "2026-10-02T12:00:00Z" }],
    "improductivo",
    "c3b",
  ),
};
const diasImpro = filasDelInforme(
  [improductivo],
  letrasAdelanto.map((c) => ({ ...c, contratoId: "c3b" })),
  [],
  "2026-10-01",
  "2026-10-04",
);
assert.deepEqual(diasImpro.map((f) => f.detalle), ["NO PAGO", "IMPRODUCTIVO", "IMPRODUCTIVO", "IMPRODUCTIVO"]);

const porEntregar: CarroInforme = {
  id: "c4",
  numero: "56",
  empresa: "AUTOLUJO",
  conductor: "LUIS",
  desdeContrato: "2026-10-01",
  estadoVehiculo: "por_entregar",
  tramos: tramosDeEventos([], "por_entregar", "c4"),
};
const diasEntrega = filasDelInforme(
  [porEntregar],
  [{ contratoId: "c4", fecha: "2026-10-01", tipo: "renta", concepto: "Cuota diaria", codigo: null, monto: 25 }],
  [],
  "2026-10-01",
  "2026-10-02",
);
assert.deepEqual(diasEntrega.map((f) => f.detalle), ["X ENTREGAR", "X ENTREGAR"]);

// Pago de alta antes del mediodía: cae en el día anterior al inicio del contrato
// por el corte de banco (12:00 Panamá), y debe aparecer en el informe de ese día.
const carroNuevo: CarroInforme = {
  id: "c5",
  numero: "G48",
  empresa: "GOLD",
  conductor: "HENRY",
  desdeContrato: "2026-12-04",
  estadoVehiculo: "activo",
};
const pagoAltaAntesMediodia: PagoInforme = {
  contratoId: "c5",
  fecha: fechaInformeCartera("2026-12-04T16:10:00Z", "2026-12-04"), // 11:10 Panamá -> 2026-12-03
  pagadoAt: "2026-12-04T16:10:00Z",
  monto: 700,
  metodo: "efectivo",
  notas: null,
  rubro: null,
  asignaciones: [
    { tipo: "abono", aplicado: 300 },
    { tipo: "panapass", aplicado: 20 },
    { tipo: "prepago_letra", aplicado: 180 },
    { tipo: "otros", aplicado: 200 },
  ],
};
assert.equal(pagoAltaAntesMediodia.fecha, "2026-12-03");
const soloDia3 = filasDelInforme([carroNuevo], [], [pagoAltaAntesMediodia], "2026-12-03", "2026-12-03");
assert.equal(soloDia3.length, 1);
assert.equal(soloDia3[0].fecha, "2026-12-03");
assert.equal(pagoDe(soloDia3[0]), 700);
assert.equal(soloDia3[0].efect, 700);
const rango3a4 = filasDelInforme([carroNuevo], [], [pagoAltaAntesMediodia], "2026-12-03", "2026-12-04");
assert.deepEqual(rango3a4.map((f) => f.fecha), ["2026-12-03", "2026-12-04"]);
assert.equal(pagoDe(rango3a4[0]), 700);
assert.equal(pagoDe(rango3a4[1]), 0);

// Cierre de mes extendido por empresa (noviembre 2026 -> corte 2026-12-01).
const cierresNov = [
  {
    mes: "2026-11-01",
    fechaCorte: "2026-12-01",
    horaAutolujo: "18:09",
    horaKowua: "18:02",
    horaGold: "18:05",
    nota: null,
    updatedAt: null,
  },
];
// 18:05 Panamá = 23:05 UTC; 18:06 Panamá = 23:06 UTC
assert.equal(fechaInformeCartera("2026-12-01T23:05:00Z", "2026-12-01", "GOLD", cierresNov), "2026-11-30");
assert.equal(fechaInformeCartera("2026-12-01T23:06:00Z", "2026-12-01", "GOLD", cierresNov), "2026-12-01");
assert.equal(fechaInformeCartera("2026-12-01T23:02:00Z", "2026-12-01", "KOWUA", cierresNov), "2026-11-30");
assert.equal(fechaInformeCartera("2026-12-01T23:03:00Z", "2026-12-01", "KOWUA", cierresNov), "2026-12-01");
assert.equal(fechaInformeCartera("2026-12-01T23:09:00Z", "2026-12-01", "AUTOLUJO", cierresNov), "2026-11-30");
assert.equal(fechaInformeCartera("2026-12-01T23:10:00Z", "2026-12-01", "AUTOLUJO", cierresNov), "2026-12-01");

// Extracto (estado de cuenta) manda sobre el libro de cuota invertido.
const baseFila = {
  fecha: "2026-12-14",
  horasPago: [] as string[],
  fechasReales: [] as string[],
  conductor: "X",
  letra: 30,
  general: 0,
  efect: 0,
  pagos: montosVacios(),
  deudas: montosVacios(),
};
const filasExtracto: FilaInforme[] = [
  { ...baseFila, carro: "78", empresa: "AUTOLUJO", detalle: "NO PAGO" },
  { ...baseFila, carro: "130", empresa: "KW", detalle: "ADELANTADO" },
  { ...baseFila, carro: "114", empresa: "KW", detalle: "AL DIA" },
];
aplicarDetalleExtracto(
  filasExtracto,
  new Map([
    ["AUTOLUJO|78", "AL DIA"],
    ["KW|130", "NO PAGO"],
    ["KW|114", "ADELANTADO"],
  ]),
);
assert.equal(filasExtracto[0].detalle, "AL DIA");
assert.equal(filasExtracto[1].detalle, "NO PAGO");
assert.equal(filasExtracto[2].detalle, "ADELANTADO");
const abonoYDebe: FilaInforme[] = [
  { ...baseFila, carro: "20", empresa: "AUTOLUJO", detalle: "NO PAGO", general: 10 },
];
aplicarDetalleExtracto(abonoYDebe, new Map([["AUTOLUJO|20", "NO PAGO"]]));
assert.equal(abonoYDebe[0].detalle, "");

// Panel de hoy: cero → AL DIA; días por delante → ADELANTADO; debe → NO PAGO.
assert.equal(
  detalleDesdeExtracto({ diasAdelantados: 0, totalCobrarHoy: 0, cuenta: 90 }),
  "AL DIA",
);
assert.equal(
  detalleDesdeExtracto({ diasAdelantados: 2, totalCobrarHoy: 0 }),
  "ADELANTADO",
);
assert.equal(
  detalleDesdeExtracto({ diasAdelantados: 0, totalCobrarHoy: 30 }),
  "NO PAGO",
);
// Al día en el panel (letra cubierta, queda acuerdo): no es NO PAGO.
assert.equal(
  detalleDesdeExtracto({
    diasAdelantados: 0,
    totalCobrarHoy: 40,
    pagoPuntual: true,
    totalHoy: 40,
    acuerdoHoy: 40,
    faltaAcuerdo: 40,
    pendienteAnterior: 0,
    pagadoHoy: 0,
  }),
  "AL DIA",
);
// Letra pendiente: sí es NO PAGO.
assert.equal(
  detalleDesdeExtracto({
    diasAdelantados: 0,
    totalCobrarHoy: 30,
    pagoPuntual: false,
    totalHoy: 30,
    acuerdoHoy: 0,
    faltaAcuerdo: 0,
    pendienteAnterior: 30,
    pagadoHoy: 0,
  }),
  "NO PAGO",
);
assert.equal(detalleDesdeExtracto({ inactivo: true, totalCobrarHoy: 30 }), "IMPRODUCTIVO");

// Día cerrado: a favor → ADELANTADO; cero → AL DIA; debe → NO PAGO.
assert.equal(detalleDesdeSaldoCierre(-60, 30, 0), "ADELANTADO");
assert.equal(detalleDesdeSaldoCierre(-5, 30, 0), "ADELANTADO");
assert.equal(detalleDesdeSaldoCierre(0, 30, 0), "AL DIA");
assert.equal(detalleDesdeSaldoCierre(30, 30, 0), "NO PAGO");
assert.equal(detalleDesdeSaldoCierre(30, 30, 100), "AL DIA");
assert.equal(detalleDesdeSaldoCierre(60, 30, 20), "NO PAGO");

// Al día en el panel no se queda en NO PAGOS, aunque haya un abono al día siguiente.
const filaNoPago = (
  carro: string,
  fecha: string,
  detalle: string,
  general = 0,
): FilaInforme => ({
  ...baseFila,
  carro,
  empresa: "AUTOLUJO",
  fecha,
  detalle,
  general,
});
const alDiaCerrados = [
  filaNoPago("20", "2026-12-15", "NO PAGO"),
  filaNoPago("56", "2026-12-15", "NO PAGO"),
  filaNoPago("20", "2026-12-14", "NO PAGO"),
  filaNoPago("62", "2026-12-15", "NO PAGO"),
  filaNoPago("62", "2026-12-16", "NO PAGO", 30),
];
sacarAlDiaDeNoPagos(alDiaCerrados, new Set(["AUTOLUJO|20", "AUTOLUJO|62"]));
assert.equal(alDiaCerrados[0].detalle, "");
assert.equal(alDiaCerrados[1].detalle, "NO PAGO");
assert.equal(alDiaCerrados[2].detalle, "");
assert.equal(alDiaCerrados[3].detalle, "");
assert.equal(alDiaCerrados[4].detalle, "");
const yaAlDia = [filaNoPago("322", "2026-12-15", "NO PAGO")];
sacarAlDiaDeNoPagos(yaAlDia, new Set(["AUTOLUJO|322"]));
assert.equal(yaAlDia[0].detalle, "");
// En taller hoy con $0 a cobrar: el chip dice al día, no entra a NO PAGOS.
assert.equal(alDiaEnExtracto({ enTaller: true, totalCobrarHoy: 0, diasAdelantados: 0 }), true);
assert.equal(alDiaEnExtracto({ inactivo: true, totalCobrarHoy: 0 }), true);
assert.equal(alDiaEnExtracto({ enTaller: true, totalCobrarHoy: 30, diasAdelantados: 0 }), false);
assert.equal(alDiaEnExtracto({ totalCobrarHoy: 30, diasAdelantados: 2 }), true);

// Improductivo sin evento de inactivo: igual sale IMPRODUCTIVO (no NO PAGO).
const sinEventoImpro: CarroInforme = {
  id: "c109",
  numero: "109",
  empresa: "KW",
  conductor: "R",
  desdeContrato: "2026-01-01",
  estadoVehiculo: "improductivo",
  tramos: tramosDeEventos([], "improductivo", "c109"),
};
assert.equal(
  detalleInforme(sinEventoImpro, "2026-12-14", 27, 0, 27),
  "IMPRODUCTIVO",
);

console.log("Informe mensual: pestañas, pago, deuda y detalle OK");
