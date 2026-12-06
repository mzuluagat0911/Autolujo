import { avisarVispera } from "@/lib/operaciones/aviso-citas";

export const runtime = "nodejs";
export const maxDuration = 120;

// Todos los días a la 1:00 p.m. de Panamá. Avisa la cita de mañana.
export async function GET(req: Request) {
  if (!autoriza(req)) return new Response("Unauthorized", { status: 401 });
  try {
    return Response.json(await avisarVispera());
  } catch (e) {
    console.error("[cron/aviso-taller-vispera]", e);
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "Error" }, { status: 500 });
  }
}

function autoriza(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}
