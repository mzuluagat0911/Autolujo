"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as TeclaReact,
} from "react";
import type { CarroAlistamiento } from "@/lib/operaciones/alistamiento";

/** Select con buscador: activos + improductivos / taller. */
export function SelectCarroAlistamiento({
  name,
  carros,
  value,
  required = false,
  onValue,
}: {
  name: string;
  carros: CarroAlistamiento[];
  value?: string;
  required?: boolean;
  onValue?: (vehiculoId: string, carro: CarroAlistamiento | null) => void;
}) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const buscarRef = useRef<HTMLInputElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState("");
  const [valor, setValor] = useState(value ?? "");
  const [resaltado, setResaltado] = useState(0);

  useEffect(() => {
    setValor(value ?? "");
  }, [value]);

  const elegido = useMemo(
    () => carros.find((c) => c.id === valor) ?? null,
    [carros, valor],
  );

  const filtrados = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/[·•._\-]+/g, " ");
    const tokens = needle.split(/\s+/).filter(Boolean);
    const base = tokens.length
      ? carros.filter((c) => {
          const hay = [c.etiqueta, c.conductor, c.placa, c.modelo, c.id]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return tokens.every((t) => hay.includes(t));
        })
      : carros;
    return {
      conCliente: base.filter((c) => !c.sinCliente),
      sinCliente: base.filter((c) => c.sinCliente),
    };
  }, [carros, q]);

  const planos = useMemo(
    () => [...filtrados.conCliente, ...filtrados.sinCliente],
    [filtrados],
  );

  useEffect(() => {
    setResaltado(0);
  }, [q]);

  useEffect(() => {
    if (!abierto) return;
    buscarRef.current?.focus();
    function fuera(e: MouseEvent) {
      if (root.current && !root.current.contains(e.target as Node)) {
        setAbierto(false);
        setQ("");
      }
    }
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setAbierto(false);
        setQ("");
      }
    }
    document.addEventListener("mousedown", fuera);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("keydown", esc);
    };
  }, [abierto]);

  function elegir(c: CarroAlistamiento) {
    setValor(c.id);
    onValue?.(c.id, c);
    setAbierto(false);
    setQ("");
  }

  function teclaBuscar(e: TeclaReact<HTMLInputElement>) {
    e.stopPropagation();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const tope = Math.max(planos.length - 1, 0);
      setResaltado((i) => Math.min(i + 1, tope));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setResaltado((i) => Math.max(i - 1, 0));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const pick = planos[resaltado];
      if (pick) elegir(pick);
    }
  }

  const vacio = planos.length === 0;

  return (
    <label className="flex w-full min-w-0 flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
        Carro
      </span>
      <div ref={root} className="relative w-full min-w-0">
        <input
          name={name}
          value={valor}
          required={required}
          readOnly
          tabIndex={-1}
          aria-hidden
          className="pointer-events-none absolute h-px w-px opacity-0"
          onChange={() => {}}
        />
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={abierto}
          aria-controls={listId}
          onClick={() => setAbierto((v) => !v)}
          className="flex w-full items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2.5 text-left text-sm ring-1 ring-line hover:bg-surface-2 focus:outline-none focus:ring-2 focus:ring-ink/20"
        >
          <span className={elegido ? "truncate text-ink" : "truncate text-muted"}>
            {elegido ? elegido.etiqueta : "Buscar carro, placa o improductivo…"}
          </span>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className={`shrink-0 text-muted transition ${abierto ? "rotate-180" : ""}`}
            aria-hidden
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>

        {abierto && (
          <div
            id={listId}
            role="listbox"
            className="absolute left-0 right-0 z-30 mt-1 overflow-hidden rounded-lg bg-surface shadow-lg ring-1 ring-line"
          >
            <div className="border-b border-line p-2">
              <input
                ref={buscarRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={teclaBuscar}
                placeholder="Ej. KW 163, improductivo, placa…"
                className="w-full rounded-lg bg-paper px-3 py-2 text-sm ring-1 ring-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ink/20"
              />
            </div>
            <div className="max-h-64 overflow-y-auto py-1">
              {vacio ? (
                <p className="px-3 py-2 text-sm text-muted">Ningún carro coincide.</p>
              ) : (
                <>
                  {filtrados.conCliente.length > 0 && (
                    <Grupo
                      titulo={`Con cliente · ${filtrados.conCliente.length}`}
                      items={filtrados.conCliente}
                      valor={valor}
                      resaltadoId={planos[resaltado]?.id ?? null}
                      onPick={elegir}
                    />
                  )}
                  {filtrados.sinCliente.length > 0 && (
                    <Grupo
                      titulo={`Improductivos / taller · ${filtrados.sinCliente.length}`}
                      items={filtrados.sinCliente}
                      valor={valor}
                      resaltadoId={planos[resaltado]?.id ?? null}
                      onPick={elegir}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </label>
  );
}

function Grupo({
  titulo,
  items,
  valor,
  resaltadoId,
  onPick,
}: {
  titulo: string;
  items: CarroAlistamiento[];
  valor: string;
  resaltadoId: string | null;
  onPick: (c: CarroAlistamiento) => void;
}) {
  return (
    <div>
      <p className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
        {titulo}
      </p>
      {items.map((c) => {
        const activo = c.id === valor;
        const foco = c.id === resaltadoId;
        return (
          <button
            key={c.id}
            type="button"
            role="option"
            aria-selected={activo}
            onClick={() => onPick(c)}
            className={`block w-full truncate px-3 py-2 text-left text-sm hover:bg-surface-2 ${
              activo || foco ? "bg-surface-2 font-medium text-ink" : "text-ink"
            }`}
          >
            {c.etiqueta}
          </button>
        );
      })}
    </div>
  );
}
