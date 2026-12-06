import { avisarSemana } from "@/lib/operaciones/aviso-citas";

export const runtime = "nodejs";
export const maxDuration = 120;

// Sábado 2:00 p.m. de Panamá (19:00 UTC).
export async function GET(req: Request) {
  if (!autoriza(req)) return new Response("Unauthorized", { status: 401 });
  try {
    return Response.json(await avisarSemana());
  } catch (e) {
    console.error("[cron/aviso-taller-semana]", e);
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "Error" }, { status: 500 });
  }
}

function autoriza(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}
