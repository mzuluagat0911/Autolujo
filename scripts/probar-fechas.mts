// Reglas de tiempo y de cuota. Sin red ni base de datos.
//   npm run probar
//
// El servidor corre en UTC y Panamá es UTC−5: entre las 7 p.m. y la medianoche
// el día UTC ya cambió pero el día del negocio no. Ahí es donde se cuelan los
// errores que le cobran un recargo a alguien que pagó a tiempo.

import {
  hoyPanama, horaPanama, pasoCorte, esPagoPuntual, esPagoDelDia,
  fechaContable, pagadoAtDesdeForm, instantePanama, rangoDiaPanama,
  diaSemana, sumarDias, diasEntre, esDomingo,
} from "@/lib/cartera/fecha";
import { cuotaDeFecha, omiteDomingoYaCerrado, tarifaPlena, penalidadDe, type TerminosCuota } from "@/lib/cartera/cuota";
import { letrasCorridas, planDeCuotas, textoFaltanPlan } from "@/lib/cartera/plan-cuotas";
import { calcularCifras, cubrioCuotaDelDia, type EntradaCifras } from "@/lib/cartera/cifras";
import { inactivacionVigente } from "@/lib/cartera/inactivo";
import { armarVentanasSinLetra, fechaCaeEnSinLetra, ventanasAplicables } from "@/lib/cartera/pausa-productiva";

let fallos = 0;
function check(nombre: string, obtenido: unknown, esperado: unknown) {
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!ok) fallos++;
  console.log(`${ok ? "✅" : "❌"} ${nombre}`);
  if (!ok) console.log(`     esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(obtenido)}`);
}

// --- Zona horaria: el día del negocio no es el día UTC ----------------------
console.log("\n· Zona Panamá");
// 2 de septiembre 01:30 UTC = 1 de septiembre 20:30 en Panamá.
const nocheUTC = new Date("2026-09-02T01:30:00Z");
check("20:30 de Panamá sigue siendo el día anterior", hoyPanama(nocheUTC), "2026-09-01");
check("la hora se reporta en Panamá, no en UTC", horaPanama(nocheUTC), "20:30");
check("a las 20:30 el corte ya pasó", pasoCorte(nocheUTC), true);

// 1 de septiembre 23:30 UTC = 1 de septiembre 18:30 en Panamá.
const tardeUTC = new Date("2026-09-01T23:30:00Z");
check("18:30 de Panamá es el mismo día", hoyPanama(tardeUTC), "2026-09-01");
check("a las 18:30 el corte NO ha pasado", pasoCorte(tardeUTC), false);

// 1 de septiembre 00:30 UTC = 31 de agosto 19:30 en Panamá.
const cruceMes = new Date("2026-09-01T00:30:00Z");
check("el cruce de mes respeta Panamá", hoyPanama(cruceMes), "2026-08-31");

// --- Puntualidad: la frontera exacta de las 7:00 p.m. -----------------------
console.log("\n· Corte de las 7:00 p.m.");
const dia = "2026-09-01";
check("18:59 es puntual", esPagoPuntual(instantePanama(dia, 18, 59), dia), true);
check("19:00 clavadas NO es puntual", esPagoPuntual(instantePanama(dia, 19, 0), dia), false);
check("19:01 no es puntual", esPagoPuntual(instantePanama(dia, 19, 1), dia), false);
check("00:05 sí es puntual (madrugada del mismo día)", esPagoPuntual(instantePanama(dia, 0, 5), dia), true);
check("un pago de ayer no es puntual para hoy", esPagoPuntual(instantePanama("2026-08-31", 10, 0), dia), false);
check("pero sí cuenta como pago de SU día", esPagoDelDia(instantePanama("2026-08-31", 10, 0), "2026-08-31"), true);
check("23:59 sigue siendo pago de ese día", esPagoDelDia(instantePanama(dia, 23, 59), dia), true);

// --- Fecha contable y formulario -------------------------------------------
console.log("\n· Fecha contable");
check("un pago de las 20:30 se contabiliza ese mismo día", fechaContable(nocheUTC), "2026-09-01");
check("el formulario arma la hora en Panamá", fechaContable(pagadoAtDesdeForm(dia, "15:30")), dia);
check("formulario 15:30 es puntual", esPagoPuntual(pagadoAtDesdeForm(dia, "15:30"), dia), true);
check("formulario 19:30 no es puntual", esPagoPuntual(pagadoAtDesdeForm(dia, "19:30"), dia), false);

const { desde, corte, hasta } = rangoDiaPanama(dia);
check("el día operativo arranca a medianoche de Panamá", desde.toISOString(), "2026-09-01T05:00:00.000Z");
check("el corte es a las 19:00 de Panamá", corte.toISOString(), "2026-09-02T00:00:00.000Z");
check("y termina en la medianoche siguiente", hasta.toISOString(), "2026-09-02T05:00:00.000Z");

// --- Calendario -------------------------------------------------------------
console.log("\n· Calendario");
check("2026-09-06 es domingo", esDomingo("2026-09-06"), true);
check("2026-09-01 es martes", diaSemana("2026-09-01"), 2);
check("sumar días cruza de mes", sumarDias("2026-08-31", 1), "2026-09-01");
check("restar días cruza de mes", sumarDias("2026-09-01", -1), "2026-08-31");
check("días entre fechas", diasEntre("2026-08-29", "2026-09-01"), 3);
check("días entre la misma fecha", diasEntre(dia, dia), 0);

// --- Cuota: la renta es SIEMPRE base, el recargo va aparte ------------------
console.log("\n· Cuota y recargo");
const sinDomingo: TerminosCuota = { letra_diaria: 30, descuento_puntual: 5, cobra_domingo: false, cuota_domingo: null };
const conDomingo: TerminosCuota = { letra_diaria: 30, descuento_puntual: 5, cobra_domingo: true, cuota_domingo: 15 };

check("entre semana cobra la letra", cuotaDeFecha(sinDomingo, "2026-09-01"), 30);
check("domingo libre no cobra", cuotaDeFecha(sinDomingo, "2026-09-06"), 0);
check("domingo pactado cobra su cuota", cuotaDeFecha(conDomingo, "2026-09-06"), 15);
const letraDomingo: TerminosCuota = { letra_diaria: 25, descuento_puntual: 5, cobra_domingo: true, cuota_domingo: 0 };
check("domingo sin cuota: corre la letra diaria", cuotaDeFecha(letraDomingo, "2026-10-11"), 25);
check("domingo viejo con letra posterior no se rellena", omiteDomingoYaCerrado("2026-10-04", "2026-10-11", true), true);
check("domingo perdido sin letra posterior sí se carga", omiteDomingoYaCerrado("2026-10-04", "2026-10-11", false), false);
check("el domingo de hoy sí abre letra", omiteDomingoYaCerrado("2026-10-11", "2026-10-11", true), false);
check("la penalidad es el descuento perdido", penalidadDe(sinDomingo), 5);
check("tarifa plena = cuota + penalidad", tarifaPlena(sinDomingo, "2026-09-01"), 35);
check("sin cuota no hay tarifa plena", tarifaPlena(sinDomingo, "2026-09-06"), 0);
check("tarifa plena del domingo pactado", tarifaPlena(conDomingo, "2026-09-06"), 20);

const sinDescuento: TerminosCuota = { letra_diaria: 30, descuento_puntual: null, cobra_domingo: false, cuota_domingo: null };
check("sin descuento pactado no hay recargo", penalidadDe(sinDescuento), 0);
check("y la tarifa plena es la cuota", tarifaPlena(sinDescuento, "2026-09-01"), 30);

// --- Una sola fuente de cifras (lo que ve el cliente) -----------------------
console.log("\n· Cifras del día");
const T: TerminosCuota = { letra_diaria: 30, descuento_puntual: 5, cobra_domingo: false, cuota_domingo: null };
const base = (over: Partial<EntradaCifras>): EntradaCifras => ({
  terminos: T, saldo: 30, pagoHoy: false, pagoPuntual: false, pendiente: false,
  hoy: "2026-09-01", corte: false, multaHoyRegistrada: false, hoyYaDevengado: true,
  ...over,
});

check("devengado, sin pagar, antes del corte: debe $30", calcularCifras(base({})).totalHoy, 30);
check("y avisa $35 si paga tarde", calcularCifras(base({})).totalHoyTarde, 35);
check("mañana suma otra cuota: $65", calcularCifras(base({})).totalManana, 65);

check("después del corte sin pagar: recargo $5", calcularCifras(base({ corte: true })).recargo, 5);
check("total con recargo $35", calcularCifras(base({ corte: true })).totalHoy, 35);
check("si la multa ya está en el saldo, no se duplica", calcularCifras(base({ corte: true, multaHoyRegistrada: true, saldo: 35 })).totalHoy, 35);

check("comprobante pendiente congela el recargo tras el corte", calcularCifras(base({ corte: true, pendiente: true })).recargo, 0);
check("y el total sigue en $30", calcularCifras(base({ corte: true, pendiente: true })).totalHoy, 30);

check("pagó puntual: $0 si no debía de antes", calcularCifras(base({ pagoHoy: true, pagoPuntual: true, saldo: 0 })).totalHoy, 0);

const sinDevengar = calcularCifras(base({ hoyYaDevengado: false, saldo: 0 }));
check("cron no ha corrido: se suma la cuota de hoy", sinDevengar.faltaHoy, 30);
check("total igual que si ya estuviera devengada", sinDevengar.totalHoy, 30);

const pagoSinRenta = calcularCifras(base({ hoyYaDevengado: false, saldo: -30, pagoHoy: true, pagoPuntual: true }));
check("pagó $30 y la renta aún no existe: saldo negativo cancela la cuota", pagoSinRenta.totalHoy, 0);

check("max(saldo,0) ANTES de sumar la cuota habría cobrado de más", pagoSinRenta.cuenta, 0);

check("domingo libre no cobra ni recarga", calcularCifras(base({ hoy: "2026-09-06", corte: true, saldo: 0 })).totalHoy, 0);

// G51-like: pot $90 = 3 × $30. El domingo cobra UNA tajada ($30), no los $90.
const domConBalde = calcularCifras(base({
  hoy: "2026-09-27", // domingo
  terminos: { letra_diaria: 35, descuento_puntual: 0, cobra_domingo: true, cuota_domingo: 30 },
  saldo: 55,
  domingoEnSaldo: 90,
  hoyYaDevengado: false,
  sinDevengoRenta: true,
  pagadoHoy: 0,
}));
check("domingo con balde: cobra la tajada $30", domConBalde.totalHoy, 30);
check("y no inventa cuota encima del balde", domConBalde.faltaHoy, 0);
check("desglose nombra domingo $30", domConBalde.lineas.some((l) => l.concepto === "domingo" && l.monto === 30), true);
check("resto del balde queda pendiente $60", domConBalde.lineas.some((l) => l.concepto === "domingo (pendiente)" && l.monto === 60), true);

const domPotFuturo = calcularCifras(base({
  hoy: "2026-11-01",
  terminos: { letra_diaria: 30, descuento_puntual: 0, cobra_domingo: true, cuota_domingo: 30 },
  saldo: 90,
  domingoEnSaldo: 90,
  domingoAlCorte: 0,
  hoyYaDevengado: false,
  sinDevengoRenta: true,
}));
check("domingo con pot del próximo domingo: al día $0", domPotFuturo.totalHoy, 0);
check("domingo con pot futuro: no cobra tajada hoy", domPotFuturo.lineas.some((l) => l.concepto === "domingo" && l.monto === 30), false);

const letraDom = calcularCifras(base({
  hoy: "2026-10-11",
  terminos: letraDomingo,
  saldo: 0,
  hoyYaDevengado: false,
  pagadoHoy: 0,
}));
check("letra diaria el domingo: cobra $25", letraDom.totalHoy, 25);
check("letra diaria el domingo: es cuota de hoy", letraDom.lineas.some((l) => l.concepto === "cuota de hoy" && l.monto === 25), true);
check("letra diaria el domingo: no abre tajada", letraDom.lineas.some((l) => l.concepto === "domingo"), false);

const letraDomConBalde = calcularCifras(base({
  hoy: "2026-10-11",
  terminos: letraDomingo,
  saldo: 90,
  domingoEnSaldo: 90,
  hoyYaDevengado: false,
}));
check("letra diaria el domingo con balde: solo la letra $25", letraDomConBalde.totalHoy, 25);
check("letra diaria el domingo con balde: el balde queda aparte", letraDomConBalde.domingoSaldo, 90);

const sabado = calcularCifras(base({
  hoy: "2026-09-05",
  terminos: { letra_diaria: 30, descuento_puntual: 5, cobra_domingo: true, cuota_domingo: 15 },
  saldo: 30,
}));
check("sábado: si no paga, mañana suma el domingo pactado", sabado.totalManana, 50);
check("y avisa el domingo en el desglose", sabado.domingo, 15);

const sabadoConBalde = calcularCifras(base({
  hoy: "2026-09-26",
  terminos: { letra_diaria: 35, descuento_puntual: 0, cobra_domingo: true, cuota_domingo: 30 },
  saldo: 55,
  domingoEnSaldo: 90,
  hoyYaDevengado: false,
  sinDevengoRenta: true,
  pagadoHoy: 35,
}));
check("sábado: domingo pendiente no suma al total", sabadoConBalde.totalHoy, 0);
check("sábado: domingoSaldo queda en $90", sabadoConBalde.domingoSaldo, 90);

const lunesTrasBalde = calcularCifras(base({
  hoy: "2026-09-28",
  terminos: { letra_diaria: 35, descuento_puntual: 0, cobra_domingo: true, cuota_domingo: 30 },
  saldo: 55,
  domingoEnSaldo: 90,
  hoyYaDevengado: false,
  sinDevengoRenta: true,
  pagadoHoy: 0,
}));
check("lunes con domingo pendiente: cobra la letra $35", lunesTrasBalde.totalHoy, 35);
check("lunes: domingo sigue aparte", lunesTrasBalde.domingoSaldo, 90);

// Extracto lun–vie: letra + tajada domingo EN el total (árbol).
import { armarExtractoDiario } from "@/lib/cartera/extracto-desglose";
import type { EstadoCuenta } from "@/lib/cartera/estado-cuenta";

const fakeLunes = {
  ...lunesTrasBalde,
  cuotaDomingo: 30,
  faltaAcuerdo: 0,
  acuerdoHoy: 0,
  hoyIso: "2026-09-28",
} as unknown as EstadoCuenta;
const armLunes = armarExtractoDiario(fakeLunes, {
  acuerdoSaldo: 0,
  extras: [{ etiqueta: "domingo", monto: 90 }],
  hoy: "2026-09-28",
});
check("extracto lunes sin pago de domingo: total letra+tajada $65", armLunes.totalCobrarHoy, 65);
check(
  "extracto lunes sin pago de domingo: domingo con $ en el desglose",
  armLunes.lineas.some((l) => l.etiqueta === "domingo" && l.monto === 30 && !l.aviso),
  true,
);

const fakeLunesPagado = {
  ...fakeLunes,
  pagadoDomingoCiclo: 30,
} as unknown as EstadoCuenta;
const armLunesPagado = armarExtractoDiario(fakeLunesPagado, {
  acuerdoSaldo: 0,
  extras: [{ etiqueta: "domingo", monto: 60 }],
  hoy: "2026-09-28",
});
check("extracto lunes ya pagó domingo: solo la letra $35", armLunesPagado.totalCobrarHoy, 35);
check(
  "extracto lunes ya pagó domingo: el resto es aviso",
  armLunesPagado.lineas.some((l) => l.aviso && /domingo pendiente/.test(l.etiqueta)) &&
    !armLunesPagado.lineas.some((l) => l.etiqueta === "domingo" && !l.aviso),
  true,
);

const fakeLetraDom = {
  ...letraDom,
  cobraDomingo: true,
  cuotaDomingo: 0,
  faltaAcuerdo: 0,
  acuerdoHoy: 0,
  hoyIso: "2026-10-11",
} as unknown as EstadoCuenta;
const armLetraDom = armarExtractoDiario(fakeLetraDom, {
  acuerdoSaldo: 0,
  extras: [],
  hoy: "2026-10-11",
});
check("extracto letra domingo: cobra $25", armLetraDom.totalCobrarHoy, 25);
check(
  "extracto letra domingo: va en cuenta, no en tajada",
  armLetraDom.lineas.some((l) => l.etiqueta === "cuenta" && l.monto === 25) &&
    !armLetraDom.lineas.some((l) => l.etiqueta === "domingo" && !l.aviso),
  true,
);

const fakeSabado = {
  ...sabadoConBalde,
  cuotaDomingo: 30,
  faltaAcuerdo: 0,
  acuerdoHoy: 0,
  hoyIso: "2026-09-26",
} as unknown as EstadoCuenta;
const armSabado = armarExtractoDiario(fakeSabado, {
  acuerdoSaldo: 0,
  extras: [{ etiqueta: "domingo", monto: 90 }],
  hoy: "2026-09-26",
});
const fakeDomingoAcuerdo = {
  ...domConBalde,
  cuotaDomingo: 30,
  faltaAcuerdo: 30,
  acuerdoHoy: 30,
  hoyIso: "2026-10-04",
} as unknown as EstadoCuenta;
const armDomingoAcuerdo = armarExtractoDiario(fakeDomingoAcuerdo, {
  acuerdoSaldo: 185,
  extras: [{ etiqueta: "domingo", monto: 60 }],
  hoy: "2026-10-04",
  planes: [{
    etiqueta: "Acuerdo de pago",
    saldo: 185,
    montoTotal: 185,
    cuotaDiaria: 5,
    cuotaDomingo: 30,
    frecuencia: "dia",
    fecha: "2026-09-29",
    cobra: true,
  }],
});
check("domingo con acuerdo: la tajada no entra", armDomingoAcuerdo.lineas.some((l) => l.etiqueta === "domingo" && !l.aviso), false);
check(
  "domingo con acuerdo: el balde queda pausado",
  armDomingoAcuerdo.lineas.some((l) => l.aviso && /domingo pausado: \$60/.test(l.etiqueta)),
  true,
);
check("domingo con acuerdo: cobra el acuerdo $30", armDomingoAcuerdo.totalCobrarHoy, 30);
const armDomingoSinAcuerdo = armarExtractoDiario(fakeDomingoAcuerdo, {
  acuerdoSaldo: 0,
  extras: [{ etiqueta: "domingo", monto: 60 }],
  hoy: "2026-10-04",
});
check(
  "domingo sin acuerdo: la tajada sigue en el total",
  armDomingoSinAcuerdo.lineas.some((l) => l.etiqueta === "domingo" && l.monto === 30 && !l.aviso),
  true,
);

const fakeDomPotFuturo = {
  ...domPotFuturo,
  cobraDomingo: true,
  cuotaDomingo: 30,
  faltaAcuerdo: 0,
  acuerdoHoy: 0,
  domingoAlCorte: 0,
  hoyIso: "2026-11-01",
} as unknown as EstadoCuenta;
const armDomPotFuturo = armarExtractoDiario(fakeDomPotFuturo, {
  acuerdoSaldo: 0,
  extras: [{ etiqueta: "domingo", monto: 90 }],
  hoy: "2026-11-01",
});
check("extracto domingo con pot futuro: no cobra $30 de cuenta", armDomPotFuturo.totalCobrarHoy, 0);
check(
  "extracto domingo con pot futuro: el pot es aviso",
  armDomPotFuturo.lineas.some((l) => l.aviso && /domingo pendiente: \$90/.test(l.etiqueta)) &&
    !armDomPotFuturo.lineas.some((l) => l.etiqueta === "cuenta"),
  true,
);

check("extracto sábado: domingo NO suma (solo aviso)", armSabado.totalCobrarHoy, 0);
check(
  "extracto sábado: aviso del balde $90",
  armSabado.lineas.some((l) => l.aviso && /domingo pendiente: \$90/.test(l.etiqueta)),
  true,
);

import { rebanadaDelDia } from "@/lib/cartera/recargo-montos";
check("sábado del exceso: cobra $5", rebanadaDelDia("Exceso [[r:5|30]]", 160, "2026-10-03"), 5);
check("domingo del exceso: cobra $30", rebanadaDelDia("Exceso [[r:5|30]]", 160, "2026-10-04"), 30);
check("sin cuota entra el saldo", rebanadaDelDia("Exceso", 160, "2026-10-03"), 160);
const fakeKm = {
  totalHoy: 215,
  pendienteAnterior: 195,
  recargo: 0,
  faltaAcuerdo: 0,
  acuerdoHoy: 0,
  lineas: [],
  cuotaDomingo: 30,
  hoyIso: "2026-10-03",
} as unknown as EstadoCuenta;
const armKm = armarExtractoDiario(fakeKm, {
  acuerdoSaldo: 0,
  extras: [{
    etiqueta: "exceso de kilometraje",
    monto: 160,
    cobrarHoy: 5,
    cuotaDiaria: 5,
    cuotaDomingo: 30,
  }],
  hoy: "2026-10-03",
});
check("exceso en cuotas: hoy entra $5 y el total es $60", armKm.totalCobrarHoy, 60);
check(
  "la línea de hoy es $5 de exceso",
  armKm.lineas.some((l) => l.etiqueta === "exceso de kilometraje" && l.monto === 5 && !l.aviso),
  true,
);
check(
  "el resto queda como saldo con la cuota del domingo",
  armKm.lineas.some((l) => l.aviso && /saldo \$155/.test(l.etiqueta) && /\$30 el domingo/.test(l.etiqueta)),
  true,
);

const sabadoLibre = calcularCifras(base({ hoy: "2026-09-05", saldo: 30 }));
check("sábado con domingo libre: mañana no suma cuota", sabadoLibre.totalManana, sabadoLibre.totalHoyTarde);
check("y no anuncia domingo", sabadoLibre.domingo, null);

console.log("\n· Varios abonos y pago parcial");
check("20+20 cubre una cuota de 30", cubrioCuotaDelDia(40, 30), true);
check("20 no cubre 30", cubrioCuotaDelDia(20, 30), false);
check("20 cubre 20", cubrioCuotaDelDia(20, 20), true);
check("sin cuota del día, no exige abono", cubrioCuotaDelDia(0, 0), true);

const parcial = calcularCifras(base({
  saldo: 10, pagoHoy: true, pagoPuntual: false, pagadoHoy: 20,
}));
check("abonó $20 de $30: todavía debe $10", parcial.totalHoy, 10);
check("y si no completa antes de las 7, son $15", parcial.totalHoyTarde, 15);
check("el desglose trae la cuota y lo pagado", parcial.lineas.some((l) => l.concepto === "cuota de hoy" && l.monto === 30), true);
check("y resta lo pagado hoy", parcial.lineas.some((l) => l.concepto === "pagado hoy" && l.monto === -20), true);

const mananaTrasParcial = calcularCifras(base({
  hoy: "2026-09-02", saldo: 45, pagoHoy: false, pagoPuntual: false, pagadoHoy: 0,
}));
check("al día siguiente: $15 arrastrados + $30 de hoy = $45", mananaTrasParcial.totalHoy, 45);
check("el saldo anterior se ve aparte", mananaTrasParcial.pendienteAnterior, 15);

const conArreglo = calcularCifras(base({
  acuerdoHoy: 5, faltaAcuerdo: 5, saldo: 30,
}));
check("con arreglo de $5 el total de hoy es $35", conArreglo.totalHoy, 35);
check("y el desglose nombra el arreglo", conArreglo.lineas.some((l) => l.concepto === "arreglo" && l.monto === 5), true);

console.log("\n· Improductivo");
const ventana = { vehiculoId: "x", desde: "2026-10-05", hasta: "2026-10-06" };
check("el día improductivo no corre letra", inactivacionVigente(ventana, "2026-10-05"), true);
check("el día de cobro ya corre letra", inactivacionVigente(ventana, "2026-10-06"), false);
check("antes de la ventana se cobra", inactivacionVigente(ventana, "2026-10-04"), false);
const abierta = { vehiculoId: "x", desde: "2026-10-05", hasta: null };
check("sin fecha de cobro sigue sin letra", inactivacionVigente(abierta, "2026-10-06"), true);

const g03 = armarVentanasSinLetra([
  { fecha: "2026-10-10", detalle: "inactivo:2026-10-10", created_at: "2026-10-10T16:43:37Z" },
  { fecha: "2026-10-10", detalle: "pausa-productiva:chapisteria", created_at: "2026-10-10T17:42:55Z" },
  { fecha: "2026-10-10", detalle: "pausa-productiva:chapisteria:2026-10-19", created_at: "2026-10-17T16:57:38Z" },
  { fecha: "2026-10-19", detalle: "retorno-productivo", created_at: "2026-10-19T05:32:01Z" },
]);
check("chapistería cerrada: el 12 no se vuelve a devengar", fechaCaeEnSinLetra(g03, "2026-10-12"), true);
check("chapistería cerrada: el día de activación sí corre letra", fechaCaeEnSinLetra(g03, "2026-10-19"), false);
check("chapistería cerrada: el día anterior al ingreso sí corre letra", fechaCaeEnSinLetra(g03, "2026-10-09"), false);
const abiertoEnActivo = ventanasAplicables([{ desde: "2026-09-30", hasta: null }], "activo");
check("improductivo sin fecha y carro ya activo no apaga la letra", fechaCaeEnSinLetra(abiertoEnActivo, "2026-10-12"), false);
check("la pausa con fecha de activación sí frena esos días", fechaCaeEnSinLetra(ventanasAplicables(g03, "activo"), "2026-10-12"), true);

console.log("\n· Plan de cuotas");
check("de lunes a jueves son 4 letras", letrasCorridas("2026-12-14", "2026-12-17"), 4);
check("el domingo no cuenta", letrasCorridas("2026-12-13", "2026-12-13"), 0);
check("una fecha futura todavía no corrió", letrasCorridas("2026-12-20", "2026-12-17"), 0);
check(
  "KW 146 al 17 dic 2026 cierra las 1275",
  planDeCuotas({ total: 1275, inicio: "2022-11-22", hoy: "2026-12-17" }),
  { total: 1275, corridas: 1275, faltan: 0 },
);
check("sin total no hay plan", planDeCuotas({ total: null, inicio: "2026-01-01", hoy: "2026-12-17" }), null);
check("la última cuota se dice en claro", textoFaltanPlan(0), "Hoy es la última");
check("una cuota se dice en singular", textoFaltanPlan(1), "Falta 1");

console.log(fallos === 0 ? `\n✅ Todo en verde.` : `\n❌ ${fallos} casos fallaron.`);
process.exit(fallos === 0 ? 0 : 1);
