import assert from "node:assert/strict";
import { fechaAbiertaTaller, leerConfirmacion } from "../lib/operaciones/confirmar-cita.ts";

const hoy = "2026-12-06";
const propuesta = "2026-12-07";

assert.deepEqual(leerConfirmacion("Sí", hoy, propuesta), { tipo: "confirma" });
assert.deepEqual(leerConfirmacion("ok, dale", hoy, propuesta), { tipo: "confirma" });
assert.deepEqual(leerConfirmacion("no puedo", hoy, propuesta), { tipo: "rechaza" });
assert.deepEqual(leerConfirmacion("no puedo el martes", hoy, propuesta), { tipo: "rechaza" });
assert.deepEqual(leerConfirmacion("mejor el martes", hoy, propuesta), { tipo: "mueve", fecha: "2026-12-08", hora: null });
assert.deepEqual(leerConfirmacion("el miércoles a las 10am", hoy, propuesta), {
  tipo: "mueve",
  fecha: "2026-12-09",
  hora: "10 a.m.",
});
assert.deepEqual(leerConfirmacion("8 de diciembre a las 2", hoy, propuesta), {
  tipo: "mueve",
  fecha: "2026-12-08",
  hora: "2 p.m.",
});
assert.deepEqual(leerConfirmacion("mañana", hoy, propuesta), { tipo: "mueve", fecha: "2026-12-07", hora: null });
assert.deepEqual(leerConfirmacion("gracias", hoy, propuesta), { tipo: "no_clara" });
assert.equal(fechaAbiertaTaller("2026-12-08"), "2026-12-09");
assert.equal(fechaAbiertaTaller("2026-12-07"), "2026-12-07");
assert.equal(fechaAbiertaTaller("2026-12-25"), "2026-12-26");

console.log("Aviso de taller: confirmación OK");
