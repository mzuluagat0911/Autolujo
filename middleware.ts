import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { casaDe, parseRol, puedeVerRuta } from "@/lib/equipo/modulos";
import { escribirHeadersEquipo, limpiarHeadersEquipo } from "@/lib/equipo/headers-sesion";

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return NextResponse.next();

  const requestHeaders = new Headers(req.headers);
  // Nunca confiar en headers de equipo que venga el cliente.
  limpiarHeadersEquipo(requestHeaders);

  let res = NextResponse.next({ request: { headers: requestHeaders } });
  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll() {
        return req.cookies.getAll();
      },
      setAll(list) {
        for (const c of list) req.cookies.set(c.name, c.value);
        res = NextResponse.next({ request: { headers: requestHeaders } });
        for (const c of list) res.cookies.set(c.name, c.value, c.options);
      },
    },
  });

  // Sin migración / sin admin aún: no cerramos la plataforma.
  const { data: locked, error: lockErr } = await supabase.rpc("equipo_requiere_sesion");
  if (lockErr || locked !== true) return res;

  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    const dest = req.nextUrl.clone();
    dest.pathname = "/ingreso";
    dest.searchParams.set("next", path);
    return NextResponse.redirect(dest);
  }

  const { data: row } = await supabase
    .from("equipo")
    .select("rol, activo, nombre, email")
    .eq("id", data.user.id)
    .maybeSingle();
  const eq = row as { rol?: string; activo?: boolean; nombre?: string; email?: string } | null;
  if (!eq?.activo) {
    const dest = req.nextUrl.clone();
    dest.pathname = "/ingreso";
    dest.searchParams.set("next", path);
    return NextResponse.redirect(dest);
  }

  const rol = eq.rol ?? "";
  const modulos = parseRol(rol);
  if (!puedeVerRuta(modulos, path)) {
    return NextResponse.redirect(new URL(casaDe(modulos), req.url));
  }

  escribirHeadersEquipo(requestHeaders, {
    id: data.user.id,
    email: eq.email ?? data.user.email ?? "",
    nombre: eq.nombre ?? "",
    rol,
  });

  const cookies = res.cookies.getAll();
  const out = NextResponse.next({ request: { headers: requestHeaders } });
  for (const c of cookies) {
    out.cookies.set(c.name, c.value);
  }
  return out;
}

export const config = {
  // Solo el panel. Landing, login, WhatsApp y crons no pagan esta función.
  matcher: [
    "/admin",
    "/admin/:path*",
    "/cartera",
    "/cartera/:path*",
    "/comercial",
    "/comercial/:path*",
    "/operaciones",
    "/operaciones/:path*",
    "/seguros",
    "/seguros/:path*",
    "/usuarios",
    "/usuarios/:path*",
    "/administrativo",
    "/administrativo/:path*",
  ],
};
