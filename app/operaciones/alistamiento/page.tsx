import Link from "next/link";
import { EmptyState, PageHeader, PageShell, StatusChip } from "@/components/kit";
import { finMes, hoyPanama, inicioMes, sumarDias } from "@/lib/cartera/fecha";
import { CONCEPTOS_ALISTAMIENTO, etiquetaConcepto, type ConceptoAlistamiento } from "@/lib/operaciones/alistamiento-formato";
import { listarAlistamientos } from "@/lib/operaciones/alistamiento";

export const dynamic = "force-dynamic";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function fecha(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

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

  const filas = await listarAlistamientos({ desde, hasta, concepto, q });
  const base: SearchParams = {
    concepto: concepto ?? undefined,
    q: q || undefined,
    periodo: periodo === "todas" ? undefined : periodo,
    desde: desdeRaw ?? undefined,
    hasta: hastaRaw ?? undefined,
  };
  const hayFiltros = Boolean(concepto || q || periodo !== "todas" || desdeRaw || hastaRaw);
  const presetActivo = desdeRaw || hastaRaw ? "rango" : periodo;

  return (
    <PageShell>
      <PageHeader
        eyebrow="Operaciones"
        title="Revisión y alistamiento"
        subtitle="El formato de antes del mantenimiento. Queda en la hoja de vida del carro, con las fotos."
        action={
          <Link
            href="/operaciones/alistamiento/nuevo"
            className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
          >
            Nuevo formato
          </Link>
        }
      />

      <div className="mt-8 space-y-4 rounded-xl bg-surface p-4 ring-1 ring-line">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Tipo</span>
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
          <label className="flex min-w-[220px] flex-1 flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Buscar</span>
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Carro, encargado o conductor…"
              className="rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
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

        <p className="text-sm text-muted">
          <span className="font-medium tabular-nums text-ink">{filas.length}</span>{" "}
          {filas.length === 1 ? "formato" : "formatos"}
          {hayFiltros ? " con estos filtros" : ""}
        </p>
      </div>

      {filas.length === 0 ? (
        <div className="mt-8">
          {hayFiltros ? (
            <EmptyState title="Ningún formato coincide" hint="Probá otro tipo, fecha o búsqueda." />
          ) : (
            <EmptyState
              title="Todavía no hay formatos"
              hint="El primero se llena cuando llega un carro, antes de pasarlo a mecánica."
            />
          )}
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                <th className="px-4 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Carro</th>
                <th className="px-4 py-3 font-medium">Concepto</th>
                <th className="px-4 py-3 font-medium">Encargado</th>
                <th className="px-4 py-3 font-medium">Novedades</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-3 tabular-nums">{fecha(f.fecha)}</td>
                  <td className="px-4 py-3 font-medium tabular-nums">{f.carro}</td>
                  <td className="px-4 py-3">{etiquetaConcepto(f.concepto)}</td>
                  <td className="px-4 py-3 text-muted">{f.encargado}</td>
                  <td className="px-4 py-3">
                    {f.novedades > 0 ? (
                      <StatusChip tone="warn">{f.novedades}</StatusChip>
                    ) : (
                      <StatusChip tone="good">OK</StatusChip>
                    )}
                    {f.multaAseo && (
                      <span className="ml-2">
                        <StatusChip tone="crit">Aseo $10</StatusChip>
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/operaciones/alistamiento/${f.id}`} className="font-medium underline-offset-2 hover:underline">
                      Abrir
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PageShell>
  );
}
