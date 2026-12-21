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
        title="Movimiento diario de vehículos"
        subtitle="Marcá todas las novedades de ese ingreso. Quedan en la hoja de vida del carro."
        action={
          <Link href="/operaciones/alistamiento" className="text-sm font-medium underline-offset-2 hover:underline">
            Ver movimientos
          </Link>
        }
      />
      <FormAlistamiento carros={carros} hoy={hoyPanama()} />
    </PageShell>
  );
}
