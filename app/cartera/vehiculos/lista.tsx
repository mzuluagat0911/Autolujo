"use client";

import { useEffect, useMemo, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { StatusChip, FiltersBar, EmptyState } from "@/components/kit";
import { KmTableroEditor } from "@/components/km-tablero-editor";
import { siglaEmpresa } from "@/lib/cartera/empresa";
import {
  guardarEdicionMasiva,
  guardarIdentidadCarro,
  archivarCasoCarro,
  completarPlacasDesdeDiacor,
  actualizarKmHoy,
  rellenarKmDelMes,
  descuentosLetraDelCarro,
  guardarDescuentoLetra,
  quitarDescuentoLetraAction,
} from "./actions";

export type FilaVehiculo = {
  id: string;
  numero: string;
  placa: string | null;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  chasis: string | null;
  numero_motor: string | null;
  tipo: string | null;
  color: string | null;
  km_actual: number | null;
  gps_id: string | null;
  panapass: string | null;
  estado: string;
  /** Chapistería, mantenimiento o colisión, si la pausa está abierta. */
  pausaEstado: string | null;
  pausaDesde: string | null;
  /** Día en que vuelve a productivo. Vacío si todavía no tiene fecha. */
  pausaHasta: string | null;
  /** Primer día sin letra diaria, si el carro está entregado. */
  devueltoDesde: string | null;
  /** Primer día sin letra diaria, si el carro está improductivo. */
  inactivoDesde: string | null;
  /** Primer día en que vuelve la letra. Vacío si sigue sin fecha. */
  inactivoHasta: string | null;
  empresa: string | null;
  cliente: string | null;
  clienteId: string | null;
  celular: string | null;
  letra: number | null;
  contratoId: string | null;
  kmMes: number | null;
  kmHoy: number | null;
  alertaGps: string | null;
  ultimoVistoAt: string | null;
  ultimoVistoZona: string | null;
  ultimoVistoDir: string | null;
  salida: {
    destino: string;
    fecha: string | null;
    fechaHasta: string | null;
    fueraTabla: boolean;
    estadoAval: string;
    estadoPago: string | null;
    gpsEstado: string | null;
  } | null;
};

const ESTADOS: Record<string, string> = {
  activo: "Activo",
  mantenimiento: "Mantenimiento",
  mecanica: "Mecánica",
  chapisteria: "Chapistería",
  colision: "Colisión",
  grua: "Grúa",
  alistamiento: "Alistamiento",
  almacenamiento: "Almacenamiento",
  por_entregar: "Por entregar",
  improductivo: "Improductivo",
  entregado: "Entregado",
  perdida_total: "Pérdida total",
  terminacion: "Terminación de contrato",
  pagado: "Carro pagado",
};

const OPCIONES_ESTADO = [
  "activo",
  "mantenimiento",
  "mecanica",
  "chapisteria",
  "colision",
  "grua",
  "alistamiento",
  "almacenamiento",
  "por_entregar",
  "improductivo",
  "entregado",
  "perdida_total",
  "terminacion",
  "pagado",
];

function estadoMostrado(v: { estado: string; pausaEstado: string | null }): string {
  return v.pausaEstado ?? v.estado;
}

function estadoTone(e: string): "good" | "warn" | "crit" | "neutral" {
  if (e === "activo") return "good";
  if (
    e === "mantenimiento" ||
    e === "chapisteria" ||
    e === "mecanica" ||
    e === "grua" ||
    e === "alistamiento" ||
    e === "almacenamiento"
  ) {
    return "warn";
  }
  if (e === "improductivo" || e === "colision" || e === "perdida_total") return "crit";
  return "neutral";
}

function fechaCorta(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function hoyInput(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Panama" }).format(new Date());
}

function money(n: number): string {
  return `$${Math.round(n).toLocaleString("es-PA")}`;
}

function fmtVisto(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("es-PA", {
      timeZone: "America/Panama",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
}

type Filtro = "en_flota" | "todos" | "fuera" | "alerta" | "sin_gps" | "salida" | "sin_contrato" | "exceso_km";

const FUERA_FLOTA = new Set(["entregado", "pagado", "perdida_total", "terminacion"]);

function enFlota(v: { estado: string }): boolean {
  return !FUERA_FLOTA.has(v.estado);
}

type Draft = { placa: string; gps_id: string; marca: string; modelo: string; anio: string };

export function ListaVehiculos({
  filas,
  topeKmMes,
}: {
  filas: FilaVehiculo[];
  topeKmMes: number;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("en_flota");
  const [estadoFiltro, setEstadoFiltro] = useState("todos");
  const [editando, setEditando] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [elegido, setElegido] = useState<FilaVehiculo | null>(null);
  const [pending, start] = useTransition();

  const sinKmMes = useMemo(
    () => filas.filter((v) => v.gps_id && (v.kmMes == null || v.kmMes === 0)).length,
    [filas],
  );

  function pasaLista(v: FilaVehiculo, cual: Filtro): boolean {
    if (cual === "en_flota" && !enFlota(v)) return false;
    if (cual === "fuera" && enFlota(v)) return false;
    if (cual === "sin_gps" && v.gps_id) return false;
    if (cual === "sin_contrato" && v.contratoId) return false;
    if (cual === "salida" && !v.salida) return false;
    if (cual === "exceso_km" && !(v.kmMes != null && v.kmMes > topeKmMes)) return false;
    if (cual === "alerta") {
      const mala =
        Boolean(v.alertaGps) ||
        v.salida?.gpsEstado === "desvio" ||
        v.salida?.gpsEstado === "sin_aval" ||
        (v.kmMes != null && v.kmMes > topeKmMes);
      if (!mala) return false;
    }
    return true;
  }

  const visibles = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return filas.filter((v) => {
      if (!pasaLista(v, filtro)) return false;
      if (estadoFiltro !== "todos" && estadoMostrado(v) !== estadoFiltro) return false;
      if (!needle) return true;
      const hay = [
        v.numero,
        v.placa,
        v.marca,
        v.modelo,
        v.empresa,
        v.cliente,
        v.chasis,
        v.numero_motor,
        v.color,
        v.tipo,
        v.gps_id,
        v.panapass,
        v.ultimoVistoZona,
        v.salida?.destino,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    });
  }, [filas, q, filtro, estadoFiltro, topeKmMes]);

  const chipsEstado = useMemo(() => {
    const enVista = filas.filter((v) => pasaLista(v, filtro));
    const cuentas = new Map<string, number>();
    for (const v of enVista) {
      const e = estadoMostrado(v);
      cuentas.set(e, (cuentas.get(e) ?? 0) + 1);
    }
    const orden = [
      ...OPCIONES_ESTADO.filter((id) => cuentas.has(id)),
      ...[...cuentas.keys()].filter((id) => !OPCIONES_ESTADO.includes(id)),
    ];
    return [
      { id: "todos", label: "Cualquier estado" },
      ...orden.map((id) => ({ id, label: ESTADOS[id] ?? id, count: cuentas.get(id) ?? 0 })),
    ];
  }, [filas, filtro, topeKmMes]);

  const chips: { id: Filtro; label: string; n: number }[] = [
    { id: "en_flota", label: "En flota", n: filas.filter(enFlota).length },
    { id: "todos", label: "Todos", n: filas.length },
    { id: "fuera", label: "Fuera de flota", n: filas.filter((v) => !enFlota(v)).length },
    {
      id: "alerta",
      label: "Con alerta",
      n: filas.filter(
        (v) =>
          Boolean(v.alertaGps) ||
          v.salida?.gpsEstado === "desvio" ||
          v.salida?.gpsEstado === "sin_aval" ||
          (v.kmMes != null && v.kmMes > topeKmMes),
      ).length,
    },
    { id: "salida", label: "Salida hoy", n: filas.filter((v) => v.salida).length },
    {
      id: "exceso_km",
      label: `+${topeKmMes.toLocaleString("es-PA")} km`,
      n: filas.filter((v) => v.kmMes != null && v.kmMes > topeKmMes).length,
    },
    { id: "sin_gps", label: "Sin GPS", n: filas.filter((v) => !v.gps_id).length },
    { id: "sin_contrato", label: "Sin contrato", n: filas.filter((v) => !v.contratoId).length },
  ];

  function entrarEdicion() {
    const d: Record<string, Draft> = {};
    for (const v of filas) {
      d[v.id] = {
        placa: v.placa ?? "",
        gps_id: v.gps_id ?? "",
        marca: v.marca ?? "",
        modelo: v.modelo ?? "",
        anio: v.anio != null ? String(v.anio) : "",
      };
    }
    setDrafts(d);
    setEditando(true);
    setMsg(null);
  }

  function guardar() {
    start(async () => {
      const cambios = filas
        .map((v) => {
          const d = drafts[v.id];
          if (!d) return null;
          const placa = d.placa.trim().toUpperCase() || null;
          const gps = d.gps_id.trim() || null;
          const marca = d.marca.trim() || null;
          const modelo = d.modelo.trim() || null;
          const anioRaw = d.anio.trim();
          const anio = anioRaw === "" ? null : Number(anioRaw);
          const anioOk = anio != null && Number.isFinite(anio) ? anio : null;
          if (
            placa === (v.placa ?? null) &&
            gps === (v.gps_id ?? null) &&
            marca === (v.marca ?? null) &&
            modelo === (v.modelo ?? null) &&
            anioOk === (v.anio ?? null)
          ) {
            return null;
          }
          return { id: v.id, placa, gps_id: gps, marca, modelo, anio: anioOk };
        })
        .filter(Boolean) as {
        id: string;
        placa: string | null;
        gps_id: string | null;
        marca: string | null;
        modelo: string | null;
        anio: number | null;
      }[];

      if (cambios.length === 0) {
        setMsg("No hay cambios.");
        setEditando(false);
        return;
      }
      const r = await guardarEdicionMasiva(cambios);
      setMsg(r.msg);
      if (r.ok) setEditando(false);
    });
  }

  function placasDiacor() {
    start(async () => {
      const r = await completarPlacasDesdeDiacor();
      setMsg(r.msg);
      if (r.ok) router.refresh();
    });
  }

  function syncKmHoy() {
    start(async () => {
      const r = await actualizarKmHoy();
      setMsg(r.msg);
      if (r.ok) router.refresh();
    });
  }

  function syncKmMes() {
    start(async () => {
      setMsg("Rellenando el mes desde Diacor… puede tardar un minuto.");
      const r = await rellenarKmDelMes();
      setMsg(r.msg);
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="mt-8 space-y-4">
      <FiltersBar
        search={{ value: q, onChange: setQ }}
        searchPlaceholder="Buscar carro, placa, chasis, motor, cliente…"
        chipGroups={[
          {
            chips: chips.map((c) => ({ id: c.id, label: c.label, count: c.n })),
            active: filtro,
            onChip: (id) => {
              const siguiente = id as Filtro;
              setFiltro(siguiente);
              if (estadoFiltro !== "todos" && !filas.some((v) => pasaLista(v, siguiente) && estadoMostrado(v) === estadoFiltro)) {
                setEstadoFiltro("todos");
              }
            },
          },
          {
            chips: chipsEstado,
            active: estadoFiltro,
            onChip: setEstadoFiltro,
          },
        ]}
        actions={
          <>
            <p className="text-sm text-muted">
              <span className="font-medium tabular-nums text-ink">{visibles.length}</span> de {filas.length}
            </p>
            {!editando ? (
              <>
                <button
                  type="button"
                  onClick={entrarEdicion}
                  className="rounded-lg bg-ink px-3 py-2 text-sm font-medium text-surface hover:bg-black"
                >
                  Editar en tabla
                </button>
                {/* Desktop: todas las acciones secundarias visibles */}
                <div className="hidden flex-wrap items-center gap-2 sm:flex">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={syncKmHoy}
                    className="rounded-lg px-3 py-2 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-50"
                    title="Guarda el km de hoy; el mes es la suma de los días"
                  >
                    {pending ? "…" : "Actualizar km"}
                  </button>
                  {sinKmMes > 40 && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={syncKmMes}
                      className="rounded-lg px-3 py-2 text-sm text-muted ring-1 ring-line hover:bg-surface-2 disabled:opacity-50"
                      title="Solo si faltan días del mes en gps_dias"
                    >
                      Rellenar mes
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={pending}
                    onClick={placasDiacor}
                    className="rounded-lg px-3 py-2 text-sm text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-50"
                  >
                    {pending ? "…" : "Placas Diacor"}
                  </button>
                  <a
                    href="/cartera/rastreo"
                    className="rounded-lg px-3 py-2 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
                  >
                    Mapa flota
                  </a>
                </div>
                {/* Móvil: secundarias detrás de «Más» */}
                <MasAccionesMovil
                  pending={pending}
                  sinKmMes={sinKmMes}
                  onKmHoy={syncKmHoy}
                  onKmMes={syncKmMes}
                  onPlacas={placasDiacor}
                />
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={pending}
                  onClick={guardar}
                  className="rounded-lg bg-ink px-3 py-2 text-sm font-medium text-surface hover:bg-black disabled:opacity-50"
                >
                  {pending ? "Guardando…" : "Guardar cambios"}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setEditando(false)}
                  className="rounded-lg px-3 py-2 text-sm text-muted ring-1 ring-line hover:bg-surface-2"
                >
                  Cancelar
                </button>
              </>
            )}
          </>
        }
      />

      {msg && <p className="text-sm text-muted">{msg}</p>}

      {elegido && (
        <PanelEditarCarro
          carro={elegido}
          onClose={() => setElegido(null)}
          onSaved={(texto) => {
            setElegido(null);
            setMsg(texto);
            // Carga limpia: un refresh RSC con el modal a medio cerrar
            // tiraba la página en blanco (client-side exception).
            window.location.assign(
              `/cartera/vehiculos?aviso=${encodeURIComponent(texto)}`,
            );
          }}
        />
      )}

      {visibles.length === 0 ? (
        <EmptyState title="Nada calza con ese filtro" hint="Probá otro chip o búsqueda." />
      ) : (
      <div className="overflow-x-auto rounded-xl bg-surface ring-1 ring-line">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[11px] font-medium uppercase tracking-wide text-muted">
              <th className="px-5 py-3">Carro</th>
              <th className="px-5 py-3">Placa</th>
              <th className="px-5 py-3">Vehículo</th>
              <th className="px-5 py-3">Arrendatario</th>
              <th className="px-5 py-3">Km</th>
              <th className="px-5 py-3">Km hoy</th>
              <th className="px-5 py-3">Km mes</th>
              <th className="px-5 py-3">GPS</th>
              <th className="px-5 py-3">Último visto</th>
              <th className="px-5 py-3">Estado</th>
              <th className="px-5 py-3">Hoy</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((v) => {
              const nombre = [v.marca, v.modelo].filter(Boolean).join(" ");
              const exceso = v.kmMes != null && v.kmMes > topeKmMes;
              const d = drafts[v.id] ?? {
                placa: v.placa ?? "",
                gps_id: v.gps_id ?? "",
                marca: v.marca ?? "",
                modelo: v.modelo ?? "",
                anio: v.anio != null ? String(v.anio) : "",
              };
              return (
                <tr key={v.id} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                  <td className="px-5 py-3 font-medium tabular-nums">
                    <button
                      type="button"
                      onClick={() => setElegido(v)}
                      className="text-left hover:underline"
                      title="Ficha del carro: chasis, motor, color y arrendatario"
                    >
                      {v.empresa ? `${siglaEmpresa(v.empresa)} · ` : ""}
                      {v.numero}
                    </button>
                  </td>
                  <td className="px-5 py-3">
                    {editando ? (
                      <input
                        value={d.placa}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [v.id]: { ...d, placa: e.target.value },
                          }))
                        }
                        className="w-24 rounded-md bg-paper px-2 py-1 font-mono text-xs ring-1 ring-line"
                        placeholder="AB1234"
                      />
                    ) : (
                      <span className="font-mono text-xs text-muted">{v.placa ?? "—"}</span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-muted">
                    {editando ? (
                      <div className="flex flex-wrap gap-1">
                        <input
                          value={d.marca}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [v.id]: { ...d, marca: e.target.value } }))
                          }
                          className="w-20 rounded-md bg-paper px-2 py-1 text-xs ring-1 ring-line"
                          placeholder="Marca"
                        />
                        <input
                          value={d.modelo}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [v.id]: { ...d, modelo: e.target.value } }))
                          }
                          className="w-24 rounded-md bg-paper px-2 py-1 text-xs ring-1 ring-line"
                          placeholder="Modelo"
                        />
                        <input
                          value={d.anio}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [v.id]: { ...d, anio: e.target.value } }))
                          }
                          className="w-14 rounded-md bg-paper px-2 py-1 text-xs ring-1 ring-line"
                          placeholder="Año"
                        />
                      </div>
                    ) : (
                      <>
                        {nombre || "—"}
                        {v.anio != null ? <span className="text-faint"> · {v.anio}</span> : null}
                      </>
                    )}
                    <FichaCorta v={v} />
                  </td>
                  <td className="px-5 py-3">
                    {v.cliente ? (
                      <div>
                        <p className="font-medium">{v.cliente}</p>
                        {v.celular ? (
                          <p className="font-mono text-xs text-muted">{v.celular}</p>
                        ) : (
                          <p className="text-xs text-ambar">Sin celular</p>
                        )}
                        {v.letra != null && (
                          <p className="text-xs text-muted">Letra {money(v.letra)}/día</p>
                        )}
                      </div>
                    ) : (
                      <span className="text-muted">Libre</span>
                    )}
                  </td>
                  <td className="px-5 py-3 tabular-nums text-muted">
                    {v.km_actual != null ? v.km_actual.toLocaleString("es-PA") : "—"}
                  </td>
                  <td
                    className={`px-5 py-3 tabular-nums ${
                      v.alertaGps === "exceso_km_dia"
                        ? "font-medium text-rojo"
                        : v.alertaGps === "sin_recorrido"
                          ? "text-ambar"
                          : "text-ink"
                    }`}
                  >
                    {v.kmHoy != null ? Math.round(v.kmHoy).toLocaleString("es-PA") : "—"}
                    {v.alertaGps === "exceso_km_dia" && (
                      <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-wide text-rojo">
                        +350
                      </span>
                    )}
                    {v.alertaGps === "sin_recorrido" && (
                      <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-wide text-ambar">
                        sin recorrido
                      </span>
                    )}
                  </td>
                  <td className={`px-5 py-3 tabular-nums ${exceso ? "font-medium text-rojo" : "text-muted"}`}>
                    {v.kmMes != null ? Math.round(v.kmMes).toLocaleString("es-PA") : "—"}
                    {exceso ? (
                      <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-wide text-rojo">
                        sobre {topeKmMes.toLocaleString("es-PA")}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-5 py-3">
                    {editando ? (
                      <input
                        value={d.gps_id}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [v.id]: { ...d, gps_id: e.target.value },
                          }))
                        }
                        className="w-28 rounded-md bg-paper px-2 py-1 font-mono text-xs ring-1 ring-line"
                        placeholder="ID Diacor"
                      />
                    ) : !v.gps_id ? (
                      <StatusChip tone="neutral">Sin amarre</StatusChip>
                    ) : (
                      <Link
                        href="/cartera/rastreo"
                        className="font-mono text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
                      >
                        {v.gps_id}
                      </Link>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    {v.ultimoVistoAt ? (
                      <div>
                        <p className="tabular-nums text-xs text-ink">{fmtVisto(v.ultimoVistoAt)}</p>
                        <p className="text-xs text-muted">{v.ultimoVistoZona ?? "—"}</p>
                        {v.ultimoVistoDir && (
                          <p className="max-w-[12rem] truncate text-[11px] text-faint" title={v.ultimoVistoDir}>
                            {v.ultimoVistoDir}
                          </p>
                        )}
                      </div>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <StatusChip tone={estadoTone(estadoMostrado(v))}>
                      {ESTADOS[estadoMostrado(v)] ?? estadoMostrado(v)}
                      {v.devueltoDesde
                        ? ` · ${fechaCorta(v.devueltoDesde)}`
                        : v.inactivoDesde
                          ? v.inactivoHasta
                            ? ` · ${fechaCorta(v.inactivoDesde)} → ${fechaCorta(v.inactivoHasta)}`
                            : ` · ${fechaCorta(v.inactivoDesde)}`
                          : v.pausaDesde
                          ? v.pausaHasta
                            ? ` · ${fechaCorta(v.pausaDesde)} → ${fechaCorta(v.pausaHasta)}`
                            : ` · ${fechaCorta(v.pausaDesde)}`
                          : ""}
                    </StatusChip>
                  </td>
                  <td className="px-5 py-3">
                    <HoyChip v={v} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      <p className="text-xs text-muted">
        Carros no llama a Diacor en cada visita: el histórico y el amarre viven acá; el mapa en vivo en{" "}
        <Link href="/cartera/rastreo" className="underline-offset-2 hover:underline">
          Rastreo
        </Link>
        . El número abre la ficha: chasis, motor, color, tipo, placa, kilometraje del tablero y el arrendatario. Si el GPS se descontroló, el kilometraje se corrige ahí. La hoja de vida sigue en Operaciones.
      </p>
    </div>
  );
}

function PanelEditarCarro({
  carro,
  onClose,
  onSaved,
}: {
  carro: FilaVehiculo;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [numero, setNumero] = useState(carro.numero);
  const [placa, setPlaca] = useState(carro.placa ?? "");
  const [marca, setMarca] = useState(carro.marca ?? "");
  const [modelo, setModelo] = useState(carro.modelo ?? "");
  const [anio, setAnio] = useState(carro.anio != null ? String(carro.anio) : "");
  const [color, setColor] = useState(carro.color ?? "");
  const [tipo, setTipo] = useState(carro.tipo ?? "");
  const [chasis, setChasis] = useState(carro.chasis ?? "");
  const [motor, setMotor] = useState(carro.numero_motor ?? "");
  const [panapass, setPanapass] = useState(carro.panapass ?? "");
  const [nombre, setNombre] = useState(carro.cliente ?? "");
  const [celular, setCelular] = useState(carro.celular ?? "");
  const [genero, setGenero] = useState("");
  const [letra, setLetra] = useState(carro.letra != null ? String(carro.letra) : "");
  const [estado, setEstado] = useState(carro.pausaEstado ?? carro.estado);
  const [ingreso, setIngreso] = useState(carro.pausaDesde ?? "");
  const [activacion, setActivacion] = useState(carro.pausaHasta ?? "");
  const [devolucion, setDevolucion] = useState(carro.devueltoDesde ?? "");
  const [sucursal, setSucursal] = useState("juan_diaz");
  const [inactivoDesde, setInactivoDesde] = useState(carro.inactivoDesde ?? "");
  const [inactivoHasta, setInactivoHasta] = useState(carro.inactivoHasta ?? "");
  const [ultimaLetra, setUltimaLetra] = useState(hoyInput());
  const [bajaAbierta, setBajaAbierta] = useState(false);
  const [motivoBaja, setMotivoBaja] = useState("");
  const [sucursalBaja, setSucursalBaja] = useState("juan_diaz");
  const [err, setErr] = useState<string | null>(null);
  const enTaller =
    estado === "mantenimiento" ||
    estado === "chapisteria" ||
    estado === "colision" ||
    estado === "mecanica" ||
    estado === "grua";
  const entregado = estado === "entregado";
  const inactivo = estado === "improductivo";
  const salidaFlota = estado === "pagado" || estado === "perdida_total" || estado === "terminacion";
  const [pending, start] = useTransition();
  const [descValor, setDescValor] = useState("");
  const [descFecha, setDescFecha] = useState(hoyInput());
  const [descMotivo, setDescMotivo] = useState("");
  const [descErr, setDescErr] = useState<string | null>(null);
  const [descuentos, setDescuentos] = useState<{ id: string; fecha: string; monto: number; motivo: string }[]>([]);
  const [descPending, startDesc] = useTransition();
  const router = useRouter();
  const [kmAviso, setKmAviso] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    void descuentosLetraDelCarro(carro.id).then((rows) => {
      if (vivo) setDescuentos(rows);
    });
    return () => {
      vivo = false;
    };
  }, [carro.id]);

  function aplicarDescuento() {
    setDescErr(null);
    if (!carro.contratoId) {
      setDescErr("Este carro no tiene un contrato activo.");
      return;
    }
    const monto = Number(String(descValor).replace(",", "."));
    startDesc(async () => {
      const r = await guardarDescuentoLetra({
        vehiculoId: carro.id,
        contratoId: carro.contratoId!,
        fecha: descFecha,
        monto,
        motivo: descMotivo.trim(),
      });
      if (!r.ok) {
        setDescErr(r.msg);
        return;
      }
      setDescValor("");
      setDescMotivo("");
      setDescuentos(await descuentosLetraDelCarro(carro.id));
      onSaved(r.msg);
    });
  }

  function quitarDescuento(descuentoId: string) {
    setDescErr(null);
    if (!carro.contratoId) {
      setDescErr("Este carro no tiene un contrato activo.");
      return;
    }
    startDesc(async () => {
      const r = await quitarDescuentoLetraAction({
        vehiculoId: carro.id,
        contratoId: carro.contratoId!,
        descuentoId,
      });
      if (!r.ok) {
        setDescErr(r.msg);
        return;
      }
      setDescuentos(await descuentosLetraDelCarro(carro.id));
      onSaved(r.msg);
    });
  }
  const titulo = `${carro.empresa ? `${siglaEmpresa(carro.empresa)} · ` : ""}${carro.numero}`;

  function guardar(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (estado === "entregado" && !sucursal) {
      setErr("Indicá en qué sucursal se devolvió el carro.");
      return;
    }
    start(async () => {
      try {
        const r = await guardarIdentidadCarro({
          vehiculoId: carro.id,
          numero,
          placa,
          marca,
          modelo,
          anio,
          color,
          tipo,
          chasis,
          numero_motor: motor,
          panapass,
          clienteId: carro.clienteId,
          nombre: nombre.trim() || null,
          celular: celular.trim() || null,
          genero: genero || null,
          letra: Number(String(letra).replace(",", ".")) || null,
          estado,
          fechaIngreso: enTaller ? ingreso : null,
          fechaActivacion: enTaller ? activacion || null : null,
          fechaDevolucion: entregado ? devolucion : null,
          sucursal: entregado ? sucursal : null,
          fechaInactivacion: inactivo ? inactivoDesde : null,
          fechaCobroInactivacion: inactivo ? inactivoHasta || null : null,
        });
        if (!r.ok) {
          setErr(r.msg);
          return;
        }
        onSaved(r.msg);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "No pude guardar. Probá de nuevo.");
      }
    });
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="Cerrar"
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
      />
      <form
        onSubmit={guardar}
        className="relative z-10 m-4 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-surface p-5 ring-1 ring-line"
      >
        <h2 className="text-lg font-semibold tracking-tight">Ficha {titulo}</h2>
        <p className="mt-1 text-sm text-muted">
          {carro.clienteId
            ? "Chasis, motor y color salen en el contrato. Corregí el nombre o el celular si hay un error. Para pasar el carro a otra persona, archivá el caso: la deuda se queda y el agente se la sigue cobrando."
            : "Chasis, motor y color salen en el contrato. Si es cliente nuevo, dejanos nombre, género, WhatsApp y letra. Quedan el contrato y el chat enlazados."}
        </p>
        <div className="mt-5 grid gap-6 md:grid-cols-2">
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-ink">Datos del carro</h3>
            <Campo label="Número del carro *" value={numero} onChange={setNumero} required />
            <div className="grid grid-cols-2 gap-3">
              <Campo label="Placa" value={placa} onChange={setPlaca} mono placeholder="AB1234" />
              <Campo label="Año" value={anio} onChange={setAnio} placeholder="2024" inputMode="numeric" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Campo label="Marca" value={marca} onChange={setMarca} placeholder="Hyundai" />
              <Campo label="Modelo" value={modelo} onChange={setModelo} placeholder="Grand i10" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Campo label="Color" value={color} onChange={setColor} placeholder="Plateado" />
              <Campo label="Tipo" value={tipo} onChange={setTipo} placeholder="SEDAN" />
            </div>
            <Campo label="Nº de chasis" value={chasis} onChange={setChasis} mono placeholder="MALB241..." />
            <Campo label="Nº de motor" value={motor} onChange={setMotor} mono placeholder="G4LA..." />
            <Campo label="PanaPass" value={panapass} onChange={setPanapass} mono placeholder="Opcional" />
            <KmTableroEditor
              vehiculoId={carro.id}
              kmActual={carro.km_actual}
              onSaved={(texto) => {
                setKmAviso(texto);
                router.refresh();
              }}
            />
            {kmAviso ? <p className="text-sm text-muted">{kmAviso}</p> : null}
            <p className="text-xs text-muted">
              GPS {carro.gps_id ? <span className="font-mono text-ink">{carro.gps_id}</span> : "sin amarre"}
            </p>
          </section>
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-ink">Arrendatario y estado</h3>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Estado del carro
            </span>
            <select
              value={estado}
              onChange={(e) => {
                const next = e.target.value;
                setEstado(next);
                const pausa =
                  next === "mantenimiento" ||
                  next === "chapisteria" ||
                  next === "colision" ||
                  next === "mecanica" ||
                  next === "grua";
                if (pausa && !ingreso) setIngreso(hoyInput());
                if (next === "entregado" && !devolucion) setDevolucion(hoyInput());
                if (next === "improductivo" && !inactivoDesde) setInactivoDesde(hoyInput());
              }}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            >
              {OPCIONES_ESTADO.map((op) => (
                <option key={op} value={op}>
                  {ESTADOS[op]}
                </option>
              ))}
            </select>
          </label>
          {salidaFlota && (
            <p className="text-xs text-muted">
              {estado === "pagado"
                ? "El cliente queda con paz y salvo. El contrato se cierra y el carro sale de la flota: no se vuelve a asignar."
                : "El contrato se cierra, deja de correr la letra y el carro sale de la flota."}
            </p>
          )}
          {enTaller && (
            <>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Fecha de ingreso
              </span>
              <input
                required
                type="date"
                value={ingreso}
                onChange={(e) => setIngreso(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
              <span className="text-xs text-muted">
                Puede ser hoy, un día pasado o mañana. Hasta esa fecha se cobra normal.
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Fecha de activación
              </span>
              <input
                type="date"
                value={activacion}
                min={ingreso || undefined}
                onChange={(e) => setActivacion(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
              <span className="text-xs text-muted">
                El día que vuelve a productivo. Ese día corre otra vez la letra y el acuerdo. Si aún no se sabe, dejala vacía.
              </span>
            </label>
            </>
          )}
          {entregado && (
            <>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Fecha de devolución
              </span>
              <input
                required
                type="date"
                value={devolucion}
                onChange={(e) => setDevolucion(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
              <span className="text-xs text-muted">
                Desde ese día no se calcula letra diaria. Si queda deuda, se sigue cobrando hasta que pague o hasta que archives el caso.
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Sucursal de devolución *
              </span>
              <select
                required
                value={sucursal}
                onChange={(e) => setSucursal(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              >
                <option value="juan_diaz">Juan Díaz</option>
                <option value="chorrera">La Chorrera</option>
              </select>
              <span className="text-xs text-muted">
                Dónde se recibió el carro al sacarlo del cliente.
              </span>
            </label>
            </>
          )}
          {inactivo && (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  No cobrar desde
                </span>
                <input
                  required
                  type="date"
                  value={inactivoDesde}
                  onChange={(e) => setInactivoDesde(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
                <span className="text-xs text-muted">
                  Desde este día no corre la letra. La deuda que ya tenía se sigue cobrando.
                </span>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Cobrar desde
                </span>
                <input
                  type="date"
                  value={inactivoHasta}
                  min={inactivoDesde || undefined}
                  onChange={(e) => setInactivoHasta(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
                <span className="text-xs text-muted">
                  El día que vuelve la letra. Si todavía no se sabe, dejala vacía.
                </span>
              </label>
            </>
          )}
          {carro.clienteId ? (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Nombre del arrendatario *
                </span>
                <input
                  required
                  minLength={2}
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Celular / WhatsApp *
                </span>
                <input
                  required
                  inputMode="tel"
                  placeholder="+50761234567"
                  value={celular}
                  onChange={(e) => setCelular(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 font-mono text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Nombre del arrendatario
                </span>
                <input
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Si es cliente nuevo"
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Género</span>
                <select
                  value={genero}
                  onChange={(e) => setGenero(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                >
                  <option value="">Elegí…</option>
                  <option value="m">Masculino — Sr.</option>
                  <option value="f">Femenino — Sra.</option>
                </select>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Celular / WhatsApp
                </span>
                <input
                  inputMode="tel"
                  placeholder="+50761234567"
                  value={celular}
                  onChange={(e) => setCelular(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 font-mono text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Letra diaria
                </span>
                <input
                  inputMode="decimal"
                  placeholder="35"
                  value={letra}
                  onChange={(e) => setLetra(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm tabular-nums ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
            </>
          )}
          {carro.contratoId && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Última letra
              </span>
              <input
                type="date"
                required
                value={ultimaLetra}
                onChange={(e) => setUltimaLetra(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
              <span className="text-xs text-muted">
                Ese día entra la última cuota a la deuda. Después no se abre letra y el agente cobra ese saldo.
              </span>
            </label>
          )}
          </section>
        </div>
        <div className="mt-6 border-t border-line pt-5">
          <h3 className="text-sm font-semibold text-ink">Descuento de letra diaria</h3>
          <p className="mt-1 text-xs text-muted">
            Si el carro estuvo en taller o parado unas horas, bajá solo la letra de ese día. La letra del contrato sigue igual.
            {carro.letra != null ? ` La letra es ${money(carro.letra)}.` : ""}
          </p>
          {carro.contratoId ? (
            <div className="mt-4 space-y-4">
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Valor del descuento
                </span>
                <input
                  inputMode="decimal"
                  placeholder="15"
                  value={descValor}
                  onChange={(e) => setDescValor(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm tabular-nums ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Fecha del descuento
                </span>
                <input
                  type="date"
                  value={descFecha}
                  onChange={(e) => setDescFecha(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Motivo
                </span>
                <input
                  placeholder="Taller medio día"
                  value={descMotivo}
                  onChange={(e) => setDescMotivo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
              <button
                type="button"
                disabled={descPending}
                onClick={aplicarDescuento}
                className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
              >
                {descPending ? "Aplicando…" : "Aplicar descuento"}
              </button>
              {descErr && <p className="text-sm text-rojo">{descErr}</p>}
              {descuentos.length > 0 && (
                <ul className="space-y-2">
                  {descuentos.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink">
                      <span>
                        <span className="tabular-nums">{fechaCorta(d.fecha)}</span>
                        <span className="text-muted"> · </span>
                        <span className="tabular-nums font-medium">
                          {Number.isInteger(d.monto) ? money(d.monto) : `$${d.monto.toFixed(2)}`}
                        </span>
                        {d.motivo ? <span className="text-muted"> · {d.motivo}</span> : null}
                      </span>
                      <button
                        type="button"
                        disabled={descPending}
                        onClick={() => quitarDescuento(d.id)}
                        className="text-xs font-medium text-muted underline-offset-2 hover:text-ink hover:underline disabled:opacity-50"
                      >
                        Quitar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted">Hace falta un contrato activo para descontar la letra.</p>
          )}
        </div>
        {err && <p className="mt-3 text-sm text-rojo">{err}</p>}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={pending}
            className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
          >
            {pending ? "Guardando…" : "Guardar"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            className="rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
          >
            Cancelar
          </button>
          {carro.contratoId && (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(ultimaLetra)) {
                  setErr("Indicá la fecha de la última letra.");
                  return;
                }
                setErr(null);
                setBajaAbierta(true);
              }}
              className="rounded-lg px-4 py-2.5 text-sm font-medium text-rojo ring-1 ring-rojo/30 hover:bg-rojo-wash disabled:opacity-50"
            >
              Archivar y liberar el carro
            </button>
          )}
          <Link
            href={`/operaciones/hoja-vida/${carro.id}`}
            className="ml-auto text-sm text-muted underline-offset-2 hover:text-ink hover:underline"
          >
            Hoja de vida
          </Link>
        </div>
        {bajaAbierta && carro.contratoId && (
          <div className="mt-4 rounded-xl bg-rojo-wash p-4 ring-1 ring-rojo/30">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-rojo">
                Observación o motivo de la baja
              </span>
              <textarea
                rows={3}
                required
                value={motivoBaja}
                onChange={(e) => setMotivoBaja(e.target.value)}
                placeholder="Por qué deja de ser cliente"
                className="resize-y rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
            </label>
            <label className="mt-3 flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-rojo">
                Sucursal de devolución *
              </span>
              <select
                required
                value={sucursalBaja}
                onChange={(e) => setSucursalBaja(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              >
                <option value="juan_diaz">Juan Díaz</option>
                <option value="chorrera">La Chorrera</option>
              </select>
              <span className="text-xs text-muted">
                Dónde se recibió el carro al sacarlo del cliente. Entra al informe general.
              </span>
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  const quien = (carro.cliente ?? nombre).trim() || "este cliente";
                  const nota = motivoBaja.replace(/\s+/g, " ").trim();
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(ultimaLetra)) {
                    setErr("Indicá la fecha de la última letra.");
                    return;
                  }
                  if (nota.length < 3) {
                    setErr("Escribí la observación o el motivo de la baja.");
                    return;
                  }
                  if (!sucursalBaja) {
                    setErr("Indicá en qué sucursal se devolvió el carro.");
                    return;
                  }
                  const [anio, mes, dia] = ultimaLetra.split("-");
                  const ok = window.confirm(
                    `Archivar el caso de ${quien}. La última letra es el ${dia}/${mes}/${anio}. Motivo: ${nota}. Ese día queda en la deuda y después el agente cobra ese saldo, sin letra nueva. Este carro queda libre para otro cliente.`,
                  );
                  if (!ok) return;
                  setErr(null);
                  start(async () => {
                    const r = await archivarCasoCarro(carro.id, ultimaLetra, nota, sucursalBaja);
                    if (!r.ok) {
                      setErr(r.msg);
                      return;
                    }
                    onSaved(r.msg);
                  });
                }}
                className="rounded-lg px-4 py-2.5 text-sm font-medium text-rojo ring-1 ring-rojo/30 hover:bg-white disabled:opacity-50"
              >
                {pending ? "Archivando…" : "Confirmar baja"}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setBajaAbierta(false);
                  setErr(null);
                }}
                className="rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

function FichaCorta({ v }: { v: FilaVehiculo }) {
  if (!v.chasis && !v.numero_motor && !v.color) return null;
  return (
    <div className="mt-1 space-y-0.5">
      {v.color ? <p className="text-xs text-muted">{v.color}</p> : null}
      {v.chasis ? (
        <p className="text-[11px] leading-4 text-muted">
          <span className="uppercase tracking-wide">Chasis </span>
          <span className="font-mono text-ink">{v.chasis}</span>
        </p>
      ) : null}
      {v.numero_motor ? (
        <p className="text-[11px] leading-4 text-muted">
          <span className="uppercase tracking-wide">Motor </span>
          <span className="font-mono text-ink">{v.numero_motor}</span>
        </p>
      ) : null}
    </div>
  );
}

function Campo({
  label,
  value,
  onChange,
  mono,
  placeholder,
  inputMode,
  required,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  mono?: boolean;
  placeholder?: string;
  inputMode?: "numeric" | "text";
  required?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">{label}</span>
      <input
        required={required}
        value={value}
        placeholder={placeholder}
        inputMode={inputMode}
        onChange={(e) => onChange(e.target.value)}
        className={`rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20 ${
          mono ? "font-mono" : ""
        }`}
      />
    </label>
  );
}

function HoyChip({ v }: { v: FilaVehiculo }) {
  const s = v.salida;
  if (!s) return <span className="text-muted">—</span>;

  const tone =
    s.gpsEstado === "desvio" || s.gpsEstado === "sin_aval"
      ? "crit"
      : s.fueraTabla || s.estadoPago === "pendiente" || (s.fechaHasta && s.fecha && s.fechaHasta > s.fecha)
        ? "warn"
        : "azul";

  const bits = [
    `Salida ${s.destino}`,
    s.fechaHasta && s.fecha && s.fechaHasta > s.fecha ? `${s.fecha.slice(5)}–${s.fechaHasta.slice(5)}` : null,
    s.fueraTabla ? "fuera de tabla" : null,
    s.estadoAval !== "autorizada" ? "sin aval" : null,
    s.estadoPago === "pendiente" ? "por conciliar" : null,
    s.gpsEstado === "ok" ? "GPS ok" : null,
    s.gpsEstado === "desvio" ? "GPS no calza" : null,
    s.gpsEstado === "sin_aval" ? "interior sin aval" : null,
  ].filter(Boolean);

  return <StatusChip tone={tone}>{bits.join(" · ")}</StatusChip>;
}

/** En móvil, las acciones secundarias van detrás de «Más» para no pelear con el search. */
function MasAccionesMovil({
  pending,
  sinKmMes,
  onKmHoy,
  onKmMes,
  onPlacas,
}: {
  pending: boolean;
  sinKmMes: number;
  onKmHoy: () => void;
  onKmMes: () => void;
  onPlacas: () => void;
}) {
  const [abierto, setAbierto] = useState(false);

  return (
    <div className="relative sm:hidden">
      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        className="rounded-lg px-3 py-2 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
      >
        Más{abierto ? " ·" : ""}
      </button>
      {abierto && (
        <>
          <button
            type="button"
            aria-label="Cerrar menú"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setAbierto(false)}
          />
          <div className="absolute right-0 z-20 mt-1 min-w-[11rem] overflow-hidden rounded-lg bg-surface py-1 shadow-lg ring-1 ring-line">
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setAbierto(false);
                onKmHoy();
              }}
              className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-surface-2 disabled:opacity-50"
            >
              Actualizar km
            </button>
            {sinKmMes > 40 && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setAbierto(false);
                  onKmMes();
                }}
                className="block w-full px-3 py-2 text-left text-sm text-muted hover:bg-surface-2 disabled:opacity-50"
              >
                Rellenar mes
              </button>
            )}
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setAbierto(false);
                onPlacas();
              }}
              className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-surface-2 disabled:opacity-50"
            >
              Placas Diacor
            </button>
            <a
              href="/cartera/rastreo"
              className="block w-full px-3 py-2 text-left text-sm font-medium text-ink hover:bg-surface-2"
              onClick={() => setAbierto(false)}
            >
              Mapa flota
            </a>
          </div>
        </>
      )}
    </div>
  );
}
