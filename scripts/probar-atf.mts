import assert from "node:assert/strict";
import { clasePedida } from "../lib/operaciones/agente-taller/decidir.ts";
import { esTransmisionManual, evaluarAceiteAtf } from "../lib/operaciones/alertas.ts";

assert.equal(esTransmisionManual("GRAND I 10 MANUAL"), true);
assert.equal(esTransmisionManual("GRAND I 10 AUTOMATICO"), false);
assert.equal(esTransmisionManual(null), false);

// Manual: no se cita ATF aunque el km ya pasó los 50.000.
assert.equal(evaluarAceiteAtf(54765, { manual: true }).estado, "ok");
// Automático en la ventana: sigue la alerta.
assert.equal(evaluarAceiteAtf(54765).estado, "vencido");
// Si el ATF ya se registró, la alerta se apaga.
assert.equal(evaluarAceiteAtf(54765, { hecho: true }).estado, "ok");
// Antes de los 45.000 no se cita.
assert.equal(evaluarAceiteAtf(40000).estado, "ok");
assert.equal(evaluarAceiteAtf(46000).estado, "pronto");

assert.equal(clasePedida("cambio de aceite de transmision manual"), null);
assert.equal(clasePedida("ya le hice el ATF"), "atf");
assert.equal(clasePedida("cambio de aceite de transmision"), "atf");

console.log("atf: OK");
