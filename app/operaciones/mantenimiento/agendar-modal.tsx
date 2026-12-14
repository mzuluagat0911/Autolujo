"use client";

import { useState, useTransition, type FormEvent } from "react";
import { StatusChip, Toast } from "@/components/kit";
import { Field, Select } from "@/components/form";
import { etiquetaTipoCita, type TipoCitaTaller } from "@/lib/operaciones/agenda";
import type { SedeTaller } from "@/lib/operaciones/sede-entrega";
import { agendarYNotificarAction } from "./actions";

function horaDefault(tipo: TipoCitaTaller): string {
  if (tipo === "mantenimiento_6000") return "Entre 9AM a 2PM";
  if (tipo === "revision_mensual") return "de 8:30 a.m. a 3:00 p.m.";
  return "9AM";
}

function fechaCorta(f: string): string {
  const [y, m, d] = f.split("-");
  return y && m && d ? `${d}/${m}` : f;
}

export function BotonAgendarMant({
  vehiculoId,
  carro,
  cliente,
  tipo,
  fechaHoy,
  sedeDefault,
  citaExistente,
}: {
  vehiculoId: string;
  carro: string;
  cliente: string | null;
  tipo: TipoCitaTaller;
  fechaHoy: string;
  sedeDefault: SedeTaller | null;
  citaExistente?: string | null;
}) {
  const [abierto, setAbierto] = useState(false);
  const [citado, setCitado] = useState<string | null>(citaExistente ?? null);
  const [guardado, setGuardado] = useState<{ fecha: string; whatsapp: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "good" | "warn" | "crit" } | null>(null);
  const [pending, start] = useTransition();

  function cerrar() {
    if (pending) return;
    setAbierto(false);
    setGuardado(null);
    setError(null);
  }

  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    start(async () => {
      const r = await agendarYNotificarAction(fd);
      if (!r.ok) {
        setError(r.msg);
        setToast({ msg: r.msg, tone: "crit" });
        return;
      }
      setCitado(r.fecha);
      setGuardado({
        fecha: r.fecha,
        whatsapp: r.whatsappEnviado,
      });
      setToast({
        msg: tipo === "mantenimiento_6000" ? "Mantenimiento agendado." : "Cita guardada.",
        tone: "good",
      });
    });
  }

  return (
    <>
      <div className="flex items-center justify-end gap-2">
        {citado && <StatusChip tone="azul">Citado {fechaCorta(citado)}</StatusChip>}
        <button
          type="button"
          onClick={() => {
            setGuardado(null);
            setError(null);
            setAbierto(true);
          }}
          className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-black"
        >
          Agendar
        </button>
      </div>

      {abierto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={cerrar}
        >
          <div
            className="w-full max-w-md rounded-xl bg-surface p-6 shadow-xl ring-1 ring-line"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  {etiquetaTipoCita(tipo)}
                </p>
                <h3 className="mt-1 text-lg font-semibold text-ink">{carro}</h3>
                {cliente && <p className="mt-0.5 text-sm text-muted">{cliente}</p>}
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                disabled={pending}
                onClick={cerrar}
                className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface-2 hover:text-ink"
              >
                ✕
              </button>
            </div>

            {guardado ? (
              <div className="mt-5">
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-verde">Listo</p>
                <h3 className="mt-1 text-lg font-semibold text-ink">
                  {tipo === "mantenimiento_6000" ? "Mantenimiento agendado" : "Cita guardada"}
                </h3>
                <p className="mt-2 text-sm text-ink">
                  {carro} · {fechaCorta(guardado.fecha)}
                </p>
                <p className="mt-2 text-sm text-muted">
                  {guardado.whatsapp
                    ? "Quedó en la agenda y se envió el WhatsApp al cliente."
                    : "Quedó en la agenda. El WhatsApp no salió: se puede avisar a mano."}
                </p>
                <button
                  type="button"
                  onClick={cerrar}
                  className="mt-5 w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
                >
                  Listo
                </button>
              </div>
            ) : (
            <form onSubmit={enviar} className="mt-5 space-y-4">
              <input type="hidden" name="vehiculo_id" value={vehiculoId} />
              <input type="hidden" name="tipo" value={tipo} />

              <Field
                label="Fecha de la cita"
                name="fecha"
                type="date"
                required
                defaultValue={fechaHoy}
              />

              <Field
                label="Hora"
                name="hora_texto"
                defaultValue={horaDefault(tipo)}
                placeholder={horaDefault(tipo)}
              />

              <Select
                label="Sucursal"
                name="sucursal"
                defaultValue={sedeDefault ?? ""}
                options={[
                  { value: "", label: "Auto (entrega del contrato)" },
                  { value: "juan_diaz", label: "Juan Díaz" },
                  { value: "chorrera", label: "La Chorrera" },
                ]}
              />

              {tipo === "kit_tiempos" && (
                <Field
                  label="Monto que asume el cliente (USD)"
                  name="monto_cliente"
                  placeholder="Ej. 73"
                />
              )}

              {tipo === "atf" && (
                <Field
                  label="Trabajo"
                  name="trabajo"
                  defaultValue="Cambio de aceite ATF y filtro"
                />
              )}

              <p className="text-xs text-muted">
                Esto cita al cliente. El alistamiento y el mantenimiento hecho son otros eventos.
              </p>
              {error && <p className="text-sm text-rojo">{error}</p>}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={cerrar}
                  className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={pending}
                  className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
                >
                  {pending ? "Guardando…" : "Guardar cita"}
                </button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}

      {toast && (
        <Toast
          tone={toast.tone}
          message={toast.msg}
          onDismiss={() => setToast(null)}
        />
      )}
    </>
  );
}
