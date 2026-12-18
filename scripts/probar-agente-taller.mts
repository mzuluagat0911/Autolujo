import assert from "node:assert/strict";
import { CUERPO_MANTENIMIENTO_6000 } from "../lib/operaciones/plantillas.ts";
import {
  avisoDesdeTexto,
  buscarHecho,
  decidirMensaje,
  planDeAccion,
  type HechoFicha,
} from "../lib/operaciones/agente-taller/decidir.ts";
import { fraseCuando, redactar, type ContextoFrase } from "../lib/operaciones/agente-taller/redactar.ts";
import { textoSeguro } from "../lib/operaciones/agente-taller/hablar.ts";

const hoy = "2026-12-18";
const avisoViejo = { fecha: "2026-12-11", pasada: true };
const avisoHoy = { fecha: "2026-12-18", pasada: false };

const saludo = decidirMensaje("Buen dia", hoy);
assert.equal(saludo.intencion, "saludo");
assert.equal(planDeAccion(saludo, avisoViejo, hoy).escribir, false);

const ya = decidirMensaje("Buen dia yo ya ise mantenimiento el martes 15", hoy);
assert.equal(ya.intencion, "ya_hecho");
assert.equal(ya.fecha, null);
assert.equal(planDeAccion(ya, avisoHoy, hoy).escribir, false);
assert.notEqual(planDeAccion(ya, avisoHoy, hoy).fecha, "2026-12-22");

const revision = decidirMensaje("Tambn me isieron revision mensual el viernes 11", hoy);
assert.equal(revision.intencion, "ya_hecho");
assert.equal(planDeAccion(revision, avisoHoy, hoy).escribir, false);

assert.equal(decidirMensaje("ya voy", hoy).intencion, "confirma");
assert.equal(decidirMensaje("gracias", hoy).intencion, "no_clara");
assert.equal(decidirMensaje("no puedo el martes", hoy).intencion, "rechaza");

const mueve = decidirMensaje("mejor el martes", hoy);
assert.deepEqual(mueve, { intencion: "mueve", fecha: "2026-12-22", hora: null });
assert.equal(planDeAccion(mueve, avisoHoy, hoy).escribir, true);

const antes = "2026-12-06";
assert.deepEqual(decidirMensaje("el miércoles a las 10am", antes), {
  intencion: "mueve",
  fecha: "2026-12-09",
  hora: "10 a.m.",
});
assert.deepEqual(decidirMensaje("8 de diciembre a las 2", antes), {
  intencion: "mueve",
  fecha: "2026-12-08",
  hora: "2 p.m.",
});
assert.equal(decidirMensaje("mañana", antes).fecha, "2026-12-07");
assert.equal(decidirMensaje("Sí", hoy).intencion, "confirma");
assert.equal(planDeAccion(decidirMensaje("Sí", hoy), avisoViejo, hoy).escribir, false);
assert.equal(planDeAccion(decidirMensaje("Sí", hoy), avisoHoy, hoy).fecha, "2026-12-18");

const plantilla = CUERPO_MANTENIMIENTO_6000
  .replace("{{1}}", "viernes 18 de diciembre")
  .replace("{{2}}", "Entre 9AM a 2PM")
  .replace("{{3}}", "JUAN DIAZ");
const leido = avisoDesdeTexto(plantilla, hoy);
assert.ok(leido);
assert.equal(leido.tipo, "mantenimiento_6000");
assert.equal(leido.fecha, "2026-12-18");
assert.equal(leido.hora, "de 9:00 a. m. a 2:00 p. m.");
assert.equal(avisoDesdeTexto("Listo. Quedó agendada su revisión mensual para el martes 22 de diciembre.", hoy), null);

const hechos: HechoFicha[] = [
  { clase: "full", fecha: "2026-12-15", titulo: "Mantenimiento 6.000 km" },
  { clase: "revision", fecha: "2026-11-02", titulo: "Revisión mensual" },
];
assert.equal(buscarHecho("yo ya ise mantenimiento el martes 15", hechos, hoy)?.fecha, "2026-12-15");
assert.equal(buscarHecho("me isieron revision mensual el viernes 11", hechos, hoy), null);
assert.equal(
  buscarHecho("me isieron revision mensual el viernes 11", [
    { clase: "revision", fecha: "2026-12-11", titulo: "Revisión mensual" },
  ], hoy)?.fecha,
  "2026-12-11",
);

function frase(parcial: Partial<ContextoFrase> & Pick<ContextoFrase, "decision">): string {
  return redactar({
    servicio: "Mantenimiento 6.000 km",
    tipo: "mantenimiento_6000",
    hora: "Entre 9AM a 2PM",
    sede: "Juan Díaz",
    avisoFecha: "2026-12-18",
    avisoPasada: false,
    agendo: false,
    fechaAgenda: null,
    festivo: null,
    hecho: null,
    mismoServicio: false,
    preguntaTipo: null,
    ...parcial,
  });
}

const saludoFrase = frase({ decision: saludo });
assert.match(saludoFrase, /Buen día/);
assert.match(saludoFrase, /viernes 18 de diciembre/);
assert.match(saludoFrase, /de 9:00 a\. m\. a 2:00 p\. m\./);
assert.doesNotMatch(saludoFrase, /11 de diciembre|a las de|quedó agendada/i);

const sinHoja = frase({ decision: ya, mismoServicio: true, avisoFecha: "2026-12-18" });
assert.match(sinHoja, /Néstor lo revisa/);
assert.doesNotMatch(sinHoja, /quedó agendada|22 de diciembre/i);

const conHoja = frase({
  decision: ya,
  mismoServicio: true,
  hecho: { clase: "full", fecha: "2026-12-15", titulo: "Mantenimiento 6.000 km" },
});
assert.match(conHoja, /15 de diciembre/);
assert.doesNotMatch(conHoja, /quedó agendada/);

const otra = frase({
  decision: revision,
  mismoServicio: false,
  hecho: null,
  servicio: "Mantenimiento 6.000 km",
});
assert.match(otra, /Néstor lo revisa/);
assert.match(otra, /viernes 18 de diciembre/);

const agendada = frase({
  decision: { intencion: "confirma", fecha: null, hora: null },
  agendo: true,
  fechaAgenda: "2026-12-18",
});
assert.match(agendada, /Quedó agendada/);
assert.match(agendada, /de 9:00 a\. m\. a 2:00 p\. m\./);
assert.doesNotMatch(agendada, /a las de/);

assert.equal(
  fraseCuando("2026-12-18", "de 8:30 a.m. a 3:00 p.m.", "revision_mensual"),
  "viernes 18 de diciembre, de 8:30 a. m. a 3:00 p. m.",
);

const pasado = frase({
  decision: saludo,
  avisoFecha: "2026-12-11",
  avisoPasada: true,
  servicio: "Revisión mensual",
  tipo: "revision_mensual",
  hora: "de 8:30 a.m. a 3:00 p.m.",
});
assert.doesNotMatch(pasado, /11 de diciembre|viernes 11/);

const kit = frase({
  decision: { intencion: "pregunta", fecha: null, hora: null },
  preguntaTipo: "kit_tiempos",
  servicio: "Mantenimiento 6.000 km",
  tipo: "mantenimiento_6000",
});
assert.match(kit, /100\.000 km/);
assert.match(kit, /Aparte, su mantenimiento 6\.000 km/);
assert.match(kit, /viernes 18 de diciembre/);

const borrador = "Buen día. Su mantenimiento 6.000 km quedó para el viernes 18 de diciembre.";
assert.equal(
  textoSeguro("Listo. Quedó agendada su revisión para el viernes 11 de diciembre.", borrador, {
    agendo: false,
    fechaAgenda: null,
    fechaProhibida: "11 de diciembre",
  }),
  borrador,
);
assert.equal(
  textoSeguro("Puede venir a las de 8:30 a. m.", borrador, {
    agendo: false,
    fechaAgenda: null,
    fechaProhibida: null,
  }),
  "Puede venir de 8:30 a. m.",
);

console.log("Agente de taller: decisión OK");
