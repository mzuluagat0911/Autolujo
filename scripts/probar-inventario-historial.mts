import assert from "node:assert/strict";
import {
  fechaMovimientoValida,
  LIMITE_HISTORIAL_MOVIMIENTOS,
  textoBusquedaMovimiento,
} from "../lib/administrativo/inventario.ts";

assert.equal(LIMITE_HISTORIAL_MOVIMIENTOS >= 5000, true);
assert.equal(fechaMovimientoValida("2026-12-04"), "2026-12-04");
assert.equal(fechaMovimientoValida("2026-12-04T10:00:00Z"), "2026-12-04");
assert.equal(fechaMovimientoValida("4/12/2026"), null);
assert.equal(fechaMovimientoValida(""), null);

assert.equal(textoBusquedaMovimiento("G14"), "G14");
assert.equal(textoBusquedaMovimiento("  aceite  10w30 "), "aceite 10w30");
assert.equal(textoBusquedaMovimiento("%aceite_,(x)"), "aceite x");
assert.equal(textoBusquedaMovimiento("a".repeat(100)).length, 80);

console.log("inventario-historial: OK");
