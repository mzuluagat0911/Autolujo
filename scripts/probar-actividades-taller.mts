import {
  actividadDeTipoCita,
  actividadesDeFormData,
  etiquetasActividades,
  leerActividades,
  tipoRegistroDeVisita,
  visitaPideFotos,
  visitaPideKit,
  visitaPideKm,
} from "../lib/operaciones/actividades-taller.ts";

let fallos = 0;

function ok(nombre: string, cond: boolean) {
  if (cond) {
    console.log(`ok  ${nombre}`);
    return;
  }
  fallos++;
  console.error(`mal ${nombre}`);
}

ok("mantenimiento de la cita", actividadDeTipoCita("mantenimiento_6000") === "mantenimiento");
ok("revisión de la cita", actividadDeTipoCita("revision_mensual") === "revision");
ok("kit de la cita", actividadDeTipoCita("kit_tiempos") === "kit");
ok("ATF de la cita", actividadDeTipoCita("atf") === "atf");
ok("mecánica cae en otros", actividadDeTipoCita("mecanica") === "otro");

ok(
  "lee varias y saca repetidas e inválidas",
  leerActividades(["mantenimiento", "revision", "mantenimiento", "nada", "kit"]).join(",") ===
    "mantenimiento,revision,kit",
);

const fd = new FormData();
fd.append("actividades", "mantenimiento");
fd.append("actividades", "revision");
fd.append("actividades", "cambio_aceite");
ok(
  "formulario junta las marcadas",
  actividadesDeFormData(fd).join(",") === "mantenimiento,revision,cambio_aceite",
);

ok(
  "etiquetas de la visita",
  etiquetasActividades(["mantenimiento", "revision"]) === "Mantenimiento · Revisión",
);

ok(
  "si se hizo el tipo de la cita, el registro queda con ese tipo",
  tipoRegistroDeVisita("revision_mensual", ["mantenimiento", "revision"]) === "revision_mensual",
);
ok(
  "si no se hizo el tipo de la cita, queda la primera marcada",
  tipoRegistroDeVisita("revision_mensual", ["kit", "chapisteria"]) === "kit_tiempos",
);

ok("FULL o kit piden km", visitaPideKm(["mantenimiento"]) && visitaPideKm(["kit"]));
ok("solo revisión no pide km", !visitaPideKm(["revision", "cambio_aceite"]));
ok("solo FULL no pide fotos", !visitaPideFotos(["mantenimiento"]));
ok("revisión pide fotos", visitaPideFotos(["mantenimiento", "revision"]));
ok("kit pide fotos", visitaPideFotos(["kit"]));
ok("aceite ATF pide fotos", visitaPideFotos(["atf"]));
ok("kit pide datos de kit", visitaPideKit(["kit", "revision"]));

if (fallos) {
  console.error(`\n${fallos} fallo${fallos === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log("\nactividades de taller: todo bien");
