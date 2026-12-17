"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  accionDevolverAgente,
  accionMarcarLeida,
  accionTomarChat,
  cargarBandeja,
  buscarConversacionesPorCarro,
  cargarHilo,
  cargarMensajesAnteriores,
  cargarMensajesDesde,
  cargarMensajesRapido,
  cargarSaldoChat,
  pulsoBandeja,
  type HiloRapido,
  enviarAudioHumano,
  enviarPlantillaMora,
  enviarRespuestaHumana,
} from "./actions";
import type { ConversacionDetalle, ConversacionLista, FiltroBandeja, FiltroEmpresa, Mensaje, VigiaChat } from "./types";
import { siglaEmpresa } from "@/lib/cartera/empresa";
import { NOMBRE_AGENTE } from "@/lib/ai/identidad";
import {
  demoDetalle,
  demoRespuestaAgente,
} from "./demo-data";
import {
  esExCliente,
  formatSaldo,
  horaMensaje,
  placaConv,
  telefonoBonito,
  tiempoRelativo,
  tituloConv,
  coincideBusquedaConversacion,
  parseBusquedaCarro,
} from "./utils";
import { FiltersBar, Toast } from "@/components/kit";

const RESPUESTAS_RAPIDAS = [
  "Recibí su mensaje, le confirmo en un momento.",
  "¿Me puede enviar el comprobante de pago, por favor?",
  "Su pago ya quedó registrado. Gracias.",
  "¿A qué número de carro corresponde el pago?",
];

const PLANTILLAS_MORA = [
  { id: "mora_sin_respuesta", label: "Sin respuesta" },
  { id: "mora_contacto_referencias", label: "Contactar referencias" },
  { id: "mora_alerta_bloqueo", label: "Alerta de bloqueo" },
  { id: "mora_pago_pendiente", label: "Pago pendiente" },
  { id: "mora_pago_inmediato", label: "Pago inmediato" },
] as const;

const PLANTILLA_PANAPASS = [{ id: "recarga_panapass", label: "Recarga Panapass" }] as const;

/** Lista: cada 12s. Chat abierto: cada 6s. Pausa si la pestaña está oculta. */
const POLL_LISTA_MS = 12_000;
const POLL_CHAT_MS = 6_000;

function ventanaCliente(iso: string | null): boolean {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() < 24 * 60 * 60 * 1000;
}

function vigiaIgual(prev: ConversacionLista[], filas: VigiaChat[]): boolean {
  if (prev.length !== filas.length) return false;
  const map = new Map(filas.map((f) => [f.id, f]));
  for (const c of prev) {
    const f = map.get(c.id);
    if (!f) return false;
    if (c.ultimo_mensaje_at !== f.ultimo_mensaje_at) return false;
    if ((c.ultimo_texto ?? "") !== (f.ultimo_texto ?? "")) return false;
    if (c.no_leidos !== f.no_leidos) return false;
    if (c.modo !== f.modo) return false;
    if (c.necesita_humano !== f.necesita_humano) return false;
    if ((c.motivo_escalada ?? "") !== (f.motivo_escalada ?? "")) return false;
    if ((c.ultimo_entrante_at ?? "") !== (f.ultimo_entrante_at ?? "")) return false;
    if (c.estado !== f.estado) return false;
  }
  return true;
}

function parchearConVigia(prev: ConversacionLista[], filas: VigiaChat[]): ConversacionLista[] {
  const map = new Map(filas.map((f) => [f.id, f]));
  return prev.map((c) => {
    const f = map.get(c.id);
    if (!f) return c;
    return {
      ...c,
      ultimo_texto: f.ultimo_texto,
      ultimo_mensaje_at: f.ultimo_mensaje_at,
      no_leidos: f.no_leidos,
      estado: f.estado,
      modo: f.modo,
      necesita_humano: f.necesita_humano,
      motivo_escalada: f.motivo_escalada,
      ultimo_entrante_at: f.ultimo_entrante_at,
    };
  });
}

function esNotaDeVoz(m: Mensaje): boolean {
  if (m.tipo === "audio") return true;
  const p = (m.media_url ?? "").toLowerCase();
  return /chat-audio\/|\.(ogg|opus|wav|mp3|m4a|webm|aac)(\?|$)/i.test(p);
}

function conservarSignedUrls(prev: Mensaje[] | undefined, next: Mensaje[]): Mensaje[] {
  if (!prev?.length) return next;
  const map = new Map(prev.filter((m) => m.signedUrl && m.media_url).map((m) => [m.id, m]));
  return next.map((m) => {
    const old = map.get(m.id);
    if (old && old.media_url === m.media_url && old.signedUrl) {
      return m.signedUrl ? m : { ...m, signedUrl: old.signedUrl };
    }
    return m;
  });
}

function fundirMensajes(prev: Mensaje[], incoming: Mensaje[]): Mensaje[] {
  const porId = new Map<string, Mensaje>();
  for (const m of prev) porId.set(m.id, m);
  for (const m of incoming) {
    const viejo = porId.get(m.id);
    if (viejo?.signedUrl && viejo.media_url === m.media_url && !m.signedUrl) {
      porId.set(m.id, { ...m, signedUrl: viejo.signedUrl });
    } else if (viejo?.signedUrl && viejo.media_url === m.media_url && m.signedUrl) {
      porId.set(m.id, m);
    } else {
      porId.set(m.id, m);
    }
  }
  const reales = [...porId.values()].filter((m) => !m.id.startsWith("tmp-"));
  const lista = [...porId.values()].filter((m) => {
    if (!m.id.startsWith("tmp-")) return true;
    return !reales.some((r) => r.direccion === m.direccion && r.texto === m.texto);
  });
  lista.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  return lista;
}

function aplicarDetalle(
  prev: ConversacionDetalle | null,
  next: ConversacionDetalle,
): ConversacionDetalle {
  if (!prev || prev.id !== next.id) return next;
  const primero = next.mensajes[0]?.created_at;
  const antiguos = primero
    ? prev.mensajes.filter((m) => !m.id.startsWith("tmp-") && m.created_at < primero)
    : [];
  return {
    ...next,
    saldo: next.saldo ?? prev.saldo,
    hayAnteriores: antiguos.length > 0 ? prev.hayAnteriores : next.hayAnteriores,
    mensajes: [...antiguos, ...conservarSignedUrls(prev.mensajes, next.mensajes)],
  };
}

type Props = {
  inicial: ConversacionLista[];
  errorInicial?: string | null;
  seleccionInicial?: ConversacionDetalle | null;
  demo?: boolean;
  /** Deep-link: el SSR solo trajo el chat abierto; completar la lista al montar. */
  hidratarBandeja?: boolean;
};

export function InboxConversaciones({
  inicial,
  errorInicial,
  seleccionInicial,
  demo = false,
  hidratarBandeja = false,
}: Props) {
  const [convs, setConvs] = useState(inicial);
  const [filtro, setFiltro] = useState<FiltroBandeja>("todas");
  const [empresa, setEmpresa] = useState<FiltroEmpresa>("todas");
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(seleccionInicial?.id ?? null);
  const [detalle, setDetalle] = useState<ConversacionDetalle | null>(seleccionInicial ?? null);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [configError] = useState<string | null>(errorInicial ?? null);
  const [toast, setToast] = useState<{ tone: "good" | "crit"; text: string } | null>(null);
  const listaRef = useRef<HTMLDivElement>(null);
  const listaScrollRef = useRef(0);
  const borradoresRef = useRef(new Map<string, string>());
  /** Si el equipo acaba de tomar o devolver, un poll viejo no pisa ese modo. */
  const pollGenRef = useRef(0);
  const modoLocalRef = useRef<{ id: string; modo: "humano" | "agente" } | null>(null);
  const huellaRef = useRef<string | null>(null);
  const cacheHiloRef = useRef(new Map<string, { marca: string | null; promesa: Promise<HiloRapido> }>());
  const warmEnCursoRef = useRef(0);
  /** Si el usuario bajó en la lista, no reordenamos filas en el poll (como WhatsApp). */
  const listaOrdenFijoRef = useRef<string[] | null>(null);
  const selectedIdRef = useRef(selectedId);
  const detalleRef = useRef(detalle);
  const convsRef = useRef(convs);
  selectedIdRef.current = selectedId;
  detalleRef.current = detalle;
  convsRef.current = convs;

  function guardarScrollLista() {
    const el = listaRef.current;
    if (el) listaScrollRef.current = el.scrollTop;
  }

  function aplicarBandeja(prev: ConversacionLista[], next: ConversacionLista[]): ConversacionLista[] {
    if (mismaBandeja(prev, next)) return prev;
    const el = listaRef.current;
    const abajo = (el?.scrollTop ?? listaScrollRef.current) > 64;
    if (!abajo) {
      listaOrdenFijoRef.current = null;
      return next;
    }
    // Mantén el orden que el usuario está viendo; solo actualiza datos y agrega chats nuevos al final.
    const byId = new Map(next.map((c) => [c.id, c]));
    const orden = listaOrdenFijoRef.current ?? prev.map((c) => c.id);
    listaOrdenFijoRef.current = orden;
    const out: ConversacionLista[] = [];
    const vistos = new Set<string>();
    for (const id of orden) {
      const row = byId.get(id);
      if (!row) continue;
      out.push(row);
      vistos.add(id);
    }
    for (const c of next) {
      if (!vistos.has(c.id)) out.push(c);
    }
    return out;
  }

  // Sync URL (preserva ?demo=1).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const base = selectedId
      ? `/cartera/conversaciones/${selectedId}`
      : "/cartera/conversaciones";
    const url = demo ? `${base}?demo=1` : base;
    if (window.location.pathname + window.location.search !== url) {
      window.history.replaceState(null, "", url);
    }
  }, [selectedId, demo]);

  // Marcar leída al abrir (solo datos reales).
  useEffect(() => {
    if (!selectedId || demo) return;
    void accionMarcarLeida(selectedId).then(() => {
      setConvs((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, no_leidos: 0 } : c)),
      );
    });
  }, [selectedId, demo]);

  // Deep-link: pintar el hilo ya; la bandeja completa llega después.
  useEffect(() => {
    if (!hidratarBandeja || demo) return;
    let cancel = false;
    void cargarBandeja().then((r) => {
      if (cancel || r.error) return;
      setConvs((prev) => aplicarBandeja(prev, r.convs));
    });
    return () => {
      cancel = true;
    };
  }, [hidratarBandeja, demo]);

  // El cobro del día es pesado. El hilo ya está en pantalla; el monto de "Hoy" llega después.
  useEffect(() => {
    if (demo) return;
    const sid = detalle?.id;
    const contratoId = detalle?.contrato_id;
    if (!sid || !contratoId) return;
    let cancel = false;
    void cargarSaldoChat(contratoId).then((saldo) => {
      if (cancel) return;
      setDetalle((prev) => (prev && prev.id === sid ? { ...prev, saldo } : prev));
    });
    return () => {
      cancel = true;
    };
  }, [demo, detalle?.id, detalle?.contrato_id]);

  // Polling liviano. La bandeja completa y el hilo solo se piden si cambió algo.
  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    let timer: number | null = null;

    const schedule = () => {
      if (timer) window.clearTimeout(timer);
      if (typeof document !== "undefined" && document.hidden) return;
      const ms = selectedIdRef.current ? POLL_CHAT_MS : POLL_LISTA_MS;
      timer = window.setTimeout(() => {
        void tick();
      }, ms);
    };

    const tick = async () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) {
        schedule();
        return;
      }
      const gen = pollGenRef.current;
      const pulso = await pulsoBandeja(huellaRef.current);
      if (cancelled || pulso.error) {
        schedule();
        return;
      }
      huellaRef.current = pulso.huella;
      if (pulso.igual) {
        schedule();
        return;
      }
      const filas = pulso.filas;
      const prev = convsRef.current;
      const idsPrev = new Set(prev.map((c) => c.id));
      const entroOSalio =
        filas.length !== prev.length || filas.some((f) => !idsPrev.has(f.id));

      if (entroOSalio) {
        const { convs: next, error: errLista } = await cargarBandeja();
        if (!cancelled && !errLista) {
          guardarScrollLista();
          setConvs((p) => aplicarBandeja(p, next));
        }
      } else if (!vigiaIgual(prev, filas)) {
        guardarScrollLista();
        setConvs((p) => aplicarBandeja(p, parchearConVigia(p, filas)));
      }

      const sid = selectedIdRef.current;
      if (sid) {
        const row = filas.find((f) => f.id === sid);
        const cur = detalleRef.current;
        const textoNuevo =
          !!row &&
          !!cur &&
          cur.id === sid &&
          (cur.ultimo_mensaje_at !== row.ultimo_mensaje_at ||
            (cur.ultimo_texto ?? "") !== (row.ultimo_texto ?? ""));
        const metaNueva =
          !!row &&
          !!cur &&
          cur.id === sid &&
          (cur.modo !== row.modo ||
            cur.necesita_humano !== row.necesita_humano ||
            (cur.motivo_escalada ?? "") !== (row.motivo_escalada ?? "") ||
            (cur.ultimo_entrante_at ?? "") !== (row.ultimo_entrante_at ?? ""));
        if (!cur || cur.id !== sid) {
          const { detalle: d } = await cargarHilo(sid);
          if (!cancelled && d && selectedIdRef.current === sid) {
            setDetalle((p) => aplicarDetalle(p, d));
            setConvs((p) => p.map((c) => (c.id === sid ? { ...c, no_leidos: 0 } : c)));
          }
        } else if (textoNuevo) {
          const desde = cur.mensajes.filter((m) => !m.id.startsWith("tmp-")).at(-1)?.created_at;
          if (!desde) {
            const { detalle: d } = await cargarHilo(sid);
            if (!cancelled && d && selectedIdRef.current === sid) {
              setDetalle((p) => aplicarDetalle(p, d));
            }
          } else {
            const { mensajes } = await cargarMensajesDesde(sid, desde);
            if (!cancelled && selectedIdRef.current === sid && mensajes.length) {
              setDetalle((p) => {
                if (!p || p.id !== sid) return p;
                const next = fundirMensajes(p.mensajes, mensajes);
                const igual =
                  next.length === p.mensajes.length &&
                  next.every(
                    (m, i) =>
                      m.id === p.mensajes[i]?.id &&
                      m.texto === p.mensajes[i]?.texto &&
                      m.media_url === p.mensajes[i]?.media_url,
                  );
                return {
                  ...p,
                  mensajes: igual ? p.mensajes : next,
                  ultimo_texto: row?.ultimo_texto ?? p.ultimo_texto,
                  ultimo_mensaje_at: row?.ultimo_mensaje_at ?? p.ultimo_mensaje_at,
                };
              });
            }
          }
          if (!cancelled) {
            setConvs((p) => p.map((c) => (c.id === sid ? { ...c, no_leidos: 0 } : c)));
          }
        }
        if (metaNueva && row && pollGenRef.current === gen && cur && cur.id === sid) {
          const local = modoLocalRef.current;
          if (local && local.id === sid && row.modo === local.modo) modoLocalRef.current = null;
          const modo = local && local.id === sid && row.modo !== local.modo ? local.modo : row.modo;
          setDetalle((p) =>
            p && p.id === sid
              ? {
                  ...p,
                  modo,
                  necesita_humano: row.necesita_humano,
                  motivo_escalada: row.motivo_escalada,
                  ultimo_entrante_at: row.ultimo_entrante_at,
                  ventana_abierta: ventanaCliente(row.ultimo_entrante_at),
                }
              : p,
          );
        }
      }
      schedule();
    };

    const onVis = () => {
      if (!document.hidden) void tick();
      else if (timer) window.clearTimeout(timer);
    };
    document.addEventListener("visibilitychange", onVis);
    schedule();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [demo]);

  // Restaura el scroll de la lista antes del paint, sin animación.
  useLayoutEffect(() => {
    const el = listaRef.current;
    if (!el) return;
    if (Math.abs(el.scrollTop - listaScrollRef.current) > 1) {
      el.scrollTop = listaScrollRef.current;
    }
  }, [convs]);

  function detalleInmediato(c: ConversacionLista): ConversacionDetalle {
    return {
      ...c,
      no_leidos: 0,
      contrato_id: null,
      saldo: null,
      mensajes: [],
      hayAnteriores: false,
      ventana_abierta: ventanaCliente(c.ultimo_entrante_at),
    };
  }

  function warm(id: string, marca: string | null, suave = false): Promise<HiloRapido> {
    const previo = cacheHiloRef.current.get(id);
    if (previo && previo.marca === marca) return previo.promesa;
    if (suave && warmEnCursoRef.current >= 1) {
      return previo?.promesa ?? Promise.resolve({ mensajes: [], hayAnteriores: false, contrato_id: null, modo: "agente", necesita_humano: false, motivo_escalada: null, ultimo_entrante_at: null, ultimo_texto: null, ultimo_mensaje_at: null, estado: "", error: "ocupado" });
    }
    warmEnCursoRef.current += 1;
    const promesa = cargarMensajesRapido(id).finally(() => {
      warmEnCursoRef.current = Math.max(0, warmEnCursoRef.current - 1);
    });
    cacheHiloRef.current.set(id, { marca, promesa });
    window.setTimeout(() => {
      const actual = cacheHiloRef.current.get(id);
      if (actual?.promesa === promesa) cacheHiloRef.current.delete(id);
    }, 12_000);
    return promesa;
  }

  function aplicarRapido(id: string, r: HiloRapido) {
    const local = modoLocalRef.current;
    if (local && local.id === id && r.modo === local.modo) modoLocalRef.current = null;
    const modo = local && local.id === id && r.modo !== local.modo ? local.modo : r.modo;
    setDetalle((prev) => {
      if (!prev || prev.id !== id) return prev;
      const temporales = prev.mensajes.filter((m) => m.id.startsWith("tmp-"));
      return {
        ...prev,
        contrato_id: r.contrato_id,
        modo,
        necesita_humano: r.necesita_humano,
        motivo_escalada: r.motivo_escalada,
        ultimo_entrante_at: r.ultimo_entrante_at,
        ultimo_texto: r.ultimo_texto ?? prev.ultimo_texto,
        ultimo_mensaje_at: r.ultimo_mensaje_at ?? prev.ultimo_mensaje_at,
        estado: r.estado || prev.estado,
        saldo: prev.saldo,
        mensajes: fundirMensajes(r.mensajes, temporales),
        hayAnteriores: r.hayAnteriores,
        ventana_abierta: ventanaCliente(r.ultimo_entrante_at),
      };
    });
  }

  function showToast(tone: "good" | "crit", text: string) {
    setToast({ tone, text });
    window.setTimeout(() => setToast(null), 3200);
  }

  async function abrir(id: string) {
    if (id === selectedId && detalle?.id === id && !cargandoDetalle) return;
    guardarScrollLista();
    setSelectedId(id);
    if (demo) {
      const d = demoDetalle(id);
      setDetalle(d);
      setConvs((prev) => prev.map((c) => (c.id === id ? { ...c, no_leidos: 0 } : c)));
      return;
    }
    const fila = convsRef.current.find((c) => c.id === id) ?? null;
    if (fila) {
      setDetalle((prev) => (prev?.id === id && prev.mensajes.length > 0 ? prev : detalleInmediato(fila)));
      setConvs((prev) => prev.map((c) => (c.id === id ? { ...c, no_leidos: 0 } : c)));
    } else if (detalleRef.current?.id !== id) {
      setDetalle(null);
    }
    setCargandoDetalle(true);
    const r = await warm(id, fila?.ultimo_mensaje_at ?? null);
    if (selectedIdRef.current !== id) return;
    setCargandoDetalle(false);
    if (r.error) {
      showToast("crit", r.error);
      cacheHiloRef.current.delete(id);
      return;
    }
    aplicarRapido(id, r);
  }

  function cerrarDetalle() {
    setSelectedId(null);
    setDetalle(null);
  }

  // Si buscan "AL 53" / "KW 152" y no está en los 400 recientes, lo traemos de la DB.
  useEffect(() => {
    if (demo) return;
    const parsed = parseBusquedaCarro(q);
    if (!parsed.numero) return;
    const t = window.setTimeout(() => {
      void buscarConversacionesPorCarro(q).then((r) => {
        if (!r.convs.length) return;
        setConvs((prev) => {
          const byId = new Map(prev.map((c) => [c.id, c]));
          for (const c of r.convs) byId.set(c.id, c);
          return [...byId.values()];
        });
      });
    }, 250);
    return () => window.clearTimeout(t);
  }, [q, demo]);

  const filtradas = filtrar(convs, filtro, empresa, q);
  const deEmpresa = convs.filter((c) => empresa === "todas" || siglaDe(c) === empresa);
  const contadores = {
    todas: deEmpresa.length,
    responder: deEmpresa.filter((c) => c.necesita_humano).length,
    humano: deEmpresa.filter((c) => c.modo === "humano").length,
    agente: deEmpresa.filter((c) => c.modo === "agente").length,
    excliente: deEmpresa.filter((c) => esExCliente(c)).length,
  };
  const porEmpresa = {
    AL: convs.filter((c) => siglaDe(c) === "AL").length,
    KW: convs.filter((c) => siglaDe(c) === "KW").length,
    GD: convs.filter((c) => siglaDe(c) === "GD").length,
  };

  return (
    <div className="-mx-5 flex h-[calc(100dvh-3rem)] flex-col sm:-mx-8 lg:-mx-12 md:h-dvh">
      <header className="shrink-0 border-b border-line bg-surface px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Cartera</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Conversaciones</h1>
          </div>
          <div className="flex items-center gap-3 text-sm text-muted">
            {contadores.responder > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ambar-wash px-2.5 py-1 text-xs font-medium text-ambar">
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {contadores.responder} por responder
              </span>
            )}
            <span className="hidden text-xs sm:inline">{contadores.todas} chats</span>
          </div>
        </div>
      </header>

      {demo && (
        <div className="shrink-0 border-b border-line bg-surface-2 px-5 py-2 text-center text-xs text-muted sm:px-6">
          <span className="font-medium text-ink">Modo demo</span> — conversaciones de ejemplo. En
          producción los mensajes llegan en vivo desde WhatsApp y el agente responde automáticamente.
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Lista */}
        <aside
          className={`flex w-full shrink-0 flex-col border-r border-line bg-surface md:w-[22rem] lg:w-[26rem] ${
            selectedId ? "hidden md:flex" : "flex"
          }`}
        >
          <div className="shrink-0 space-y-3 border-b border-line p-3">
            <FiltersBar
              variant="bare"
              search={{ value: q, onChange: setQ }}
              searchPlaceholder="Buscar carro, cliente o teléfono…"
              chipGroups={[
                {
                  chips: [
                    { id: "todas", label: "Todas" },
                    { id: "AL", label: "AL", count: porEmpresa.AL },
                    { id: "KW", label: "KW", count: porEmpresa.KW },
                    { id: "GD", label: "GD", count: porEmpresa.GD },
                  ],
                  active: empresa,
                  onChip: (id) => setEmpresa(id as FiltroEmpresa),
                },
                {
                  chips: [
                    { id: "todas", label: "Todas", count: contadores.todas },
                    { id: "responder", label: "Responder", count: contadores.responder },
                    { id: "humano", label: "En humano", count: contadores.humano },
                    { id: "agente", label: "Agente", count: contadores.agente },
                    { id: "excliente", label: "Ex clientes", count: contadores.excliente },
                  ],
                  active: filtro,
                  onChip: (id) => setFiltro(id as FiltroBandeja),
                },
              ]}
            />
          </div>

          <div
            ref={listaRef}
            onScroll={() => {
              const el = listaRef.current;
              if (!el) return;
              listaScrollRef.current = el.scrollTop;
              // Volvió arriba: el próximo poll puede reordenar con normalidad.
              if (el.scrollTop <= 64) listaOrdenFijoRef.current = null;
            }}
            className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
          >
            {configError && (
              <div className="m-3 rounded-md bg-crit/10 px-3 py-2.5 text-xs text-crit ring-1 ring-crit/20">
                {configError}
              </div>
            )}
            {filtradas.map((c) => (
              <ConvRow
                key={c.id}
                c={c}
                active={c.id === selectedId}
                onWarm={(forzado) => {
                  void warm(c.id, c.ultimo_mensaje_at, !forzado);
                }}
                onSelect={() => void abrir(c.id)}
              />
            ))}
            {filtradas.length === 0 && !configError && (
              <p className="px-5 py-12 text-center text-sm text-muted">
                {convs.length === 0 ? (
                  <>
                    Aún no hay conversaciones. Cuando un cliente escriba al WhatsApp, aparecerá aquí.
                    <br />
                    <a
                      href="/cartera/conversaciones?demo=1"
                      className="mt-3 inline-block text-azul underline-offset-2 hover:underline"
                    >
                      Ver demo con conversaciones de ejemplo →
                    </a>
                  </>
                ) : (
                  "Nada coincide con este filtro."
                )}
              </p>
            )}
          </div>
        </aside>

        {/* Chat */}
        <section
          className={`min-w-0 flex-1 flex-col bg-paper ${selectedId ? "flex" : "hidden md:flex"}`}
        >
          {!selectedId && (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="mb-4 h-[2px] w-12 bg-line-strong" />
              <p className="text-xl font-bold">Elige un chat</p>
              <p className="mt-2 max-w-sm text-sm text-muted">
                Responde a clientes, toma el control del agente y envía mensajes por el mismo
                WhatsApp.
              </p>
            </div>
          )}

          {selectedId && (cargandoDetalle || !detalle || detalle.id !== selectedId) && (
            <div className="flex flex-1 items-center justify-center text-sm text-muted">
              Cargando conversación…
            </div>
          )}

          {selectedId && detalle && detalle.id === selectedId && (
            <ChatPanel
              key={detalle.id}
              detalle={detalle}
              demo={demo}
              cargando={cargandoDetalle && detalle.mensajes.length === 0}
              borradores={borradoresRef.current}
              onAccionLocal={(modo) => {
                pollGenRef.current += 1;
                modoLocalRef.current = modo ? { id: detalle.id, modo } : null;
              }}
              onBack={cerrarDetalle}
              onRefresh={async () => {
                if (demo) {
                  const d = demoDetalle(detalle.id);
                  if (d) setDetalle(d);
                  return;
                }
                const id = detalle.id;
                const desde = detalleRef.current?.mensajes.filter((m) => !m.id.startsWith("tmp-")).at(-1)?.created_at;
                if (!desde) {
                  const { detalle: d } = await cargarHilo(id);
                  if (d && selectedIdRef.current === id) setDetalle((prev) => (prev ? aplicarDetalle(prev, d) : d));
                  return;
                }
                const { mensajes } = await cargarMensajesDesde(id, desde);
                if (selectedIdRef.current === id && mensajes.length) {
                  setDetalle((prev) =>
                    prev && prev.id === id ? { ...prev, mensajes: fundirMensajes(prev.mensajes, mensajes) } : prev,
                  );
                }
              }}
              onFlash={(msg) => showToast("good", msg)}
              onMensajeOptimista={(tmpId, texto) => {
                const chatId = detalle.id;
                setDetalle((prev) => {
                  if (!prev || prev.id !== chatId) return prev;
                  if (texto == null) return { ...prev, mensajes: prev.mensajes.filter((m) => m.id !== tmpId) };
                  const ahora = new Date().toISOString();
                  return {
                    ...prev,
                    mensajes: [
                      ...prev.mensajes.filter((m) => m.id !== tmpId),
                      {
                        id: tmpId,
                        direccion: "out",
                        tipo: "text",
                        texto,
                        media_url: null,
                        enviado_por: "Equipo",
                        created_at: ahora,
                      },
                    ],
                    necesita_humano: false,
                    no_leidos: 0,
                    ultimo_texto: texto.slice(0, 140),
                    ultimo_mensaje_at: ahora,
                  };
                });
                if (texto != null) {
                  const ahora = new Date().toISOString();
                  setConvs((prev) =>
                    prev.map((c) =>
                      c.id === chatId
                        ? { ...c, ultimo_texto: texto.slice(0, 140), ultimo_mensaje_at: ahora, necesita_humano: false, no_leidos: 0 }
                        : c,
                    ),
                  );
                }
              }}
              onLocalPatch={(patch) => {
                setDetalle((prev) => (prev ? { ...prev, ...patch } : prev));
                setConvs((prev) =>
                  prev.map((c) =>
                    c.id === detalle.id
                      ? {
                          ...c,
                          modo: patch.modo ?? c.modo,
                          necesita_humano: patch.necesita_humano ?? c.necesita_humano,
                          no_leidos: patch.no_leidos ?? c.no_leidos,
                          ultimo_texto: patch.ultimo_texto ?? c.ultimo_texto,
                          ultimo_mensaje_at: patch.ultimo_mensaje_at ?? c.ultimo_mensaje_at,
                        }
                      : c,
                  ),
                );
              }}
              onDemoAgentReply={(msgs, ultimo) => {
                setDetalle((prev) =>
                  prev ? { ...prev, mensajes: msgs, ultimo_texto: ultimo, ultimo_mensaje_at: new Date().toISOString() } : prev,
                );
                setConvs((prev) =>
                  prev.map((c) =>
                    c.id === detalle.id ? { ...c, ultimo_texto: ultimo, ultimo_mensaje_at: new Date().toISOString() } : c,
                  ),
                );
              }}
            />
          )}
        </section>
      </div>

      {toast && (
        <Toast
          message={toast.text}
          tone={toast.tone}
          onDismiss={() => setToast(null)}
        />
      )}
    </div>
  );
}

function mismaBandeja(a: ConversacionLista[], b: ConversacionLista[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return false;
    if (
      x.id !== y.id ||
      x.ultimo_mensaje_at !== y.ultimo_mensaje_at ||
      x.ultimo_texto !== y.ultimo_texto ||
      x.no_leidos !== y.no_leidos ||
      x.necesita_humano !== y.necesita_humano ||
      x.modo !== y.modo
    ) {
      return false;
    }
  }
  return true;
}

function siglaDe(c: ConversacionLista): string {
  return siglaEmpresa(c.vehiculo?.empresa?.codigo);
}

function filtrar(convs: ConversacionLista[], filtro: FiltroBandeja, empresa: FiltroEmpresa, q: string) {
  return convs.filter((c) => {
    if (empresa !== "todas" && siglaDe(c) !== empresa) return false;
    if (filtro === "responder" && !c.necesita_humano) return false;
    if (filtro === "humano" && c.modo !== "humano") return false;
    if (filtro === "agente" && c.modo !== "agente") return false;
    if (filtro === "excliente" && !esExCliente(c)) return false;
    return coincideBusquedaConversacion(c, q);
  });
}

function ConvRow({
  c,
  active,
  onSelect,
  onWarm,
}: {
  c: ConversacionLista;
  active: boolean;
  onSelect: () => void;
  onWarm?: (forzado?: boolean) => void;
}) {
  const warmTimer = useRef<number | null>(null);
  const unread = c.no_leidos > 0;
  const rowBg = active
    ? "bg-gris-wash"
    : unread
      ? "bg-azul-wash/70 hover:bg-azul-wash"
      : "hover:bg-surface-2";
  return (
    <button
      type="button"
      onClick={onSelect}
      onPointerDown={() => onWarm?.(true)}
      onPointerEnter={() => {
        if (warmTimer.current) window.clearTimeout(warmTimer.current);
        warmTimer.current = window.setTimeout(() => onWarm?.(false), 120);
      }}
      onPointerLeave={() => {
        if (warmTimer.current) window.clearTimeout(warmTimer.current);
        warmTimer.current = null;
      }}
      className={`flex w-full items-start gap-3 border-b border-line px-4 py-3.5 text-left transition ${rowBg} ${
        unread && !active ? "border-l-2 border-l-azul pl-[14px]" : ""
      }`}
    >
      <div
        className={`relative grid h-10 w-10 shrink-0 place-items-center rounded-lg text-[13px] font-bold ${
          c.necesita_humano ? "bg-ambar text-white" : unread ? "bg-azul text-white" : "bg-ink text-white"
        }`}
      >
        {placaConv(c)}
        {unread && (
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-azul ring-2 ring-surface" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className={`truncate text-sm ${unread || c.necesita_humano ? "font-semibold text-ink" : "font-medium"}`}>
            {tituloConv(c)}
          </span>
          <span
            className={`shrink-0 text-[10px] tabular-nums ${
              unread ? "font-semibold text-azul" : "text-faint"
            }`}
          >
            {tiempoRelativo(c.ultimo_mensaje_at)}
          </span>
        </div>
        <p className={`truncate text-[13px] ${unread ? "font-medium text-ink" : "text-muted"}`}>
          {c.cliente?.nombre ? `${c.cliente.nombre} · ` : ""}
          {c.ultimo_texto ?? "Sin mensajes"}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {c.necesita_humano && c.modo === "agente" && (
            <MiniChip tone="warn">Ayuda pedida</MiniChip>
          )}
          {esExCliente(c) && <MiniChip tone="info">Ex cliente</MiniChip>}
          {c.necesita_humano && c.modo === "humano" && (
            <MiniChip tone="warn">Responder</MiniChip>
          )}
          {c.modo === "humano" && !c.necesita_humano && <MiniChip tone="neutral">Humano</MiniChip>}
          {c.modo === "agente" && !c.necesita_humano && <MiniChip tone="good">Agente</MiniChip>}
          {unread && (
            <span className="inline-flex min-w-[1.35rem] items-center justify-center rounded-full bg-azul px-1.5 py-0.5 text-[10px] font-bold text-white">
              {c.no_leidos}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function ChatPanel({
  detalle,
  demo,
  cargando = false,
  borradores,
  onAccionLocal,
  onBack,
  onRefresh,
  onFlash,
  onLocalPatch,
  onMensajeOptimista,
  onDemoAgentReply,
}: {
  detalle: ConversacionDetalle;
  demo?: boolean;
  cargando?: boolean;
  borradores: Map<string, string>;
  onAccionLocal: (modo: "humano" | "agente" | null) => void;
  onBack: () => void;
  onRefresh: () => Promise<void>;
  onFlash: (msg: string) => void;
  onLocalPatch: (patch: Partial<ConversacionDetalle> & Partial<ConversacionLista>) => void;
  onMensajeOptimista: (tmpId: string, texto: string | null) => void;
  onDemoAgentReply?: (msgs: Mensaje[], ultimo: string) => void;
}) {
  const esHumano = detalle.modo === "humano";
  const [pending, startTransition] = useTransition();
  const [accionError, setAccionError] = useState<string | null>(null);
  const [agenteEscribiendo, setAgenteEscribiendo] = useState(false);

  function runAccion(fn: (fd: FormData) => Promise<{ ok: boolean; error?: string }>, labelOk: string) {
    if (demo) {
      setAccionError(null);
      const tomar = fn === accionTomarChat;
      onLocalPatch({
        modo: tomar ? "humano" : "agente",
        necesita_humano: false,
        motivo_escalada: tomar ? detalle.motivo_escalada : null,
      });
      onFlash(labelOk);
      return;
    }
    const tomar = fn === accionTomarChat;
    const devolver = fn === accionDevolverAgente;
    const antes = {
      modo: detalle.modo,
      necesita_humano: detalle.necesita_humano,
      motivo_escalada: detalle.motivo_escalada,
    };
    if (tomar || devolver) onAccionLocal(tomar ? "humano" : "agente");
    if (tomar || devolver) {
      onLocalPatch({
        modo: tomar ? "humano" : "agente",
        necesita_humano: false,
        motivo_escalada: tomar ? detalle.motivo_escalada : null,
        no_leidos: 0,
      });
    }
    const fd = new FormData();
    fd.set("conversacion_id", detalle.id);
    setAccionError(null);
    startTransition(async () => {
      const r = await fn(fd);
      if (!r.ok) {
        if (tomar || devolver) {
          onAccionLocal(null);
          onLocalPatch(antes);
        }
        setAccionError(r.error ?? "Algo falló.");
        return;
      }
      onFlash(labelOk);
    });
  }

  function simularCliente(texto: string) {
    if (!demo || esHumano) return;
    const ahora = new Date().toISOString();
    const msgIn: Mensaje = {
      id: `demo-in-${Date.now()}`,
      direccion: "in",
      tipo: "text",
      texto,
      media_url: null,
      enviado_por: null,
      created_at: ahora,
    };
    const msgs = [...detalle.mensajes, msgIn];
    onLocalPatch({
      mensajes: msgs,
      ultimo_texto: texto.slice(0, 140),
      ultimo_mensaje_at: ahora,
      ultimo_entrante_at: ahora,
    });
    setAgenteEscribiendo(true);
    window.setTimeout(() => {
      const respuesta = demoRespuestaAgente(texto);
      const msgOut: Mensaje = {
        id: `demo-out-${Date.now()}`,
        direccion: "out",
        tipo: "text",
        texto: respuesta,
        media_url: null,
        enviado_por: null,
        created_at: new Date().toISOString(),
      };
      setAgenteEscribiendo(false);
      onDemoAgentReply?.([...msgs, msgOut], respuesta.slice(0, 140));
    }, 1400);
  }

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-line bg-surface px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="rounded-md p-1.5 text-muted hover:bg-paper hover:text-ink md:hidden"
              aria-label="Volver a la lista"
            >
              ←
            </button>
            <h2 className="truncate text-lg font-bold">{tituloConv(detalle)}</h2>
            {esExCliente(detalle) && <MiniChip tone="info">Ex cliente</MiniChip>}
            {esHumano ? (
              <MiniChip tone="warn">Lo llevas tú</MiniChip>
            ) : (
              <MiniChip tone="good">Agente activo</MiniChip>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted">
            {detalle.cliente?.nombre ?? "Cliente sin vincular"}
            {detalle.cliente?.cedula ? ` · ${detalle.cliente.cedula}` : ""}
            {" · "}
            {telefonoBonito(detalle.wa_numero)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="text-right">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted">Hoy</p>
            <p className="text-lg font-bold tabular-nums">{formatSaldo(detalle.saldo)}</p>
          </div>
          {esHumano ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => runAccion(accionDevolverAgente, "Devuelto al agente")}
              className="rounded-md bg-surface px-3 py-2 text-xs font-medium ring-1 ring-line transition hover:bg-paper disabled:opacity-50"
            >
              Devolver al agente
            </button>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => runAccion(accionTomarChat, "Chat tomado — el agente ya no responde")}
              className={`rounded-md px-3 py-2 text-xs font-medium text-surface transition hover:bg-black disabled:opacity-50 ${
                detalle.necesita_humano ? "bg-ambar" : "bg-ink"
              }`}
            >
              {detalle.necesita_humano ? "Tomar control" : "Tomar chat"}
            </button>
          )}
        </div>
      </div>

      {esExCliente(detalle) && (
        <div className="shrink-0 bg-azul-wash px-4 py-2.5 text-sm text-azul ring-1 ring-inset ring-azul/25 sm:px-5">
          <b className="font-semibold">Ex cliente.</b> El agente le contesta con el saldo del Excel, no con la letra diaria.
          {detalle.necesita_humano && !esHumano
            ? ` Este caso pidió a una persona${detalle.motivo_escalada ? `: ${detalle.motivo_escalada}` : ""}. Tomá el chat.`
            : ""}
        </div>
      )}

      {detalle.necesita_humano && !esHumano && !esExCliente(detalle) && (
        <div className="shrink-0 bg-ambar-wash px-4 py-2.5 text-sm text-ambar ring-1 ring-inset ring-ambar/25 sm:px-5">
          <b className="font-semibold">El agente pidió ayuda</b>
          {detalle.motivo_escalada ? ` — ${detalle.motivo_escalada}` : "."}{" "}
          Sigue respondiendo lo que puede. Pulsá <b className="font-semibold">Tomar control</b> para
          callarlo y escribir vos (texto o audio).
        </div>
      )}

      {detalle.necesita_humano && esHumano && (
        <div className="shrink-0 bg-ambar-wash px-4 py-2.5 text-sm text-ambar ring-1 ring-inset ring-ambar/25 sm:px-5">
          <b className="font-semibold">Lo llevás vos.</b>{" "}
          {detalle.motivo_escalada
            ? `Motivo: ${detalle.motivo_escalada}`
            : "Hay un mensaje del cliente esperando."}
        </div>
      )}

      {accionError && (
        <div className="shrink-0 bg-crit/10 px-4 py-2 text-sm text-crit sm:px-5">{accionError}</div>
      )}

      <Thread
        conversacionId={detalle.id}
        mensajes={detalle.mensajes}
        cargando={cargando}
        hayAnteriores={detalle.hayAnteriores}
        agenteEscribiendo={agenteEscribiendo}
        onCargarAnteriores={
          demo
            ? undefined
            : async () => {
                const primero = detalle.mensajes[0]?.created_at;
                if (!primero || !detalle.hayAnteriores) return { mensajes: [], hayAnteriores: false };
                const r = await cargarMensajesAnteriores(detalle.id, primero);
                if (r.error) {
                  setAccionError(r.error);
                  return { mensajes: [], hayAnteriores: true };
                }
                if (r.mensajes.length === 0) {
                  onLocalPatch({ hayAnteriores: false });
                  return { mensajes: [], hayAnteriores: false };
                }
                onLocalPatch({
                  mensajes: [...r.mensajes, ...detalle.mensajes],
                  hayAnteriores: r.hayAnteriores,
                });
                return r;
              }
        }
      />

      {demo && !esHumano && (
        <div className="shrink-0 border-t border-line bg-paper px-4 py-2 sm:px-5">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Simular cliente (demo)
          </p>
          <div className="flex flex-wrap gap-2">
            {[
              "¿Cuánto debo hoy?",
              "Te mando el comprobante en un rato",
              "Gracias por la info",
            ].map((t) => (
              <button
                key={t}
                type="button"
                disabled={agenteEscribiendo}
                onClick={() => simularCliente(t)}
                className="rounded-md bg-surface px-2.5 py-1.5 text-xs text-muted ring-1 ring-line transition hover:text-ink disabled:opacity-40"
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      )}

      <Composer
        conversacionId={detalle.id}
        esHumano={esHumano}
        ventanaAbierta={detalle.ventana_abierta}
        borradores={borradores}
        demo={demo}
        onOptimista={onMensajeOptimista}
        onSent={async (texto) => {
          if (demo) {
            const ahora = new Date().toISOString();
            onLocalPatch({
              mensajes: [
                ...detalle.mensajes,
                {
                  id: `tmp-${Date.now()}`,
                  direccion: "out",
                  tipo: "text",
                  texto,
                  media_url: null,
                  enviado_por: "Equipo",
                  created_at: ahora,
                },
              ],
              necesita_humano: false,
              no_leidos: 0,
              ultimo_texto: texto.slice(0, 140),
              ultimo_mensaje_at: ahora,
            });
            return;
          }
          await onRefresh();
        }}
        onError={setAccionError}
      />
    </>
  );
}

function Thread({
  conversacionId,
  mensajes,
  cargando = false,
  hayAnteriores = false,
  agenteEscribiendo = false,
  onCargarAnteriores,
}: {
  conversacionId: string;
  mensajes: Mensaje[];
  cargando?: boolean;
  hayAnteriores?: boolean;
  agenteEscribiendo?: boolean;
  onCargarAnteriores?: () => Promise<{ mensajes: Mensaje[]; hayAnteriores: boolean }>;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const prevConvRef = useRef<string | null>(null);
  const prevFirstRef = useRef<string | null>(null);
  const prevLastRef = useRef<string | null>(null);
  const anchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const cargandoAnterioresRef = useRef(false);
  const [cargandoAnteriores, setCargandoAnteriores] = useState(false);
  const [mostrarIrAbajo, setMostrarIrAbajo] = useState(false);
  const firstId = mensajes[0]?.id ?? null;
  const lastId = mensajes.at(-1)?.id ?? null;

  function estaAbajo(el: HTMLDivElement) {
    return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  async function pedirAnteriores() {
    if (!onCargarAnteriores || !hayAnteriores || cargandoAnterioresRef.current) return;
    const el = scrollerRef.current;
    if (el) anchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    cargandoAnterioresRef.current = true;
    setCargandoAnteriores(true);
    try {
      await onCargarAnteriores();
    } finally {
      cargandoAnterioresRef.current = false;
      setCargandoAnteriores(false);
    }
  }

  function syncNearBottom() {
    const el = scrollerRef.current;
    if (!el) return;
    const near = estaAbajo(el);
    nearBottomRef.current = near;
    setMostrarIrAbajo((prev) => {
      const next = !near && mensajes.length > 0;
      return prev === next ? prev : next;
    });
    if (el.scrollTop < 160 && el.scrollHeight > el.clientHeight + 8) void pedirAnteriores();
  }

  function pegarAbajoSiCorresponde() {
    if (!nearBottomRef.current) return;
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }

  function irAlFinal() {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
    setMostrarIrAbajo(false);
  }

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    const switched = prevConvRef.current !== conversacionId;
    const llegaElHilo = !switched && prevLastRef.current == null && lastId != null;
    const prepended = !switched && prevFirstRef.current != null && firstId !== prevFirstRef.current;
    const newTail = !switched && !prepended && !llegaElHilo && prevLastRef.current != null && lastId !== prevLastRef.current;

    if (switched || llegaElHilo) {
      el.scrollTop = el.scrollHeight;
      nearBottomRef.current = true;
      setMostrarIrAbajo(false);
    } else if (prepended && anchorRef.current) {
      const delta = el.scrollHeight - anchorRef.current.scrollHeight;
      el.scrollTop = anchorRef.current.scrollTop + Math.max(0, delta);
      anchorRef.current = null;
    } else if ((newTail || agenteEscribiendo) && nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setMostrarIrAbajo(false);
    } else if (newTail) {
      setMostrarIrAbajo(true);
    }

    prevConvRef.current = conversacionId;
    prevFirstRef.current = firstId;
    prevLastRef.current = lastId;
  }, [conversacionId, firstId, lastId, agenteEscribiendo]);

  // Si una foto termina de cargar y el alto cambia, re-ancla solo si ya estabas abajo.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onLoad = (ev: Event) => {
      const t = ev.target;
      if (!(t instanceof HTMLImageElement)) return;
      if (!el.contains(t)) return;
      pegarAbajoSiCorresponde();
    };
    el.addEventListener("load", onLoad, true);
    return () => el.removeEventListener("load", onLoad, true);
  }, [conversacionId]);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollerRef}
        onScroll={syncNearBottom}
        className="flex h-full flex-col gap-2 overflow-y-auto overscroll-contain px-4 py-3 [overflow-anchor:none] sm:px-5"
      >
        {hayAnteriores && (
          <div className="flex justify-center py-2">
            <button
              type="button"
              onClick={() => void pedirAnteriores()}
              disabled={cargandoAnteriores}
              className="rounded-md bg-surface px-3 py-1.5 text-xs text-muted ring-1 ring-line transition hover:text-ink disabled:opacity-50"
            >
              {cargandoAnteriores ? "Cargando…" : "Mensajes anteriores"}
            </button>
          </div>
        )}
        {mensajes.map((m) => {
          const out = m.direccion === "out";
          const system = m.tipo === "system";
          const audio = esNotaDeVoz(m);
          const transcript =
            m.texto &&
            !/^🎤\s*nota de voz$/i.test(m.texto.trim())
              ? m.texto.replace(/^🎤\s*/, "").trim()
              : null;
          return (
            <div
              key={m.id}
              className={`flex ${system ? "justify-center" : out ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[min(82%,30rem)] rounded-2xl px-3.5 py-2 text-sm ${
                  system
                    ? "bg-rojo-wash text-rojo ring-1 ring-rojo/20"
                    : out
                      ? "bg-ink text-white"
                      : "bg-gris-wash text-ink"
                }`}
              >
                {audio && m.signedUrl ? (
                  <AudioNote src={m.signedUrl} outbound={out && !system} />
                ) : null}
                {audio && !m.signedUrl ? (
                  <p className={`mb-1 text-xs ${out && !system ? "text-white/70" : "text-muted"}`}>
                    Nota de voz (sin audio guardado)
                  </p>
                ) : null}
                {m.signedUrl && !audio ? (
                  <ChatImage src={m.signedUrl} onSettled={pegarAbajoSiCorresponde} />
                ) : null}
                {!audio && m.texto ? (
                  <p className="whitespace-pre-wrap leading-relaxed">{m.texto}</p>
                ) : null}
                {audio && transcript ? (
                  <p
                    className={`mt-1.5 whitespace-pre-wrap text-[13px] leading-snug ${
                      out && !system ? "text-white/85" : "text-ink/90"
                    }`}
                  >
                    {transcript}
                  </p>
                ) : null}
                <p
                  className={`mt-1 text-right text-[10px] tabular-nums ${
                    out && !system ? "text-white/55" : "text-muted"
                  }`}
                >
                  {out && !system
                    ? `${m.enviado_por ? m.enviado_por : NOMBRE_AGENTE} · `
                    : ""}
                  {horaMensaje(m.created_at)}
                </p>
              </div>
            </div>
          );
        })}
        {mensajes.length === 0 && !agenteEscribiendo && (
          <p className="py-16 text-center text-sm text-muted">
            {cargando ? "Cargando mensajes…" : "Sin mensajes todavía."}
          </p>
        )}
        {agenteEscribiendo && (
          <div className="flex justify-end">
            <div className="rounded-2xl bg-ink/80 px-4 py-2.5 text-sm text-surface">
              <span className="inline-flex gap-1">
                <span className="animate-pulse">●</span>
                <span className="animate-pulse [animation-delay:150ms]">●</span>
                <span className="animate-pulse [animation-delay:300ms]">●</span>
              </span>
              <span className="ml-2 text-xs text-surface/70">{NOMBRE_AGENTE} escribiendo…</span>
            </div>
          </div>
        )}
      </div>
      {mostrarIrAbajo && (
        <button
          type="button"
          onClick={irAlFinal}
          className="absolute bottom-3 right-4 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-surface text-ink shadow-md ring-1 ring-line transition hover:bg-paper"
          aria-label="Ir al último mensaje"
          title="Ir al final"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
}

/** Hueco fijo antes de que cargue la foto: evita el salto del hilo al abrir. */
function ChatImage({ src, onSettled }: { src: string; onSettled?: () => void }) {
  const [listo, setListo] = useState(false);

  function marcarListo() {
    setListo(true);
    onSettled?.();
  }

  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      className="mb-1.5 block w-[min(100%,14rem)]"
    >
      <span
        className={`relative block h-56 w-full overflow-hidden rounded-md ${
          listo ? "bg-transparent" : "bg-line/70"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="Comprobante"
          decoding="async"
          className={`h-full w-full object-contain transition-opacity duration-150 ${
            listo ? "opacity-100" : "opacity-0"
          }`}
          onLoad={marcarListo}
          onError={marcarListo}
        />
      </span>
    </a>
  );
}

function AudioNote({ src, outbound }: { src: string; outbound: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dur, setDur] = useState(0);

  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    const onTime = () => {
      if (!a.duration || !Number.isFinite(a.duration)) return;
      setProgress(a.currentTime / a.duration);
      setDur(a.duration);
    };
    const onEnd = () => {
      setPlaying(false);
      setProgress(0);
    };
    const onMeta = () => {
      if (Number.isFinite(a.duration)) setDur(a.duration);
    };
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("ended", onEnd);
    a.addEventListener("loadedmetadata", onMeta);
    return () => {
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("ended", onEnd);
      a.removeEventListener("loadedmetadata", onMeta);
    };
  }, [src]);

  function toggle() {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      a.pause();
      setPlaying(false);
    }
  }

  const secs = Math.max(0, Math.round(dur || 0));
  const mm = Math.floor(secs / 60);
  const ss = String(secs % 60).padStart(2, "0");

  return (
    <div className={`flex min-w-[11rem] items-center gap-2.5 ${outbound ? "" : ""}`}>
      <audio ref={ref} src={src} preload="metadata" className="hidden" />
      <button
        type="button"
        onClick={toggle}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
          outbound ? "bg-white/15 text-white hover:bg-white/25" : "bg-ink text-white hover:bg-black"
        }`}
        aria-label={playing ? "Pausar nota de voz" : "Reproducir nota de voz"}
      >
        {playing ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <rect x="2" y="2" width="3" height="8" rx="0.5" />
            <rect x="7" y="2" width="3" height="8" rx="0.5" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <path d="M3 1.5v9l8-4.5-8-4.5z" />
          </svg>
        )}
      </button>
      <div className="min-w-0 flex-1">
        <div
          className={`h-1 overflow-hidden rounded-full ${outbound ? "bg-white/25" : "bg-line"}`}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-100 ${
              outbound ? "bg-white" : "bg-ink"
            }`}
            style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
          />
        </div>
        <p
          className={`mt-1 text-[10px] tabular-nums ${
            outbound ? "text-white/60" : "text-muted"
          }`}
        >
          {secs > 0 ? `${mm}:${ss}` : "Nota de voz"}
        </p>
      </div>
    </div>
  );
}

function Composer({
  conversacionId,
  esHumano,
  ventanaAbierta,
  borradores,
  demo,
  onOptimista,
  onSent,
  onError,
}: {
  conversacionId: string;
  esHumano: boolean;
  ventanaAbierta: boolean;
  borradores: Map<string, string>;
  demo?: boolean;
  onOptimista?: (tmpId: string, texto: string | null) => void;
  onSent: (texto: string) => Promise<void>;
  onError: (msg: string | null) => void;
}) {
  const [texto, setTexto] = useState(() => borradores.get(conversacionId) ?? "");
  const [pending, startTransition] = useTransition();
  const [grabando, setGrabando] = useState(false);
  const [secs, setSecs] = useState(0);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const tickRef = useRef<number | null>(null);
  const puede = esHumano && ventanaAbierta && !pending;

  function guardarBorrador(valor: string) {
    setTexto(valor);
    if (valor) borradores.set(conversacionId, valor);
    else borradores.delete(conversacionId);
  }

  function enviar(raw?: string) {
    const body = (raw ?? texto).trim();
    if (!body || !puede) return;
    onError(null);
    if (demo) {
      guardarBorrador("");
      void onSent(body);
      return;
    }
    const fd = new FormData();
    fd.set("conversacion_id", conversacionId);
    fd.set("texto", body);
    const tmpId = `tmp-${Date.now()}`;
    borradores.set(conversacionId, body);
    setTexto("");
    onOptimista?.(tmpId, body);
    startTransition(async () => {
      const r = await enviarRespuestaHumana(fd);
      if (!r.ok) {
        onOptimista?.(tmpId, null);
        onError(r.error ?? "No se pudo enviar.");
        guardarBorrador(body);
        return;
      }
      borradores.delete(conversacionId);
      await onSent(body);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === "Enter" || e.code === "NumpadEnter") && !e.shiftKey) {
      e.preventDefault();
      enviar();
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    enviar();
  }

  async function iniciarGrabacion() {
    if (!puede || demo || grabando) return;
    onError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferidos = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const mime = preferidos.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (tickRef.current) window.clearInterval(tickRef.current);
        tickRef.current = null;
        setGrabando(false);
        setSecs(0);
        void enviarGrabacion(new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" }));
      };
      mediaRef.current = rec;
      rec.start();
      setGrabando(true);
      setSecs(0);
      tickRef.current = window.setInterval(() => setSecs((s) => s + 1), 1000);
    } catch {
      onError("No pude usar el micrófono. Revisá el permiso del navegador.");
    }
  }

  function detenerGrabacion() {
    const rec = mediaRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    mediaRef.current = null;
  }

  async function enviarGrabacion(blob: Blob) {
    if (blob.size < 200) {
      onError("La nota quedó vacía. Probá de nuevo.");
      return;
    }
    startTransition(async () => {
      try {
        const wav = await blobAWav(blob);
        const fd = new FormData();
        fd.set("conversacion_id", conversacionId);
        fd.set("audio", wav, "nota.wav");
        const r = await enviarAudioHumano(fd);
        if (!r.ok) {
          onError(r.error ?? "No se pudo enviar el audio.");
          return;
        }
        await onSent("🎤 Nota de voz");
      } catch (e) {
        onError(e instanceof Error ? e.message : "No se pudo preparar el audio.");
      }
    });
  }

  return (
    <div className="shrink-0 border-t border-line bg-surface px-3 py-3 sm:px-5">
      {!esHumano && (
        <p className="mb-2 text-xs text-muted">
          El agente está manejando este chat. Pulsá <b className="font-medium">Tomar control</b> para
          escribir o mandar audio.
        </p>
      )}
      {esHumano && !ventanaAbierta && (
        <p className="mb-2 rounded-md bg-ambar-wash px-3 py-2 text-xs text-ambar ring-1 ring-ambar/25">
          Ventana de 24h cerrada. El texto libre espera a que el cliente escriba. Las plantillas de mora y la de Panapass sí se pueden enviar.
        </p>
      )}

      {esHumano && (
        <div className="mb-2 space-y-2">
          {(
            [
              ["Mora", PLANTILLAS_MORA],
              ["Panapass", PLANTILLA_PANAPASS],
            ] as const
          ).map(([titulo, items]) => (
            <div key={titulo}>
              <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.12em] text-muted">{titulo}</p>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {items.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={pending || demo || grabando}
                    onClick={() => {
                      onError(null);
                      startTransition(async () => {
                        const r = await enviarPlantillaMora(conversacionId, p.id);
                        if (!r.ok || !r.texto) {
                          onError(r.error ?? "No se pudo enviar la plantilla.");
                          return;
                        }
                        await onSent(r.texto);
                      });
                    }}
                    className="shrink-0 rounded-md bg-paper px-2.5 py-1.5 text-[11px] text-ink ring-1 ring-line transition hover:bg-surface-2 disabled:opacity-40"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {esHumano && ventanaAbierta && (
        <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
          {RESPUESTAS_RAPIDAS.map((r) => (
            <button
              key={r}
              type="button"
              disabled={pending}
              onClick={() => enviar(r)}
              className="shrink-0 rounded-md bg-paper px-2.5 py-1.5 text-[11px] text-muted ring-1 ring-line transition hover:text-ink disabled:opacity-40"
            >
              {r.length > 42 ? r.slice(0, 40) + "…" : r}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={onSubmit} className="flex items-end gap-2">
        <button
          type="button"
          disabled={!puede || demo}
          onClick={grabando ? detenerGrabacion : iniciarGrabacion}
          title={grabando ? "Detener y enviar" : "Grabar nota de voz"}
          aria-label={grabando ? "Detener grabación" : "Grabar audio"}
          className={`inline-flex shrink-0 items-center rounded-lg px-3 py-2.5 text-sm font-medium ring-1 transition disabled:opacity-40 ${
            grabando
              ? "bg-rojo text-white ring-rojo"
              : "bg-paper text-ink ring-line hover:bg-surface-2"
          }`}
        >
          {grabando ? (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <rect x="4" y="4" width="8" height="8" rx="1" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="6" y="1.5" width="4" height="8" rx="2" />
              <path d="M4.5 7.5a3.5 3.5 0 0 0 7 0" strokeLinecap="round" />
              <path d="M8 11v2.5M6 13.5h4" strokeLinecap="round" />
            </svg>
          )}
          {grabando ? <span className="ml-1.5 tabular-nums">{secs}s</span> : null}
        </button>
        <textarea
          value={texto}
          onChange={(e) => guardarBorrador(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          placeholder={
            !esHumano
              ? "Tomá el control para escribir…"
              : !ventanaAbierta
                ? "Ventana de 24h cerrada"
                : grabando
                  ? "Grabando… pulsá ■ para enviar"
                  : "Escribe tu respuesta… (Enter envía)"
          }
          disabled={!esHumano || !ventanaAbierta || pending || grabando}
          className="flex-1 resize-none rounded-lg bg-paper px-3.5 py-2.5 text-sm ring-1 ring-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ink/20 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!puede || !texto.trim() || grabando}
          className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white transition hover:bg-black disabled:opacity-40"
        >
          {pending ? "…" : "Enviar"}
        </button>
      </form>
    </div>
  );
}

/** Convierte la grabación del navegador a WAV PCM 16 kHz. El servidor lo pasa a nota de voz. */
async function blobAWav(blob: Blob): Promise<File> {
  const ctx = new AudioContext();
  try {
    const raw = await blob.arrayBuffer();
    const audio = await ctx.decodeAudioData(raw.slice(0));
    const wav = encodeWav(audio);
    return new File([wav], "nota.wav", { type: "audio/wav" });
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

function encodeWav(buffer: AudioBuffer): ArrayBuffer {
  const sampleRate = 16000;
  const srcRate = buffer.sampleRate;
  const samples = Math.max(1, Math.round((buffer.length * sampleRate) / srcRate));
  const dataSize = samples * 2;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const last = buffer.length - 1;
  let offset = 44;
  for (let i = 0; i < samples; i++) {
    const x = (i * srcRate) / sampleRate;
    const i0 = Math.min(last, Math.floor(x));
    const i1 = Math.min(last, i0 + 1);
    const t = x - i0;
    const a0 = ch0[i0] ?? 0;
    const a1 = ch0[i1] ?? 0;
    let s = a0 * (1 - t) + a1 * t;
    if (ch1) {
      const b0 = ch1[i0] ?? 0;
      const b1 = ch1[i1] ?? 0;
      s = (s + b0 * (1 - t) + b1 * t) / 2;
    }
    const n = Math.max(-1, Math.min(1, s));
    view.setInt16(offset, n < 0 ? n * 0x8000 : n * 0x7fff, true);
    offset += 2;
  }
  return out;
}

function MiniChip({
  tone,
  children,
}: {
  tone: "good" | "warn" | "neutral" | "info";
  children: ReactNode;
}) {
  const map = {
    good: "bg-verde-wash text-verde",
    warn: "bg-ambar-wash text-ambar",
    neutral: "bg-gris-wash text-gris",
    info: "bg-azul-wash text-azul",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${map[tone]}`}
    >
      {children}
    </span>
  );
}


