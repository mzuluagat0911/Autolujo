import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, PageShell } from "@/components/kit";
import { hoyPanama } from "@/lib/cartera/fecha";
import { etiquetaConcepto } from "@/lib/operaciones/alistamiento-formato";
import { alistamientoDe, carrosParaAlistamiento } from "@/lib/operaciones/alistamiento";
import { FormAlistamiento } from "../../form";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function EditarAlistamientoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [fila, carros] = await Promise.all([alistamientoDe(id), carrosParaAlistamiento()]);
  if (!fila) notFound();

  return (
    <PageShell width="form">
      <PageHeader
        eyebrow="Operaciones"
        title={`Editar · ${fila.carro} · ${etiquetaConcepto(fila.ficha.concepto)}`}
        subtitle="Podés corregir datos, novedades o reemplazar fotos. Al guardar se actualiza el formato y la hoja de vida."
        action={
          <Link
            href={`/operaciones/alistamiento/${fila.id}`}
            className="text-sm font-medium underline-offset-2 hover:underline"
          >
            Cancelar
          </Link>
        }
      />
      <FormAlistamiento
        carros={carros}
        hoy={hoyPanama()}
        inicial={{
          id: fila.id,
          vehiculoId: fila.vehiculoId,
          fecha: fila.fecha,
          km: fila.km,
          ficha: fila.ficha,
        }}
      />
    </PageShell>
  );
}
