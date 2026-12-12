import { NextResponse } from "next/server";
import { hoyPanama } from "@/lib/cartera/fecha";
import { historialDelDia } from "@/lib/gps/historico";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** CSV del informe diario GPS (km / alerta / posición) para una fecha. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const fechaRaw = (url.searchParams.get("fecha") ?? "").trim();
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(fechaRaw) ? fechaRaw : hoyPanama();

  try {
    const filas = await historialDelDia(fecha);
    const header = [
      "fecha",
      "carro",
      "km_dia",
      "km_mes",
      "fuente",
      "alerta",
      "gps_en_linea",
      "latitud",
      "longitud",
      "direccion",
      "id_dispositivo",
    ];
    const lines = [header.join(",")];
    for (const f of filas) {
      lines.push(
        [
          fecha,
          csv(f.etiqueta),
          f.km ?? "",
          f.kmMes,
          csv(f.fuente ?? ""),
          csv(f.alerta ?? ""),
          f.gps_en_linea ? "si" : "no",
          f.latitud ?? "",
          f.longitud ?? "",
          csv(f.direccion ?? ""),
          csv(f.id_dispositivo),
        ].join(","),
      );
    }
    const body = "\uFEFF" + lines.join("\n");
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="gps-diario-${fecha}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

function csv(v: string): string {
  if (/[",\n\r]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}
