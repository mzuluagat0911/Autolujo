// El Flash retirado no puede seguir siendo el modelo que llama producción.
//   npm run probar:modelo

import { MODELO_FLASH, modeloDisponible } from "@/lib/ai/provider";

let fallos = 0;
function check(nombre: string, obtenido: unknown, esperado: unknown) {
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!ok) fallos++;
  console.log(`${ok ? "✅" : "❌"} ${nombre}`);
  if (!ok) console.log(`     esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(obtenido)}`);
}

check(
  "el Flash retirado pasa al reemplazo vivo",
  modeloDisponible("google/gemini-2.5-flash"),
  MODELO_FLASH,
);
check(
  "un modelo que sigue vivo no se cambia",
  modeloDisponible("anthropic/claude-haiku-4.5"),
  "anthropic/claude-haiku-4.5",
);
check("el reemplazo es el Flash completo que lee comprobantes", MODELO_FLASH, "google/gemini-3.8-flash");

if (fallos > 0) {
  console.error(`\n${fallos} fallo(s)`);
  process.exit(1);
}
console.log("\nTodo en verde");
