"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { EmptyState, FiltersBar, StatusChip } from "@/components/kit";
import type { ClaseHecho, HechoMantenimiento, PeriodoHechos } from "@/lib/operaciones/hechos-mantenimiento";

const ETIQUETA: Record<ClaseHecho, string> = {
  full: "FULL",
  kit: "Kit",
  atf: "ATF",
  revision: "Revisión",
  alistamiento: "Alistamiento",
  otro: "Otro",
};

const TONO: Record<ClaseHecho, "good" | "azul" | "warn" | "neutral" | "purpura"> = {
  full: "good",
  kit: "azul",
  atf: "warn",
  revision: "neutral",
  alistamiento: "purpura",
  otro: "neutral",
};

function fechaGrupo(f: string): string {
  const [y, m, d] = f.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("es-PA", {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function rangoTexto(desde: string, hasta: string): string {
  const corta = (f: string) => {
    const [y, m, d] = f.split("-");
    return y && m && d ? `${d}/${m}` : f;
  };
  return desde === hasta ? corta(desde) : `${corta(desde)} – ${corta(hasta)}`;
}

export function HechosMantenimiento({
  filas,
  periodo,
  fecha,
  desde,
  hasta,
}: {
  filas: HechoMantenimiento[];
  periodo: PeriodoHechos;
  fecha: string;
  desde: string;
  hasta: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [clase, setClase] = useState<"todas" | ClaseHecho>("todas");

  function ir(nextPeriodo: PeriodoHechos, nextFecha: string) {
    const sp = new URLSearchParams();
    sp.set("periodo", nextPeriodo);
    sp.set("fecha", nextFecha);
    router.replace(`/operaciones?${sp.toString()}`, { scroll: false });
  }

  const contadores = useMemo(() => {
    const c = { todas: filas.length, full: 0, kit: 0, atf: 0, revision: 0, alistamiento: 0, otro: 0 };
    for (const f of filas) c[f.clase] += 1;
    return c;
  }, [filas]);

  const visibles = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return filas.filter((f) => {
      if (clase !== "todas" && f.clase !== clase) return false;
      if (!needle) return true;
      return `${f.carro} ${f.titulo} ${f.resumen} ${f.lugar ?? ""}`.toLowerCase().includes(needle);
    });
  }, [filas, q, clase]);

  const grupos = useMemo(() => {
    const map = new Map<string, HechoMantenimiento[]>();
    for (const f of visibles) {
      const lista = map.get(f.fecha) ?? [];
      lista.push(f);
      map.set(f.fecha, lista);
    }
    return [...map.entries()];
  }, [visibles]);

  return (
    <div className="space-y-4">
      <FiltersBar
        search={{ value: q, onChange: setQ }}
        searchPlaceholder="Buscar carro…"
        chipGroups={[
          {
            chips: [
              { id: "dia", label: "Día" },
              { id: "semana", label: "Semana" },
              { id: "mes", label: "Mes" },
            ],
            active: periodo,
            onChip: (id) => ir(id as PeriodoHechos, fecha),
          },
          {
            chips: [
              { id: "todas", label: "Todos", count: contadores.todas },
              { id: "full", label: "FULL", count: contadores.full },
              { id: "kit", label: "Kit", count: contadores.kit },
              { id: "atf", label: "ATF", count: contadores.atf },
              { id: "revision", label: "Revisión", count: contadores.revision },
              { id: "alistamiento", label: "Alistamiento", count: contadores.alistamiento },
              ...(contadores.otro > 0
                ? [{ id: "otro", label: "Otro", count: contadores.otro }]
                : []),
            ],
            active: clase,
            onChip: (id) => setClase(id as "todas" | ClaseHecho),
          },
        ]}
        actions={
          <label className="flex items-center gap-2 text-sm text-muted">
            <span className="sr-only">Fecha</span>
            <input
              type="date"
              value={fecha}
              onChange={(e) => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) ir(periodo, e.target.value);
              }}
              className="rounded-lg bg-surface px-3 py-1.5 text-sm text-ink ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            />
            <span className="tabular-nums">{rangoTexto(desde, hasta)}</span>
          </label>
        }
      />

      {grupos.length === 0 ? (
        <EmptyState
          title="Nada en este periodo"
          hint="No hay mantenimientos, revisiones ni alistamientos en estas fechas."
        />
      ) : (
        <div className="space-y-6">
          {grupos.map(([dia, items]) => (
            <section key={dia}>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <h3 className="text-sm font-semibold capitalize text-ink">{fechaGrupo(dia)}</h3>
                <p className="text-xs tabular-nums text-muted">
                  {items.length} {items.length === 1 ? "hecho" : "hechos"}
                </p>
              </div>
              <div className="overflow-hidden rounded-xl ring-1 ring-line">
                <ul className="divide-y divide-line">
                  {items.map((f) => (
                    <li key={f.id} className="bg-surface px-4 py-3 hover:bg-surface-2">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/operaciones/hoja-vida/${f.vehiculoId}`}
                              className="font-semibold tabular-nums text-ink underline-offset-2 hover:underline"
                            >
                              {f.carro}
                            </Link>
                            <StatusChip tone={TONO[f.clase]}>{ETIQUETA[f.clase]}</StatusChip>
                            {f.km != null && (
                              <span className="text-xs tabular-nums text-muted">
                                {f.km.toLocaleString("es-PA")} km
                              </span>
                            )}
                            {f.lugar && <span className="text-xs text-muted">{f.lugar}</span>}
                          </div>
                          {f.resumen && (
                            <p className="mt-1 line-clamp-2 text-sm text-muted">{f.resumen}</p>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
