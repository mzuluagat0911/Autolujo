import assert from "node:assert/strict";
import {
  lineaPagaExtension,
  motivoDeExtension,
  tomarSaldoExtension,
} from "../lib/cartera/extension.ts";
import { cubetaDeConcepto } from "../lib/cartera/rubros-pago.ts";

// AL 61: el acuerdo de pago va primero. Área geográfica baja solo la extensión.
{
  const planes = [
    { id: "acuerdo", saldo: 55, descripcion: "Acuerdo de pago" },
    { id: "geo", saldo: 15, descripcion: "Extensión · Área geográfica" },
  ];
  const geo = tomarSaldoExtension("area_geografica", 15, planes);
  assert.equal(geo.resto, 0);
  assert.deepEqual(geo.partes, [
    { ref: "geo", aplicado: 15, descripcion: "Extensión · Área geográfica" },
  ]);
  assert.equal(planes[0].saldo, 55);
  assert.equal(planes[1].saldo, 0);
}

// Piratería no toca el acuerdo de pago ni otra extensión.
{
  const planes = [
    { id: "acuerdo", saldo: 40, descripcion: "Acuerdo de pago" },
    { id: "pir", saldo: 65, descripcion: "Extensión · Piratería" },
    { id: "geo", saldo: 15, descripcion: "Extensión · Área geográfica" },
  ];
  const pir = tomarSaldoExtension("pirateria", 20, planes);
  assert.equal(pir.resto, 0);
  assert.equal(pir.partes[0]?.ref, "pir");
  assert.equal(planes[0].saldo, 40);
  assert.equal(planes[1].saldo, 45);
  assert.equal(planes[2].saldo, 15);
}

// Si el monto pasa el saldo, el resto sigue como cargo suelto.
{
  const planes = [{ id: "geo", saldo: 15, descripcion: "Extensión · Área geográfica" }];
  const geo = tomarSaldoExtension("area_geografica", 20, planes);
  assert.equal(geo.partes[0]?.aplicado, 15);
  assert.equal(geo.resto, 5);
  assert.equal(planes[0].saldo, 0);
}

// Sin extensión de ese motivo, no se inventa un plan.
{
  const planes = [{ id: "acuerdo", saldo: 55, descripcion: "Acuerdo de pago" }];
  const geo = tomarSaldoExtension("area_geografica", 15, planes);
  assert.equal(geo.partes.length, 0);
  assert.equal(geo.resto, 15);
  assert.equal(planes[0].saldo, 55);
}

assert.equal(motivoDeExtension("Extensión · Piratería"), "pirateria");
assert.equal(lineaPagaExtension({ tipo: "area_geografica", ref: "geo" }), true);
assert.equal(lineaPagaExtension({ tipo: "area_geografica" }), false);
assert.equal(lineaPagaExtension({ tipo: "acuerdo", ref: "geo" }), false);

// La línea ya aplicada a la extensión no se lee como cargo suelto del alta.
assert.equal(cubetaDeConcepto("acuerdo", "Extensión · Área geográfica"), null);

console.log("extension-pago: OK");
