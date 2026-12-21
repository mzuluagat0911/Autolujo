"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FiltersBar, StatusChip, EmptyState } from "@/components/kit";
import type { LicenciaItem, NivelSemaforo } from "@/lib/operaciones/alertas";
import { actualizarVencimientoLicencia } from "./actions";

function tono(n: NivelSemaforo): "crit" | "warn" | "good" {
  if (n === "vencido" || n === "rojo") return "crit";
  if (n === "amarillo") return "warn";
  return "good";
}
function etiqueta(dias: number): string {
  if (dias < 0) return `Vencida hace ${Math.abs(dias)} día${Math.abs(dias) === 1 ? "" : "s"}`;
  if (dias === 0) return "Vence HOY";
  return `Vence en ${dias} día${dias === 1 ? "" : "s"}`;
}
function nivelDe(i: LicenciaItem) {
  if (i.nivel === "vencido" || i.nivel === "rojo") return "critico";
  if (i.nivel === "amarillo") return "pronto";
  return "ok";
}

function FechaLicencia({ clienteId, fecha }: { clienteId: string; fecha: string }) {
  const router = useRouter();
  const [valor, setValor] = useState(fecha.slice(0, 10));
  const [aviso, setAviso] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cambio = valor !== fecha.slice(0, 10);

  function guardar() {
    setAviso(null);
    start(async () => {
      const r = await actualizarVencimientoLicencia(clienteId, valor);
      setAviso(r.ok ? "Guardada" : r.msg);
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="flex items-center gap-2">
      <input
        type="date"
        value={valor}
        onChange={(e) => {
          setValor(e.target.value);
          setAviso(null);
        }}
        className="rounded-lg bg-surface px-2 py-1.5 text-sm tabular-nums ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
      />
      <button
        type="button"
        onClick={guardar}
        disabled={pending || !cambio}
        className="rounded-lg bg-ink px-2.5 py-1.5 text-xs font-medium text-paper disabled:opacity-40"
      >
        {pending ? "…" : "Guardar"}
      </button>
      {aviso && <span className="text-xs text-muted">{aviso}</span>}
    </div>
  );
}

type FiltroCliente = "activos" | "todos" | "sin_contrato";

function esCliente(i: LicenciaItem, filtro: FiltroCliente): boolean {
  if (filtro === "activos") return i.activo;
  if (filtro === "sin_contrato") return !i.activo;
  return true;
}

export function LicenciasVista({ items }: { items: LicenciaItem[] }) {
  const [q, setQ] = useState("");
  const [clientes, setClientes] = useState<FiltroCliente>("activos");
  const [filtro, setFiltro] = useState("todas");

  const deClientes = useMemo(
    () => items.filter((i) => esCliente(i, clientes)),
    [items, clientes],
  );

  const contadores = useMemo(() => {
    let activos = 0;
    let sinContrato = 0;
    let critico = 0;
    let pronto = 0;
    let ok = 0;
    for (const i of items) {
      if (i.activo) activos++;
      else sinContrato++;
    }
    for (const i of deClientes) {
      const n = nivelDe(i);
      if (n === "critico") critico++;
      else if (n === "pronto") pronto++;
      else ok++;
    }
    return { activos, sinContrato, critico, pronto, ok };
  }, [items, deClientes]);

  const visibles = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return deClientes.filter((i) => {
      if (filtro !== "todas" && nivelDe(i) !== filtro) return false;
      if (!needle) return true;
      return `${i.nombre} ${i.carro ?? ""} ${i.contacto ?? ""}`.toLowerCase().includes(needle);
    });
  }, [deClientes, q, filtro]);

  return (
    <div className="mt-6 space-y-4">
      <FiltersBar
        search={{ value: q, onChange: setQ }}
        searchPlaceholder="Buscar cliente, carro o contacto…"
        chipGroups={[
          {
            chips: [
              { id: "activos", label: "Activos", count: contadores.activos },
              { id: "todos", label: "Todos", count: items.length },
              { id: "sin_contrato", label: "Sin contrato", count: contadores.sinContrato },
            ],
            active: clientes,
            onChip: (id) => setClientes(id as FiltroCliente),
          },
          {
            chips: [
              { id: "todas", label: "Todas", count: deClientes.length },
              { id: "critico", label: "Crítico", count: contadores.critico },
              { id: "pronto", label: "Pronto", count: contadores.pronto },
              { id: "ok", label: "Al día", count: contadores.ok },
            ],
            active: filtro,
            onChip: setFiltro,
          },
        ]}
        actions={
          <p className="text-sm text-muted">
            <span className="font-medium tabular-nums text-ink">{visibles.length}</span> de{" "}
            {deClientes.length}
          </p>
        }
      />
      {visibles.length === 0 ? (
        <EmptyState title="Ningún registro coincide" hint="Probá otro filtro o búsqueda." />
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">Carro</th>
                <th className="px-4 py-3 font-medium">Vence</th>
                <th className="px-4 py-3 font-medium">Situación</th>
                <th className="px-4 py-3 font-medium">Contacto</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((i) => (
                <tr key={i.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                  <td className="px-4 py-3 font-medium">
                    <Link href={`/cartera/clientes/${i.id}`} className="hover:underline">
                      {i.nombre}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-semibold tabular-nums">
                    {i.vehiculoId && i.carro ? (
                      <Link href={`/operaciones/hoja-vida/${i.vehiculoId}`} className="hover:underline">
                        {i.carro}
                      </Link>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <FechaLicencia clienteId={i.id} fecha={i.fecha} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusChip tone={tono(i.nivel)}>{etiqueta(i.dias)}</StatusChip>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted">{i.contacto ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
