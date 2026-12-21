"use server";

import { revalidatePath } from "next/cache";
import { guardarKmTablero as guardar } from "@/lib/operaciones/guardar-km-tablero";

export async function guardarKmTablero(input: {
  vehiculoId: string;
  km: string;
}): Promise<{ ok: boolean; msg: string }> {
  const r = await guardar(input);
  if (!r.ok) return r;
  revalidatePath("/cartera/vehiculos");
  revalidatePath("/operaciones/hoja-vida");
  revalidatePath(`/operaciones/hoja-vida/${input.vehiculoId}`);
  revalidatePath("/operaciones/mantenimiento");
  revalidatePath("/operaciones");
  return { ok: true, msg: r.msg };
}
