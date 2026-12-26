import { generateObject } from "ai";
import { z } from "zod";
import { modeloVision, modeloVisionFallback } from "./provider";

// Datos que extraemos de la prueba de pago (transferencia, depósito o cheque).
export const ComprobanteSchema = z.object({
  es_comprobante: z
    .boolean()
    .describe(
      "true si la imagen es una prueba de pago REAL: captura de transferencia bancaria, recibo de depósito, O la foto de un CHEQUE o de un comprobante físico en papel (se ven datos de pago: monto, banco, referencia o número de cuenta). NO tiene que ser un screenshot de app. false solo si es algo claramente no relacionado: selfie, foto de un carro/persona, meme, o imagen sin ningún dato de pago.",
    ),
  tipo: z
    .enum(["transferencia", "deposito", "cheque", "recibo", "otro"])
    .describe("Qué clase de comprobante es. 'cheque' si es la foto de un cheque; 'otro' si es_comprobante = false."),
  monto: z
    .number()
    .nullable()
    .describe(
      "Valor numérico REAL del pago. CUIDADO con los separadores: en Panamá se usa el punto como decimal ($30.00 = treinta). Pero un comprobante en pesos colombianos usa el punto como separador de MILES ($177.500 = ciento setenta y siete mil quinientos, no 177.50). Devuelve el número verdadero según el formato que veas.",
    ),
  moneda: z
    .string()
    .nullable()
    .describe(
      "Moneda del pago: 'USD' para dólares o balboas panameños (B/.); 'COP' para pesos colombianos; el código que corresponda. null si de verdad no se distingue.",
    ),
  fecha: z
    .string()
    .nullable()
    .describe(
      "Fecha EXACTA impresa en el comprobante, en formato YYYY-MM-DD. Léela tal cual aparece (ej. '02 septiembre 2026' -> 2026-09-02; 'Hoy (02 sep)' -> 2026-09-02; '31 Ago 2026' -> 2026-08-31). NUNCA pongas la fecha de hoy por defecto: si no puedes leerla, pon null y baja la confianza.",
    ),
  hora: z
    .string()
    .nullable()
    .describe(
      "Hora impresa en el comprobante en formato HH:mm (24h, hora de Panamá si se ve). Ej. '18:42', '09:05'. null si no aparece o no se lee con claridad.",
    ),
  referencia: z
    .string()
    .nullable()
    .describe(
      "ID único de la transacción. SIEMPRE hay que buscarlo: es lo que separa dos pagos del mismo día y del mismo monto. Alias: Referencia, Número de confirmación, Nº de comprobante, Comprobante de canje, No. Confirmación, Ref. Solo el código, sin etiqueta. null solo si en la imagen no aparece.",
    ),
  banco: z.string().nullable().describe("Banco o entidad EMISORA (desde dónde se pagó), si es visible."),
  banco_destino: z.string().nullable().describe("Banco o entidad que RECIBE el pago (ej. 'Banco General'), si es visible."),
  numero_carro: z
    .string()
    .nullable()
    .describe(
      "Número de carro/unidad SOLO si el cliente lo escribió en el comentario/descripción (ej. 'CARRO 144', 'auto172' -> '172', 'unidad 144'). Si la descripción dice otra cosa (ej. 'jueves viernes sabado'), pon null. Devuelve solo el número.",
    ),
  cuenta_destino: z
    .string()
    .nullable()
    .describe("Número de cuenta destino a la que se transfirió/depositó, tal como se ve. null si no aparece."),
  confianza: z.enum(["alta", "media", "baja"]).describe("Qué tan confiable es la lectura"),
});

export type Comprobante = z.infer<typeof ComprobanteSchema>;

const PROMPT = `Eres el asistente de cartera de una empresa de renta de autos en Panamá.
Te paso una imagen que el cliente envió por WhatsApp como prueba de pago.

PASO 1 — ¿Es una prueba de pago? Pon es_comprobante = true si es CUALQUIERA de estas:
- captura de una transferencia o pago por app (Banco General, Banistmo, BAC, etc.),
- recibo/voucher de depósito,
- la FOTO de un CHEQUE (tómate el tiempo de leerlo: monto en números y en letras, beneficiario,
  banco, número de cheque, fecha),
- la foto de un comprobante FÍSICO en papel.
No tiene que ser un screenshot de app. Pon es_comprobante = false SOLO si es algo claramente no
relacionado (selfie, foto de un carro/persona, meme, o imagen sin ningún dato de pago). En ese
caso pon el resto de campos en null y tipo = "otro".

PASO 2 — Si es comprobante, extrae con MUCHA precisión:
- tipo: transferencia / deposito / cheque / recibo.
- monto: el valor numérico REAL. Cuidado con los separadores de miles vs decimales (ver abajo).
- moneda: USD si son dólares o balboas (B/.); COP si son pesos colombianos; etc.
- fecha: la fecha EXACTA impresa en el comprobante (YYYY-MM-DD). NUNCA uses la fecha de hoy por
  defecto. Si no la puedes leer, null y baja la confianza.
- hora: si aparece hora en el comprobante, HH:mm en 24h; si no, null.
- referencia: SIEMPRE búscalo antes que nada. Es lo que distingue un pago de otro.
  Un cliente puede mandar 1 o varios pagos el mismo día, del mismo monto. Si el número
  de confirmación es distinto, es OTRO pago. Alias (elige el que esté impreso): Referencia,
  Número de confirmación, Nº de comprobante, Comprobante de canje, No. Confirmación, Ref.
  Devuelve solo el código/número, sin la etiqueta. En un cheque, el número del cheque.
  Si el número está en la imagen y no lo copias, la lectura está mal. Si de verdad no aparece, null y confianza baja.
- banco emisor y banco destino, si se ven.
- cuenta destino: el número de cuenta que RECIBE, tal como aparece. Cópialo dígito
  por dígito, incluidos los que se repiten. Si el comprobante dice 002269, no
  devuelvas 00226: saltarse un 9 hace que el pago parezca de otra cuenta.
- número de carro: SOLO si el cliente lo puso en el comentario/descripción ("CARRO 144", "auto172").
  Si la descripción dice otra cosa (días, nombres), pon null.

SEPARADORES (crítico para el monto):
- Panamá usa USD/balboas con el punto como DECIMAL: "$30.00" = 30 ; "$1,250.50" = 1250.50.
- Pesos colombianos usan el punto como separador de MILES: "$177.500" = 177500 (moneda COP),
  NO 177.50. Fíjate en la moneda y el contexto del banco para no equivocarte por mil.

NO inventes valores. Si un dato no se ve claro, ponlo en null y baja la confianza.`;

const RANGO_CONFIANZA = { alta: 3, media: 2, baja: 1 } as const;

/** ¿Vale la pena pedir una segunda opinión al modelo más fuerte? */
function lecturaFloja(c: Comprobante): boolean {
  if (!c.es_comprobante) return false; // no es comprobante: no hay nada que releer
  // Sin número de confirmación no se puede saber si es otro pago del mismo día.
  return (
    c.confianza === "baja" ||
    c.monto == null ||
    c.fecha == null ||
    c.referencia == null ||
    c.numero_carro == null
  );
}

function puntaje(c: Comprobante): number {
  return (
    RANGO_CONFIANZA[c.confianza] * 10 +
    (c.monto != null ? 4 : 0) +
    (c.numero_carro != null ? 3 : 0) +
    (c.referencia != null ? 8 : 0) +
    (c.cuenta_destino != null ? 1 : 0)
  );
}

/** Se queda con la lectura más completa de las dos. */
function mejor(a: Comprobante, b: Comprobante): Comprobante {
  return puntaje(b) > puntaje(a) ? b : a;
}

/**
 * El modelo barato lee primero. Si se cae o la lectura queda floja, habla el
 * de respaldo. Un fallo del barato no puede saltarse el respaldo: si no, la
 * foto se queda sin pago.
 */
export async function conRespaldo<T>(opts: {
  primaria: () => Promise<T>;
  respaldo: () => Promise<T>;
  floja: (valor: T) => boolean;
  mejor: (a: T, b: T) => T;
  etiqueta: string;
}): Promise<T> {
  let primera: T | undefined;
  let falloPrimera: unknown;
  try {
    primera = await opts.primaria();
  } catch (e) {
    falloPrimera = e;
    console.error(`[comprobante] el modelo principal (${opts.etiqueta}) falló:`, e);
  }
  if (primera !== undefined && !opts.floja(primera)) return primera;

  try {
    const segunda = await opts.respaldo();
    if (primera === undefined) return segunda;
    return opts.mejor(primera, segunda);
  } catch (e) {
    console.error(`[comprobante] el modelo de respaldo (${opts.etiqueta}) falló:`, e);
    if (primera !== undefined) return primera;
    // El error del principal tapaba el del respaldo. Sin los dos, un modelo
    // retirado parece la única falla aunque el respaldo también se haya caído.
    const principal = falloPrimera instanceof Error ? falloPrimera.message : String(falloPrimera ?? "");
    const respaldo = e instanceof Error ? e.message : String(e);
    throw new Error(
      `lectura falló. principal: ${principal.slice(0, 180)}. respaldo: ${respaldo.slice(0, 180)}`,
    );
  }
}

async function extraer(
  modelo: ReturnType<typeof modeloVision>,
  imagePart: string,
): Promise<Comprobante> {
  const { object } = await generateObject({
    model: modelo,
    schema: ComprobanteSchema,
    maxOutputTokens: 600,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: PROMPT },
          { type: "image", image: imagePart },
        ],
      },
    ],
  });
  return object;
}

/**
 * Lee un comprobante y devuelve los campos estructurados.
 * `image` acepta un Buffer (de downloadMedia) o un data URL.
 *
 * Empieza con el modelo barato; si la lectura queda floja (confianza baja o
 * sin monto/carro), pide una segunda opinión al modelo fuerte. De un
 * comprobante mal leído salen pagos mal aplicados, así que la relectura sale
 * más barata que el error.
 */
export async function leerComprobante(
  image: Buffer | string,
  mime = "image/jpeg",
): Promise<Comprobante> {
  const imagePart =
    typeof image === "string"
      ? image
      : `data:${mime};base64,${image.toString("base64")}`;

  return conRespaldo({
    etiqueta: "uno",
    primaria: () => extraer(modeloVision(), imagePart),
    respaldo: () => extraer(modeloVisionFallback(), imagePart),
    floja: lecturaFloja,
    mejor,
  });
}

// ---------------------------------------------------------------------------
// Lectura de VARIOS comprobantes en una sola foto.
// La gente fotografía 2–3 recibos juntos (ej. dos depósitos). Con un solo
// objeto se perdía todo menos uno. Aquí devolvemos una lista: un pago por recibo.
// ---------------------------------------------------------------------------

const ComprobantesSchema = z.object({
  comprobantes: z
    .array(ComprobanteSchema)
    .describe("Un elemento por CADA comprobante/recibo/pago visible en la imagen."),
});

const PROMPT_LISTA = `${PROMPT}

MUY IMPORTANTE — puede haber MÁS DE UN comprobante en la MISMA imagen (ej. dos o tres
recibos de depósito juntos, o varias capturas en un collage). Devuelve un elemento por CADA
pago que veas, con sus propios datos (monto, cuenta destino, referencia, fecha, carro).
- Si hay un solo comprobante, devuelve un solo elemento.
- Si NO hay ningún comprobante, devuelve un solo elemento con es_comprobante = false.
No mezcles dos recibos en uno ni inventes recibos que no están.`;

async function extraerLista(
  modelo: ReturnType<typeof modeloVision>,
  imagePart: string,
): Promise<Comprobante[]> {
  const { object } = await generateObject({
    model: modelo,
    schema: ComprobantesSchema,
    // OpenRouter rechaza la lectura si el tope pedido supera el crédito
    // disponible. 700 alcanza para varios recibos en la misma foto y cabe
    // cuando la cuenta solo puede pagar menos de 1000 tokens de salida.
    maxOutputTokens: 700,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: PROMPT_LISTA },
          { type: "image", image: imagePart },
        ],
      },
    ],
  });
  return object.comprobantes ?? [];
}

/** ¿Alguna lectura válida de la lista quedó floja? */
function listaFloja(lista: Comprobante[]): boolean {
  const validos = lista.filter((c) => c.es_comprobante);
  if (validos.length === 0) return true; // nada válido: vale la pena una segunda opinión
  return validos.some(lecturaFloja);
}

/** Más comprobantes válidos y mejor leídos = mejor lista. */
function puntajeLista(lista: Comprobante[]): number {
  const validos = lista.filter((c) => c.es_comprobante);
  return validos.length * 100 + validos.reduce((s, c) => s + puntaje(c), 0);
}

/**
 * Lee TODOS los comprobantes de una imagen. Devuelve una lista (normalmente 1).
 * Empieza con el modelo barato; si la lista queda floja o vacía, pide una
 * segunda opinión al modelo fuerte y se queda con la lista más completa.
 */
export async function leerComprobantes(
  image: Buffer | string,
  mime = "image/jpeg",
): Promise<Comprobante[]> {
  const imagePart =
    typeof image === "string" ? image : `data:${mime};base64,${image.toString("base64")}`;

  return conRespaldo({
    etiqueta: "lista",
    primaria: () => extraerLista(modeloVision(), imagePart),
    respaldo: () => extraerLista(modeloVisionFallback(), imagePart),
    floja: listaFloja,
    mejor: (a, b) => (puntajeLista(b) > puntajeLista(a) ? b : a),
  });
}
