"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Field, Select } from "@/components/form";
import { abrirPrestamoAction, devolverPrestamoAction } from "./prestamo-actions";

type Opcion = { value: string; label: string };

const SUCURSALES = [
  { value: "juan_diaz", label: "Juan Díaz" },
  { value: "chorrera", label: "La Chorrera" },
];

export function DevolverPrestamo(props: {
  clienteId: string;
  prestamoId: string;
  carroPrestado: string;
  carroPropio: string;
  sigueEnTaller: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [aviso, setAviso] = useState<{ ok: boolean; msg: string } | null>(null);

  return (
    <form
      action={(fd) => {
        setAviso(null);
        start(async () => {
          const r = await devolverPrestamoAction(fd);
          setAviso(r);
          if (r.ok) router.refresh();
        });
      }}
      className="mt-3 grid grid-cols-1 gap-3"
    >
      <input type="hidden" name="cliente_id" value={props.clienteId} />
      <input type="hidden" name="prestamo_id" value={props.prestamoId} />
      <p className="text-sm text-ink">
        El cliente devuelve <span className="font-semibold">{props.carroPrestado}</span>. Ese carro vuelve a la flota y deja de cobrar.
        {props.sigueEnTaller
          ? ` ${props.carroPropio} sigue en el taller.`
          : ` ${props.carroPropio} vuelve a cobrar desde hoy.`}
      </p>
      <Select label="Dónde lo devolvió" name="sucursal" required options={SUCURSALES} defaultValue="juan_diaz" />
      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" name="confirmar" value="si" required className="h-4 w-4" />
        Confirmo que ya devolvió {props.carroPrestado}
      </label>
      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
      >
        {pending ? "Guardando…" : `Devolver ${props.carroPrestado}`}
      </button>
      {aviso && <p className={`text-sm ${aviso.ok ? "text-verde" : "text-rojo"}`}>{aviso.msg}</p>}
    </form>
  );
}

export function PrestamoPanel(props: {
  clienteId: string;
  fechaHoy: string;
  contratos: Opcion[];
  propioUnico: string | null;
  carros: Opcion[];
  motivos: Opcion[];
  letraInicial: string;
  cobraDomingo: boolean;
  enTaller: boolean;
  motivoActual: string;
  abierto: {
    prestamoId: string;
    carroPrestado: string;
    carroPropio: string;
    letra: string;
    sigueEnTaller: boolean;
  } | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [pedir, setPedir] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; msg: string } | null>(null);

  if (props.abierto) {
    return (
      <div className="mt-3 rounded-xl bg-surface p-4 ring-1 ring-line">
        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Préstamo abierto</p>
        <p className="mt-2 text-sm text-ink">
          <span className="font-semibold">{props.abierto.carroPrestado}</span> está prestado a{" "}
          <span className="font-semibold tabular-nums">{props.abierto.letra}</span> por día. El carro propio es{" "}
          {props.abierto.carroPropio}.
        </p>
        <p className="mt-2 text-sm text-ink">
          {props.abierto.carroPropio} no cobra letra diaria. Sus acuerdos de pago pendientes sí se siguen cobrando, aparte de la letra del prestado.
        </p>
        <DevolverPrestamo
          clienteId={props.clienteId}
          prestamoId={props.abierto.prestamoId}
          carroPrestado={props.abierto.carroPrestado}
          carroPropio={props.abierto.carroPropio}
          sigueEnTaller={props.abierto.sigueEnTaller}
        />
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-xl bg-surface p-4 ring-1 ring-line">
      <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Préstamo</p>
      {pedir ? (
        <form
          action={(fd) => {
            setAviso(null);
            start(async () => {
              const r = await abrirPrestamoAction(fd);
              setAviso(r);
              if (r.ok) router.refresh();
            });
          }}
          className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2"
        >
          <input type="hidden" name="cliente_id" value={props.clienteId} />
          <p className="text-sm text-ink sm:col-span-2">
            Solo porque el cliente lo pidió. Hay que elegir el carro que se presta y la letra de ese carro. No lleva cuotas ni abono.
          </p>
          {props.contratos.length > 1 ? (
            <Select label="Carro propio" name="contrato_id" required options={props.contratos} placeholder="Elegí el contrato" />
          ) : (
            <>
              <input type="hidden" name="contrato_id" value={props.contratos[0]?.value ?? ""} />
              <p className="text-sm sm:col-span-2">
                Carro propio: <span className="font-semibold">{props.propioUnico}</span>
              </p>
            </>
          )}
          <Select
            label="Qué carro se presta"
            name="vehiculo_id"
            required
            options={props.carros}
            placeholder={props.carros.length ? "Elegí el carro…" : "No hay carros libres"}
          />
          <Field
            label="Letra del día del prestado"
            name="letra_diaria"
            type="number"
            min="1"
            step="0.01"
            required
            defaultValue={props.letraInicial}
            hint="La letra que corre mientras tiene ese carro."
          />
          <Select
            label="Cobra domingo"
            name="cobra_domingo"
            required
            defaultValue={props.cobraDomingo ? "si" : "no"}
            options={[
              { value: "si", label: "Sí, lunes a domingo" },
              { value: "no", label: "No, lunes a sábado" },
            ]}
          />
          <Field label="Desde cuándo" name="desde" type="date" required defaultValue={props.fechaHoy} hint="Ese día empieza la letra del prestado." />
          <Select label="Sucursal de entrega" name="sucursal" required options={SUCURSALES} defaultValue="juan_diaz" />
          {props.enTaller ? (
            <input type="hidden" name="motivo" value={props.motivoActual} />
          ) : (
            <Select label="Dónde entra el propio" name="motivo" required options={props.motivos} defaultValue="mecanica" />
          )}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={pending || props.carros.length === 0 || props.contratos.length === 0}
              className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
            >
              {pending ? "Guardando…" : "Activar préstamo"}
            </button>
            <button
              type="button"
              onClick={() => setPedir(false)}
              className="rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
            >
              Cancelar
            </button>
          </div>
          {props.carros.length === 0 && (
            <p className="text-sm text-ambar sm:col-span-2">No hay un carro libre para prestar. Tiene que estar por entregar y sin contrato.</p>
          )}
        </form>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-sm text-ink">
            Mecánica y chapistería no prestan un carro. Esto se abre solo cuando el cliente pidió otro.
          </p>
          <button
            type="button"
            onClick={() => setPedir(true)}
            className="w-fit rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
          >
            El cliente pidió un carro
          </button>
        </div>
      )}
      {aviso && <p className={`mt-3 text-sm ${aviso.ok ? "text-verde" : "text-rojo"}`}>{aviso.msg}</p>}
    </div>
  );
}
