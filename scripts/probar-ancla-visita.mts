// Ancla del carro y cita doble. Sin red.
//   npm run probar:ancla-visita

import {
  anclaAvanza,
  tiposCitaDeConcepto,
  visitaCierraCitas,
} from "../lib/operaciones/ancla-visita.ts";

let fallos = 0;
function ok(nombre: string, cond: boolean) {
  if (cond) {
    console.log(`ok  ${nombre}`);
    return;
  }
  fallos++;
  console.error(`mal ${nombre}`);
}

ok("revisión cierra la cita de revisión", tiposCitaDeConcepto("revision").join(",") === "revision_mensual");
ok("mantenimiento cierra la cita FULL", tiposCitaDeConcepto("mantenimiento").join(",") === "mantenimiento_6000");
ok("entrega no cierra una cita de taller", tiposCitaDeConcepto("entrega").length === 0);
ok("el ancla avanza si no había fecha", anclaAvanza("2026-12-20", null));
ok("el ancla avanza con una visita más nueva", anclaAvanza("2026-12-20", "2026-11-20"));
ok("una visita vieja no pisa la última", !anclaAvanza("2026-11-01", "2026-12-10"));
ok("la visita de hoy cierra la cita", visitaCierraCitas("2026-12-20", "2026-12-20"));
ok("la visita de anteayer todavía cierra", visitaCierraCitas("2026-12-17", "2026-12-20"));
ok("un formato de la semana pasada no cierra la cita de ahora", !visitaCierraCitas("2026-12-10", "2026-12-20"));

if (fallos) {
  console.error(`\n${fallos} fallo${fallos === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log("\nancla visita: todo bien");
