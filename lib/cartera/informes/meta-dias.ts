// Días hábiles de la pestaña META MENSUAL.
// Misma regla que el tablero: el día de hoy cuenta, porque el recaudo de hoy
// ya entra en el acumulado. Un corte de un día ya cerrado cuenta hasta ese día.

import { diasHabilesEnRango, finMes } from "../fecha";

export function diasLaboradosMeta(mesIni: string, hasta: string, hoy: string): number {
  const corte = hasta >= hoy ? hoy : hasta;
  if (corte < mesIni) return 0;
  const topeMes = finMes(mesIni);
  return diasHabilesEnRango(mesIni, corte > topeMes ? topeMes : corte);
}
