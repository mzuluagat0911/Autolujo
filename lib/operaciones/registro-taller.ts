// Registro de visita de taller. Misma ficha para Agenda web y (luego) WA Néstor.

import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama, sumarDias } from "@/lib/cartera/fecha";
import { DIAS_REVISION_MENSUAL } from "./alertas";
import { etiquetaSedeTaller, type SedeTaller } from "./sede-entrega";
import type { TipoCitaTaller } from "./agenda";
import {
  actividadDeTipoCita,
  etiquetasActividades,
  leerActividades,
  tipoRegistroDeActividad,
  tipoRegistroDeVisita,
  visitaPideFotos,
  visitaPideKit,
  visitaPideKm,
  type ActividadTaller,
} from "./actividades-taller";
import { anclaAvanza, cerrarCitasAbiertas } from "./ancla-visita";
import { extensionFoto, tipoFoto } from "./foto-archivo";

export const ITEMS_FULL = [
  { id: "filtro_ac", label: "Filtro de A/C", campo: "full_filtro_ac" },
  { id: "filtro_motor", label: "Filtro de motor", campo: "full_filtro_motor" },
  { id: "filtro_aceite", label: "Filtro de aceite", campo: "full_filtro_aceite" },
  { id: "cuartos_aceite", label: "4 cuartos de aceite", campo: "full_cuartos_aceite" },
  { id: "ajuste_liquidos", label: "Ajuste de líquidos", campo: "full_ajuste_liquidos" },
] as const;

export const ITEMS_KIT_DEFAULT = [
  "Aceite de transmisión",
  "Filtro de transmisión",
  "Bujías",
  "Cables de bujías",
  "Correa de servicio",
  "Tacos de freno",
  "Tapa de radiador",
  "Ajuste y limpieza a las bandas de freno",
  "Limpieza al cuerpo de aceleración",
] as const;

export const PRECIO_KIT_MANUAL = 212;
export const PRECIO_KIT_AUTO = 234;
export const FOTOS_MINIMAS = 1;

export function mensajeFotosMinimas(deKit = false): string {
  const fotos = FOTOS_MINIMAS === 1 ? "1 foto" : `${FOTOS_MINIMAS} fotos`;
  return deKit ? `Subí al menos ${fotos} del kit.` : `Subí al menos ${fotos}.`;
}

const BUCKET = "comprobantes";

export type InputRegistroTaller = {
  citaId?: string | null;
  vehiculoId: string;
  clienteId?: string | null;
  tipo: TipoCitaTaller | "atf" | "cambio_aceite" | "chapisteria" | "otro";
  /** Lo hecho en esta visita. Si viene vacío, se usa el tipo de la cita. */
  actividades?: ActividadTaller[];
  fecha: string;
  sucursal: SedeTaller;
  km?: number | null;
  asistencia?: "llego" | "no_llego" | "cancelada";
  // FULL
  fullFiltroAc?: boolean;
  fullFiltroMotor?: boolean;
  fullFiltroAceite?: boolean;
  fullCuartosAceite?: boolean;
  fullAjusteLiquidos?: boolean;
  promoGratis?: boolean;
  montoCobrado?: number | null;
  stickerOk?: boolean;
  carroLimpio?: boolean | null;
  // Kit
  transmision?: "manual" | "automatico" | null;
  montoClienteKit?: number | null;
  itemsKit?: string[];
  // Mecánica
  trabajo?: string | null;
  operativo?: boolean | null;
  costoEdison?: number | null;
  comentario?: string | null;
  avisoCarteraMulta?: boolean;
  motivoMulta?: string | null;
  origen?: "agenda_web" | "whatsapp_nestor";
  creadoPor?: string | null;
  /** Paths ya subidos a storage, o se suben desde `fotos`. */
  fotoPaths?: { path: string; esSticker?: boolean }[];
};

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function precioListaKit(transmision: "manual" | "automatico"): number {
  return transmision === "manual" ? PRECIO_KIT_MANUAL : PRECIO_KIT_AUTO;
}

/** Al cerrar un kit, la próxima marca queda 60.000 km después, en la misma escala del tablero. */
async function anclarKitHecho(
  sb: ReturnType<typeof createServerSupabase>,
  vehiculoId: string,
  fecha: string,
  km: number,
) {
  const { data } = await sb.from("vehiculos").select("km_actual").eq("id", vehiculoId).maybeSingle();
  const actual = (data as { km_actual: number | null } | null)?.km_actual;
  if (actual != null && Math.abs(km - Number(actual)) > 15_000) return;
  const redondo = Math.round(km);
  await sb
    .from("vehiculo_eventos")
    .delete()
    .eq("vehiculo_id", vehiculoId)
    .eq("origen", "informe")
    .in("titulo", ["Próximo kit", "Tablero informe"]);
  await sb.from("vehiculo_eventos").insert([
    {
      vehiculo_id: vehiculoId,
      fecha,
      tipo: "mantenimiento",
      titulo: "Próximo kit",
      km: redondo + 60_000,
      detalle: "Siguiente marca: kit hecho + 60.000 km",
      origen: "informe",
    },
    {
      vehiculo_id: vehiculoId,
      fecha,
      tipo: "otro",
      titulo: "Tablero informe",
      km: redondo,
      origen: "informe",
    },
  ]);
  await sb.from("vehiculos").update({ km_actual: redondo }).eq("id", vehiculoId);
}

export async function guardarRegistroTaller(
  input: InputRegistroTaller,
): Promise<{ ok: true; id: string; msg: string; proximaFecha: string | null } | { ok: false; msg: string }> {
  const vehiculoId = String(input.vehiculoId ?? "").trim();
  const fecha = String(input.fecha ?? "").trim();
  const tipo = input.tipo;
  const sucursal = input.sucursal;
  if (!vehiculoId) return { ok: false, msg: "Falta el carro." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, msg: "Fecha inválida." };
  if (sucursal !== "juan_diaz" && sucursal !== "chorrera") {
    return { ok: false, msg: "Indicá la sede (Juan Díaz o La Chorrera)." };
  }

  const asistencia = input.asistencia ?? "llego";
  const km = input.km != null && Number.isFinite(input.km) ? Math.round(Number(input.km)) : null;
  const fotos = input.fotoPaths ?? [];
  const llegoYTrabajo = asistencia === "llego";
  const actividades = leerActividades(input.actividades);
  const hechas = actividades.length ? actividades : [actividadDeTipoCita(tipo)];
  const tipoRegistro = tipoRegistroDeVisita(tipo, hechas);

  if (llegoYTrabajo && hechas.length === 0) {
    return { ok: false, msg: "Marcá al menos una actividad." };
  }
  if (llegoYTrabajo && hechas.includes("otro") && !input.comentario?.trim() && !input.trabajo?.trim()) {
    return { ok: false, msg: "En Otros, escribí qué se le hizo al carro." };
  }

  if (llegoYTrabajo && visitaPideKm(hechas) && km == null) {
    return { ok: false, msg: "Falta el kilometraje del tablero." };
  }

  if (llegoYTrabajo && visitaPideKit(hechas)) {
    if (input.transmision !== "manual" && input.transmision !== "automatico") {
      return { ok: false, msg: "Indicá si el kit es manual o automático." };
    }
    if (input.montoClienteKit == null || !(Number(input.montoClienteKit) >= 0)) {
      return { ok: false, msg: "Indicá cuánto asume el cliente del kit." };
    }
    if (fotos.length < FOTOS_MINIMAS) {
      return { ok: false, msg: mensajeFotosMinimas(true) };
    }
  }

  if (llegoYTrabajo && visitaPideFotos(hechas) && fotos.length < FOTOS_MINIMAS) {
    return { ok: false, msg: mensajeFotosMinimas() };
  }

  const sb = createServerSupabase();
  if (input.citaId) {
    const { data: ya } = await sb
      .from("registros_taller")
      .select("id")
      .eq("cita_id", input.citaId)
      .limit(1)
      .maybeSingle();
    if (ya) return { ok: false, msg: "Esa cita ya tiene el registro guardado." };
  }
  let proximaFecha: string | null = null;
  const transmision = input.transmision ?? null;
  const precioLista = transmision ? precioListaKit(transmision) : null;
  const promo = !!input.promoGratis;
  const montoCobrado = promo
    ? 0
    : input.montoCobrado != null
      ? r2(Number(input.montoCobrado))
      : null;

  const { data: reg, error } = await sb
    .from("registros_taller")
    .insert({
      cita_id: input.citaId ?? null,
      vehiculo_id: vehiculoId,
      cliente_id: input.clienteId ?? null,
      tipo: tipoRegistro,
      actividades: hechas,
      fecha,
      sucursal,
      km,
      asistencia,
      full_filtro_ac: !!input.fullFiltroAc,
      full_filtro_motor: !!input.fullFiltroMotor,
      full_filtro_aceite: !!input.fullFiltroAceite,
      full_cuartos_aceite: !!input.fullCuartosAceite,
      full_ajuste_liquidos: !!input.fullAjusteLiquidos,
      promo_gratis: promo,
      monto_cobrado: montoCobrado,
      sticker_ok: !!input.stickerOk,
      carro_limpio: input.carroLimpio ?? null,
      transmision,
      precio_lista_kit: precioLista,
      monto_cliente_kit: input.montoClienteKit != null ? r2(Number(input.montoClienteKit)) : null,
      items_kit: input.itemsKit ?? [],
      trabajo: input.trabajo?.trim() || null,
      operativo: input.operativo ?? null,
      costo_edison: input.costoEdison != null ? r2(Number(input.costoEdison)) : null,
      comentario: input.comentario?.trim() || null,
      aviso_cartera_multa: !!input.avisoCarteraMulta,
      motivo_multa: input.motivoMulta?.trim() || null,
      origen: input.origen ?? "agenda_web",
      creado_por: input.creadoPor ?? null,
      updated_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error || !reg) {
    if (/actividades|registros_taller_tipo_check/i.test(error?.message ?? "")) {
      return { ok: false, msg: "Falta aplicar la migración 0074 (actividades de la visita)." };
    }
    if (/registros_taller|schema cache/i.test(error?.message ?? "")) {
      return { ok: false, msg: "Falta aplicar la migración 0059 (registros de taller)." };
    }
    return { ok: false, msg: error?.message ?? "No pude guardar el registro." };
  }

  const registroId = (reg as { id: string }).id;
  if (fotos.length) {
    const rows = fotos.map((f) => ({
      registro_id: registroId,
      path: f.path,
      es_sticker: !!f.esSticker,
    }));
    const { error: fErr } = await sb.from("registros_taller_fotos").insert(rows);
    if (fErr) {
      await sb.from("registros_taller").delete().eq("id", registroId);
      return { ok: false, msg: "Las fotos no quedaron ligadas al registro. Volvé a guardar." };
    }
  }

  // Anclas + hoja de vida solo si llegó y se atendió. Cada actividad deja su evento.
  if (llegoYTrabajo) {
    const lugar = etiquetaSedeTaller(sucursal);
    const detalle = input.comentario?.trim() || null;
    const origen = input.origen ?? "agenda_web";

    async function borrarRegistro() {
      await sb.from("registros_taller_fotos").delete().eq("registro_id", registroId);
      await sb.from("registros_taller").delete().eq("id", registroId);
    }

    const { data: carroAncla } = await sb
      .from("vehiculos")
      .select("fecha_ultima_revision, fecha_ultimo_mantenimiento")
      .eq("id", vehiculoId)
      .maybeSingle();
    const anclas = carroAncla as {
      fecha_ultima_revision: string | null;
      fecha_ultimo_mantenimiento: string | null;
    } | null;

    if (hechas.includes("revision")) {
      proximaFecha = sumarDias(fecha, DIAS_REVISION_MENSUAL);
      if (anclaAvanza(fecha, anclas?.fecha_ultima_revision)) {
        const { error: anclaErr } = await sb
          .from("vehiculos")
          .update({ fecha_ultima_revision: fecha })
          .eq("id", vehiculoId);
        if (anclaErr) {
          await borrarRegistro();
          return {
            ok: false,
            msg: `El registro no ancló la revisión: ${anclaErr.message}. Volvé a guardar.`,
          };
        }
      }
      const { error: evErr } = await sb.from("vehiculo_eventos").insert({
        vehiculo_id: vehiculoId,
        fecha,
        tipo: "revision",
        titulo: "Revisión mensual",
        detalle: detalle || "Revisión mensual atendida",
        lugar,
        km,
        origen,
      });
      if (evErr) {
        console.error("[registro-taller] evento revisión", evErr.message);
      }
    }

    if (hechas.includes("mantenimiento")) {
      if (anclaAvanza(fecha, anclas?.fecha_ultimo_mantenimiento)) {
        const patch: Record<string, unknown> = { fecha_ultimo_mantenimiento: fecha };
        if (km != null) patch.km_ultimo_mantenimiento = km;
        const { error: anclaErr } = await sb.from("vehiculos").update(patch).eq("id", vehiculoId);
        if (anclaErr) {
          await borrarRegistro();
          return {
            ok: false,
            msg: `El FULL no ancló el km/fecha: ${anclaErr.message}. Volvé a guardar.`,
          };
        }
      }
      await sb.from("vehiculo_eventos").insert({
        vehiculo_id: vehiculoId,
        fecha,
        tipo: "mantenimiento",
        titulo: "Mantenimiento 6.000 km (FULL)",
        detalle:
          detalle ||
          "FULL: filtros A/C, motor, aceite · 4 cuartos · ajuste líquidos" +
            (promo ? " · promo gratis" : ""),
        lugar,
        km,
        valor: montoCobrado,
        origen,
      });
    }

    if (hechas.includes("kit")) {
      if (km != null) await anclarKitHecho(sb, vehiculoId, fecha, km);
      await sb.from("vehiculo_eventos").insert({
        vehiculo_id: vehiculoId,
        fecha,
        tipo: "mantenimiento",
        titulo: `Kit de tiempos (${transmision})`,
        detalle:
          detalle ||
          `Lista $${precioLista}. Cliente asume $${r2(Number(input.montoClienteKit ?? 0))}.`,
        lugar,
        km,
        valor: input.montoClienteKit != null ? r2(Number(input.montoClienteKit)) : precioLista,
        origen,
      });
    }

    if (hechas.includes("atf")) {
      await sb.from("vehiculo_eventos").insert({
        vehiculo_id: vehiculoId,
        fecha,
        tipo: "mantenimiento",
        titulo: "Aceite ATF (50.000)",
        detalle: detalle || input.trabajo?.trim() || "ATF + filtro",
        lugar,
        km,
        valor: montoCobrado,
        origen,
      });
    }

    if (hechas.includes("cambio_aceite")) {
      await sb.from("vehiculo_eventos").insert({
        vehiculo_id: vehiculoId,
        fecha,
        tipo: "mantenimiento",
        titulo: "Cambio de aceite",
        detalle: detalle || input.trabajo?.trim() || "Cambio de aceite",
        lugar,
        km,
        origen,
      });
    }

    if (hechas.includes("chapisteria")) {
      await sb.from("vehiculo_eventos").insert({
        vehiculo_id: vehiculoId,
        fecha,
        tipo: "chapisteria",
        titulo: "Chapistería",
        detalle: (detalle || input.trabajo?.trim() || "Trabajo de chapistería").slice(0, 500),
        lugar,
        km,
        valor: input.costoEdison ?? null,
        origen,
      });
    }

    if (hechas.includes("otro")) {
      await sb.from("vehiculo_eventos").insert({
        vehiculo_id: vehiculoId,
        fecha,
        tipo: "novedad",
        titulo: tipo === "mecanica" && hechas.length === 1 ? "Cita mecánica" : "Otros",
        detalle: (detalle || input.trabajo || "Trabajo de taller").slice(0, 500),
        lugar,
        km,
        valor: input.costoEdison ?? null,
        origen,
      });
    }

    await sb.from("registros_taller").update({ proxima_fecha: proximaFecha }).eq("id", registroId);
  }

  if (input.citaId) {
    const { error: citaErr } = await sb
      .from("citas_taller")
      .update({
        estado: asistencia === "llego" ? "hecha" : asistencia,
        km_al_atender: km,
        proxima_fecha: proximaFecha,
        atendido_at: new Date().toISOString(),
        actualizado_por: input.creadoPor ?? null,
        updated_at: new Date().toISOString(),
        comentario: input.comentario?.trim() || undefined,
      })
      .eq("id", input.citaId);
    if (citaErr) {
      return {
        ok: false,
        msg: `Registro guardado, pero la cita no pasó a hecha: ${citaErr.message}. Revisá la agenda.`,
      };
    }
    if (asistencia === "llego") {
      const tiposCerrar = new Set<string>([tipo]);
      for (const actividad of hechas) {
        const tipoActividad = tipoRegistroDeActividad(actividad);
        if (
          tipoActividad === "revision_mensual" ||
          tipoActividad === "mantenimiento_6000" ||
          tipoActividad === "kit_tiempos" ||
          tipoActividad === "atf"
        ) {
          tiposCerrar.add(tipoActividad);
        }
      }
      if (tipo === "mecanica") tiposCerrar.add("mecanica");
      await cerrarCitasAbiertas({
        vehiculoId,
        tipos: [...tiposCerrar],
        km,
        exceptoId: input.citaId,
      });
    }
  }

  const multa = input.avisoCarteraMulta
    ? " Aviso a Cartera por multa marcado."
    : "";
  const hechasTxt = etiquetasActividades(hechas);
  const msg = llegoYTrabajo
    ? proximaFecha
      ? `${hechasTxt}. Quedó en la hoja de vida. Próxima revisión ~ ${proximaFecha.split("-").reverse().join("/")}.${multa}`
      : hechas.includes("mantenimiento")
        ? `${hechasTxt}. Quedó en la hoja de vida. El próximo FULL sale por km.${multa}`
        : `${hechasTxt}. Quedó en la hoja de vida.${multa}`
    : `Asistencia registrada (${asistencia}).${multa}`;

  return { ok: true, id: registroId, msg, proximaFecha };
}

export type FichaRegistroTaller = {
  id: string | null;
  km: number | null;
  fullFiltroAc: boolean;
  fullFiltroMotor: boolean;
  fullFiltroAceite: boolean;
  fullCuartosAceite: boolean;
  fullAjusteLiquidos: boolean;
  promoGratis: boolean;
  montoCobrado: number | null;
  stickerOk: boolean;
  carroLimpio: boolean | null;
  comentario: string | null;
  fotos: number;
};

/** Lo ya guardado de esa cita, para completar checklist, sticker y fotos. */
export async function leerRegistroDeCita(citaId: string): Promise<FichaRegistroTaller | null> {
  const id = citaId.trim();
  if (!id) return null;
  const sb = createServerSupabase();
  const { data } = await sb
    .from("registros_taller")
    .select(
      "id, km, full_filtro_ac, full_filtro_motor, full_filtro_aceite, full_cuartos_aceite, full_ajuste_liquidos, promo_gratis, monto_cobrado, sticker_ok, carro_limpio, comentario",
    )
    .eq("cita_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const row = data as {
    id: string;
    km: number | null;
    full_filtro_ac: boolean | null;
    full_filtro_motor: boolean | null;
    full_filtro_aceite: boolean | null;
    full_cuartos_aceite: boolean | null;
    full_ajuste_liquidos: boolean | null;
    promo_gratis: boolean | null;
    monto_cobrado: number | null;
    sticker_ok: boolean | null;
    carro_limpio: boolean | null;
    comentario: string | null;
  };
  const { count } = await sb
    .from("registros_taller_fotos")
    .select("id", { count: "exact", head: true })
    .eq("registro_id", row.id);
  return {
    id: row.id,
    km: row.km,
    fullFiltroAc: !!row.full_filtro_ac,
    fullFiltroMotor: !!row.full_filtro_motor,
    fullFiltroAceite: !!row.full_filtro_aceite,
    fullCuartosAceite: !!row.full_cuartos_aceite,
    fullAjusteLiquidos: !!row.full_ajuste_liquidos,
    promoGratis: !!row.promo_gratis,
    montoCobrado: row.monto_cobrado != null ? Number(row.monto_cobrado) : null,
    stickerOk: !!row.sticker_ok,
    carroLimpio: row.carro_limpio,
    comentario: row.comentario,
    fotos: count ?? 0,
  };
}

function detalleFull(input: InputRegistroTaller): string {
  const hechos = ITEMS_FULL.filter((it) => {
    if (it.id === "filtro_ac") return !!input.fullFiltroAc;
    if (it.id === "filtro_motor") return !!input.fullFiltroMotor;
    if (it.id === "filtro_aceite") return !!input.fullFiltroAceite;
    if (it.id === "cuartos_aceite") return !!input.fullCuartosAceite;
    return !!input.fullAjusteLiquidos;
  }).map((it) => it.label);
  const partes = [
    hechos.length ? hechos.join(", ") : null,
    input.stickerOk ? "sticker pegado" : null,
    input.promoGratis ? "promo gratis" : null,
    input.comentario?.trim() || null,
  ].filter(Boolean);
  return partes.join(" · ") || "FULL atendido";
}

/**
 * Suma checklist, sticker, fotos y observación a un FULL ya cerrado.
 * No abre otro evento ni mueve la fecha del servicio.
 */
export async function completarRegistroTaller(
  input: InputRegistroTaller & { citaId: string },
): Promise<{ ok: true; id: string; msg: string } | { ok: false; msg: string }> {
  const citaId = input.citaId.trim();
  const vehiculoId = String(input.vehiculoId ?? "").trim();
  const fecha = String(input.fecha ?? "").trim();
  if (!citaId || !vehiculoId) return { ok: false, msg: "Falta la cita." };
  if (input.tipo !== "mantenimiento_6000") {
    return { ok: false, msg: "Completar datos es del mantenimiento FULL." };
  }
  if (input.sucursal !== "juan_diaz" && input.sucursal !== "chorrera") {
    return { ok: false, msg: "Indicá la sede (Juan Díaz o La Chorrera)." };
  }

  const sb = createServerSupabase();
  const previa = await leerRegistroDeCita(citaId);
  const km =
    input.km != null && Number.isFinite(input.km)
      ? Math.round(Number(input.km))
      : (previa?.km ?? null);
  if (km == null) return { ok: false, msg: "Falta el kilometraje del tablero." };

  const promo = !!input.promoGratis;
  const montoCobrado = promo
    ? 0
    : input.montoCobrado != null
      ? r2(Number(input.montoCobrado))
      : (previa?.montoCobrado ?? null);
  const comentario = input.comentario?.trim() || previa?.comentario || null;
  const patch = {
    km,
    full_filtro_ac: !!input.fullFiltroAc,
    full_filtro_motor: !!input.fullFiltroMotor,
    full_filtro_aceite: !!input.fullFiltroAceite,
    full_cuartos_aceite: !!input.fullCuartosAceite,
    full_ajuste_liquidos: !!input.fullAjusteLiquidos,
    promo_gratis: promo,
    monto_cobrado: montoCobrado,
    sticker_ok: !!input.stickerOk,
    carro_limpio: input.carroLimpio ?? previa?.carroLimpio ?? null,
    comentario,
    updated_at: new Date().toISOString(),
  };

  let registroId = previa?.id ?? null;
  if (!registroId) {
    const { data: reg, error } = await sb
      .from("registros_taller")
      .insert({
        cita_id: citaId,
        vehiculo_id: vehiculoId,
        cliente_id: input.clienteId ?? null,
        tipo: "mantenimiento_6000",
        fecha,
        sucursal: input.sucursal,
        asistencia: "llego",
        origen: input.origen ?? "agenda_web",
        creado_por: input.creadoPor ?? null,
        ...patch,
      })
      .select("id")
      .single();
    if (error || !reg) return { ok: false, msg: error?.message ?? "No pude guardar los datos." };
    registroId = (reg as { id: string }).id;
  } else {
    const { error } = await sb.from("registros_taller").update(patch).eq("id", registroId);
    if (error) return { ok: false, msg: error.message };
  }

  const fotos = input.fotoPaths ?? [];
  if (fotos.length) {
    const { error: fErr } = await sb.from("registros_taller_fotos").insert(
      fotos.map((f) => ({
        registro_id: registroId,
        path: f.path,
        es_sticker: !!f.esSticker,
      })),
    );
    if (fErr) return { ok: false, msg: "Los datos quedaron, pero las fotos no. Volvé a subirlas." };
  }

  const detalle = detalleFull({ ...input, km, comentario, montoCobrado, promoGratis: promo });
  const { data: eventos } = await sb
    .from("vehiculo_eventos")
    .select("id")
    .eq("vehiculo_id", vehiculoId)
    .eq("fecha", fecha)
    .eq("tipo", "mantenimiento")
    .ilike("titulo", "Mantenimiento 6.000%")
    .order("created_at", { ascending: false })
    .limit(1);
  const eventoId = (eventos?.[0] as { id: string } | undefined)?.id;
  if (eventoId) {
    await sb
      .from("vehiculo_eventos")
      .update({ detalle, km, valor: montoCobrado })
      .eq("id", eventoId);
  }

  const { data: vh } = await sb
    .from("vehiculos")
    .select("fecha_ultimo_mantenimiento")
    .eq("id", vehiculoId)
    .maybeSingle();
  const ancla = (vh as { fecha_ultimo_mantenimiento: string | null } | null)?.fecha_ultimo_mantenimiento;
  if (anclaAvanza(fecha, ancla)) {
    await sb
      .from("vehiculos")
      .update({ fecha_ultimo_mantenimiento: fecha, km_ultimo_mantenimiento: km })
      .eq("id", vehiculoId);
  }

  if (comentario) {
    await sb.from("citas_taller").update({ comentario, updated_at: new Date().toISOString() }).eq("id", citaId);
  }

  const nFotos = (previa?.fotos ?? 0) + fotos.length;
  return {
    ok: true,
    id: registroId,
    msg: nFotos
      ? `Datos agregados. ${nFotos} foto${nFotos === 1 ? "" : "s"} en el registro.`
      : "Datos agregados. El mantenimiento sigue siendo el mismo evento.",
  };
}

export async function subirFotosRegistro(
  registroIdPlaceholder: string,
  files: { bytes: Buffer; mime: string; name: string; esSticker?: boolean }[],
): Promise<{ path: string; esSticker: boolean }[]> {
  const sb = createServerSupabase();
  const out: { path: string; esSticker: boolean }[] = [];
  const stamp = Date.now();
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!;
    const ext = extensionFoto(f.mime, f.name);
    const path = `taller/${registroIdPlaceholder}/${stamp}-${i}.${ext}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, f.bytes, {
      contentType: tipoFoto(f.mime, ext),
      upsert: false,
    });
    if (error) throw new Error(error.message);
    out.push({ path, esSticker: !!f.esSticker });
  }
  return out;
}

export async function listarRegistrosDelDia(fecha = hoyPanama()): Promise<{
  filas: {
    id: string;
    tipo: string;
    actividades: string[];
    carro: string;
    sucursal: string;
    km: number | null;
    avisoMulta: boolean;
    createdAt: string;
  }[];
  error: string | null;
}> {
  const sb = createServerSupabase();
  const conActividades = await sb
    .from("registros_taller")
    .select(
      "id, tipo, actividades, sucursal, km, aviso_cartera_multa, created_at, vehiculo:vehiculos(numero, empresa:empresas(codigo))",
    )
    .eq("fecha", fecha)
    .order("created_at", { ascending: false })
    .limit(100);
  const lectura =
    conActividades.error && /actividades/i.test(conActividades.error.message)
      ? await sb
          .from("registros_taller")
          .select(
            "id, tipo, sucursal, km, aviso_cartera_multa, created_at, vehiculo:vehiculos(numero, empresa:empresas(codigo))",
          )
          .eq("fecha", fecha)
          .order("created_at", { ascending: false })
          .limit(100)
      : conActividades;
  const { data, error } = lectura;
  if (error) {
    if (/registros_taller|schema cache/i.test(error.message)) {
      return { filas: [], error: "Falta aplicar la migración 0059." };
    }
    return { filas: [], error: error.message };
  }
  const { etiquetaCarroUi } = await import("@/lib/cartera/empresa");
  const filas = ((data ?? []) as Record<string, unknown>[]).map((r) => {
    const vehRaw = r.vehiculo;
    const veh = Array.isArray(vehRaw) ? vehRaw[0] : vehRaw;
    const v = veh as {
      numero?: string;
      empresa?: { codigo?: string } | { codigo?: string }[] | null;
    } | null;
    const empRaw = v?.empresa;
    const emp = Array.isArray(empRaw) ? empRaw[0]?.codigo ?? null : empRaw?.codigo ?? null;
    return {
      id: String(r.id),
      tipo: String(r.tipo),
      actividades: leerActividades(r.actividades),
      carro: etiquetaCarroUi(emp, v?.numero ?? "?"),
      sucursal: etiquetaSedeTaller(String(r.sucursal)),
      km: r.km != null ? Number(r.km) : null,
      avisoMulta: !!r.aviso_cartera_multa,
      createdAt: String(r.created_at ?? ""),
    };
  });
  return { filas, error: null };
}
