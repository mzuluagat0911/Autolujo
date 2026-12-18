"use client";

import { useMemo, useState } from "react";
import { EmptyState, FiltersBar, StatusChip } from "@/components/kit";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import type { RevisionMensualItem } from "@/lib/operaciones/alertas";
import type { SedeTaller } from "@/lib/operaciones/sede-entrega";
import { BotonAgendarMant } from "./agendar-modal";

/** "AL 82", "AL82" y "82" encuentran "AL · 82". */
function coincideCarro(carro: string, cliente: string | null, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const plano = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const blob = `${carro} ${cliente ?? ""}`;
  return blob.toLowerCase().includes(needle) || plano(carro).includes(plano(needle));
}

export function RevisionMensualVista({
  items,
  fechaHoy,
  sedesPorVeh,
  citasPorVeh,
}: {
  items: RevisionMensualItem[];
  fechaHoy: string;
  sedesPorVeh: Record<string, SedeTaller>;
  citasPorVeh: Record<string, string>;
}) {
  const [q, setQ] = useState("");
  const visibles = useMemo(
    () =>
      items.filter((i) =>
        coincideCarro(etiquetaCarroUi(i.empresa, i.vehiculoNumero), i.cliente, q),
      ),
    [items, q],
  );

  if (items.length === 0) {
    return <EmptyState title="Nadie por citar" hint="Ningún carro está a 7 días o más de la revisión mensual." />;
  }

  return (
    <div className="space-y-3">
      <FiltersBar
        search={{ value: q, onChange: setQ }}
        searchPlaceholder="Buscar carro…"
        actions={
          <p className="text-sm text-muted">
            <span className="font-medium tabular-nums text-ink">{visibles.length}</span> de {items.length}
          </p>
        }
      />
      {visibles.length === 0 ? (
        <EmptyState title="Ningún carro coincide" hint="Probá otro número o nombre." />
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                <th className="px-4 py-3 font-medium">Carro</th>
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">Última visita</th>
                <th className="px-4 py-3 font-medium">Situación</th>
                <th className="px-4 py-3 text-right font-medium">Cita</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((i) => {
                const carro = etiquetaCarroUi(i.empresa, i.vehiculoNumero);
                return (
                  <tr key={`${i.empresa}-${i.vehiculoNumero}`} className="border-b border-line last:border-0">
                    <td className="px-4 py-3 font-semibold tabular-nums">{carro}</td>
                    <td className="px-4 py-3">{i.cliente ?? "—"}</td>
                    <td className="px-4 py-3 tabular-nums text-muted">{i.ultima}</td>
                    <td className="px-4 py-3">
                      {i.estado === "vencido" ? (
                        <StatusChip tone="crit">{i.cita ? "Pasó la cita" : `Pasó el mes (${i.diasDesde} d)`}</StatusChip>
                      ) : (
                        <StatusChip tone="warn">Citar (faltan {i.faltan} d)</StatusChip>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <BotonAgendarMant
                        vehiculoId={i.vehiculoId}
                        carro={carro}
                        cliente={i.cliente}
                        tipo="revision_mensual"
                        fechaHoy={fechaHoy}
                        sedeDefault={sedesPorVeh[i.vehiculoId] ?? null}
                        citaExistente={citasPorVeh[i.vehiculoId] ?? null}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
