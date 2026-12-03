import Link from "next/link";
import { EmptyState, PageHeader, PageShell, StatusChip } from "@/components/kit";
import { etiquetaConcepto } from "@/lib/operaciones/alistamiento-formato";
import { listarAlistamientos } from "@/lib/operaciones/alistamiento";

export const dynamic = "force-dynamic";

function fecha(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export default async function AlistamientoPage() {
  const filas = await listarAlistamientos();
  return (
    <PageShell>
      <PageHeader
        eyebrow="Operaciones"
        title="Revisión y alistamiento"
        subtitle="El formato de antes del mantenimiento. Queda en la hoja de vida del carro, con las fotos."
        action={
          <Link
            href="/operaciones/alistamiento/nuevo"
            className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-black"
          >
            Nuevo formato
          </Link>
        }
      />
      {filas.length === 0 ? (
        <div className="mt-8">
          <EmptyState
            title="Todavía no hay formatos"
            hint="El primero se llena cuando llega un carro, antes de pasarlo a mecánica."
          />
        </div>
      ) : (
        <div className="mt-8 overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                <th className="px-4 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Carro</th>
                <th className="px-4 py-3 font-medium">Concepto</th>
                <th className="px-4 py-3 font-medium">Encargado</th>
                <th className="px-4 py-3 font-medium">Novedades</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-3 tabular-nums">{fecha(f.fecha)}</td>
                  <td className="px-4 py-3 font-medium tabular-nums">{f.carro}</td>
                  <td className="px-4 py-3">{etiquetaConcepto(f.concepto)}</td>
                  <td className="px-4 py-3 text-muted">{f.encargado}</td>
                  <td className="px-4 py-3">
                    {f.novedades > 0 ? (
                      <StatusChip tone="warn">{f.novedades}</StatusChip>
                    ) : (
                      <StatusChip tone="good">OK</StatusChip>
                    )}
                    {f.multaAseo && (
                      <span className="ml-2">
                        <StatusChip tone="crit">Aseo $10</StatusChip>
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/operaciones/alistamiento/${f.id}`} className="font-medium underline-offset-2 hover:underline">
                      Abrir
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PageShell>
  );
}
