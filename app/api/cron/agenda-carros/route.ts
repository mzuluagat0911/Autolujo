import { carrosParaAgenda } from "@/lib/operaciones/agenda";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Diagnóstico: ¿sale el carro en Nueva cita? Ej. ?q=G27 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
  try {
    const carros = await carrosParaAgenda();
    const filas = q
      ? carros.filter((c) => c.label.toLowerCase().includes(q) || c.vehiculoId === q)
      : carros.slice(0, 30);
    return Response.json({
      ok: true,
      total: carros.length,
      conCliente: carros.filter((c) => c.clienteId).length,
      sinCliente: carros.filter((c) => !c.clienteId).length,
      q: q || null,
      filas: filas.map((c) => ({
        label: c.label,
        sede: c.sede,
        clienteId: c.clienteId,
        vehiculoId: c.vehiculoId,
      })),
    });
  } catch (e) {
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : "Error" },
      { status: 500 },
    );
  }
}
