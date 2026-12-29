"use client";

import { useCallback, useEffect, useState } from "react";
import {
  FRECUENCIAS_ACUERDO,
  DIAS_SEMANA,
  anclaPorDefecto,
  diaSemanaDeAncla,
  fechaConDiaSemana,
  resumenFrecuencia,
  totalAlCambiarSaldo,
  type FrecuenciaAcuerdo,
} from "@/lib/cartera/acuerdo";
import { hoyPanama } from "@/lib/cartera/fecha";
import { esCargoConCuota } from "@/lib/cartera/recargo-montos";
import {
  TARIFAS_SALIDA_INTERIOR,
  type DestinoInterior,
} from "@/lib/cartera/salidas-interior";
import {
  descripcionExtension,
  esExtension,
  motivoDeExtension,
  MOTIVOS_EXTENSION,
  type MotivoExtension,
} from "@/lib/cartera/extension";
import {
  cargarLedgerEditable,
  guardarLedgerEditable,
  type AcuerdoDraft,
  type CargoDraft,
  type LedgerEditable,
} from "./actions";

const INPUT =
  "w-full rounded-lg bg-surface px-2.5 py-2 text-sm ring-1 ring-line outline-none transition placeholder:text-faint focus:ring-2 focus:ring-ink/20";

const SELECT =
  "w-full rounded-lg bg-surface px-2.5 py-2 text-sm ring-1 ring-line outline-none transition focus:ring-2 focus:ring-ink/20";

const CODIGO_SALIDA = "SALIDA_INT";

function uid() {
  return `tmp-${Math.random().toString(36).slice(2, 9)}`;
}

function cargoDesdeDestino(dest: DestinoInterior, fecha: string): CargoDraft & { key: string } {
  return {
    key: uid(),
    id: null,
    fecha,
    tipo: "otras",
    concepto: `Salida al interior — ${dest.nombre}`,
    concepto_codigo: CODIGO_SALIDA,
    monto: dest.monto,
    borrar: false,
  };
}

function destinoIdDesdeConcepto(concepto: string): string {
  const fold = concepto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  for (const d of TARIFAS_SALIDA_INTERIOR) {
    if (fold.includes(d.nombre.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())) {
      return d.id;
    }
  }
  return TARIFAS_SALIDA_INTERIOR[0]?.id ?? "penonome";
}

function labelCuota(f: FrecuenciaAcuerdo): string {
  switch (f) {
    case "domingo":
      return "Cuota domingo";
    case "semana":
      return "Cuota / semana";
    case "quincena":
      return "Cuota / quincena";
    case "mes":
      return "Cuota / mes";
    case "fecha":
      return "Monto (fecha)";
    default:
      return "Cuota / día";
  }
}

function hintFrecuencia(f: FrecuenciaAcuerdo): string | null {
  switch (f) {
    case "dia":
      return "Lun–sáb cobra la cuota diaria. El domingo cobra la cuota domingo solo si la ponés. En 0, el domingo entra nada más si la cuota de ayer quedó sin pagar. Empieza vacío = desde hoy; con fecha, antes de ese día no se cobra.";
    case "domingo":
      return "Solo se suma al cobro los domingos.";
    case "semana":
      return "Se cobra una vez por semana, el día que elijas.";
    case "quincena":
      return "Se cobra ese día del mes y 15 días después (o el 1 y el 15 si no hay fecha).";
    case "mes":
      return "Se cobra ese día de cada mes.";
    case "fecha":
      return "Solo ese día (una vez). Si la cuota es 0, pide todo el saldo.";
    default:
      return null;
  }
}

const TIPOS_CARGO = [
  { value: "otras", label: "Otro" },
  { value: "multa", label: "Multa / recargo" },
  { value: "panapass", label: "Panapass" },
  { value: "afiliacion", label: "Abono inicial" },
  { value: "siniestro", label: "Siniestro" },
  { value: "ajuste", label: "Ajuste" },
  { value: "exceso_km", label: "Exceso km" },
  { value: "acuerdo", label: "Cargo de acuerdo" },
];

const PRESETS: { label: string; tipo: string; concepto: string; codigo: string | null }[] = [
  { label: "Mantenimiento", tipo: "otras", concepto: "Mantenimiento", codigo: "124" },
  { label: "Acuerdo / arreglo", tipo: "otras", concepto: "Acuerdo de pago", codigo: null },
  { label: "Panapass", tipo: "panapass", concepto: "Panapass", codigo: "PANAPASS" },
  { label: "Domingo", tipo: "otras", concepto: "Domingo", codigo: "DOMINGOS" },
  { label: "Multa no pago", tipo: "multa", concepto: "Pago después de las 7 PM", codigo: "PAGO_TARDE" },
  { label: "Recargo Cierre semana", tipo: "multa", concepto: "Recargo Cierre semana", codigo: "CIERRE_SEMANA" },
  { label: "Negociación / ajuste", tipo: "ajuste", concepto: "Ajuste / negociación", codigo: null },
  { label: "Exceso de km", tipo: "exceso_km", concepto: "Exceso de kilometraje", codigo: "122" },
  { label: "Recogida de vehículo", tipo: "otras", concepto: "Recogida de vehículo", codigo: "RECOGIDA" },
];

export function EditorLedger({
  contratoId,
  onCancel,
  onSaved,
}: {
  contratoId: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [letra, setLetra] = useState(0);
  const [numTotal, setNumTotal] = useState<string>("");
  const [pagadas, setPagadas] = useState<string>("");
  const [prioridad, setPrioridad] = useState("menor");
  const [cargos, setCargos] = useState<(CargoDraft & { key: string })[]>([]);
  const [acuerdos, setAcuerdos] = useState<(AcuerdoDraft & { key: string })[]>([]);

  const cargar = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await cargarLedgerEditable(contratoId);
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    applyLedger(res.data);
  }, [contratoId]);

  function applyLedger(data: LedgerEditable) {
    setLetra(data.letraDiaria);
    setNumTotal(data.numCuotasTotal != null ? String(data.numCuotasTotal) : "");
    setPagadas(data.cuotasPagadas != null ? String(data.cuotasPagadas) : "");
    setPrioridad(data.prioridadAbono || "menor");
    setCargos(
      data.cargos.map((c) => ({
        key: c.id,
        id: c.id,
        fecha: c.fecha,
        tipo: c.tipo,
        concepto: c.concepto,
        concepto_codigo: c.concepto_codigo,
        monto: c.monto,
        cubierto: c.cubierto ?? 0,
        monto_diario: c.monto_diario ?? null,
        monto_domingo: c.monto_domingo ?? null,
        modo_cobro: c.modo_cobro ?? null,
        borrar: false,
      })),
    );
    setAcuerdos(
      data.acuerdos.map((a) => ({
        key: a.id,
        id: a.id,
        tipo: a.tipo,
        descripcion: a.descripcion,
        comentario: a.comentario ?? "",
        saldo: a.saldo,
        cuota_diaria: a.cuota_diaria,
        cuota_domingo: a.cuota_domingo,
        monto_total: a.monto_total,
        activo: a.activo,
        frecuencia: a.frecuencia ?? "dia",
        fecha_especifica: a.fecha_especifica ?? null,
        motivo_cierre: a.motivo_cierre ?? "",
        cerrado_at: a.cerrado_at ?? null,
        yaInactivo: a.yaInactivo ?? false,
        borrar: false,
      })),
    );
  }

  useEffect(() => {
    void cargar();
  }, [cargar]);

  function addCargo(preset?: (typeof PRESETS)[number]) {
    const hoy = hoyPanama();
    setCargos((prev) => [
      {
        key: uid(),
        id: null,
        fecha: hoy,
        tipo: preset?.tipo ?? "otras",
        concepto: preset?.concepto ?? "",
        concepto_codigo: preset?.codigo ?? null,
        monto: 0,
        monto_diario:
          preset &&
          esCargoConCuota({ tipo: preset.tipo, concepto: preset.concepto, concepto_codigo: preset.codigo })
            ? 0
            : null,
        monto_domingo:
          preset &&
          esCargoConCuota({ tipo: preset.tipo, concepto: preset.concepto, concepto_codigo: preset.codigo })
            ? 0
            : null,
        modo_cobro:
          preset &&
          esCargoConCuota({ tipo: preset.tipo, concepto: preset.concepto, concepto_codigo: preset.codigo })
            ? "diario"
            : null,
        borrar: false,
      },
      ...prev,
    ]);
  }

  function addSalidaInterior() {
    const dest = TARIFAS_SALIDA_INTERIOR[0]!;
    setCargos((prev) => [cargoDesdeDestino(dest, hoyPanama()), ...prev]);
  }

  function setDestinoSalida(key: string, destinoId: string) {
    const dest =
      TARIFAS_SALIDA_INTERIOR.find((d) => d.id === destinoId) ?? TARIFAS_SALIDA_INTERIOR[0]!;
    setCargos((prev) =>
      prev.map((x) =>
        x.key === key
          ? {
              ...x,
              concepto_codigo: CODIGO_SALIDA,
              tipo: "otras",
              concepto: `Salida al interior — ${dest.nombre}`,
              monto: dest.monto,
            }
          : x,
      ),
    );
  }

  function addAcuerdo() {
    setAcuerdos((prev) => [
      {
        key: uid(),
        id: null,
        tipo: "otro",
        descripcion: "Acuerdo de pago",
        comentario: "",
        saldo: 0,
        cuota_diaria: 5,
        cuota_domingo: 0,
        monto_total: 0,
        activo: true,
        frecuencia: "dia",
        fecha_especifica: null,
        motivo_cierre: "",
        cerrado_at: null,
        borrar: false,
      },
      ...prev,
    ]);
  }

  function addExtension() {
    setAcuerdos((prev) => [
      {
        key: uid(),
        id: null,
        tipo: "otro",
        descripcion: descripcionExtension("seguro_menor"),
        comentario: "",
        saldo: 0,
        cuota_diaria: 5,
        cuota_domingo: 0,
        monto_total: 0,
        activo: true,
        frecuencia: "dia",
        fecha_especifica: null,
        motivo_cierre: "",
        cerrado_at: null,
        borrar: false,
      },
      ...prev,
    ]);
  }

  async function confirmarYGuardar() {
    setSaving(true);
    setError(null);
    const res = await guardarLedgerEditable({
      contratoId,
      letraDiaria: letra,
      numCuotasTotal: numTotal.trim() === "" ? null : Number(numTotal),
      cuotasPagadas: pagadas.trim() === "" ? null : Number(pagadas),
      cargos: cargos.map(({ key: _k, ...c }) => c),
      acuerdos: acuerdos.map(({ key: _k, ...a }) => a),
      prioridadAbono: prioridad,
    });
    setSaving(false);
    setConfirmar(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onSaved();
  }

  if (loading) {
    return <p className="px-5 py-8 text-sm text-muted">Cargando cuenta editable…</p>;
  }

  const cargosVivos = cargos.filter((c) => !c.borrar);
  const acuerdosVivos = acuerdos;

  return (
    <div className="space-y-5 px-5 py-5">
      <div className="rounded-xl bg-azul-wash px-3.5 py-3 text-sm text-azul">
        Acá corregís lo que arma el extracto: letra, cargos (mant., domingo, multas…) y acuerdos.
        Guardá solo cuando los números cuadren — el panel se actualiza al instante.
      </div>

      {error && (
        <p className="rounded-lg bg-rojo-wash px-3 py-2 text-sm text-rojo">{error}</p>
      )}

      <section>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
          Contrato
        </h3>
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted">Letra diaria</span>
            <input
              type="number"
              step="0.01"
              min="0"
              className={INPUT}
              value={letra}
              onChange={(e) => setLetra(Number(e.target.value) || 0)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted">Cuotas totales</span>
            <input
              type="number"
              step="1"
              min="0"
              className={INPUT}
              value={numTotal}
              onChange={(e) => setNumTotal(e.target.value)}
              placeholder="—"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted">Cuotas pagadas</span>
            <input
              type="number"
              step="0.01"
              min="0"
              className={INPUT}
              value={pagadas}
              onChange={(e) => setPagadas(e.target.value)}
              placeholder="—"
            />
          </label>
          <label className="flex flex-col gap-1 col-span-3">
            <span className="text-[11px] text-muted">Después del recargo, abonar</span>
            <select className={INPUT} value={prioridad} onChange={(e) => setPrioridad(e.target.value)}>
              <option value="menor">El de menor valor</option>
              <option value="acuerdo">Acuerdo de pago</option>
              <option value="mantenimiento">Mantenimiento</option>
              <option value="domingo">Domingo</option>
              <option value="panapass">Panapass</option>
              <option value="exceso">Exceso de km</option>
              <option value="ajuste">Negociación / ajuste</option>
            </select>
          </label>
        </div>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            Cargos en cuenta
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => addCargo(p)}
                className="rounded-lg px-2 py-1 text-[11px] font-medium text-muted ring-1 ring-line hover:bg-surface-2 hover:text-ink"
              >
                + {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={addSalidaInterior}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-muted ring-1 ring-line hover:bg-surface-2 hover:text-ink"
            >
              + Salida interior
            </button>
            <button
              type="button"
              onClick={() => addCargo()}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-ink ring-1 ring-line hover:bg-surface-2"
            >
              + Otro
            </button>
          </div>
        </div>

        {cargosVivos.length === 0 ? (
          <p className="py-3 text-sm text-muted">
            No hay cargos pendientes. Lo ya cruzado con un pago no se lista acá.
          </p>
        ) : (
          <ul className="space-y-2">
            {cargos.map((c) =>
              c.borrar ? null : (
                <li
                  key={c.key}
                  className="rounded-xl bg-surface-2/60 p-3 ring-1 ring-line"
                >
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {c.concepto_codigo === CODIGO_SALIDA ? (
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-[11px] text-muted">Destino (salida interior)</span>
                        <select
                          className={SELECT}
                          value={destinoIdDesdeConcepto(c.concepto)}
                          onChange={(e) => setDestinoSalida(c.key, e.target.value)}
                        >
                          {TARIFAS_SALIDA_INTERIOR.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.nombre} (${d.monto})
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-[11px] text-muted">Concepto</span>
                        <input
                          className={INPUT}
                          value={c.concepto}
                          onChange={(e) =>
                            setCargos((prev) =>
                              prev.map((x) =>
                                x.key === c.key ? { ...x, concepto: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted">
                        {esCargoConCuota(c) ? "Saldo" : "Monto"}
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        className={INPUT}
                        value={c.monto}
                        onChange={(e) =>
                          setCargos((prev) =>
                            prev.map((x) =>
                              x.key === c.key
                                ? { ...x, monto: Number(e.target.value) || 0 }
                                : x,
                            ),
                          )
                        }
                      />
                    </label>
                    {esCargoConCuota(c) && (
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-[11px] text-muted">Cómo se cobra</span>
                        <select
                          className={SELECT}
                          value={c.modo_cobro === "fecha" ? "fecha" : "diario"}
                          onChange={(e) => {
                            const modo = e.target.value === "fecha" ? "fecha" : "diario";
                            setCargos((prev) =>
                              prev.map((x) =>
                                x.key === c.key
                                  ? {
                                      ...x,
                                      modo_cobro: modo,
                                      monto_diario: modo === "fecha" ? null : (x.monto_diario ?? 0),
                                      monto_domingo: modo === "fecha" ? null : (x.monto_domingo ?? 0),
                                    }
                                  : x,
                              ),
                            );
                          }}
                        >
                          <option value="diario">Diario y domingo</option>
                          <option value="fecha">En una fecha</option>
                        </select>
                      </label>
                    )}
                    {esCargoConCuota(c) && c.modo_cobro !== "fecha" && (
                      <>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted">Diario</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            className={INPUT}
                            value={c.monto_diario ?? 0}
                            onChange={(e) => {
                              const diario = Number(e.target.value) || 0;
                              setCargos((prev) =>
                                prev.map((x) => (x.key === c.key ? { ...x, monto_diario: diario } : x)),
                              );
                            }}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted">Domingo</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            className={INPUT}
                            value={c.monto_domingo ?? 0}
                            onChange={(e) => {
                              const domingo = Number(e.target.value) || 0;
                              setCargos((prev) =>
                                prev.map((x) => (x.key === c.key ? { ...x, monto_domingo: domingo } : x)),
                              );
                            }}
                          />
                        </label>
                      </>
                    )}
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted">
                        {esCargoConCuota(c)
                          ? c.modo_cobro === "fecha"
                            ? "Se cobra el"
                            : "Empieza"
                          : "Fecha"}
                      </span>
                      <input
                        type="date"
                        className={INPUT}
                        value={c.fecha}
                        onChange={(e) =>
                          setCargos((prev) =>
                            prev.map((x) => (x.key === c.key ? { ...x, fecha: e.target.value } : x)),
                          )
                        }
                      />
                    </label>
                    {c.concepto_codigo !== CODIGO_SALIDA && (
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-[11px] text-muted">Tipo</span>
                        <select
                          className={INPUT}
                          value={c.tipo}
                          onChange={(e) => {
                            const tipo = e.target.value;
                            setCargos((prev) =>
                              prev.map((x) => {
                                if (x.key !== c.key) return x;
                                const next = { ...x, tipo };
                                if (!esCargoConCuota(next)) {
                                  return { ...next, monto_diario: null, monto_domingo: null, modo_cobro: null };
                                }
                                return {
                                  ...next,
                                  monto_diario: x.modo_cobro === "fecha" ? null : (x.monto_diario ?? 0),
                                  monto_domingo: x.modo_cobro === "fecha" ? null : (x.monto_domingo ?? 0),
                                  modo_cobro: x.modo_cobro === "fecha" ? "fecha" : "diario",
                                };
                              }),
                            );
                          }}
                        >
                          {TIPOS_CARGO.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {c.concepto_codigo === CODIGO_SALIDA && (
                      <p className="col-span-2 text-[11px] text-muted sm:col-span-4">
                        Tarifa de permiso para salir al interior. Se suma a lo debido del día.
                      </p>
                    )}
                    {esCargoConCuota(c) && (
                      <p className="col-span-2 text-[11px] text-muted sm:col-span-4">
                        {c.modo_cobro === "fecha"
                          ? "Ese día entra el saldo completo. Antes no se cobra y no abre la letra de hoy."
                          : "Antes de Empieza no entra al cobro y no abre la letra de hoy. Desde ese día el cobro usa el saldo completo."}
                      </p>
                    )}
                    <div className="flex items-end sm:col-span-2">
                      <button
                        type="button"
                        onClick={() =>
                          setCargos((prev) =>
                            prev.map((x) =>
                              x.key === c.key ? { ...x, borrar: true } : x,
                            ),
                          )
                        }
                        className="rounded-lg px-3 py-2 text-sm text-rojo ring-1 ring-rojo/30 hover:bg-rojo-wash"
                      >
                        Quitar
                      </button>
                    </div>
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            Extensión y acuerdos
          </h3>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={addExtension}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-ink ring-1 ring-line hover:bg-surface-2"
            >
              + Extensión
            </button>
            <button
              type="button"
              onClick={addAcuerdo}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-ink ring-1 ring-line hover:bg-surface-2"
            >
              + Acuerdo
            </button>
          </div>
        </div>
        <p className="mb-3 text-[11px] text-muted">
          La extensión lleva motivo (seguro menor de edad, área geográfica, beneficiario adicional o piratería) y se cobra igual que un acuerdo: saldo, cada cuánto y cuota. En cada acuerdo de pago poné un comentario de qué es (choque, deducible…). Para suspenderlo o quitarlo, el motivo de cierre es obligatorio (ej. absolución).
        </p>
        {acuerdosVivos.length === 0 ? (
          <p className="py-3 text-sm text-muted">Sin acuerdos activos.</p>
        ) : (
          <ul className="space-y-2">
            {acuerdos.map((a) => (
                <li
                  key={a.key}
                  className={`rounded-xl p-3 ring-1 ${
                    a.borrar || !a.activo
                      ? "bg-rojo-wash/40 ring-rojo/25"
                      : "bg-surface-2/60 ring-line"
                  }`}
                >
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-[11px] text-muted">
                        {esExtension(a.descripcion) ? "Motivo" : "Descripción"}
                      </span>
                      {esExtension(a.descripcion) ? (
                        <select
                          className={SELECT}
                          value={motivoDeExtension(a.descripcion) ?? "seguro_menor"}
                          onChange={(e) => {
                            const motivo = e.target.value as MotivoExtension;
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key ? { ...x, descripcion: descripcionExtension(motivo) } : x,
                              ),
                            );
                          }}
                        >
                          {MOTIVOS_EXTENSION.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          className={INPUT}
                          value={a.descripcion}
                          onChange={(e) =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key ? { ...x, descripcion: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      )}
                    </label>
                    {!esExtension(a.descripcion) && (
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-[11px] text-muted">Comentario (de qué es)</span>
                        <input
                          className={INPUT}
                          value={a.comentario}
                          placeholder="Ej. choque 27-oct, parte 52078"
                          onChange={(e) =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key ? { ...x, comentario: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted">
                        {esExtension(a.descripcion) ? "Saldo" : "Saldo del acuerdo"}
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        className={INPUT}
                        value={a.saldo}
                        onChange={(e) =>
                          setAcuerdos((prev) =>
                            prev.map((x) =>
                              x.key === a.key
                                ? {
                                    ...x,
                                    saldo: Number(e.target.value) || 0,
                                    monto_total: totalAlCambiarSaldo({
                                      id: x.id,
                                      montoTotal: x.monto_total,
                                      saldoNuevo: Number(e.target.value) || 0,
                                    }),
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted">Cada</span>
                      <select
                        className={SELECT}
                        value={a.frecuencia ?? "dia"}
                        onChange={(e) => {
                          const frecuencia = e.target.value as FrecuenciaAcuerdo;
                          setAcuerdos((prev) =>
                            prev.map((x) => {
                              if (x.key !== a.key) return x;
                              let fecha_especifica = x.fecha_especifica;
                              if (frecuencia === "semana") {
                                fecha_especifica =
                                  x.frecuencia === "semana" && x.fecha_especifica
                                    ? x.fecha_especifica
                                    : anclaPorDefecto("semana");
                              } else if (
                                frecuencia !== "dia" &&
                                frecuencia !== "domingo" &&
                                !fecha_especifica
                              ) {
                                fecha_especifica = hoyPanama();
                              }
                              return { ...x, frecuencia, fecha_especifica };
                            }),
                          );
                        }}
                      >
                        {FRECUENCIAS_ACUERDO.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted">
                        {labelCuota(a.frecuencia ?? "dia")}
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        className={INPUT}
                        value={a.cuota_diaria}
                        onChange={(e) =>
                          setAcuerdos((prev) =>
                            prev.map((x) =>
                              x.key === a.key
                                ? { ...x, cuota_diaria: Number(e.target.value) || 0 }
                                : x,
                            ),
                          )
                        }
                      />
                    </label>
                    {((a.frecuencia ?? "dia") === "dia" || (a.frecuencia ?? "dia") === "domingo") && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted">Empieza</span>
                        <input
                          type="date"
                          className={INPUT}
                          value={(a.fecha_especifica ?? "").slice(0, 10)}
                          onChange={(e) =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key
                                  ? { ...x, fecha_especifica: e.target.value || null }
                                  : x,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                    {(a.frecuencia ?? "dia") === "dia" && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted">Los domingos</span>
                        <input
                          type="number"
                          step="0.01"
                          className={INPUT}
                          value={a.cuota_domingo}
                          onChange={(e) =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key
                                  ? { ...x, cuota_domingo: Number(e.target.value) || 0 }
                                  : x,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                    {(a.frecuencia ?? "dia") === "semana" && (
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted">Día de la semana</span>
                        <select
                          className={SELECT}
                          value={diaSemanaDeAncla(a.fecha_especifica)}
                          onChange={(e) => {
                            const dia = Number(e.target.value);
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key
                                  ? {
                                      ...x,
                                      fecha_especifica: fechaConDiaSemana(hoyPanama(), dia),
                                    }
                                  : x,
                              ),
                            );
                          }}
                        >
                          {DIAS_SEMANA.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {((a.frecuencia ?? "dia") === "quincena" ||
                      (a.frecuencia ?? "dia") === "mes" ||
                      (a.frecuencia ?? "dia") === "fecha") && (
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-[11px] text-muted">
                          {(a.frecuencia ?? "dia") === "fecha"
                            ? "Fecha de cobro"
                            : (a.frecuencia ?? "dia") === "quincena"
                              ? "Fecha ancla (día del mes)"
                              : "Día del mes (elegí cualquier fecha con ese día)"}
                        </span>
                        <input
                          type="date"
                          className={INPUT}
                          value={a.fecha_especifica ?? ""}
                          onChange={(e) =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key
                                  ? {
                                      ...x,
                                      fecha_especifica: e.target.value || null,
                                    }
                                  : x,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                    <p className="col-span-2 text-[11px] text-muted sm:col-span-4">
                      {resumenFrecuencia(a)}
                      {hintFrecuencia(a.frecuencia ?? "dia")
                        ? ` · ${hintFrecuencia(a.frecuencia ?? "dia")}`
                        : ""}
                    </p>
                    <label className="flex items-center gap-2 pt-2 text-sm">
                      <input
                        type="checkbox"
                        checked={a.activo && !a.borrar}
                        onChange={(e) =>
                          setAcuerdos((prev) =>
                            prev.map((x) =>
                              x.key === a.key
                                ? {
                                    ...x,
                                    activo: e.target.checked,
                                    borrar: e.target.checked ? false : x.borrar,
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                      Activo
                    </label>
                    {a.yaInactivo && !a.activo && !a.borrar && (
                      <p className="text-[11px] text-muted sm:col-span-4">
                        Sigue con saldo y no entra al cobro. Marcá Activo para que vuelva.
                      </p>
                    )}
                    <div className="flex items-end gap-2">
                      {a.borrar || !a.activo ? (
                        <button
                          type="button"
                          onClick={() =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key
                                  ? { ...x, borrar: false, activo: true, motivo_cierre: "" }
                                  : x,
                              ),
                            )
                          }
                          className="rounded-lg px-3 py-2 text-sm text-ink ring-1 ring-line hover:bg-surface-2"
                        >
                          Deshacer
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key
                                  ? { ...x, borrar: true, activo: false }
                                  : x,
                              ),
                            )
                          }
                          className="rounded-lg px-3 py-2 text-sm text-rojo ring-1 ring-rojo/30 hover:bg-rojo-wash"
                        >
                          Suspender
                        </button>
                      )}
                    </div>
                    {(a.borrar || (!a.activo && !a.yaInactivo)) && (
                      <label className="flex flex-col gap-1 sm:col-span-4">
                        <span className="text-[11px] text-muted">Motivo de cierre / suspensión (obligatorio)</span>
                        <textarea
                          className={`${INPUT} min-h-[4rem] resize-y`}
                          value={a.motivo_cierre}
                          placeholder="Ej. Absolución en audiencia: se suspende el acuerdo del choque."
                          onChange={(e) =>
                            setAcuerdos((prev) =>
                              prev.map((x) =>
                                x.key === a.key ? { ...x, motivo_cierre: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                  </div>
                </li>
            ))}
          </ul>
        )}
      </section>

      <div className="sticky bottom-0 -mx-5 flex flex-col gap-2 border-t border-line bg-surface px-5 pt-4 sm:flex-row">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="flex-1 rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-50"
        >
          Volver al resumen
        </button>
        <button
          type="button"
          onClick={() => setConfirmar(true)}
          disabled={saving}
          className="flex-1 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
        >
          Guardar cambios
        </button>
      </div>

      {confirmar && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/50"
            aria-label="Cerrar confirmación"
            onClick={() => !saving && setConfirmar(false)}
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-ledger-title"
            className="relative z-10 w-full max-w-sm rounded-xl bg-surface p-5 shadow-xl ring-1 ring-line"
          >
            <h4 id="confirm-ledger-title" className="text-base font-semibold tracking-tight">
              ¿Guardar estos cambios?
            </h4>
            <p className="mt-2 text-sm text-muted">
              Se actualizará de inmediato la base de datos (cargos, acuerdos y letra). Revisá que
              no sea un error antes de confirmar.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmar(false)}
                className="flex-1 rounded-lg bg-white px-4 py-2.5 text-sm font-medium ring-1 ring-line hover:bg-surface-2 disabled:opacity-50"
              >
                No, volver
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void confirmarYGuardar()}
                className="flex-1 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
              >
                {saving ? "Guardando…" : "Sí, guardar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
