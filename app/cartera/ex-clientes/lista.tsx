"use client";

import { useMemo, useState } from "react";
import {
  EmptyState,
  FiltersBar,
  Kpi,
  Money,
  PageHeader,
  PageShell,
  StatusChip,
} from "@/components/kit";
import { Field, FormCard, Select, SubmitButton, Textarea } from "@/components/form";
import { hoyPanama } from "@/lib/cartera/fecha";
import type { EmpresaEx, EstadoExCliente, ExCliente } from "@/lib/cartera/ex-clientes";
import {
  darDeBajaExCliente,
  editarSaldoExCliente,
  listarPagosExCliente,
  registrarEfectivoExCliente,
  registrarExCliente,
  type PagoExClienteItem,
} from "./actions";

const ESTADOS: { id: "todos" | EstadoExCliente; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "cobro", label: "En cobro" },
  { id: "acuerdo", label: "Acuerdo" },
  { id: "pausado", label: "Pausado" },
  { id: "cerrado", label: "Cerrado" },
  { id: "baja", label: "De baja" },
];

function chipEstado(estado: EstadoExCliente) {
  if (estado === "cobro") return <StatusChip tone="warn">En cobro</StatusChip>;
  if (estado === "acuerdo") return <StatusChip tone="azul">Acuerdo</StatusChip>;
  if (estado === "pausado") return <StatusChip tone="neutral">Pausado</StatusChip>;
  if (estado === "baja") return <StatusChip tone="crit">De baja</StatusChip>;
  return <StatusChip tone="good">Cerrado</StatusChip>;
}

function puedeDarDeBaja(estado: EstadoExCliente) {
  return estado === "cobro" || estado === "acuerdo" || estado === "pausado";
}

function EditarSaldoFila({
  id,
  nombre,
  saldo,
}: {
  id: string;
  nombre: string;
  saldo: number;
}) {
  const [abierto, setAbierto] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="text-xs font-medium text-ink underline-offset-2 hover:underline"
      >
        Editar saldo
      </button>

      {abierto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={() => setAbierto(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Editar saldo de ${nombre}`}
            className="w-full max-w-md rounded-2xl bg-surface p-6 text-left shadow-2xl ring-1 ring-line"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Valor adeudado · Ex cliente
                </p>
                <h3 className="mt-1 text-base font-semibold text-ink">{nombre}</h3>
                <p className="mt-0.5 text-sm text-muted">
                  Saldo actual:{" "}
                  <span className="font-semibold tabular-nums text-rojo">
                    {saldo.toLocaleString("es-PA", { style: "currency", currency: "USD" })}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAbierto(false)}
                aria-label="Cerrar"
                className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface-2 hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form action={editarSaldoExCliente} className="mt-5 space-y-4">
              <input type="hidden" name="id" value={id} />
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Nuevo saldo (USD)
                </span>
                <input
                  name="saldo"
                  type="number"
                  required
                  autoFocus
                  min={0}
                  step="0.01"
                  defaultValue={saldo}
                  className="w-full rounded-lg border-0 bg-white px-3 py-2.5 text-sm tabular-nums text-ink ring-1 ring-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAbierto(false)}
                  className="rounded-lg px-4 py-2 text-sm font-medium text-muted ring-1 ring-line hover:bg-surface-2 hover:text-ink"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-black"
                >
                  Guardar saldo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function EfectivoFila({ id, nombre, saldo }: { id: string; nombre: string; saldo: number }) {
  const [abierto, setAbierto] = useState(false);
  const [metodo, setMetodo] = useState<"efectivo" | "transferencia">("efectivo");

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setMetodo("efectivo");
          setAbierto(true);
        }}
        className="rounded-lg bg-ink px-2.5 py-1.5 text-xs font-medium text-white hover:bg-black"
      >
        Registrar pago
      </button>

      {abierto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={() => setAbierto(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Registrar pago de ${nombre}`}
            className="w-full max-w-md rounded-2xl bg-surface p-6 text-left shadow-2xl ring-1 ring-line"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Registrar pago · Ex cliente
                </p>
                <h3 className="mt-1 text-base font-semibold text-ink">{nombre}</h3>
                <p className="mt-0.5 text-sm text-muted">
                  Saldo actual:{" "}
                  <span className="font-semibold tabular-nums text-rojo">
                    {saldo.toLocaleString("es-PA", { style: "currency", currency: "USD" })}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAbierto(false)}
                aria-label="Cerrar"
                className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface-2 hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form action={registrarEfectivoExCliente} className="mt-5 space-y-4">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="metodo" value={metodo} />

              <div>
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Método de pago
                </span>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMetodo("efectivo")}
                    className={`rounded-lg px-3 py-2 text-sm font-medium ring-1 transition ${
                      metodo === "efectivo"
                        ? "bg-ink text-white ring-ink"
                        : "bg-surface text-ink ring-line hover:bg-surface-2"
                    }`}
                  >
                    Efectivo
                  </button>
                  <button
                    type="button"
                    onClick={() => setMetodo("transferencia")}
                    className={`rounded-lg px-3 py-2 text-sm font-medium ring-1 transition ${
                      metodo === "transferencia"
                        ? "bg-ink text-white ring-ink"
                        : "bg-surface text-ink ring-line hover:bg-surface-2"
                    }`}
                  >
                    Transferencia
                  </button>
                </div>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Monto (USD)
                </span>
                <input
                  name="monto"
                  type="number"
                  required
                  autoFocus
                  min={0.01}
                  step="0.01"
                  placeholder="0.00"
                  className="w-full rounded-lg border-0 bg-white px-3 py-2.5 text-sm tabular-nums text-ink ring-1 ring-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>

              {metodo === "transferencia" && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                    Referencia (opcional)
                  </span>
                  <input
                    name="referencia"
                    type="text"
                    placeholder="Número de confirmación o nota"
                    className="w-full rounded-lg border-0 bg-white px-3 py-2.5 text-sm text-ink ring-1 ring-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ink/20"
                  />
                </label>
              )}

              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Fecha
                </span>
                <input
                  name="fecha"
                  type="date"
                  required
                  defaultValue={hoyPanama()}
                  className="w-full rounded-lg border-0 bg-white px-3 py-2.5 text-sm text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAbierto(false)}
                  className="rounded-lg px-4 py-2 text-sm font-medium text-muted ring-1 ring-line hover:bg-surface-2 hover:text-ink"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-black"
                >
                  Registrar pago
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function BajaFila({ id, nombre }: { id: string; nombre: string }) {
  const [abierto, setAbierto] = useState(false);

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-rojo ring-1 ring-rojo/30 hover:bg-rojo-wash"
      >
        Dar de baja
      </button>
    );
  }

  return (
    <form action={darDeBajaExCliente} className="flex min-w-[16rem] flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <p className="text-xs text-muted">
        Baja de {nombre}: nos bloquearon o ya no responden / no pagan.
      </p>
      <textarea
        name="motivo"
        required
        minLength={3}
        rows={2}
        placeholder="Ej. Nos bloquearon · Sin respuesta tras muchos cobros"
        className="w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-ink ring-1 ring-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ink/20"
      />
      <div className="flex gap-2">
        <button
          type="submit"
          className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-black"
        >
          Confirmar baja
        </button>
        <button
          type="button"
          onClick={() => setAbierto(false)}
          className="rounded-lg px-3 py-1.5 text-xs font-medium text-muted ring-1 ring-line hover:bg-surface-2"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

function HistorialExClienteFila({ id, nombre }: { id: string; nombre: string }) {
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [pagos, setPagos] = useState<PagoExClienteItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function abrir() {
    setAbierto(true);
    setCargando(true);
    setError(null);
    try {
      const res = await listarPagosExCliente(id);
      if (!res.ok) setError(res.error || "No pude cargar los pagos.");
      else setPagos(res.pagos);
    } catch {
      setError("No pude cargar los pagos.");
    } finally {
      setCargando(false);
    }
  }

  const total = pagos.reduce((s, p) => s + p.monto, 0);

  return (
    <>
      <button
        type="button"
        onClick={() => void abrir()}
        className="text-xs font-medium text-ink underline-offset-2 hover:underline"
      >
        Historial de pagos
      </button>

      {abierto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setAbierto(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Historial de pagos de ${nombre}`}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-surface shadow-xl ring-1 ring-line"
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Historial de pagos · Ex cliente
                </p>
                <h3 className="mt-0.5 text-base font-semibold text-ink">{nombre}</h3>
                {!cargando && !error && (
                  <p className="mt-0.5 text-xs text-muted">
                    {pagos.length} pago{pagos.length === 1 ? "" : "s"} · Total pagado:{" "}
                    <span className="font-semibold text-ink">
                      <Money amount={total} />
                    </span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setAbierto(false)}
                className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface-2 hover:text-ink"
              >
                ✕
              </button>
            </div>

            <div className="overflow-y-auto p-5">
              {cargando ? (
                <p className="py-8 text-center text-sm text-muted">Cargando pagos…</p>
              ) : error ? (
                <p className="py-6 text-center text-sm text-rojo">{error}</p>
              ) : pagos.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted">
                  Todavía no hay pagos registrados para este ex cliente.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl ring-1 ring-line">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                        <th className="px-3 py-2.5 font-medium">Fecha</th>
                        <th className="px-3 py-2.5 font-medium">Método</th>
                        <th className="px-3 py-2.5 text-right font-medium">Monto</th>
                        <th className="px-3 py-2.5 font-medium">Referencia / Notas</th>
                        <th className="px-3 py-2.5 font-medium" />
                      </tr>
                    </thead>
                    <tbody>
                      {pagos.map((p) => (
                        <tr key={p.id} className="border-b border-line last:border-0">
                          <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-muted">
                            {p.fecha}
                          </td>
                          <td className="px-3 py-2.5 capitalize">{p.metodo ?? "—"}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">
                            <Money amount={p.monto} />
                          </td>
                          <td className="max-w-[240px] truncate px-3 py-2.5 text-xs text-muted" title={p.referencia ?? p.notas ?? ""}>
                            {p.referencia || (p.notas ?? "").replace(/\s*EX_CLIENTE:[0-9a-f-]+/i, "") || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right">
                            <a
                              href={`/cartera/pagos/${p.id}/recibo?imprimir=1`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs font-medium text-ink underline-offset-2 hover:underline"
                            >
                              Recibo
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function ListaExClientes({
  filas,
  empresas,
  error,
  aviso,
}: {
  filas: ExCliente[];
  empresas: EmpresaEx[];
  error: string | null;
  aviso?: string;
}) {
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState<"todos" | EstadoExCliente>("todos");
  const [alta, setAlta] = useState(false);

  const conteos = useMemo(() => {
    const n = { cobro: 0, acuerdo: 0, pausado: 0, cerrado: 0, baja: 0 };
    for (const f of filas) n[f.estado] += 1;
    return n;
  }, [filas]);

  const visibles = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return filas.filter((f) => {
      if (filtro !== "todos" && f.estado !== filtro) return false;
      if (!needle) return true;
      const blob = [f.nombre, f.cedula, f.telefono, f.whatsapp, f.carro, f.empresa, f.motivo, f.motivoBaja]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return blob.includes(needle);
    });
  }, [filas, q, filtro]);

  const saldoVisible = visibles.reduce((a, f) => a + f.saldo, 0);
  const saldoCobro = filas.filter((f) => f.estado === "cobro").reduce((a, f) => a + f.saldo, 0);

  return (
    <PageShell>
      <PageHeader
        eyebrow="Cartera"
        title="Ex clientes"
        subtitle="Deuda de quien entregó el carro o del Excel. Cobro por WhatsApp según rango, aparte de la letra diaria."
        action={
          <button
            type="button"
            onClick={() => setAlta(!alta)}
            className={`rounded-lg px-4 py-2.5 text-sm font-medium ${
              alta ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-line hover:bg-surface-2"
            }`}
          >
            Registrar a mano
          </button>
        }
      />

      {aviso && (
        <p className="mb-6 rounded-lg bg-ambar-wash px-4 py-3 text-sm text-ink ring-1 ring-ambar/40">
          {aviso}
        </p>
      )}

      {error && (
        <p className="mb-6 rounded-xl bg-surface p-5 text-sm text-rojo ring-1 ring-line">{error}</p>
      )}

      {alta && (
        <section className="mb-8 rounded-xl bg-surface p-5 ring-1 ring-line">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Registro manual</h2>
              <p className="mt-1 text-sm text-muted">
                Nombre, empresa y saldo. El celular sirve para cobrarle por WhatsApp.
              </p>
            </div>
            <button type="button" onClick={() => setAlta(false)} className="text-sm text-muted hover:text-ink">
              Cerrar
            </button>
          </div>
          <FormCard action={registrarExCliente}>
            <Field label="Nombre *" name="nombre" required placeholder="Juan Pérez" />
            <Field label="Cédula" name="cedula" placeholder="8-888-8888" />
            <Field label="Celular" name="celular" placeholder="6000-0000" />
            <Select
              label="Empresa *"
              name="empresa_id"
              required
              placeholder="Elegí…"
              options={empresas.map((e) => ({ value: e.id, label: `${e.codigo} · ${e.nombre}` }))}
            />
            <Field label="Carro (si lo recuerdan)" name="carro" placeholder="G33" />
            <Field label="Saldo *" name="saldo" type="number" required min={0} step="0.01" placeholder="589" />
            <Field label="Motivo" name="motivo" placeholder="Entregó debiendo, años atrás" />
            <Textarea label="Notas" name="notas" placeholder="Quién lo mandó, de qué año, etc." />
            <div className="flex items-end sm:col-span-2 lg:col-span-3">
              <SubmitButton>Guardar ex cliente</SubmitButton>
            </div>
          </FormCard>
        </section>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Registrados" value={filas.length} />
        <Kpi label="En cobro" value={conteos.cobro} tone={conteos.cobro > 0 ? "warn" : "default"} />
        <Kpi label="Saldo en cobro" value={<Money amount={saldoCobro} />} tone={saldoCobro > 0 ? "crit" : "default"} />
        <Kpi label="Lista filtrada" value={<Money amount={saldoVisible} />} />
      </div>

      <div className="mt-6">
        <FiltersBar
          search={{ value: q, onChange: setQ }}
          searchPlaceholder="Nombre, cédula, celular o carro…"
          chips={ESTADOS.map((e) => ({
            id: e.id,
            label: e.label,
            count: e.id === "todos" ? undefined : conteos[e.id],
          }))}
          activeChip={filtro}
          onChip={(id) => setFiltro(id as typeof filtro)}
        />
      </div>

      {visibles.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title={filas.length === 0 ? "Todavía no hay ex clientes cargados" : "Nadie coincide con el filtro"}
            hint={
              filas.length === 0
                ? "Al archivar un carro con deuda entran solos. También podés registrar a mano o cargar el Excel."
                : "Probá otro nombre o estado."
            }
            action={
              filas.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setAlta(true)}
                  className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
                >
                  Registrar a mano
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl bg-surface ring-1 ring-line">
          <table className="w-full min-w-[52rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-4 py-3">Nombre</th>
                <th className="px-4 py-3">Cédula</th>
                <th className="px-4 py-3">Celular</th>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3">Carro</th>
                <th className="px-4 py-3 text-right">Saldo</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3">Motivo</th>
                <th className="px-4 py-3">Acción</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => (
                <tr key={f.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                  <td className="px-4 py-2.5 font-medium">
                    {f.nombre}
                    {f.origen === "archivo" && (
                      <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted">
                        Desde archivo
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-muted">{f.cedula ?? "—"}</td>
                  <td className="px-4 py-2.5 tabular-nums">{f.telefono ?? f.whatsapp ?? "—"}</td>
                  <td className="px-4 py-2.5">{f.empresa}</td>
                  <td className="px-4 py-2.5 tabular-nums">{f.carro ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-rojo">
                    <Money amount={f.saldo} />
                  </td>
                  <td className="px-4 py-2.5">{chipEstado(f.estado)}</td>
                  <td className="max-w-[220px] px-4 py-2.5 text-muted">
                    {f.estado === "baja" ? f.motivoBaja ?? f.motivo ?? "—" : f.motivo ?? "—"}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-col items-start gap-2">
                      {puedeDarDeBaja(f.estado) && f.saldo > 0.009 && (
                        <EfectivoFila id={f.id} nombre={f.nombre} saldo={f.saldo} />
                      )}
                      {f.estado !== "baja" && (
                        <EditarSaldoFila id={f.id} nombre={f.nombre} saldo={f.saldo} />
                      )}
                      <HistorialExClienteFila id={f.id} nombre={f.nombre} />
                      {puedeDarDeBaja(f.estado) && <BajaFila id={f.id} nombre={f.nombre} />}
                      <a
                        href={`/cartera/ex-clientes/${f.id}/recibo?imprimir=1`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium text-ink underline-offset-2 hover:underline"
                      >
                        Imprimir recibo
                      </a>
                    </div>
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
