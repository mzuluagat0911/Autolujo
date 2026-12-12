// Carga la foto del tablero, la próxima marca de kit y la cita de revisión
// desde el Excel del informe (semana 22–28 nov 2026).

import { createClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { kmDesdeServicio } from "../lib/operaciones/km-servicio.ts";

const EXCEL = "/Users/mateozuluagatoledo/Downloads/MANTENINIENTOS KIT Y ATF AL DIA 10 DE DICIEMBRE.xlsx";
const FOTO = "2026-12-11";

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

function celda(c: ExcelJS.Cell): string | number | null {
  let v = c?.value as unknown;
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as { result?: unknown; richText?: { text: string }[]; text?: string };
    if (o.result != null) v = o.result;
    else if (o.richText) v = o.richText.map((t) => t.text).join("");
    else if (o.text) v = o.text;
    else return null;
  }
  if (typeof v === "number") return v;
  const s = String(v).trim();
  return s || null;
}

function filas(ws: ExcelJS.Worksheet, header: number) {
  const out: (string | number | null)[][] = [];
  ws.eachRow((row, n) => {
    if (n <= header) return;
    const cells: (string | number | null)[] = [];
    for (let i = 1; i <= 16; i++) cells.push(celda(row.getCell(i)));
    if (cells[0] != null) out.push(cells);
  });
  return out;
}

const MESES: Record<string, number> = {
  ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6,
  JULIO: 7, AGOSTO: 8, SEPTIEMBRE: 9, SEPT: 9, OCTUBRE: 10,
  NOVIEMBRE: 11, DICIEMBRE: 12,
};

function mesDe(nombre: string): number | null {
  const n = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z]/g, "");
  for (const [k, m] of Object.entries(MESES)) {
    if (n === k || n.startsWith(k) || k.startsWith(n)) return m;
  }
  return null;
}

function columnasMes(ws: ExcelJS.Worksheet, header: number) {
  const row = ws.getRow(header);
  const cols: { col: number; mes: number }[] = [];
  for (let c = 1; c <= 16; c++) {
    const raw = celda(row.getCell(c));
    if (typeof raw !== "string") continue;
    const mes = mesDe(raw);
    if (mes) cols.push({ col: c, mes });
  }
  const nov = cols.find((c) => c.mes === 11);
  if (!nov) return [];
  const anio = new Map<number, number>();
  anio.set(nov.col, 2026);
  const iNov = cols.indexOf(nov);
  for (let i = iNov - 1; i >= 0; i--) {
    const sig = cols[i + 1];
    const anioSig = anio.get(sig.col) ?? 2026;
    anio.set(cols[i].col, cols[i].mes > sig.mes ? anioSig - 1 : anioSig);
  }
  for (let i = iNov + 1; i < cols.length; i++) {
    const ant = cols[i - 1];
    const anioAnt = anio.get(ant.col) ?? 2026;
    anio.set(cols[i].col, cols[i].mes < ant.mes ? anioAnt + 1 : anioAnt);
  }
  return cols.map((c) => ({ ...c, anio: anio.get(c.col) ?? 2026 }));
}

function fechaDe(anio: number, mes: number, dia: number): string | null {
  if (dia < 1 || dia > 31) return null;
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (d.getUTCMonth() !== mes - 1) return null;
  return d.toISOString().slice(0, 10);
}

function hoyPanama(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Panama" });
}

function restarDias(iso: string, dias: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

const vehs: { id: string; numero: string; empresa: string | null; fecha_ultima_revision: string | null; km_actual: number | null; km_ultimo_mantenimiento: number | null; fecha_ultimo_mantenimiento: string | null }[] = [];
for (let desde = 0; ; desde += 1000) {
  const { data, error } = await sb
    .from("vehiculos")
    .select("id, numero, km_actual, km_ultimo_mantenimiento, fecha_ultimo_mantenimiento, fecha_ultima_revision, empresa:empresas(codigo)")
    .range(desde, desde + 999);
  if (error) throw error;
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    const emp = r.empresa as { codigo?: string } | null;
    vehs.push({
      id: String(r.id),
      numero: String(r.numero),
      empresa: emp?.codigo ?? null,
      fecha_ultima_revision: (r.fecha_ultima_revision as string | null) ?? null,
      km_actual: r.km_actual == null ? null : Number(r.km_actual),
      km_ultimo_mantenimiento: r.km_ultimo_mantenimiento == null ? null : Number(r.km_ultimo_mantenimiento),
      fecha_ultimo_mantenimiento: (r.fecha_ultimo_mantenimiento as string | null) ?? null,
    });
  }
  if ((data ?? []).length < 1000) break;
}

function match(unidad: string | number) {
  const raw = String(unidad).trim().toUpperCase();
  if (!raw || raw === "KIA" || raw === "UNIDAD") return [];
  if (raw.startsWith("G") && /^\d+$/.test(raw.slice(1))) {
    const key = `G${raw.slice(1).padStart(2, "0")}`;
    const gold = vehs.filter(
      (v) =>
        (v.empresa ?? "").toUpperCase().includes("GOLD") &&
        (v.numero.trim().toUpperCase() === key ||
          v.numero.trim().toUpperCase() === raw ||
          v.numero.trim().toUpperCase() === `G${Number(raw.slice(1))}`),
    );
    return gold.length === 1 ? gold : gold.slice(0, 1);
  }
  const n = /^\d+$/.test(raw) ? String(Number(raw)) : raw;
  const hits = vehs.filter((v) => {
    const vn = v.numero.trim().toUpperCase();
    return vn === raw || vn === n || (vn.startsWith("0") && String(Number(vn)) === n);
  });
  if (hits.length === 1) return hits;
  if (!hits.length) return [];
  const ni = Number(n);
  if (Number.isFinite(ni) && ni >= 100 && ni < 300) {
    const kw = hits.filter((v) => (v.empresa ?? "").toUpperCase().includes("KOWUA"));
    if (kw.length === 1) return kw;
  }
  if (Number.isFinite(ni) && (ni < 100 || ni >= 300)) {
    const al = hits.filter((v) => (v.empresa ?? "").toUpperCase().includes("AUTOLUJO"));
    if (al.length === 1) return al;
  }
  return [];
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(EXCEL);

type Evento = {
  vehiculo_id: string;
  fecha: string;
  tipo: "otro" | "mantenimiento" | "revision";
  titulo: string;
  km: number | null;
  origen: "informe";
  detalle: string | null;
};

const eventos: Evento[] = [];
const vistos = new Set<string>();

function poner(e: Evento) {
  const k = `${e.vehiculo_id}|${e.titulo}`;
  if (vistos.has(k)) return;
  vistos.add(k);
  eventos.push(e);
}

const mant = filas(wb.getWorksheet("MANTENIMIENTOS")!, 1);
let sinMant = 0;
for (const r of mant) {
  const hits = match(r[0] as string);
  if (hits.length !== 1 || typeof r[2] !== "number") {
    sinMant++;
    continue;
  }
  poner({
    vehiculo_id: hits[0].id,
    fecha: FOTO,
    tipo: "otro",
    titulo: "Tablero informe",
    km: Math.round(r[2]),
    origen: "informe",
    detalle: "Foto del odómetro del tablero, informe 11 dic 2026",
  });
}

const kitWs = wb.getWorksheet("KIT TIEMPO Y ATF 2026") ?? wb.getWorksheet("KIT TIEMPO  Y ATF");
if (!kitWs) throw new Error("No encontré la hoja de kit/ATF");
const kit = filas(kitWs, 1);
let marcas = 0;
for (const r of kit) {
  const marca = typeof r[1] === "number" ? r[1] : null;
  const km = typeof r[4] === "number" ? r[4] : null;
  if (marca == null || marca <= 55_000 || km == null) continue;
  const hits = match(r[0] as string);
  if (hits.length !== 1) continue;
  poner({
    vehiculo_id: hits[0].id,
    fecha: FOTO,
    tipo: "mantenimiento",
    titulo: "Próximo kit",
    km: Math.round(marca),
    origen: "informe",
    detalle: `Marca del informe. Tablero ${Math.round(km)} el ${FOTO}.`,
  });
  marcas++;
}

const hoy = hoyPanama();
const piso = restarDias(hoy, 45);
const hojas: [string, number][] = [
  ["REVISIONES AUTOLUJO", 1],
  ["REVSIONES AUTOLUJO", 1],
  ["REVISIONES KOWUA", 2],
  ["KOWUA", 2],
  ["REVISIONES GOLD", 1],
  ["GOLD", 1],
];
let citas = 0;
for (const [nombre, header] of hojas) {
  const ws = wb.getWorksheet(nombre);
  if (!ws) continue;
  const cols = columnasMes(ws, header);
  for (const r of filas(ws, header)) {
    const hits = match(r[0] as string);
    if (hits.length !== 1) continue;
    const fechas: string[] = [];
    for (const col of cols) {
      const dia = r[col.col - 1];
      const n = typeof dia === "number" ? dia : parseInt(String(dia ?? ""), 10);
      if (!Number.isFinite(n)) continue;
      const f = fechaDe(col.anio, col.mes, n);
      if (f) fechas.push(f);
    }
    const ultima = hits[0].fecha_ultima_revision;
    const pendientes = fechas.filter((f) => !ultima || f > ultima).sort();
    const cita = pendientes.find((f) => f >= piso) ?? null;
    if (!cita) continue;
    poner({
      vehiculo_id: hits[0].id,
      fecha: cita,
      tipo: "revision",
      titulo: "Cita de revisión",
      km: null,
      origen: "informe",
      detalle: "Día del calendario del informe",
    });
    citas++;
  }
}

const { error: delErr, count } = await sb
  .from("vehiculo_eventos")
  .delete({ count: "exact" })
  .eq("origen", "informe")
  .in("titulo", ["Tablero informe", "Próximo kit", "Cita de revisión"]);
if (delErr) throw delErr;

for (let i = 0; i < eventos.length; i += 200) {
  const { error } = await sb.from("vehiculo_eventos").insert(eventos.slice(i, i + 200));
  if (error) throw error;
}

console.log(`eventos ${eventos.length} (reemplacé ${count ?? 0}). sin match en mant ${sinMant}. marcas kit ${marcas}. citas ${citas}. hoy ${hoy}`);

// Contraste con los 26 del Excel que ya pasaron 5.000 km.
const due = mant.filter((r) => typeof r[6] === "number" && r[6] >= 5000);
const ids = due.map((r) => match(r[0] as string)[0]?.id).filter(Boolean);
const lecturas = new Map<string, { fecha: string; odometro: number }[]>();
if (ids.length) {
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb
      .from("gps_dias")
      .select("vehiculo_id, fecha, odometro_fin")
      .in("vehiculo_id", ids)
      .gte("fecha", "2026-11-18")
      .order("fecha")
      .range(desde, desde + 999);
    if (error) throw error;
    for (const row of (data ?? []) as { vehiculo_id: string; fecha: string; odometro_fin: number | null }[]) {
      if (!(Number(row.odometro_fin) > 0)) continue;
      const lista = lecturas.get(row.vehiculo_id) ?? [];
      lista.push({ fecha: row.fecha, odometro: Number(row.odometro_fin) });
      lecturas.set(row.vehiculo_id, lista);
    }
    if ((data ?? []).length < 1000) break;
  }
}
let entran = 0;
const afuera: string[] = [];
for (const r of due) {
  const v = match(r[0] as string)[0];
  if (!v?.fecha_ultimo_mantenimiento) continue;
  const cuenta = kmDesdeServicio({
    fechaServicio: v.fecha_ultimo_mantenimiento,
    kmTablero: v.km_actual,
    kmEnServicio: v.km_ultimo_mantenimiento,
    fechaTablero: FOTO,
    lecturas: lecturas.get(v.id) ?? [],
  });
  const km = cuenta?.km ?? 0;
  if (km >= 5000) entran++;
  else afuera.push(`${r[0]} excel ${Math.round(r[6] as number)} sistema ${km}`);
}
console.log(`de ${due.length} con 5.000+ en el Excel, el sistema cita ${entran}`);
if (afuera.length) console.log(afuera.join("\n"));
