import assert from "node:assert/strict";
import { cubetaDeCargoFila } from "../lib/cartera/aplicar-pago.ts";
import { cubetaDeConcepto, decidirCargoDeConcepto } from "../lib/cartera/rubros-pago.ts";

// Alta panapass $20 suelto + pago asigna $20 → reclama, no inserta.
{
  const d = decidirCargoDeConcepto({
    asignado: 20,
    abiertos: 20,
    deOtrosPagos: 0,
    pagadoPorOtros: 0,
  });
  assert.equal(d.reclamarAbiertos, true);
  assert.equal(d.faltaInsertar, 0);
}

// Sin cargo abierto → inserta lo asignado.
{
  const d = decidirCargoDeConcepto({
    asignado: 20,
    abiertos: 0,
    deOtrosPagos: 0,
    pagadoPorOtros: 0,
  });
  assert.equal(d.reclamarAbiertos, false);
  assert.equal(d.faltaInsertar, 20);
}

// Abierto $20 + otro pago ya cubrió $10 de un cargo de $30 → falta $0 al asignar $20? 
// abiertos 0, deOtros 30, pagadoOtros 10 → libre 20 → asignado 20 → falta 0
{
  const d = decidirCargoDeConcepto({
    asignado: 20,
    abiertos: 0,
    deOtrosPagos: 30,
    pagadoPorOtros: 10,
  });
  assert.equal(d.reclamarAbiertos, false);
  assert.equal(d.faltaInsertar, 0);
}

// Abierto parcial $10, asignan $20 → no reclama todo; inserta $10.
{
  const d = decidirCargoDeConcepto({
    asignado: 20,
    abiertos: 10,
    deOtrosPagos: 0,
    pagadoPorOtros: 0,
  });
  assert.equal(d.reclamarAbiertos, false);
  assert.equal(d.faltaInsertar, 10);
}

// La extensión se asigna como acuerdo. La etiqueta no la vuelve cargo de piratería.
assert.equal(cubetaDeConcepto("acuerdo", "Extensión · Piratería"), null);
assert.equal(cubetaDeConcepto("acuerdo", "Extensión · Área geográfica"), null);
assert.equal(cubetaDeConcepto("acuerdo", "Arreglo / acuerdo"), null);
assert.equal(cubetaDeConcepto("acuerdo", "Abono inicial"), "abono inicial");
assert.equal(cubetaDeConcepto("pirateria", "Piratería"), "piratería");

// El espejo tipo acuerdo no entra al balde, aunque el concepto nombre el motivo.
assert.equal(
  cubetaDeCargoFila({
    tipo: "acuerdo",
    concepto: "Extensión · Piratería",
    concepto_codigo: null,
  }),
  null,
);
assert.equal(
  cubetaDeCargoFila({
    tipo: "otras",
    concepto: "Piratería",
    concepto_codigo: null,
  }),
  "piratería",
);

console.log("concepto-cargo: OK");
