import assert from "node:assert/strict";
import { totalAlCambiarSaldo } from "../lib/cartera/acuerdo.ts";

// Al crear, el total sigue al saldo aunque se escriba dígito por dígito.
let total = 0;
for (const saldo of [2, 23, 230]) {
  total = totalAlCambiarSaldo({ id: null, montoTotal: total, saldoNuevo: saldo });
  assert.equal(total, saldo);
}

// Un acuerdo ya guardado conserva su total si se corrige el saldo.
assert.equal(
  totalAlCambiarSaldo({ id: "acuerdo-1", montoTotal: 230, saldoNuevo: 200 }),
  230,
);
assert.equal(
  totalAlCambiarSaldo({ id: "acuerdo-1", montoTotal: 0, saldoNuevo: 230 }),
  230,
);

console.log("acuerdo-total: OK");
