import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { partirArchivo, textoConArchivo } from "../lib/comercial/archivo.ts";
import { pideUbicacion, sedesParaVideo } from "../lib/comercial/video-sede.ts";
import { esClicDeAnuncio, esSaludoDeClienteNuevo, MENSAJE_BIENVENIDA, sinBienvenidaRepetida } from "../lib/comercial/bienvenida.ts";
import { conRespuestaDeAbono, MENSAJE_ASESOR, mensajeNaturalLucia, mensajeSiFallaLucia, mensajeSiSeRepite } from "../lib/comercial/voz.ts";
import { avisoCitaPendiente } from "../lib/comercial/avisos-cita.ts";
import {
  ajustarMensajeDeCita,
  afirmaCitaAgendada,
  corregirFechaEnTexto,
  esDudaSuelta,
  fechaCitaCoherente,
  mensajeSiCitaNoQuedo,
  pedidoDesdeChat,
  historialDelTramo,
  convieneEsperarOtroMensaje,
  esSaludoCorto,
  franjaHoraria,
  mensajeSaludoConCita,
  pedidoRepiteCita,
  clienteCorrigeLaCita,
  clienteHablaDeOtraCosa,
  fechaDichaPorElCliente,
  preguntaPorElDiaDeLaCita,
  repiteCitaPorDuda,
  telefonoVisible,
  textoDeLaCitaAbierta,
  textoEsConfirmacion,
} from "../lib/comercial/cita-pedido.ts";
import {
  domingoPascua,
  esDiaEspecialComercial,
  esFeriadoNacional,
  fechaMencionada,
  feriadoNacional,
  jornadaOperativa,
  textoFeriado,
  textoJornadaHoy,
  textoJornadaNormal,
  textoNoviembre2026,
} from "../lib/comercial/feriados.ts";
import { mensajePedirHora, sedeDesdeTexto, validarHorario } from "../lib/comercial/sedes.ts";
import { atendidoHasta, entradaYaAtendida, historialConEntradaAlFinal, marcaAtendida, ultimaEntrada } from "../lib/comercial/turno.ts";
import { cobroDeMeta, entregaNueva } from "../lib/comercial/entrega.ts";
import { cabeTextoLibre, inicioMesPanama, plantillaDelMes, proximoSeguimiento, silencioLargo } from "../lib/comercial/cadencia.ts";
import { decisionPiloto, numeroEnPiloto, ordenarPorReciente, pasaFiltroComercial } from "../lib/comercial/piloto.ts";
import { medianaMinutos } from "../lib/comercial/resultados.ts";
import {
  atajoBotonRetomar,
  carroDeInteres,
  conversacionCerrada,
  esSolicitudNoContacto,
  horasHastaSeguimiento,
  textoAtajoRetomar,
  textoSeguimientoLead,
  lecturaLeadConReglas,
  nombreDeWhatsApp,
  textosDelCliente,
  pideAsesorHumano,
  preguntaSiEsBot,
  esPausaPorAsesor,
  etiquetaPendienteComercial,
  MOTIVO_PIDIO_ASESOR,
} from "../lib/comercial/lead.ts";
import { PLANTILLAS_SEGUIMIENTO, contarPlantillasSeguimiento, plantillaAunNoLista, plantillaSeguimiento } from "../lib/comercial/plantillas.ts";

const base = {
  temperatura: "tibio" as const,
  score: 50,
  motivo: "Hay interés inicial.",
};

const caliente = lecturaLeadConReglas(
  ["¿Está disponible el Kia Picanto? Quiero sacar el carro esta semana. ¿Me pueden llamar para una cita?"],
  base,
);
assert.equal(caliente.temperatura, "caliente");
assert.ok(caliente.score >= 70);

const noContactar = lecturaLeadConReglas(
  ["Ya no me interesa, por favor no contactar."],
  { temperatura: "caliente", score: 90, motivo: "Parecía interesado." },
);
assert.equal(noContactar.temperatura, "frio");
assert.ok(noContactar.score <= 15);
assert.equal(esSolicitudNoContacto(["No me contacten más, por favor."]), true);
const soloHola = lecturaLeadConReglas(["Hola"], { temperatura: "frio", score: 20, motivo: "Saludó." });
const conOferta = lecturaLeadConReglas(
  ["Hola", "Ya tenemos carros para separar su vehículo."],
  { temperatura: "frio", score: 20, motivo: "Saludó." },
);
assert.ok(conOferta.score > soloHola.score);
assert.deepEqual(textosDelCliente([
  { direccion: "in", texto: "Hola" },
  { direccion: "out", texto: "Ya tenemos carros para separar su vehículo." },
]), ["Hola"]);
assert.equal(nombreDeWhatsApp("Mateo Zuluaga"), "Mateo Zuluaga");
assert.equal(nombreDeWhatsApp("12345"), null);
assert.equal(nombreDeWhatsApp("❤#Adorada❤#"), "Adorada");
assert.equal(nombreDeWhatsApp("Maria de los Angeles"), "Maria de los Angeles");
assert.equal(nombreDeWhatsApp("José de Dios"), "José de Dios");
assert.equal(nombreDeWhatsApp("alabado sea el señor"), null);
assert.equal(nombreDeWhatsApp("Fe amor paz"), null);
assert.equal(nombreDeWhatsApp("productos milanesa"), null);
assert.equal(nombreDeWhatsApp("Infraestructura J M B"), null);
assert.equal(nombreDeWhatsApp("Dios es Bueno"), null);
assert.equal(nombreDeWhatsApp("Dios"), null);
assert.equal(pideAsesorHumano("Háblale con un agente"), true);
assert.equal(pideAsesorHumano("Pueden llamarme"), true);
assert.equal(pideAsesorHumano("¿Eres un agente?"), false);
assert.equal(preguntaSiEsBot("¿Eres un agente?"), true);
assert.equal(esPausaPorAsesor(MOTIVO_PIDIO_ASESOR), true);
assert.equal(esPausaPorAsesor("Preaprobado: llegó un documento."), false);
assert.equal(esClicDeAnuncio("¡Hola! Quiero más información"), true);
assert.equal(esClicDeAnuncio("¿A cuántos años es el contrato?"), false);
assert.equal(
  sinBienvenidaRepetida(MENSAJE_BIENVENIDA, [
    { direccion: "in", texto: "Hola" },
    { direccion: "out", texto: MENSAJE_BIENVENIDA },
    { direccion: "in", texto: "¡Hola! Quiero más información" },
  ]).includes("tratamientodedatos"),
  false,
);
assert.match(plantillaSeguimiento("alabado sea el señor", 2).texto, /Hola, buenas/);
assert.equal(telefonoVisible("50766432422", null), "6643-2422");
assert.equal(telefonoVisible("573135076319", null), "+57 313 507 6319");
assert.equal(esSolicitudNoContacto(["No me interesa ese Kia, ¿tienen otro?"]), false);

assert.equal(horasHastaSeguimiento("caliente", 1), 3);
assert.equal(horasHastaSeguimiento("tibio", 1), 4);
assert.equal(horasHastaSeguimiento("frio", 1), 6);
assert.equal(horasHastaSeguimiento("caliente", 2), 20);
assert.equal(horasHastaSeguimiento("caliente", 3), 48);
assert.equal(horasHastaSeguimiento("caliente", 4), 96);
assert.equal(horasHastaSeguimiento("caliente", 5), null);

const H = 60 * 60 * 1000;
for (let minuto = 0; minuto < 24 * 60; minuto += 17) {
  const entrada = Date.parse("2026-12-28T00:00:00-05:00") + minuto * 60_000;
  const ultimoEntrante = new Date(entrada).toISOString();
  for (const temperatura of ["caliente", "tibio", "frio"] as const) {
    const uno = proximoSeguimiento({ temperatura, intento: 1, ultimoEntrante, ahora: entrada });
    assert.equal(uno.intento, 1);
    const t1 = Date.parse(uno.at);
    assert.ok(cabeTextoLibre(ultimoEntrante, t1));
    const dos = proximoSeguimiento({ temperatura, intento: 2, ultimoEntrante, ahora: t1 });
    assert.equal(dos.intento, 2, `${ultimoEntrante} ${temperatura}`);
    const t2 = Date.parse(dos.at);
    assert.ok(t2 > t1 && cabeTextoLibre(ultimoEntrante, t2));
    const tres = proximoSeguimiento({ temperatura, intento: 3, ultimoEntrante, ahora: t2 });
    const t3 = Date.parse(tres.at);
    assert.equal(tres.intento, 3);
    assert.ok(t3 - entrada >= 48 * H);
    const cuatro = proximoSeguimiento({ temperatura, intento: 4, ultimoEntrante, ahora: t3 });
    const t4 = Date.parse(cuatro.at);
    assert.equal(cuatro.intento, 4);
    assert.ok(!silencioLargo(ultimoEntrante, t4));
    for (const t of [t1, t2, t3, t4]) {
      const local = new Date(t - 5 * H);
      const hora = local.getUTCHours() + local.getUTCMinutes() / 60;
      assert.ok(hora >= 8 && hora <= 18.5, new Date(t).toISOString());
    }
  }
}
const tarde = "2026-12-20T10:00:00-05:00";
assert.equal(proximoSeguimiento({ temperatura: "tibio", intento: 2, ultimoEntrante: tarde, ahora: Date.parse(tarde) + 30 * H }).intento, 3);
assert.equal(proximoSeguimiento({ temperatura: "tibio", intento: 7, ultimoEntrante: tarde, ahora: Date.parse(tarde) }).intento, 4);
assert.equal(silencioLargo(tarde, Date.parse(tarde) + 8 * 24 * H), true);
assert.equal(inicioMesPanama(Date.parse("2027-01-01T02:00:00Z")), "2026-12-01T05:00:00.000Z");
assert.deepEqual([0, 1, 2].map(plantillaDelMes), [2, 4, 7]);

const pagada = plantillaSeguimiento("Ana", 2).texto;
const historial = [
  { direccion: "in", texto: "Hola", created_at: "2026-12-02T10:00:00-05:00" },
  { direccion: "out", texto: pagada, created_at: "2026-12-02T14:00:00-05:00", autor: "lucia" },
  { direccion: "out", texto: pagada, created_at: "2026-12-04T10:00:00-05:00", autor: "lucia" },
  { direccion: "out", texto: pagada, created_at: "2026-12-05T10:00:00-05:00", autor: "lucia", entrega: "fallido" },
  { direccion: "in", texto: "Sí", created_at: "2026-12-06T10:00:00-05:00" },
  { direccion: "out", texto: pagada, created_at: "2026-12-06T11:00:00-05:00", autor: "humano" },
  { direccion: "out", texto: pagada, created_at: "2026-12-08T10:00:00-05:00", autor: "lucia" },
];
assert.equal(contarPlantillasSeguimiento(historial, "2026-12-01T05:00:00.000Z"), 3);
assert.equal(contarPlantillasSeguimiento(historial, "2027-01-01T05:00:00.000Z"), 0);

assert.equal(cobroDeMeta({ billable: true, type: "regular", category: "marketing" })?.cobro_usd, 0.074);
assert.equal(cobroDeMeta({ billable: true, type: "regular", category: "service" })?.cobro_usd, 0.0113);
assert.equal(cobroDeMeta({ billable: false, type: "free_customer_service", category: "service", subtype: "free_tier" })?.cobro_usd, 0);
assert.equal(cobroDeMeta({ billable: true, type: "regular", category: "otra" })?.cobro_usd, null);
assert.equal(cobroDeMeta(undefined), null);

assert.equal(carroDeInteres("Kia Soluto 2024 manual"), "Kia Soluto 2024");
assert.equal(carroDeInteres("Hyundai Grand i10 o Kia Soluto, según disponibilidad"), "Hyundai Grand i10 o el Kia Soluto");
assert.equal(carroDeInteres(null), null);
assert.match(
  textoSeguimientoLead({ nombre: "Ana", proximaAccion: "¿De qué lugar nos escribe?", intento: 1 }),
  /¿De qué lugar nos escribe\?/,
);
assert.match(
  textoSeguimientoLead({ nombre: "Ana", proximaAccion: "Esperar si pide cita.", intento: 1 }),
  /Juan Díaz o La Chorrera/,
);
assert.match(
  textoSeguimientoLead({
    nombre: "Shaggo",
    proximaAccion: "Preguntar día y hora para la cita en Juan Díaz o La Chorrera.",
    intento: 1,
  }),
  /Juan Díaz o La Chorrera/,
);
for (const nota of [
  "Preguntar día y hora para la cita en Juan Díaz o La Chorrera.",
  "Seguir el tema de la última pregunta.",
  "Preaprobado: llegó un documento. El equipo valida historial y récord.",
  "Pidió hablar con un asesor",
]) {
  for (const intento of [1, 2]) {
    const texto = textoSeguimientoLead({ nombre: "Ana", proximaAccion: nota, intento });
    assert.ok(!texto.includes(nota));
    assert.equal(contarPlantillasSeguimiento([{ direccion: "out", texto, created_at: "2026-12-02T10:00:00Z" }], "2026-12-01T00:00:00Z"), 0);
  }
}
assert.match(
  textoSeguimientoLead({ nombre: "Ana", proximaAccion: "Pedir día y hora para la visita en La Chorrera.", interes: "Kia Soluto 2024", intento: 1 }),
  /La Chorrera a ver el Kia Soluto 2024/,
);
assert.match(
  textoSeguimientoLead({ nombre: null, proximaAccion: null, intento: 2 }),
  /Juan Díaz o La Chorrera/,
);
assert.match(
  textoSeguimientoLead({ nombre: "Ana", proximaAccion: null, lugar: "Tocumen", interes: "Hyundai Grand i10", intento: 2 }),
  /Hyundai Grand i10, le aparto una visita en Juan Díaz/,
);
for (const nota of [
  "Cerrar conversación. No insistir.",
  "Cerrar con empatía. No agendar cita.",
  "Respetar la decisión. No insistir.",
  "No escribirle más; cerrar con una disculpa breve.",
  "Despedida corta sin presionar; si vuelve a escribir, pedir nombre.",
  "Informar que no entregamos en Chiriquí y cerrar la conversación con empatía.",
  "Ninguna. Cliente cerró la conversación.",
  "Informar que no aplica por edad.",
]) assert.equal(conversacionCerrada(nota), true, nota);
for (const nota of [
  null,
  "Esperar si pide requisitos o cita.",
  "Pedir la hora, nombre completo y de qué lugar es para cerrar la cita.",
  "Confirmar si viajará a Panamá o La Chorrera para agendar. Si no, cerrar con empatía.",
  "Esperar respuesta de Adolfo o cerrar la conversación si no hay más interés.",
  "Informar abono requerido y cerrar con empatía si no hay interés en agendar.",
  "Informar que no aplica en Chiriquí y ofrecer visita en sede.",
  "Cliente insiste en automático y pide confirmación de disponibilidad.",
  "Reiterar cita y despedida.",
]) assert.equal(conversacionCerrada(nota), false, String(nota));

const turnoChat = [
  { direccion: "in" as const, texto: "Hola", creado: "2026-12-27T20:00:00.100001+00:00", id: "a" },
  { direccion: "in" as const, texto: "Precio", creado: "2026-12-27T20:00:02.200002+00:00", id: "b" },
  { direccion: "out" as const, texto: "Desde $25.", creado: "2026-12-27T20:00:06.000000+00:00", id: "c" },
];
const hastaB = atendidoHasta(marcaAtendida(ultimaEntrada(turnoChat)));
assert.equal(entradaYaAtendida(turnoChat, "b", hastaB), true);
assert.equal(entradaYaAtendida(turnoChat, "a", hastaB), true);
const hastaA = turnoChat[0].creado;
assert.equal(entradaYaAtendida(turnoChat, "b", hastaA), false);
assert.equal(entradaYaAtendida(turnoChat, "b", null), false);
assert.deepEqual(historialConEntradaAlFinal(turnoChat, "b", hastaA).map((m) => m.id), ["a", "c", "b"]);
assert.equal(atendidoHasta("wamid.123"), null);

assert.equal(PLANTILLAS_SEGUIMIENTO.length, 7);
assert.equal(plantillaSeguimiento("Ana", 2).name, "comercial_seguimiento_2");
assert.match(plantillaSeguimiento("Ana", 2).texto, /Juan Díaz o en La Chorrera/);
assert.match(plantillaSeguimiento(null, 7).texto, /Hola, buenas/);
assert.match(plantillaSeguimiento("Ana", 7).texto, /último mensaje/);
assert.equal(
  plantillaAunNoLista("WhatsApp send falló (400): (#132001) Template name does not exist in the translation"),
  true,
);
assert.equal(plantillaAunNoLista("WhatsApp send falló (400): invalid phone"), false);

assert.equal(
  avisoCitaPendiente({
    fecha: "2026-10-13",
    hora: "10:00",
    ahora: new Date("2026-10-11T18:00:00-05:00"),
  }),
  null,
);
assert.equal(
  avisoCitaPendiente({
    fecha: "2026-10-13",
    hora: "10:00",
    ahora: new Date("2026-10-12T08:00:00-05:00"),
  }),
  "24h",
);
assert.equal(
  avisoCitaPendiente({
    fecha: "2026-10-14",
    hora: "15:00",
    ahora: new Date("2026-10-13T08:00:00-05:00"),
  }),
  "24h",
);
assert.equal(
  avisoCitaPendiente({
    fecha: "2026-10-13",
    hora: "10:00",
    ahora: new Date("2026-10-13T08:00:00-05:00"),
    aviso24hAt: "2026-10-12T15:00:00Z",
  }),
  "dia",
);
assert.equal(
  avisoCitaPendiente({
    fecha: "2026-10-13",
    hora: "08:00",
    ahora: new Date("2026-10-13T07:00:00-05:00"),
    aviso24hAt: "2026-10-12T15:00:00Z",
  }),
  "dia",
);
assert.equal(
  avisoCitaPendiente({
    fecha: "2026-10-13",
    hora: "10:00",
    ahora: new Date("2026-10-13T06:30:00-05:00"),
    aviso24hAt: "2026-10-12T15:00:00Z",
  }),
  null,
);
assert.equal(medianaMinutos([10, 50, 30]), 30);
assert.equal(medianaMinutos([10, 40]), 25);
assert.equal(medianaMinutos([]), null);

assert.deepEqual(decisionPiloto("50760001111", { agente: "recomendacion" }), {
  responde: true,
  envia: false,
});
assert.deepEqual(decisionPiloto("50760001111", { agente: "off" }), {
  responde: false,
  envia: false,
});
assert.deepEqual(decisionPiloto("50760001111", { agente: "on", numeros: "50769998888" }), {
  responde: true,
  envia: true,
});
assert.equal(numeroEnPiloto("50760001111", "6000-1111"), true);
assert.equal(numeroEnPiloto("50760001111", "50769998888"), true);
assert.equal(entregaNueva("enviado", "delivered"), "entregado");
assert.equal(entregaNueva("leido", "delivered"), null);
assert.equal(entregaNueva("entregado", "failed"), "fallido");

const muchos = Array.from({ length: 10_000 }, (_, i) => ({
  ultimoMensajeAt: new Date(Date.now() - i * 1000).toISOString(),
}));
const inicio = performance.now();
const ordenados = ordenarPorReciente(muchos);
const ms = performance.now() - inicio;
assert.equal(ordenados[0]?.ultimoMensajeAt, muchos[0]?.ultimoMensajeAt);
assert.ok(ms < 80, `ordenar 10.000 chats tardó ${ms.toFixed(1)} ms`);

assert.equal(validarHorario("juan_diaz", "2026-10-14", "16:00"), null);
assert.equal(validarHorario("chorrera", "2026-10-14", "16:30") !== null, true);
assert.equal(validarHorario("chorrera", "2026-10-18", "10:00") !== null, true);
assert.equal(validarHorario("juan_diaz", "2026-11-02", "15:00"), null);
assert.equal(validarHorario("juan_diaz", "2026-11-03", "10:00"), null);
assert.equal(validarHorario("chorrera", "2026-11-03", "11:00"), null);
assert.ok(validarHorario("juan_diaz", "2026-11-03", "14:00") !== null);
assert.equal(validarHorario("juan_diaz", "2026-11-04", "16:00"), null);
assert.equal(validarHorario("chorrera", "2026-11-04", "15:00"), null);
assert.ok(validarHorario("juan_diaz", "2026-11-05", "10:00") !== null);
assert.ok(validarHorario("chorrera", "2026-11-05", "10:00") !== null);
assert.equal(validarHorario("juan_diaz", "2026-11-10", "10:00"), null);
assert.equal(validarHorario("chorrera", "2026-11-10", "10:00"), null);
assert.ok(validarHorario("juan_diaz", "2026-11-10", "14:00") !== null);
assert.equal(validarHorario("chorrera", "2026-11-28", "10:00"), null);
assert.ok(validarHorario("chorrera", "2026-11-28", "14:00") !== null);
const marcado = textoConArchivo("📷 Documento para preaprobado", "comercial/2026/a.jpg");
assert.equal(partirArchivo(marcado).archivo, "comercial/2026/a.jpg");
assert.equal(partirArchivo(marcado).texto, "📷 Documento para preaprobado");
assert.equal(esSaludoDeClienteNuevo([{ direccion: "in", texto: "Quiero carro" }]), true);
assert.equal(esSaludoDeClienteNuevo([{ direccion: "in", texto: "Hello" }]), true);
assert.equal(esSaludoDeClienteNuevo([{ direccion: "in", texto: "Hola, buenas" }]), true);
assert.equal(esSaludoDeClienteNuevo([{ direccion: "in", texto: "Buenas, quiero información" }]), true);
assert.equal(
  esSaludoDeClienteNuevo([
    { direccion: "in", texto: "Hola" },
    { direccion: "out", texto: MENSAJE_BIENVENIDA },
    { direccion: "in", texto: "Hola" },
  ]),
  false,
);
assert.equal(esSaludoDeClienteNuevo([{ direccion: "in", texto: "Hola, ¿cuánto es la letra?" }]), true);
assert.equal(esSaludoDeClienteNuevo([{ direccion: "in", texto: "Quiero el Kia Soluto 2024" }]), true);
assert.ok(MENSAJE_BIENVENIDA.includes("https://bit.ly/tratamientodedatosautolujopanama"));
assert.ok(MENSAJE_BIENVENIDA.includes("desde $25"));
assert.ok(MENSAJE_BIENVENIDA.includes("$99.99"));
assert.ok(MENSAJE_BIENVENIDA.includes("Kia Soluto desde 2024"));
assert.equal(MENSAJE_BIENVENIDA.includes("desde $350"), false);
const eco =
  "Por aquí le atiendo mejor por escrito o con una foto del documento. Cuénteme qué está buscando.";
assert.equal(mensajeNaturalLucia(eco, eco).includes("Por aquí le atiendo"), false);
assert.equal(
  mensajeNaturalLucia("Claro, le paso con un compañero. Enseguida le escriben por aquí.").includes("compañero"),
  false,
);
assert.ok(
  mensajeNaturalLucia("Claro, le paso con un compañero. Enseguida le escriben por aquí.", "Háblale con un agente").includes(
    "6878-4560",
  ),
);
assert.equal(
  mensajeNaturalLucia("Claro, le paso con un compañero.", "Háblale con un agente").includes("qué carro"),
  false,
);
assert.equal(mensajeNaturalLucia("ok", "Háblale con un agente"), MENSAJE_ASESOR);
assert.ok(
  mensajeNaturalLucia("¿A qué hora le queda bien?", "Son usados?").includes("usados"),
);
assert.ok(
  mensajeNaturalLucia("El Kia Soluto 2026 tiene 1275 cuotas.", "¿A cuántos años sería el contrato?").includes(
    "3 años y medio",
  ),
);
assert.ok(
  mensajeNaturalLucia("La letra del i10 2020 es $25.", "¿Cuánto sería la quincena del i10 2020?").includes("$375"),
);
assert.ok(
  mensajeNaturalLucia("Le confirmo eso.", "Me dijo q es pago semanal???").includes("$150"),
);
assert.match(
  mensajeNaturalLucia("Le confirmo eso.", "Escribí varios lugares y las respuesta no son las mimas"),
  /una sola cuenta/,
);
assert.match(
  mensajeSiFallaLucia("Y si no seguí con la conversa debe ser q no me convenia"),
  /Que le vaya bien/,
);
assert.equal(
  mensajeNaturalLucia(
    "Entendido. Aquí quedo por si más adelante quiere ver el carro. Que le vaya bien.",
    "Digamos que agarro un vehículo y solo lo trabajo 3 semanas y a la tercera semana decido no seguir el depósito me lo regresan?",
  ),
  "El contrato es de alquiler con opción a compra. El abono no es reembolsable.",
);
assert.equal(
  mensajeNaturalLucia(
    "¿De qué lugar es usted?",
    "Si doy el deposito y luego decido no seguir el depósito me lo devolversn",
  ).includes("no es reembolsable"),
  true,
);
assert.equal(
  clienteHablaDeOtraCosa("Si doy el deposito y luego decido no seguir el depósito me lo devolversn"),
  true,
);
assert.equal(
  conRespuestaDeAbono(
    "¿De qué lugar es usted? Con eso le confirmo si la zona está dentro del alcance.",
    "Si doy el deposito y luego decido no seguir el depósito me lo devolversn",
  ),
  "El contrato es de alquiler con opción a compra. El abono no es reembolsable.",
);
const soluto2026 = mensajeSiFallaLucia("Kia soluto 2026 como\nMantiene las letras");
assert.ok(soluto2026.includes("$31"));
assert.equal(soluto2026.includes("6878"), false);
const solutoDos = mensajeSiFallaLucia("Kia soluto 2025 o 2026");
assert.ok(solutoDos.includes("$30") && solutoDos.includes("$31"));
assert.equal(solutoDos.includes("6878"), false);
assert.equal(mensajeSiFallaLucia("Hola").includes("6878"), false);
assert.ok(
  mensajeNaturalLucia("Por el momento no tenemos cobertura en esa zona.", "Soy de Veracruz").includes("sí puede venir"),
);
assert.equal(
  mensajeNaturalLucia("Por el momento no tenemos cobertura en esa zona.", "Soy de Veracruz").includes("no tenemos cobertura"),
  false,
);
assert.equal(
  mensajeNaturalLucia("El contrato son 1275 cuotas diarias, unos 3 años y medio. ¿Le agendo la visita para verlo?", "¿A cuántos años sería el contrato?", { hayCita: true }).includes(
    "agendo",
  ),
  false,
);
assert.ok(
  mensajeNaturalLucia("¿Le agendo la visita?", "¿Qué carros hay?").includes("Hyundai"),
);
assert.equal(esSaludoCorto("hola"), true);
assert.equal(esSaludoCorto("Hola!"), true);
assert.equal(esSaludoCorto("¿cómo le fue?"), false);
assert.equal(convieneEsperarOtroMensaje("hola"), true);
assert.equal(convieneEsperarOtroMensaje("ok"), true);
assert.equal(convieneEsperarOtroMensaje("Sí, quiero agendar"), false);
assert.equal(atajoBotonRetomar("Sí, quiero agendar"), "agendar");
assert.equal(atajoBotonRetomar("Ver carros disponibles"), "ver_carros");
assert.equal(atajoBotonRetomar("No recibir mensajes"), "no_contactar");
assert.equal(atajoBotonRetomar("¿Cuánto es la letra?"), null);
assert.ok(textoAtajoRetomar("agendar").includes("Juan Díaz"));
assert.ok(mensajeSiSeRepite()?.includes("Chorrera"));
assert.equal(mensajeSiSeRepite({ hayCita: true }), null);
assert.equal(mensajeSiSeRepite({ sede: "juan_diaz" })?.includes("Juan Díaz"), true);
assert.equal(mensajeSiSeRepite({ sede: "juan_diaz" })?.includes("Chorrera"), false);
assert.equal(
  pasaFiltroComercial(
    {
      cerradoAt: null,
      noLeidos: 0,
      necesitaHumano: false,
      seguimientoAt: null,
      asesorId: null,
      temperatura: "tibio",
      etapa: "nuevo",
      ultimoEntranteAt: new Date().toISOString(),
    },
    "hoy",
  ),
  true,
);
assert.equal(
  pasaFiltroComercial(
    {
      cerradoAt: null,
      noLeidos: 0,
      necesitaHumano: false,
      seguimientoAt: null,
      asesorId: null,
      temperatura: "tibio",
      etapa: "nuevo",
      ultimoEntranteAt: null,
    },
    "hoy",
  ),
  false,
);
assert.equal(
  pasaFiltroComercial(
    {
      cerradoAt: null,
      noLeidos: 3,
      necesitaHumano: false,
      seguimientoAt: new Date(Date.now() - 60_000).toISOString(),
      asesorId: null,
      temperatura: "tibio",
      etapa: "conversacion",
      ultimoEntranteAt: new Date().toISOString(),
    },
    "por_atender",
  ),
  false,
);
assert.equal(
  pasaFiltroComercial(
    {
      cerradoAt: null,
      noLeidos: 0,
      necesitaHumano: true,
      seguimientoAt: null,
      asesorId: null,
      temperatura: "caliente",
      etapa: "conversacion",
      ultimoEntranteAt: new Date().toISOString(),
    },
    "por_atender",
  ),
  true,
);
assert.equal(
  etiquetaPendienteComercial(true, "Preaprobado: llegó un documento (licencia de conducir)."),
  "documento",
);
assert.equal(etiquetaPendienteComercial(true, MOTIVO_PIDIO_ASESOR), "revision");
assert.equal(etiquetaPendienteComercial(false, "Preaprobado: llegó un documento."), null);
assert.equal(franjaHoraria("Por la mañana estaria bien"), "manana");
assert.equal(franjaHoraria("Mañana a las 12"), null);
assert.equal(domingoPascua(2026), "2026-04-05");
assert.equal(feriadoNacional("2026-11-10"), "Primer Grito de Independencia");
assert.equal(esFeriadoNacional("2026-11-10"), true);
assert.equal(esFeriadoNacional("2026-10-29"), false);
assert.equal(jornadaOperativa("2026-11-05")?.tipo, "cerrado");
assert.equal(jornadaOperativa("2026-11-04")?.tipo, "habitual");
assert.equal(fechaMencionada("10 de noviembre es feriado estan abiertos", "2026-10-29"), "2026-11-10");
assert.match(
  mensajeNaturalLucia("¿A qué hora le queda bien? Puede ser en punto o a la media.", "10 de noviembre es feriado estan abiertos", { hoy: "2026-10-29" }),
  /8:00/,
);
assert.match(textoFeriado("2026-11-05"), /cerrado|descanso/i);
assert.match(textoFeriado("2026-11-04"), /jornada habitual/);
assert.match(textoJornadaHoy("2026-11-03") ?? "", /8:00/);
assert.match(textoJornadaHoy("2026-11-25") ?? "", /HOY NO ES FERIADO/);
assert.equal(esDiaEspecialComercial("2026-11-25"), false);
assert.equal(esDiaEspecialComercial("2026-11-10"), true);
assert.match(textoFeriado("2026-11-25"), /no es feriado/i);
assert.match(textoJornadaNormal("2026-11-25"), /no es feriado/i);
assert.match(
  mensajeNaturalLucia("Hoy es feriado, solo atendemos en la mañana.", "Buenos días", { hoy: "2026-11-25" }),
  /no es feriado/i,
);
assert.equal(
  mensajeNaturalLucia("Hoy es feriado, solo atendemos en la mañana.", "Buenos días", { hoy: "2026-11-25" })
    .toLowerCase()
    .includes("hoy es feriado"),
  false,
);
assert.match(textoNoviembre2026("2026-11-01") ?? "", /Jueves 5: CERRADO/);
assert.match(textoNoviembre2026("2026-11-01") ?? "", /PROHIBIDO inventar/);
assert.equal(textoNoviembre2026("2026-12-01"), null);
assert.ok(
  mensajeNaturalLucia("¿A qué hora le queda bien? Puede ser en punto o a la media.", "Por la mañana estaria bien").includes("8"),
);
assert.ok(
  mensajeNaturalLucia("No, los documentos se llevan a la sede.", "Igual le puedo mandar los documentos por esta línea para adelantarlos").includes("mándelos por aquí"),
);
assert.ok(
  mensajeNaturalLucia("El seguro no está incluido, se gestiona aparte.", "¿Y qué incluye, el seguro?").includes("feriados a media"),
);
assert.ok(
  mensajeNaturalLucia("Israel, no puedo ver la foto que me envió.", "Este como seria").includes("La vi"),
);
assert.ok(
  mensajeNaturalLucia("El abono se entrega en un solo pago.", "Hay alguna opcion de dar el abono en cuotas semanales").includes("se conversa en la visita"),
);
assert.ok(
  mensajeNaturalLucia("Ahora mismo tenemos Hyundai Grand i10 y Kia Soluto.", "Cuál sería el precio del Kia rio").includes("Soluto"),
);
assert.match(
  mensajeSaludoConCita({
    fecha: "2026-10-29",
    hora: "11:00",
    sede: "juan_diaz",
    hoy: "2026-10-29",
    ahora: "11:17",
  }),
  /Cómo le fue/,
);
assert.match(
  mensajeSaludoConCita({
    fecha: "2026-10-29",
    hora: "11:00",
    sede: "juan_diaz",
    hoy: "2026-10-29",
    ahora: "10:00",
  }),
  /Lo esperamos hoy/,
);
assert.ok(
  mensajeNaturalLucia(
    "Hola, Mateo. Su cita está confirmada para hoy a las 11:00 a.m. en Juan Díaz.",
    "hola",
    { citaFecha: "2026-10-29", citaHora: "11:00", citaSede: "juan_diaz", hoy: "2026-10-29", ahora: "11:17" },
  ).includes("Cómo le fue"),
);
assert.equal(mensajeNaturalLucia("Soy una inteligencia artificial.").includes("inteligencia"), false);
assert.ok(mensajeNaturalLucia("Soy una inteligencia artificial.").includes("Lucía"));
assert.equal(mensajeNaturalLucia("Hola, soy Lucía. ¿En qué le puedo ayudar?").includes("ayudar"), false);
assert.ok(mensajeNaturalLucia("El abono inicial desde $350.").includes("$99.99"));
assert.equal(mensajeNaturalLucia("El abono inicial desde $350.").includes("desde $350"), false);
assert.ok(mensajeNaturalLucia("El abono inicial desde $350.").includes("desde $25"));
assert.equal(mensajeNaturalLucia("El 2024 manual tiene abono de $100.").includes("$100"), true);
assert.ok(
  mensajeNaturalLucia("El abono de $80 no lo tenemos. El más barato es $100.", "Y este del abono de 80").includes(
    "se financia",
  ),
);
assert.equal(
  mensajeNaturalLucia("El abono de $80 no lo tenemos.", "Y este del abono de 80").includes("no lo tenemos"),
  false,
);
assert.ok(mensajeNaturalLucia("Puede visitarnos en Juan Díaz.", "Tengo 20 años").includes("no podemos seguir"));
assert.equal(mensajeNaturalLucia("Puede visitarnos en Juan Díaz.", "Tengo 20 años").includes("Juan Díaz"), false);
assert.equal(
  mensajeNaturalLucia("Le agendo la visita.", "Cumplo 25 el mes que viene").includes("no podemos seguir"),
  false,
);
assert.ok(
  mensajeNaturalLucia("Sí, hasta Aguadulce tenemos cobertura.", "Estoy en Aguadulce, ¿hasta acá tienen cobertura?").includes(
    "no tenemos cobertura",
  ),
);
assert.ok(
  mensajeNaturalLucia("Los mantenimientos están incluidos durante todo el contrato.", "Y los mantenimientos").includes(
    "12",
  ),
);
assert.equal(
  mensajeNaturalLucia("Los mantenimientos están incluidos durante todo el contrato.", "Y los mantenimientos").includes(
    "todo el contrato",
  ),
  false,
);
assert.ok(mensajeNaturalLucia("No puedo darle un teléfono.", "Deme un teléfono para llamar").includes("6878-4560"));
assert.ok(
  mensajeNaturalLucia("Cuénteme qué día y a qué hora le queda.", "No gracias déjelo así").includes("Entendido"),
);
assert.equal(
  mensajeNaturalLucia("Cuénteme qué día y a qué hora le queda.", "No gracias déjelo así").includes("qué día"),
  false,
);
assert.ok(mensajeNaturalLucia("El automático se confirma en la visita.", "Buenos días").startsWith("Buenos días."));
assert.ok(
  mensajeNaturalLucia("Hyundai y Kia, letras desde $25.").includes("Kia Soluto empieza en 2024"),
);
assert.ok(
  mensajeNaturalLucia("El Grand i10 automático lo tenemos desde $27.").includes("se confirma en la visita"),
);
assert.equal(
  mensajeNaturalLucia("El Grand i10 automático lo tenemos desde $27.").includes("$27"),
  false,
);
assert.equal(mensajeNaturalLucia("Perfecto, ❤#Adorada❤#. La esperamos."), "Perfecto, Adorada. La esperamos.");
assert.ok(
  mensajeNaturalLucia("El Grand i10 automático 2027 queda en $33.").includes("se confirma en la visita"),
);
assert.equal(
  mensajeNaturalLucia("El Grand i10 manual 2027 queda en $33."),
  "El Grand i10 manual 2027 queda en $33.",
);
assert.ok(
  mensajeNaturalLucia("El Grand i10 manual 2027 es $33, y el automático 2027 es $33.").includes(
    "se confirma en la visita",
  ),
);
assert.equal(
  mensajeNaturalLucia("El Grand i10 automático 2026 queda en $33. El Grand i10 automático 2027 queda en $33.").includes(
    "$33",
  ),
  false,
);
assert.ok(
  mensajeNaturalLucia("Los mantenimientos de las llantas se coordinan en la sede.", "¿Quién asume las llantas?").includes(
    "asume usted",
  ),
);
assert.ok(
  mensajeNaturalLucia("Eso lo ve el equipo en la visita.", "¿Y si me colisiono?").includes("avíseme"),
);
assert.equal(
  mensajeNaturalLucia("El recibo puede estar a nombre de un familiar directo.").includes("familiar"),
  false,
);
assert.ok(
  mensajeNaturalLucia("Cuando sepa, me avisa y le agendo.").includes("sábado"),
);
assert.equal(
  mensajeNaturalLucia("Avíseme cuando llegue y le confirmo.").includes("sábado"),
  false,
);
assert.ok(
  mensajeNaturalLucia(
    "Claro. Tenemos opciones de pago mensual. ¿Le queda mejor Juan Díaz o La Chorrera?",
    "Busco una facilidad de pago mensual",
  ).includes("por adelantado") ||
    mensajeNaturalLucia(
      "Claro. Tenemos opciones de pago mensual. ¿Le queda mejor Juan Díaz o La Chorrera?",
      "Busco una facilidad de pago mensual",
    ).includes("adelantar"),
);
assert.equal(
  mensajeNaturalLucia(
    "Claro. Tenemos opciones de pago mensual.",
    "Busco una facilidad de pago mensual",
  ).includes("pago mensual"),
  false,
);
assert.ok(
  mensajeNaturalLucia(
    "La letra es diaria. La semana, la quincena y el mes se pagan por adelantado. No hay pagos atrasados.",
    "Busco una facilidad de pago mensual",
  ).includes("No hay pagos atrasados"),
);
assert.ok(
  mensajeNaturalLucia("¿Le queda mejor Juan Díaz o La Chorrera?", "¿Cuáles son los requisitos para adquirir el carro?").includes(
    "récord policivo",
  ),
);
assert.ok(
  mensajeNaturalLucia("Le dejo La Chorrera a las 9.", "Quiero ir el domingo.").includes("solo abre Juan Díaz"),
);
assert.equal(repiteCitaPorDuda("?", "El paz y salvo es del tránsito?"), false);
assert.equal(repiteCitaPorDuda("?", "ok"), true);
assert.equal(textoEsConfirmacion("ok"), true);
assert.equal(textoEsConfirmacion("Ok me interesa un Grand i 10 del año tienen❓"), false);
assert.equal(preguntaPorElDiaDeLaCita("Mi cita es hoy 16"), true);
assert.equal(esDudaSuelta("❓"), true);
assert.equal(
  textoDeLaCitaAbierta({
    nombre: "❤#Adorada❤#",
    fecha: "2026-10-16",
    hora: "13:00",
    sede: "chorrera",
    hoy: "2026-10-16",
  }),
  "Adorada, su cita queda hoy, viernes 16 de octubre, a las 1 p. m., en La Chorrera. Ahí lo esperamos.",
);
assert.equal(
  ajustarMensajeDeCita(
    "Disculpe, me confundí. ¿Le gustaría confirmar su cita para mañana, viernes 16 de octubre, a la 1 p.m. en La Chorrera, o prefiere agendarla en Juan Díaz?",
    { hoy: "2026-10-16", fechaCita: "2026-10-16", cliente: "Mi cita es hoy 16" },
  ),
  "Disculpe, me confundí. ¿Le gustaría confirmar su cita para hoy, viernes 16 de octubre, a la 1 p.m. en La Chorrera.",
);
const citaJueves = { sede: "juan_diaz", fecha: "2026-10-15", hora: "11:00", nombre: "Mateo" };
assert.equal(
  pedidoRepiteCita(citaJueves, { accion: "agendar", sede: "juan_diaz", fecha: "2026-10-15", hora: "11:00", nombre: "Mateo" }),
  true,
);
assert.equal(
  pedidoRepiteCita(citaJueves, { accion: "reagendar", sede: "juan_diaz", fecha: "2026-10-16", hora: "11:00", nombre: "Mateo" }),
  false,
);
assert.equal(
  pedidoRepiteCita(citaJueves, { accion: "confirmar", sede: null, fecha: null, hora: null, nombre: null }),
  false,
);
assert.equal(textoEsConfirmacion("sí"), true);
assert.equal(textoEsConfirmacion("Ok voy"), true);
assert.equal(textoEsConfirmacion("sí confirmo"), true);
assert.equal(textoEsConfirmacion("ahí estaré"), true);
assert.equal(clienteCorrigeLaCita("Es para manana la cita no para enero"), true);
assert.equal(clienteCorrigeLaCita("No 8 de enero no"), true);
assert.equal(
  fechaDichaPorElCliente(["Es para manana la cita no para enero"], "2026-12-22"),
  "2026-12-23",
);
assert.equal(pideAsesorHumano("Quiero hablar con un vendedor"), true);
assert.equal(esPausaPorAsesor("El cliente pidió hablar con un vendedor."), true);
assert.equal(esPausaPorAsesor("El cliente pidió hablar por teléfono."), true);
assert.equal(textoEsConfirmacion("me peudes decir que carros hay disponibles ?"), false);
assert.equal(textoEsConfirmacion("como puedo llegar me dices ?"), false);
assert.equal(textoEsConfirmacion("algo que deba llevar para ese día ?"), false);
assert.equal(pideUbicacion("como puedo llegar me dices ?"), true);
assert.equal(pideUbicacion("qué carros hay disponibles"), false);
assert.deepEqual(sedesParaVideo("donde queda la de panama", null), ["juan_diaz"]);
assert.deepEqual(sedesParaVideo("como llegar", "chorrera"), ["chorrera"]);
assert.deepEqual(sedesParaVideo("donde quedan", null), ["juan_diaz", "chorrera"]);
assert.deepEqual(sedesParaVideo("Juan días", null), ["juan_diaz"]);
assert.equal(sedeDesdeTexto("Juan días"), "juan_diaz");
assert.equal(sedeDesdeTexto("juandiaz"), "juan_diaz");
assert.equal(sedeDesdeTexto("Quiero panama"), "juan_diaz");
assert.equal(sedeDesdeTexto("Panama"), "juan_diaz");
assert.equal(sedeDesdeTexto("Soy de Panamá"), null);
assert.equal(sedeDesdeTexto("Ochoa Herrera"), "chorrera");
assert.equal(sedeDesdeTexto("Juan Díaz Ochoa Herrera"), null);
assert.equal(clienteHablaDeOtraCosa("Me puedes mandar foto de los carros"), true);
assert.equal(clienteHablaDeOtraCosa("Aya tienes los modelos"), true);
const haceHoras = (horas: number) => new Date(Date.now() - horas * 60 * 60 * 1000).toISOString();
assert.equal(
  historialDelTramo([
    { direccion: "in", texto: "Chorrera hoy a las 2pm", creado: haceHoras(48) },
    { direccion: "in", texto: "Si quiero cita para mañana a las 2 pm", creado: haceHoras(1) },
  ]).map((m) => m.texto).join("|"),
  "Si quiero cita para mañana a las 2 pm",
);
assert.equal(
  pedidoDesdeChat({
    hoy: "2026-12-23",
    nombre: "Marce",
    lugar: "Panamá",
    historial: [
      { direccion: "in", texto: "Chorrera hoy a las 2pm", creado: haceHoras(48) },
      { direccion: "in", texto: "Si quiero cita para mañana a las 2 pm", creado: haceHoras(1) },
      { direccion: "in", texto: "Juan diaz", creado: haceHoras(0.5) },
    ],
  })?.sede,
  "juan_diaz",
);
assert.equal(
  pedidoDesdeChat({
    hoy: "2026-12-23",
    nombre: "Marce",
    lugar: "Panamá",
    historial: [
      { direccion: "in", texto: "Chorrera hoy a las 2pm", creado: haceHoras(48) },
      { direccion: "in", texto: "Si quiero cita para mañana a las 2 pm", creado: haceHoras(1) },
    ],
  }),
  null,
);
assert.equal(
  pedidoDesdeChat({
    hoy: "2026-12-23",
    nombre: "Marce",
    lugar: "Panamá",
    historial: [
      { direccion: "in", texto: "Juan Diaz", creado: haceHoras(2) },
      { direccion: "in", texto: "Mañana a las 10", creado: haceHoras(1) },
    ],
  })?.sede,
  "juan_diaz",
);
assert.match(mensajePedirHora("juan_diaz", "2026-11-03"), /8/);
assert.equal(mensajePedirHora("juan_diaz", "2026-11-03").includes("las 2"), false);
assert.ok(
  mensajeNaturalLucia(
    "Si el récord policivo no está limpio, no podemos avanzar. ¿De qué lugar es usted?",
    "Lo digo e el récord sta sucio",
  ).includes("entrevista"),
);
assert.equal(
  mensajeNaturalLucia(
    "Si el récord policivo no está limpio, no podemos avanzar. ¿De qué lugar es usted?",
    "Lo digo e el récord sta sucio",
  ).includes("no podemos avanzar"),
  false,
);
const entregaHoy = mensajeNaturalLucia(
  "No, hoy es feriado y las entregas no se hacen el mismo día de la visita. Primero lo esperamos en la sede.",
  "Perro me darían el carro hoy mismo",
  { hoy: "2026-11-03" },
);
assert.ok(entregaHoy.includes("entrega es normal"));
assert.equal(entregaHoy.includes("no se hacen"), false);
assert.ok(
  mensajeNaturalLucia(
    "¿A qué hora le queda bien? Puede ser en punto o a la media.",
    "Juan días",
    { hoy: "2026-11-03" },
  ).includes("8"),
);
assert.equal(
  mensajeNaturalLucia(
    "¿A qué hora le queda bien? Puede ser en punto o a la media.",
    "Juan días",
    { hoy: "2026-11-03" },
  ).includes("en punto"),
  false,
);

assert.equal(afirmaCitaAgendada("Sí, quedó agendado para mañana sábado a las 10 de la mañana en Juan Díaz."), true);
assert.equal(afirmaCitaAgendada("Perfecto, la esperamos mañana sábado a las 10 de la mañana en Juan Díaz."), true);
assert.equal(afirmaCitaAgendada("Perfecto Aparicio, cita confirmada mañana sábado 19 de diciembre a las 9."), true);
assert.equal(afirmaCitaAgendada("Listo, se la dejo confirmada para mañana viernes a las 9:00 a.m. en Juan Díaz."), true);
assert.equal(afirmaCitaAgendada("¿Le agendo para mañana a las 10?"), false);
assert.equal(afirmaCitaAgendada("¿Qué día le viene bien?"), false);
assert.match(mensajeSiCitaNoQuedo(), /no pude dejar la cita/i);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-22",
    textosCliente: ["Sucursal de Panamá, sería para el domingo la cita", "A las 9 am"],
    textosTodos: ["La cita queda el domingo 22 de diciembre a las 9:00 a.m. en Juan Díaz."],
    hoy: "2026-12-18",
  }),
  "2026-12-20",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-23",
    textosCliente: ["Lo que puedo decirle como puede ser 23"],
    textosTodos: ["Listo, el lunes 23 de diciembre en Juan Díaz."],
    hoy: "2026-12-18",
  }),
  "2026-12-23",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-21",
    textosCliente: ["Perfecto mañana alas 9 estaría bien"],
    textosTodos: ["mañana sábado a las 9 en Juan Díaz"],
    hoy: "2026-12-18",
  }),
  "2026-12-19",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-21",
    textosCliente: ["De chorrera", "Hoy"],
    textosTodos: [
      "Letra desde $25 diarios en el Hyundai Grand i10 2020, de lunes a sábado.",
      "Hoy",
    ],
    hoy: "2026-12-21",
  }),
  "2026-12-21",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-26",
    textosCliente: ["Hoy", "Hoy no se podría", "Y en la tarde ?"],
    textosTodos: [
      "de lunes a sábado",
      "Hoy",
      "Listo, Josè Hervey. Queda el sábado 26 de diciembre a las 09:00 en La Chorrera.",
      "Y en la tarde ?",
    ],
    hoy: "2026-12-21",
  }),
  "2026-12-21",
);
assert.equal(
  pedidoDesdeChat({
    hoy: "2026-12-21",
    nombre: "Jose Hervey",
    lugar: "La Chorrera",
    historial: [
      { direccion: "in", texto: "De chorrera" },
      {
        direccion: "out",
        texto: "Letra desde $25 diarios en el Hyundai Grand i10 2020, de lunes a sábado.",
      },
      { direccion: "in", texto: "Hoy" },
      { direccion: "out", texto: "¿A qué hora? 09:00" },
    ],
  })?.fecha,
  "2026-12-21",
);
assert.equal(
  corregirFechaEnTexto("La cita queda el domingo 22 de diciembre a las 9:00 a.m. en Juan Díaz.", "2026-12-18", [
    "sería para el domingo la cita",
  ]),
  "La cita queda el domingo 20 a las 9:00 a.m. en Juan Díaz.",
);
assert.equal(
  pedidoDesdeChat({
    hoy: "2026-12-18",
    nombre: "Allison",
    lugar: "Panamá",
    historial: [
      { direccion: "in", texto: "Juan Díaz" },
      { direccion: "in", texto: "10am" },
      { direccion: "out", texto: "Listo, mañana sábado a las 10 de la mañana en Juan Díaz." },
      { direccion: "in", texto: "Panamá" },
    ],
  })?.fecha,
  "2026-12-19",
);
assert.equal(validarHorario("juan_diaz", "2026-12-19", "13:00")?.includes("12:00"), true);
assert.equal(validarHorario("chorrera", "2026-12-21", "13:00"), null);
assert.equal(validarHorario("chorrera", "2026-12-26", "13:00")?.includes("12:00"), true);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-24",
    textosCliente: ["24", "Para hoy puedo agendar a las 3"],
    textosTodos: ["24", "Para hoy puedo agendar a las 3"],
    hoy: "2026-12-21",
  }),
  "2026-12-21",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-23",
    textosCliente: ["Mañana", "9"],
    textosTodos: ["Mañana", "9"],
    hoy: "2026-12-22",
  }),
  "2026-12-23",
);
assert.equal(
  fechaDichaPorElCliente(
    [
      "Vamos a dejar eso para el día 11 de enero. Salí del país y regreso el día 9",
      "Juan dias",
      "10 de la mañana",
    ],
    "2026-12-23",
  ),
  "2027-01-11",
);
assert.equal(fechaDichaPorElCliente(["Si quiero cita para mañana a las 2 pm"], "2026-12-23"), "2026-12-24");
assert.equal(
  fechaCitaCoherente({
    fecha: "2027-01-08",
    textosCliente: ["Sábado", "8"],
    textosTodos: ["Sábado", "8"],
    hoy: "2026-12-22",
  }),
  "2026-12-26",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-22",
    textosCliente: ["22", "10"],
    textosTodos: ["22", "10"],
    hoy: "2026-12-20",
  }),
  "2026-12-22",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2027-01-11",
    textosCliente: ["El 1 de enero", "11"],
    textosTodos: ["El 1 de enero", "11"],
    hoy: "2026-12-22",
  }),
  "2027-01-01",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-22",
    textosCliente: ["10"],
    textosTodos: ["10"],
    hoy: "2026-12-20",
  }),
  "2026-12-22",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2027-01-18",
    textosCliente: ["18 de enero"],
    textosTodos: ["18 de enero"],
    hoy: "2026-12-22",
  }),
  "2027-01-18",
);
assert.equal(
  fechaCitaCoherente({
    fecha: "2026-12-22",
    textosCliente: ["Oi mismo", "12"],
    textosTodos: ["Oi mismo", "12"],
    hoy: "2026-12-22",
  }),
  "2026-12-22",
);
assert.ok(MENSAJE_BIENVENIDA.includes("Según disponibilidad"));
assert.equal(MENSAJE_BIENVENIDA.includes("Ya tenemos"), false);
assert.ok(
  mensajeNaturalLucia("No tenemos Sportage. Tenemos Hyundai Grand i10 y Kia Soluto.", "Tienen Kia Sportage?").includes(
    "según disponibilidad",
  ),
);
assert.equal(
  mensajeNaturalLucia("No tenemos Sportage.", "Tienen Kia Sportage?").includes("No tenemos"),
  false,
);
assert.ok(
  mensajeNaturalLucia("San Lorenzo queda en la zona.", "San Lorenzo").includes("Panamá Oeste"),
);
assert.ok(
  mensajeNaturalLucia(
    "El equipo asume los fallos mecánicos durante el contrato.",
    "Y si el carro maneja un fallo macanico quien lo asume",
  ).includes("el equipo le indica el paso"),
);
assert.ok(mensajeNaturalLucia("¿Le agendo el sábado?", "Nop").includes("Entendido"));
assert.equal(mensajeNaturalLucia("¿Le agendo el sábado?", "Nop").includes("sábado"), false);
assert.ok(
  mensajeNaturalLucia("Hoy La Chorrera cierra al mediodía.", "Hoy a las 2", { hoy: "2026-12-21" }).includes("4:00"),
);
assert.ok(mensajeNaturalLucia("No le entendí, escríbalo de nuevo.", "La letra del 2024").includes("Cuénteme"));

const agenteLucia = readFileSync(new URL("../lib/ai/agente-comercial.ts", import.meta.url), "utf8");
const webhookLucia = readFileSync(new URL("../app/api/whatsapp/webhook/route.ts", import.meta.url), "utf8");
assert.equal(agenteLucia.includes("reclasificarCitaConfirmada"), false);
assert.equal(agenteLucia.includes("generarFicha"), false);
assert.equal((agenteLucia.match(/generateObject\(/g) ?? []).length, 2);
assert.equal(webhookLucia.includes("reclasificarCitaConfirmada"), false);
assert.ok(webhookLucia.includes("pedidoDesdeChat"));
assert.ok(webhookLucia.includes("if (modeloIntentado)"));

console.log("CRM comercial: clasificación, citas, piloto y resultados OK");
