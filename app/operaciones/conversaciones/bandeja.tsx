"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { EmptyState, FilterChip, FiltersBar } from "@/components/kit";
import type { ChatMantenimiento, MensajeMantenimiento } from "@/lib/operaciones/chats";
import {
  cargarBandejaMantenimiento,
  cargarHiloMantenimiento,
  enviarAudioMantenimiento,
  enviarRespuestaMantenimiento,
} from "./actions";

const POLL_MS = 12_000;

function acuse(entrega: string | null | undefined): { texto: string; tono: string } | null {
  if (entrega === "aceptado") return { texto: "WhatsApp lo aceptó", tono: "text-ambar" };
  if (entrega === "enviado") return { texto: "Enviado", tono: "text-ambar" };
  if (entrega === "entregado") return { texto: "Llegó al celular", tono: "text-verde" };
  if (entrega === "leido") return { texto: "Leído", tono: "text-verde" };
  if (entrega === "fallido") return { texto: "No llegó al celular", tono: "text-rojo" };
  return null;
}

function hora(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("es-PA", { hour: "numeric", minute: "2-digit", timeZone: "America/Panama" });
}

function diaDe(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Panama" });
}

function tituloDia(iso: string): string {
  return new Date(iso).toLocaleDateString("es-PA", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/Panama",
  });
}

function telefono(n: string): string {
  const d = n.replace(/\D/g, "");
  if (d.startsWith("507") && d.length === 11) return `+507 ${d.slice(3, 7)}-${d.slice(7)}`;
  return n.startsWith("+") ? n : `+${n}`;
}

function empresaDe(c: ChatMantenimiento): "AL" | "KW" | "GD" | "" {
  const s = c.carro?.slice(0, 2) ?? "";
  return s === "AL" || s === "KW" || s === "GD" ? s : "";
}

function ventanaAbierta(iso: string | null): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && Date.now() - t < 24 * 60 * 60 * 1000;
}

function ordenar(lista: ChatMantenimiento[]): ChatMantenimiento[] {
  return [...lista].sort((a, b) => {
    if ((b.noLeidos > 0) !== (a.noLeidos > 0)) return (b.noLeidos > 0 ? 1 : 0) - (a.noLeidos > 0 ? 1 : 0);
    return (a.carro || a.nombre || a.waNumero).localeCompare(b.carro || b.nombre || b.waNumero, "es", { numeric: true });
  });
}

function mismaLista(a: ChatMantenimiento[], b: ChatMantenimiento[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return false;
    if (x.id !== y.id || x.ultimoMensajeAt !== y.ultimoMensajeAt || x.ultimoTexto !== y.ultimoTexto || x.noLeidos !== y.noLeidos || x.respondio !== y.respondio || x.ultimaEntrega !== y.ultimaEntrega) {
      return false;
    }
  }
  return true;
}

function aplicarLista(prev: ChatMantenimiento[], next: ChatMantenimiento[], congelar: boolean, orden: string[] | null): { chats: ChatMantenimiento[]; orden: string[] | null } {
  if (mismaLista(prev, next)) return { chats: prev, orden };
  if (!congelar) return { chats: ordenar(next), orden: null };
  const byId = new Map(next.map((c) => [c.id, c]));
  const ids = orden ?? prev.map((c) => c.id);
  const out: ChatMantenimiento[] = [];
  const vistos = new Set<string>();
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    out.push(row);
    vistos.add(id);
  }
  for (const c of next) {
    if (!vistos.has(c.id)) out.push(c);
  }
  return { chats: out, orden: ids };
}

function conservarMedia(prev: MensajeMantenimiento[], next: MensajeMantenimiento[]): MensajeMantenimiento[] {
  const urls = new Map(prev.filter((m) => m.mediaUrl).map((m) => [m.id, m.mediaUrl]));
  if (!urls.size) return next;
  return next.map((m) => (urls.has(m.id) ? { ...m, mediaUrl: urls.get(m.id) ?? m.mediaUrl } : m));
}

function esNota(m: MensajeMantenimiento): boolean {
  if (m.tipo === "audio") return true;
  return /nota de voz|\.(ogg|opus|wav|mp3|m4a|webm|aac)(\?|$)/i.test(m.texto ?? "");
}

export function BandejaMantenimiento({
  inicial,
  errorInicial,
}: {
  inicial: ChatMantenimiento[];
  errorInicial: string | null;
}) {
  const [chats, setChats] = useState(() => ordenar(inicial));
  const [error, setError] = useState(errorInicial);
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState("todas");
  const [empresa, setEmpresa] = useState<"todas" | "AL" | "KW" | "GD">("todas");
  const [sel, setSel] = useState<string | null>(null);
  const [mensajes, setMensajes] = useState<MensajeMantenimiento[]>([]);
  const [hayAnteriores, setHayAnteriores] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [, start] = useTransition();
  const listaRef = useRef<HTMLDivElement>(null);
  const listaScrollRef = useRef(0);
  const ordenRef = useRef<string[] | null>(null);
  const cacheRef = useRef(new Map<string, { mensajes: MensajeMantenimiento[]; hayAnteriores: boolean }>());
  const borradores = useRef(new Map<string, string>());
  const selRef = useRef<string | null>(null);
  selRef.current = sel;

  const visibles = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return chats.filter((c) => {
      if (empresa !== "todas" && empresaDe(c) !== empresa) return false;
      if (filtro === "respondieron" && !c.respondio) return false;
      if (filtro === "sin_respuesta" && c.respondio) return false;
      if (!needle) return true;
      return [c.carro, c.nombre, c.waNumero, c.ultimoTexto].filter(Boolean).join(" ").toLowerCase().includes(needle);
    });
  }, [chats, q, filtro, empresa]);

  const elegido = chats.find((c) => c.id === sel) ?? null;
  const marcaElegido = acuse(elegido?.ultimaEntrega);
  const noLeidos = chats.reduce((n, c) => n + (c.noLeidos || 0), 0);
  const respondieron = chats.filter((c) => c.respondio).length;

  function abrir(id: string) {
    setSel(id);
    setAviso(null);
    const cache = cacheRef.current.get(id);
    if (cache) {
      setMensajes(cache.mensajes);
      setHayAnteriores(cache.hayAnteriores);
    } else {
      setMensajes([]);
      setHayAnteriores(false);
    }
    start(async () => {
      const hilo = await cargarHiloMantenimiento(id);
      if (selRef.current !== id) return;
      if (hilo.error) setError(hilo.error);
      const mensajesNuevos = conservarMedia(cacheRef.current.get(id)?.mensajes ?? [], hilo.mensajes);
      cacheRef.current.set(id, { mensajes: mensajesNuevos, hayAnteriores: hilo.hayAnteriores });
      setMensajes(mensajesNuevos);
      setHayAnteriores(hilo.hayAnteriores);
      setChats((prev) => prev.map((c) => (c.id === id ? { ...c, noLeidos: 0 } : c)));
    });
  }

  function precargar(id: string) {
    if (cacheRef.current.has(id)) return;
    void cargarHiloMantenimiento(id).then((hilo) => {
      if (!hilo.error) cacheRef.current.set(id, { mensajes: hilo.mensajes, hayAnteriores: hilo.hayAnteriores });
    });
  }

  useEffect(() => {
    const t = setInterval(async () => {
      if (document.hidden) return;
      const lista = await cargarBandejaMantenimiento();
      setError(lista.error);
      const el = listaRef.current;
      const congelar = (el?.scrollTop ?? listaScrollRef.current) > 64;
      setChats((prev) => {
        const aplicado = aplicarLista(prev, lista.chats, congelar, ordenRef.current);
        ordenRef.current = aplicado.orden;
        return aplicado.chats;
      });
      const id = selRef.current;
      if (!id) return;
      const marca = lista.chats.find((c) => c.id === id)?.ultimoMensajeAt ?? null;
      const previa = cacheRef.current.get(id);
      const ultima = previa?.mensajes.at(-1)?.createdAt ?? null;
      if (previa && marca && ultima && marca === ultima) return;
      const hilo = await cargarHiloMantenimiento(id);
      if (selRef.current !== id || hilo.error) return;
      const unidos = conservarMedia(previa?.mensajes ?? [], hilo.mensajes);
      cacheRef.current.set(id, { mensajes: unidos, hayAnteriores: hilo.hayAnteriores });
      setMensajes(unidos);
      setHayAnteriores(hilo.hayAnteriores);
    }, POLL_MS);
    return () => clearInterval(t);
  }, []);

  async function anteriores() {
    const id = sel;
    const primero = mensajes[0]?.createdAt;
    if (!id || !primero || !hayAnteriores) return;
    const hilo = await cargarHiloMantenimiento(id, primero);
    if (hilo.error || selRef.current !== id) return;
    setHayAnteriores(hilo.hayAnteriores);
    setMensajes((prev) => {
      const ids = new Set(prev.map((m) => m.id));
      const extra = hilo.mensajes.filter((m) => !ids.has(m.id));
      const unidos = [...extra, ...prev];
      cacheRef.current.set(id, { mensajes: unidos, hayAnteriores: hilo.hayAnteriores });
      return unidos;
    });
  }

  function optimista(tmpId: string, texto: string | null) {
    setMensajes((prev) => {
      const sin = prev.filter((m) => m.id !== tmpId);
      if (!texto) return sin;
      return [...sin, { id: tmpId, direccion: "out", tipo: "text", texto, mediaUrl: null, createdAt: new Date().toISOString(), autorNombre: "Taller", entrega: null, entregaError: null }];
    });
  }

  return (
    <div className="-mx-5 flex h-[calc(100dvh-3rem)] flex-col sm:-mx-8 lg:-mx-12 md:h-dvh">
      <header className="shrink-0 border-b border-line bg-surface px-5 py-4 sm:px-6">
        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Operaciones</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">Conversaciones</h1>
            <p className="mt-1 text-sm text-muted">
              WhatsApp +507 6623-6501
              {" · "}
              <span className="tabular-nums">{chats.length}</span> chats
              {" · "}
              <span className="tabular-nums">{respondieron}</span> respondieron
              {noLeidos > 0 ? (
                <>
                  {" · "}
                  <span className="font-medium tabular-nums text-ink">{noLeidos}</span> sin leer
                </>
              ) : null}
            </p>
          </div>
          <Link href="/operaciones/agenda" className="rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2">
            Agenda
          </Link>
        </div>
      </header>

      {error && <p className="shrink-0 border-b border-line bg-ambar-wash px-5 py-2.5 text-sm text-ink">{error}</p>}

      <div className="flex min-h-0 flex-1">
        <aside className={`${sel ? "hidden sm:flex" : "flex"} w-full shrink-0 flex-col border-r border-line bg-surface sm:w-80`}>
          <div className="shrink-0 border-b border-line p-3">
            <FiltersBar variant="bare" search={{ value: q, onChange: setQ }} searchPlaceholder="Carro, cliente o número…" />
            <div className="mt-2 flex gap-2 overflow-x-auto">
              <FilterChip active={filtro === "todas"} onClick={() => setFiltro("todas")}>Todas</FilterChip>
              <FilterChip active={filtro === "sin_respuesta"} onClick={() => setFiltro("sin_respuesta")}>Sin respuesta</FilterChip>
              <FilterChip active={filtro === "respondieron"} onClick={() => setFiltro("respondieron")}>Respondieron</FilterChip>
            </div>
            <div className="mt-2 flex gap-2">
              {(["todas", "AL", "KW", "GD"] as const).map((id) => (
                <FilterChip key={id} active={empresa === id} onClick={() => setEmpresa(id)}>
                  {id === "todas" ? "Empresas" : id}
                </FilterChip>
              ))}
            </div>
          </div>
          <div
            ref={listaRef}
            className="min-h-0 flex-1 overflow-y-auto"
            onScroll={(e) => {
              listaScrollRef.current = e.currentTarget.scrollTop;
              if (e.currentTarget.scrollTop <= 64) ordenRef.current = null;
            }}
          >
            {visibles.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title={chats.length === 0 ? "Sin chats aún" : "Sin coincidencias"}
                  hint={chats.length === 0 ? "Cuando escriban al número de mantenimiento, aparecen acá." : "Probá otro texto de búsqueda."}
                />
              </div>
            ) : (
              visibles.map((c) => {
                const marca = acuse(c.ultimaEntrega);
                return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => abrir(c.id)}
                  onMouseEnter={() => precargar(c.id)}
                  className={`block w-full border-b border-line px-4 py-3 text-left transition hover:bg-surface-2 ${c.id === sel ? "bg-surface-2" : "bg-surface"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">{c.carro || c.nombre || telefono(c.waNumero)}</span>
                    {c.noLeidos > 0 && (
                      <span className="rounded-full bg-ink px-1.5 text-[11px] font-medium tabular-nums text-white">{c.noLeidos}</span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted">
                    {[c.carro ? c.nombre : null, telefono(c.waNumero)].filter(Boolean).join(" · ")}
                  </p>
                  <p className="mt-1 truncate text-[12px] text-muted">{c.ultimoTexto || "Sin mensajes"}</p>
                  <p className="mt-0.5 text-[10px] text-faint">
                    {hora(c.ultimoMensajeAt)}
                    {marca ? (
                      <>
                        {" · "}
                        <span className={marca.tono}>{marca.texto}</span>
                      </>
                    ) : null}
                  </p>
                </button>
                );
              })
            )}
          </div>
        </aside>

        <section className={`${sel ? "flex" : "hidden"} min-w-0 flex-1 flex-col sm:flex`}>
          {!elegido ? (
            <div className="m-6">
              <EmptyState title="Elegí un chat" hint="Respondé desde el número de mantenimiento. El cliente solo confirma o mueve citas." />
            </div>
          ) : (
            <>
              <div className="shrink-0 border-b border-line bg-surface px-5 py-3">
                <button type="button" onClick={() => setSel(null)} className="mb-1 text-[12px] text-muted hover:text-ink sm:hidden">
                  ← Chats
                </button>
                <p className="text-sm font-semibold text-ink">{elegido.carro || elegido.nombre || telefono(elegido.waNumero)}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {[elegido.carro ? elegido.nombre : null, telefono(elegido.waNumero)].filter(Boolean).join(" · ")}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  <span className={elegido.respondio ? "text-verde" : "text-ambar"}>
                    {elegido.respondio ? "El cliente respondió" : "El cliente no ha respondido"}
                  </span>
                  {marcaElegido ? (
                    <>
                      {" · "}
                      <span className={marcaElegido.tono}>{marcaElegido.texto}</span>
                    </>
                  ) : null}
                </p>
              </div>
              <Hilo
                key={elegido.id}
                conversacionId={elegido.id}
                mensajes={mensajes}
                hayAnteriores={hayAnteriores}
                onAnteriores={anteriores}
              />
              <Composer
                key={`c-${elegido.id}`}
                conversacionId={elegido.id}
                abierta={ventanaAbierta(elegido.ultimoEntranteAt)}
                borradores={borradores.current}
                aviso={aviso}
                onAviso={setAviso}
                onOptimista={optimista}
                onEnviado={() => abrir(elegido.id)}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function Hilo({
  conversacionId,
  mensajes,
  hayAnteriores,
  onAnteriores,
}: {
  conversacionId: string;
  mensajes: MensajeMantenimiento[];
  hayAnteriores: boolean;
  onAnteriores: () => Promise<void>;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const nearRef = useRef(true);
  const prevFirst = useRef<string | null>(null);
  const prevLast = useRef<string | null>(null);
  const anchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const [irAbajo, setIrAbajo] = useState(false);
  const [cargando, setCargando] = useState(false);
  const firstId = mensajes[0]?.id ?? null;
  const lastId = mensajes.at(-1)?.id ?? null;

  function alFinal() {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    nearRef.current = true;
    setIrAbajo(false);
  }

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const switched = prevFirst.current == null && prevLast.current == null;
    const prepended = prevFirst.current != null && firstId !== prevFirst.current;
    const newTail = !prepended && prevLast.current != null && lastId !== prevLast.current;
    if (switched || (prevLast.current == null && lastId)) {
      el.scrollTop = el.scrollHeight;
      nearRef.current = true;
      setIrAbajo(false);
    } else if (prepended && anchorRef.current) {
      const delta = el.scrollHeight - anchorRef.current.scrollHeight;
      el.scrollTop = anchorRef.current.scrollTop + Math.max(0, delta);
      anchorRef.current = null;
    } else if (newTail && nearRef.current) {
      el.scrollTop = el.scrollHeight;
    } else if (newTail) {
      setIrAbajo(true);
    }
    prevFirst.current = firstId;
    prevLast.current = lastId;
  }, [conversacionId, firstId, lastId]);

  let diaPrevio = "";
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollerRef}
        onScroll={() => {
          const el = scrollerRef.current;
          if (!el) return;
          const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          nearRef.current = near;
          setIrAbajo(!near && mensajes.length > 0);
        }}
        className="flex h-full flex-col gap-2 overflow-y-auto overscroll-contain bg-paper px-4 py-3 [overflow-anchor:none] sm:px-5"
      >
        {hayAnteriores && (
          <div className="flex justify-center py-2">
            <button
              type="button"
              disabled={cargando}
              onClick={() => {
                const el = scrollerRef.current;
                if (el) anchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
                setCargando(true);
                void onAnteriores().finally(() => setCargando(false));
              }}
              className="rounded-md bg-surface px-3 py-1.5 text-xs text-muted ring-1 ring-line hover:text-ink disabled:opacity-50"
            >
              {cargando ? "Cargando…" : "Mensajes anteriores"}
            </button>
          </div>
        )}
        {mensajes.map((m) => {
          const dia = diaDe(m.createdAt);
          const separador = dia !== diaPrevio ? tituloDia(m.createdAt) : null;
          diaPrevio = dia;
          const out = m.direccion === "out";
          const audio = esNota(m);
          const marca = out ? acuse(m.entrega) : null;
          return (
            <div key={m.id}>
              {separador && <p className="py-2 text-center text-[11px] capitalize text-muted">{separador}</p>}
              <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[min(82%,30rem)] rounded-2xl px-3.5 py-2 text-sm ${out ? "bg-ink text-white" : "bg-gris-wash text-ink"}`}>
                  {audio && m.mediaUrl ? <AudioNote src={m.mediaUrl} outbound={out} /> : null}
                  {m.mediaUrl && !audio ? <ChatImage src={m.mediaUrl} /> : null}
                  {!audio && m.texto ? <p className="whitespace-pre-wrap leading-relaxed">{m.texto}</p> : null}
                  <p className={`mt-1 text-right text-[10px] tabular-nums ${out ? "text-white/55" : "text-muted"}`}>
                    {out ? `${m.autorNombre || "Taller"} · ` : "Cliente · "}
                    {hora(m.createdAt)}
                    {marca ? ` · ${marca.texto}` : ""}
                    {out && m.entrega === "fallido" && m.entregaError ? ` · ${m.entregaError}` : ""}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
        {mensajes.length === 0 && <p className="py-16 text-center text-sm text-muted">Cargando mensajes…</p>}
      </div>
      {irAbajo && (
        <button
          type="button"
          onClick={alFinal}
          className="absolute bottom-3 right-4 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-surface text-ink shadow-md ring-1 ring-line hover:bg-paper"
          aria-label="Ir al último mensaje"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </div>
  );
}

function Composer({
  conversacionId,
  abierta,
  borradores,
  aviso,
  onAviso,
  onOptimista,
  onEnviado,
}: {
  conversacionId: string;
  abierta: boolean;
  borradores: Map<string, string>;
  aviso: string | null;
  onAviso: (v: string | null) => void;
  onOptimista: (id: string, texto: string | null) => void;
  onEnviado: () => void;
}) {
  const [texto, setTexto] = useState(() => borradores.get(conversacionId) ?? "");
  const [pending, start] = useTransition();
  const [grabando, setGrabando] = useState(false);
  const [secs, setSecs] = useState(0);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const tickRef = useRef<number | null>(null);

  function guardar(valor: string) {
    setTexto(valor);
    if (valor) borradores.set(conversacionId, valor);
    else borradores.delete(conversacionId);
  }

  function enviar(raw?: string) {
    const body = (raw ?? texto).trim();
    if (!body || !abierta || pending) return;
    onAviso(null);
    const fd = new FormData();
    fd.set("conversacion_id", conversacionId);
    fd.set("texto", body);
    const tmpId = `tmp-${Date.now()}`;
    guardar("");
    onOptimista(tmpId, body);
    start(async () => {
      const r = await enviarRespuestaMantenimiento(fd);
      if (!r.ok) {
        onOptimista(tmpId, null);
        onAviso(r.error ?? "No se pudo enviar.");
        guardar(body);
        return;
      }
      borradores.delete(conversacionId);
      onEnviado();
    });
  }

  async function iniciarGrabacion() {
    if (!abierta || pending || grabando) return;
    onAviso(null);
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
        setGrabando(false);
        setSecs(0);
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        void enviarGrabacion(blob);
      };
      mediaRef.current = rec;
      rec.start();
      setGrabando(true);
      setSecs(0);
      tickRef.current = window.setInterval(() => setSecs((s) => s + 1), 1000);
    } catch {
      onAviso("No pude usar el micrófono. Revisá el permiso del navegador.");
    }
  }

  async function enviarGrabacion(blob: Blob) {
    if (blob.size < 200) {
      onAviso("La nota quedó vacía. Probá de nuevo.");
      return;
    }
    start(async () => {
      try {
        const wav = await blobAWav(blob);
        const fd = new FormData();
        fd.set("conversacion_id", conversacionId);
        fd.set("audio", wav, "nota.wav");
        const r = await enviarAudioMantenimiento(fd);
        if (!r.ok) {
          onAviso(r.error ?? "No se pudo enviar el audio.");
          return;
        }
        onEnviado();
      } catch (e) {
        onAviso(e instanceof Error ? e.message : "No se pudo preparar el audio.");
      }
    });
  }

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        enviar();
      }}
      className="shrink-0 border-t border-line bg-surface px-4 py-3"
    >
      {!abierta && (
        <p className="mb-2 rounded-md bg-ambar-wash px-3 py-2 text-xs text-ambar ring-1 ring-ambar/25">
          Ventana de 24 horas cerrada. El texto y el audio esperan a que el cliente escriba. El aviso de la cita ya salió por plantilla.
        </p>
      )}
      {aviso && <p className="mb-2 text-sm text-rojo">{aviso}</p>}
      <div className="flex items-end gap-2">
        <button
          type="button"
          disabled={!abierta || pending}
          onClick={() => (grabando ? mediaRef.current?.stop() : void iniciarGrabacion())}
          className="rounded-lg bg-white px-3 py-2.5 text-sm text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-40"
        >
          {grabando ? `Parar ${secs}s` : "Audio"}
        </button>
        <textarea
          value={texto}
          disabled={!abierta || grabando}
          rows={2}
          placeholder={abierta ? "Escribí desde el número de mantenimiento…" : "Esperando que el cliente escriba…"}
          className="min-h-[44px] flex-1 resize-none rounded-lg bg-white px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20 disabled:opacity-50"
          onChange={(e) => guardar(e.target.value)}
          onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              enviar();
            }
          }}
        />
        <button
          type="submit"
          disabled={!abierta || pending || grabando || !texto.trim()}
          className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-40"
        >
          {pending ? "…" : "Enviar"}
        </button>
      </div>
    </form>
  );
}

function ChatImage({ src }: { src: string }) {
  const [listo, setListo] = useState(false);
  return (
    <a href={src} target="_blank" rel="noreferrer" className="mb-1.5 block w-[min(100%,14rem)]">
      <span className={`relative block h-56 w-full overflow-hidden rounded-md ${listo ? "bg-transparent" : "bg-line/70"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="Foto"
          decoding="async"
          className={`h-full w-full object-contain transition-opacity duration-150 ${listo ? "opacity-100" : "opacity-0"}`}
          onLoad={() => setListo(true)}
          onError={() => setListo(true)}
        />
      </span>
    </a>
  );
}

function AudioNote({ src, outbound }: { src: string; outbound: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  return (
    <div className="mb-1 flex items-center gap-2">
      <button
        type="button"
        onClick={() => {
          const a = ref.current;
          if (!a) return;
          if (a.paused) void a.play();
          else a.pause();
        }}
        className={`rounded-full px-2.5 py-1 text-xs ${outbound ? "bg-white/15 text-white" : "bg-white text-ink ring-1 ring-line"}`}
      >
        {playing ? "Pausa" : "Oír"}
      </button>
      <audio
        ref={ref}
        src={src}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </div>
  );
}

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
    let s = (ch0[i0] ?? 0) * (1 - t) + (ch0[i1] ?? 0) * t;
    if (ch1) s = (s + (ch1[i0] ?? 0) * (1 - t) + (ch1[i1] ?? 0) * t) / 2;
    const n = Math.max(-1, Math.min(1, s));
    view.setInt16(offset, n < 0 ? n * 0x8000 : n * 0x7fff, true);
    offset += 2;
  }
  return out;
}
