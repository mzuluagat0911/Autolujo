// Sábado 2:00 p.m.: avisa a quien está para taller y todavía no tiene cita.
// Cuando confirma, confirmar-cita.ts la deja en la agenda.
// El día anterior y el mismo día se manda el recordatorio, solo si la cita es nueva.

import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { fechaConDia, hoyPanama, sumarDias } from "@/lib/cartera/fecha";
import { esFeriadoNacional } from "@/lib/comercial/feriados";
import { diasAbiertosTaller, tomarDiaTaller } from "./confirmar-cita";
import { normalizarTelefono } from "@/lib/cartera/telefono";
import { idMensajeEnviado } from "@/lib/comercial/entrega";
import { sendTemplate } from "@/lib/whatsapp/client";
import { createServerSupabase } from "@/lib/supabase/server";
import { etiquetaTipoCita, type TipoCitaTaller } from "./agenda";
import { guardarMensajeMantenimiento } from "./chats";
import { informeSemana } from "./informe-semana";
import {
  armarCitaMecanica,
  armarKitTiempos,
  armarMantenimiento6000,
  armarRecordatorioDia,
  armarRecordatorioVispera,
  armarRevisionMensual,
  plantillaAunNoListaOp,
} from "./plantillas";
import { etiquetaSedeTaller, sedesEntregaDe, type SedeTaller } from "./sede-entrega";
import { phoneIdMantenimiento } from "./whatsapp";

type Carro = {
  id: string;
  clienteId: string | null;
  nombre: string | null;
  wa: string | null;
};

type Resultado = {
  ok: boolean;
  enviados: number;
  yaCitados: number;
  sinTelefono: number;
  sinSede: number;
  kitEnEspera: number;
  error?: string;
};

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

function faltaTabla(message: string): boolean {
  return /propuestas_cita_taller|aviso_vispera_at|aviso_dia_at|schema cache|could not find the column/i.test(message);
}

async function carrosActivos(): Promise<Map<string, Carro>> {
  const sb = createServerSupabase();
  const out = new Map<string, Carro>();
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb
      .from("contratos")
      .select("cliente_id, vehiculo:vehiculos(id, numero, empresa:empresas(codigo)), cliente:clientes(nombre, whatsapp, telefono)")
      .eq("estado", "activo")
      .range(desde, desde + 999);
    if (error) throw new Error(error.message);
    const filas = (data ?? []) as unknown as {
      cliente_id: string | null;
      vehiculo:
        | { id: string; numero: string; empresa: { codigo: string } | { codigo: string }[] | null }
        | { id: string; numero: string; empresa: { codigo: string } | { codigo: string }[] | null }[]
        | null;
      cliente:
        | { nombre?: string | null; whatsapp: string | null; telefono: string | null }
        | { nombre?: string | null; whatsapp: string | null; telefono: string | null }[]
        | null;
    }[];
    for (const f of filas) {
      const veh = uno(f.vehiculo);
      if (!veh) continue;
      const emp = uno(veh.empresa);
      const cli = uno(f.cliente);
      const wa = normalizarTelefono(cli?.whatsapp ?? cli?.telefono ?? null);
      out.set(`${(emp?.codigo ?? "").toUpperCase()}|${veh.numero.trim()}`, {
        id: veh.id,
        clienteId: f.cliente_id,
        nombre: cli?.nombre ?? null,
        wa,
      });
    }
    if (filas.length < 1000) break;
  }
  return out;
}

async function idsYaCitados(hoy: string): Promise<{ carros: Set<string>; clientes: Set<string> }> {
  const sb = createServerSupabase();
  const carros = new Set<string>();
  const clientes = new Set<string>();
  const { data, error } = await sb
    .from("citas_taller")
    .select("vehiculo_id, cliente_id")
    .in("estado", ["programada", "llego"])
    .gte("fecha", hoy)
    .limit(1000);
  if (error) throw new Error(error.message);
  for (const f of (data ?? []) as { vehiculo_id: string; cliente_id: string | null }[]) {
    carros.add(f.vehiculo_id);
    if (f.cliente_id) clientes.add(f.cliente_id);
  }
  return { carros, clientes };
}

/** Citas y propuestas ya puestas en la semana, por sede y día. */
async function cargaPorSedeDia(desde: string, hasta: string): Promise<Map<string, number>> {
  const sb = createServerSupabase();
  const carga = new Map<string, number>();
  const sumar = (sede: string | null, fecha: string | null) => {
    if (sede !== "juan_diaz" && sede !== "chorrera") return;
    const dia = String(fecha ?? "").slice(0, 10);
    if (!dia) return;
    const llave = `${sede}|${dia}`;
    carga.set(llave, (carga.get(llave) ?? 0) + 1);
  };
  const { data: citas, error } = await sb
    .from("citas_taller")
    .select("fecha, sucursal")
    .in("estado", ["programada", "llego"])
    .gte("fecha", desde)
    .lte("fecha", hasta)
    .limit(1000);
  if (error) throw new Error(error.message);
  for (const f of (citas ?? []) as { fecha: string; sucursal: string | null }[]) sumar(f.sucursal, f.fecha);
  const { data: propuestas, error: propErr } = await sb
    .from("propuestas_cita_taller")
    .select("fecha, sucursal")
    .eq("estado", "enviada")
    .gte("fecha", desde)
    .lte("fecha", hasta)
    .limit(1000);
  if (propErr) throw new Error(propErr.message);
  for (const f of (propuestas ?? []) as { fecha: string; sucursal: string | null }[]) sumar(f.sucursal, f.fecha);
  return carga;
}

function ventanaOferta(hoy: string, semanaDesde: string, semanaHasta: string): { desde: string; hasta: string; dias: string[] } {
  const siguiente = sumarDias(hoy, diaHabil(hoy));
  const desde = semanaDesde > siguiente ? semanaDesde : siguiente;
  const hasta = semanaHasta < desde ? desde : semanaHasta;
  return { desde, hasta, dias: diasAbiertosTaller(desde, hasta) };
}

async function propuestasAbiertas(): Promise<Set<string>> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("propuestas_cita_taller")
    .select("vehiculo_id")
    .eq("estado", "enviada")
    .limit(1000);
  if (error) throw new Error(error.message);
  return new Set(((data ?? []) as { vehiculo_id: string }[]).map((f) => f.vehiculo_id));
}

async function vencerPropuestasViejas(hoy: string) {
  const sb = createServerSupabase();
  const limite = sumarDias(hoy, -8);
  await sb
    .from("propuestas_cita_taller")
    .update({ estado: "vencida", updated_at: new Date().toISOString() })
    .eq("estado", "enviada")
    .lt("fecha", limite);
}

async function mandar(
  wa: string,
  name: string,
  componentes: unknown[],
  texto: string,
  vinculo?: { vehiculoId?: string | null; nombre?: string | null },
): Promise<"ok" | "plantilla"> {
  const phoneId = phoneIdMantenimiento();
  if (!phoneId) throw new Error("Falta WHATSAPP_MANTENIMIENTO_PHONE_NUMBER_ID.");
  let enviado: unknown;
  try {
    enviado = await sendTemplate(wa, name, "es", componentes, phoneId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (plantillaAunNoListaOp(msg)) return "plantilla";
    throw e;
  }
  await guardarMensajeMantenimiento({
    waNumero: wa,
    texto,
    direccion: "out",
    vehiculoId: vinculo?.vehiculoId,
    nombreCliente: vinculo?.nombre,
    waMessageId: idMensajeEnviado(enviado),
  });
  return "ok";
}

export type FilaPlanAviso = {
  etiqueta: string;
  cliente: string | null;
  tipo: "mantenimiento_6000" | "revision_mensual";
  sede: string | null;
  fecha: string | null;
  estado: "listo" | "ya_citado" | "sin_telefono" | "sin_sede";
};

export type PlanAviso = {
  ok: boolean;
  error?: string;
  fecha: string;
  dias: string[];
  filas: FilaPlanAviso[];
  kitEnEspera: number;
};

/** Quién recibiría el aviso de esta semana, sin mandar mensajes. */
export async function planAvisoSemana(): Promise<PlanAviso> {
  const hoy = hoyPanama();
  const vacio: PlanAviso = { ok: false, fecha: hoy, dias: [], filas: [], kitEnEspera: 0 };
  try {
    await propuestasAbiertas();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (faltaTabla(msg)) return { ...vacio, error: "Falta aplicar la migración 0067." };
    return { ...vacio, error: msg };
  }

  const informe = await informeSemana();
  const ventana = ventanaOferta(hoy, informe.semanaDesde, informe.semanaHasta);
  const [carros, citados, abiertas, carga] = await Promise.all([
    carrosActivos(),
    idsYaCitados(hoy),
    propuestasAbiertas(),
    cargaPorSedeDia(ventana.desde, ventana.hasta),
  ]);

  type Destino = { tipo: "mantenimiento_6000" | "revision_mensual"; empresa: string | null; numero: string; cliente: string | null };
  const elegidos = new Map<string, Destino>();
  for (const item of informe.mantenimiento) {
    elegidos.set(`${(item.empresa ?? "").toUpperCase()}|${item.vehiculoNumero.trim()}`, {
      tipo: "mantenimiento_6000",
      empresa: item.empresa,
      numero: item.vehiculoNumero,
      cliente: item.cliente,
    });
  }
  if (informe.revision !== "sin_fecha") {
    for (const item of informe.revision) {
      const llave = `${(item.empresa ?? "").toUpperCase()}|${item.vehiculoNumero.trim()}`;
      if (!elegidos.has(llave)) {
        elegidos.set(llave, { tipo: "revision_mensual", empresa: item.empresa, numero: item.vehiculoNumero, cliente: item.cliente });
      }
    }
  }

  const ids = [...elegidos.values()].map((d) => carros.get(`${(d.empresa ?? "").toUpperCase()}|${d.numero.trim()}`)?.id).filter((id): id is string => Boolean(id));
  const sedes = await sedesEntregaDe(ids);
  const filas: FilaPlanAviso[] = [];
  for (const destino of elegidos.values()) {
    const llave = `${(destino.empresa ?? "").toUpperCase()}|${destino.numero.trim()}`;
    const carro = carros.get(llave);
    const etiqueta = etiquetaCarroUi(destino.empresa, destino.numero);
    if (!carro) continue;
    const sede = sedes.get(carro.id) ?? null;
    let estado: FilaPlanAviso["estado"] = "listo";
    if (citados.carros.has(carro.id) || (carro.clienteId && citados.clientes.has(carro.clienteId)) || abiertas.has(carro.id)) {
      estado = "ya_citado";
    } else if (!carro.wa) estado = "sin_telefono";
    else if (!sede) estado = "sin_sede";
    const fecha = estado === "listo" && sede ? tomarDiaTaller(sede, ventana.dias, carga) : null;
    filas.push({
      etiqueta,
      cliente: carro.nombre ?? destino.cliente,
      tipo: destino.tipo,
      sede: sede ? etiquetaSedeTaller(sede) : null,
      fecha,
      estado,
    });
  }
  filas.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es", { numeric: true }));
  return { ok: true, fecha: ventana.dias[0] ?? ventana.desde, dias: ventana.dias, filas, kitEnEspera: informe.kit.length };
}

/** Avisa mantenimiento o revisión a quien no tiene cita abierta. El kit espera su plantilla. */
export async function avisarSemana(): Promise<Resultado> {
  const hoy = hoyPanama();
  const vacio: Resultado = { ok: false, enviados: 0, yaCitados: 0, sinTelefono: 0, sinSede: 0, kitEnEspera: 0 };
  try {
    await vencerPropuestasViejas(hoy);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (faltaTabla(msg)) return { ...vacio, error: "Falta aplicar la migración 0067." };
    return { ...vacio, error: msg };
  }

  const informe = await informeSemana();
  const ventana = ventanaOferta(hoy, informe.semanaDesde, informe.semanaHasta);
  const [carros, citados, abiertas, carga] = await Promise.all([
    carrosActivos(),
    idsYaCitados(hoy),
    propuestasAbiertas(),
    cargaPorSedeDia(ventana.desde, ventana.hasta),
  ]);

  type Destino = { tipo: "mantenimiento_6000" | "revision_mensual"; empresa: string | null; numero: string };
  const elegidos = new Map<string, Destino>();
  for (const item of informe.mantenimiento) {
    elegidos.set(`${(item.empresa ?? "").toUpperCase()}|${item.vehiculoNumero.trim()}`, {
      tipo: "mantenimiento_6000",
      empresa: item.empresa,
      numero: item.vehiculoNumero,
    });
  }
  if (informe.revision !== "sin_fecha") {
    for (const item of informe.revision) {
      const llave = `${(item.empresa ?? "").toUpperCase()}|${item.vehiculoNumero.trim()}`;
      if (!elegidos.has(llave)) elegidos.set(llave, { tipo: "revision_mensual", empresa: item.empresa, numero: item.vehiculoNumero });
    }
  }

  const ids = [...elegidos.values()].map((d) => carros.get(`${(d.empresa ?? "").toUpperCase()}|${d.numero.trim()}`)?.id).filter((id): id is string => Boolean(id));
  const sedes = await sedesEntregaDe(ids);
  const sb = createServerSupabase();
  const res: Resultado = { ok: true, enviados: 0, yaCitados: 0, sinTelefono: 0, sinSede: 0, kitEnEspera: informe.kit.length };

  for (const destino of elegidos.values()) {
    const carro = carros.get(`${(destino.empresa ?? "").toUpperCase()}|${destino.numero.trim()}`);
    if (!carro) continue;
    if (citados.carros.has(carro.id) || (carro.clienteId && citados.clientes.has(carro.clienteId)) || abiertas.has(carro.id)) {
      res.yaCitados += 1;
      continue;
    }
    if (!carro.wa) {
      res.sinTelefono += 1;
      continue;
    }
    const sede = sedes.get(carro.id) ?? null;
    if (!sede) {
      res.sinSede += 1;
      continue;
    }
    const fecha = tomarDiaTaller(sede, ventana.dias, carga);
    const cuando = fechaConDia(fecha);
    const armado = destino.tipo === "mantenimiento_6000"
      ? armarMantenimiento6000(cuando, "Entre 9AM a 2PM", etiquetaSedeTaller(sede))
      : armarRevisionMensual(cuando);
    const envio = await mandar(carro.wa, armado.name, armado.componentes, armado.texto, {
      vehiculoId: carro.id,
      nombre: carro.nombre,
    });
    if (envio === "plantilla") return { ...res, ok: false, error: `La plantilla ${armado.name} todavía no está aprobada.` };
    const { error } = await sb.from("propuestas_cita_taller").insert({
      vehiculo_id: carro.id,
      cliente_id: carro.clienteId,
      wa_numero: carro.wa,
      tipo: destino.tipo,
      fecha,
      hora_texto: destino.tipo === "mantenimiento_6000" ? "Entre 9AM a 2PM" : "de 8:30 a.m. a 3:00 p.m.",
      sucursal: sede,
      trabajo: etiquetaTipoCita(destino.tipo),
    });
    if (error) return { ...res, ok: false, error: error.message };
    res.enviados += 1;
  }
  return res;
}

function diaHabil(hoy: string): number {
  const dia = new Date(`${hoy}T12:00:00Z`).getUTCDay();
  if (dia === 6) return 2;
  if (dia === 0) return 1;
  return 1;
}

function horaDeCita(tipo: string, hora: string | null): string {
  if (hora?.trim()) return hora.trim();
  if (tipo === "revision_mensual") return "de 8:30 a.m. a 3:00 p.m.";
  if (tipo === "mantenimiento_6000") return "Entre 9AM a 2PM";
  return "9AM";
}

async function avisarCuando(columna: "aviso_vispera_at" | "aviso_dia_at", fecha: string, cual: "vispera" | "dia") {
  if (esFeriadoNacional(fecha)) return { ok: true, enviados: 0, sinTelefono: 0 };
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("citas_taller")
    .select("id, vehiculo_id, tipo, fecha, hora_texto, sucursal, cliente:clientes(nombre, whatsapp, telefono)")
    .eq("estado", "programada")
    .eq("fecha", fecha)
    .is(columna, null)
    .limit(300);
  if (error) {
    if (faltaTabla(error.message)) return { ok: false, enviados: 0, error: "Falta aplicar la migración 0067." };
    return { ok: false, enviados: 0, error: error.message };
  }
  let enviados = 0;
  let sinTelefono = 0;
  for (const raw of (data ?? []) as unknown as {
    id: string;
    vehiculo_id: string | null;
    tipo: TipoCitaTaller;
    fecha: string;
    hora_texto: string | null;
    sucursal: string | null;
    cliente:
      | { nombre?: string | null; whatsapp: string | null; telefono: string | null }
      | { nombre?: string | null; whatsapp: string | null; telefono: string | null }[]
      | null;
  }[]) {
    const cli = uno(raw.cliente);
    const wa = normalizarTelefono(cli?.whatsapp ?? cli?.telefono ?? null);
    if (!wa) {
      sinTelefono += 1;
      continue;
    }
    const cuando = fechaConDia(String(raw.fecha).slice(0, 10));
    const hora = horaDeCita(raw.tipo, raw.hora_texto);
    const sede = etiquetaSedeTaller(raw.sucursal as SedeTaller | null);
    const trabajo = etiquetaTipoCita(raw.tipo).toLowerCase();
    const armado = cual === "vispera"
      ? armarRecordatorioVispera(trabajo, cuando, hora, sede)
      : armarRecordatorioDia(cuando, trabajo, hora, sede);
    const envio = await mandar(wa, armado.name, armado.componentes, armado.texto, {
      vehiculoId: raw.vehiculo_id,
      nombre: cli?.nombre,
    });
    if (envio === "plantilla") {
      return { ok: false, enviados, sinTelefono, error: `La plantilla ${armado.name} todavía no está aprobada.` };
    }
    const { error: upErr } = await sb
      .from("citas_taller")
      .update({ [columna]: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", raw.id);
    if (upErr) return { ok: false, enviados, error: upErr.message };
    enviados += 1;
  }
  return { ok: true, enviados, sinTelefono };
}

export function avisarVispera() {
  return avisarCuando("aviso_vispera_at", sumarDias(hoyPanama(), 1), "vispera");
}

export function avisarMismoDia() {
  return avisarCuando("aviso_dia_at", hoyPanama(), "dia");
}

/** Envía por WhatsApp (+507 6623-6501) la cita recién agendada desde Mantenimiento. */
export async function notificarCitaAgendada(input: {
  vehiculoId: string;
  tipo: TipoCitaTaller;
  fecha: string;
  horaTexto?: string | null;
  sucursal: SedeTaller;
  trabajo?: string | null;
  montoCliente?: number | null;
}): Promise<
  | { enviado: true }
  | { enviado: false; motivo: string }
> {
  if (!phoneIdMantenimiento()) {
    return { enviado: false, motivo: "falta WHATSAPP_MANTENIMIENTO_PHONE_NUMBER_ID" };
  }
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("contratos")
    .select("cliente:clientes(nombre, whatsapp, telefono)")
    .eq("vehiculo_id", input.vehiculoId)
    .eq("estado", "activo")
    .limit(1)
    .maybeSingle();
  if (error) return { enviado: false, motivo: error.message };

  const cli = uno(
    (data as {
      cliente:
        | { nombre?: string | null; whatsapp: string | null; telefono: string | null }
        | { nombre?: string | null; whatsapp: string | null; telefono: string | null }[]
        | null;
    } | null)?.cliente,
  );
  const wa = normalizarTelefono(cli?.whatsapp ?? cli?.telefono ?? null);
  if (!wa) return { enviado: false, motivo: "el cliente no tiene WhatsApp registrado" };

  const cuando = fechaConDia(input.fecha);
  const hora = horaDeCita(input.tipo, input.horaTexto ?? null);
  const sede = etiquetaSedeTaller(input.sucursal);

  const armado =
    input.tipo === "mantenimiento_6000"
      ? armarMantenimiento6000(cuando, hora, sede)
      : input.tipo === "revision_mensual"
        ? armarRevisionMensual(cuando)
        : input.tipo === "kit_tiempos"
          ? armarKitTiempos(cuando, hora, sede, input.montoCliente ?? "73")
          : armarCitaMecanica(cuando, hora, input.trabajo?.trim() || etiquetaTipoCita(input.tipo));

  try {
    const envio = await mandar(wa, armado.name, armado.componentes, armado.texto, {
      vehiculoId: input.vehiculoId,
      nombre: cli?.nombre ?? null,
    });
    if (envio === "plantilla") {
      return { enviado: false, motivo: `la plantilla ${armado.name} no está aprobada en Meta` };
    }
    return { enviado: true };
  } catch (e) {
    return { enviado: false, motivo: e instanceof Error ? e.message : "error al enviar WhatsApp" };
  }
}
