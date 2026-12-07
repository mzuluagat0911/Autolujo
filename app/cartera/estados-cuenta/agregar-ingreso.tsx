"use client";

import { useState, useTransition } from "react";
import { Field, Select } from "@/components/form";
import type { IngresoEmpresa } from "@/lib/cartera/ingresos-empresa";
import { agregarIngresoEmpresa } from "./ingreso-action";

const EMPRESAS = [
  { value: "AUTOLUJO", label: "Autolujo" },
  { value: "KOWUA", label: "Kowua" },
  { value: "GOLD", label: "Gold" },
];

function dinero(n: number): string {
  return n.toLocaleString("es-PA", { style: "currency", currency: "USD" });
}

export function AgregarIngreso({
  hoy,
  conceptos,
  recientes,
  errorLista,
}: {
  hoy: string;
  conceptos: string[];
  recientes: IngresoEmpresa[];
  errorLista: string | null;
}) {
  const [abierto, setAbierto] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function enviar(formData: FormData) {
    setAviso(null);
    start(async () => {
      const r = await agregarIngresoEmpresa(formData);
      if (!r.ok) {
        setAviso(r.error);
        return;
      }
      setAviso(null);
      setAbierto(false);
      window.open(`/cartera/ingresos/${r.id}/recibo?imprimir=1`, "_blank", "noopener,noreferrer");
    });
  }

  return (
    <section className="mt-8 rounded-xl bg-surface p-5 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Ingresos de la empresa</h2>
          <p className="mt-1 text-sm text-muted">
            Intereses del banco y otros ingresos que no son de un carro. Salen en el Excel con la fecha y el concepto.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAbierto((v) => !v)}
          className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
        >
          {abierto ? "Cerrar" : "Agregar ingreso"}
        </button>
      </div>

      {abierto && (
        <form action={enviar} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Select label="Empresa" name="empresa" required options={EMPRESAS} placeholder="Elegí la empresa" />
          <Field label="Fecha" name="fecha" type="date" required defaultValue={hoy} />
          <Field label="Valor" name="monto" type="number" required min="0.01" step="0.01" placeholder="0.00" />
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Concepto</span>
            <input
              name="concepto"
              required
              list="conceptos-ingreso"
              defaultValue="Intereses bancos"
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
            />
            <datalist id="conceptos-ingreso">
              {conceptos.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <span className="text-xs text-muted">Intereses bancos ya está. Podés escribir otro y queda para la próxima.</span>
          </label>
          <div className="sm:col-span-2 lg:col-span-4">
            {aviso && <p className="mb-2 text-sm text-rojo">{aviso}</p>}
            <button
              type="submit"
              disabled={pending}
              className="rounded-lg bg-ink px-5 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
            >
              {pending ? "Guardando…" : "Guardar ingreso"}
            </button>
          </div>
        </form>
      )}

      {errorLista && <p className="mt-4 text-sm text-rojo">{errorLista}</p>}

      {recientes.length > 0 && (
        <ul className="mt-4 divide-y divide-line">
          {recientes.slice(0, 8).map((f) => (
            <li key={f.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
              <span className="text-ink">
                <span className="tabular-nums text-muted">{f.fecha}</span>
                {" · "}
                {f.empresa}
                {" · "}
                {f.concepto}
              </span>
              <span className="flex items-center gap-3">
                <span className="font-medium tabular-nums text-ink">{dinero(f.monto)}</span>
                <a
                  href={`/cartera/ingresos/${f.id}/recibo?imprimir=1`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-medium text-ink underline-offset-2 hover:underline"
                >
                  Imprimir recibo
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
