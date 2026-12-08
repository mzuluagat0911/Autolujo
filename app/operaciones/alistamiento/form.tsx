"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Field, Select, Textarea } from "@/components/form";
import {
  CONCEPTOS_ALISTAMIENTO,
  FOTOS_ALISTAMIENTO,
  ITEMS_ALISTAMIENTO,
} from "@/lib/operaciones/alistamiento-formato";
import type { CarroAlistamiento } from "@/lib/operaciones/alistamiento";
import { achicarFotos, mensajeFotoCliente } from "@/lib/operaciones/foto-cliente";
import { guardarAlistamientoAction } from "./actions";

export function FormAlistamiento({
  carros,
  hoy,
}: {
  carros: CarroAlistamiento[];
  hoy: string;
}) {
  const router = useRouter();
  const [carroId, setCarroId] = useState("");
  const [ok, setOk] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(ITEMS_ALISTAMIENTO.map((i) => [i.id, true])),
  );
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [fotosListas, setFotosListas] = useState<Record<string, string>>({});

  const carro = useMemo(() => carros.find((c) => c.id === carroId) ?? null, [carros, carroId]);
  const grupos = useMemo(() => {
    const orden: string[] = [];
    for (const item of ITEMS_ALISTAMIENTO) {
      if (!orden.includes(item.grupo)) orden.push(item.grupo);
    }
    return orden.map((grupo) => ({
      grupo,
      items: ITEMS_ALISTAMIENTO.filter((i) => i.grupo === grupo),
    }));
  }, []);

  async function onSubmit(formData: FormData) {
    setError("");
    setGuardando(true);
    let listo = false;
    try {
      await achicarFotos(formData, [
        ...FOTOS_ALISTAMIENTO.map((f) => `foto_${f.id}`),
        "foto_novedad",
      ]);
      const r = await guardarAlistamientoAction(formData);
      if (!r.ok) {
        setError(r.msg);
        return;
      }
      listo = true;
      router.push(`/operaciones/alistamiento/${r.id}`);
    } catch (e) {
      setError(mensajeFotoCliente(e));
    } finally {
      if (!listo) setGuardando(false);
    }
  }

  return (
    <form action={onSubmit} className="mt-8 space-y-8">
      <section className="grid gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2">
        <Select
          label="Carro"
          name="vehiculo_id"
          required
          placeholder="Elegí el carro"
          value={carroId}
          onChange={(e) => setCarroId(e.target.value)}
          options={carros.map((c) => ({ value: c.id, label: c.etiqueta }))}
        />
        <div className="grid grid-cols-2 gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Placa</p>
            <p className="mt-2 text-sm tabular-nums">{carro?.placa || "—"}</p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Modelo</p>
            <p className="mt-2 text-sm">{carro?.modelo || "—"}</p>
          </div>
        </div>
        <Select
          label="Concepto"
          name="concepto"
          required
          placeholder="Revisión, mantenimiento o entrega"
          options={CONCEPTOS_ALISTAMIENTO.map((c) => ({ value: c.id, label: c.label }))}
        />
        <Select
          label="Transmisión"
          name="transmision"
          required
          placeholder="Manual o automática"
          options={[
            { value: "manual", label: "Manual" },
            { value: "automatico", label: "Automática" },
          ]}
        />
        <Field
          key={carroId || "sin-carro"}
          label="Conductor"
          name="conductor"
          defaultValue={carro?.conductor ?? ""}
          placeholder="Nombre del conductor"
        />
        <Field label="Encargado de la revisión" name="encargado" required placeholder="Quién revisa el carro" />
        <Field label="Fecha" name="fecha" type="date" required defaultValue={hoy} />
        <Field label="Kilometraje" name="km" type="number" required min={0} placeholder="Número del tablero" />
      </section>

      {grupos.map((g) => (
        <section key={g.grupo}>
          <h2 className="text-sm font-semibold">{g.grupo}</h2>
          <ul className="mt-3 divide-y divide-line rounded-xl ring-1 ring-line">
            {g.items.map((item) => {
              const bien = ok[item.id] !== false;
              return (
                <li key={item.id} className="bg-surface px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm">{item.label}</p>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name={`ok_${item.id}`}
                        checked={bien}
                        onChange={(e) => setOk((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                        className="size-4 accent-ink"
                      />
                      OK
                    </label>
                  </div>
                  {!bien && (
                    <input
                      name={`nota_${item.id}`}
                      required
                      placeholder="Qué novedad tiene"
                      className="mt-3 w-full rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <section className="grid gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2">
        <Field
          label="Aseo, de 1 a 10"
          name="aseo"
          type="number"
          required
          min={1}
          max={10}
          step={1}
          hint="Si el carro llega sucio, marcá la multa de $10. No se cobra sola: queda anotada."
        />
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input type="checkbox" name="multa_aseo" className="size-4 accent-ink" />
          Multa de $10 por aseo
        </label>
        <div className="sm:col-span-2">
          <Textarea label="Observación" name="observacion" rows={3} placeholder="Algo que no esté en la lista" />
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold">Fotos</h2>
        <p className="mt-1 text-sm text-muted">
          Antes de pasar el carro a mecánica: kilometraje y pantalla, batería y líquidos, carrocería y maletero. Si hay novedad, una foto de esa novedad. Desde la cámara o la galería. Se achican al guardar, para que el celular no se cierre.
        </p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {FOTOS_ALISTAMIENTO.map((f) => (
            <label key={f.id} className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">{f.label}</span>
              <input
                type="file"
                name={`foto_${f.id}`}
                accept="image/*"
                required
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  setFotosListas((prev) => ({ ...prev, [f.id]: file?.name ?? "" }));
                }}
                className="w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-ink file:px-3 file:py-2.5 file:text-sm file:font-medium file:text-white"
              />
              {fotosListas[f.id] ? (
                <span className="text-xs text-verde">Lista</span>
              ) : null}
            </label>
          ))}
          <label className="flex flex-col gap-1.5 sm:col-span-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Foto de la novedad</span>
            <input
              type="file"
              name="foto_novedad"
              accept="image/*"
              multiple
              onChange={(e) => {
                const n = e.target.files?.length ?? 0;
                setFotosListas((prev) => ({ ...prev, novedad: n > 0 ? String(n) : "" }));
              }}
              className="w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-ink file:px-3 file:py-2.5 file:text-sm file:font-medium file:text-white"
            />
            {fotosListas.novedad ? (
              <span className="text-xs text-verde">{fotosListas.novedad} lista{fotosListas.novedad === "1" ? "" : "s"}</span>
            ) : null}
          </label>
        </div>
      </section>

      {error && <p className="text-sm text-rojo">{error}</p>}
      <button
        type="submit"
        disabled={guardando}
        className="rounded-lg bg-ink px-5 py-2.5 text-sm font-medium text-white transition hover:bg-black disabled:opacity-50"
      >
        {guardando ? "Guardando…" : "Guardar alistamiento"}
      </button>
    </form>
  );
}
