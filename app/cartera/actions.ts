"use server";

import { revalidatePath } from "next/cache";
import { invalidarLecturaEstados } from "@/lib/cartera/estado-cuenta-cache";

/** Vacía el extracto del panel y rearma “sin pagar hoy” en la siguiente carga. */
export async function actualizarPanelCarteraAction(): Promise<{ ok: true }> {
  await invalidarLecturaEstados();
  revalidatePath("/cartera");
  return { ok: true };
}
