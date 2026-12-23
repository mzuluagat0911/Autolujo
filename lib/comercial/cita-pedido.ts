import { diaSemana, fechaConDia, sumarDias } from "@/lib/cartera/fecha";
import { nombreDeWhatsApp } from "./lead";
import { sedeDesdeTexto, sedePorId, type SedeId } from "./sedes";

/** Celular legible. Panamá en 8 dígitos; el resto con su código de país. */
export function telefonoVisible(wa: string, celular: string | null): string {
  const raw = (celular || wa).replace(/\D/g, "");
  if (raw.startsWith("507") && raw.length === 11) {
    const d = raw.slice(3);
    return `${d.slice(0, 4)}-${d.slice(4)}`;
  }
  if (raw.length === 8) return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  if (raw.startsWith("57") && raw.length === 12) {
    const d = raw.slice(2);
    return `+57 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
  }
  if (raw.length > 8) return `+${raw}`;
  return celular || wa;
}

/** Un sí a la cita, y nada más. "Ok, me interesa un carro" no confirma. */
export function textoEsConfirmacion(texto: string): boolean {
  const t = texto
    .trim()
    .toLowerCase()
    .replace(/[❓❔]/g, "?")
    .replace(/[!.,]+$/g, "");
  if (!t || t.length > 40 || t.includes("?")) return false;
  return /^(?:s[ií](?: confirmo)?|ok(?:ay|ey)?(?: voy)?|dale|dele|confirmo|confirmad[oa]|listo|va|de acuerdo|perfecto|ah[ií] (?:voy|estar[eé])|si voy|all[aá] estar[eé])$/.test(t);
}

/** Preguntó teléfono, requisitos, precio… no está agendando en este turno. */
export function clienteHablaDeOtraCosa(texto: string): boolean {
  const t = plano(texto);
  if (/\b(cita|agend|hora|sede|juan dia[sz]?|chorrera)\b/.test(t)) return false;
  return /telefono|llamar|numero para|whatsapp|requisitos|documento|abono|deposito|devol|reembols|letra|cuanto|precio|foto|fotos|modelo|modelos|manual|automatic|video|como llegar|panapass|a[nñ]os|contrato|usad|catalogo|carros hay|quincen|cobertura|veracruz|agente|asesor|kilometr|son nuevos|feriado|seguro|incluye/.test(
    t,
  );
}

/** "Por la mañana" / "por la tarde" sin una hora. */
export function franjaHoraria(texto: string): "manana" | "tarde" | null {
  const t = plano(texto);
  if (/\d/.test(t)) return null;
  if (/por la tarde|en la tarde|de tarde/.test(t)) return "tarde";
  if (/por la manana|en la manana|de manana/.test(t)) return "manana";
  return null;
}

export function clienteDiceQueNoLlega(texto: string): boolean {
  const t = plano(texto);
  return /no me da|no me dara|no (me )?lleg|no voy a llegar|no llegare|no alcanzo|muy tarde|no me va a dar/.test(t);
}

/** Un hola suelto. No es una pregunta sobre la cita. */
export function esSaludoCorto(texto: string): boolean {
  const t = plano(texto)
    .replace(/[!.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(hola|buenas|buenos dias|buenas tardes|buenas noches|buen dia|hey|ola)$/.test(t);
}

/** La espera de 2 s solo junta un "hola" u "ok". Un botón o una frase ya se responde. */
export function convieneEsperarOtroMensaje(texto: string): boolean {
  const t = texto.trim();
  if (!t) return false;
  if (t.length > 16) return false;
  return esSaludoCorto(t) || /^(ok|okay|okey|si|sí|dale|va|listo)$/i.test(t);
}

export function horaCitaYaPaso(citaHora: string, ahora: string): boolean {
  return ahora.slice(0, 5) >= citaHora.slice(0, 5);
}

/** Si solo saludó y ya tiene cita: no reconfirmar. Preguntar cómo le fue o un "lo esperamos". */
export function mensajeSaludoConCita(opts: {
  fecha: string;
  hora: string;
  sede: string;
  hoy: string;
  ahora: string;
}): string {
  const sede = sedePorId(opts.sede)?.nombre ?? "la sede";
  const hora = horaComercial(opts.hora);
  if (opts.fecha < opts.hoy) {
    return "Hola. ¿Pudo ir a la visita? Si quiere, le busco otro día.";
  }
  if (opts.fecha === opts.hoy && horaCitaYaPaso(opts.hora, opts.ahora)) {
    return "Hola. ¿Cómo le fue en la visita de hoy? Si necesita otra fecha, me dice y se la dejo.";
  }
  if (opts.fecha === opts.hoy) {
    return `Hola. Lo esperamos hoy a las ${hora} en ${sede}.`;
  }
  return `Hola. Lo esperamos el ${fechaConDia(opts.fecha)} a las ${hora} en ${sede}.`;
}

function plano(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** "13:00" → "1 p. m." */
export function horaComercial(hora: string): string {
  const [hs, ms] = hora.slice(0, 5).split(":");
  let h = Number(hs);
  const m = Number(ms);
  if (!Number.isFinite(h)) return hora;
  const sufijo = h >= 12 ? "p. m." : "a. m.";
  h = h % 12 || 12;
  if (!m) return `${h} ${sufijo}`;
  return `${h}:${String(m).padStart(2, "0")} ${sufijo}`;
}

/** Está corrigiendo o preguntando el día de la visita que ya tiene. */
export function preguntaPorElDiaDeLaCita(texto: string): boolean {
  const t = plano(texto);
  return /mi cita|no era hoy|era hoy|es hoy|la cita es|para hoy|que dia/.test(t);
}

/** El cliente dice que la cita guardada no es el día que pidió. */
export function clienteCorrigeLaCita(texto: string): boolean {
  const t = plano(texto);
  return /no era|no es enero|no para enero|nopara enero|no seria|es para manana|para manana|la cita es manana|no es hoy|no es ese dia|no es el \d{1,2}|enero no|no \d{1,2} de enero/.test(
    t,
  );
}

/** El día que nombró el cliente, sin mirar lo que escribió Lucía. */
export function fechaDichaPorElCliente(textosCliente: string[], hoy: string): string | null {
  const delCliente = ultimaSenalDia(textosCliente);
  if (!delCliente) return null;
  return fechaDeSenal(delCliente.senal, hoy, delCliente.suelto);
}

/** "?" o un signo suelto. No es una pregunta nueva. */
export function esDudaSuelta(texto: string): boolean {
  return /^[\s?¿!¡.❓❔]+$/.test(texto.trim());
}

/** Un "?" repite la cita solo si lo anterior no era una pregunta concreta. */
export function repiteCitaPorDuda(texto: string, anterior: string | null): boolean {
  if (!esDudaSuelta(texto)) return false;
  if (!anterior?.trim()) return true;
  const t = plano(anterior);
  return !/paz|transit|historial|llanta|colision|choque|recibo|abono|letra|cuanto|precio|donde|horario|requisit|autom|manual/.test(
    t,
  );
}

export function pideMoverLaCita(texto: string): boolean {
  const t = plano(texto);
  return /cambi|reagend|mover|pasala|pasarla|cancel|mejor en/.test(t);
}

/** El día real de la cita, sin ofrecer la otra sede. */
export function textoDeLaCitaAbierta(opts: {
  nombre: string | null;
  fecha: string;
  hora: string;
  sede: string;
  hoy: string;
}): string {
  const nombre = nombreDeWhatsApp(opts.nombre);
  const cuando =
    opts.fecha === opts.hoy
      ? `hoy, ${fechaConDia(opts.fecha)}`
      : opts.fecha === sumarDias(opts.hoy, 1)
        ? `mañana, ${fechaConDia(opts.fecha)}`
        : `el ${fechaConDia(opts.fecha)}`;
  const sede = sedePorId(opts.sede)?.nombre ?? "la sede";
  const cabeza = nombre ? `${nombre}, su cita queda` : "Su cita queda";
  return `${cabeza} ${cuando}, a las ${horaComercial(opts.hora)}, en ${sede}. Ahí lo esperamos.`;
}

const DIAS_NOMBRE: Record<string, number> = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
};

const DIAS_TEXTO = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** "de lunes a sábado" es el horario de la letra o de la sede, no el día de la cita. */
function sinRangosDeHorario(texto: string): string {
  return texto
    .replace(/\b(?:de\s+)?lunes\s+a\s+sabados?\b/g, " ")
    .replace(/\b(?:de\s+)?lunes\s+a\s+viernes\b/g, " ");
}

function diaDicho(textos: string[]): { dow: number; otro: boolean } | null {
  let ultimo: { dow: number; otro: boolean } | null = null;
  for (const texto of textos) {
    const t = sinRangosDeHorario(plano(texto));
    if (/\botro domingo\b/.test(t)) {
      ultimo = { dow: 0, otro: true };
      continue;
    }
    let mejor: { dow: number; idx: number } | null = null;
    for (const [nombre, dow] of Object.entries(DIAS_NOMBRE)) {
      const idx = t.search(new RegExp(`\\b${nombre}\\b`));
      if (idx >= 0 && (!mejor || idx >= mejor.idx)) mejor = { dow, idx };
    }
    if (mejor) ultimo = { dow: mejor.dow, otro: false };
  }
  return ultimo;
}

function numeroDiaDicho(textos: string[]): number | null {
  let ultimo: number | null = null;
  for (const texto of textos) {
    const t = plano(texto);
    if (/24 de diciembre/.test(t) && /sector|junta|vivo|calle|lugar/.test(t)) continue;
    const m =
      t.match(/\b(?:el|dia|ser)\s+(\d{1,2})\b/)
      ?? t.match(/\b(\d{1,2})\s+de\s+(?:diciembre|enero|noviembre)\b/)
      ?? t.match(/^(\d{1,2})$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (n >= 1 && n <= 31) ultimo = n;
  }
  return ultimo;
}

function fechaConNumero(hoy: string, dia: number): string | null {
  const anio = Number(hoy.slice(0, 4));
  const mes = Number(hoy.slice(5, 7));
  const cand = `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  if (cand >= hoy && cand.slice(8) === String(dia).padStart(2, "0")) return cand;
  const siguiente = mes === 12 ? `${anio + 1}-01-${String(dia).padStart(2, "0")}` : `${anio}-${String(mes + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  return siguiente >= hoy ? siguiente : null;
}

/** Un "10" suelto es la hora. Solo es el día si ese número todavía cae este mes. */
function fechaDeNumeroSuelto(hoy: string, dia: number): string | null {
  const cand = `${hoy.slice(0, 8)}${String(dia).padStart(2, "0")}`;
  if (cand >= hoy && cand.slice(8) === String(dia).padStart(2, "0")) return cand;
  return null;
}

function esNumeroSuelto(texto: string): boolean {
  return /^\d{1,2}$/.test(plano(texto).trim());
}

function proximaFechaDeDia(hoy: string, dow: number, saltarPrimera: boolean): string {
  let vistas = 0;
  for (let i = 0; i <= 21; i++) {
    const fecha = sumarDias(hoy, i);
    if (diaSemana(fecha) !== dow) continue;
    if (saltarPrimera && vistas === 0) {
      vistas += 1;
      continue;
    }
    return fecha;
  }
  return hoy;
}

type SenalDia =
  | { tipo: "numero"; dia: number }
  | { tipo: "dow"; dow: number; otro: boolean }
  | { tipo: "hoy" }
  | { tipo: "manana" };

/** El último día que nombró ese mensaje. Un "sábado" viejo no pisa un "hoy" posterior. */
function senalDiaDelTexto(texto: string): SenalDia | null {
  const numero = numeroDiaDicho([texto]);
  if (numero) return { tipo: "numero", dia: numero };
  const dicho = diaDicho([texto]);
  if (dicho) return { tipo: "dow", dow: dicho.dow, otro: dicho.otro };
  const t = plano(texto);
  if (/\bhoy\b/.test(t) || /\boi\b/.test(t)) return { tipo: "hoy" };
  // "10 de la mañana" es la hora. No es el día de mañana.
  const sinFranja = t
    .replace(/\b(?:de|por|en)\s+la\s+manana\b/g, " ")
    .replace(/\bla\s+manana\b/g, " ");
  if (/\bmanana\b/.test(sinFranja)) return { tipo: "manana" };
  return null;
}

function ultimaSenalDia(textos: string[]): { senal: SenalDia; suelto: boolean } | null {
  // Si ya dijo el día, el número de después es la hora: "sábado" y luego "8", o "22" y luego "10".
  for (let i = textos.length - 1; i >= 0; i--) {
    const senal = senalDiaDelTexto(textos[i]);
    if (!senal) continue;
    if (esNumeroSuelto(textos[i]) && textos.slice(0, i).some((texto) => senalDiaDelTexto(texto))) continue;
    return { senal, suelto: esNumeroSuelto(textos[i]) };
  }
  return null;
}

function fechaDeSenal(senal: SenalDia, hoy: string, suelto = false): string | null {
  if (senal.tipo === "hoy") return hoy;
  if (senal.tipo === "manana") return sumarDias(hoy, 1);
  if (senal.tipo === "numero") return suelto ? fechaDeNumeroSuelto(hoy, senal.dia) : fechaConNumero(hoy, senal.dia);
  return proximaFechaDeDia(hoy, senal.dow, senal.otro);
}

/** Si el día de la semana y el número no coinciden, vale lo que dijo el cliente. */
export function fechaCitaCoherente(opts: {
  fecha: string | null;
  textosCliente: string[];
  textosTodos: string[];
  hoy: string;
}): string | null {
  const delCliente = ultimaSenalDia(opts.textosCliente);
  if (delCliente) {
    const fecha = fechaDeSenal(delCliente.senal, opts.hoy, delCliente.suelto);
    if (fecha) return fecha;
  }
  // Si el cliente no nombró el día, vale el sábado que Lucía ya le confirmó.
  // "de lunes a sábado" de la bienvenida no cuenta: es el horario, no la cita.
  const deLucia = ultimaSenalDia(opts.textosTodos);
  if (deLucia?.senal.tipo === "dow") {
    const esperada = proximaFechaDeDia(opts.hoy, deLucia.senal.dow, deLucia.senal.otro);
    if (!opts.fecha || diaSemana(opts.fecha) !== deLucia.senal.dow) return esperada;
    if (deLucia.senal.otro && opts.fecha !== esperada) return esperada;
  }
  if (opts.fecha && /^\d{4}-\d{2}-\d{2}$/.test(opts.fecha) && opts.fecha >= opts.hoy) return opts.fecha;
  return opts.fecha;
}

/** Corrige "domingo 22" cuando ese número no cae en domingo. */
export function corregirFechaEnTexto(texto: string, hoy: string, textosCliente: string[]): string {
  return texto.replace(
    /\b(domingo|lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado)\s+(\d{1,2})(?:\s+de\s+[a-záéíóú]+)?/gi,
    (todo, diaNombre: string, numero: string) => {
      const dow = DIAS_NOMBRE[plano(diaNombre)];
      const fechaNumero = fechaConNumero(hoy, Number(numero));
      if (dow == null || !fechaNumero) return todo;
      if (diaSemana(fechaNumero) === dow) return todo;
      const clienteAceptoNumero = numeroDiaDicho(textosCliente) === Number(numero);
      if (clienteAceptoNumero) {
        return `${DIAS_TEXTO[diaSemana(fechaNumero)]} ${Number(numero)}`;
      }
      const correcta = proximaFechaDeDia(hoy, dow, /\botro domingo\b/.test(plano(textosCliente.join(" "))) && dow === 0);
      return `${DIAS_TEXTO[dow]} ${Number(correcta.slice(8))}`;
    },
  );
}

function horaDicha(textos: string[]): string | null {
  let ultima: string | null = null;
  for (const texto of textos) {
    const t = plano(texto);
    const tarde = /tarde|p\.?\s*m/.test(t);
    const manana = /manana|a\.?\s*m/.test(t);
    const m =
      t.match(/\b(\d{1,2})[:.](\d{2})\b/)
      ?? t.match(/\b(\d{1,2})\s*(?:a\.?\s*m\.?|p\.?\s*m\.?|am|pm)\b/)
      ?? t.match(/\ba las (\d{1,2})\b/)
      ?? t.match(/\blas (\d{1,2})\b/);
    if (!m) continue;
    let hora = Number(m[1]);
    const minuto = m[2] ? Number(m[2]) : 0;
    if (hora > 23 || minuto > 59) continue;
    if (tarde && hora < 12) hora += 12;
    if (manana && hora === 12) hora = 0;
    if (!tarde && !manana && hora >= 1 && hora <= 6) hora += 12;
    ultima = `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
  }
  return ultima;
}

function nombreDicho(textosCliente: string[]): string | null {
  for (let i = textosCliente.length - 1; i >= 0; i--) {
    const t = textosCliente[i].trim();
    const m = t.match(/(?:me llamo|mi nombre(?: es)?|soy)\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ .]{1,60})/i);
    if (m) return m[1].trim();
    if (
      /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ .]{2,50}$/.test(t)
      && t.split(/\s+/).length >= 2
      && t.split(/\s+/).length <= 5
      && !sedeDesdeTexto(t)
      && !/panama|panamá|colon|colón|chorrera|arraijan|pedregal|tocumen/i.test(t)
    ) {
      return t;
    }
  }
  return null;
}

function lugarDicho(textosCliente: string[]): string | null {
  for (let i = textosCliente.length - 1; i >= 0; i--) {
    const t = textosCliente[i].trim();
    if (t.length < 3 || t.length > 60) continue;
    if (/\?|cita|agend|hora|sabado|sábado|domingo|lunes/.test(plano(t))) continue;
    if (sedeDesdeTexto(t) && t.split(/\s+/).length <= 3) return t;
    if (/panama|panamá|colon|colón|chorrera|arraijan|arraiján|tocumen|pedregal|san miguelito|villa zaita|24 de diciembre/i.test(t)) {
      return t;
    }
  }
  return null;
}

const HUECO_TRAMO_MS = 12 * 60 * 60 * 1000;

type MensajeTramo = { direccion: "in" | "out"; texto: string; creado?: string };

/** El tramo vivo empieza después de 12 horas sin que el cliente escriba. */
export function historialDelTramo<T extends MensajeTramo>(historial: T[]): T[] {
  let inicio = 0;
  let ultimoCliente: number | null = null;
  for (let i = 0; i < historial.length; i++) {
    if (historial[i].direccion !== "in" || !historial[i].creado) continue;
    const cuando = Date.parse(historial[i].creado!);
    if (!Number.isFinite(cuando)) continue;
    if (ultimoCliente != null && cuando - ultimoCliente > HUECO_TRAMO_MS) inicio = i;
    ultimoCliente = cuando;
  }
  return historial.slice(inicio);
}

/** La última sede que el cliente dijo en este tramo. */
export function sedeDelTramo(historial: MensajeTramo[]): SedeId | null {
  let sede: SedeId | null = null;
  for (const mensaje of historialDelTramo(historial)) {
    if (mensaje.direccion !== "in") continue;
    const dicha = sedeDesdeTexto(mensaje.texto);
    if (dicha) sede = dicha;
  }
  return sede;
}

/** Si el chat ya cerró sede, día, hora, nombre y lugar, arma el pedido sin esperar otra ficha. */
export function pedidoDesdeChat(opts: {
  historial: MensajeTramo[];
  hoy: string;
  nombre?: string | null;
  lugar?: string | null;
}): {
  accion: "agendar";
  nombre: string;
  sede: SedeId;
  fecha: string;
  hora: string;
  lugar: string;
  celular: null;
} | null {
  const tramo = historialDelTramo(opts.historial);
  const textosCliente = tramo.filter((m) => m.direccion === "in").map((m) => m.texto);
  const textosTodos = tramo.map((m) => m.texto);
  const sede = sedeDelTramo(opts.historial);
  const fecha = fechaCitaCoherente({
    fecha: null,
    textosCliente,
    textosTodos,
    hoy: opts.hoy,
  });
  const hora = horaDicha(textosTodos);
  const nombre = (opts.nombre ?? "").trim() || nombreDicho(textosCliente) || "";
  const lugar = (opts.lugar ?? "").trim() || lugarDicho(textosCliente) || "";
  if (!sede || !fecha || !hora || nombre.length < 2 || lugar.length < 2) return null;
  return { accion: "agendar", nombre, sede, fecha, hora, lugar, celular: null };
}

/** El texto le dice al cliente que la visita ya quedó. Una pregunta no cuenta. */
export function afirmaCitaAgendada(texto: string): boolean {
  const t = texto.toLowerCase();
  const afirma =
    /qued[oó] agend|cita queda|la esperamos|lo esperamos|te esperamos|ya qued[oó] agend|cita confirmada|se la dejo confirmada|se la dejo para|quedamos el|nos vemos/.test(
      t,
    );
  if (/\?/.test(t) && !afirma) return false;
  return afirma;
}

/** Si el chat dijo que la cita quedó y no se guardó, no se manda esa confirmación. */
export function mensajeSiCitaNoQuedo(): string {
  return "Todavía no pude dejar la cita en la agenda. ¿Me confirma la sede, el día, la hora, su nombre y de qué lugar es?";
}

/** Si la cita es hoy, no puede decir mañana. Y no ofrece moverla si no se lo pidieron. */
export function ajustarMensajeDeCita(
  texto: string,
  opts: { hoy: string; fechaCita: string | null; cliente: string },
): string {
  let out = texto;
  if (opts.fechaCita && opts.fechaCita === opts.hoy) {
    const dia = fechaConDia(opts.hoy).toLowerCase();
    if (out.toLowerCase().includes(dia)) out = out.replace(/\bmañana\b/gi, "hoy");
    out = out.replace(/\bcita de mañana\b/gi, "cita de hoy");
    out = out.replace(/\bcita para mañana\b/gi, "cita para hoy");
  }
  if (!pideMoverLaCita(opts.cliente)) {
    out = out
      .replace(/,?\s*o prefiere(?: que la)? agend(?:arla|emos) en [^?.!]+[?.!]?/gi, ".")
      .replace(/\s+\./g, ".")
      .replace(/\.\.+/g, ".")
      .replace(/\?\./g, "?");
  }
  return out.replace(/\s+/g, " ").trim();
}

/** La cita ya está en ese día, hora, sede y nombre. No hace falta volver a confirmarla. */
export function pedidoRepiteCita(
  abierta: { sede: string; fecha: string; hora: string; nombre: string } | null,
  pedido: {
    accion: string;
    sede: string | null;
    fecha: string | null;
    hora: string | null;
    nombre: string | null;
  },
): boolean {
  if (!abierta) return false;
  if (pedido.accion !== "agendar" && pedido.accion !== "reagendar") return false;
  const sede = pedido.sede ?? abierta.sede;
  const fecha = pedido.fecha ?? abierta.fecha;
  const hora = pedido.hora ?? abierta.hora;
  const nombre = (pedido.nombre ?? abierta.nombre).trim().toLowerCase();
  return (
    sede === abierta.sede &&
    fecha === abierta.fecha &&
    hora === abierta.hora &&
    nombre === abierta.nombre.trim().toLowerCase()
  );
}
