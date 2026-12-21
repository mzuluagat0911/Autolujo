"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { Band, EmptyState, FilterChip, FiltersBar, StatusChip } from "@/components/kit";
import { Field, Select, Textarea } from "@/components/form";
import {
  TIPOS_CITA_TALLER,
  etiquetaTipoCita,
  type CarroAgenda,
  type CitaTaller,
  type NotaCitaTaller,
  type TipoCitaTaller,
} from "@/lib/operaciones/agenda";
import {
  ACTIVIDADES_TALLER,
  actividadDeTipoCita,
  etiquetasActividades,
  visitaPideFotos,
  visitaPideKit,
  visitaPideKm,
  type ActividadTaller,
} from "@/lib/operaciones/actividades-taller";
import {
  FOTOS_MINIMAS,
  ITEMS_FULL,
  ITEMS_KIT_DEFAULT,
  PRECIO_KIT_AUTO,
  PRECIO_KIT_MANUAL,
  type FichaRegistroTaller,
} from "@/lib/operaciones/registro-taller";
import { achicarFotos, mensajeFotoCliente } from "@/lib/operaciones/foto-cliente";
import {
  cargarAgenda,
  cargarNotasCita,
  cargarRegistroCita,
  cerrarCitaAction,
  completarRegistroAction,
  marcarAsistenciaAction,
  notaCitaAction,
} from "./actions";
import { agendarYNotificarAction } from "@/app/operaciones/mantenimiento/actions";
import { SelectCarroAgenda } from "./select-carro";

type PeriodoAgenda = "esta_semana" | "siguiente_semana" | "este_mes" | "fecha";

function mensajeGuardado(actividades: readonly string[], tipo: string): string {
  if (actividades.length) {
    return `${etiquetasActividades(actividades)}. Quedó en la hoja de vida y se actualizaron los controles.`;
  }
  if (tipo === "mantenimiento_6000") {
    return "Mantenimiento guardado. Quedó en la hoja de vida y el carro sale al día en Mantenimiento.";
  }
  if (tipo === "revision_mensual") return "Revisión guardada. Quedó en la hoja de vida.";
  if (tipo === "kit_tiempos") return "Kit guardado. Quedó en la hoja de vida.";
  return "Registro guardado. Quedó en la hoja de vida.";
}

function sumarDiasLocal(ymd: string, dias: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dias));
  return dt.toISOString().slice(0, 10);
}

function rangoPeriodo(
  periodo: PeriodoAgenda,
  hoy: string,
  fechaPuntual: string,
): { desde: string; hasta: string; label: string } {
  if (periodo === "fecha") {
    const f = /^\d{4}-\d{2}-\d{2}$/.test(fechaPuntual) ? fechaPuntual : hoy;
    return { desde: f, hasta: f, label: fechaCorta(f) };
  }
  if (periodo === "este_mes") {
    const [y, m] = hoy.split("-").map(Number);
    const desde = `${y}-${String(m).padStart(2, "0")}-01`;
    const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const hasta = `${y}-${String(m).padStart(2, "0")}-${String(ultimo).padStart(2, "0")}`;
    return { desde, hasta, label: `${fechaCorta(desde)} – ${fechaCorta(hasta)}` };
  }
  const dow = new Date(`${hoy}T12:00:00Z`).getUTCDay();
  const diffLunes = dow === 0 ? -6 : 1 - dow;
  const lunesEsta = sumarDiasLocal(hoy, diffLunes);
  const lunes = periodo === "siguiente_semana" ? sumarDiasLocal(lunesEsta, 7) : lunesEsta;
  const domingo = sumarDiasLocal(lunes, 6);
  return { desde: lunes, hasta: domingo, label: `${fechaCorta(lunes)} – ${fechaCorta(domingo)}` };
}

const INPUT =
  "rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none transition placeholder:text-faint focus:ring-2 focus:ring-ink/20";

function tonoEstado(estado: string): "good" | "warn" | "crit" | "neutral" | "azul" {
  if (estado === "llego" || estado === "hecha") return "good";
  if (estado === "programada") return "azul";
  if (estado === "no_llego") return "warn";
  if (estado === "cancelada") return "crit";
  return "neutral";
}

function labelEstado(estado: string): string {
  if (estado === "llego") return "Llegó";
  if (estado === "no_llego") return "No llegó";
  if (estado === "hecha") return "Hecha";
  if (estado === "cancelada") return "Cancelada";
  return "Programada";
}

function fechaCorta(f: string): string {
  const [y, m, d] = f.split("-");
  return y && m && d ? `${d}/${m}/${y}` : f;
}

export function AgendaVista({
  iniciales,
  carros,
  fechaHoy,
  errorInicial,
  atendidosHoy = [],
}: {
  iniciales: CitaTaller[];
  carros: CarroAgenda[];
  fechaHoy: string;
  errorInicial: string | null;
  atendidosHoy?: {
    id: string;
    tipo: string;
    carro: string;
    sucursal: string;
    km: number | null;
    avisoMulta: boolean;
    actividades?: string[];
  }[];
}) {
  const [citas, setCitas] = useState(iniciales);
  const [q, setQ] = useState("");
  const [carroKey, setCarroKey] = useState(0);
  const formNuevaRef = useRef<HTMLFormElement>(null);
  const [filtroSede, setFiltroSede] = useState<"todas" | "juan_diaz" | "chorrera">("todas");
  const [periodo, setPeriodo] = useState<PeriodoAgenda>("esta_semana");
  const [fechaPuntual, setFechaPuntual] = useState(fechaHoy);
  const [cargandoRango, setCargandoRango] = useState(false);
  const [sel, setSel] = useState<string | null>(iniciales[0]?.id ?? null);
  const [notas, setNotas] = useState<NotaCitaTaller[]>([]);
  const [aviso, setAviso] = useState<string | null>(errorInicial);
  const [pending, start] = useTransition();
  const [stickerIdx, setStickerIdx] = useState(0);
  const [fotoCount, setFotoCount] = useState(0);
  const [registroAbierto, setRegistroAbierto] = useState(false);
  const [registroOk, setRegistroOk] = useState<string | null>(null);
  const [registroError, setRegistroError] = useState<string | null>(null);
  const [modoRegistro, setModoRegistro] = useState<"nuevo" | "editar">("nuevo");
  const [ficha, setFicha] = useState<FichaRegistroTaller | null>(null);
  const [actividadesSel, setActividadesSel] = useState<ActividadTaller[]>([]);
  const [citaGuardada, setCitaGuardada] = useState<{
    carro: string;
    tipo: string;
    fecha: string;
    hora: string;
    msg: string;
    whatsapp: boolean;
  } | null>(null);
  const [detalleMovil, setDetalleMovil] = useState(false);

  const rangoActual = useMemo(
    () => rangoPeriodo(periodo, fechaHoy, fechaPuntual),
    [periodo, fechaHoy, fechaPuntual],
  );

  function cambiarRango(nextPeriodo: PeriodoAgenda, nextFecha = fechaPuntual) {
    setPeriodo(nextPeriodo);
    setFechaPuntual(nextFecha);
    const { desde, hasta } = rangoPeriodo(nextPeriodo, fechaHoy, nextFecha);
    setCargandoRango(true);
    start(async () => {
      try {
        const res = await cargarAgenda({ desde, hasta, estado: "todas" });
        if (res.error) setAviso(res.error);
        setCitas(res.filas);
        setSel((prev) => {
          const sigue = res.filas.some((c) => c.id === prev);
          if (!sigue) setDetalleMovil(false);
          return sigue ? prev : res.filas[0]?.id ?? null;
        });
      } finally {
        setCargandoRango(false);
      }
    });
  }

  const elegida = citas.find((c) => c.id === sel) ?? null;

  const contadores = useMemo(() => {
    let jd = 0;
    let ch = 0;
    for (const c of citas) {
      if (c.sucursal === "juan_diaz") jd++;
      if (c.sucursal === "chorrera") ch++;
    }
    return { jd, ch };
  }, [citas]);

  const visibles = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return citas.filter((c) => {
      if (filtroSede !== "todas" && c.sucursal !== filtroSede) return false;
      if (!needle) return true;
      const blob = [c.carro, c.clienteNombre, c.sucursalEtiqueta, etiquetaTipoCita(c.tipo), c.estado]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return blob.includes(needle);
    });
  }, [citas, filtroSede, q]);

  useEffect(() => {
    setRegistroAbierto(false);
    setRegistroOk(null);
    setRegistroError(null);
    setModoRegistro("nuevo");
    setFicha(null);
    setActividadesSel([]);
    if (!sel) {
      setNotas([]);
      return;
    }
    start(async () => setNotas(await cargarNotasCita(sel)));
  }, [sel]);

  useEffect(() => {
    if (!detalleMovil) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function cerrarConEscape(e: KeyboardEvent) {
      if (e.key === "Escape" && !registroAbierto) setDetalleMovil(false);
    }
    window.addEventListener("keydown", cerrarConEscape);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", cerrarConEscape);
    };
  }, [detalleMovil, registroAbierto]);

  function abrirCita(id: string) {
    setSel(id);
    if (window.matchMedia("(max-width: 1279px)").matches) setDetalleMovil(true);
  }

  function crear(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const vehiculoId = String(fd.get("vehiculo_id") ?? "");
    const carro = carros.find((c) => c.vehiculoId === vehiculoId)?.label ?? "Carro";
    const tipo = String(fd.get("tipo") ?? "");
    const fecha = String(fd.get("fecha") ?? "");
    const hora = String(fd.get("hora_texto") ?? "").trim();
    start(async () => {
      const r = await agendarYNotificarAction(fd);
      if (!r.ok) {
        setAviso(r.msg);
        return;
      }
      form.reset();
      setCarroKey((k) => k + 1);
      setAviso(null);
      setCitaGuardada({
        carro,
        tipo: etiquetaTipoCita(tipo as TipoCitaTaller),
        fecha,
        hora,
        msg: r.msg,
        whatsapp: r.whatsappEnviado,
      });
    });
  }

  function asistir(estado: "llego" | "no_llego" | "cancelada", comentario?: string) {
    if (!sel) return;
    const fd = new FormData();
    fd.set("cita_id", sel);
    fd.set("estado", estado);
    if (comentario) fd.set("comentario", comentario);
    start(async () => {
      const r = await marcarAsistenciaAction(fd);
      if (!r.ok) {
        setAviso(r.msg);
        return;
      }
      setCitas((prev) => prev.map((c) => (c.id === sel ? { ...c, estado } : c)));
      setNotas(await cargarNotasCita(sel));
      // Llegó marca asistencia. Las actividades anclan al registrar la gestión.
      if (estado === "llego") {
        setAviso(
          "Marcada como llegó. Marcá las actividades de esta visita para que queden en la hoja de vida.",
        );
        setModoRegistro("nuevo");
        setFicha(null);
        setRegistroError(null);
        const tipo = citas.find((c) => c.id === sel)?.tipo ?? "";
        setActividadesSel(tipo ? [actividadDeTipoCita(tipo)] : []);
        setRegistroAbierto(true);
        return;
      }
      setAviso(r.msg);
    });
  }

  function cerrar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!sel) return;
    const fd = new FormData(e.currentTarget);
    fd.set("cita_id", sel);
    start(async () => {
      let r:
        | { ok: true; msg: string; proximaFecha?: string | null }
        | { ok: false; msg: string };
      try {
        await achicarFotos(fd, ["fotos"]);
        r =
          modoRegistro === "editar"
            ? await completarRegistroAction(fd)
            : await cerrarCitaAction(fd);
      } catch (err) {
        const msg = mensajeFotoCliente(err);
        setRegistroError(msg);
        setAviso(msg);
        return;
      }
      if (!r.ok) {
        setRegistroError(r.msg);
        setAviso(r.msg);
        return;
      }
      const tipo = citas.find((c) => c.id === sel)?.tipo ?? "";
      setRegistroError(null);
      setRegistroOk(modoRegistro === "editar" ? r.msg : mensajeGuardado(actividadesSel, tipo));
      if (modoRegistro === "editar") setFicha(await cargarRegistroCita(sel));
      setAviso(null);
      setCitas((prev) =>
        prev.map((c) =>
          c.id === sel
            ? {
                ...c,
                estado: "hecha",
                proximaFecha:
                  r.ok && r.proximaFecha != null ? r.proximaFecha : c.proximaFecha,
              }
            : c,
        ),
      );
      setNotas(await cargarNotasCita(sel));
    });
  }

  function comentar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!sel) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    fd.set("cita_id", sel);
    start(async () => {
      const r = await notaCitaAction(fd);
      setAviso(r.msg);
      if (!r.ok) return;
      form.reset();
      setNotas(await cargarNotasCita(sel));
    });
  }

  const sedeDefault = (vehiculoId: string) =>
    carros.find((c) => c.vehiculoId === vehiculoId)?.sede ?? "";

  return (
    <div className="mt-8 flex flex-col gap-10">
      {aviso && (
        <p className="rounded-lg bg-ambar-wash px-4 py-3 text-sm text-ink ring-1 ring-ambar/40">{aviso}</p>
      )}

      <div className="order-2 xl:order-1">
      <Band title="Nueva cita">
        <form
          ref={formNuevaRef}
          onSubmit={crear}
          className="grid grid-cols-1 gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2 lg:grid-cols-3"
        >
          <label className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Carro</span>
            <SelectCarroAgenda
              key={carroKey}
              name="vehiculo_id"
              carros={carros}
              required
              onValue={(vehiculoId, carro) => {
                const sede = carro?.sede ?? sedeDefault(vehiculoId);
                const selSede = formNuevaRef.current?.elements.namedItem(
                  "sucursal",
                ) as HTMLSelectElement | null;
                if (selSede && sede) selSede.value = sede;
              }}
            />
            <span className="text-xs text-muted">
              Escribí el número (G27), el nombre o la sede. Improductivos y sin cliente también salen; ahí no se manda WhatsApp.
            </span>
          </label>
          <Select
            label="Tipo"
            name="tipo"
            required
            defaultValue="revision_mensual"
            options={TIPOS_CITA_TALLER.map((t) => ({ value: t.value, label: t.label }))}
          />
          <Select
            label="Sucursal"
            name="sucursal"
            defaultValue=""
            options={[
              { value: "", label: "Auto (entrega del contrato)" },
              { value: "juan_diaz", label: "Juan Díaz" },
              { value: "chorrera", label: "La Chorrera" },
            ]}
          />
          <Field label="Fecha" name="fecha" type="date" required defaultValue={fechaHoy} />
          <Field label="Hora" name="hora_texto" placeholder="9AM · Entre 9AM a 2PM" />
          <Field label="Trabajo / nota" name="trabajo" placeholder="Opcional" />
          <Field label="Monto cliente (kit)" name="monto_cliente" placeholder="Caso a caso" />
          <div className="flex items-end sm:col-span-2 lg:col-span-1">
            <button
              type="submit"
              disabled={pending}
              className="w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
            >
              {pending ? "Agendando…" : "Agendar"}
            </button>
          </div>
        </form>
      </Band>
      </div>

      {citaGuardada && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
          onClick={() => window.location.reload()}
        >
          <div
            className="w-full max-w-md rounded-t-xl bg-surface p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-xl ring-1 ring-line sm:rounded-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-verde">Listo</p>
            <h3 className="mt-1 text-lg font-semibold text-ink">Cita agendada</h3>
            <p className="mt-2 text-sm text-ink">
              {citaGuardada.carro}
              {citaGuardada.tipo ? ` · ${citaGuardada.tipo}` : ""}
            </p>
            <p className="mt-1 text-sm text-ink">
              {fechaCorta(citaGuardada.fecha)}
              {citaGuardada.hora ? ` · ${citaGuardada.hora}` : ""}
            </p>
            <p className="mt-2 text-sm text-muted">
              {citaGuardada.whatsapp
                ? "Quedó en la agenda y se envió el WhatsApp al cliente."
                : citaGuardada.msg}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
            >
              Listo
            </button>
          </div>
        </div>
      )}

      <div className="order-1 space-y-10 xl:order-2">
      {atendidosHoy.length > 0 && (
        <Band title={`Atendidos hoy · ${fechaCorta(fechaHoy)}`}>
          <div className="overflow-x-auto rounded-xl ring-1 ring-line">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                  <th className="px-4 py-3 font-medium">Carro</th>
                  <th className="px-4 py-3 font-medium">Tipo</th>
                  <th className="px-4 py-3 font-medium">Sede</th>
                  <th className="px-4 py-3 font-medium">Km</th>
                  <th className="px-4 py-3 font-medium">Nota</th>
                </tr>
              </thead>
              <tbody>
                {atendidosHoy.map((a) => (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3 font-semibold tabular-nums text-ink">{a.carro}</td>
                    <td className="px-4 py-3 text-muted">
                      {a.actividades?.length ? etiquetasActividades(a.actividades) : etiquetaTipoCita(a.tipo)}
                    </td>
                    <td className="px-4 py-3 text-muted">{a.sucursal}</td>
                    <td className="px-4 py-3 tabular-nums text-muted">
                      {a.km != null ? `${a.km.toLocaleString("es-PA")}` : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {a.avisoMulta ? <StatusChip tone="warn">Multa → Cartera</StatusChip> : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Band>
      )}

      <Band title="Citas">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface p-3 ring-1 ring-line">
            <div className="flex flex-wrap items-center gap-2">
              <FilterChip
                active={periodo === "esta_semana"}
                onClick={() => cambiarRango("esta_semana")}
              >
                Esta semana
              </FilterChip>
              <FilterChip
                active={periodo === "siguiente_semana"}
                onClick={() => cambiarRango("siguiente_semana")}
              >
                Siguiente semana
              </FilterChip>
              <FilterChip
                active={periodo === "este_mes"}
                onClick={() => cambiarRango("este_mes")}
              >
                Este mes
              </FilterChip>
              <FilterChip
                active={periodo === "fecha"}
                onClick={() => cambiarRango("fecha", fechaPuntual)}
              >
                Fecha
              </FilterChip>
              {periodo === "fecha" && (
                <input
                  type="date"
                  value={fechaPuntual}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v) cambiarRango("fecha", v);
                  }}
                  aria-label="Elegir fecha"
                  className="rounded-lg bg-surface px-2.5 py-1.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              )}
            </div>
            <p className="text-xs tabular-nums text-muted">
              {cargandoRango ? "Cargando…" : rangoActual.label}
            </p>
          </div>

          <FiltersBar
            search={{ value: q, onChange: setQ }}
            searchPlaceholder="Carro, cliente, tipo…"
            chips={[
              { id: "todas", label: "Todas", count: citas.length },
              { id: "juan_diaz", label: "Juan Díaz", count: contadores.jd },
              { id: "chorrera", label: "Chorrera", count: contadores.ch },
            ]}
            activeChip={filtroSede}
            onChip={(id) => setFiltroSede(id as "todas" | "juan_diaz" | "chorrera")}
            actions={
              <p className="text-sm text-muted">
                <span className="font-medium tabular-nums text-ink">{visibles.length}</span> de{" "}
                {citas.length}
              </p>
            }
          />

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]">
            {visibles.length === 0 ? (
              <EmptyState title="Sin citas en esta ventana" hint="Agendá arriba o cambiá el filtro." />
            ) : (
              <div className="min-w-0">
                <ul className="space-y-2 xl:hidden">
                  {visibles.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => abrirCita(c.id)}
                        className="w-full rounded-xl bg-surface px-4 py-3.5 text-left ring-1 ring-line"
                      >
                        <span className="flex items-start justify-between gap-3">
                          <span>
                            <span className="block font-semibold tabular-nums text-ink">{c.carro}</span>
                            {c.clienteNombre ? (
                              <span className="mt-0.5 block text-xs text-muted">{c.clienteNombre}</span>
                            ) : null}
                          </span>
                          <StatusChip tone={tonoEstado(c.estado)}>{labelEstado(c.estado)}</StatusChip>
                        </span>
                        <span className="mt-2 block text-sm tabular-nums text-ink">
                          {fechaCorta(c.fecha)}
                          {c.horaTexto ? ` · ${c.horaTexto}` : ""}
                        </span>
                        <span className="mt-0.5 block text-sm text-muted">
                          {etiquetaTipoCita(c.tipo)} · {c.sucursalEtiqueta}
                        </span>
                        <span className="mt-2 block text-xs font-medium text-ink">
                          Tocá para marcar llegada y registrar
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="hidden min-w-0 overflow-x-auto rounded-xl ring-1 ring-line xl:block">
                  <table className="w-full table-fixed text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                        <th className="w-[20%] px-3 py-3 font-medium">Carro</th>
                        <th className="w-[18%] px-3 py-3 font-medium">Fecha</th>
                        <th className="w-[24%] px-3 py-3 font-medium">Tipo</th>
                        <th className="w-[16%] px-3 py-3 font-medium">Sede</th>
                        <th className="w-[22%] px-3 py-3 font-medium">Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibles.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => abrirCita(c.id)}
                          className={`cursor-pointer border-b border-line last:border-0 hover:bg-surface-2 ${
                            sel === c.id ? "bg-surface-2" : "bg-surface"
                          }`}
                        >
                          <td className="px-3 py-3">
                            <p className="font-semibold tabular-nums text-ink">{c.carro}</p>
                            {c.clienteNombre && (
                              <p className="mt-0.5 truncate text-xs text-muted">{c.clienteNombre}</p>
                            )}
                          </td>
                          <td className="px-3 py-3 tabular-nums text-ink">
                            {fechaCorta(c.fecha)}
                            {c.horaTexto ? (
                              <span className="block text-xs text-muted">{c.horaTexto}</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-3 text-muted">{etiquetaTipoCita(c.tipo)}</td>
                          <td className="px-3 py-3 text-muted">{c.sucursalEtiqueta}</td>
                          <td className="px-3 py-3">
                            <StatusChip tone={tonoEstado(c.estado)}>{labelEstado(c.estado)}</StatusChip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <aside
              className={
                detalleMovil
                  ? "fixed inset-0 z-50 flex flex-col bg-paper xl:sticky xl:inset-auto xl:top-4 xl:z-auto xl:block xl:self-start xl:rounded-xl xl:bg-surface xl:p-5 xl:ring-1 xl:ring-line"
                  : "hidden rounded-xl bg-surface p-5 ring-1 ring-line xl:sticky xl:top-4 xl:block xl:self-start"
              }
            >
              <div className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 xl:hidden">
                <button
                  type="button"
                  onClick={() => setDetalleMovil(false)}
                  className="min-h-11 rounded-lg px-2 text-sm font-medium text-ink"
                >
                  Citas
                </button>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Detalle</p>
                <span className="w-12" aria-hidden="true" />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 xl:overflow-visible xl:p-0">
              {!elegida ? (
                <EmptyState title="Elegí una cita" hint="Confirmá llegada, registrá el trabajo y comentá." />
              ) : (
                <div className="space-y-5">
                  <div>
                    <p className="hidden text-[11px] font-medium uppercase tracking-[0.12em] text-muted xl:block">
                      Detalle
                    </p>
                    <h3 className="mt-1 text-lg font-semibold tracking-tight text-ink">
                      {elegida.carro}
                    </h3>
                    <p className="mt-1 text-sm text-muted">
                      {etiquetaTipoCita(elegida.tipo)} · {elegida.sucursalEtiqueta}
                    </p>
                    <p className="mt-1 text-sm tabular-nums text-ink">
                      {fechaCorta(elegida.fecha)}
                      {elegida.horaTexto ? ` · ${elegida.horaTexto}` : ""}
                    </p>
                    <div className="mt-2">
                      <StatusChip tone={tonoEstado(elegida.estado)}>
                        {labelEstado(elegida.estado)}
                      </StatusChip>
                    </div>
                    {elegida.proximaFecha && (
                      <p className="mt-2 text-sm text-verde">
                        Próxima visita ~ {fechaCorta(elegida.proximaFecha)}
                      </p>
                    )}
                  </div>

                  {elegida.estado !== "hecha" && elegida.estado !== "cancelada" && (
                    <div className="grid grid-cols-2 gap-2 border-t border-line pt-4 xl:flex xl:flex-wrap">
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => asistir("llego")}
                        className="min-h-11 rounded-lg bg-ink px-3 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
                      >
                        Llegó
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => asistir("no_llego", "No asistió a la cita")}
                        className="min-h-11 rounded-lg bg-white px-3 py-2.5 text-sm font-medium text-ambar ring-1 ring-ambar/40 hover:bg-ambar-wash disabled:opacity-50"
                      >
                        No llegó
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => asistir("cancelada", "Cita cancelada")}
                        className="col-span-2 min-h-11 rounded-lg bg-white px-3 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-50 xl:col-span-1"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}

                  {(elegida.estado === "llego" || elegida.estado === "programada") && !registroOk && (
                    <div className="border-t border-line pt-4">
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => {
                          setModoRegistro("nuevo");
                          setFicha(null);
                          setRegistroError(null);
                          setActividadesSel([actividadDeTipoCita(elegida.tipo)]);
                          setRegistroAbierto(true);
                        }}
                        className="min-h-11 w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
                      >
                        Registrar actividades
                      </button>
                      <p className="mt-2 text-xs text-muted">
                        En la misma visita se pueden marcar varias: mantenimiento, revisión, kit,
                        aceite, chapistería u otros. Sin este paso no ancla ni sale del informe.
                      </p>
                    </div>
                  )}

                  {elegida.estado === "hecha" && elegida.tipo === "mantenimiento_6000" && !registroOk && (
                    <div className="border-t border-line pt-4">
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => {
                          if (!sel) return;
                          setModoRegistro("editar");
                          setRegistroError(null);
                          start(async () => {
                            setFicha(await cargarRegistroCita(sel));
                            setRegistroAbierto(true);
                          });
                        }}
                        className="min-h-11 w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
                      >
                        Completar datos
                      </button>
                      <p className="mt-2 text-xs text-muted">
                        Checklist, sticker, fotos y observación. Sigue siendo el mismo mantenimiento.
                      </p>
                    </div>
                  )}

                  {(registroAbierto || registroOk) &&
                    typeof document !== "undefined" &&
                    createPortal(
                    <div
                      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
                      onClick={() => {
                        if (pending) return;
                        setRegistroAbierto(false);
                        setRegistroOk(null);
                      }}
                    >
                      <div
                        className="max-h-[100dvh] w-full max-w-lg overflow-y-auto rounded-t-xl bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl ring-1 ring-line sm:max-h-[90vh] sm:rounded-xl sm:p-6"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {registroOk ? (
                          <div>
                            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-verde">
                              Listo
                            </p>
                            <h3 className="mt-1 text-lg font-semibold text-ink">
                              {modoRegistro === "editar" ? "Datos agregados" : "Actividades guardadas"}
                            </h3>
                            <p className="mt-2 text-sm text-muted">{registroOk}</p>
                            <button
                              type="button"
                              onClick={() => {
                                setRegistroAbierto(false);
                                setRegistroOk(null);
                              }}
                              className="mt-5 w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
                            >
                              Listo
                            </button>
                          </div>
                        ) : (
                    <form
                      key={modoRegistro === "editar" ? `editar-${ficha?.id ?? elegida.id}` : `nuevo-${elegida.id}`}
                      onSubmit={cerrar}
                      className="space-y-3"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                            {modoRegistro === "editar" ? "Completar" : "Registrar actividades realizadas"}
                          </p>
                          <h3 className="mt-1 text-lg font-semibold text-ink">{elegida.carro}</h3>
                          <p className="mt-1 text-xs text-muted">
                            {modoRegistro === "editar"
                              ? "Se suma a este mantenimiento. No abre otro evento."
                              : "Marcá todo lo que se le hizo en esta visita. Cada actividad queda en la hoja de vida."}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label="Cerrar"
                          disabled={pending}
                          onClick={() => setRegistroAbierto(false)}
                          className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface-2 hover:text-ink"
                        >
                          ✕
                        </button>
                      </div>
                      {modoRegistro === "nuevo" && (
                        <div className="space-y-2.5 rounded-lg bg-surface-2 p-3 ring-1 ring-line">
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                            Actividades
                          </p>
                          {ACTIVIDADES_TALLER.map((act) => (
                            <label key={act.id} className="flex items-center gap-2.5 text-sm text-ink">
                              <input
                                type="checkbox"
                                name="actividades"
                                value={act.id}
                                checked={actividadesSel.includes(act.id)}
                                onChange={(e) => {
                                  setActividadesSel((prev) =>
                                    e.target.checked
                                      ? prev.includes(act.id)
                                        ? prev
                                        : [...prev, act.id]
                                      : prev.filter((id) => id !== act.id),
                                  );
                                }}
                                className="size-4 rounded border-line text-ink"
                              />
                              {act.label}
                            </label>
                          ))}
                        </div>
                      )}

                      <Field
                        label="Km del tablero"
                        name="km"
                        required={
                          modoRegistro === "editar" ||
                          (modoRegistro === "nuevo" && visitaPideKm(actividadesSel))
                        }
                        defaultValue={
                          modoRegistro === "editar" ? (ficha?.km ?? elegida.kmAlAtender ?? "") : ""
                        }
                        placeholder="Ej. 88523"
                      />

                      {(modoRegistro === "editar" || actividadesSel.includes("mantenimiento")) && (
                        <div className="space-y-2.5 rounded-lg bg-surface-2 p-3 ring-1 ring-line">
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                            FULL
                          </p>
                          {ITEMS_FULL.map((it) => (
                            <label key={it.id} className="flex items-center gap-2.5 text-sm text-ink">
                              <input
                                type="checkbox"
                                name={it.campo}
                                defaultChecked={
                                  modoRegistro === "editar" &&
                                  (it.id === "filtro_ac"
                                    ? !!ficha?.fullFiltroAc
                                    : it.id === "filtro_motor"
                                      ? !!ficha?.fullFiltroMotor
                                      : it.id === "filtro_aceite"
                                        ? !!ficha?.fullFiltroAceite
                                        : it.id === "cuartos_aceite"
                                          ? !!ficha?.fullCuartosAceite
                                          : !!ficha?.fullAjusteLiquidos)
                                }
                                className="size-4 rounded border-line text-ink"
                              />
                              {it.label}
                            </label>
                          ))}
                          <label className="flex items-center gap-2.5 text-sm text-ink">
                            <input
                              type="checkbox"
                              name="promo_gratis"
                              defaultChecked={modoRegistro === "editar" && !!ficha?.promoGratis}
                              className="size-4 rounded border-line"
                            />
                            Promo gratis (en sucursal)
                          </label>
                          <label className="flex items-center gap-2.5 text-sm text-ink">
                            <input
                              type="checkbox"
                              name="sticker_ok"
                              defaultChecked={modoRegistro === "editar" && !!ficha?.stickerOk}
                              className="size-4 rounded border-line"
                            />
                            Sticker pegado
                          </label>
                          <Field
                            label="Monto cobrado"
                            name="monto_cobrado"
                            defaultValue={modoRegistro === "editar" ? (ficha?.montoCobrado ?? "") : ""}
                            placeholder="0 si promo"
                          />
                          <Select
                            label="Carro limpio"
                            name="carro_limpio"
                            defaultValue={
                              modoRegistro === "editar"
                                ? ficha?.carroLimpio === true
                                  ? "si"
                                  : ficha?.carroLimpio === false
                                    ? "no"
                                    : ""
                                : ""
                            }
                            options={[
                              { value: "", label: "—" },
                              { value: "si", label: "Sí" },
                              { value: "no", label: "No" },
                            ]}
                          />
                        </div>
                      )}

                      {modoRegistro === "nuevo" && visitaPideKit(actividadesSel) && (
                        <div className="space-y-2.5 rounded-lg bg-surface-2 p-3 ring-1 ring-line">
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                            Kit de tiempos
                          </p>
                          <Select
                            label="Transmisión"
                            name="transmision"
                            required
                            placeholder="Elegí"
                            defaultValue=""
                            options={[
                              { value: "manual", label: `Manual · $${PRECIO_KIT_MANUAL}` },
                              { value: "automatico", label: `Automático · $${PRECIO_KIT_AUTO}` },
                            ]}
                          />
                          <Field
                            label="Monto que asume el cliente"
                            name="monto_cliente_kit"
                            required
                            placeholder="Caso a caso"
                          />
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                            Ítems hechos
                          </p>
                          {ITEMS_KIT_DEFAULT.map((it) => (
                            <label key={it} className="flex items-center gap-2.5 text-sm text-ink">
                              <input
                                type="checkbox"
                                name="items_kit"
                                value={it}
                                className="size-4 rounded border-line"
                              />
                              {it}
                            </label>
                          ))}
                        </div>
                      )}

                      {modoRegistro === "nuevo" &&
                        actividadesSel.some((a) =>
                          a === "atf" || a === "cambio_aceite" || a === "chapisteria" || a === "otro",
                        ) && (
                        <Field
                          label="Trabajo"
                          name="trabajo"
                          placeholder="Qué se le hizo, además de lo marcado"
                        />
                      )}

                      {modoRegistro === "nuevo" && actividadesSel.includes("otro") && elegida.tipo === "mecanica" && (
                        <Select
                          label="¿Queda operativo?"
                          name="operativo"
                          defaultValue=""
                          options={[
                            { value: "", label: "—" },
                            { value: "si", label: "Sí" },
                            { value: "no", label: "No" },
                          ]}
                        />
                      )}

                      <Field
                        label="Costo interno Edison"
                        name="costo_edison"
                        placeholder="Opcional"
                      />

                      <label className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                            {modoRegistro === "editar" || !visitaPideFotos(actividadesSel)
                            ? modoRegistro === "editar"
                              ? `Fotos${ficha?.fotos ? ` · ya hay ${ficha.fotos}` : ""}`
                              : "Fotos"
                            : `Fotos (mín. ${FOTOS_MINIMAS}, las que hagan falta)`}
                        </span>
                        <input
                          type="file"
                          name="fotos"
                          accept="image/*"
                          multiple
                          required={modoRegistro === "nuevo" && visitaPideFotos(actividadesSel)}
                          onChange={(e) => setFotoCount(e.target.files?.length ?? 0)}
                          className="w-full max-w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-ink file:px-3 file:py-2.5 file:text-sm file:font-medium file:text-white"
                        />
                        <span className="text-xs text-muted">
                          Cámara o galería. Se achican al guardar.
                          {fotoCount > 0 ? ` ${fotoCount} lista${fotoCount === 1 ? "" : "s"}.` : ""}
                        </span>
                      </label>
                      {fotoCount > 0 &&
                        (modoRegistro === "editar" || actividadesSel.includes("mantenimiento")) && (
                        <label className="flex flex-col gap-1.5">
                          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                            Nº foto del sticker
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={fotoCount}
                            value={stickerIdx + 1}
                            onChange={(e) => setStickerIdx(Math.max(0, Number(e.target.value) - 1))}
                            className={`w-24 ${INPUT}`}
                          />
                          <input type="hidden" name="sticker_idx" value={stickerIdx} />
                        </label>
                      )}
                      {modoRegistro === "nuevo" && !actividadesSel.includes("mantenimiento") && (
                        <input type="hidden" name="sticker_idx" value="-1" />
                      )}

                      <label className="flex items-center gap-2.5 text-sm text-ink">
                        <input
                          type="checkbox"
                          name="aviso_cartera_multa"
                          className="size-4 rounded border-line"
                        />
                        Avisar a Cartera (multa $10)
                      </label>
                      <Field label="Motivo multa" name="motivo_multa" placeholder="Si aplica" />
                      <Textarea
                        label="Observación"
                        name="comentario"
                        rows={2}
                        defaultValue={modoRegistro === "editar" ? (ficha?.comentario ?? "") : ""}
                        placeholder="Novedades…"
                        required={modoRegistro === "nuevo" && actividadesSel.includes("otro")}
                      />
                      {registroError && <p className="text-sm text-rojo">{registroError}</p>}
                      <button
                        type="submit"
                        disabled={pending || (modoRegistro === "nuevo" && actividadesSel.length === 0)}
                        className="min-h-11 w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
                      >
                        {pending
                          ? "Guardando…"
                          : modoRegistro === "editar"
                            ? "Guardar datos"
                            : "Registrar gestión"}
                      </button>
                    </form>
                        )}
                      </div>
                    </div>,
                    document.body,
                  )}

                  <form onSubmit={comentar} className="space-y-3 border-t border-line pt-4">
                    <Textarea label="Comentario" name="comentario" required rows={2} placeholder="Nota…" />
                    <button
                      type="submit"
                      disabled={pending}
                      className="min-h-11 rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-50"
                    >
                      Guardar comentario
                    </button>
                  </form>

                  <div className="space-y-2 border-t border-line pt-4">
                    <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                      Historial
                    </p>
                    {notas.length === 0 ? (
                      <p className="text-sm text-muted">Sin comentarios aún.</p>
                    ) : (
                      <ul className="space-y-2">
                        {notas.map((n) => (
                          <li key={n.id} className="rounded-lg bg-surface-2 px-3 py-2.5 text-sm text-ink">
                            <p>{n.texto}</p>
                            <p className="mt-1 text-[11px] text-muted">
                              {n.autorNombre ?? "Equipo"} ·{" "}
                              {new Date(n.createdAt).toLocaleString("es-PA", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
              </div>
            </aside>
          </div>
        </div>
      </Band>
      </div>
    </div>
  );
}
