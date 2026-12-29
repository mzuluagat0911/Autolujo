import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import {
  excelStockDisponible,
  filasStockDisponible,
  pdfStockDisponible,
  resumenStock,
  type FilaStockInforme,
} from "../lib/administrativo/stock-informe.ts";

const base: FilaStockInforme[] = [
  {
    codigo: "000010",
    descripcion: "Farol delantero",
    rubro: "chapisteria",
    proveedor: "Asia",
    precio: 25,
    cantidad: 2,
    valor: 50,
  },
  {
    codigo: "000006",
    descripcion: "Aceite 10W30",
    rubro: "mecanica",
    proveedor: "",
    precio: 18.5,
    cantidad: 3.75,
    valor: 69.38,
  },
  {
    codigo: "000099",
    descripcion: "Pieza agotada",
    rubro: "mecanica",
    proveedor: "",
    precio: 10,
    cantidad: 0,
    valor: 0,
  },
];

const disponibles = filasStockDisponible(base);
assert.equal(disponibles.length, 2);
assert.equal(disponibles[0].rubro, "chapisteria");
assert.equal(disponibles[1].codigo, "000006");

const soloMecanica = filasStockDisponible(base, { rubro: "mecanica" });
assert.equal(soloMecanica.length, 1);
assert.equal(soloMecanica[0].descripcion, "Aceite 10W30");

const busqueda = filasStockDisponible(base, { q: "farol" });
assert.equal(busqueda.length, 1);

const resumen = resumenStock(disponibles);
assert.equal(resumen.items, 2);
assert.equal(resumen.unidades, 5.75);
assert.equal(resumen.valor, 119.38);

const xlsx = await excelStockDisponible({
  sede: "juan_diaz",
  fecha: "2026-12-29",
  filas: disponibles,
});
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
assert.ok(wb.getWorksheet("Resumen"));
assert.ok(wb.getWorksheet("Stock"));
assert.ok(wb.getWorksheet("Chapistería"));
assert.ok(wb.getWorksheet("Mecánica"));
assert.equal(wb.getWorksheet("Stock")?.getRow(2).getCell(2).value, "Farol delantero");

const pdf = await pdfStockDisponible({
  sede: "juan_diaz",
  fecha: "2026-12-29",
  filas: disponibles,
});
assert.equal(Buffer.from(pdf.subarray(0, 4)).toString(), "%PDF");
const doc = await PDFDocument.load(pdf);
assert.equal(doc.getPageCount(), 1);

console.log("stock-informe: OK");
