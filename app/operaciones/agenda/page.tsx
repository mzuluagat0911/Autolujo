import Link from "next/link";
import { PageHeader, PageShell } from "@/components/kit";
import { hoyPanama, sumarDias } from "@/lib/cartera/fecha";
import { carrosParaAgenda, listarCitasTaller } from "@/lib/operaciones/agenda";
import { listarRegistrosDelDia } from "@/lib/operaciones/registro-taller";
import { AgendaVista } from "./vista";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function rangoEstaSemana(hoy: string): { desde: string; hasta: string } {
  const dow = new Date(`${hoy}T12:00:00Z`).getUTCDay(); // 0=dom..6=sab
  const diffLunes = dow === 0 ? -6 : 1 - dow;
  const desde = sumarDias(hoy, diffLunes);
  return { desde, hasta: sumarDias(desde, 6) };
}

export default async function AgendaTallerPage() {
  const hoy = hoyPanama();
  const semana = rangoEstaSemana(hoy);
  const [{ filas, error }, carros, atendidos] = await Promise.all([
    listarCitasTaller({ desde: semana.desde, hasta: semana.hasta, estado: "todas" }),
    carrosParaAgenda(),
    listarRegistrosDelDia(hoy),
  ]);

  return (
    <PageShell>
      <PageHeader
        eyebrow="Operaciones"
        title="Agenda de taller"
        subtitle="Confirmá llegada y registrá todas las actividades de esa visita. Quedan en la hoja de vida y anclan revisión, mantenimiento y kit."
        action={
          <Link
            href="/operaciones/conversaciones"
            className="rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-line hover:bg-surface-2"
          >
            Conversaciones
          </Link>
        }
      />
      <AgendaVista
        iniciales={filas}
        carros={carros}
        fechaHoy={hoy}
        errorInicial={error ?? atendidos.error}
        atendidosHoy={atendidos.filas}
      />
    </PageShell>
  );
}
