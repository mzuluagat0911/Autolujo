import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { createServerSupabase } from "@/lib/supabase/server";
import { sesionEquipo } from "@/lib/equipo/sesion";
import {
  etiquetaCobro,
  etiquetaSedeInventario,
  etiquetaTipoMovimiento,
  normalizarSedeInventario,
} from "@/lib/administrativo/inventario";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

export async function GET(req: Request) {
  const s = await sesionEquipo();
  if (!s || (!s.modulos.includes("administrativo") && !s.modulos.includes("equipo"))) {
    return NextResponse.json({ error: "Sin permiso para descargar este informe." }, { status: 403 });
  }

  const url = new URL(req.url);
  const sedeRaw = url.searchParams.get("sede") ?? "todas";
  const sede = sedeRaw === "todas" ? null : normalizarSedeInventario(sedeRaw);
  const tipo = (url.searchParams.get("tipo") ?? "todos").trim().toLowerCase();
  const desde = (url.searchParams.get("desde") ?? "").trim().slice(0, 10);
  const hasta = (url.searchParams.get("hasta") ?? "").trim().slice(0, 10);
  const vehiculoId = (url.searchParams.get("vehiculoId") ?? "").trim();
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();

  const sb = createServerSupabase();
  let query = sb
    .from("inventario_movimientos")
    .select(
      "id, fecha, sede, sede_destino, tipo, cantidad, precio_unitario, proveedor, vehiculo_id, vehiculo_numero, para_taller, cobro_a, notas, item:inventario_items(codigo, descripcion, precio_unitario)",
    )
    .order("fecha", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(5000);

  if (sede) query = query.eq("sede", sede);
  if (tipo === "entrada" || tipo === "salida" || tipo === "transferencia") {
    query = query.eq("tipo", tipo);
  }
  if (RE_FECHA.test(desde)) query = query.gte("fecha", desde);
  if (RE_FECHA.test(hasta)) query = query.lte("fecha", hasta);
  if (vehiculoId) query = query.eq("vehiculo_id", vehiculoId);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const filas = (data ?? [])
    .map((r) => {
      const item = uno(
        r.item as
          | { codigo?: string | null; descripcion?: string | null; precio_unitario?: number | null }
          | { codigo?: string | null; descripcion?: string | null; precio_unitario?: number | null }[]
          | null,
      );
      const precio =
        r.precio_unitario != null
          ? Number(r.precio_unitario)
          : item?.precio_unitario != null
            ? Number(item.precio_unitario)
            : null;
      const cantidad = Number(r.cantidad) || 0;
      return {
        fecha: String(r.fecha ?? "").slice(0, 10),
        sede: etiquetaSedeInventario(String(r.sede ?? "")),
        tipo: String(r.tipo ?? ""),
        tipoLabel: etiquetaTipoMovimiento(String(r.tipo ?? "")),
        codigo: String(item?.codigo ?? ""),
        descripcion: String(item?.descripcion ?? ""),
        cantidad,
        precio,
        total: precio != null ? Math.round(precio * cantidad * 100) / 100 : null,
        carro: r.para_taller
          ? "Taller"
          : r.vehiculo_numero
            ? `#${r.vehiculo_numero}`
            : "",
        cobroA:
          r.tipo === "salida"
            ? r.para_taller
              ? "Empresa"
              : r.cobro_a
                ? etiquetaCobro(String(r.cobro_a))
                : "Pendiente"
            : "",
        proveedor: String(r.proveedor ?? ""),
        sedeDestino: r.sede_destino ? etiquetaSedeInventario(String(r.sede_destino)) : "",
        notas: String(r.notas ?? ""),
      };
    })
    .filter((f) => {
      if (!q) return true;
      return (
        f.codigo.toLowerCase().includes(q) ||
        f.descripcion.toLowerCase().includes(q) ||
        f.carro.toLowerCase().includes(q) ||
        f.proveedor.toLowerCase().includes(q) ||
        f.notas.toLowerCase().includes(q)
      );
    });

  const wb = new ExcelJS.Workbook();
  wb.creator = "AutoLujo";

  const ws = wb.addWorksheet("Movimientos");
  ws.addRow([
    "Fecha",
    "Sede",
    "Tipo",
    "Código",
    "Pieza",
    "Cantidad",
    "Precio unit.",
    "Total USD",
    "Carro / Destino",
    "Cobro a",
    "Proveedor",
    "Sede destino",
    "Notas",
  ]);
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: "A1", to: "M1" };

  let totCant = 0;
  let totUsd = 0;
  const porCarro = new Map<string, { salidas: number; unidades: number; totalUsd: number }>();

  for (const f of filas) {
    totCant += f.cantidad;
    if (f.total != null) totUsd += f.total;
    if (f.tipo === "salida" && f.carro) {
      const cur = porCarro.get(f.carro) ?? { salidas: 0, unidades: 0, totalUsd: 0 };
      cur.salidas += 1;
      cur.unidades += f.cantidad;
      cur.totalUsd += f.total ?? 0;
      porCarro.set(f.carro, cur);
    }
    const row = ws.addRow([
      f.fecha,
      f.sede,
      f.tipoLabel,
      f.codigo,
      f.descripcion,
      f.cantidad,
      f.precio,
      f.total,
      f.carro,
      f.cobroA,
      f.proveedor,
      f.sedeDestino,
      f.notas,
    ]);
    row.getCell(7).numFmt = "#,##0.00";
    row.getCell(8).numFmt = "#,##0.00";
  }

  const rowTotal = ws.addRow([
    "TOTAL",
    "",
    `${filas.length} movs`,
    "",
    "",
    totCant,
    null,
    Math.round(totUsd * 100) / 100,
    "",
    "",
    "",
    "",
    "",
  ]);
  rowTotal.font = { bold: true };
  rowTotal.getCell(8).numFmt = "#,##0.00";

  ws.getColumn(1).width = 13;
  ws.getColumn(2).width = 14;
  ws.getColumn(3).width = 14;
  ws.getColumn(4).width = 12;
  ws.getColumn(5).width = 34;
  ws.getColumn(6).width = 11;
  ws.getColumn(7).width = 13;
  ws.getColumn(8).width = 14;
  ws.getColumn(9).width = 16;
  ws.getColumn(10).width = 13;
  ws.getColumn(11).width = 22;
  ws.getColumn(12).width = 15;
  ws.getColumn(13).width = 36;

  // Pestaña Resumen por carro
  const wsRes = wb.addWorksheet("Resumen por carro");
  wsRes.addRow(["Carro / Destino", "Movimientos", "Unidades", "Total USD"]);
  wsRes.getRow(1).font = { bold: true };
  wsRes.views = [{ state: "frozen", ySplit: 1 }];
  for (const [carro, r] of [...porCarro.entries()].sort((a, b) => b[1].totalUsd - a[1].totalUsd)) {
    const row = wsRes.addRow([carro, r.salidas, r.unidades, Math.round(r.totalUsd * 100) / 100]);
    row.getCell(4).numFmt = "#,##0.00";
  }
  wsRes.getColumn(1).width = 18;
  wsRes.getColumn(2).width = 14;
  wsRes.getColumn(3).width = 12;
  wsRes.getColumn(4).width = 15;

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const sufijo = [
    sede ?? "todas-sedes",
    tipo !== "todos" ? tipo : null,
    RE_FECHA.test(desde) ? desde : null,
    RE_FECHA.test(hasta) ? hasta : null,
  ]
    .filter(Boolean)
    .join("_");

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="inventario-${sufijo || "movimientos"}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
