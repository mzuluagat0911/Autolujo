import Link from "next/link";
import { Suspense } from "react";
import { PageHeader, Kpi, Money, StatusChip } from "@/components/kit";
import { estadosCuentaPanel } from "@/lib/cartera/estado-cuenta-cache";
import { previewEstadoCuenta, enrichExtracto } from "@/lib/cartera/envios";
import { deudasCerradas, type DeudaCerrada } from "@/lib/cartera/deudas-cerradas";
import { etiquetaAlcance, leerAlcance } from "@/lib/cartera/alcance";
import { PruebaEnvio } from "./prueba";
import { DeudoresCerrados } from "./deudores-cerrados";
import { ultimosPagosPorContrato } from "@/lib/cartera/ultimos-pagos";
import { EstadosTabla } from "./tabla";
import { EsqueletoEstados } from "./esqueleto";
import { AgregarIngreso } from "./agregar-ingreso";
import { ingresosEmpresa } from "@/lib/cartera/ingresos-empresa";
import { hoyPanama } from "@/lib/cartera/fecha";
import type { EstadoCuentaFila } from "./types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export default function EstadosCuentaPage() {
  return (
    <div className="mx-auto max-w-6xl py-10">
      <PageHeader
        eyebrow="Cartera"
        title="Estado de cuenta del día"
        subtitle="Lo que debe pagar hoy cada carro. Clic en una fila para ver el detalle completo."
      />
      <Suspense fallback={<EsqueletoEstados />}>
        <EstadosCuerpo />
      </Suspense>
    </div>
  );
}

async function EstadosCuerpo() {
  let estados: EstadoCuentaFila[] = [];
  let error: string | null = null;

  const alcanceP = leerAlcance();
  const cerradasP = deudasCerradas().catch(() => [] as DeudaCerrada[]);

  try {
    estados = await estadosCuentaPanel();
  } catch (e) {
    estados = [];
    error = e instanceof Error ? e.message : "Error";
  }

  const [alcance, cerradas, ultimosPagos] = await Promise.all([
    alcanceP,
    cerradasP,
    ultimosPagosPorContrato(estados.map((e) => e.contratoId)).catch(() => ({})),
  ]);
  const etiqueta = etiquetaAlcance(alcance.codigos);
  const deudaCerradaTotal = cerradas.reduce((a, d) => a + d.saldo, 0);

  const totalACobrar = estados
    .filter((e) => e.totalCobrarHoy > 0.009)
    .reduce((a, e) => a + e.totalCobrarHoy, 0);
  const conRecargo = estados.filter((e) => e.recargosAcumulados > 0.009).length;
  const primero = estados[0] ?? null;

  return (
    <>
      {etiqueta && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatusChip tone="warn">Alcance · {etiqueta}</StatusChip>
          <Link
            href="/admin/alcance"
            className="text-xs font-medium text-muted underline-offset-2 hover:underline"
          >
            Cambiar
          </Link>
        </div>
      )}

      {error ? (
        <p className="mt-8 rounded-xl bg-surface p-6 text-sm text-rojo ring-1 ring-line">{error}</p>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Kpi label="Carros" value={estados.length} />
            <Kpi label="Total a cobrar hoy" value={<Money amount={totalACobrar} />} />
            <Kpi label="Con recargo" value={conRecargo} tone={conRecargo > 0 ? "warn" : "good"} />
            <Kpi label="Deuda ex-clientes" value={<Money amount={deudaCerradaTotal} />} />
          </div>

          <div className="mt-6">
            <PruebaEnvio />
          </div>

          <IngresosEmpresa />

          <EstadosTabla estados={estados} ultimosPagos={ultimosPagos} />

          <div className="mt-10">
            <h2 className="text-lg font-semibold tracking-tight">Ex-clientes con deuda</h2>
            <p className="mt-1 text-sm text-muted">
              Un carro inactivo o devuelto con deuda sigue en el cobro del día, sin letra nueva. Si archivas el caso para pasar el carro a otro cliente, la deuda queda aquí y el agente se la sigue cobrando en el chat de ese cliente, sin letra nueva. Quien no está en el sistema se registra a mano en{" "}
              <Link href="/cartera/ex-clientes" className="font-medium text-ink underline-offset-2 hover:underline">
                Ex clientes
              </Link>
              .
            </p>
            <div className="mt-4">
              <DeudoresCerrados deudas={cerradas} />
            </div>
          </div>

          {primero && (
            <Suspense fallback={null}>
              <PreviewMensaje estado={primero} />
            </Suspense>
          )}
        </>
      )}
    </>
  );
}

async function IngresosEmpresa() {
  const [hoy, ingresos] = await Promise.all([Promise.resolve(hoyPanama()), ingresosEmpresa()]);
  return (
    <AgregarIngreso
      hoy={hoy}
      conceptos={ingresos.conceptos}
      recientes={ingresos.filas}
      errorLista={ingresos.error}
    />
  );
}

async function PreviewMensaje({ estado }: { estado: EstadoCuentaFila }) {
  const ctx = await enrichExtracto(estado);
  const preview = previewEstadoCuenta(estado, ctx);
  const previewLabel = `Vista previa del mensaje (carro ${estado.vehiculoNumero}${estado.totalCobrarHoy <= 0.009 ? " · al día" : ""})`;
  return (
    <div className="mt-8">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
        {previewLabel}
      </h2>
      <div className="mt-3 max-w-md whitespace-pre-wrap rounded-xl bg-ink p-5 text-sm text-paper">
        {preview}
      </div>
    </div>
  );
}
