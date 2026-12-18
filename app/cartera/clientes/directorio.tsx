"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  PageHeader,
  StatusChip,
  FiltersBar,
  EmptyState,
  PageShell,
} from "@/components/kit";
import { Field, Select, FormCard, SubmitButton } from "@/components/form";
import { etiquetaGenero } from "@/lib/cartera/tratamiento";
import { textoFaltanPlan, UMBRAL_POR_TERMINAR } from "@/lib/cartera/plan-cuotas";
import { AltaContratoForm } from "./alta-contrato";
import type { CarroLibre } from "./actions";

export type PlanCuotasFila = {
  carro: string;
  total: number;
  corridas: number;
  faltan: number;
};

export type CarroCliente = {
  /** "AL · 94" */
  etiqueta: string;
  /** AL, KW o GD. */
  empresa: string;
  /** El carro está en estado activo, no en taller ni por entregar. */
  activo: boolean;
};

export type ClienteFila = {
  id: string;
  nombre: string;
  genero: string | null;
  cedula: string | null;
  telefono: string | null;
  whatsapp: string | null;
  score_financiero: number;
  activo: boolean;
  carros: CarroCliente[];
  plan: PlanCuotasFila | null;
};

type Filtro = "todos" | "activos" | "inactivos" | "por_terminar";
type EmpresaFiltro = "todas" | "AL" | "KW" | "GD";
type CarroFiltro = "todos" | "activos";
type PanelAlta = null | "contrato" | "solo";

export function ClientesDirectorio({
  clientes,
  error,
  aviso,
  carros,
  fechaHoy,
  createCliente,
  createClienteConContrato,
}: {
  clientes: ClienteFila[];
  error: string | null;
  aviso?: string;
  carros: CarroLibre[];
  fechaHoy: string;
  createCliente: (fd: FormData) => Promise<void>;
  createClienteConContrato: (fd: FormData) => Promise<{ ok: boolean; error?: string; msg?: string; clienteId?: string }>;
}) {
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [empresa, setEmpresa] = useState<EmpresaFiltro>("todas");
  const [carroFiltro, setCarroFiltro] = useState<CarroFiltro>("todos");
  const [alta, setAlta] = useState<PanelAlta>(null);

  const contadores = useMemo(() => {
    let activos = 0;
    let inactivos = 0;
    let porTerminar = 0;
    let al = 0;
    let kw = 0;
    let gd = 0;
    let carrosActivos = 0;
    for (const c of clientes) {
      if (c.activo) activos++;
      else inactivos++;
      if (c.plan && c.plan.faltan <= UMBRAL_POR_TERMINAR) porTerminar++;
      const empresas = new Set(c.carros.map((car) => car.empresa));
      if (empresas.has("AL")) al++;
      if (empresas.has("KW")) kw++;
      if (empresas.has("GD")) gd++;
      if (c.carros.some((car) => car.activo)) carrosActivos++;
    }
    return { activos, inactivos, porTerminar, al, kw, gd, carrosActivos };
  }, [clientes]);

  const visibles = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const lista = clientes.filter((c) => {
      if (filtro === "activos" && !c.activo) return false;
      if (filtro === "inactivos" && c.activo) return false;
      if (filtro === "por_terminar" && !(c.plan && c.plan.faltan <= UMBRAL_POR_TERMINAR)) return false;
      const coincideEmpresa = empresa === "todas" || c.carros.some((car) => car.empresa === empresa);
      if (!coincideEmpresa) return false;
      if (carroFiltro === "activos") {
        const activo = c.carros.some(
          (car) => car.activo && (empresa === "todas" || car.empresa === empresa),
        );
        if (!activo) return false;
      }
      if (!needle) return true;
      const blob = [c.nombre, c.cedula, c.telefono, c.whatsapp, c.plan?.carro, ...c.carros.map((car) => car.etiqueta)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return blob.includes(needle);
    });
    if (filtro !== "por_terminar") return lista;
    return [...lista].sort((a, b) => (a.plan?.faltan ?? 0) - (b.plan?.faltan ?? 0));
  }, [clientes, q, filtro, empresa, carroFiltro]);

  return (
    <PageShell>
      <PageHeader
        eyebrow="Directorio"
        title="Clientes"
        subtitle={`${clientes.length} en el directorio. Por terminar lista a quien le quedan ${UMBRAL_POR_TERMINAR} cuotas de letra o menos.`}
        action={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAlta(alta === "contrato" ? null : "contrato")}
              className={`rounded-lg px-4 py-2.5 text-sm font-medium ${
                alta === "contrato"
                  ? "bg-ink text-white"
                  : "bg-white text-ink ring-1 ring-line hover:bg-surface-2"
              }`}
            >
              Cliente + contrato
            </button>
            <button
              type="button"
              onClick={() => setAlta(alta === "solo" ? null : "solo")}
              className={`rounded-lg px-4 py-2.5 text-sm font-medium ${
                alta === "solo"
                  ? "bg-ink text-white"
                  : "bg-white text-ink ring-1 ring-line hover:bg-surface-2"
              }`}
            >
              Solo cliente
            </button>
          </div>
        }
      />

      {aviso && (
        <p className="mt-6 rounded-lg bg-ambar-wash px-4 py-3 text-sm text-ink ring-1 ring-ambar/40">
          {aviso}
        </p>
      )}

      {alta === "contrato" && (
        <section className="mt-6 rounded-xl bg-surface p-5 ring-1 ring-line">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Cliente + contrato + carro</h2>
              <p className="mt-1 text-sm text-muted">
                Crea la persona, elige un carro libre y queda el contrato activo enlazado.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAlta(null)}
              className="text-sm text-muted hover:text-ink"
            >
              Cerrar
            </button>
          </div>
          <AltaContratoForm
            carros={carros}
            fechaHoy={fechaHoy}
            action={createClienteConContrato}
          />
        </section>
      )}

      {alta === "solo" && (
        <section className="mt-6 rounded-xl bg-surface p-5 ring-1 ring-line">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Solo cliente</h2>
              <p className="mt-1 text-sm text-muted">Alta sin contrato; podés enlazarlo después.</p>
            </div>
            <button
              type="button"
              onClick={() => setAlta(null)}
              className="text-sm text-muted hover:text-ink"
            >
              Cerrar
            </button>
          </div>
          <FormCard action={createCliente}>
            <Field label="Nombre *" name="nombre" required placeholder="Juan Pérez" />
            <Select
              label="Género / tratamiento *"
              name="genero"
              required
              placeholder="Elegí…"
              options={[
                { value: "m", label: "Masculino — Sr." },
                { value: "f", label: "Femenino — Sra." },
              ]}
            />
            <Field label="Cédula" name="cedula" placeholder="8-888-8888" />
            <Field label="Teléfono" name="telefono" placeholder="6000-0000" />
            <Field label="WhatsApp" name="whatsapp" placeholder="+50760000000" />
            <label className="flex items-center gap-2 text-sm text-muted sm:col-span-2">
              <input type="checkbox" name="mayor_de_25" className="h-4 w-4" />
              Mayor de 25 años
            </label>
            <div className="flex items-end sm:col-span-2">
              <SubmitButton>Guardar cliente</SubmitButton>
            </div>
          </FormCard>
        </section>
      )}

      <div className="mt-8 space-y-4">
        <FiltersBar
          search={{ value: q, onChange: setQ }}
          searchPlaceholder="Buscar nombre, cédula, WhatsApp o carro…"
          chipGroups={[
            {
              chips: [
                { id: "todos", label: "Todos", count: clientes.length },
                { id: "activos", label: "Activos", count: contadores.activos },
                { id: "por_terminar", label: "Por terminar", count: contadores.porTerminar },
                { id: "inactivos", label: "Inactivos", count: contadores.inactivos },
              ],
              active: filtro,
              onChip: (id) => setFiltro(id as Filtro),
            },
            {
              chips: [
                { id: "todas", label: "Todas" },
                { id: "AL", label: "AL", count: contadores.al },
                { id: "KW", label: "KW", count: contadores.kw },
                { id: "GD", label: "GD", count: contadores.gd },
              ],
              active: empresa,
              onChip: (id) => setEmpresa(id as EmpresaFiltro),
            },
            {
              chips: [
                { id: "todos", label: "Todos los carros" },
                { id: "activos", label: "Carros activos", count: contadores.carrosActivos },
              ],
              active: carroFiltro,
              onChip: (id) => setCarroFiltro(id as CarroFiltro),
            },
          ]}
        />

        {carroFiltro === "activos" && !error && (
          <p className="text-sm text-muted">
            Carros activos: el carro está en estado Activo. Taller, por entregar e improductivo quedan afuera.
          </p>
        )}

        {filtro === "por_terminar" && !error && (
          <p className="text-sm text-muted">
            Cuotas de lunes a sábado desde que empezó la letra. El que ya cumplió el número del contrato queda arriba. El saldo de hoy sigue en Estado de cuenta.
          </p>
        )}

        {error ? (
          <EmptyState title="No se pudo cargar" hint={error} />
        ) : visibles.length === 0 ? (
          <EmptyState
            title={clientes.length === 0 ? "Aún no hay clientes" : "Nadie coincide"}
            hint={
              clientes.length === 0
                ? "Creá el primero con «Cliente + contrato» o «Solo cliente»."
                : filtro === "por_terminar"
                  ? `Nadie tiene ${UMBRAL_POR_TERMINAR} cuotas o menos por delante.`
                  : carroFiltro === "activos"
                    ? "Nadie tiene un carro en estado activo con ese filtro. Taller, por entregar e improductivo no entran."
                    : "Probá otro filtro o búsqueda."
            }
            action={
              clientes.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setAlta("contrato")}
                  className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
                >
                  Cliente + contrato
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl ring-1 ring-line">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line bg-surface text-left text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  <th className="px-5 py-3">Nombre</th>
                  <th className="px-5 py-3">Carro</th>
                  <th className="px-5 py-3">Trato</th>
                  <th className="px-5 py-3">Cédula</th>
                  <th className="px-5 py-3">WhatsApp</th>
                  <th className="px-5 py-3">Cuotas del plan</th>
                  <th className="px-5 py-3">Score</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody>
                {visibles.map((c) => (
                  <tr
                    key={c.id}
                    className="border-b border-line bg-surface last:border-0 transition hover:bg-surface-2"
                  >
                    <td className="px-5 py-3 font-medium">
                      <Link href={`/cartera/clientes/${c.id}`} className="hover:underline">
                        {c.nombre}
                      </Link>
                    </td>
                    <td className="px-5 py-3 tabular-nums text-ink">
                      {c.carros.length > 0 ? (
                        c.carros.map((car) => car.etiqueta).join(", ")
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {c.genero ? (
                        <StatusChip tone={c.genero === "f" ? "purpura" : "azul"}>
                          {etiquetaGenero(c.genero)}
                        </StatusChip>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-muted">{c.cedula ?? "—"}</td>
                    <td className="px-5 py-3 font-mono text-muted">{c.whatsapp ?? "—"}</td>
                    <td className="px-5 py-3">
                      {c.plan ? (
                        <div>
                          <p
                            className={`font-medium tabular-nums ${
                              c.plan.faltan <= 0 ? "text-verde" : "text-ink"
                            }`}
                          >
                            {textoFaltanPlan(c.plan.faltan)}
                          </p>
                          <p className="text-[11px] tabular-nums text-muted">
                            {c.plan.carro} · {c.plan.corridas.toLocaleString("es-PA")} de{" "}
                            {c.plan.total.toLocaleString("es-PA")}
                          </p>
                        </div>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3 tabular-nums">{c.score_financiero}</td>
                    <td className="px-5 py-3 text-right">
                      <Link
                        href={`/cartera/clientes/${c.id}`}
                        className="text-muted hover:text-ink"
                      >
                        ver →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </PageShell>
  );
}
