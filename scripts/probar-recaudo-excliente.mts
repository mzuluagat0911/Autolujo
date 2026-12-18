import assert from "node:assert/strict";
import { diasLaboradosMeta } from "../lib/cartera/informes/meta-dias.ts";
import { acumularRecaudo, pagoEsDeExcliente } from "../lib/cartera/informes/recaudo.ts";
import { letraInformeDeCarro } from "../lib/cartera/informes/letras-flota.ts";
import type { PagoInforme } from "../lib/cartera/informe-mes.ts";

function pago(parcial: Partial<PagoInforme> & Pick<PagoInforme, "monto" | "asignaciones">): PagoInforme {
  return {
    contratoId: "c1",
    fecha: "2026-12-10",
    pagadoAt: "2026-12-10T18:00:00.000Z",
    metodo: "transferencia",
    notas: null,
    rubro: null,
    ...parcial,
  };
}

const filas = acumularRecaudo([
  {
    pago: pago({
      monto: 2453.39,
      metodo: "transferencia",
      asignaciones: [
        { tipo: "cuenta_diaria", aplicado: 1658.39 },
        { tipo: "abono", aplicado: 310 },
        { tipo: "acuerdo", aplicado: 100 },
        { tipo: "mantenimiento", aplicado: 30 },
        { tipo: "panapass", aplicado: 40 },
        { tipo: "domingo", aplicado: 150 },
        { tipo: "exceso_km", aplicado: 45 },
        { tipo: "cierre_semana", aplicado: 30 },
        { tipo: "cuenta_diaria", aplicado: 90 },
      ],
    }),
    empresa: "AUTOLUJO",
    empresaCorta: "AL",
    contratoEstado: "suspendido",
    comoExcliente: true,
  },
  {
    pago: pago({
      monto: 20,
      metodo: "efectivo",
      asignaciones: [{ tipo: "acuerdo", aplicado: 20 }],
    }),
    empresa: "AUTOLUJO",
    empresaCorta: "AL",
    contratoEstado: "activo",
  },
]);

const al = filas.find((f) => f.etiqueta === "AUTOLUJO")!;
const ex = filas.find((f) => f.etiqueta === "EXCLIENTE AL")!;

assert.equal(ex.cuentas, 1898.39);
assert.equal(ex.abonos, 310);
assert.equal(ex.acuerdos, 100);
assert.equal(ex.mantenimientos, 30);
assert.equal(ex.panapassMultas, 40);
assert.equal(ex.otras, 75);
assert.equal(ex.banco, 2453.39);
assert.equal(ex.efectivo, 0);
assert.equal(al.acuerdos, 20);
assert.equal(al.efectivo, 20);
assert.equal(al.cuentas, 0);

const kw = acumularRecaudo([
  {
    pago: pago({ monto: 30, asignaciones: null }),
    empresa: "KOWUA",
    empresaCorta: "KW",
    contratoEstado: "finalizado",
    comoExcliente: true,
  },
]).find((f) => f.etiqueta === "EXCLIENTE KW")!;
assert.equal(kw.cuentas, 30);
assert.equal(kw.acuerdos, 0);

const cuotaAntesDeSalir = acumularRecaudo([
  {
    pago: pago({ monto: 33, asignaciones: [{ tipo: "cuenta_diaria", aplicado: 33 }] }),
    empresa: "AUTOLUJO",
    empresaCorta: "AL",
    contratoEstado: "suspendido",
    comoExcliente: false,
  },
]);
assert.equal(cuotaAntesDeSalir.find((f) => f.etiqueta === "AUTOLUJO")!.cuentas, 33);
assert.equal(cuotaAntesDeSalir.find((f) => f.etiqueta === "EXCLIENTE AL")!.cuentas, 0);
assert.equal(
  pagoEsDeExcliente({ contratoEstado: "suspendido", fechaPago: "2026-12-14", fechaSalida: "2026-12-15" }),
  false,
);
assert.equal(
  pagoEsDeExcliente({ contratoEstado: "suspendido", fechaPago: "2026-12-15", fechaSalida: "2026-12-15" }),
  false,
);
assert.equal(
  pagoEsDeExcliente({ contratoEstado: "suspendido", fechaPago: "2026-12-16", fechaSalida: "2026-12-15" }),
  true,
);
assert.equal(
  pagoEsDeExcliente({ contratoEstado: "ex_cliente", fechaPago: "2026-12-10", fechaSalida: null }),
  true,
);
assert.equal(letraInformeDeCarro([{ estado: "activo", fecha_inicio: "2026-11-16", letra_diaria: 33 }]), 33);
assert.equal(
  letraInformeDeCarro([{ estado: "suspendido", fecha_inicio: "2026-10-27", letra_diaria: 30 }]),
  30,
);
assert.equal(letraInformeDeCarro([]), 0);

assert.equal(diasLaboradosMeta("2026-12-01", "2026-12-18", "2026-12-18"), 16);
assert.equal(diasLaboradosMeta("2026-12-01", "2026-12-17", "2026-12-18"), 15);
assert.equal(diasLaboradosMeta("2026-12-01", "2026-12-18", "2026-12-19"), 16);
assert.equal(diasLaboradosMeta("2026-12-01", "2026-12-01", "2026-12-01"), 1);
assert.equal(diasLaboradosMeta("2026-12-01", "2026-12-20", "2026-12-20"), 17);

console.log("Recaudo de exclientes: columnas OK");
