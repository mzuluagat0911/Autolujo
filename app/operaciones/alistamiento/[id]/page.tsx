import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, PageShell, StatusChip } from "@/components/kit";
import {
  ITEMS_ALISTAMIENTO,
  etiquetasConceptos,
  etiquetaTransmision,
  pideChecklist,
  textoAlistamiento,
} from "@/lib/operaciones/alistamiento-formato";
import { alistamientoDe } from "@/lib/operaciones/alistamiento";
import { CarruselFotos } from "./carrusel";
import { EliminarAlistamiento } from "./eliminar";

export const dynamic = "force-dynamic";

function fecha(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export default async function AlistamientoDetallePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const fila = await alistamientoDe(id);
  if (!fila) notFound();
  const a = fila.ficha;

  return (
    <PageShell width="form">
      <PageHeader
        eyebrow="Operaciones"
        title={`${fila.carro} · ${etiquetasConceptos(a)}`}
        subtitle={`${fecha(fila.fecha)}${fila.km != null ? ` · ${fila.km.toLocaleString("es-PA")} km` : ""}${fila.placa ? ` · placa ${fila.placa}` : ""}`}
        action={
          <div className="flex items-center gap-3">
            <Link
              href={`/operaciones/alistamiento/${fila.id}/editar`}
              className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-white hover:bg-black"
            >
              Editar
            </Link>
            <Link href="/operaciones/alistamiento" className="text-sm font-medium underline-offset-2 hover:underline">
              Volver
            </Link>
          </div>
        }
      />

      <dl className="mt-8 grid gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2">
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Conductor</dt>
          <dd className="mt-1 text-sm">{a.conductor || "—"}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Encargado</dt>
          <dd className="mt-1 text-sm">{a.encargado || "—"}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Transmisión</dt>
          <dd className="mt-1 text-sm">{etiquetaTransmision(a.transmision) || "—"}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Aseo</dt>
          <dd className="mt-1 flex items-center gap-2 text-sm">
            <span className="tabular-nums">{a.aseo}/10</span>
            {a.multaAseo && <StatusChip tone="crit">Multa $10</StatusChip>}
          </dd>
        </div>
      </dl>

      {a.diagnostico && (
        <div className="mt-6 rounded-xl bg-surface p-5 ring-1 ring-line">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Mecánica</p>
          <p className="mt-2 whitespace-pre-wrap text-sm">{a.diagnostico}</p>
        </div>
      )}

      {a.detalleOtros && (
        <div className="mt-6 rounded-xl bg-surface p-5 ring-1 ring-line">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Otros</p>
          <p className="mt-2 whitespace-pre-wrap text-sm">{a.detalleOtros}</p>
        </div>
      )}

      {pideChecklist(a.conceptos ?? [a.concepto]) && (
      <ul className="mt-6 divide-y divide-line rounded-xl ring-1 ring-line">
        {ITEMS_ALISTAMIENTO.map((item) => {
          const punto = a.items.find((i) => i.id === item.id);
          const bien = punto?.ok !== false;
          return (
            <li key={item.id} className="flex items-start justify-between gap-4 bg-surface px-4 py-3">
              <div>
                <p className="text-sm">{item.label}</p>
                {!bien && punto?.nota && <p className="mt-1 text-sm text-muted">{punto.nota}</p>}
              </div>
              <StatusChip tone={bien ? "good" : "warn"}>{bien ? "OK" : "Novedad"}</StatusChip>
            </li>
          );
        })}
      </ul>
      )}

      {a.observacion && (
        <p className="mt-6 whitespace-pre-wrap text-sm text-muted">{a.observacion}</p>
      )}

      {fila.fotos.length > 0 && <CarruselFotos fotos={fila.fotos} />}

      <p className="mt-8 text-sm text-muted">{textoAlistamiento(a)}</p>

      <EliminarAlistamiento id={fila.id} carro={fila.carro} />
    </PageShell>
  );
}
