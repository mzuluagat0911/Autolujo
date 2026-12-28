type MensajeTurno = { direccion: "in" | "out"; texto: string; creado?: string; id?: string | null };

const PREFIJO = "atendido:";

/** Marca que queda al soltar el turno: hasta qué mensaje del cliente ya contestó Lucía. */
export function marcaAtendida(creado: string | null | undefined): string | null {
  return creado ? `${PREFIJO}${creado}` : null;
}

export function atendidoHasta(marca: string | null | undefined): string | null {
  return marca?.startsWith(PREFIJO) ? marca.slice(PREFIJO.length) || null : null;
}

export function ultimaEntrada(historial: MensajeTurno[]): string | null {
  for (let i = historial.length - 1; i >= 0; i--) {
    if (historial[i].direccion === "in") return historial[i].creado ?? null;
  }
  return null;
}

function posterior(a: string, b: string): boolean {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (ta !== tb) return ta > tb;
  // Postgres guarda microsegundos; Date solo llega a milisegundos.
  const micro = (s: string) => (s.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0");
  return micro(a) > micro(b);
}

/** Este mensaje ya entró en la respuesta que mandó el turno anterior. */
export function entradaYaAtendida(historial: MensajeTurno[], id: string, hasta: string | null): boolean {
  if (!hasta) return false;
  const propio = historial.find((m) => m.direccion === "in" && m.id === id);
  if (!propio?.creado) return false;
  return !posterior(propio.creado, hasta);
}

/**
 * Si Lucía contestó mientras llegaba este mensaje, el historial termina en una salida.
 * Se mueve lo que el cliente dijo después de lo ya atendido al final para que el modelo lo responda.
 */
export function historialConEntradaAlFinal<T extends MensajeTurno>(historial: T[], id: string, hasta: string | null): T[] {
  if (historial.at(-1)?.direccion !== "out") return historial;
  const propio = historial.findIndex((m) => m.direccion === "in" && m.id === id);
  if (propio < 0) return historial;
  let desde = propio;
  if (hasta) {
    while (desde > 0) {
      const previo = historial[desde - 1];
      if (previo.direccion !== "in" || !previo.creado || !posterior(previo.creado, hasta)) break;
      desde--;
    }
  }
  const resto = historial.slice(desde);
  return [
    ...historial.slice(0, desde),
    ...resto.filter((m) => m.direccion === "out"),
    ...resto.filter((m) => m.direccion === "in"),
  ];
}
