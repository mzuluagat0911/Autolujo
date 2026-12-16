import { upsertMetaCobranza, metaCobranzaDeMes, mesClave } from "@/lib/cartera/metas-cobranza";
import { revalidatePath } from "next/cache";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Carga / actualiza la meta de cobranza del mes.
 * GET /api/cron/set-meta-cobranza?mes=2026-12&meta=227000&nota=...
 * Sin meta= solo lee la meta del mes.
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
  const mesRaw = (url.searchParams.get("mes") ?? "").trim();
  const metaRaw = (url.searchParams.get("meta") ?? "").trim().replace(/,/g, "");
  const nota = (url.searchParams.get("nota") ?? "").trim() || null;

  if (!mesRaw) {
    return Response.json({ ok: false, error: "Falta mes=YYYY-MM" }, { status: 400 });
  }

  const mes = mesClave(mesRaw);
  const actual = await metaCobranzaDeMes(mes);

  if (!metaRaw) {
    return Response.json({
      ok: true,
      mes,
      meta100: actual?.meta100 ?? null,
      meta95: actual ? Math.round(actual.meta100 * 0.95 * 100) / 100 : null,
      nota: actual?.nota ?? null,
      updatedAt: actual?.updatedAt ?? null,
    });
  }

  const meta100 = Number(metaRaw);
  if (!Number.isFinite(meta100) || meta100 <= 0) {
    return Response.json({ ok: false, error: "meta inválida" }, { status: 400 });
  }

  const r = await upsertMetaCobranza({ mes, meta100, nota });
  if (!r.ok) {
    return Response.json({ ok: false, error: r.msg }, { status: 500 });
  }

  revalidatePath("/admin");
  revalidatePath("/admin/metas");
  revalidatePath("/cartera");

  const despues = await metaCobranzaDeMes(mes);
  return Response.json({
    ok: true,
    msg: r.msg,
    mes,
    antes: actual?.meta100 ?? null,
    meta100: despues?.meta100 ?? meta100,
    meta95: Math.round((despues?.meta100 ?? meta100) * 0.95 * 100) / 100,
    nota: despues?.nota ?? nota,
  });
}
