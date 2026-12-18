// Días hábiles que ya cerraron, para la pestaña META MENSUAL.
// Misma regla que el tablero de cobranza: si el corte es hoy, el día
// todavía no terminó y no entra. Un corte de un día ya cerrado sí cuenta.

import { diasHabilesEnRango, finMes, sumarDias } from "../fecha";

export function diasLaboradosMeta(mesIni: string, hasta: string, hoy: string): number {
  const corte = hasta >= hoy ? sumarDias(hoy, -1) : hasta;
  if (corte < mesIni) return 0;
  const topeMes = finMes(mesIni);
  return diasHabilesEnRango(mesIni, corte > topeMes ? topeMes : corte);
}
