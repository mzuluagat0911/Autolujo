import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { sesionEquipo } from "@/lib/equipo/sesion";
import { hoyPanama } from "@/lib/cartera/fecha";
import {
  normalizarRubro,
  normalizarSedeInventario,
} from "@/lib/administrativo/inventario";
import {
  excelStockDisponible,
  filasStockDisponible,
  pdfStockDisponible,
  type FilaStockInforme,
} from "@/lib/administrativo/stock-informe";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

export async function GET(req: Request) {
  const s = await sesionEquipo();
  if (!s || (!s.modulos.includes("administrativo") && !s.modulos.includes("equipo"))) {
    return NextResponse.json({ error: "Sin permiso para descargar este informe." }, { status: 403 });
  }

  const url = new URL(req.url);
  const sede = normalizarSedeInventario(url.searchParams.get("sede") ?? "juan_diaz");
  if (!sede) return NextResponse.json({ error: "Sede inválida." }, { status: 400 });
  const formato = (url.searchParams.get("formato") ?? "xlsx").trim().toLowerCase();
  if (formato !== "xlsx" && formato !== "pdf") {
    return NextResponse.json({ error: "Formato inválido. Usá xlsx o pdf." }, { status: 400 });
  }
  const rubroRaw = (url.searchParams.get("rubro") ?? "todos").trim();
  const rubro = rubroRaw === "todos" ? "todos" : normalizarRubro(rubroRaw);
  if (rubroRaw !== "todos" && !rubro) {
    return NextResponse.json({ error: "Rubro inválido." }, { status: 400 });
  }
  const q = (url.searchParams.get("q") ?? "").trim();

  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("inventario_items")
    .select("codigo, descripcion, rubro, precio_unitario, proveedor, inventario_stock!inner(cantidad, sede)")
    .eq("activo", true)
    .eq("inventario_stock.sede", sede)
    .order("codigo")
    .limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const crudas: FilaStockInforme[] = ((data ?? []) as Record<string, unknown>[]).map((row) => {
    const stocks = row.inventario_stock as
      | { cantidad: number; sede: string }[]
      | { cantidad: number; sede: string };
    const st = Array.isArray(stocks) ? stocks[0] : stocks;
    const cantidad = n(st?.cantidad);
    const precio = row.precio_unitario == null ? null : n(row.precio_unitario);
    return {
      codigo: String(row.codigo ?? ""),
      descripcion: String(row.descripcion ?? ""),
      rubro: String(row.rubro ?? ""),
      proveedor: String(row.proveedor ?? ""),
      precio,
      cantidad,
      valor: precio == null ? null : Math.round(precio * cantidad * 100) / 100,
    };
  });

  const filas = filasStockDisponible(crudas, { rubro: rubro ?? "todos", q });
  const fecha = hoyPanama();
  const sufijo = [sede, rubro && rubro !== "todos" ? rubro : null, fecha].filter(Boolean).join("_");

  if (formato === "pdf") {
    const bytes = await pdfStockDisponible({ sede, fecha, filas });
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="stock-${sufijo}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const buf = await excelStockDisponible({ sede, fecha, filas });
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="stock-${sufijo}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
