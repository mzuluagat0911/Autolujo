// El asistente del equipo. Lee la base con herramientas y responde con el modelo.
// Fase 1: cómo funciona. Fase 2: consultas de lectura. No ejecuta cambios.

import { generateText, tool, type ModelMessage } from "ai";
import { z } from "zod";
import {
  MODELO_ASISTENTE,
  MODELO_ASISTENTE_FALLBACK,
  modeloAsistente,
  modeloAsistenteFallback,
  opcionesModelo,
  temperaturaModelo,
} from "@/lib/ai/provider";
import { hoyPanama } from "@/lib/cartera/fecha";
import type { ModuloId } from "@/lib/equipo/modulos";
import { createServerSupabase } from "@/lib/supabase/server";
import { textoCatalogo } from "./catalogo";
import { columnasDe, consultarTabla, resumirTabla, type Filtro } from "./consultar";
import { resumenComercialAsistente } from "./comercial";
import { alertasOperaciones } from "./operaciones";
import { casoDeCarro } from "./caso";
import { cobroDeCarro, saldoCartera } from "./cobro";
import { cumpleanosDe, panapassDe } from "./ficha";
import { manualDe } from "./manual";
import { fichasPara, rutaAsistenteOk } from "./router";
import { pagosChoque, resumenSeguros } from "./seguros";
import { cifrasSinFuente } from "./verificar";
import { fichaDeCarro, planCuotasDe } from "./datos";
import { elegirConsulta, esPreguntaDeUso } from "./elegir";
import { buscarPantallas, pantallasDeUso } from "./plataforma";
import {
  acuerdosDeCarro,
  cargosDeCarro,
  choqueDeCarro,
  citasDeCarro,
  exClienteDe,
  hojaDeCarro,
  inventarioDe,
  metaDeMes,
  pagosDeCarro,
  polizaDeCarro,
  correrReceta,
  solicitudesDe,
} from "./recetas";

export type TurnoAsistente = { rol: "user" | "assistant"; texto: string };

export type ConsultaHecha = { herramienta: string; entrada: unknown; salida: unknown };

export type RespuestaAsistente = {
  texto: string;
  consultas: ConsultaHecha[];
  /** Cifras que siguieron sin fuente después de la segunda vuelta. */
  sinValidar: number[];
  reintento: boolean;
};

const FiltroZ = z.object({
  columna: z.string(),
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "ilike", "in", "is"]),
  valor: z.string(),
});

function filtrosDe(lista: z.infer<typeof FiltroZ>[] | undefined): Filtro[] | undefined {
  return lista?.map((f) => ({ columna: f.columna, op: f.op, valor: f.valor }));
}

function herramientas(modulos: readonly ModuloId[]) {
  return {
    columnas: tool({
      description: "Columnas reales de una tabla de la lista. Úsala antes de filtrar si no estás seguro del nombre.",
      inputSchema: z.object({ tabla: z.string() }),
      execute: async (input) => columnasDe(modulos, input.tabla),
    }),
    alertas_operaciones: tool({
      description:
        "Lo que muestra Operaciones: mantenimiento (6.000 km), kit (kit de tiempos), licencias o revisado. Por defecto solo lo pendiente. Para un carro puntual (km desde su último mantenimiento, cuánto le falta para el kit), pasa carro (ej. 92, KW130, G07).",
      inputSchema: z.object({
        tipo: z.enum(["mantenimiento", "kit", "licencias", "revisado"]),
        todos: z.boolean().optional(),
        carro: z.string().optional(),
      }),
      execute: async (input) => alertasOperaciones(input.tipo, !input.todos, input.carro),
    }),
    ficha_carro: tool({
      description:
        "Ficha de Carros: placa, marca, modelo, año, color, tipo, chasis, motor, Panapass, km y estado. Acepta 92, AL10, KW130, G07, o un chasis o motor. Es la única fuente de chasis, motor, color y tipo.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => fichaDeCarro(input.carro),
    }),
    plan_cuotas: tool({
      description:
        "Cuotas que faltan del plan (lunes a sábado contra el total del contrato). Con carro o con nombre de cliente: ese contrato. Sin ninguno: quién está Por terminar (60 o menos, o el plan ya cumplido). No es lo que deben hoy: eso es cobro_hoy.",
      inputSchema: z.object({ carro: z.string().optional(), nombre: z.string().optional() }),
      execute: async (input) => planCuotasDe({ carro: input.carro, nombre: input.nombre }),
    }),
    como_funciona: tool({
      description:
        "Cómo funciona una pantalla. Pasa el nombre (Carros, Clientes, Aprobaciones, Agenda, Meta de cobranza) o la ruta. Úsala antes de explicar una pantalla que no esté ya en las fichas de esta pregunta.",
      inputSchema: z.object({ tema: z.string() }),
      execute: async (input) => {
        const halladas = buscarPantallas(input.tema);
        if (halladas.length === 0) return { error: "No hay una pantalla con ese nombre." };
        return {
          pantallas: halladas.map((p) => ({ nombre: p.label, ruta: p.href, que: p.que })),
        };
      },
    }),
    panapass: tool({
      description:
        "Número de Panapass (el tag) de un carro. Acepta 92, AL10, KW130 o G07. Ese número sí se responde.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => panapassDe(input.carro),
    }),
    cumpleanos: tool({
      description:
        "Cumpleaños. Sin carro: quién cumple en esa fecha (hoy si no pasas fecha). Con carro: la fecha de nacimiento de ese cliente y si hoy le toca el día libre.",
      inputSchema: z.object({
        fecha: z.string().optional(),
        carro: z.string().optional(),
      }),
      execute: async (input) => cumpleanosDe(input),
    }),
    consultar: tool({
      description:
        "Lee filas de una tabla permitida. Filtros: eq, neq, gt, gte, lt, lte, ilike, in (valores separados por coma), is (null). Máximo 80 filas. Para un total o un conteo usa resumir.",
      inputSchema: z.object({
        tabla: z.string(),
        columnas: z.string().optional(),
        filtros: z.array(FiltroZ).optional(),
        orden: z.object({ columna: z.string(), asc: z.boolean().optional() }).optional(),
        limite: z.number().int().min(1).max(80).optional(),
      }),
      execute: async (input) =>
        consultarTabla(modulos, {
          tabla: input.tabla,
          columnas: input.columnas,
          filtros: filtrosDe(input.filtros),
          orden: input.orden,
          limite: input.limite,
        }),
    }),
    resumir: tool({
      description:
        "Cuenta filas (sin columna) o suma una columna numérica (con columna), con los mismos filtros. Úsalo para totales y conteos.",
      inputSchema: z.object({
        tabla: z.string(),
        columna: z.string().optional(),
        filtros: z.array(FiltroZ).optional(),
      }),
      execute: async (input) =>
        resumirTabla(modulos, {
          tabla: input.tabla,
          columna: input.columna,
          filtros: filtrosDe(input.filtros),
        }),
    }),
    caso_carro: tool({
      description:
        "Un carro completo: total de hoy, por qué no sale para contrato nuevo, préstamo, y los cargos aparte de la letra con el pago que los cubre y la hora en que se cargaron. Acepta 92, AL10, KW130 o G07. Úsala para 'por qué' un saldo, un mantenimiento o una lista. El monto del mensaje sigue siendo aPagarHoy.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => casoDeCarro(input.carro),
    }),
    cobro_hoy: tool({
      description:
        "Total a pagar hoy de un carro, con el desglose del mensaje. Acepta 92, AL10, KW130 o G07. Es la única cifra de cobro que puedes decir.",
      inputSchema: z.object({
        carro: z.string(),
      }),
      execute: async (input) => cobroDeCarro(input.carro),
    }),
    saldo_cartera: tool({
      description:
        "Saldo de libro sumado de la cartera. estado: activo (por defecto), suspendido, finalizado, traspasado, devuelto o todos. empresa opcional: AUTOLUJO, KOWUA o GOLD.",
      inputSchema: z.object({
        estado: z.string().optional(),
        empresa: z.string().optional(),
      }),
      execute: async (input) => saldoCartera(input),
    }),
    resumen_comercial: tool({
      description:
        "KPIs de Comercial/Resultados: leads, citas, ganados, vencidos, temperatura, seguimientos de Lucía. Úsala para el pulso de ventas o 'cuántos vencidos'.",
      inputSchema: z.object({}),
      execute: async () => resumenComercialAsistente(),
    }),
    resumen_seguros: tool({
      description:
        "Pulso de choques: abiertos, en audiencia, por confirmar, choques del mes y pagados del mes (por fechaPago). mes opcional YYYY-MM.",
      inputSchema: z.object({ mes: z.string().optional() }),
      execute: async (input) => resumenSeguros(input),
    }),
    pagos_carro: tool({
      description:
        "Pagos conciliados o manuales de un carro. Con fecha YYYY-MM-DD usa la ventana de las 12:00 a las 11:59 del día siguiente. Un pendiente no cuenta. No uses consultar para esto.",
      inputSchema: z.object({ carro: z.string(), fecha: z.string().optional() }),
      execute: async (input) => pagosDeCarro(input.carro, input.fecha),
    }),
    cargos_carro: tool({
      description:
        "Cargos aparte de la letra de un carro. Si el mismo monto ya está enganchado a un pago, el espejo no entra. Lo de hoy sigue siendo cobro_hoy.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => cargosDeCarro(input.carro),
    }),
    acuerdos_carro: tool({
      description: "Acuerdos activos de un carro: abono inicial o acuerdo de pago, con saldo y cuotas. No es lo que se cobra hoy.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => acuerdosDeCarro(input.carro),
    }),
    ex_cliente: tool({
      description: "Saldo y estado de ex clientes. Con carro o nombre, filtra. Sin eso, el conteo por estado. No devuelve teléfono ni cédula.",
      inputSchema: z.object({ carro: z.string().optional(), nombre: z.string().optional() }),
      execute: async (input) => exClienteDe(input),
    }),
    solicitudes: tool({
      description: "Solicitudes de contrato. pendiente = las que cartera no ha aprobado. aprobada = las ya aprobadas.",
      inputSchema: z.object({ vista: z.enum(["pendiente", "aprobada"]).optional() }),
      execute: async (input) => solicitudesDe(input.vista ?? "pendiente"),
    }),
    citas_carro: tool({
      description: "Citas de la agenda de un carro: tipo, fecha, sede y estado.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => citasDeCarro(input.carro),
    }),
    hoja_carro: tool({
      description: "Últimos eventos de la hoja de vida de un carro.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => hojaDeCarro(input.carro),
    }),
    inventario: tool({
      description: "Existencia de una pieza por sede. codigo opcional. sede: juan_diaz o chorrera. Sin sede muestra las dos.",
      inputSchema: z.object({
        codigo: z.string().optional(),
        sede: z.enum(["juan_diaz", "chorrera"]).optional(),
      }),
      execute: async (input) => inventarioDe(input),
    }),
    meta_mes: tool({
      description: "Meta 100% del mes, la misma de Resumen. mes opcional YYYY-MM. No es el recaudo.",
      inputSchema: z.object({ mes: z.string().optional() }),
      execute: async (input) => metaDeMes(input.mes),
    }),
    poliza_carro: tool({
      description: "Póliza de un carro, o las que vencen en 30 días si no pasas carro.",
      inputSchema: z.object({ carro: z.string().optional() }),
      execute: async (input) => polizaDeCarro(input.carro),
    }),
    choque_carro: tool({
      description: "Choque de un carro: sección, vía, destino y finiquito. Para el pulso del mes usa resumen_seguros.",
      inputSchema: z.object({ carro: z.string() }),
      execute: async (input) => choqueDeCarro(input.carro),
    }),
    pagos_choque: tool({
      description:
        "Lista quién cobró finiquito de choque. mes opcional YYYY-MM (por defecto este mes, por fechaPago). carro opcional (92, AL10, KW130).",
      inputSchema: z.object({
        mes: z.string().optional(),
        carro: z.string().optional(),
      }),
      execute: async (input) => pagosChoque(input),
    }),
  };
}

async function empresas(): Promise<{ codigo: string; id: string }[]> {
  const sb = createServerSupabase();
  const { data } = await sb.from("empresas").select("id, codigo").order("codigo");
  return (data ?? []).map((e) => ({ codigo: String(e.codigo), id: String(e.id) }));
}

export async function responderAsistente(opts: {
  modulos: readonly ModuloId[];
  historial: TurnoAsistente[];
  ruta?: string | null;
}): Promise<RespuestaAsistente> {
  const modulos = opts.modulos;
  const tools = herramientas(modulos);
  const pregunta = [...opts.historial].reverse().find((m) => m.rol === "user")?.texto ?? "";
  const ruta = rutaAsistenteOk(opts.ruta);
  const { fichas, pantalla } = fichasPara(pregunta, ruta);
  const deUso = esPreguntaDeUso(pregunta);
  const eleccion = elegirConsulta(pregunta);
  let oficial: unknown = null;
  if (eleccion?.lista) {
    oficial = await correrReceta(eleccion);
  }
  const lugares = deUso
    ? pantallasDeUso(pregunta)
        .map((p) => `- ${p.label} (${p.href}): ${p.que}`)
        .join("\n")
    : "";
  const lugar = lugares ? `\nDi también dónde se ve, con el enlace:\n${lugares}` : "";
  const guia = oficial
    ? `\nCONSULTA OFICIAL ya corrida (${eleccion?.receta}). Redacta solo estos datos. No los recalcules y no uses consultar para esta cifra.\n${JSON.stringify(oficial).slice(0, 7000)}${lugar}`
    : eleccion
      ? `\nPara esta pregunta usa la herramienta ${eleccion.receta}. No uses consultar ni resumir. Si falta el carro o el nombre, pídelo. No inventes la cifra.${lugar}`
      : deUso
        ? `\nEsta pregunta es de cómo se hace o dónde está una pantalla. Responde con estas pantallas y pon el enlace. No digas que no sabes y no inventes una cifra.\n${lugares || "Usa como_funciona con el nombre de la pantalla."}`
        : "";
  const system = `${manualDe(modulos, {
    hoy: hoyPanama(),
    empresas: await empresas(),
    fichas,
    pantalla,
    ruta,
  })}\n${textoCatalogo(modulos)}${guia}`;
  const messages: ModelMessage[] = opts.historial.slice(-12).map((m) => ({
    role: m.rol,
    content: m.texto.slice(0, 4000),
  }));

  const consultas: ConsultaHecha[] = [];
  const pedir = async (
    modelo: ReturnType<typeof modeloAsistente>,
    modeloId: string,
    msgs: ModelMessage[],
  ) =>
    generateText({
      model: modelo,
      system,
      messages: msgs,
      tools,
      stopWhen: ({ steps }) => steps.length >= 10,
      ...temperaturaModelo(modeloId, 0.1),
      maxOutputTokens: 2400,
      providerOptions: opcionesModelo(modeloId, "low"),
    });
  const correr = async (msgs: ModelMessage[]) => {
    let result;
    try {
      result = await pedir(modeloAsistente(), MODELO_ASISTENTE, msgs);
    } catch (e) {
      console.error("[asistente]", e instanceof Error ? e.message : e);
      result = await pedir(modeloAsistenteFallback(), MODELO_ASISTENTE_FALLBACK, msgs);
    }
    for (const step of result.steps) {
      for (const r of step.toolResults) {
        if (!r) continue;
        consultas.push({ herramienta: r.toolName, entrada: r.input, salida: r.output });
      }
    }
    return result.text.trim();
  };

  const fuentes = () => ({
    sistema: system,
    usuario: opts.historial.filter((m) => m.rol === "user").map((m) => m.texto),
    datos: consultas.map((c) => JSON.stringify(c.salida)),
  });

  const PROMESA = /\b(voy a|déjame|dejame|permíteme|permiteme|intentaré|consultaré|buscaré|revisaré)\b/i;
  const RELLENO =
    /^(claro[,!.]?|por supuesto[,!.]?|con gusto[,!.]?|según los datos[,:.!]?|he consultado[,:.!]?|en base a|cabe destacar|es importante mencionar|déjame|dejame|permíteme|permiteme)/im;

  let texto = await correr(messages);
  let sueltas = cifrasSinFuente(texto, fuentes());
  let reintento = false;
  const avisos: string[] = [];
  if (sueltas.length > 0) {
    avisos.push(
      `estas cifras no salen de ninguna consulta de esta respuesta: ${sueltas.join(", ")}. Vuelve a consultar y responde solo con datos que devuelva una herramienta. Si no puedes validar una cifra, quítala y di qué no pudiste confirmar.`,
    );
  }
  if (PROMESA.test(texto)) {
    avisos.push("dijiste que ibas a hacer algo y no lo hiciste. Hazlo ahora con las herramientas y entrega la respuesta final. Si no se puede, di qué falló.");
  }
  if (RELLENO.test(texto) || texto.split(/\n/).filter((l) => l.trim()).length > 16) {
    avisos.push(
      "tu tono quedó de chatbot o demasiado largo. Reescribe humano: respuesta primero, máximo 12 líneas salvo un listado. Sin Claro/Por supuesto/Según los datos.",
    );
  }
  if (avisos.length > 0) {
    reintento = true;
    texto = await correr([
      ...messages,
      { role: "assistant", content: texto },
      { role: "user", content: `Revisión interna, no la menciones: ${avisos.join(" También: ")}` },
    ]);
    sueltas = cifrasSinFuente(texto, fuentes());
  }

  if (!texto) texto = "No encontré una respuesta con los datos que puedo ver.";
  if (PROMESA.test(texto)) {
    texto = "No pude completar la consulta. Intenta preguntarlo de otra forma o revisa la pantalla directamente.";
  }
  if (/\b(gemini|openai|anthropic|claude|gpt-?\d|entrenad[oa] por|modelo de lenguaje)\b/i.test(texto)) {
    texto = "Soy el asistente de la plataforma AutoLujo.";
  }
  if (sueltas.length > 0) {
    texto = `${texto}\n\nOjo: no pude confirmar ${sueltas.join(", ")} con la base. Tómalo como no validado.`;
  }
  const soloBusqueda =
    !oficial &&
    !deUso &&
    consultas.length > 0 &&
    consultas.every((c) => c.herramienta === "consultar" || c.herramienta === "resumir" || c.herramienta === "columnas");
  if (soloBusqueda && !/búsqueda en la base/i.test(texto)) {
    texto = `${texto}\n\nEsto salió de una búsqueda en la base, no de una consulta oficial de la pantalla.`;
  }
  return { texto, consultas, sinValidar: sueltas, reintento };
}
