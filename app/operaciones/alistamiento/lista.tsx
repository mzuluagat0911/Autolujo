"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { EmptyState, FiltersBar, StatusChip } from "@/components/kit";
import { etiquetaConcepto } from "@/lib/operaciones/alistamiento-formato";
import type { FilaAlistamiento } from "@/lib/operaciones/alistamiento";

function fecha(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

/** "AL 82", "AL82" y "82" encuentran "AL · 82". */
function coincideCarro(carro: string, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const plano = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return carro.toLowerCase().includes(needle) || plano(carro).includes(plano(needle));
}

export function ListaAlistamientos({
  filas,
  qInicial,
  hayFiltros,
}: {
  filas: FilaAlistamiento[];
  qInicial: string;
  hayFiltros: boolean;
}) {
  const [q, setQ] = useState(qInicial);
  const visibles = useMemo(() => filas.filter((f) => coincideCarro(f.carro, q)), [filas, q]);

  return (
    <div className="mt-6 space-y-4">
      <FiltersBar
        search={{ value: q, onChange: setQ }}
        searchPlaceholder="Buscar carro…"
        actions={
          <p className="text-sm text-muted">
            <span className="font-medium tabular-nums text-ink">{visibles.length}</span>
            {q.trim() ? ` de ${filas.length}` : ""}{" "}
            {visibles.length === 1 ? "formato" : "formatos"}
          </p>
        }
      />

      {visibles.length === 0 ? (
        <EmptyState
          title={filas.length === 0 && !hayFiltros ? "Todavía no hay formatos" : "Ningún formato coincide"}
          hint={
            filas.length === 0 && !hayFiltros
              ? "El primero se llena cuando llega un carro, antes de pasarlo a mecánica."
              : "Probá otro carro, tipo o fecha."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-line">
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
              {visibles.map((f) => (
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
    </div>
  );
}
