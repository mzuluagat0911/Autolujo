"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Field, Select, Textarea } from "@/components/form";
import {
  CONCEPTOS_ALISTAMIENTO,
  FOTOS_ALISTAMIENTO,
  ITEMS_ALISTAMIENTO,
  conceptosDe,
  pideChecklist,
  soloOtros,
  type Alistamiento,
  type ConceptoAlistamiento,
} from "@/lib/operaciones/alistamiento-formato";
import type { CarroAlistamiento } from "@/lib/operaciones/alistamiento";
import { fotoParaSubir, mensajeFotoCliente } from "@/lib/operaciones/foto-cliente";
import {
  actualizarAlistamientoAction,
  guardarAlistamientoAction,
  subirFotoAlistamientoAction,
} from "./actions";
import { SelectCarroAlistamiento } from "./select-carro";

export type InicialAlistamiento = {
  id: string;
  vehiculoId: string;
  fecha: string;
  km: number | null;
  ficha: Alistamiento;
};

const BORRADOR_KEY = "autolujo:alistamiento:borrador:v1";

type EstadoFoto = "vacia" | "subiendo" | "lista" | "error";

type SlotFoto = {
  estado: EstadoFoto;
  path: string;
  error?: string;
};

type Borrador = {
  intentoId: string;
  carroId: string;
  concepto: string;
  conceptos: string[];
  diagnostico: string;
  detalleOtros: string;
  transmision: string;
  conductor: string;
  encargado: string;
  fecha: string;
  km: string;
  aseo: string;
  multaAseo: boolean;
  observacion: string;
  ok: Record<string, boolean>;
  notas: Record<string, string>;
  fotosBase: Record<string, string>;
  fotosNovedad: string[];
  guardadoEn: number;
};

function nuevoIntentoId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `al-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function okInicial(): Record<string, boolean> {
  return Object.fromEntries(ITEMS_ALISTAMIENTO.map((i) => [i.id, true]));
}

function slotsIniciales(): Record<string, SlotFoto> {
  return Object.fromEntries(
    FOTOS_ALISTAMIENTO.map((f) => [f.id, { estado: "vacia" as EstadoFoto, path: "" }]),
  );
}

function slotsDesdeFicha(ficha?: Alistamiento): Record<string, SlotFoto> {
  const base = slotsIniciales();
  if (!ficha) return base;
  for (const f of FOTOS_ALISTAMIENTO) {
    const match = ficha.fotos.find((x) => x.etiqueta === f.label && x.path);
    if (match) base[f.id] = { estado: "lista", path: match.path };
  }
  return base;
}

function novedadDesdeFicha(ficha?: Alistamiento): string[] {
  if (!ficha) return [];
  const labelsBase = new Set<string>(FOTOS_ALISTAMIENTO.map((f) => f.label));
  return ficha.fotos
    .filter((x) => !labelsBase.has(x.etiqueta) && x.path)
    .map((x) => x.path);
}

export function FormAlistamiento({
  carros,
  hoy,
  inicial,
}: {
  carros: CarroAlistamiento[];
  hoy: string;
  inicial?: InicialAlistamiento;
}) {
  const router = useRouter();
  const esEdicion = Boolean(inicial);
  const [intentoId, setIntentoId] = useState<string>(() => inicial?.ficha.intentoId || nuevoIntentoId());
  const [carroId, setCarroId] = useState(inicial?.vehiculoId ?? "");
  const [conceptos, setConceptos] = useState<ConceptoAlistamiento[]>(() =>
    inicial ? conceptosDe(inicial.ficha) : [],
  );
  const [diagnostico, setDiagnostico] = useState(inicial?.ficha.diagnostico ?? "");
  const [detalleOtros, setDetalleOtros] = useState(inicial?.ficha.detalleOtros ?? "");
  const [transmision, setTransmision] = useState<string>(inicial?.ficha.transmision ?? "");
  const [conductor, setConductor] = useState(inicial?.ficha.conductor ?? "");
  const [encargado, setEncargado] = useState(inicial?.ficha.encargado ?? "");
  const [fecha, setFecha] = useState(inicial?.fecha ?? hoy);
  const [km, setKm] = useState(inicial?.km != null ? String(inicial.km) : "");
  const [aseo, setAseo] = useState(inicial ? String(inicial.ficha.aseo) : "");
  const [multaAseo, setMultaAseo] = useState(inicial?.ficha.multaAseo ?? false);
  const [observacion, setObservacion] = useState(inicial?.ficha.observacion ?? "");
  const [ok, setOk] = useState<Record<string, boolean>>(() => {
    const base = okInicial();
    if (inicial) {
      for (const item of inicial.ficha.items) base[item.id] = item.ok;
    }
    return base;
  });
  const [notas, setNotas] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    if (inicial) {
      for (const item of inicial.ficha.items) {
        if (item.nota) out[item.id] = item.nota;
      }
    }
    return out;
  });
  const [fotosBase, setFotosBase] = useState<Record<string, SlotFoto>>(() => slotsDesdeFicha(inicial?.ficha));
  const [fotosNovedad, setFotosNovedad] = useState<string[]>(() => novedadDesdeFicha(inicial?.ficha));
  const [subiendoNovedad, setSubiendoNovedad] = useState(0);
  const [errorNovedad, setErrorNovedad] = useState("");
  const [borradorRestaurado, setBorradorRestaurado] = useState(false);
  const [hidratado, setHidratado] = useState(false);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const carro = useMemo(() => carros.find((c) => c.id === carroId) ?? null, [carros, carroId]);
  const soloNota = soloOtros(conceptos);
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

  // Restaurar borrador si existe y tiene menos de 24 horas (solo al crear uno nuevo).
  useEffect(() => {
    if (esEdicion) {
      setHidratado(true);
      return;
    }
    try {
      const raw = localStorage.getItem(BORRADOR_KEY);
      if (raw) {
        const b = JSON.parse(raw) as Partial<Borrador>;
        const fresco = typeof b.guardadoEn === "number" && Date.now() - b.guardadoEn < 24 * 60 * 60 * 1000;
          if (fresco && (b.carroId || b.encargado || b.km || Object.keys(b.fotosBase ?? {}).length > 0)) {
          if (b.intentoId) setIntentoId(b.intentoId);
          if (b.carroId) setCarroId(b.carroId);
          if (Array.isArray(b.conceptos) && b.conceptos.length) {
            setConceptos(b.conceptos.filter((c): c is ConceptoAlistamiento =>
              CONCEPTOS_ALISTAMIENTO.some((x) => x.id === c),
            ));
          } else if (b.concepto && CONCEPTOS_ALISTAMIENTO.some((x) => x.id === b.concepto)) {
            setConceptos([b.concepto as ConceptoAlistamiento]);
          }
          if (typeof b.diagnostico === "string") setDiagnostico(b.diagnostico);
          if (typeof b.detalleOtros === "string") setDetalleOtros(b.detalleOtros);
          if (b.transmision) setTransmision(b.transmision);
          if (typeof b.conductor === "string") setConductor(b.conductor);
          if (typeof b.encargado === "string") setEncargado(b.encargado);
          if (b.fecha) setFecha(b.fecha);
          if (typeof b.km === "string") setKm(b.km);
          if (typeof b.aseo === "string") setAseo(b.aseo);
          if (typeof b.multaAseo === "boolean") setMultaAseo(b.multaAseo);
          if (typeof b.observacion === "string") setObservacion(b.observacion);
          if (b.ok) setOk({ ...okInicial(), ...b.ok });
          if (b.notas) setNotas(b.notas);
          if (b.fotosBase) {
            setFotosBase((prev) => {
              const next = { ...prev };
              for (const f of FOTOS_ALISTAMIENTO) {
                const p = b.fotosBase?.[f.id];
                if (typeof p === "string" && p.startsWith("alistamiento/")) {
                  next[f.id] = { estado: "lista", path: p };
                }
              }
              return next;
            });
          }
          if (Array.isArray(b.fotosNovedad)) {
            setFotosNovedad(b.fotosNovedad.filter((p) => typeof p === "string" && p.startsWith("alistamiento/")));
          }
          setBorradorRestaurado(true);
        }
      }
    } catch {
      // Sin almacenamiento disponible.
    } finally {
      setHidratado(true);
    }
  }, []);

  // Guardar borrador automático en cada cambio (solo al crear uno nuevo).
  useEffect(() => {
    if (!hidratado || esEdicion) return;
    try {
      const fotosBasePaths: Record<string, string> = {};
      for (const f of FOTOS_ALISTAMIENTO) {
        const s = fotosBase[f.id];
        if (s?.estado === "lista" && s.path) fotosBasePaths[f.id] = s.path;
      }
      const borrador: Borrador = {
        intentoId,
        carroId,
        concepto: conceptos[0] ?? "",
        conceptos,
        diagnostico,
        detalleOtros,
        transmision,
        conductor,
        encargado,
        fecha,
        km,
        aseo,
        multaAseo,
        observacion,
        ok,
        notas,
        fotosBase: fotosBasePaths,
        fotosNovedad,
        guardadoEn: Date.now(),
      };
      localStorage.setItem(BORRADOR_KEY, JSON.stringify(borrador));
    } catch {
      // Ignorar cuota o modo privado.
    }
  }, [
    hidratado,
    intentoId,
    carroId,
    conceptos,
    diagnostico,
    detalleOtros,
    transmision,
    conductor,
    encargado,
    fecha,
    km,
    aseo,
    multaAseo,
    observacion,
    ok,
    notas,
    fotosBase,
    fotosNovedad,
  ]);

  function limpiarBorrador() {
    try {
      localStorage.removeItem(BORRADOR_KEY);
    } catch {
      // Nada.
    }
    setIntentoId(nuevoIntentoId());
    setCarroId("");
    setConceptos([]);
    setDiagnostico("");
    setDetalleOtros("");
    setTransmision("");
    setConductor("");
    setEncargado("");
    setFecha(hoy);
    setKm("");
    setAseo("");
    setMultaAseo(false);
    setObservacion("");
    setOk(okInicial());
    setNotas({});
    setFotosBase(slotsIniciales());
    setFotosNovedad([]);
    setErrorNovedad("");
    setError("");
    setBorradorRestaurado(false);
  }

  async function subirFotoBase(slotId: string, files: FileList | null, input?: HTMLInputElement | null) {
    const lista = files ? Array.from(files).filter((f) => f.size > 0) : [];
    const file = lista[0];
    if (!file) return;
    setError("");
    setFotosBase((prev) => ({
      ...prev,
      [slotId]: { estado: "subiendo", path: prev[slotId]?.path ?? "" },
    }));
    try {
      const chica = await fotoParaSubir(file);
      const fd = new FormData();
      fd.set("intento_id", intentoId);
      fd.set("foto", chica);
      const res = await subirFotoAlistamientoAction(fd);
      if (!res.ok) {
        setFotosBase((prev) => ({
          ...prev,
          [slotId]: { estado: "error", path: "", error: res.msg },
        }));
      } else {
        setFotosBase((prev) => ({
          ...prev,
          [slotId]: { estado: "lista", path: res.path },
        }));
      }
      // Si eligieron varias fotos en este campo (p. ej. varias de carrocería),
      // las adicionales entran automáticamente a fotos adicionales.
      if (lista.length > 1) {
        await subirListaFotosExtra(lista.slice(1));
      }
    } catch (e) {
      setFotosBase((prev) => ({
        ...prev,
        [slotId]: { estado: "error", path: "", error: mensajeFotoCliente(e) },
      }));
    } finally {
      if (input) input.value = "";
    }
  }

  async function subirListaFotosExtra(lista: File[]) {
    if (lista.length === 0) return;
    setErrorNovedad("");
    setError("");
    setSubiendoNovedad((n) => n + lista.length);
    let fallos = 0;
    let ultimoError = "";
    for (const file of lista) {
      try {
        const chica = await fotoParaSubir(file);
        const fd = new FormData();
        fd.set("intento_id", intentoId);
        fd.set("foto", chica);
        const res = await subirFotoAlistamientoAction(fd);
        if (!res.ok) {
          fallos++;
          ultimoError = res.msg;
        } else {
          // Agregar apenas sube cada foto para ver el avance en vivo en el celular.
          setFotosNovedad((prev) => [...prev, res.path]);
        }
      } catch (e) {
        fallos++;
        ultimoError = mensajeFotoCliente(e);
      } finally {
        setSubiendoNovedad((n) => Math.max(0, n - 1));
      }
    }
    if (fallos > 0) {
      setErrorNovedad(
        fallos === 1
          ? `1 foto no se pudo subir (${ultimoError || "intentá de nuevo"}).`
          : `${fallos} fotos no se pudieron subir (${ultimoError || "intentá de nuevo"}).`,
      );
    }
  }

  async function subirFotosNovedad(files: FileList | null, input?: HTMLInputElement | null) {
    const lista = files ? Array.from(files).filter((f) => f.size > 0) : [];
    try {
      await subirListaFotosExtra(lista);
    } finally {
      // En Android Chrome, limpiar input.value antes de terminar invalida la FileList viva.
      if (input) input.value = "";
    }
  }

  const hayFotoSubiendo =
    subiendoNovedad > 0 ||
    FOTOS_ALISTAMIENTO.some((f) => fotosBase[f.id]?.estado === "subiendo");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (guardando || hayFotoSubiendo) return;
    setError("");
    if (conceptos.length === 0) {
      setError("Marcá al menos un concepto.");
      return;
    }

    for (const f of FOTOS_ALISTAMIENTO) {
      if (fotosBase[f.id]?.estado !== "lista" || !fotosBase[f.id]?.path) {
        setError(`Falta la foto de ${f.label.toLowerCase()}.`);
        return;
      }
    }

    setGuardando(true);
    let listo = false;
    try {
      const fd = new FormData();
      fd.set("intento_id", intentoId);
      fd.set("vehiculo_id", carroId);
      for (const c of conceptos) fd.append("conceptos", c);
      fd.set("concepto", conceptos[0] ?? "");
      fd.set("diagnostico", diagnostico);
      fd.set("detalle_otros", detalleOtros);
      fd.set("transmision", transmision);
      fd.set("conductor", conductor);
      fd.set("encargado", encargado);
      fd.set("fecha", fecha);
      fd.set("km", km);
      fd.set("aseo", aseo);
      if (multaAseo) fd.set("multa_aseo", "on");
      fd.set("observacion", observacion);

      for (const item of ITEMS_ALISTAMIENTO) {
        if (ok[item.id] !== false) {
          fd.set(`ok_${item.id}`, "on");
        } else {
          fd.set(`nota_${item.id}`, notas[item.id] ?? "");
        }
      }
      for (const f of FOTOS_ALISTAMIENTO) {
        fd.set(`foto_path_${f.id}`, fotosBase[f.id]?.path ?? "");
      }
      if (fotosNovedad.length > 0) {
        fd.set("foto_novedad_paths", JSON.stringify(fotosNovedad));
      }

      if (inicial) fd.set("id", inicial.id);
      const r = inicial
        ? await actualizarAlistamientoAction(fd)
        : await guardarAlistamientoAction(fd);
      if (!r.ok) {
        setError(r.msg);
        return;
      }
      listo = true;
      if (!inicial) {
        try {
          localStorage.removeItem(BORRADOR_KEY);
        } catch {
          // Nada.
        }
      }
      router.push(`/operaciones/alistamiento/${r.id}`);
      router.refresh();
    } catch (err) {
      setError(mensajeFotoCliente(err));
    } finally {
      if (!listo) setGuardando(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-8 space-y-8">
      {borradorRestaurado && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3 text-sm ring-1 ring-line">
          <span>Se recuperó tu borrador anterior, con las fotos que ya habías subido.</span>
          <button
            type="button"
            onClick={limpiarBorrador}
            className="font-medium underline underline-offset-2 hover:text-ink"
          >
            Empezar de cero
          </button>
        </div>
      )}

      <section className="grid gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2">
        <SelectCarroAlistamiento
          name="vehiculo_id"
          carros={carros}
          value={carroId}
          required
          onValue={(id, encontrado) => {
            setCarroId(id);
            if (encontrado) setConductor(encontrado.conductor);
          }}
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
        <div className="sm:col-span-2">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Concepto</p>
          <p className="mt-1 text-xs text-muted">Podés marcar varias novedades del mismo ingreso.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {CONCEPTOS_ALISTAMIENTO.map((c) => (
              <label key={c.id} className="flex items-center gap-2.5 text-sm text-ink">
                <input
                  type="checkbox"
                  name="conceptos"
                  value={c.id}
                  checked={conceptos.includes(c.id)}
                  onChange={(e) => {
                    setConceptos((prev) =>
                      e.target.checked
                        ? prev.includes(c.id)
                          ? prev
                          : [...prev, c.id]
                        : prev.filter((id) => id !== c.id),
                    );
                  }}
                  className="size-4 rounded border-line text-ink"
                />
                {c.label}
              </label>
            ))}
          </div>
          {soloNota && (
            <p className="mt-2 text-xs text-muted">
              Transmisión, conductor, encargado y kilometraje se pueden dejar vacíos.
            </p>
          )}
        </div>
        <Select
          label="Transmisión"
          name="transmision"
          required={!soloNota}
          placeholder="Manual o automática"
          value={transmision}
          onChange={(e) => setTransmision(e.target.value)}
          options={[
            { value: "manual", label: "Manual" },
            { value: "automatico", label: "Automática" },
          ]}
        />
        <Field
          label="Conductor"
          name="conductor"
          value={conductor}
          onChange={(e) => setConductor(e.target.value)}
          placeholder="Nombre del conductor"
        />
        <Field
          label="Encargado"
          name="encargado"
          required={!soloNota}
          value={encargado}
          onChange={(e) => setEncargado(e.target.value)}
          placeholder="Quién registra el movimiento"
        />
        <Field
          label="Fecha"
          name="fecha"
          type="date"
          required
          value={fecha}
          onChange={(e) => setFecha(e.target.value)}
        />
        <Field
          label="Kilometraje"
          name="km"
          type="number"
          required={!soloNota}
          min={0}
          value={km}
          onChange={(e) => setKm(e.target.value)}
          placeholder="Número del tablero"
        />
      </section>

      {conceptos.includes("mecanica") && (
        <section className="rounded-xl bg-surface p-5 ring-1 ring-line">
          <Textarea
            label="Mecánica"
            name="diagnostico"
            required
            rows={3}
            value={diagnostico}
            onChange={(e) => setDiagnostico(e.target.value)}
            placeholder="Novedad, diagnóstico o reparación"
          />
        </section>
      )}

      {conceptos.includes("otros") && (
        <section className="rounded-xl bg-surface p-5 ring-1 ring-line">
          <Textarea
            label="Otros"
            name="detalle_otros"
            required
            rows={3}
            value={detalleOtros}
            onChange={(e) => setDetalleOtros(e.target.value)}
            placeholder="Cambio de llantas, batería, abanico…"
          />
        </section>
      )}

      {pideChecklist(conceptos) && grupos.map((g) => (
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
                      value={notas[item.id] ?? ""}
                      onChange={(e) => setNotas((prev) => ({ ...prev, [item.id]: e.target.value }))}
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
          value={aseo}
          onChange={(e) => setAseo(e.target.value)}
          hint="Si el carro llega sucio, marcá la multa de $10. No se cobra sola: queda anotada."
        />
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            name="multa_aseo"
            checked={multaAseo}
            onChange={(e) => setMultaAseo(e.target.checked)}
            className="size-4 accent-ink"
          />
          Multa de $10 por aseo
        </label>
        <div className="sm:col-span-2">
          <Textarea
            label="Observación"
            name="observacion"
            rows={3}
            value={observacion}
            onChange={(e) => setObservacion(e.target.value)}
            placeholder="Algo que no esté en la lista"
          />
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold">Fotos</h2>
        <p className="mt-1 text-sm text-muted">
          Cada foto se achica y se sube apenas la tomás. Así al tocar Guardar el movimiento entra al instante.
        </p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {FOTOS_ALISTAMIENTO.map((f) => {
            const slot = fotosBase[f.id] ?? { estado: "vacia", path: "" };
            return (
              <label key={f.id} className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">{f.label}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => {
                    void subirFotoBase(f.id, e.target.files, e.currentTarget);
                  }}
                  className="w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-ink file:px-3 file:py-2.5 file:text-sm file:font-medium file:text-white"
                />
                {slot.estado === "subiendo" && (
                  <span className="text-xs text-muted">Subiendo foto…</span>
                )}
                {slot.estado === "lista" && (
                  <span className="text-xs text-verde">Lista y guardada</span>
                )}
                {slot.estado === "error" && (
                  <span className="text-xs text-rojo">{slot.error || "No se pudo subir. Volvé a intentarlo."}</span>
                )}
              </label>
            );
          })}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Fotos adicionales / de novedades (podés elegir varias)
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => {
                  void subirFotosNovedad(e.target.files, e.currentTarget);
                }}
                className="w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-ink file:px-3 file:py-2.5 file:text-sm file:font-medium file:text-white"
              />
            </label>
            {subiendoNovedad > 0 && (
              <span className="text-xs text-muted">
                Subiendo {subiendoNovedad} foto{subiendoNovedad === 1 ? "" : "s"}…
              </span>
            )}
            {fotosNovedad.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-verde">
                  {fotosNovedad.length} foto{fotosNovedad.length === 1 ? "" : "s"} adicional{fotosNovedad.length === 1 ? "" : "es"} lista{fotosNovedad.length === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  onClick={() => setFotosNovedad([])}
                  className="text-muted underline underline-offset-2 hover:text-ink"
                >
                  Quitar todas
                </button>
              </div>
            )}
            {errorNovedad && <span className="text-xs text-rojo">{errorNovedad}</span>}
          </div>
        </div>
      </section>

      {error && <p className="text-sm text-rojo">{error}</p>}
      <button
        type="submit"
        disabled={guardando || hayFotoSubiendo}
        className="rounded-lg bg-ink px-5 py-2.5 text-sm font-medium text-white transition hover:bg-black disabled:opacity-50"
      >
        {hayFotoSubiendo
          ? "Subiendo fotos…"
          : guardando
            ? "Guardando…"
            : esEdicion
              ? "Guardar cambios"
              : "Guardar movimiento"}
      </button>
    </form>
  );
}
