import { cache } from "react";
import { headers } from "next/headers";
import { createAuthSupabase } from "@/lib/supabase/auth";
import { createServerSupabase } from "@/lib/supabase/server";
import { HDR_EQUIPO } from "./headers-sesion";
import { parseRol } from "./modulos";
import type { SesionEquipo } from "./tipos";

function fila(r: { id: string; email: string; nombre: string; rol: string; activo: boolean }): SesionEquipo | null {
  if (!r.activo) return null;
  return { id: r.id, email: r.email, nombre: r.nombre, modulos: parseRol(r.rol) };
}

function desdeHeaders(h: Headers): SesionEquipo | null {
  const id = h.get(HDR_EQUIPO.id);
  const rol = h.get(HDR_EQUIPO.rol);
  if (!id || rol === null) return null;
  const email = decodeURIComponent(h.get(HDR_EQUIPO.email) ?? "");
  const nombre = decodeURIComponent(h.get(HDR_EQUIPO.nombre) ?? "");
  return { id, email, nombre, modulos: parseRol(rol) };
}

export const sesionEquipo = cache(async function sesionEquipo(): Promise<SesionEquipo | null> {
  try {
    // El middleware ya validó getUser + equipo: no repetir round-trips.
    const h = await headers();
    const desdeMw = desdeHeaders(h);
    if (desdeMw) return desdeMw;

    const auth = await createAuthSupabase();
    const { data } = await auth.auth.getUser();
    if (!data.user) return null;
    const sb = createServerSupabase();
    const { data: row } = await sb
      .from("equipo")
      .select("id, email, nombre, rol, activo")
      .eq("id", data.user.id)
      .maybeSingle();
    if (!row) return null;
    return fila(row as { id: string; email: string; nombre: string; rol: string; activo: boolean });
  } catch {
    return null;
  }
});

export async function hayEquipo(): Promise<boolean> {
  try {
    const sb = createServerSupabase();
    const { count, error } = await sb.from("equipo").select("id", { count: "exact", head: true });
    if (error) return false;
    return (count ?? 0) > 0;
  } catch {
    return false;
  }
}
