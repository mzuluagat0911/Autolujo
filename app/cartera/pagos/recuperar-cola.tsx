"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { recuperarColaComprobantes } from "./actions";

/** Trae fotos de hoy a la cola y corta duplicados. El cron ya lo hace; esto es a mano. */
export function RecuperarCola() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  function correr() {
    setMsg(null);
    start(async () => {
      const r = await recuperarColaComprobantes();
      if (!r.ok) {
        setMsg(r.msg);
        return;
      }
      setMsg(r.msg);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={correr}
        className="rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-60"
      >
        {pending ? "Recuperando…" : "Recuperar fotos"}
      </button>
      {msg && <p className="max-w-[16rem] text-right text-xs text-muted">{msg}</p>}
    </div>
  );
}
