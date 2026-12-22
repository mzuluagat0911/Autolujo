// Cierre de semana cubierto por un pago de saldo anterior.
//   node --experimental-strip-types --import ./scripts/resolver.mjs scripts/probar-cierre-cubierto.mts

import { cierreCubiertoPorSaldoAnterior, type CargoCierre, type PagoParaCierre } from "@/lib/cartera/cierre-cubierto";

let fallos = 0;
function check(nombre: string, obtenido: unknown, esperado: unknown) {
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!ok) fallos++;
  console.log(`${ok ? "✅" : "❌"} ${nombre}`);
  if (!ok) console.log(`     esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(obtenido)}`);
}

function pago(
  id: string,
  fecha: string,
  lineas: PagoParaCierre["lineas"],
  createdAt?: string,
): PagoParaCierre {
  return { id, fecha, createdAt: createdAt ?? `${fecha}T18:00:00Z`, lineas };
}

const cierresKw: CargoCierre[] = [
  { fecha: "2026-10-20", createdAt: "2026-10-20T12:59:20Z", monto: 10 },
  { fecha: "2026-12-08", createdAt: "2026-12-08T12:45:21Z", monto: 10 },
  { fecha: "2026-12-15", createdAt: "2026-12-15T12:45:21Z", monto: 10 },
];

console.log("\n· KW 177: el cierre del 15 ya entró en el pago de ese día");
check(
  "el saldo anterior del 15 cubre los $10 que la asignación no nombró",
  cierreCubiertoPorSaldoAnterior(cierresKw, [
    pago("oct", "2026-10-20", [
      { tipo: "cierre_semana", etiqueta: "Recargo Cierre semana", aplicado: 10 },
      { tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 31 },
    ], "2026-10-20T21:42:24Z"),
    pago("dic8", "2026-12-08", [
      { tipo: "cierre_semana", etiqueta: "Recargo Cierre semana", aplicado: 10 },
      { tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 21 },
    ], "2026-12-08T19:06:32Z"),
    pago("dic15", "2026-12-15", [{ tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 31 }], "2026-12-15T23:27:15Z"),
  ]),
  10,
);

console.log("\n· Cierre que sigue sin pago");
check(
  "sin pago posterior el cierre sigue abierto",
  cierreCubiertoPorSaldoAnterior(
    [{ fecha: "2026-12-15", createdAt: "2026-12-15T12:45:21Z", monto: 10 }],
    [pago("antes", "2026-12-14", [{ tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 31 }])],
  ),
  0,
);
check(
  "la letra de hoy no tapa un cierre abierto",
  cierreCubiertoPorSaldoAnterior(
    [{ fecha: "2026-12-15", createdAt: "2026-12-15T12:45:21Z", monto: 10 }],
    [pago("hoy", "2026-12-16", [{ tipo: "cuenta_diaria", etiqueta: "cuota de hoy", aplicado: 31 }])],
  ),
  0,
);

console.log("\n· No se cuenta dos veces");
check(
  "si el pago ya nombró el cierre, el saldo anterior no lo vuelve a cubrir",
  cierreCubiertoPorSaldoAnterior(
    [{ fecha: "2026-12-08", createdAt: "2026-12-08T12:45:21Z", monto: 10 }],
    [
      pago("mismo", "2026-12-08", [
        { tipo: "cierre_semana", etiqueta: "Recargo Cierre semana", aplicado: 10 },
        { tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 21 },
      ]),
    ],
  ),
  0,
);

console.log("\n· Parcial y mismo día");
check(
  "un saldo anterior de $4 deja $6",
  cierreCubiertoPorSaldoAnterior(
    [{ fecha: "2026-12-15", createdAt: "2026-12-15T12:45:21Z", monto: 10 }],
    [pago("parcial", "2026-12-16", [{ tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 4 }])],
  ),
  4,
);
check(
  "un pago de la mañana, antes del cargo, no cubre el cierre de ese día",
  cierreCubiertoPorSaldoAnterior(
    [{ fecha: "2026-12-15", createdAt: "2026-12-15T12:45:21Z", monto: 10 }],
    [pago("temprano", "2026-12-15", [{ tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 31 }], "2026-12-15T11:00:00Z")],
  ),
  0,
);

if (fallos > 0) {
  console.log(`\n${fallos} fallo(s)`);
  process.exit(1);
}
console.log("\nTodo bien");
