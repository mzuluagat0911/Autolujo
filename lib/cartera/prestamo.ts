// Préstamo, solo si el cliente lo pidió. Meter el carro a mecánica o chapistería
// no abre esto. El equipo lo marca a mano en la ficha.
// El contrato del prestado cobra la letra del día: sin cuotas y sin abono.
// Al devolverlo, el prestado vuelve a la flota y el propio vuelve a cobrar.

import { createServerSupabase } from "@/lib/supabase/server";
import { etiquetaCarroUi } from "./empresa";
import { hoyPanama } from "./fecha";
import { cupoAlQuedarActivo } from "./cliente-telefono";
import { nombreSucursal } from "./sucursal";
import {
  aplicarEstadoProductivo,
  esEstadoPausa,
  etiquetaPausa,
  type EstadoPausa,
} from "./pausa-productiva";

export const MOTIVOS_PRESTAMO: { value: EstadoPausa; label: string }[] = [
  { value: "mecanica", label: "Mecánica" },
  { value: "chapisteria", label: "Chapistería" },
  { value: "colision", label: "Colisión" },
  { value: "grua", label: "Grúa" },
  { value: "mantenimiento", label: "Mantenimiento" },
];

export type PrestamoAbierto = {
  prestamoId: string;
  originalId: string;
  desde: string;
  /** El préstamo mandó el carro a taller. Si ya estaba, no se toca al devolver. */
  pausaDelPrestamo: boolean;
};

export function parsePrestamoAbierto(detalle: string): { originalId: string; prestamoId: string; pausaDelPrestamo: boolean } | null {
  const m = detalle.match(/^prestamo-abierto:([0-9a-f-]{36}):([0-9a-f-]{36})(?::(pausa|ya))?$/i);
  if (!m) return null;
  return { originalId: m[1], prestamoId: m[2], pausaDelPrestamo: m[3] !== "ya" };
}

function detalleAbierto(originalId: string, prestamoId: string, yaEstaba: boolean): string {
  return `prestamo-abierto:${originalId}:${prestamoId}:${yaEstaba ? "ya" : "pausa"}`;
}

function detalleCerrado(prestamoId: string): string {
  return `prestamo-cerrado:${prestamoId}`;
}

type Sb = ReturnType<typeof createServerSupabase>;

async function eventosPrestamo(sb: Sb): Promise<{ detalle: string; fecha: string }[]> {
  const { data, error } = await sb
    .from("vehiculo_eventos")
    .select("detalle, fecha")
    .eq("origen", "prestamo")
    .like("detalle", "prestamo-%");
  if (error) throw new Error(error.message);
  return (data ?? []) as { detalle: string; fecha: string }[];
}

/** Préstamos todavía abiertos de este cliente. */
export async function prestamosAbiertosDelCliente(clienteId: string): Promise<PrestamoAbierto[]> {
  const sb = createServerSupabase();
  const [{ data: contratos, error }, eventos] = await Promise.all([
    sb.from("contratos").select("id, estado").eq("cliente_id", clienteId),
    eventosPrestamo(sb),
  ]);
  if (error) throw new Error(error.message);
  const propios = new Set(((contratos ?? []) as { id: string; estado: string }[]).map((c) => c.id));
  const activos = new Set(
    ((contratos ?? []) as { id: string; estado: string }[])
      .filter((c) => c.estado === "activo")
      .map((c) => c.id),
  );
  const cerrados = new Set(
    eventos
      .map((e) => e.detalle.match(/^prestamo-cerrado:([0-9a-f-]{36})$/i)?.[1])
      .filter((id): id is string => Boolean(id)),
  );
  const abiertos: PrestamoAbierto[] = [];
  for (const e of eventos) {
    const parsed = parsePrestamoAbierto(e.detalle);
    if (!parsed) continue;
    if (!propios.has(parsed.originalId) && !propios.has(parsed.prestamoId)) continue;
    if (cerrados.has(parsed.prestamoId) || !activos.has(parsed.prestamoId)) continue;
    abiertos.push({ ...parsed, desde: e.fecha });
  }
  return abiertos;
}

export type VinculoPrestamo = {
  rol: "original" | "prestamo";
  otroId: string;
};

/** Contratos de un préstamo abierto, por el id del anterior y por el del prestado. */
export async function mapaPrestamosAbiertos(): Promise<Map<string, VinculoPrestamo>> {
  const out = new Map<string, VinculoPrestamo>();
  const sb = createServerSupabase();
  let eventos: { detalle: string }[] = [];
  try {
    eventos = await eventosPrestamo(sb);
  } catch {
    return out;
  }
  const cerrados = new Set(
    eventos
      .map((e) => e.detalle.match(/^prestamo-cerrado:([0-9a-f-]{36})$/i)?.[1])
      .filter((id): id is string => Boolean(id)),
  );
  const candidatos: { originalId: string; prestamoId: string }[] = [];
  for (const e of eventos) {
    const parsed = parsePrestamoAbierto(e.detalle);
    if (!parsed || cerrados.has(parsed.prestamoId)) continue;
    candidatos.push(parsed);
  }
  if (candidatos.length === 0) return out;
  const ids = [...new Set(candidatos.map((c) => c.prestamoId))];
  const { data, error } = await sb.from("contratos").select("id, estado").in("id", ids);
  if (error) return out;
  const activos = new Set(
    ((data ?? []) as { id: string; estado: string }[])
      .filter((c) => c.estado === "activo")
      .map((c) => c.id),
  );
  for (const c of candidatos) {
    if (!activos.has(c.prestamoId)) continue;
    out.set(c.originalId, { rol: "original", otroId: c.prestamoId });
    out.set(c.prestamoId, { rol: "prestamo", otroId: c.originalId });
  }
  return out;
}

export async function vinculoPrestamoDe(contratoId: string): Promise<VinculoPrestamo | null> {
  const mapa = await mapaPrestamosAbiertos();
  return mapa.get(contratoId) ?? null;
}

async function apuntarChat(sb: Sb, clienteId: string, contratoId: string, vehiculoId: string, numero: string) {
  await sb
    .from("conversaciones")
    .update({
      contrato_id: contratoId,
      vehiculo_id: vehiculoId,
      etiqueta: `Carro ${numero}`,
      necesita_humano: false,
      motivo_escalada: null,
    })
    .eq("cliente_id", clienteId);
}

async function reactivarPropio(vehiculoId: string): Promise<string | null> {
  const vuelta = await aplicarEstadoProductivo({
    vehiculoId,
    estado: "activo",
    fechaIngreso: null,
  });
  return vuelta.ok ? null : vuelta.msg;
}

/** Carros que se pueden entregar: sin contrato y fuera del taller. */
export async function carrosParaPrestar(): Promise<{ id: string; label: string }[]> {
  const sb = createServerSupabase();
  const { data: veh } = await sb
    .from("vehiculos")
    .select("id, numero, placa, estado, empresa:empresas(codigo)")
    .in("estado", ["por_entregar", "activo"])
    .order("numero");
  const { data: activos } = await sb.from("contratos").select("vehiculo_id").eq("estado", "activo");
  const ocupados = new Set(((activos ?? []) as { vehiculo_id: string }[]).map((c) => c.vehiculo_id));
  return ((veh ?? []) as {
    id: string;
    numero: string;
    placa: string | null;
    estado: string;
    empresa: { codigo: string } | { codigo: string }[] | null;
  }[])
    .filter((v) => !ocupados.has(v.id))
    .map((v) => {
      const empresa = Array.isArray(v.empresa) ? v.empresa[0] : v.empresa;
      const nombre = etiquetaCarroUi(empresa?.codigo, v.numero);
      return { id: v.id, label: v.placa ? `${nombre} · ${v.placa}` : nombre };
    });
}

export async function abrirPrestamo(input: {
  clienteId: string;
  contratoOriginalId: string;
  vehiculoPrestamoId: string;
  motivo: string;
  desde: string;
  letraDiaria: number;
  cobraDomingo: boolean;
  sucursal: string;
}): Promise<{ ok: true; msg: string } | { ok: false; msg: string }> {
  const motivo = input.motivo.trim();
  const desde = input.desde.trim();
  const letra = Math.round(input.letraDiaria * 100) / 100;
  const lugar = nombreSucursal(input.sucursal);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) return { ok: false, msg: "Indicá desde qué día corre la letra del prestado." };
  if (desde > hoyPanama()) return { ok: false, msg: "La letra del prestado no puede arrancar en un día futuro." };
  if (!(letra > 0)) return { ok: false, msg: "Indicá la letra del día del carro que se presta." };
  if (!input.vehiculoPrestamoId) return { ok: false, msg: "Elegí qué carro se presta." };
  if (!lugar) return { ok: false, msg: "Indicá en qué sucursal se entrega el carro prestado." };

  const sb = createServerSupabase();
  const abiertos = await prestamosAbiertosDelCliente(input.clienteId);
  if (abiertos.length) return { ok: false, msg: "Este cliente ya tiene un carro prestado. Devolvé ese antes de prestar otro." };

  const { data: original, error: oErr } = await sb
    .from("contratos")
    .select(
      "id, cliente_id, estado, vehiculo_id, letra_diaria, descuento_puntual, cobra_domingo, cuota_domingo, vehiculo:vehiculos(id, numero, estado, empresa:empresas(codigo))",
    )
    .eq("id", input.contratoOriginalId)
    .maybeSingle();
  if (oErr || !original) return { ok: false, msg: oErr?.message ?? "No encontré el contrato del carro propio." };
  const propio = original as {
    id: string;
    cliente_id: string;
    estado: string;
    vehiculo_id: string;
    letra_diaria: number;
    descuento_puntual: number | null;
    cobra_domingo: boolean | null;
    cuota_domingo: number | null;
    vehiculo: { id: string; numero: string; estado: string; empresa: { codigo: string } | { codigo: string }[] | null } | { id: string; numero: string; estado: string; empresa: { codigo: string } | { codigo: string }[] | null }[] | null;
  };
  if (propio.cliente_id !== input.clienteId) return { ok: false, msg: "Ese contrato no es de este cliente." };
  if (propio.estado !== "activo") return { ok: false, msg: "El contrato del carro propio no está activo." };
  const vehPropio = Array.isArray(propio.vehiculo) ? propio.vehiculo[0] : propio.vehiculo;
  if (!vehPropio?.id) return { ok: false, msg: "El contrato propio no tiene carro." };
  if (vehPropio.id === input.vehiculoPrestamoId) return { ok: false, msg: "El carro prestado tiene que ser otro." };

  const { data: prestado, error: pErr } = await sb
    .from("vehiculos")
    .select("id, numero, estado, empresa_id, empresa:empresas(codigo)")
    .eq("id", input.vehiculoPrestamoId)
    .maybeSingle();
  if (pErr || !prestado) return { ok: false, msg: pErr?.message ?? "No encontré el carro para prestar." };
  const carro = prestado as {
    id: string;
    numero: string;
    estado: string;
    empresa_id: string;
    empresa: { codigo: string } | { codigo: string }[] | null;
  };
  const { data: ocupado } = await sb
    .from("contratos")
    .select("id")
    .eq("vehiculo_id", carro.id)
    .eq("estado", "activo")
    .maybeSingle();
  if (ocupado) return { ok: false, msg: "Ese carro ya tiene un contrato activo." };

  const yaEnTaller = esEstadoPausa(vehPropio.estado);
  if (!yaEnTaller) {
    if (!esEstadoPausa(motivo)) {
      return { ok: false, msg: "Elegí a dónde entra el carro propio: mecánica, chapistería, colisión, grúa o mantenimiento." };
    }
    const pausa = await aplicarEstadoProductivo({
      vehiculoId: vehPropio.id,
      estado: motivo,
      fechaIngreso: desde,
    });
    if (!pausa.ok) return { ok: false, msg: pausa.msg };
  }

  const cobraDomingo = input.cobraDomingo;
  const tajadaDomingo = Number(propio.cuota_domingo ?? 0) > 0 ? Number(propio.cuota_domingo) : 30;
  const base = {
    cliente_id: input.clienteId,
    vehiculo_id: carro.id,
    empresa_id: carro.empresa_id,
    fecha_inicio: desde,
    fecha_inicio_letra: desde,
    letra_diaria: letra,
    num_cuotas_total: null,
    abono_inicial: 0,
    abono_cuota_diaria: null,
    saldo_inicial: 0,
    estado: "activo" as const,
    descuento_puntual: Number(propio.descuento_puntual ?? 5),
    cobra_domingo: cobraDomingo,
    cuota_domingo: cobraDomingo ? tajadaDomingo : 0,
    dias_primeros_domingos: 0,
  };
  let insertado = await sb.from("contratos").insert(base).select("id").single();
  if (insertado.error && /fecha_inicio_letra|abono_cuota_diaria/i.test(insertado.error.message)) {
    const { fecha_inicio_letra: _f, abono_cuota_diaria: _a, ...legacy } = base;
    insertado = await sb.from("contratos").insert(legacy).select("id").single();
  }
  if (insertado.error || !insertado.data) {
    if (!yaEnTaller) await reactivarPropio(vehPropio.id);
    return { ok: false, msg: insertado.error?.message ?? "No pude abrir el préstamo." };
  }
  const prestamoId = (insertado.data as { id: string }).id;

  const cupo = await cupoAlQuedarActivo(carro.id);
  if (cupo) {
    await sb.from("contratos").delete().eq("id", prestamoId);
    if (!yaEnTaller) await reactivarPropio(vehPropio.id);
    return { ok: false, msg: cupo };
  }
  const activo = await sb.from("vehiculos").update({ estado: "activo" }).eq("id", carro.id);
  if (activo.error) {
    await sb.from("contratos").delete().eq("id", prestamoId);
    if (!yaEnTaller) await reactivarPropio(vehPropio.id);
    return { ok: false, msg: activo.error.message };
  }

  const empresaPrestada = Array.isArray(carro.empresa) ? carro.empresa[0] : carro.empresa;
  const empresaPropia = Array.isArray(vehPropio.empresa) ? vehPropio.empresa[0] : vehPropio.empresa;
  await sb.from("vehiculo_eventos").insert([
    {
      vehiculo_id: vehPropio.id,
      fecha: desde,
      tipo: "contrato",
      titulo: "Salió en préstamo",
      detalle: detalleAbierto(propio.id, prestamoId, yaEnTaller),
      origen: "prestamo",
    },
    {
      vehiculo_id: carro.id,
      fecha: desde,
      tipo: "contrato",
      titulo: "Entrega en préstamo",
      detalle: `prestamo-de:${propio.id}:${prestamoId}`,
      lugar,
      origen: "prestamo",
    },
  ]);
  await apuntarChat(sb, input.clienteId, prestamoId, carro.id, carro.numero);

  const nombrePropio = etiquetaCarroUi(empresaPropia?.codigo, vehPropio.numero);
  const nombrePrestado = etiquetaCarroUi(empresaPrestada?.codigo, carro.numero);
  return {
    ok: true,
    msg: yaEnTaller
      ? `${nombrePrestado} quedó prestado a $${letra.toFixed(2)} por día, sin cuotas y sin abono. ${nombrePropio} sigue en el taller.`
      : `${nombrePropio} entró a ${etiquetaPausa(motivo).toLowerCase()} y dejó de cobrar. ${nombrePrestado} quedó prestado a $${letra.toFixed(2)} por día, sin cuotas y sin abono.`,
  };
}

export async function devolverPrestamo(input: {
  clienteId: string;
  prestamoId: string;
  sucursal: string;
  confirmado: boolean;
}): Promise<{ ok: true; msg: string } | { ok: false; msg: string }> {
  if (!input.confirmado) return { ok: false, msg: "Confirmá que el cliente ya devolvió el carro prestado." };
  const lugar = nombreSucursal(input.sucursal);
  if (!lugar) return { ok: false, msg: "Indicá en qué sucursal devolvió el carro." };
  const sb = createServerSupabase();
  const abiertos = await prestamosAbiertosDelCliente(input.clienteId);
  const abierto = abiertos.find((p) => p.prestamoId === input.prestamoId);
  if (!abierto) return { ok: false, msg: "Ese préstamo ya no está abierto." };

  const { data: prestamo, error: pErr } = await sb
    .from("contratos")
    .select("id, cliente_id, vehiculo_id, vehiculo:vehiculos(id, numero, empresa:empresas(codigo))")
    .eq("id", abierto.prestamoId)
    .maybeSingle();
  if (pErr || !prestamo) return { ok: false, msg: pErr?.message ?? "No encontré el contrato del préstamo." };
  const fila = prestamo as {
    cliente_id: string;
    vehiculo_id: string;
    vehiculo: { numero: string; empresa: { codigo: string } | { codigo: string }[] | null } | { numero: string; empresa: { codigo: string } | { codigo: string }[] | null }[] | null;
  };
  if (fila.cliente_id !== input.clienteId) return { ok: false, msg: "Ese préstamo no es de este cliente." };

  const { data: original } = await sb
    .from("contratos")
    .select("id, vehiculo_id, vehiculo:vehiculos(numero, empresa:empresas(codigo))")
    .eq("id", abierto.originalId)
    .maybeSingle();
  const propio = original as {
    id: string;
    vehiculo_id: string;
    vehiculo: { numero: string; empresa: { codigo: string } | { codigo: string }[] | null } | { numero: string; empresa: { codigo: string } | { codigo: string }[] | null }[] | null;
  } | null;
  if (!propio?.vehiculo_id) return { ok: false, msg: "No encontré el carro propio de este préstamo." };

  const cierre = await sb.from("contratos").update({ estado: "finalizado" }).eq("id", abierto.prestamoId).eq("estado", "activo");
  if (cierre.error) return { ok: false, msg: cierre.error.message };
  const suelto = await sb.from("vehiculos").update({ estado: "por_entregar" }).eq("id", fila.vehiculo_id);
  if (suelto.error) return { ok: false, msg: suelto.error.message };

  if (abierto.pausaDelPrestamo) {
    const vuelta = await aplicarEstadoProductivo({
      vehiculoId: propio.vehiculo_id,
      estado: "activo",
      fechaIngreso: null,
    });
    if (!vuelta.ok) {
      await sb.from("contratos").update({ estado: "activo" }).eq("id", abierto.prestamoId);
      await sb.from("vehiculos").update({ estado: "activo" }).eq("id", fila.vehiculo_id);
      return { ok: false, msg: vuelta.msg };
    }
  }

  const hoy = hoyPanama();
  await sb.from("vehiculo_eventos").insert({
    vehiculo_id: fila.vehiculo_id,
    fecha: hoy,
    tipo: "contrato",
    titulo: "Devolvió el préstamo",
    detalle: detalleCerrado(abierto.prestamoId),
    lugar,
    origen: "prestamo",
  });

  const vehPrestado = Array.isArray(fila.vehiculo) ? fila.vehiculo[0] : fila.vehiculo;
  const vehPropio = Array.isArray(propio.vehiculo) ? propio.vehiculo[0] : propio.vehiculo;
  const empP = Array.isArray(vehPrestado?.empresa) ? vehPrestado?.empresa[0] : vehPrestado?.empresa;
  const empO = Array.isArray(vehPropio?.empresa) ? vehPropio?.empresa[0] : vehPropio?.empresa;
  await apuntarChat(sb, input.clienteId, propio.id, propio.vehiculo_id, vehPropio?.numero ?? "");

  return {
    ok: true,
    msg: abierto.pausaDelPrestamo
      ? `${etiquetaCarroUi(empP?.codigo, vehPrestado?.numero)} volvió a la flota. ${etiquetaCarroUi(empO?.codigo, vehPropio?.numero)} vuelve a cobrar desde hoy.`
      : `${etiquetaCarroUi(empP?.codigo, vehPrestado?.numero)} volvió a la flota. ${etiquetaCarroUi(empO?.codigo, vehPropio?.numero)} sigue en el taller.`,
  };
}
