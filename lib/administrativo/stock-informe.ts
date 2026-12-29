import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  etiquetaRubro,
  etiquetaSedeInventario,
  RUBROS_INVENTARIO,
  type RubroInventario,
  type SedeInventario,
} from "./inventario";

export type FilaStockInforme = {
  codigo: string;
  descripcion: string;
  rubro: string;
  proveedor: string;
  precio: number | null;
  cantidad: number;
  valor: number | null;
};

const NEGRO = rgb(0.04, 0.04, 0.04);
const GRIS = rgb(0.42, 0.45, 0.5);
const LINEA = rgb(0.9, 0.91, 0.92);
const HOJA: [number, number] = [841.89, 595.28];

export function filasStockDisponible(
  filas: FilaStockInforme[],
  opts?: { rubro?: string | null; q?: string | null },
): FilaStockInforme[] {
  const rubro = String(opts?.rubro ?? "").trim();
  const q = String(opts?.q ?? "").trim().toLowerCase();
  const ordenRubro = new Map(RUBROS_INVENTARIO.map((r, i) => [r.id, i]));
  return filas
    .filter((f) => f.cantidad > 0.0005)
    .filter((f) => !rubro || rubro === "todos" || f.rubro === rubro)
    .filter((f) => {
      if (!q) return true;
      return (
        f.codigo.toLowerCase().includes(q) ||
        f.descripcion.toLowerCase().includes(q) ||
        f.proveedor.toLowerCase().includes(q) ||
        etiquetaRubro(f.rubro).toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const ra = ordenRubro.get(a.rubro as RubroInventario) ?? 99;
      const rb = ordenRubro.get(b.rubro as RubroInventario) ?? 99;
      if (ra !== rb) return ra - rb;
      return a.codigo.localeCompare(b.codigo, "es");
    });
}

export function resumenStock(filas: FilaStockInforme[]) {
  const porRubro = new Map<string, { items: number; unidades: number; valor: number }>();
  let unidades = 0;
  let valor = 0;
  for (const f of filas) {
    unidades += f.cantidad;
    if (f.valor != null) valor += f.valor;
    const cur = porRubro.get(f.rubro) ?? { items: 0, unidades: 0, valor: 0 };
    cur.items += 1;
    cur.unidades += f.cantidad;
    cur.valor += f.valor ?? 0;
    porRubro.set(f.rubro, cur);
  }
  return {
    items: filas.length,
    unidades: Math.round(unidades * 1000) / 1000,
    valor: Math.round(valor * 100) / 100,
    porRubro,
  };
}

function dinero(n: number | null): string {
  if (n == null) return "-";
  return n.toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function cantidadTxt(n: number): string {
  return n.toLocaleString("es-PA", { maximumFractionDigits: 3 });
}

function limpio(s: string): string {
  return s.replace(/[^\u0000-\u00ff]/g, "").replace(/\s+/g, " ").trim();
}

function cortar(font: PDFFont, texto: string, size: number, max: number): string {
  let t = limpio(texto);
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > max) t = t.slice(0, -1);
  return t;
}

export async function excelStockDisponible(opts: {
  sede: SedeInventario;
  fecha: string;
  filas: FilaStockInforme[];
}): Promise<Buffer> {
  const sede = etiquetaSedeInventario(opts.sede);
  const resumen = resumenStock(opts.filas);
  const wb = new ExcelJS.Workbook();
  wb.creator = "AutoLujo";

  const wsRes = wb.addWorksheet("Resumen");
  wsRes.addRow(["Stock disponible", sede]);
  wsRes.addRow(["Fecha", opts.fecha]);
  wsRes.addRow(["Piezas con stock", resumen.items]);
  wsRes.addRow(["Unidades", resumen.unidades]);
  wsRes.addRow(["Valor USD", resumen.valor]);
  wsRes.getRow(1).font = { bold: true };
  wsRes.getRow(5).getCell(2).numFmt = "#,##0.00";
  wsRes.addRow([]);
  wsRes.addRow(["Rubro", "Piezas", "Unidades", "Valor USD"]);
  wsRes.getRow(7).font = { bold: true };
  const rubros = [
    ...RUBROS_INVENTARIO.map((r) => r.id),
    ...[...resumen.porRubro.keys()].filter((r) => !RUBROS_INVENTARIO.some((x) => x.id === r)),
  ];
  for (const rubro of rubros) {
    const r = resumen.porRubro.get(rubro);
    if (!r) continue;
    const row = wsRes.addRow([etiquetaRubro(rubro), r.items, r.unidades, Math.round(r.valor * 100) / 100]);
    row.getCell(4).numFmt = "#,##0.00";
  }
  wsRes.getColumn(1).width = 22;
  wsRes.getColumn(2).width = 16;
  wsRes.getColumn(3).width = 14;
  wsRes.getColumn(4).width = 14;

  const agregarHoja = (nombre: string, filas: FilaStockInforme[]) => {
    const ws = wb.addWorksheet(nombre);
    ws.addRow(["Código", "Pieza", "Rubro", "Proveedor", "Stock", "Precio unit.", "Valor USD"]);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.autoFilter = { from: "A1", to: "G1" };
    for (const f of filas) {
      const row = ws.addRow([
        f.codigo,
        f.descripcion,
        etiquetaRubro(f.rubro),
        f.proveedor,
        f.cantidad,
        f.precio,
        f.valor,
      ]);
      row.getCell(6).numFmt = "#,##0.00";
      row.getCell(7).numFmt = "#,##0.00";
    }
    const tot = resumenStock(filas);
    const total = ws.addRow(["TOTAL", `${filas.length} piezas`, "", "", tot.unidades, null, tot.valor]);
    total.font = { bold: true };
    total.getCell(7).numFmt = "#,##0.00";
    ws.getColumn(1).width = 14;
    ws.getColumn(2).width = 42;
    ws.getColumn(3).width = 14;
    ws.getColumn(4).width = 22;
    ws.getColumn(5).width = 12;
    ws.getColumn(6).width = 14;
    ws.getColumn(7).width = 14;
  };

  agregarHoja("Stock", opts.filas);
  for (const rubro of rubros) {
    const filas = opts.filas.filter((f) => f.rubro === rubro);
    if (filas.length) agregarHoja(etiquetaRubro(rubro), filas);
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

function encabezadoPdf(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  sede: string,
  fecha: string,
) {
  page.drawText("AutoLujo", { x: 36, y: 556, size: 11, font: bold, color: NEGRO });
  page.drawText("Stock disponible", { x: 36, y: 536, size: 16, font: bold, color: NEGRO });
  page.drawText(limpio(`${sede}  ·  ${fecha}`), { x: 36, y: 518, size: 10, font, color: GRIS });
}

function columnas(page: PDFPage, font: PDFFont, y: number) {
  const cols = [
    [36, "Código"],
    [110, "Pieza"],
    [430, "Rubro"],
    [520, "Stock"],
    [590, "Precio"],
    [680, "Valor USD"],
  ] as const;
  for (const [x, label] of cols) {
    page.drawText(label, { x, y, size: 8, font, color: GRIS });
  }
  page.drawLine({ start: { x: 36, y: y - 6 }, end: { x: 806, y: y - 6 }, thickness: 0.6, color: LINEA });
}

export async function pdfStockDisponible(opts: {
  sede: SedeInventario;
  fecha: string;
  filas: FilaStockInforme[];
}): Promise<Uint8Array> {
  const sede = etiquetaSedeInventario(opts.sede);
  const resumen = resumenStock(opts.filas);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page = doc.addPage(HOJA);
  encabezadoPdf(page, font, bold, sede, opts.fecha);
  page.drawText(
    limpio(`${resumen.items} piezas  ·  ${cantidadTxt(resumen.unidades)} unidades  ·  USD ${dinero(resumen.valor)}`),
    { x: 36, y: 500, size: 10, font, color: NEGRO },
  );
  let y = 478;
  columnas(page, bold, y);
  y -= 22;

  const nuevaPagina = () => {
    page = doc.addPage(HOJA);
    encabezadoPdf(page, font, bold, sede, opts.fecha);
    y = 500;
    columnas(page, bold, y);
    y -= 22;
  };

  let rubroActual = "";
  for (const f of opts.filas) {
    if (y < 48) nuevaPagina();
    if (f.rubro !== rubroActual) {
      if (y < 68) nuevaPagina();
      rubroActual = f.rubro;
      page.drawText(limpio(etiquetaRubro(f.rubro)), { x: 36, y, size: 10, font: bold, color: NEGRO });
      y -= 16;
    }
    page.drawText(cortar(font, f.codigo, 8, 68), { x: 36, y, size: 8, font, color: NEGRO });
    page.drawText(cortar(font, f.descripcion, 8, 310), { x: 110, y, size: 8, font, color: NEGRO });
    page.drawText(cortar(font, etiquetaRubro(f.rubro), 8, 80), { x: 430, y, size: 8, font, color: NEGRO });
    page.drawText(cantidadTxt(f.cantidad), { x: 520, y, size: 8, font, color: NEGRO });
    page.drawText(dinero(f.precio), { x: 590, y, size: 8, font, color: NEGRO });
    page.drawText(dinero(f.valor), { x: 680, y, size: 8, font, color: NEGRO });
    y -= 14;
  }

  if (opts.filas.length === 0) {
    page.drawText("No hay stock disponible con estos filtros.", {
      x: 36,
      y,
      size: 10,
      font,
      color: GRIS,
    });
  }

  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    p.drawText(`${i + 1} / ${paginas.length}`, { x: 760, y: 24, size: 8, font, color: GRIS });
  });

  return doc.save();
}
