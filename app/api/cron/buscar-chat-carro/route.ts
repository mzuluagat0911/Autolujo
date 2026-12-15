import { createServerSupabase } from "@/lib/supabase/server";
import { siglaEmpresa } from "@/lib/cartera/empresa";
import { parseBusquedaCarro } from "@/app/cartera/conversaciones/utils";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Diagnóstico: ¿dónde está el chat de un carro?
 * Ej. /api/cron/buscar-chat-carro?q=AL%2053&q=KW%20152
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
  const queries = url.searchParams.getAll("q");
  const qs = queries.length > 0 ? queries : ["AL 53", "KW 152"];

  try {
    const sb = createServerSupabase();
    const out = [];
    for (const q of qs) {
      const parsed = parseBusquedaCarro(q);
      const { data: vehs } = await sb
        .from("vehiculos")
        .select("id, numero, estado, empresa:empresas(codigo)")
        .ilike("numero", parsed.numero ?? q)
        .limit(20);
      const vehiculos = ((vehs ?? []) as unknown as {
        id: string;
        numero: string;
        estado: string | null;
        empresa: { codigo: string } | null;
      }[]).filter((v) => !parsed.sigla || siglaEmpresa(v.empresa?.codigo) === parsed.sigla);

      const chats = [];
      for (const v of vehiculos) {
        const [{ data: convs }, { data: contratos }] = await Promise.all([
          sb
            .from("conversaciones")
            .select(
              "id, wa_numero, etiqueta, estado, modo, necesita_humano, ultimo_mensaje_at, ultimo_texto, vehiculo_id, contrato_id, cliente:clientes(nombre, whatsapp, telefono)",
            )
            .eq("vehiculo_id", v.id)
            .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
            .limit(10),
          sb
            .from("contratos")
            .select("id, estado, cliente:clientes(nombre, whatsapp, telefono)")
            .eq("vehiculo_id", v.id)
            .order("created_at", { ascending: false })
            .limit(5),
        ]);
        const contratoActivo = ((contratos ?? []) as unknown as {
          id: string;
          estado: string;
          cliente: { nombre: string | null; whatsapp: string | null; telefono: string | null } | null;
        }[]).find((c) => c.estado === "activo") ?? (contratos?.[0] as {
          id: string;
          estado: string;
          cliente: { nombre: string | null; whatsapp: string | null; telefono: string | null } | null;
        } | undefined);
        chats.push({
          carro: `${siglaEmpresa(v.empresa?.codigo)} · ${v.numero}`,
          vehiculoId: v.id,
          estadoVehiculo: v.estado,
          contratoId: contratoActivo?.id ?? null,
          contratoEstado: contratoActivo?.estado ?? null,
          clienteFicha: contratoActivo?.cliente?.nombre ?? null,
          whatsappFicha:
            contratoActivo?.cliente?.whatsapp ?? contratoActivo?.cliente?.telefono ?? null,
          conversaciones: (convs ?? []).map((c) => {
            const row = c as unknown as {
              id: string;
              wa_numero: string;
              etiqueta: string | null;
              modo: string;
              necesita_humano: boolean;
              ultimo_mensaje_at: string | null;
              ultimo_texto: string | null;
              cliente: { nombre: string | null; whatsapp: string | null; telefono: string | null } | null;
            };
            return {
              id: row.id,
              url: `/cartera/conversaciones/${row.id}`,
              wa: row.wa_numero,
              etiqueta: row.etiqueta,
              modo: row.modo,
              necesita_humano: row.necesita_humano,
              ultimo_mensaje_at: row.ultimo_mensaje_at,
              ultimo_texto: row.ultimo_texto,
              cliente: row.cliente?.nombre ?? null,
            };
          }),
        });
      }

      // Etiqueta suelta si no hubo vehículo o chat vinculado.
      let porEtiqueta: unknown[] = [];
      if (chats.every((c) => c.conversaciones.length === 0) && parsed.numero) {
        const { data } = await sb
          .from("conversaciones")
          .select(
            "id, wa_numero, etiqueta, estado, modo, necesita_humano, ultimo_mensaje_at, ultimo_texto, vehiculo_id, cliente:clientes(nombre), vehiculo:vehiculos(numero, empresa:empresas(codigo))",
          )
          .ilike("etiqueta", `%${parsed.numero}%`)
          .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
          .limit(20);
        porEtiqueta = ((data ?? []) as unknown as {
          id: string;
          wa_numero: string;
          etiqueta: string | null;
          vehiculo_id: string | null;
          ultimo_mensaje_at: string | null;
          cliente: { nombre: string } | null;
        }[]).map((c) => ({
          id: c.id,
          url: `/cartera/conversaciones/${c.id}`,
          wa: c.wa_numero,
          etiqueta: c.etiqueta,
          vehiculo_id: c.vehiculo_id,
          ultimo_mensaje_at: c.ultimo_mensaje_at,
          cliente: c.cliente?.nombre ?? null,
        }));
      }

      out.push({
        q,
        parsed,
        vehiculos: chats,
        porEtiqueta,
        hallado: chats.some((c) => c.conversaciones.length > 0) || porEtiqueta.length > 0,
      });
    }
    return Response.json({ ok: true, resultados: out });
  } catch (e) {
    console.error("[cron/buscar-chat-carro]", e);
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : "Error" },
      { status: 500 },
    );
  }
}
