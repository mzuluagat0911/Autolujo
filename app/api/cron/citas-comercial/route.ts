import { enviarAvisosCitas } from "@/lib/comercial/citas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 7:00 a. m. Panamá: aviso del día, antes de las citas de las 8:00.
// 8:00 a. m., 11:00 a. m., 2:00 p. m. y 5:00 p. m.: confirmación del día anterior
// y el aviso del día si todavía no salió.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  }
  const res = await enviarAvisosCitas();
  return Response.json({ ok: true, ...res });
}
