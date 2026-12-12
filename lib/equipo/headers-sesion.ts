/** Headers que el middleware deja tras verificar sesión. No fiarse de los del cliente. */
export const HDR_EQUIPO = {
  id: "x-al-equipo-id",
  email: "x-al-equipo-email",
  nombre: "x-al-equipo-nombre",
  rol: "x-al-equipo-rol",
} as const;

export function limpiarHeadersEquipo(h: Headers) {
  for (const k of Object.values(HDR_EQUIPO)) h.delete(k);
}

export function escribirHeadersEquipo(
  h: Headers,
  equipo: { id: string; email: string; nombre: string; rol: string },
) {
  limpiarHeadersEquipo(h);
  h.set(HDR_EQUIPO.id, equipo.id);
  h.set(HDR_EQUIPO.email, encodeURIComponent(equipo.email));
  h.set(HDR_EQUIPO.nombre, encodeURIComponent(equipo.nombre));
  h.set(HDR_EQUIPO.rol, equipo.rol);
}
