import Link from "next/link";
import { PageHeader, PageShell } from "@/components/kit";
import { finMes, hoyPanama, inicioMes, sumarDias } from "@/lib/cartera/fecha";
import { siglaEmpresa } from "@/lib/cartera/empresa";
import { TIPOS_EVENTO, type TipoEventoHv } from "@/lib/operaciones/hoja-vida";
import { createServerSupabase } from "@/lib/supabase/server";
import { buscarHistorialHojaVida } from "./actions";
import { HojaVidaLista, type FilaHojaVida } from "./lista";

export const dynamic = "force-dynamic";

/** Solo conteo + última fecha. El texto del historial se busca on-demand. */
async function listarFlota(): Promise<{ filas: FilaHojaVida[]; error: string | null }> {
  try {
    const sb = createServerSupabase();
    const { data: vehs, error } = await sb
      .from("vehiculos")
      .select("id, numero, placa, marca, modelo, anio, estado, empresa:empresas(codigo)")
      .order("numero");
    if (error) throw error;

    const flota = vehs ?? [];
    const ids = flota.map((v) => v.id);
    const conteo = new Map<string, { n: number; ultimo: string | null }>();

    if (ids.length > 0) {
      const pageSize = 1000;
      const primera = await sb
        .from("vehiculo_eventos")
        .select("vehiculo_id, fecha")
        .neq("origen", "seguros")
        .in("vehiculo_id", ids)
        .range(0, pageSize - 1);
      if (primera.error) {
        if (!/vehiculo_eventos|does not exist|schema cache/i.test(primera.error.message)) {
          throw primera.error;
        }
      } else {
        const aplicar = (batch: { vehiculo_id: string; fecha: string }[]) => {
          for (const e of batch) {
            const cur = conteo.get(e.vehiculo_id) ?? { n: 0, ultimo: null };
            cur.n += 1;
            if (!cur.ultimo || e.fecha > cur.ultimo) cur.ultimo = e.fecha;
            conteo.set(e.vehiculo_id, cur);
          }
        };
        const batch0 = (primera.data ?? []) as { vehiculo_id: string; fecha: string }[];
        aplicar(batch0);
        if (batch0.length >= pageSize) {
          const offsets = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000];
          const siguientes = await Promise.all(
            offsets.map((from) =>
              sb
                .from("vehiculo_eventos")
                .select("vehiculo_id, fecha")
                .neq("origen", "seguros")
                .in("vehiculo_id", ids)
                .range(from, from + pageSize - 1),
            ),
          );
          for (const pagina of siguientes) {
            if (pagina.error) throw pagina.error;
            const batch = (pagina.data ?? []) as { vehiculo_id: string; fecha: string }[];
            aplicar(batch);
            if (batch.length < pageSize) break;
          }
        }
      }
    }

    const filas: FilaHojaVida[] = (flota as unknown as {
      id: string;
      numero: string;
      placa: string | null;
      marca: string | null;
      modelo: string | null;
      anio: number | null;
      estado: string;
      empresa: { codigo: string } | null;
    }[])
      .map((v) => {
        const c = conteo.get(v.id);
        return {
          id: v.id,
          numero: v.numero,
          placa: v.placa,
          marca: v.marca,
          modelo: v.modelo,
          anio: v.anio,
          estado: v.estado,
          empresa: v.empresa,
          eventos: c?.n ?? 0,
          ultimo: c?.ultimo ?? null,
          historial: [],
        };
      })
      .sort((a, b) => {
        if (b.eventos > 0 !== a.eventos > 0) return b.eventos > 0 ? 1 : -1;
        return String(a.numero).localeCompare(String(b.numero), undefined, { numeric: true });
      });

    return { filas, error: null };
  } catch (e) {
    return {
      filas: [],
      error: e instanceof Error ? e.message : "Error",
    };
  }
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const EMPRESAS = ["KW", "GD", "AL"] as const;
const TIPOS = new Set<string>(TIPOS_EVENTO.map((t) => t.value));

type SearchParams = {
  empresa?: string;
  tipo?: string;
  q?: string;
  desde?: string;
  hasta?: string;
  periodo?: string;
  historial?: string;
};

function rangoSemana(hoy: string): { desde: string; hasta: string } {
  const dow = new Date(`${hoy}T12:00:00Z`).getUTCDay();
  const diffLunes = dow === 0 ? -6 : 1 - dow;
  const desde = sumarDias(hoy, diffLunes);
  return { desde, hasta: sumarDias(desde, 6) };
}

function enlace(base: SearchParams, cambios: Partial<SearchParams>): string {
  const p = new URLSearchParams();
  const merged = { ...base, ...cambios };
  for (const [k, v] of Object.entries(merged)) {
    if (v) p.set(k, v);
  }
  const s = p.toString();
  return s ? `/operaciones/hoja-vida?${s}` : "/operaciones/hoja-vida";
}

function chipClase(activo: boolean) {
  return `shrink-0 rounded-lg px-3 py-1.5 text-sm transition ${
    activo ? "bg-ink font-medium text-white" : "bg-paper text-muted ring-1 ring-line hover:text-ink"
  }`;
}

/** Carros que tienen al menos un evento del tipo y en las fechas pedidas. */
async function idsConEvento(opts: {
  tipo: string | null;
  desde: string | null;
  hasta: string | null;
}): Promise<Set<string>> {
  const sb = createServerSupabase();
  const ids = new Set<string>();
  for (let from = 0; from < 40000; from += 1000) {
    let q = sb.from("vehiculo_eventos").select("vehiculo_id").neq("origen", "seguros");
    if (opts.tipo) q = q.eq("tipo", opts.tipo);
    if (opts.desde) q = q.gte("fecha", opts.desde);
    if (opts.hasta) q = q.lte("fecha", opts.hasta);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw error;
    const batch = (data ?? []) as { vehiculo_id: string }[];
    for (const r of batch) ids.add(r.vehiculo_id);
    if (batch.length < 1000) break;
  }
  return ids;
}

export default async function HojaVidaIndexPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const hoy = hoyPanama();
  const empresa = EMPRESAS.includes(sp.empresa as (typeof EMPRESAS)[number])
    ? (sp.empresa as (typeof EMPRESAS)[number])
    : null;
  const tipo = TIPOS.has(sp.tipo ?? "") ? (sp.tipo as TipoEventoHv) : null;
  const q = (sp.q ?? "").trim();
  const historial = sp.historial === "con" || sp.historial === "sin" ? sp.historial : null;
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

  const cargado = await listarFlota();
  let error = cargado.error;
  let filas = cargado.filas;

  if (!error && (tipo || desde || hasta)) {
    try {
      const ids = await idsConEvento({ tipo, desde, hasta });
      filas = filas.filter((f) => ids.has(f.id));
    } catch (e) {
      error = e instanceof Error ? e.message : "No pude filtrar los eventos.";
      filas = [];
    }
  }

  if (empresa) filas = filas.filter((f) => siglaEmpresa(f.empresa?.codigo) === empresa);
  if (historial === "con") filas = filas.filter((f) => f.eventos > 0);
  if (historial === "sin") filas = filas.filter((f) => f.eventos <= 0);

  if (q) {
    const hits = q.length >= 2 ? await buscarHistorialHojaVida(q) : {};
    const needle = q.toLowerCase();
    filas = filas
      .filter((f) => {
        const blob = [f.numero, f.placa, f.marca, f.modelo, f.empresa?.codigo, siglaEmpresa(f.empresa?.codigo)]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return blob.includes(needle) || (hits[f.id]?.length ?? 0) > 0;
      })
      .map((f) => ({ ...f, historial: hits[f.id] ?? [] }));
  }

  const base: SearchParams = {
    empresa: empresa ?? undefined,
    tipo: tipo ?? undefined,
    q: q || undefined,
    periodo: periodo === "todas" ? undefined : periodo,
    desde: desdeRaw ?? undefined,
    hasta: hastaRaw ?? undefined,
    historial: historial ?? undefined,
  };
  const hayFiltros = Boolean(empresa || tipo || q || historial || periodo !== "todas" || desdeRaw || hastaRaw);
  const presetActivo = desdeRaw || hastaRaw ? "rango" : periodo;
  const conEventos = cargado.filas.filter((f) => f.eventos > 0).length;

  return (
    <PageShell>
      <PageHeader
        eyebrow="Operaciones"
        title="Hoja de vida"
        subtitle="Historial del carro, también el de los que ya salieron. Filtrá por empresa, tipo de evento o fecha, o buscá por carro y placa."
        action={
          <div className="hidden text-right sm:block">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
              Con historial
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{conEventos}</p>
          </div>
        }
      />

      <div className="mt-8 space-y-4 rounded-xl bg-surface p-4 ring-1 ring-line">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Empresa</span>
          <Link href={enlace(base, { empresa: undefined })} className={chipClase(!empresa)}>
            Todas
          </Link>
          {EMPRESAS.map((e) => (
            <Link key={e} href={enlace(base, { empresa: e })} className={chipClase(empresa === e)}>
              {e}
            </Link>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Tipo</span>
          <Link href={enlace(base, { tipo: undefined })} className={chipClase(!tipo)}>
            Todos
          </Link>
          {TIPOS_EVENTO.map((t) => (
            <Link key={t.value} href={enlace(base, { tipo: t.value })} className={chipClase(tipo === t.value)}>
              {t.label}
            </Link>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Fecha</span>
          <Link
            href={enlace(base, { periodo: undefined, desde: undefined, hasta: undefined })}
            className={chipClase(presetActivo === "todas")}
          >
            Todas
          </Link>
          <Link
            href={enlace(base, { periodo: "semana", desde: undefined, hasta: undefined })}
            className={chipClase(presetActivo === "semana")}
          >
            Esta semana
          </Link>
          <Link
            href={enlace(base, { periodo: "mes", desde: undefined, hasta: undefined })}
            className={chipClase(presetActivo === "mes")}
          >
            Este mes
          </Link>
          <Link href={enlace(base, { periodo: "rango" })} className={chipClase(presetActivo === "rango")}>
            Rango
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Historial</span>
          <Link href={enlace(base, { historial: undefined })} className={chipClase(!historial)}>
            Todos
          </Link>
          <Link href={enlace(base, { historial: "con" })} className={chipClase(historial === "con")}>
            Con eventos
          </Link>
          <Link href={enlace(base, { historial: "sin" })} className={chipClase(historial === "sin")}>
            Sin eventos
          </Link>
        </div>

        <form method="get" className="flex flex-wrap items-end gap-3">
          {empresa && <input type="hidden" name="empresa" value={empresa} />}
          {tipo && <input type="hidden" name="tipo" value={tipo} />}
          {historial && <input type="hidden" name="historial" value={historial} />}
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
              placeholder="Carro, placa o palabra del historial…"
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
              href="/operaciones/hoja-vida"
              className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
            >
              Limpiar
            </Link>
          )}
        </form>

        <p className="text-sm text-muted">
          <span className="font-medium tabular-nums text-ink">{filas.length}</span>{" "}
          {filas.length === 1 ? "carro" : "carros"}
          {hayFiltros ? " con estos filtros" : ""}
        </p>
      </div>

      <HojaVidaLista filas={filas} error={error} q={q} hayFiltros={hayFiltros} />
    </PageShell>
  );
}
