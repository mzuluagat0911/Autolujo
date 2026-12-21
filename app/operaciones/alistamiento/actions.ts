"use server";

import { revalidatePath } from "next/cache";
import { sesionEquipo } from "@/lib/equipo/sesion";
import { hoyPanama } from "@/lib/cartera/fecha";
import {
  FOTOS_ALISTAMIENTO,
  ITEMS_ALISTAMIENTO,
  conceptoValido,
  leerConceptos,
  pideChecklist,
  soloOtros,
  type Alistamiento,
  type ConceptoAlistamiento,
  type FotoAlistamiento,
} from "@/lib/operaciones/alistamiento-formato";
import {
  actualizarAlistamiento,
  alistamientoDe,
  borrarAlistamiento,
  buscarAlistamientoDuplicado,
  eliminarAlistamientoConMotivo,
  guardarAlistamiento,
  ponerFotosAlistamiento,
  subirFotosAlistamiento,
  subirUnaFotoAlistamiento,
} from "@/lib/operaciones/alistamiento";

async function exigirOperaciones() {
  const sesion = await sesionEquipo();
  if (!sesion) return { ok: false as const, msg: "Tenés que iniciar sesión." };
  return { ok: true as const, msg: "", usuario: sesion.nombre || sesion.email || "equipo" };
}

function pathValido(p: string): boolean {
  return p.startsWith("alistamiento/") && !p.includes("..");
}

function conceptosDeForm(formData: FormData): ConceptoAlistamiento[] {
  const marcados = leerConceptos(formData.getAll("conceptos").map((x) => String(x)));
  if (marcados.length) return marcados;
  const uno = String(formData.get("concepto") ?? "").trim();
  return conceptoValido(uno) ? [uno] : [];
}

function datosOpcionales(
  conceptos: ConceptoAlistamiento[],
  encargado: string,
  transmisionRaw: string,
): { ok: true; transmision: "manual" | "automatico" | "" } | { ok: false; msg: string } {
  const transmision =
    transmisionRaw === "manual" || transmisionRaw === "automatico" ? transmisionRaw : "";
  if (soloOtros(conceptos)) {
    if (transmisionRaw && !transmision) {
      return { ok: false, msg: "Marcá si la transmisión es manual o automática." };
    }
    return { ok: true, transmision };
  }
  if (encargado.length < 2) return { ok: false, msg: "Falta quién registra el movimiento." };
  if (!transmision) return { ok: false, msg: "Marcá si la transmisión es manual o automática." };
  return { ok: true, transmision };
}

export async function subirFotoAlistamientoAction(formData: FormData) {
  const gate = await exigirOperaciones();
  if (!gate.ok) return { ok: false as const, msg: gate.msg };

  const intentoId = String(formData.get("intento_id") ?? "").trim();
  const file = formData.get("foto");
  if (!(file instanceof File) || file.size <= 0) {
    return { ok: false as const, msg: "No llegó ninguna foto." };
  }
  if (file.size > 4_000_000) {
    return { ok: false as const, msg: "La foto pesa demasiado. Volvé a tomarla." };
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const path = await subirUnaFotoAlistamiento(intentoId || "pre", {
      bytes,
      mime: file.type || "image/jpeg",
    });
    return { ok: true as const, path };
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    return {
      ok: false as const,
      msg: /mime|not supported|invalid/i.test(m)
        ? "Ese formato de foto no se puede guardar. Tomala de nuevo con la cámara."
        : m || "No pude subir la foto.",
    };
  }
}

export async function guardarAlistamientoAction(formData: FormData) {
  const gate = await exigirOperaciones();
  if (!gate.ok) return { ok: false as const, msg: gate.msg };

  const intentoId = String(formData.get("intento_id") ?? "").trim().slice(0, 64);
  const vehiculoId = String(formData.get("vehiculo_id") ?? "").trim();
  const conceptos = conceptosDeForm(formData);
  const concepto = conceptos[0];
  const conductor = String(formData.get("conductor") ?? "").trim();
  const encargado = String(formData.get("encargado") ?? "").trim();
  const transmision = String(formData.get("transmision") ?? "").trim();
  const fecha = String(formData.get("fecha") ?? "").trim() || hoyPanama();
  const kmRaw = String(formData.get("km") ?? "").trim().replace(",", ".");
  const aseo = Number(String(formData.get("aseo") ?? "").trim());
  const observacion = String(formData.get("observacion") ?? "").trim();
  const diagnostico = String(formData.get("diagnostico") ?? "").trim();
  const detalleOtros = String(formData.get("detalle_otros") ?? "").trim();

  if (!vehiculoId) return { ok: false as const, msg: "Elegí el carro." };
  if (!concepto) return { ok: false as const, msg: "Marcá al menos un concepto." };
  if (conceptos.includes("mecanica") && diagnostico.length < 2) {
    return { ok: false as const, msg: "En Mecánica escribí la novedad, el diagnóstico o la reparación." };
  }
  if (conceptos.includes("otros") && detalleOtros.length < 2) {
    return { ok: false as const, msg: "En Otros escribí qué se le hizo al carro." };
  }
  const datos = datosOpcionales(conceptos, encargado, transmision);
  if (!datos.ok) return { ok: false as const, msg: datos.msg };
  if (!Number.isFinite(aseo) || aseo < 1 || aseo > 10) {
    return { ok: false as const, msg: "El aseo va de 1 a 10." };
  }
  const km = kmRaw ? Number(kmRaw) : null;
  if (km != null && (!Number.isFinite(km) || km < 0 || km > 800_000)) {
    return { ok: false as const, msg: "El kilometraje no es válido." };
  }
  if (!soloOtros(conceptos) && km == null) {
    return { ok: false as const, msg: "Falta el kilometraje del tablero." };
  }

  const conChecklist = pideChecklist(conceptos);
  const items = ITEMS_ALISTAMIENTO.map((item) => {
    if (!conChecklist) return { id: item.id, ok: true, nota: "" };
    const ok = formData.get(`ok_${item.id}`) === "on";
    const nota = String(formData.get(`nota_${item.id}`) ?? "").trim();
    return { id: item.id, ok, nota };
  });
  const incompleto = items.find((i) => !i.ok && i.nota.length < 2);
  if (incompleto) {
    const label = ITEMS_ALISTAMIENTO.find((i) => i.id === incompleto.id)?.label ?? "un punto";
    return { ok: false as const, msg: `En ${label} escribí la novedad, o marcalo OK.` };
  }

  // Deduplicación: mismo intento o mismo carro + fecha + encargado en los últimos 10 min.
  const duplicado = await buscarAlistamientoDuplicado({
    vehiculoId,
    fecha,
    encargado,
    intentoId,
  });
  if (duplicado) {
    revalidatePath("/operaciones/alistamiento");
    return { ok: true as const, id: duplicado.id, duplicado: true as const };
  }

  const fotosBase = FOTOS_ALISTAMIENTO.map((f) => {
    const pre = String(formData.get(`foto_path_${f.id}`) ?? "").trim();
    const file = formData.get(`foto_${f.id}`);
    return {
      id: f.id,
      label: f.label,
      path: pathValido(pre) ? pre : null,
      file: file instanceof File && file.size > 0 ? file : null,
    };
  });
  const falta = fotosBase.find((f) => !f.path && !f.file);
  if (falta) return { ok: false as const, msg: `Falta la foto de ${falta.label.toLowerCase()}.` };
  if (fotosBase.some((f) => !f.path && (f.file?.size ?? 0) > 4_000_000)) {
    return { ok: false as const, msg: "Una foto pesa demasiado. Volvé a tomarla desde el celular." };
  }

  let extraPaths: string[] = [];
  const rawExtra = String(formData.get("foto_novedad_paths") ?? "").trim();
  if (rawExtra) {
    try {
      const arr = JSON.parse(rawExtra);
      if (Array.isArray(arr)) {
        extraPaths = arr.filter((x): x is string => typeof x === "string" && pathValido(x));
      }
    } catch {
      extraPaths = [];
    }
  }
  const extraFiles = formData
    .getAll("foto_novedad")
    .filter((x): x is File => x instanceof File && x.size > 0);
  const hayNovedad = items.some((i) => !i.ok);
  if (hayNovedad && extraPaths.length === 0 && extraFiles.length === 0) {
    return { ok: false as const, msg: "Hay una novedad. Subí la foto de esa novedad." };
  }
  if (extraFiles.some((f) => f.size > 4_000_000)) {
    return { ok: false as const, msg: "Una foto de la novedad pesa demasiado. Volvé a tomarla." };
  }

  const fotosYaListas: FotoAlistamiento[] = [
    ...fotosBase.filter((f) => f.path).map((f) => ({ etiqueta: f.label, path: f.path! })),
    ...extraPaths.map((path, i) => ({
      etiqueta: extraPaths.length > 1 ? `Novedad ${i + 1}` : "Novedad",
      path,
    })),
  ];
  const pendientesPorSubir = [
    ...fotosBase.filter((f) => !f.path && f.file).map((f) => ({ file: f.file!, etiqueta: f.label })),
    ...extraFiles.map((file, i) => ({
      file,
      etiqueta: extraFiles.length + extraPaths.length > 1 ? `Novedad ${extraPaths.length + i + 1}` : "Novedad",
    })),
  ];

  const fichaBase: Alistamiento = {
    v: 1,
    ...(intentoId ? { intentoId } : {}),
    concepto,
    conceptos,
    conductor,
    encargado,
    transmision: datos.transmision,
    aseo: Math.round(aseo),
    multaAseo: formData.get("multa_aseo") === "on",
    observacion,
    ...(diagnostico ? { diagnostico } : {}),
    ...(detalleOtros ? { detalleOtros } : {}),
    items,
    fotos: pendientesPorSubir.length === 0 ? fotosYaListas : [],
  };

  const guardado = await guardarAlistamiento({
    vehiculoId,
    fecha,
    km: km == null ? null : Math.round(km),
    ficha: fichaBase,
  });
  if (!guardado.ok) return guardado;

  if (pendientesPorSubir.length > 0) {
    try {
      const buffers = await Promise.all(
        pendientesPorSubir.map(async (f) => ({
          bytes: Buffer.from(await f.file.arrayBuffer()),
          mime: f.file.type || "image/jpeg",
          etiqueta: f.etiqueta,
        })),
      );
      const subidas = await subirFotosAlistamiento(guardado.id, buffers);
      const todas = [...fotosYaListas, ...subidas];
      const puesto = await ponerFotosAlistamiento(guardado.id, { ...fichaBase, fotos: todas });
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
  }

  revalidatePath("/operaciones/alistamiento");
  revalidatePath(`/operaciones/alistamiento/${guardado.id}`);
  revalidatePath("/operaciones/hoja-vida");
  revalidatePath(`/operaciones/hoja-vida/${vehiculoId}`);
  revalidatePath("/operaciones/agenda");
  revalidatePath("/operaciones/mantenimiento");
  revalidatePath("/operaciones");
  return { ok: true as const, id: guardado.id, duplicado: false as const };
}

export async function eliminarAlistamientoAction(input: {
  id: string;
  motivo: string;
  confirmado: boolean;
}) {
  const gate = await exigirOperaciones();
  if (!gate.ok) return { ok: false as const, msg: gate.msg };

  const id = String(input.id ?? "").trim();
  const motivo = String(input.motivo ?? "").trim();
  if (!id) return { ok: false as const, msg: "Falta el identificador del movimiento." };
  if (motivo.length < 5) {
    return { ok: false as const, msg: "Escribí el motivo de la eliminación (mínimo 5 caracteres)." };
  }
  if (!input.confirmado) {
    return { ok: false as const, msg: "Falta la segunda confirmación para eliminar." };
  }

  const res = await eliminarAlistamientoConMotivo({
    id,
    motivo,
    eliminadoPor: gate.usuario,
  });
  if (!res.ok) return res;

  revalidatePath("/operaciones/alistamiento");
  revalidatePath("/operaciones/hoja-vida");
  revalidatePath(`/operaciones/hoja-vida/${res.vehiculoId}`);
  return { ok: true as const };
}

export async function actualizarAlistamientoAction(formData: FormData) {
  const gate = await exigirOperaciones();
  if (!gate.ok) return { ok: false as const, msg: gate.msg };

  const id = String(formData.get("id") ?? "").trim();
  if (!id) return { ok: false as const, msg: "Falta el identificador del movimiento." };
  const existente = await alistamientoDe(id);
  if (!existente) return { ok: false as const, msg: "Ese movimiento ya no existe." };

  const vehiculoId = String(formData.get("vehiculo_id") ?? "").trim();
  const conceptos = conceptosDeForm(formData);
  const concepto = conceptos[0];
  const conductor = String(formData.get("conductor") ?? "").trim();
  const encargado = String(formData.get("encargado") ?? "").trim();
  const transmision = String(formData.get("transmision") ?? "").trim();
  const fecha = String(formData.get("fecha") ?? "").trim() || hoyPanama();
  const kmRaw = String(formData.get("km") ?? "").trim().replace(",", ".");
  const aseo = Number(String(formData.get("aseo") ?? "").trim());
  const observacion = String(formData.get("observacion") ?? "").trim();
  const diagnostico = String(formData.get("diagnostico") ?? "").trim();
  const detalleOtros = String(formData.get("detalle_otros") ?? "").trim();

  if (!vehiculoId) return { ok: false as const, msg: "Elegí el carro." };
  if (!concepto) return { ok: false as const, msg: "Marcá al menos un concepto." };
  if (conceptos.includes("mecanica") && diagnostico.length < 2) {
    return { ok: false as const, msg: "En Mecánica escribí la novedad, el diagnóstico o la reparación." };
  }
  if (conceptos.includes("otros") && detalleOtros.length < 2) {
    return { ok: false as const, msg: "En Otros escribí qué se le hizo al carro." };
  }
  const datos = datosOpcionales(conceptos, encargado, transmision);
  if (!datos.ok) return { ok: false as const, msg: datos.msg };
  if (!Number.isFinite(aseo) || aseo < 1 || aseo > 10) {
    return { ok: false as const, msg: "El aseo va de 1 a 10." };
  }
  const km = kmRaw ? Number(kmRaw) : null;
  if (km != null && (!Number.isFinite(km) || km < 0 || km > 800_000)) {
    return { ok: false as const, msg: "El kilometraje no es válido." };
  }
  if (!soloOtros(conceptos) && km == null) {
    return { ok: false as const, msg: "Falta el kilometraje del tablero." };
  }

  const conChecklist = pideChecklist(conceptos);
  const items = ITEMS_ALISTAMIENTO.map((item) => {
    if (!conChecklist) return { id: item.id, ok: true, nota: "" };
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
    const pre = String(formData.get(`foto_path_${f.id}`) ?? "").trim();
    return { id: f.id, label: f.label, path: pathValido(pre) ? pre : null };
  });
  const falta = fotosBase.find((f) => !f.path);
  if (falta) return { ok: false as const, msg: `Falta la foto de ${falta.label.toLowerCase()}.` };

  let extraPaths: string[] = [];
  const rawExtra = String(formData.get("foto_novedad_paths") ?? "").trim();
  if (rawExtra) {
    try {
      const arr = JSON.parse(rawExtra);
      if (Array.isArray(arr)) {
        extraPaths = arr.filter((x): x is string => typeof x === "string" && pathValido(x));
      }
    } catch {
      extraPaths = [];
    }
  }
  const hayNovedad = items.some((i) => !i.ok);
  if (hayNovedad && extraPaths.length === 0) {
    return { ok: false as const, msg: "Hay una novedad. Subí la foto de esa novedad." };
  }

  const fotos: FotoAlistamiento[] = [
    ...fotosBase.map((f) => ({ etiqueta: f.label, path: f.path! })),
    ...extraPaths.map((path, i) => ({
      etiqueta: extraPaths.length > 1 ? `Novedad ${i + 1}` : "Novedad",
      path,
    })),
  ];

  const ficha: Alistamiento = {
    v: 1,
    ...(existente.ficha.intentoId ? { intentoId: existente.ficha.intentoId } : {}),
    concepto,
    conceptos,
    conductor,
    encargado,
    transmision: datos.transmision,
    aseo: Math.round(aseo),
    multaAseo: formData.get("multa_aseo") === "on",
    observacion,
    ...(diagnostico ? { diagnostico } : {}),
    ...(detalleOtros ? { detalleOtros } : {}),
    items,
    fotos,
  };

  const actualizado = await actualizarAlistamiento({
    id,
    vehiculoId,
    fecha,
    km: km == null ? null : Math.round(km),
    ficha,
  });
  if (!actualizado.ok) return actualizado;

  revalidatePath("/operaciones/alistamiento");
  revalidatePath(`/operaciones/alistamiento/${id}`);
  revalidatePath("/operaciones/hoja-vida");
  revalidatePath(`/operaciones/hoja-vida/${existente.vehiculoId}`);
  revalidatePath("/operaciones/agenda");
  revalidatePath("/operaciones/mantenimiento");
  revalidatePath("/operaciones");
  if (vehiculoId !== existente.vehiculoId) {
    revalidatePath(`/operaciones/hoja-vida/${vehiculoId}`);
  }
  return { ok: true as const, id };
}
