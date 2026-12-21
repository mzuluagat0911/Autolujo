// Movimiento diario de vehículos. Antes se llamaba revisión y alistamiento.
// Un ingreso puede traer varias novedades: revisión, mantenimiento, entrega,
// mecánica u otros. Cada punto del formato va en OK o con la novedad escrita.

export const CONCEPTOS_ALISTAMIENTO = [
  { id: "revision", label: "Revisión" },
  { id: "mantenimiento", label: "Mantenimiento" },
  { id: "entrega", label: "Entrega" },
  { id: "mecanica", label: "Mecánica" },
  { id: "otros", label: "Otros" },
] as const;

export type ConceptoAlistamiento = (typeof CONCEPTOS_ALISTAMIENTO)[number]["id"];

export const ITEMS_ALISTAMIENTO = [
  { id: "aceite", label: "Aceite (nivel, fugas)", grupo: "Mecánica" },
  { id: "coolant", label: "Coolant, mangueras y líquido de frenos", grupo: "Mecánica" },
  { id: "radiador", label: "Radiador", grupo: "Mecánica" },
  { id: "herramienta", label: "Herramienta", grupo: "Mecánica" },
  { id: "llanta", label: "Llanta de repuesto", grupo: "Mecánica" },
  { id: "llave", label: "Llave original o copia", grupo: "Mecánica" },
  { id: "cubre_polvos", label: "Cubrepolvos", grupo: "Mecánica" },
  { id: "copa", label: "Copa de llantas", grupo: "Carrocería" },
  { id: "marco", label: "Marco de radiador", grupo: "Carrocería" },
  { id: "pechera", label: "Pechera", grupo: "Carrocería" },
  { id: "tapa_motor", label: "Tapa de motor", grupo: "Carrocería" },
  { id: "vidrio_frontal", label: "Vidrio frontal", grupo: "Carrocería" },
  { id: "defensa_del", label: "Defensa delantera", grupo: "Carrocería" },
  { id: "gf_del_der", label: "Guardafango delantero derecho", grupo: "Carrocería" },
  { id: "lampara_del_der", label: "Lámpara delantera derecha", grupo: "Carrocería" },
  { id: "puerta_del_der", label: "Puerta delantera derecha", grupo: "Carrocería" },
  { id: "puerta_tra_der", label: "Puerta trasera derecha", grupo: "Carrocería" },
  { id: "estribo_der", label: "Estribo inferior derecho", grupo: "Carrocería" },
  { id: "gf_tra_der", label: "Guardafango trasero derecho", grupo: "Carrocería" },
  { id: "defensa_tra", label: "Defensa trasera", grupo: "Carrocería" },
  { id: "cover", label: "Cover plástico inferior de la defensa trasera", grupo: "Carrocería" },
  { id: "lampara_tra_der", label: "Lámpara trasera derecha", grupo: "Carrocería" },
  { id: "maletero", label: "Tapa de maletero", grupo: "Carrocería" },
  { id: "parabrisas_tra", label: "Parabrisas trasero", grupo: "Carrocería" },
  { id: "lampara_tra_izq", label: "Lámpara trasera izquierda", grupo: "Carrocería" },
  { id: "gf_tra_izq", label: "Guardafango trasero izquierdo", grupo: "Carrocería" },
  { id: "puerta_tra_izq", label: "Puerta trasera izquierda", grupo: "Carrocería" },
  { id: "puerta_del_izq", label: "Puerta delantera izquierda", grupo: "Carrocería" },
  { id: "estribo_izq", label: "Estribo inferior izquierdo", grupo: "Carrocería" },
  { id: "gf_del_izq", label: "Guardafango delantero izquierdo", grupo: "Carrocería" },
  { id: "lampara_del_izq", label: "Lámpara delantera izquierda", grupo: "Carrocería" },
  { id: "retrovisores", label: "Retrovisores (2)", grupo: "Carrocería" },
  { id: "vidrios", label: "Vidrios de ventanas (4)", grupo: "Carrocería" },
] as const;

export const FOTOS_ALISTAMIENTO = [
  { id: "km", label: "Kilometraje y pantalla" },
  { id: "liquidos", label: "Batería y líquidos" },
  { id: "carroceria", label: "Carrocería completa" },
  { id: "maletero", label: "Maletero" },
] as const;

export type ItemAlistamiento = {
  id: string;
  ok: boolean;
  nota: string;
};

export type FotoAlistamiento = {
  etiqueta: string;
  path: string;
};

export type Alistamiento = {
  v: 1;
  intentoId?: string;
  concepto: ConceptoAlistamiento;
  /** Todas las novedades de ese ingreso. Los formatos viejos traen solo `concepto`. */
  conceptos?: ConceptoAlistamiento[];
  conductor: string;
  encargado: string;
  transmision: "manual" | "automatico" | "";
  aseo: number;
  multaAseo: boolean;
  observacion: string;
  diagnostico?: string;
  detalleOtros?: string;
  items: ItemAlistamiento[];
  fotos: FotoAlistamiento[];
};

export function etiquetaConcepto(id: string): string {
  return CONCEPTOS_ALISTAMIENTO.find((c) => c.id === id)?.label ?? id;
}

export function conceptoValido(v: string): v is ConceptoAlistamiento {
  return CONCEPTOS_ALISTAMIENTO.some((c) => c.id === v);
}

export function leerConceptos(raw: unknown, fallback?: string | null): ConceptoAlistamiento[] {
  const lista = Array.isArray(raw) ? raw : [];
  const out: ConceptoAlistamiento[] = [];
  for (const item of lista) {
    const id = String(item ?? "").trim();
    if (!conceptoValido(id) || out.includes(id)) continue;
    out.push(id);
  }
  if (out.length === 0 && fallback && conceptoValido(fallback)) out.push(fallback);
  return out;
}

export function conceptosDe(a: Pick<Alistamiento, "concepto" | "conceptos">): ConceptoAlistamiento[] {
  return leerConceptos(a.conceptos, a.concepto);
}

export function etiquetasConceptos(a: Pick<Alistamiento, "concepto" | "conceptos">): string {
  return conceptosDe(a).map(etiquetaConcepto).join(" · ");
}

export function pideChecklist(conceptos: readonly ConceptoAlistamiento[]): boolean {
  return conceptos.some((c) => c === "revision" || c === "mantenimiento" || c === "entrega");
}

/** Un sticker o una nota suelta: no hay visita que exija transmisión, encargado ni km. */
export function soloOtros(conceptos: readonly ConceptoAlistamiento[]): boolean {
  return conceptos.length === 1 && conceptos[0] === "otros";
}

export function etiquetaTransmision(v: string): string {
  if (v === "manual") return "Manual";
  if (v === "automatico") return "Automática";
  return "";
}

export function parseAlistamiento(detalle: string | null): Alistamiento | null {
  if (!detalle) return null;
  try {
    const raw = JSON.parse(detalle) as Alistamiento;
    if (raw?.v !== 1 || !raw.concepto || !Array.isArray(raw.items)) return null;
    const conceptos = leerConceptos(raw.conceptos, raw.concepto);
    if (conceptos.length === 0) return null;
    return { ...raw, concepto: conceptos[0]!, conceptos };
  } catch {
    return null;
  }
}

export function novedadesDe(a: Alistamiento): string[] {
  const deLista = a.items
    .filter((i) => !i.ok)
    .map((i) => {
      const label = ITEMS_ALISTAMIENTO.find((x) => x.id === i.id)?.label ?? i.id;
      return `${label}: ${i.nota || "novedad"}`;
    });
  const extra = [
    a.diagnostico?.trim() ? `Mecánica: ${a.diagnostico.trim()}` : "",
    a.detalleOtros?.trim() ? `Otros: ${a.detalleOtros.trim()}` : "",
  ].filter(Boolean);
  return [...deLista, ...extra];
}

/** Una línea para el panel. El id interno y las rutas de las fotos no salen. */
export function resumenAlistamiento(a: Alistamiento): string {
  const novedades = novedadesDe(a);
  const bits = [
    etiquetasConceptos(a),
    a.conductor.trim(),
    a.encargado.trim() ? `Encargado ${a.encargado.trim()}` : "",
    novedades.length === 0
      ? "Sin novedad"
      : `${novedades.length} ${novedades.length === 1 ? "novedad" : "novedades"}`,
  ].filter(Boolean);
  return bits.join(" · ").slice(0, 160);
}

/** Texto para la hoja de vida. Las fotos se ven en el formato, no como rutas. */
export function textoAlistamiento(a: Alistamiento): string {
  const novedades = novedadesDe(a);
  const lineas = [
    etiquetaTransmision(a.transmision)
      ? `${etiquetasConceptos(a)}. Transmisión ${a.transmision === "manual" ? "manual" : "automática"}.`
      : `${etiquetasConceptos(a)}.`,
    a.conductor ? `Conductor: ${a.conductor}` : "",
    a.encargado ? `Encargado: ${a.encargado}` : "",
    `Aseo ${a.aseo}/10${a.multaAseo ? ". Multa de $10 por aseo." : ""}`,
    novedades.length ? `Novedades:\n${novedades.map((n) => `· ${n}`).join("\n")}` : "Sin novedad en la carrocería ni en la mecánica.",
    a.observacion ? a.observacion : "",
  ];
  return lineas.filter(Boolean).join("\n");
}

export function tituloMovimiento(a: Alistamiento): string {
  return `Movimiento diario · ${etiquetasConceptos(a)}`;
}
