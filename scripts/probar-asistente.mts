// Eval estático del router del asistente (fichas por pregunta + pantalla).
//   npm run probar:asistente

import { CASOS_EVAL } from "@/lib/asistente/eval-casos";
import { elegirConsulta } from "@/lib/asistente/elegir";
import { buscarPantallas, pantallasDeUso, textoPlataforma } from "@/lib/asistente/plataforma";
import { fichasPara } from "@/lib/asistente/router";

let ok = 0;
let fail = 0;

for (const c of CASOS_EVAL) {
  const { fichas } = fichasPara(c.pregunta, c.ruta ?? null);
  const faltan = c.fichas.filter((f) => !fichas.includes(f));
  if (faltan.length === 0) {
    ok += 1;
    console.log(`ok  ${c.id} → ${fichas.join(",")}`);
  } else {
    fail += 1;
    console.log(`FAIL ${c.id}`);
    console.log(`  pregunta: ${c.pregunta}`);
    console.log(`  ruta: ${c.ruta ?? "—"}`);
    console.log(`  esperaba: ${c.fichas.join(",")}`);
    console.log(`  obtuvo: ${fichas.join(",")}`);
    console.log(`  faltan: ${faltan.join(",")}`);
  }
}

const conocimiento = textoPlataforma(["cobro", "operaciones", "comercial", "seguros", "administrativo"]);
const debe = [
  ["/cartera/vehiculos", "chasis"],
  ["/cartera/clientes", "Por terminar"],
  ["/cartera/aprobaciones", "aprueba"],
  ["/operaciones/agenda", "Llegó abre el registro"],
  ["/comercial/contrato", "no crea"],
  ["/admin/metas", "Meta 100%"],
];
for (const [href, frase] of debe) {
  const pantalla = buscarPantallas(href)[0];
  const texto = conocimiento;
  if (!pantalla || !texto.includes(href) || !texto.includes(frase)) {
    fail += 1;
    console.log(`FAIL pantalla ${href} · ${frase}`);
  } else {
    ok += 1;
    console.log(`ok  pantalla ${pantalla.label}`);
  }
}

const elecciones: [string, string | null, boolean][] = [
  ["¿Cuánto debe hoy el 92?", "cobro_hoy", true],
  ["¿Cuánto pagó el KW 152 el 2026-12-15?", "pagos_carro", true],
  ["cargos del AL 10", "cargos_carro", true],
  ["acuerdos del 45", "acuerdos_carro", true],
  ["saldo del ex cliente Juan Pérez", "ex_cliente", true],
  ["¿Cuántas solicitudes pendientes hay?", "solicitudes", true],
  ["citas de agenda del 88", "citas_carro", true],
  ["hoja de vida del G07", "hoja_carro", true],
  ["existencia del código FIL-20 en Chorrera", "inventario", true],
  ["¿Cuál es la meta de cobranza del mes?", "meta_mes", true],
  ["póliza del KW 101", "poliza_carro", true],
  ["choque del AL 53", "choque_carro", true],
  ["¿Quién está por terminar?", "plan_cuotas", true],
  ["¿Dónde veo el estado de cuenta?", null, false],
  ["¿Dónde veo lo que debe el 92?", "cobro_hoy", true],
  ["¿Dónde veo la póliza del KW 101?", "poliza_carro", true],
  ["¿Dónde veo los cargos del AL 10?", "cargos_carro", true],
  ["¿Dónde veo los acuerdos?", "acuerdos_carro", false],
  ["¿Sabes dónde ver cuántas cuotas le faltan a un cliente?", "plan_cuotas", true],
  ["¿Dónde veo cuántas cuotas le faltan al 92?", "plan_cuotas", true],
  ["¿Cómo se aprueba una solicitud?", null, false],
  ["¿Cómo se hace el inventario?", null, false],
  ["¿Cómo funciona la agenda?", null, false],
];
for (const [pregunta, receta, lista] of elecciones) {
  const e = elegirConsulta(pregunta);
  const bien = receta == null ? e == null : e?.receta === receta && e.lista === lista;
  if (!bien) {
    fail += 1;
    console.log(`FAIL elegir ${pregunta}`);
    console.log(`  esperaba ${receta} lista=${lista}`);
    console.log(`  obtuvo ${e ? `${e.receta} lista=${e.lista}` : "null"}`);
  } else {
    ok += 1;
    console.log(`ok  elegir ${receta ?? "ninguna"}`);
  }
}

const conNombre = elegirConsulta("¿Cuántas cuotas le faltan a Roberto González?");
if (conNombre?.receta !== "plan_cuotas" || conNombre.nombre !== "Roberto González" || conNombre.carro) {
  fail += 1;
  console.log(`FAIL nombre cuotas → ${JSON.stringify(conNombre)}`);
} else {
  ok += 1;
  console.log("ok  cuotas por nombre");
}
const generico = elegirConsulta("¿Sabes dónde ver cuántas cuotas le faltan a un cliente?");
if (generico?.receta !== "plan_cuotas" || generico.nombre || generico.carro) {
  fail += 1;
  console.log(`FAIL cuotas genérico no debe llevar nombre → ${JSON.stringify(generico)}`);
} else {
  ok += 1;
  console.log("ok  cuotas genérico consulta la lista");
}
const al92 = elegirConsulta("¿Dónde veo cuántas cuotas le faltan al 92?");
if (al92?.receta !== "plan_cuotas" || al92.carro !== "92") {
  fail += 1;
  console.log(`FAIL carro 92 → ${JSON.stringify(al92)}`);
} else {
  ok += 1;
  console.log("ok  cuotas del 92");
}

const dondeCuotas = pantallasDeUso("¿Sabes dónde ver cuántas cuotas le faltan a un cliente?");
if (dondeCuotas[0]?.href !== "/cartera/clientes") {
  fail += 1;
  console.log(`FAIL pantallas de uso cuotas → ${dondeCuotas.map((p) => p.href).join(",") || "ninguna"}`);
} else {
  ok += 1;
  console.log("ok  dónde ver cuotas → Clientes");
}

console.log("");
console.log(`${ok}/${CASOS_EVAL.length + debe.length + elecciones.length + 4} router ok · ${fail} fallos`);
console.log("Tools/tono: revisar a mano con el campo 'espera' de cada caso en lib/asistente/eval-casos.ts");

if (fail > 0) process.exit(1);
