"use server";

import { revalidatePath } from "next/cache";
import { invalidarLecturaEstados } from "@/lib/cartera/estado-cuenta-cache";
import { abrirPrestamo, devolverPrestamo } from "@/lib/cartera/prestamo";

function texto(v: FormDataEntryValue | null): string {
  return String(v ?? "").trim();
}

function refrescar(clienteId: string) {
  revalidatePath(`/cartera/clientes/${clienteId}`);
  revalidatePath("/cartera/clientes");
  revalidatePath("/cartera/vehiculos");
  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera/conversaciones");
  revalidatePath("/cartera");
}

async function soltarCache() {
  try {
    await invalidarLecturaEstados();
  } catch (e) {
    console.error("[prestamo] cache", e);
  }
}

export async function abrirPrestamoAction(formData: FormData): Promise<{ ok: boolean; msg: string }> {
  const clienteId = texto(formData.get("cliente_id"));
  const letra = Number(texto(formData.get("letra_diaria")).replace(",", "."));
  const resultado = await abrirPrestamo({
    clienteId,
    contratoOriginalId: texto(formData.get("contrato_id")),
    vehiculoPrestamoId: texto(formData.get("vehiculo_id")),
    motivo: texto(formData.get("motivo")),
    desde: texto(formData.get("desde")),
    letraDiaria: Number.isFinite(letra) ? letra : 0,
    cobraDomingo: texto(formData.get("cobra_domingo")) === "si",
    sucursal: texto(formData.get("sucursal")),
  });
  if (resultado.ok) {
    await soltarCache();
    refrescar(clienteId);
  }
  return resultado;
}

export async function devolverPrestamoAction(formData: FormData): Promise<{ ok: boolean; msg: string }> {
  const clienteId = texto(formData.get("cliente_id"));
  const resultado = await devolverPrestamo({
    clienteId,
    prestamoId: texto(formData.get("prestamo_id")),
    sucursal: texto(formData.get("sucursal")),
    confirmado: texto(formData.get("confirmar")) === "si",
  });
  if (resultado.ok) {
    await soltarCache();
    refrescar(clienteId);
  }
  return resultado;
}
