import assert from "node:assert/strict";
import { resumenHecho } from "../lib/operaciones/hechos-mantenimiento";

const ficha = JSON.stringify({
  v: 1,
  intentoId: "f4cca2a5-0c2a-4784-86d2-23ff0050b9bc",
  concepto: "mantenimiento",
  conductor: "Jhosua Escudero Jimenez",
  encargado: "Néstor",
  transmision: "automatico",
  aseo: 8,
  multaAseo: false,
  observacion: "",
  items: [{ id: "aceite", ok: false, nota: "bajo" }],
  fotos: [{ etiqueta: "km", path: "alistamiento/secreto.jpg" }],
});

const linea = resumenHecho("Alistamiento · Mantenimiento", ficha);
assert.equal(linea.includes("{"), false);
assert.equal(linea.includes("intento"), false);
assert.equal(linea.includes("alistamiento/"), false);
assert.equal(linea, "Mantenimiento · Jhosua Escudero Jimenez · Encargado Néstor · 1 novedad");

assert.equal(resumenHecho("Mecánica", "pausa-productiva:mecanica"), "Mecánica");
assert.equal(resumenHecho("Chapistería", "pausa-productiva:chapisteria:2026-12-20"), "Chapistería hasta 2026-12-20");
assert.equal(resumenHecho("FULL", "FULL atendido en Juan Díaz"), "atendido en Juan Díaz");
assert.equal(resumenHecho("Nota", "{esto no es una ficha"), "");

console.log("Hechos del panel: el detalle se lee en claro");
