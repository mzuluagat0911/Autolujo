import { readFileSync } from "node:fs";
import {
  conceptosDe,
  etiquetasConceptos,
  leerConceptos,
  novedadesDe,
  parseAlistamiento,
  pideChecklist,
  resumenAlistamiento,
  textoAlistamiento,
  tituloMovimiento,
  type Alistamiento,
} from "../lib/operaciones/alistamiento-formato.ts";

let fallos = 0;

function ok(nombre: string, cond: boolean) {
  if (cond) {
    console.log(`ok  ${nombre}`);
    return;
  }
  fallos++;
  console.error(`mal ${nombre}`);
}

const viejo = parseAlistamiento(
  JSON.stringify({
    v: 1,
    concepto: "revision",
    conductor: "Ana",
    encargado: "Néstor",
    transmision: "manual",
    aseo: 8,
    multaAseo: false,
    observacion: "",
    items: [{ id: "aceite", ok: true, nota: "" }],
    fotos: [],
  }),
);
ok("formato viejo sigue leyéndose", !!viejo && conceptosDe(viejo).join(",") === "revision");

ok(
  "lee varios conceptos y saca repetidos",
  leerConceptos(["otros", "mecanica", "otros", "nada"]).join(",") === "otros,mecanica",
);

const ficha: Alistamiento = {
  v: 1,
  concepto: "otros",
  conceptos: ["otros", "mecanica"],
  conductor: "",
  encargado: "Néstor",
  transmision: "automatico",
  aseo: 9,
  multaAseo: false,
  observacion: "",
  diagnostico: "Recalentamiento del motor",
  detalleOtros: "Cambio de abanico",
  items: [{ id: "aceite", ok: true, nota: "" }],
  fotos: [],
};

ok("etiquetas de las dos novedades", etiquetasConceptos(ficha) === "Otros · Mecánica");
ok("las dos novedades quedan en el texto", novedadesDe(ficha).length === 2);
ok("mecánica y otros no piden el checklist", !pideChecklist(["otros", "mecanica"]));
ok("revisión sí pide el checklist", pideChecklist(["revision", "mecanica"]));
ok(
  "revisión y mantenimiento del mismo ingreso se leen juntos",
  conceptosDe({ concepto: "revision", conceptos: ["revision", "mantenimiento"] }).join(",") ===
    "revision,mantenimiento",
);
ok("título de hoja de vida", tituloMovimiento(ficha) === "Movimiento diario · Otros · Mecánica");
ok("resumen nombra las dos", resumenAlistamiento(ficha).includes("Otros · Mecánica"));
ok(
  "hoja de vida trae abanico y recalentamiento",
  textoAlistamiento(ficha).includes("Cambio de abanico") &&
    textoAlistamiento(ficha).includes("Recalentamiento del motor"),
);

const formMovimiento = readFileSync(new URL("../app/operaciones/alistamiento/form.tsx", import.meta.url), "utf8");
const accionesMovimiento = readFileSync(new URL("../app/operaciones/alistamiento/actions.ts", import.meta.url), "utf8");
ok(
  "guardar no exige las fotos base",
  !formMovimiento.includes("Falta la foto de") && !accionesMovimiento.includes("Falta la foto de"),
);
ok(
  "al editar solo se guardan las fotos que sí tienen archivo",
  accionesMovimiento.includes("fotosBase.filter((f) => f.path)"),
);

if (fallos) {
  console.error(`\n${fallos} fallo${fallos === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log("\nmovimiento diario: todo bien");
