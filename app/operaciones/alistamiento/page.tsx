import Link from "next/link";
import { PageHeader, PageShell } from "@/components/kit";
import { finMes, hoyPanama, inicioMes, sumarDias } from "@/lib/cartera/fecha";
import { CONCEPTOS_ALISTAMIENTO, type ConceptoAlistamiento } from "@/lib/operaciones/alistamiento-formato";
import { listarAlistamientos } from "@/lib/operaciones/alistamiento";
import { ListaAlistamientos } from "./lista";

export const dynamic = "force-dynamic";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function rangoSemana(hoy: string): { desde: string; hasta: string } {
  const dow = new Date(`${hoy}T12:00:00Z`).getUTCDay(); // 0=dom..6=sáb
  const diffLunes = dow === 0 ? -6 : 1 - dow;
  const desde = sumarDias(hoy, diffLunes);
  return { desde, hasta: sumarDias(desde, 6) };
}

type SearchParams = {
  concepto?: string;
  q?: string;
  desde?: string;
  hasta?: string;
  periodo?: string;
};

function enlace(base: SearchParams, cambios: Partial<SearchParams>): string {
  const p = new URLSearchParams();
  const merged = { ...base, ...cambios };
  for (const [k, v] of Object.entries(merged)) {
    if (v) p.set(k, v);
  }
  const s = p.toString();
  return s ? `/operaciones/alistamiento?${s}` : "/operaciones/alistamiento";
}

function chipClase(activo: boolean) {
  return `shrink-0 rounded-lg px-3 py-1.5 text-sm transition ${
    activo ? "bg-ink font-medium text-white" : "bg-paper text-muted ring-1 ring-line hover:text-ink"
  }`;
}

export default async function AlistamientoPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const hoy = hoyPanama();

  const concepto = CONCEPTOS_ALISTAMIENTO.some((c) => c.id === sp.concepto)
    ? (sp.concepto as ConceptoAlistamiento)
    : null;
  const q = (sp.q ?? "").trim();

  // Fechas explícitas (Desde/Hasta) mandan; si no hay, aplica el preset del período.
  const desdeRaw = YMD.test(sp.desde ?? "") ? (sp.desde as string) : null;
  const hastaRaw = YMD.test(sp.hasta ?? "") ? (sp.hasta as string) : null;
  const periodo: "todas" | "semana" | "mes" | "rango" =
    sp.periodo === "semana" || sp.periodo === "mes" || sp.periodo === "rango" ? sp.periodo : "todas";

  let desde: string | null = null;
  let hasta: string | null = null;
  if (desdeRaw || hastaRaw) {
    desde = desdeRaw;
    hasta = hastaRaw;
  } else if (periodo === "semana") {
    ({ desde, hasta } = rangoSemana(hoy));
  } else if (periodo === "mes") {
    desde = inicioMes(hoy);
    hasta = finMes(hoy);
  }

  const filas = await listarAlistamientos({ desde, hasta, concepto });
  const base: SearchParams = {
    concepto: concepto ?? undefined,
    periodo: periodo === "todas" ? undefined : periodo,
    desde: desdeRaw ?? undefined,
    hasta: hastaRaw ?? undefined,
  };
  const hayFiltros = Boolean(concepto || periodo !== "todas" || desdeRaw || hastaRaw);
  const presetActivo = desdeRaw || hastaRaw ? "rango" : periodo;

  return (
    <PageShell>
      <PageHeader
        eyebrow="Operaciones"
        title="Movimiento diario de vehículos"
        subtitle="Novedades y actividades de los carros que entran. Cada registro queda en la hoja de vida."
        action={
          <Link
            href="/operaciones/alistamiento/nuevo"
            className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
          >
            Nuevo movimiento
          </Link>
        }
      />

      <div className="mt-8 space-y-4 rounded-xl bg-surface p-4 ring-1 ring-line">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Concepto</span>
          <Link href={enlace(base, { concepto: undefined })} className={chipClase(!concepto)}>
            Todos
          </Link>
          {CONCEPTOS_ALISTAMIENTO.map((c) => (
            <Link key={c.id} href={enlace(base, { concepto: c.id })} className={chipClase(concepto === c.id)}>
              {c.label}
            </Link>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Fecha</span>
          <Link href={enlace(base, { periodo: undefined, desde: undefined, hasta: undefined })} className={chipClase(presetActivo === "todas")}>
            Todas
          </Link>
          <Link href={enlace(base, { periodo: "semana", desde: undefined, hasta: undefined })} className={chipClase(presetActivo === "semana")}>
            Esta semana
          </Link>
          <Link href={enlace(base, { periodo: "mes", desde: undefined, hasta: undefined })} className={chipClase(presetActivo === "mes")}>
            Este mes
          </Link>
          <Link href={enlace(base, { periodo: "rango" })} className={chipClase(presetActivo === "rango")}>
            Rango
          </Link>
        </div>

        <form method="get" className="flex flex-wrap items-end gap-3">
          {concepto && <input type="hidden" name="concepto" value={concepto} />}
          <input type="hidden" name="periodo" value={periodo} />
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Desde</span>
            <input
              type="date"
              name="desde"
              defaultValue={desdeRaw ?? ""}
              className="rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Hasta</span>
            <input
              type="date"
              name="hasta"
              defaultValue={hastaRaw ?? ""}
              className="rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            />
          </label>
          <button
            type="submit"
            className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-black"
          >
            Aplicar
          </button>
          {hayFiltros && (
            <Link
              href="/operaciones/alistamiento"
              className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
            >
              Limpiar
            </Link>
          )}
        </form>

      </div>

      <ListaAlistamientos filas={filas} qInicial={q} hayFiltros={hayFiltros} />
    </PageShell>
  );
}
