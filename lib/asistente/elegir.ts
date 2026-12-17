// Elige la consulta oficial antes de que el modelo arme un filtro.
// Pura: sin base de datos. Si falta el carro, la receta igual queda marcada
// para que el modelo use esa herramienta y no consultar.

export type RecetaOficial =
  | "cobro_hoy"
  | "ficha_carro"
  | "plan_cuotas"
  | "pagos_carro"
  | "cargos_carro"
  | "acuerdos_carro"
  | "ex_cliente"
  | "solicitudes"
  | "citas_carro"
  | "hoja_carro"
  | "inventario"
  | "meta_mes"
  | "poliza_carro"
  | "choque_carro";

export type Eleccion = {
  receta: RecetaOficial;
  carro?: string;
  fecha?: string;
  mes?: string;
  sede?: "juan_diaz" | "chorrera";
  codigo?: string;
  vista?: "pendiente" | "aprobada";
  nombre?: string;
  /** Se puede correr ya, sin pedirle más datos al modelo. */
  lista: boolean;
};

function carroDe(texto: string): string | undefined {
  const pref = texto.match(/\b((?:AL|KW|GD|G)\s*[·.\-]?\s*\d{1,4})\b/i);
  if (pref && !/^al\s+\d/.test(pref[1])) return pref[1].replace(/\s*[·.\-]?\s*/g, "");
  const n = texto.match(/\b(?:carro|el|del|al)\s+#?(\d{1,4})\b/i);
  return n?.[1];
}

function fechaDe(texto: string): string | undefined {
  return texto.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1];
}

function mesDe(texto: string): string | undefined {
  return texto.match(/\b(20\d{2}-\d{2})\b/)?.[1];
}

function sedeDe(texto: string): "juan_diaz" | "chorrera" | undefined {
  if (/chorrera/i.test(texto)) return "chorrera";
  if (/juan\s*d[ií]az/i.test(texto)) return "juan_diaz";
  return undefined;
}

function codigoDe(texto: string): string | undefined {
  const m = texto.match(/c[oó]digo\s+([a-z0-9][a-z0-9-]{1,24})/i);
  return m?.[1];
}

function nombreEx(texto: string): string | undefined {
  const m = texto.match(/ex\s*cliente\s+([a-záéíóúñ]{3,}(?:\s+[a-záéíóúñ]{3,}){0,2})/i);
  return m?.[1];
}

const USO =
  /\b(d[oó]nde|c[oó]mo funciona|c[oó]mo se hace|c[oó]mo hago|c[oó]mo (?:se|lo) (?:usa|registra|aprueba|crea|cita|ancla|carga|concilia|imprime|guarda|cierra|calcula)|qu[eé] es|para qu[eé] sirve|pasos para)\b/i;

const PROCEDIMIENTO =
  /\b(c[oó]mo funciona|c[oó]mo se hace|c[oó]mo hago|c[oó]mo (?:se|lo) (?:usa|registra|aprueba|crea|cita|ancla|carga|concilia|imprime|guarda|cierra|calcula)|qu[eé] es|para qu[eé] sirve|pasos para)\b/i;

/** Cómo se hace, dónde está, qué es. */
export function esPreguntaDeUso(pregunta: string): boolean {
  return USO.test(pregunta.trim());
}

/** Cómo se hace o qué es. Eso no es una consulta. "Dónde" sí puede pedir un dato. */
function esProcedimiento(texto: string): boolean {
  return PROCEDIMIENTO.test(texto);
}

function nombrePersona(texto: string): string | undefined {
  const m = texto.match(
    /\b(?:al cliente|del cliente|cliente|a|al)\s+([a-záéíóúñ]{3,}(?:\s+[a-záéíóúñ]{2,}){0,3})/i,
  );
  if (!m) return;
  const nombre = m[1].replace(/\b(para|ver|cuotas?|faltan|falta|del|plan|hoy)\b.*$/i, "").trim();
  if (!nombre || /^(un|una|el|la|los|las|cliente|clientes)$/i.test(nombre)) return;
  if (/^(un|una|el|la)\b/i.test(nombre)) return;
  return nombre;
}

/** null = no hay consulta oficial; el modelo puede buscar, y la respuesta lo dice. */
export function elegirConsulta(pregunta: string): Eleccion | null {
  const t = pregunta.trim();
  if (!t || esProcedimiento(t)) return null;
  const carro = carroDe(t);

  const fecha = fechaDe(t);
  const mes = mesDe(t);
  const sede = sedeDe(t);
  const base = { carro, fecha, mes, sede };

  if (/\b(por terminar|cuotas?\s+del\s+plan|cu[aá]ntas?\s+cuotas?|cuotas?\s+le\s+faltan)\b/i.test(t)) {
    return { ...base, receta: "plan_cuotas", nombre: carro ? undefined : nombrePersona(t), lista: true };
  }
  if (/\b(chasis|n[uú]mero de motor|motor del|color del carro|ficha del carro)\b/i.test(t)) {
    return { ...base, receta: "ficha_carro", lista: Boolean(carro) };
  }
  if (/\b(cu[aá]nto debe|qu[eé] debe|lo que debe|debe hoy|a pagar hoy|cobro de hoy|mensaje de cobro|total de hoy)\b/i.test(t)) {
    return { ...base, receta: "cobro_hoy", lista: Boolean(carro) };
  }
  if (/\bp[oó]lizas?\b/i.test(t)) {
    return { ...base, receta: "poliza_carro", lista: true };
  }
  if (/\b(choque|colisi[oó]n|finiquito)\b/i.test(t) && carro) {
    return { ...base, receta: "choque_carro", lista: true };
  }
  if (/\bmeta\b/i.test(t) && /\b(cobranza|del mes|100|mes)\b/i.test(t)) {
    return { ...base, receta: "meta_mes", lista: true };
  }
  if (/\b(inventario|repuesto|existencia|stock)\b/i.test(t)) {
    return { ...base, receta: "inventario", codigo: codigoDe(t), lista: true };
  }
  if (/\bhoja de vida\b/i.test(t)) {
    return { ...base, receta: "hoja_carro", lista: Boolean(carro) };
  }
  if (/\bcitas?\b/i.test(t) && /\b(agenda|taller|revisi[oó]n|mantenimiento|kit)\b/i.test(t)) {
    return { ...base, receta: "citas_carro", lista: Boolean(carro) };
  }
  if (/\bsolicitudes?\b|\baprob/i.test(t)) {
    return {
      ...base,
      receta: "solicitudes",
      vista: /\baprobad/i.test(t) ? "aprobada" : "pendiente",
      lista: true,
    };
  }
  if (/\bex\s*clientes?\b/i.test(t)) {
    return { ...base, receta: "ex_cliente", nombre: nombreEx(t), lista: true };
  }
  if (/\bacuerdos?\b/i.test(t)) {
    return { ...base, receta: "acuerdos_carro", lista: Boolean(carro) };
  }
  if (/\bcargos?\b/i.test(t) || /\bqu[eé] se le carg/i.test(t)) {
    return { ...base, receta: "cargos_carro", lista: Boolean(carro) };
  }
  if ((/\bpagos?\b|\bpagó|\babonos?\b|\babonó/i.test(t)) && carro) {
    return { ...base, receta: "pagos_carro", lista: true };
  }
  return null;
}
