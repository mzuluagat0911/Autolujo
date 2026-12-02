// Km desde el último servicio, con la misma cuenta del informe de Claudia:
// odómetro del tablero hoy − odómetro del tablero en el servicio.
// El tablero es una foto. Desde esa fecha, se suma lo que avanzó el odómetro
// del GPS, si el aparato no se reinició. Si no hay tablero, el tramo del GPS
// entre el día del servicio y hoy.

const TOPE_DIA = 2000;
const DIAS_ANCLA = 7;

export type LecturaOdo = { fecha: string; odometro: number };

export type KmDesdeServicio = { km: number; fuente: "gps" | "tablero" };

function diasEntre(desde: string, hasta: string): number {
  const a = new Date(`${desde}T00:00:00Z`).getTime();
  const b = new Date(`${hasta}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

function ordenadas(lecturas: LecturaOdo[]): LecturaOdo[] {
  return lecturas
    .filter((l) => l.fecha && Number.isFinite(l.odometro) && l.odometro > 0)
    .slice()
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
}

function deltaCreible(desde: LecturaOdo, hasta: LecturaOdo): number | null {
  if (hasta.fecha < desde.fecha) return null;
  const dias = diasEntre(desde.fecha, hasta.fecha);
  const delta = Math.round(hasta.odometro - desde.odometro);
  if (delta < 0) return null;
  if (delta > TOPE_DIA * Math.max(dias, 1)) return null;
  return delta;
}

/** Cuánto avanzó el GPS desde la foto del tablero. 0 si el aparato se reinició o no hay lectura. */
export function avanceGpsDesde(lecturas: LecturaOdo[], fechaFoto: string): number {
  const lista = ordenadas(lecturas);
  if (lista.length === 0) return 0;
  const ultima = lista[lista.length - 1];
  const delDia = lista.find((l) => l.fecha === fechaFoto);
  const cercanas = lista.filter((l) => Math.abs(diasEntre(fechaFoto, l.fecha)) <= 2);
  const base =
    delDia ??
    cercanas.sort((a, b) => Math.abs(diasEntre(fechaFoto, a.fecha)) - Math.abs(diasEntre(fechaFoto, b.fecha)))[0] ??
    null;
  if (!base || ultima.fecha <= base.fecha) return 0;
  return deltaCreible(base, ultima) ?? 0;
}

function tramoGps(lecturas: LecturaOdo[], fechaServicio: string): number | null {
  const lista = ordenadas(lecturas);
  if (lista.length === 0) return null;
  const ancla = lista.find((l) => l.fecha >= fechaServicio && diasEntre(fechaServicio, l.fecha) <= DIAS_ANCLA);
  if (!ancla) return null;
  const ultima = lista[lista.length - 1];
  return deltaCreible(ancla, ultima);
}

export function kmDesdeServicio(opts: {
  fechaServicio: string;
  kmTablero: number | null;
  kmEnServicio: number | null;
  lecturas: LecturaOdo[];
  fechaTablero: string | null;
}): KmDesdeServicio | null {
  const tablero =
    opts.kmTablero != null && opts.kmEnServicio != null && Number.isFinite(opts.kmTablero) && Number.isFinite(opts.kmEnServicio)
      ? Math.round(opts.kmTablero - opts.kmEnServicio)
      : null;
  const tableroOk = tablero != null && tablero >= 0 && tablero <= 80_000;
  if (tableroOk) {
    const extra =
      opts.fechaTablero && opts.fechaTablero >= opts.fechaServicio
        ? avanceGpsDesde(opts.lecturas, opts.fechaTablero)
        : 0;
    return { km: tablero + extra, fuente: extra > 0 ? "gps" : "tablero" };
  }
  const gps = tramoGps(opts.lecturas, opts.fechaServicio);
  if (gps != null) return { km: gps, fuente: "gps" };
  return null;
}

export type EstadoMarca = { marcaKm: number; faltan: number; estado: "vencido" | "pronto" | "ok" };

/** Marca del informe (la que escribe Claudia). Si ya se pasó por más de 5.000, vuelve a la escala fija. */
export function evaluarMarcaInforme(
  km: number,
  marca: number,
  aviso = 5_000,
  holgura = 5_000,
): EstadoMarca | "usar_escala" {
  const faltan = Math.round(marca - km);
  if (km >= marca && km <= marca + holgura) return { marcaKm: marca, faltan, estado: "vencido" };
  if (faltan >= 0 && faltan <= aviso) return { marcaKm: marca, faltan, estado: "pronto" };
  if (faltan < -holgura) return "usar_escala";
  return { marcaKm: marca, faltan, estado: "ok" };
}
