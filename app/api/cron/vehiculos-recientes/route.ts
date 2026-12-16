import { createServerSupabase } from "@/lib/supabase/server";
import { siglaEmpresa } from "@/lib/cartera/empresa";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Diagnóstico: carros creados hace poco (¿se guardaron?).
 * Ej. /api/cron/vehiculos-recientes?dias=3&q=210
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  const url = new URL(req.url);
  const dias = Math.min(30, Math.max(1, Number(url.searchParams.get("dias") ?? "7") || 7));
  const q = (url.searchParams.get("q") ?? "").trim();
  const desde = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();

  try {
    const sb = createServerSupabase();
    let consulta = sb
      .from("vehiculos")
      .select(
        "id, numero, placa, marca, modelo, anio, estado, created_at, empresa:empresas(codigo), contratos(id, estado, letra_diaria, cliente:clientes(nombre, whatsapp))",
      )
      .gte("created_at", desde)
      .order("created_at", { ascending: false })
      .limit(100);
    if (q) consulta = consulta.or(`numero.ilike.%${q}%,placa.ilike.%${q}%`);

    const { data, error } = await consulta;
    if (error) {
      return Response.json({ ok: false, error: error.message }, { status: 500 });
    }

    const { count } = await sb.from("vehiculos").select("id", { count: "exact", head: true });

    const filas = ((data ?? []) as unknown as {
      id: string;
      numero: string;
      placa: string | null;
      marca: string | null;
      modelo: string | null;
      anio: number | null;
      estado: string;
      created_at: string;
      empresa: { codigo: string } | null;
      contratos: {
        id: string;
        estado: string;
        letra_diaria: number | null;
        cliente: { nombre: string | null; whatsapp: string | null } | null;
      }[] | null;
    }[]).map((v) => {
      const activo = (v.contratos ?? []).find((c) => c.estado === "activo") ?? (v.contratos ?? [])[0];
      return {
        carro: `${siglaEmpresa(v.empresa?.codigo)} · ${v.numero}`,
        id: v.id,
        placa: v.placa,
        ficha: [v.marca, v.modelo, v.anio].filter(Boolean).join(" ") || null,
        estado: v.estado,
        created_at: v.created_at,
        contratoActivo: Boolean(activo && activo.estado === "activo"),
        cliente: activo?.cliente?.nombre ?? null,
        letra: activo?.letra_diaria ?? null,
      };
    });

    return Response.json({
      ok: true,
      dias,
      totalFlota: count ?? null,
      recientes: filas.length,
      filas,
    });
  } catch (e) {
    console.error("[cron/vehiculos-recientes]", e);
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : "Error" },
      { status: 500 },
    );
  }
}
