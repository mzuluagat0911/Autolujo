export const runtime = "nodejs";

// Desactivado: los avisos de mantenimiento/revisión ya no se envían en automático
// los sábados; se disparan al agendar cada carro desde /operaciones/mantenimiento.
export async function GET() {
  return Response.json({
    ok: true,
    disabled: true,
    msg: "Envío masivo de sábados desactivado. Agendar desde /operaciones/mantenimiento.",
  });
}
