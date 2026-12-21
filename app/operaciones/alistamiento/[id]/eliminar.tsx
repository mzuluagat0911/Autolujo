"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { eliminarAlistamientoAction } from "../actions";

export function EliminarAlistamiento({ id, carro }: { id: string; carro: string }) {
  const router = useRouter();
  const [paso, setPaso] = useState<"cerrado" | "motivo" | "confirmar">("cerrado");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState("");
  const [eliminando, setEliminando] = useState(false);

  function pasarAConfirmar() {
    setError("");
    if (motivo.trim().length < 5) {
      setError("Escribí el motivo de la eliminación (mínimo 5 caracteres).");
      return;
    }
    setPaso("confirmar");
  }

  async function confirmarEliminacion() {
    if (eliminando) return;
    setError("");
    setEliminando(true);
    try {
      const res = await eliminarAlistamientoAction({
        id,
        motivo: motivo.trim(),
        confirmado: true,
      });
      if (!res.ok) {
        setError(res.msg);
        setEliminando(false);
        return;
      }
      router.push("/operaciones/alistamiento");
      router.refresh();
    } catch {
      setError("No se pudo eliminar el movimiento. Intentá de nuevo.");
      setEliminando(false);
    }
  }

  if (paso === "cerrado") {
    return (
      <div className="mt-10 border-t border-line pt-6">
        <button
          type="button"
          onClick={() => {
            setError("");
            setPaso("motivo");
          }}
          className="rounded-lg px-3.5 py-2 text-sm font-medium text-rojo ring-1 ring-rojo/30 transition hover:bg-rojo/5"
        >
          Eliminar movimiento
        </button>
      </div>
    );
  }

  return (
    <div className="mt-10 rounded-xl bg-surface p-5 ring-1 ring-rojo/30">
      <h2 className="text-sm font-semibold text-rojo">Eliminar movimiento de {carro}</h2>

      {paso === "motivo" ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-muted">
            Contanos por qué se va a eliminar este movimiento (por ejemplo: duplicado o carro equivocado).
          </p>
          <textarea
            rows={3}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Motivo de la eliminación…"
            className="w-full rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          />
          {error && <p className="text-sm text-rojo">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={pasarAConfirmar}
              className="rounded-lg bg-rojo px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
            >
              Continuar
            </button>
            <button
              type="button"
              onClick={() => {
                setPaso("cerrado");
                setError("");
              }}
              className="rounded-lg px-4 py-2 text-sm font-medium text-muted ring-1 ring-line hover:text-ink"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-sm">
            Segunda confirmación: ¿seguro que querés eliminar este alistamiento y sus fotos? Esta acción no se puede deshacer.
          </p>
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
            Motivo: {motivo.trim()}
          </p>
          {error && <p className="text-sm text-rojo">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={eliminando}
              onClick={confirmarEliminacion}
              className="rounded-lg bg-rojo px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {eliminando ? "Eliminando…" : "Sí, eliminar definitivamente"}
            </button>
            <button
              type="button"
              disabled={eliminando}
              onClick={() => setPaso("motivo")}
              className="rounded-lg px-4 py-2 text-sm font-medium text-muted ring-1 ring-line hover:text-ink"
            >
              Volver
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
