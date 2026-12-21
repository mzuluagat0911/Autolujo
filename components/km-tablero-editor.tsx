"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { guardarKmTablero } from "@/app/operaciones/km-actions";

export function KmTableroEditor({
  vehiculoId,
  kmActual,
  onSaved,
}: {
  vehiculoId: string;
  kmActual: number | null;
  onSaved: (msg: string) => void;
}) {
  const [km, setKm] = useState(kmActual != null ? String(Math.round(kmActual)) : "");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    setKm(kmActual != null ? String(Math.round(kmActual)) : "");
  }, [kmActual]);

  function guardar() {
    setErr(null);
    start(async () => {
      const r = await guardarKmTablero({ vehiculoId, km });
      if (!r.ok) {
        setErr(r.msg);
        return;
      }
      onSaved(r.msg);
    });
  }

  return (
    <div className="space-y-2">
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
          Km del tablero
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <input
            inputMode="numeric"
            value={km}
            onChange={(e) => setKm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                guardar();
              }
            }}
            placeholder="Kilometraje real"
            className="w-40 rounded-lg bg-surface px-3 py-2.5 text-sm tabular-nums ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          />
          <button
            type="button"
            disabled={pending}
            onClick={guardar}
            className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
          >
            {pending ? "Guardando…" : "Guardar kilometraje"}
          </button>
        </div>
      </label>
      <p className="text-xs text-muted">
        El del tablero. Si el GPS se descontroló, corregilo acá. Mantenimiento, kit y aceite ATF usan este número.
      </p>
      {err ? <p className="text-sm text-rojo">{err}</p> : null}
    </div>
  );
}

export function KmTableroHoja({
  vehiculoId,
  kmActual,
}: {
  vehiculoId: string;
  kmActual: number | null;
}) {
  const router = useRouter();
  const [aviso, setAviso] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <KmTableroEditor
        vehiculoId={vehiculoId}
        kmActual={kmActual}
        onSaved={(msg) => {
          setAviso(msg);
          router.refresh();
        }}
      />
      {aviso ? <p className="text-sm text-muted">{aviso}</p> : null}
    </div>
  );
}
