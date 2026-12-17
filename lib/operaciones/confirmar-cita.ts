// Lee la respuesta del cliente al aviso de taller y, si confirma, deja la cita en la agenda.

import { diaSemana, fechaConDia, hoyPanama, sumarDias } from "@/lib/cartera/fecha";
import { esFeriadoNacional, feriadoNacional } from "@/lib/comercial/feriados";
import { normalizarTelefono } from "@/lib/cartera/telefono";
import { createServerSupabase } from "@/lib/supabase/server";
import { crearCitaTaller, etiquetaTipoCita, type TipoCitaTaller } from "./agenda";
import { etiquetaSedeTaller } from "./sede-entrega";
import { guardarMensajeMantenimiento } from "./chats";
import { phoneIdMantenimiento } from "./whatsapp";
import { idMensajeEnviado } from "@/lib/comercial/entrega";
import { sendText } from "@/lib/whatsapp/client";

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

export type LecturaCita =
  | { tipo: "confirma" }
  | { tipo: "rechaza" }
  | { tipo: "mueve"; fecha: string; hora: string | null }
  | { tipo: "no_clara" };

function plano(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[¿?¡!.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function proximo(hoy: string, dia: number): string {
  const delta = (dia - diaSemana(hoy) + 7) % 7;
  return sumarDias(hoy, delta);
}

function fechaDeMes(hoy: string, dia: number, mes: number): string | null {
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;
  const anio = Number(hoy.slice(0, 4));
  const iso = `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  const prueba = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(prueba.getTime()) || prueba.getUTCDate() !== dia) return null;
  return iso < hoy ? `${anio + 1}-${iso.slice(5)}` : iso;
}

function horaDe(n: string): string | null {
  const am = n.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m)\b/);
  const suelto = n.match(/\ba las (\d{1,2})(?::(\d{2}))?\b/);
  const m = am ?? suelto;
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 12 && !am) return null;
  if (min > 59) return null;
  let turno: "a.m." | "p.m.";
  if (am) {
    const marca = am[3].replace(" ", "");
    const pm = marca.startsWith("p");
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
    turno = h >= 12 ? "p.m." : "a.m.";
    if (h === 0) h = 12;
    else if (h > 12) h -= 12;
  } else if (h >= 1 && h <= 7) {
    turno = "p.m.";
  } else if (h >= 8 && h <= 11) {
    turno = "a.m.";
  } else {
    return null;
  }
  const minutos = min ? `:${String(min).padStart(2, "0")}` : "";
  return `${h}${minutos} ${turno}`;
}

function fechaEnTexto(n: string, hoy: string): string | null {
  if (/\bpasado manana\b/.test(n)) return sumarDias(hoy, 2);
  if (/\bmanana\b/.test(n)) return sumarDias(hoy, 1);
  const nombrado = n.match(/\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/);
  if (nombrado) return fechaDeMes(hoy, Number(nombrado[1]), MESES.indexOf(nombrado[2]) + 1);
  const corta = n.match(/\b(\d{1,2})[/-](\d{1,2})\b/);
  if (corta) return fechaDeMes(hoy, Number(corta[1]), Number(corta[2]));
  const dias = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
  for (let i = 0; i < dias.length; i++) {
    if (new RegExp(`\\b${dias[i]}\\b`).test(n)) return proximo(hoy, i);
  }
  return null;
}

/** El taller no abre en feriado. Si la fecha cae en uno, pasa al día siguiente que sí abre. */
export function fechaAbiertaTaller(fecha: string): string {
  let dia = fecha;
  for (let i = 0; i < 14 && esFeriadoNacional(dia); i++) dia = sumarDias(dia, 1);
  return dia;
}

/** Días de la semana del informe en los que el taller abre. El feriado no entra. */
export function diasAbiertosTaller(desde: string, hasta: string): string[] {
  const out: string[] = [];
  let dia = desde;
  for (let i = 0; i < 21 && dia <= hasta; i++) {
    if (!esFeriadoNacional(dia)) out.push(dia);
    dia = sumarDias(dia, 1);
  }
  return out.length ? out : [fechaAbiertaTaller(desde)];
}

/**
 * Reserva el día abierto con menos citas en esa sede.
 * `carga` usa la llave `sede|fecha` y sube al elegir, para ir llenando la semana.
 */
export function tomarDiaTaller(sede: string, dias: string[], carga: Map<string, number>): string {
  if (!dias.length) return fechaAbiertaTaller(hoyPanama());
  let mejor = dias[0];
  let menor = carga.get(`${sede}|${mejor}`) ?? 0;
  for (const dia of dias.slice(1)) {
    const n = carga.get(`${sede}|${dia}`) ?? 0;
    if (n < menor) {
      menor = n;
      mejor = dia;
    }
  }
  carga.set(`${sede}|${mejor}`, menor + 1);
  return mejor;
}

/** Qué hizo el cliente con la fecha que le ofrecimos. */
export function leerConfirmacion(texto: string, hoy: string, fechaPropuesta: string): LecturaCita {
  const n = plano(texto);
  if (!n) return { tipo: "no_clara" };
  const fecha = fechaEnTexto(n, hoy);
  const hora = horaDe(n);
  const niega = /\bno (puedo|voy|podre)\b|\bno me sirve\b|\bcancel/.test(n);
  const ofreceOtro = /\b(mejor|prefiero|puede ser|cambialo|cambiarla|pasalo|pasala)\b/.test(n);
  if (niega && !(fecha && ofreceOtro)) return { tipo: "rechaza" };
  if (fecha) return { tipo: "mueve", fecha, hora };
  if (hora) return { tipo: "mueve", fecha: fechaPropuesta, hora };
  if (/^(si|ok|okay|dale|confirmo|confirmado|de acuerdo|ahi estoy|ahi estare|ahi voy|perfecto|listo|voy|claro|bueno|esta bien|va|nos vemos|cuenta conmigo)\b/.test(n)) {
    return { tipo: "confirma" };
  }
  return { tipo: "no_clara" };
}

function pareceDeCita(texto: string): boolean {
  return /cita|hora|d[ií]a|fecha|venir|puedo|mañana|manana|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|confir/i.test(texto);
}

type Propuesta = {
  id: string;
  vehiculo_id: string;
  cliente_id: string | null;
  wa_numero: string;
  tipo: TipoCitaTaller;
  fecha: string;
  hora_texto: string | null;
  sucursal: string | null;
  trabajo: string | null;
  monto_cliente: number | null;
};

async function responder(wa: string, texto: string) {
  const phoneId = phoneIdMantenimiento();
  if (!phoneId) return;
  let enviado: unknown;
  try {
    enviado = await sendText(wa, texto, phoneId);
  } catch (e) {
    console.error("[cita-taller] respuesta", e instanceof Error ? e.message : e);
    return;
  }
  await guardarMensajeMantenimiento({
    waNumero: wa,
    texto,
    direccion: "out",
    waMessageId: idMensajeEnviado(enviado),
  });
}

/** Si el mensaje confirma, mueve o rechaza una propuesta abierta, actualiza la agenda. */
export async function atenderRespuestaCita(input: { waNumero: string; texto: string }): Promise<void> {
  const wa = normalizarTelefono(input.waNumero);
  const texto = input.texto.trim();
  if (!wa || !texto || texto.startsWith("[")) return;

  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("propuestas_cita_taller")
    .select("id, vehiculo_id, cliente_id, wa_numero, tipo, fecha, hora_texto, sucursal, trabajo, monto_cliente")
    .eq("wa_numero", wa)
    .eq("estado", "enviada")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    if (!/propuestas_cita_taller|schema cache/i.test(error.message)) {
      console.error("[cita-taller] propuesta", error.message);
    }
    return;
  }
  if (!data) return;
  const prop = data as Propuesta;
  const fechaProp = String(prop.fecha).slice(0, 10);
  const lectura = leerConfirmacion(texto, hoyPanama(), fechaProp);
  if (lectura.tipo === "no_clara") {
    if (!pareceDeCita(texto)) return;
    const cuando = fechaConDia(fechaProp);
    const hora = prop.hora_texto ? ` a las ${prop.hora_texto}` : "";
    await responder(wa, `¿Me confirma si puede venir el ${cuando}${hora}? Si prefiere otro día, escríbalo.`);
    return;
  }

  if (lectura.tipo === "rechaza") {
    await sb
      .from("propuestas_cita_taller")
      .update({ estado: "rechazada", updated_at: new Date().toISOString() })
      .eq("id", prop.id);
    await responder(wa, "Entendido. No dejamos la cita. Cuando pueda, nos escribe y la coordinamos.");
    return;
  }

  const pedida = lectura.tipo === "mueve" ? lectura.fecha : fechaProp;
  const festivo = feriadoNacional(pedida);
  const fecha = fechaAbiertaTaller(pedida);
  const hora = lectura.tipo === "mueve" && lectura.hora ? lectura.hora : prop.hora_texto;
  const { data: ya } = await sb
    .from("citas_taller")
    .select("id")
    .eq("vehiculo_id", prop.vehiculo_id)
    .eq("tipo", prop.tipo)
    .eq("fecha", fecha)
    .in("estado", ["programada", "llego", "hecha"])
    .limit(1)
    .maybeSingle();
  let citaId = (ya as { id: string } | null)?.id ?? null;
  if (!citaId) {
    const creada = await crearCitaTaller({
      vehiculoId: prop.vehiculo_id,
      clienteId: prop.cliente_id,
      tipo: prop.tipo,
      fecha,
      horaTexto: hora,
      sucursal: prop.sucursal === "juan_diaz" || prop.sucursal === "chorrera" ? prop.sucursal : null,
      trabajo: prop.trabajo,
      montoCliente: prop.monto_cliente,
      comentario: "Confirmada por WhatsApp.",
    });
    if (!creada.ok) {
      console.error("[cita-taller] crear", creada.msg);
      await responder(wa, "Recibí su mensaje. Néstor le confirma la cita en un momento.");
      return;
    }
    citaId = creada.id;
  }

  await sb
    .from("propuestas_cita_taller")
    .update({ estado: "confirmada", cita_id: citaId, fecha, hora_texto: hora, updated_at: new Date().toISOString() })
    .eq("id", prop.id);

  const sede = etiquetaSedeTaller(prop.sucursal);
  const cuando = fechaConDia(fecha);
  const aLas = hora ? ` a las ${hora}` : "";
  const aviso = festivo
    ? `El ${fechaConDia(pedida)} es ${festivo} y el taller no abre. `
    : "";
  await responder(
    wa,
    `${aviso}Listo. Quedó agendada su ${etiquetaTipoCita(prop.tipo).toLowerCase()} para el ${cuando}${aLas}, en ${sede}.`,
  );
}
