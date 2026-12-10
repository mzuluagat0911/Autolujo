"use client";

import { useEffect, useState } from "react";

type Foto = {
  etiqueta: string;
  url: string;
};

export function CarruselFotos({ fotos }: { fotos: Foto[] }) {
  const [indice, setIndice] = useState(0);
  const total = fotos.length;
  const actual = fotos[indice] ?? fotos[0];

  const irAnterior = () => setIndice((i) => (i - 1 + total) % total);
  const irSiguiente = () => setIndice((i) => (i + 1) % total);

  useEffect(() => {
    if (total <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") setIndice((i) => (i - 1 + total) % total);
      if (e.key === "ArrowRight") setIndice((i) => (i + 1) % total);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [total]);

  if (!actual) return null;

  return (
    <section className="mt-8">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Fotos</h2>
        <span className="text-xs tabular-nums text-muted">
          {indice + 1} / {total}
        </span>
      </div>

      <div className="mt-3 overflow-hidden rounded-xl bg-surface ring-1 ring-line">
        <div className="relative flex aspect-[4/3] w-full items-center justify-center bg-surface-2">
          {actual.url ? (
            <a
              href={actual.url}
              target="_blank"
              rel="noreferrer"
              className="flex h-full w-full items-center justify-center"
              title="Abrir foto en tamaño completo"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={actual.url}
                alt={actual.etiqueta}
                className="max-h-full max-w-full object-contain"
              />
            </a>
          ) : (
            <span className="text-sm text-muted">Sin foto</span>
          )}

          {total > 1 && (
            <>
              <button
                type="button"
                onClick={irAnterior}
                aria-label="Foto anterior"
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-ink/80 px-3 py-2 text-sm font-medium text-white backdrop-blur transition hover:bg-ink"
              >
                ←
              </button>
              <button
                type="button"
                onClick={irSiguiente}
                aria-label="Foto siguiente"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-ink/80 px-3 py-2 text-sm font-medium text-white backdrop-blur transition hover:bg-ink"
              >
                →
              </button>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-xs">
          <span className="font-medium text-ink">{actual.etiqueta}</span>
          {actual.url && (
            <a
              href={actual.url}
              target="_blank"
              rel="noreferrer"
              className="text-muted underline underline-offset-2 hover:text-ink"
            >
              Abrir original
            </a>
          )}
        </div>
      </div>

      {total > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {fotos.map((f, i) => {
            const activa = i === indice;
            return (
              <button
                key={`${f.url || f.etiqueta}-${i}`}
                type="button"
                onClick={() => setIndice(i)}
                className={`shrink-0 overflow-hidden rounded-lg bg-surface-2 transition ${
                  activa ? "ring-2 ring-ink" : "opacity-65 ring-1 ring-line hover:opacity-100"
                }`}
                title={f.etiqueta}
              >
                {f.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt={f.etiqueta} className="h-14 w-20 object-cover" />
                ) : (
                  <div className="flex h-14 w-20 items-center justify-center text-[10px] text-muted">
                    Sin foto
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
