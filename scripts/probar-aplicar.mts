// Waterfall de un abono: arreglo → saldo anterior → recargo → cuota.
//   npm run probar:aplicar

import { abrirSaldoConRecargo, atribuirRecargos } from "@/lib/cartera/recargo-cubierto";
import { distribuirPago } from "@/lib/cartera/rules";
import {
  abonoQueBajaPlanRestante,
  obligacionesRestantes,
  pagoEsAltaContrato,
  partirCierreDeLaLetra,
  partirRecargoDeLaLetra,
  PRIORIDAD,
  textoComoSeAplico,
} from "@/lib/cartera/aplicar-pago";
import type { Obligacion } from "@/lib/cartera/types";
import { debeCobrarCierreSemana } from "@/lib/cartera/cierre-semana";
import { cargosPendientesActivos, cubetaDeCargoAjuste } from "@/lib/cartera/cargos-ajustables";
import { diasAdelantadosDe } from "@/lib/cartera/estado-cuenta";

let fallos = 0;
function check(nombre: string, obtenido: unknown, esperado: unknown) {
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!ok) fallos++;
  console.log(`${ok ? "✅" : "❌"} ${nombre}`);
  if (!ok) console.log(`     esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(obtenido)}`);
}

const money = (n: number) => "$" + (Number.isInteger(n) ? String(n) : n.toFixed(2));

console.log("\n· $20 sobre $5 de arreglo + $30 de cuota");
const deudas: Obligacion[] = [
  { tipo: "acuerdo", prioridad: PRIORIDAD.acuerdo, monto: 5, ref: "a1", etiqueta: "arreglo" },
  { tipo: "cuenta_diaria", prioridad: PRIORIDAD.cuenta_diaria, monto: 30, etiqueta: "cuota de hoy" },
];
const r = distribuirPago(20, deudas);
check("al arreglo van $5", r.asignaciones.find((a) => a.tipo === "acuerdo")?.aplicado, 5);
check("a la cuota van $15", r.asignaciones.find((a) => a.tipo === "cuenta_diaria")?.aplicado, 15);
check("no sobra nada", r.sobrante, 0);
check(
  "el texto lo dice en ese orden",
  textoComoSeAplico(r, money),
  "Se aplicó así: $5 al arreglo, $15 a la cuota de hoy.",
);

const resto = obligacionesRestantes(
  { acuerdos: [{ id: "a1", monto: 5, etiqueta: "arreglo" }], pendienteAnterior: 0, recargoHoy: 0, cuotaHoy: 30 },
  r.asignaciones,
);
check("después de ese abono el arreglo del día ya está cubierto", resto.some((o) => o.tipo === "acuerdo"), false);
check("y de la cuota quedan $15", resto.find((o) => o.tipo === "cuenta_diaria")?.monto, 15);

console.log("\n· Segundo abono del mismo día suma sobre lo que falta");
const r2 = distribuirPago(15, resto);
check("el segundo $15 cierra la cuota", r2.asignaciones[0]?.aplicado, 15);
check("y no toca de nuevo el arreglo", r2.asignaciones.some((a) => a.tipo === "acuerdo"), false);

console.log("\n· Orden: recargo, luego acuerdo, luego saldo");
const todo: Obligacion[] = [
  { tipo: "cuenta_diaria", prioridad: PRIORIDAD.cuenta_diaria, monto: 30 },
  { tipo: "recargo", prioridad: PRIORIDAD.recargo, monto: 5 },
  { tipo: "saldo_anterior", prioridad: PRIORIDAD.saldo_anterior, monto: 10 },
  { tipo: "acuerdo", prioridad: PRIORIDAD.acuerdo, monto: 5, ref: "a1" },
];
const r3 = distribuirPago(12, todo);
check("primero el recargo", r3.asignaciones[0]?.tipo, "recargo");
check("luego el acuerdo", r3.asignaciones[1]?.tipo, "acuerdo");
check("el resto al saldo", r3.asignaciones[2]?.tipo, "saldo_anterior");

console.log("\n· Recargo cargado dentro de la letra: sale primero y no se paga dos veces");
const g26 = partirRecargoDeLaLetra({
  pendienteAnterior: 42,
  cuotaHoy: 0,
  recargoAbierto: 5,
});
check("el domingo deja $5 de recargo", g26.recargoHoy, 5);
check("y $37 de letra atrasada", g26.pendienteAnterior, 37);
const pagoG26 = distribuirPago(
  37,
  obligacionesRestantes(
    {
      acuerdos: [],
      pendienteAnterior: g26.pendienteAnterior,
      recargoHoy: g26.recargoHoy,
      cuotaHoy: g26.cuotaHoy,
    },
    [],
  ),
);
check("de los $37, $5 van al recargo", pagoG26.asignaciones.find((a) => a.tipo === "recargo")?.aplicado, 5);
check("y $32 a la letra atrasada", pagoG26.asignaciones.find((a) => a.tipo === "saldo_anterior")?.aplicado, 32);
check("no sobra nada", pagoG26.sobrante, 0);

const entreSemana = partirRecargoDeLaLetra({
  pendienteAnterior: 5,
  cuotaHoy: 37,
  recargoAbierto: 5,
});
check("entre semana el recargo sale del atraso", entreSemana.pendienteAnterior, 0);
check("la letra del día sigue en $37", entreSemana.cuotaHoy, 37);

const yaPelado = partirRecargoDeLaLetra({
  pendienteAnterior: 0,
  cuotaHoy: 37,
  recargoAbierto: 5,
  yaFueraDeLaLetra: 5,
});
check("si la multa de hoy ya estaba fuera, la letra no se achica", yaPelado.cuotaHoy, 37);
check("y el recargo igual entra primero", yaPelado.recargoHoy, 5);

console.log("\n· Recargo Cierre semana: después del acuerdo, antes del atraso y de la letra");
const pelado = partirCierreDeLaLetra({ pendienteAnterior: 45, cierreAbierto: 10 });
check("saca los $10 del atraso", pelado.cierreHoy, 10);
check("la letra atrasada queda en $35", pelado.pendienteAnterior, 35);
const sinCargo = partirCierreDeLaLetra({ pendienteAnterior: 35, cierreAbierto: 0 });
check("sin cargo no inventa los $10", sinCargo.cierreHoy, 0);
const yaPagado = partirCierreDeLaLetra({ pendienteAnterior: 0, cierreAbierto: 10 });
check("si el saldo ya no lo trae, no se vuelve a cobrar", yaPagado.cierreHoy, 0);

const martes: Obligacion[] = [
  { tipo: "cuenta_diaria", prioridad: PRIORIDAD.cuenta_diaria, monto: 35, etiqueta: "cuota de hoy" },
  { tipo: "saldo_anterior", prioridad: PRIORIDAD.saldo_anterior, monto: 35, etiqueta: "saldo anterior" },
  { tipo: "cierre_semana", prioridad: PRIORIDAD.cierre_semana, monto: 10, etiqueta: "Recargo Cierre semana" },
  { tipo: "acuerdo", prioridad: PRIORIDAD.acuerdo, monto: 5, ref: "a1", etiqueta: "arreglo" },
];
const pagoTodo = distribuirPago(85, martes);
check("primero el acuerdo", pagoTodo.asignaciones[0]?.tipo, "acuerdo");
check("luego el Recargo Cierre semana", pagoTodo.asignaciones[1]?.tipo, "cierre_semana");
check("luego la letra atrasada", pagoTodo.asignaciones[2]?.tipo, "saldo_anterior");
check("al final la letra del día", pagoTodo.asignaciones[3]?.tipo, "cuenta_diaria");
check("el pago completo no sobra", pagoTodo.sobrante, 0);

const pagoCorto = distribuirPago(40, martes);
check("el corto cubre los $5 del acuerdo", pagoCorto.asignaciones.find((a) => a.tipo === "acuerdo")?.aplicado, 5);
check("el corto cubre los $10 del cierre", pagoCorto.asignaciones.find((a) => a.tipo === "cierre_semana")?.aplicado, 10);
check("el corto deja $25 en la letra atrasada", pagoCorto.asignaciones.find((a) => a.tipo === "saldo_anterior")?.aplicado, 25);
check("la letra del día no entra", pagoCorto.asignaciones.some((a) => a.tipo === "cuenta_diaria"), false);

console.log("\n· Entre semana la tajada del domingo pasado va antes del acuerdo y del atraso");
const semana: Obligacion[] = [
  { tipo: "cuenta_diaria", prioridad: PRIORIDAD.cuenta_diaria, monto: 35, etiqueta: "cuota de hoy" },
  { tipo: "saldo_anterior", prioridad: PRIORIDAD.saldo_anterior, monto: 70, etiqueta: "saldo anterior" },
  { tipo: "cierre_semana", prioridad: PRIORIDAD.cierre_semana, monto: 10, etiqueta: "Recargo Cierre semana" },
  { tipo: "acuerdo", prioridad: PRIORIDAD.acuerdo, monto: 5, ref: "a1", etiqueta: "arreglo" },
  { tipo: "domingo", prioridad: PRIORIDAD.domingo, monto: 30, etiqueta: "domingo" },
];
const pagoDom = distribuirPago(35, semana);
check("primero el domingo", pagoDom.asignaciones[0]?.tipo, "domingo");
check("el domingo se lleva $30", pagoDom.asignaciones[0]?.aplicado, 30);
check("los $5 que sobran van al acuerdo, no al atraso", pagoDom.asignaciones[1]?.tipo, "acuerdo");
check("el atraso no entra en esos $35", pagoDom.asignaciones.some((a) => a.tipo === "saldo_anterior"), false);

console.log("\n· El recargo metido en saldo anterior se ve con su nombre, y uno ya amarrado no tapa al siguiente");
const cruzado = atribuirRecargos(
  [
    { id: "c23", fecha: "2026-09-23", monto: 5, tipo: "multa", concepto: "Recargo", conceptoCodigo: "PAGO_TARDE", pagoId: "p23b" },
    { id: "c26", fecha: "2026-09-26", monto: 5, tipo: "multa", concepto: "Recargo", conceptoCodigo: null, pagoId: null },
    { id: "c01", fecha: "2026-10-01", monto: 5, tipo: "multa", concepto: "Pago después de las 7 PM", conceptoCodigo: "PAGO_TARDE", pagoId: null },
    { id: "cc", fecha: "2026-09-29", monto: 10, tipo: "multa", concepto: "Recargo Cierre semana", conceptoCodigo: "CIERRE_SEMANA", pagoId: null },
  ],
  [
    { id: "p23a", fecha: "2026-09-23", lineas: [{ tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 37 }, { tipo: "cuenta_diaria", etiqueta: "cuota de hoy", aplicado: 37 }] },
    { id: "p23b", fecha: "2026-09-23", lineas: [{ tipo: "recargo", etiqueta: "Recargo", aplicado: 5 }] },
    { id: "p27", fecha: "2026-09-27", lineas: [{ tipo: "saldo_anterior", etiqueta: "Saldo anterior", aplicado: 32 }, { tipo: "recargo", etiqueta: "Recargo", aplicado: 5 }] },
    { id: "p02", fecha: "2026-10-02", lineas: [{ tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 42 }, { tipo: "cuenta_diaria", etiqueta: "cuota de hoy", aplicado: 37 }] },
  ],
);
check("no queda recargo abierto", cruzado.abierto, 0);
check("el del 1 de octubre quedó cubierto", cruzado.cubiertos.has("c01"), true);
check("el cierre de semana no se mezcla", cruzado.cubiertos.has("cc"), false);
const visto = abrirSaldoConRecargo(
  [
    { tipo: "saldo_anterior", etiqueta: "saldo anterior", aplicado: 42 },
    { tipo: "cuenta_diaria", etiqueta: "cuota de hoy", aplicado: 37 },
  ],
  cruzado.partesPorPago.get("p02") ?? [],
);
check("el pago de $79 muestra el recargo", visto[0], {
  tipo: "recargo",
  etiqueta: "recargo (Pago después de las 7 PM)",
  aplicado: 5,
});
check("y el resto del saldo sigue siendo la letra", visto[1]?.aplicado, 37);
check("la cuota de hoy no se mueve", visto[2]?.aplicado, 37);

console.log("\n· cierre de semana");
check("saldo de mantenimiento al día no cobra", debeCobrarCierreSemana({
  pendienteAnterior: 25,
  extrasEnSaldo: 25,
}), false);
check("letra de ayer sí cobra", debeCobrarCierreSemana({
  pendienteAnterior: 30,
  extrasEnSaldo: 0,
}), true);
check("cuota de acuerdo vencida no cobra", debeCobrarCierreSemana({
  pendienteAnterior: 25,
  extrasEnSaldo: 25,
}), false);
check("el $10 ya cargado no se cuenta como letra", debeCobrarCierreSemana({
  pendienteAnterior: 35,
  extrasEnSaldo: 35,
  yaTieneCierre: true,
}), false);

console.log("\n· ajustar cuenta esconde lo ya pagado");
check(
  "el cierre no cae en el recargo de las 7",
  cubetaDeCargoAjuste({ tipo: "multa", concepto: "Recargo Cierre semana", concepto_codigo: "CIERRE_SEMANA" }),
  "cierre de semana",
);
const ajuste = cargosPendientesActivos(
  [
    { id: "c13", fecha: "2026-10-13", tipo: "multa", concepto: "Recargo Cierre semana", concepto_codigo: "CIERRE_SEMANA", monto: 10 },
    { id: "c20", fecha: "2026-10-20", tipo: "multa", concepto: "Recargo Cierre semana", concepto_codigo: "CIERRE_SEMANA", monto: 10 },
    { id: "tarde", fecha: "2026-10-18", tipo: "multa", concepto: "Pago después de las 7 PM", concepto_codigo: "PAGO_TARDE", monto: 5 },
    { id: "mant", fecha: "2026-10-09", tipo: "otras", concepto: "Mantenimiento", concepto_codigo: "124", monto: 40 },
  ],
  [
    { id: "p14", fecha: "2026-10-14", asignaciones: { asignaciones: [{ tipo: "cierre_semana", etiqueta: "Recargo Cierre semana", aplicado: 10 }] } },
    { id: "p21", fecha: "2026-10-21", asignaciones: { asignaciones: [{ tipo: "cierre_semana", etiqueta: "Recargo Cierre semana", aplicado: 10 }, { tipo: "recargo", etiqueta: "Recargo", aplicado: 5 }] } },
  ],
);
check("los cierres pagados salen de ajustar", ajuste.map((c) => c.id), ["mant"]);

const domingoAMedias = cargosPendientesActivos(
  [
    {
      id: "paq",
      fecha: "2026-11-01",
      tipo: "otras",
      concepto: "Domingos (3 × $30)",
      concepto_codigo: "DOMINGOS",
      monto: 90,
      pago_id: "p1",
    },
  ],
  [
    {
      id: "p1",
      fecha: "2026-11-02",
      asignaciones: { asignaciones: [{ tipo: "domingo", etiqueta: "Domingo", aplicado: 30 }] },
    },
  ],
);
check("el paquete de domingos a medias sigue en ajustar", domingoAMedias.map((c) => c.id), ["paq"]);
check("el saldo editable es lo que falta", (domingoAMedias[0]?.monto ?? 0) - (domingoAMedias[0]?.cubierto ?? 0), 60);

const domingoPagado = cargosPendientesActivos(
  [
    {
      id: "paq2",
      fecha: "2026-11-01",
      tipo: "otras",
      concepto: "Domingos (3 × $30)",
      concepto_codigo: "DOMINGOS",
      monto: 90,
      pago_id: "p2",
    },
  ],
  [
    {
      id: "p2",
      fecha: "2026-11-02",
      asignaciones: { asignaciones: [{ tipo: "domingo", etiqueta: "Domingo", aplicado: 90 }] },
    },
  ],
);
check("el paquete de domingos ya pagado no se lista", domingoPagado.map((c) => c.id), []);

console.log("\n· Situación: pago futuro no adelanta si todavía debe");
check(
  "KW 104: $71 fechado domingo no adelanta con $88.95 de cuenta",
  diasAdelantadosDe({
    letra: 35,
    saldoVista: 88.95,
    domingoSaldo: 0,
    faltaHoy: 0,
    cuenta: 88.95,
    hoy: "2026-10-30",
    diasPagoFuturo: 1,
  }).dias,
  0,
);
check(
  "al día con un pago mañana sí es 1 cuota adelantada",
  diasAdelantadosDe({
    letra: 35,
    saldoVista: 0,
    domingoSaldo: 0,
    faltaHoy: 0,
    cuenta: 0,
    hoy: "2026-10-30",
    diasPagoFuturo: 1,
  }).dias,
  1,
);
check(
  "crédito de dos letras cuenta aunque no haya pago futuro",
  diasAdelantadosDe({
    letra: 35,
    saldoVista: -70,
    domingoSaldo: 0,
    faltaHoy: 0,
    cuenta: 0,
    hoy: "2026-10-30",
    diasPagoFuturo: 0,
  }).dias,
  2,
);
const g42 = diasAdelantadosDe({
  letra: 35,
  saldoVista: -348,
  domingoSaldo: 0,
  faltaHoy: 0,
  cuenta: 0,
  hoy: "2026-11-04",
  diasPagoFuturo: 0,
  terminos: { cobra_domingo: false, cuota_domingo: 0, letra_diaria: 35, descuento_puntual: 5 },
});
check("G42: 9 letras y el domingo 8 no acorta la fecha", g42.dias, 9);
check("G42 queda cubierto hasta el 14, no el 13", g42.hastaCredito, "2026-11-14");

console.log("\n· Abono del alta: no vuelve a bajar el plan restante");
check(
  "el pago del alta se reconoce por el origen",
  pagoEsAltaContrato({ asignaciones: { origen: "alta_contrato" }, notas: "" }),
  true,
);
check(
  "también por la nota del alta, si la reasignación ya borró el origen",
  pagoEsAltaContrato({ asignaciones: null, notas: "Alta de contrato — transferencia." }),
  true,
);
check(
  "un pago normal no es alta",
  pagoEsAltaContrato({ asignaciones: { asignaciones: [] }, notas: "Pago agregado en estado de cuenta." }),
  false,
);
check(
  "reasignar los $260 del alta no baja el plan de $90",
  abonoQueBajaPlanRestante({ altaContrato: true, aplicado: 260 }),
  0,
);
check(
  "un pago posterior de $40 sí baja el plan",
  abonoQueBajaPlanRestante({ altaContrato: false, aplicado: 40 }),
  40,
);

console.log(fallos === 0 ? `\n✅ Todo en verde.` : `\n❌ ${fallos} casos fallaron.`);
process.exit(fallos === 0 ? 0 : 1);
