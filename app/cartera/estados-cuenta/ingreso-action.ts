"use server";

import { revalidatePath } from "next/cache";
import { sesionEquipo } from "@/lib/equipo/sesion";
import { crearIngresoEmpresa, esCodigoEmpresaIngreso } from "@/lib/cartera/ingresos-empresa";

export async function agregarIngresoEmpresa(
  formData: FormData,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const sesion = await sesionEquipo();
  if (!sesion) return { ok: false, error: "Tenés que iniciar sesión." };
  if (!sesion.modulos.includes("cartera")) {
    return { ok: false, error: "No tenés permiso de cartera." };
  }
  const empresa = String(formData.get("empresa") ?? "");
  if (!esCodigoEmpresaIngreso(empresa)) return { ok: false, error: "Elegí la empresa." };
  const fecha = String(formData.get("fecha") ?? "");
  const monto = Number(String(formData.get("monto") ?? "").replace(",", "."));
  const concepto = String(formData.get("concepto") ?? "");
  const res = await crearIngresoEmpresa({ empresa, fecha, monto, concepto });
  if (!res.ok) return res;
  revalidatePath("/cartera/estados-cuenta");
  return { ok: true, id: res.id };
}
