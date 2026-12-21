// Actividades de una visita de taller. Una cita puede dejar varias:
// mantenimiento, revisión, kit, ATF, cambio de aceite, chapistería u otros.

import type { TipoCitaTaller } from "./agenda";

export const ACTIVIDADES_TALLER = [
  { id: "mantenimiento", label: "Mantenimiento" },
  { id: "revision", label: "Revisión" },
  { id: "kit", label: "Kit de tiempos" },
  { id: "atf", label: "Aceite ATF" },
  { id: "cambio_aceite", label: "Cambio de aceite" },
  { id: "chapisteria", label: "Chapistería" },
  { id: "otro", label: "Otros" },
] as const;

export type ActividadTaller = (typeof ACTIVIDADES_TALLER)[number]["id"];

const IDS = new Set<string>(ACTIVIDADES_TALLER.map((a) => a.id));

export function esActividadTaller(v: string): v is ActividadTaller {
  return IDS.has(v);
}

export function etiquetaActividad(id: string): string {
  return ACTIVIDADES_TALLER.find((a) => a.id === id)?.label ?? id;
}

export function etiquetasActividades(ids: readonly string[]): string {
  return ids.map(etiquetaActividad).join(" · ");
}

/** La cita trae un tipo. Al registrar, esa actividad queda marcada. */
export function actividadDeTipoCita(tipo: string): ActividadTaller {
  if (tipo === "mantenimiento_6000") return "mantenimiento";
  if (tipo === "revision_mensual") return "revision";
  if (tipo === "kit_tiempos") return "kit";
  if (tipo === "atf") return "atf";
  return "otro";
}

export function tipoRegistroDeActividad(
  actividad: ActividadTaller,
): TipoCitaTaller | "cambio_aceite" | "chapisteria" | "otro" {
  if (actividad === "mantenimiento") return "mantenimiento_6000";
  if (actividad === "revision") return "revision_mensual";
  if (actividad === "kit") return "kit_tiempos";
  if (actividad === "atf") return "atf";
  if (actividad === "cambio_aceite") return "cambio_aceite";
  if (actividad === "chapisteria") return "chapisteria";
  return "otro";
}

export function leerActividades(raw: unknown): ActividadTaller[] {
  const lista = Array.isArray(raw) ? raw : [];
  const out: ActividadTaller[] = [];
  for (const item of lista) {
    const id = String(item ?? "").trim();
    if (!esActividadTaller(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

export function actividadesDeFormData(fd: FormData): ActividadTaller[] {
  return leerActividades(fd.getAll("actividades").map((x) => String(x)));
}

/** Tipo que queda en el registro: el de la cita si se hizo, si no el primero. */
export function tipoRegistroDeVisita(
  tipoCita: string,
  actividades: readonly ActividadTaller[],
): TipoCitaTaller | "cambio_aceite" | "chapisteria" | "otro" {
  const deCita = actividadDeTipoCita(tipoCita);
  if (actividades.includes(deCita)) return tipoRegistroDeActividad(deCita);
  const primera = actividades[0];
  return primera ? tipoRegistroDeActividad(primera) : tipoRegistroDeActividad(deCita);
}

export function visitaPideKm(actividades: readonly ActividadTaller[]): boolean {
  return actividades.includes("mantenimiento") || actividades.includes("kit");
}

export function visitaPideFotos(actividades: readonly ActividadTaller[]): boolean {
  return actividades.some((a) => a !== "mantenimiento");
}

export function visitaPideKit(actividades: readonly ActividadTaller[]): boolean {
  return actividades.includes("kit");
}
