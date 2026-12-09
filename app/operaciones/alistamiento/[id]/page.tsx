import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, PageShell, StatusChip } from "@/components/kit";
import { ITEMS_ALISTAMIENTO, etiquetaConcepto, textoAlistamiento } from "@/lib/operaciones/alistamiento-formato";
import { alistamientoDe } from "@/lib/operaciones/alistamiento";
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
        title={`${fila.carro} · ${etiquetaConcepto(a.concepto)}`}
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
          <dd className="mt-1 text-sm">{a.encargado}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Transmisión</dt>
          <dd className="mt-1 text-sm">{a.transmision === "manual" ? "Manual" : "Automática"}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Aseo</dt>
          <dd className="mt-1 flex items-center gap-2 text-sm">
            <span className="tabular-nums">{a.aseo}/10</span>
            {a.multaAseo && <StatusChip tone="crit">Multa $10</StatusChip>}
          </dd>
        </div>
      </dl>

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

      {a.observacion && (
        <p className="mt-6 whitespace-pre-wrap text-sm text-muted">{a.observacion}</p>
      )}

      {fila.fotos.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold">Fotos</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {fila.fotos.map((f) => (
              <figure key={f.url || f.etiqueta} className="overflow-hidden rounded-xl ring-1 ring-line">
                {f.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt={f.etiqueta} className="aspect-[4/3] w-full object-cover" />
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center bg-surface-2 text-sm text-muted">
                    Sin foto
                  </div>
                )}
                <figcaption className="px-3 py-2 text-xs text-muted">{f.etiqueta}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <p className="mt-8 text-sm text-muted">{textoAlistamiento(a)}</p>

      <EliminarAlistamiento id={fila.id} carro={fila.carro} />
    </PageShell>
  );
}
