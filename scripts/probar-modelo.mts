// El Flash retirado no puede seguir siendo el modelo que llama producción.
//   npm run probar:modelo

import {
  MODELO_ASISTENTE,
  MODELO_COMERCIAL,
  MODELO_COMERCIAL_FALLBACK,
  MODELO_FLASH,
  MODELO_HAIKU,
  modeloDisponible,
  modeloSinSonnet,
  opcionesModelo,
  temperaturaModelo,
} from "@/lib/ai/provider";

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
check("Sonnet 5.5 pasa a Haiku 5.5", modeloSinSonnet("anthropic/claude-sonnet-5.5"), MODELO_HAIKU);
check("Haiku 5.5 no se cambia", modeloSinSonnet("anthropic/claude-haiku-5.5"), MODELO_HAIKU);
check("Lucía no usa Sonnet", MODELO_COMERCIAL.includes("sonnet"), false);
check("el asistente no usa Sonnet", MODELO_ASISTENTE.includes("sonnet"), false);
check("el respaldo de Lucía es Flash", MODELO_COMERCIAL_FALLBACK, MODELO_FLASH);
check("Haiku 5.5 no manda temperatura", temperaturaModelo(MODELO_HAIKU, 0.4), {});
check("Flash sí manda temperatura", temperaturaModelo(MODELO_FLASH, 0.2), { temperature: 0.2 });
check(
  "Haiku 5.5 apaga el razonamiento y cachea el prompt",
  opcionesModelo(MODELO_HAIKU),
  {
    openrouter: {
      reasoning: { effort: "none", exclude: true },
      cache_control: { type: "ephemeral", ttl: "1h" },
    },
  },
);

if (fallos > 0) {
  console.error(`\n${fallos} fallo(s)`);
  process.exit(1);
}
console.log("\nTodo en verde");
