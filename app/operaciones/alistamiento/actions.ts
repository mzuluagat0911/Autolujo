"use server";

import { revalidatePath } from "next/cache";
import { sesionEquipo } from "@/lib/equipo/sesion";
import { hoyPanama } from "@/lib/cartera/fecha";
import {
  FOTOS_ALISTAMIENTO,
  ITEMS_ALISTAMIENTO,
  type Alistamiento,
} from "@/lib/operaciones/alistamiento-formato";
import {
  borrarAlistamiento,
  conceptoValido,
  guardarAlistamiento,
  ponerFotosAlistamiento,
  subirFotosAlistamiento,
} from "@/lib/operaciones/alistamiento";

async function exigirOperaciones() {
  const sesion = await sesionEquipo();
  if (!sesion) return { ok: false as const, msg: "Tenés que iniciar sesión." };
  if (!sesion.modulos.includes("operaciones") && !sesion.modulos.includes("cartera")) {
    return { ok: false as const, msg: "No tenés permiso de operaciones." };
  }
  return { ok: true as const, msg: "" };
}

export async function guardarAlistamientoAction(formData: FormData) {
  const gate = await exigirOperaciones();
  if (!gate.ok) return { ok: false as const, msg: gate.msg };

  const vehiculoId = String(formData.get("vehiculo_id") ?? "").trim();
  const concepto = String(formData.get("concepto") ?? "").trim();
  const conductor = String(formData.get("conductor") ?? "").trim();
  const encargado = String(formData.get("encargado") ?? "").trim();
  const transmision = String(formData.get("transmision") ?? "").trim();
  const fecha = String(formData.get("fecha") ?? "").trim() || hoyPanama();
  const kmRaw = String(formData.get("km") ?? "").trim().replace(",", ".");
  const aseo = Number(String(formData.get("aseo") ?? "").trim());
  const observacion = String(formData.get("observacion") ?? "").trim();

  if (!vehiculoId) return { ok: false as const, msg: "Elegí el carro." };
  if (!conceptoValido(concepto)) return { ok: false as const, msg: "Elegí si es revisión, mantenimiento o entrega." };
  if (encargado.length < 2) return { ok: false as const, msg: "Falta quién hace la revisión." };
  if (transmision !== "manual" && transmision !== "automatico") {
    return { ok: false as const, msg: "Marcá si la transmisión es manual o automática." };
  }
  if (!Number.isFinite(aseo) || aseo < 1 || aseo > 10) {
    return { ok: false as const, msg: "El aseo va de 1 a 10." };
  }
  const km = kmRaw ? Number(kmRaw) : null;
  if (km != null && (!Number.isFinite(km) || km < 0 || km > 800_000)) {
    return { ok: false as const, msg: "El kilometraje no es válido." };
  }

  const items = ITEMS_ALISTAMIENTO.map((item) => {
    const ok = formData.get(`ok_${item.id}`) === "on";
    const nota = String(formData.get(`nota_${item.id}`) ?? "").trim();
    return { id: item.id, ok, nota };
  });
  const incompleto = items.find((i) => !i.ok && i.nota.length < 2);
  if (incompleto) {
    const label = ITEMS_ALISTAMIENTO.find((i) => i.id === incompleto.id)?.label ?? "un punto";
    return { ok: false as const, msg: `En ${label} escribí la novedad, o marcalo OK.` };
  }

  const fotosBase = FOTOS_ALISTAMIENTO.map((f) => {
    const file = formData.get(`foto_${f.id}`);
    return { id: f.id, label: f.label, file: file instanceof File && file.size > 0 ? file : null };
  });
  const falta = fotosBase.find((f) => !f.file);
  if (falta) return { ok: false as const, msg: `Falta la foto de ${falta.label.toLowerCase()}.` };
  if (fotosBase.some((f) => (f.file?.size ?? 0) > 4_000_000)) {
    return { ok: false as const, msg: "Una foto pesa demasiado. Volvé a tomarla desde el celular." };
  }

  const hayNovedad = items.some((i) => !i.ok);
  const extra = formData
    .getAll("foto_novedad")
    .filter((x): x is File => x instanceof File && x.size > 0);
  if (hayNovedad && extra.length === 0) {
    return { ok: false as const, msg: "Hay una novedad. Subí la foto de esa novedad." };
  }
  if (extra.some((f) => f.size > 4_000_000)) {
    return { ok: false as const, msg: "Una foto de la novedad pesa demasiado. Volvé a tomarla." };
  }

  const fichaSinFotos: Alistamiento = {
    v: 1,
    concepto,
    conductor,
    encargado,
    transmision,
    aseo: Math.round(aseo),
    multaAseo: formData.get("multa_aseo") === "on",
    observacion,
    items,
    fotos: [],
  };

  const guardado = await guardarAlistamiento({
    vehiculoId,
    fecha,
    km: km == null ? null : Math.round(km),
    ficha: fichaSinFotos,
  });
  if (!guardado.ok) return guardado;

  try {
    const buffers = await Promise.all(
      [
        ...fotosBase.map((f) => ({ file: f.file!, etiqueta: f.label })),
        ...extra.map((file, i) => ({ file, etiqueta: extra.length > 1 ? `Novedad ${i + 1}` : "Novedad" })),
      ].map(async (f) => ({
        bytes: Buffer.from(await f.file.arrayBuffer()),
        mime: f.file.type || "image/jpeg",
        etiqueta: f.etiqueta,
      })),
    );
    const fotos = await subirFotosAlistamiento(guardado.id, buffers);
    const puesto = await ponerFotosAlistamiento(guardado.id, { ...fichaSinFotos, fotos });
    if (!puesto.ok) {
      await borrarAlistamiento(guardado.id);
      return puesto;
    }
  } catch (e) {
    await borrarAlistamiento(guardado.id);
    const m = e instanceof Error ? e.message : "";
    return {
      ok: false as const,
      msg: /mime|not supported|invalid/i.test(m)
        ? "Ese formato de foto no se puede guardar. Tomala de nuevo con la cámara."
        : m || "No pude subir las fotos.",
    };
  }

  revalidatePath("/operaciones/alistamiento");
  revalidatePath(`/operaciones/alistamiento/${guardado.id}`);
  revalidatePath("/operaciones/hoja-vida");
  revalidatePath(`/operaciones/hoja-vida/${vehiculoId}`);
  return { ok: true as const, id: guardado.id };
}
