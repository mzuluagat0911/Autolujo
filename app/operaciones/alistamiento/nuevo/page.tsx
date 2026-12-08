import Link from "next/link";
import { PageHeader, PageShell } from "@/components/kit";
import { hoyPanama } from "@/lib/cartera/fecha";
import { carrosParaAlistamiento } from "@/lib/operaciones/alistamiento";
import { FormAlistamiento } from "../form";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function NuevoAlistamientoPage() {
  const carros = await carrosParaAlistamiento();
  return (
    <PageShell width="form">
      <PageHeader
        eyebrow="Operaciones"
        title="Revisión y alistamiento"
        subtitle="Antes de un mantenimiento, una revisión o una entrega. OK si está bien. Si no, escribí la novedad y subí la foto."
        action={
          <Link href="/operaciones/alistamiento" className="text-sm font-medium underline-offset-2 hover:underline">
            Ver formatos
          </Link>
        }
      />
      <FormAlistamiento carros={carros} hoy={hoyPanama()} />
    </PageShell>
  );
}
