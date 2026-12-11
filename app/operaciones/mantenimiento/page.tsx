import { PageHeader, EmptyState, PageShell } from "@/components/kit";
import { hoyPanama } from "@/lib/cartera/fecha";
import {
  mantenimientoKm,
  kitTiempoKm,
  aceiteAtfKm,
  revisionMensual,
  KM_MANTENIMIENTO,
  KM_KIT_PRIMERA,
  KM_KIT_TIEMPO,
} from "@/lib/operaciones/alertas";
import { armarInforme, fechasInforme } from "@/lib/operaciones/informe-semana";
import { sedesEntregaDe, type SedeTaller } from "@/lib/operaciones/sede-entrega";
import { createServerSupabase } from "@/lib/supabase/server";
import { MantenimientoVista } from "./vista";
import { KitTiempoVista } from "./kit-vista";
import { InformeSemanaVista } from "./informe-vista";
import { TarifarioMecanicaVista } from "./tarifario-vista";

export const dynamic = "force-dynamic";

async function citasProgramadasPorVehiculo(hoy: string): Promise<Record<string, string>> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("citas_taller")
    .select("vehiculo_id, fecha")
    .in("estado", ["programada", "llego"])
    .gte("fecha", hoy)
    .order("fecha", { ascending: true })
    .limit(1000);
  const out: Record<string, string> = {};
  for (const r of (data ?? []) as { vehiculo_id: string; fecha: string }[]) {
    if (!out[r.vehiculo_id]) out[r.vehiculo_id] = String(r.fecha).slice(0, 10);
  }
  return out;
}

export default async function MantenimientoPage() {
  const hoy = hoyPanama();
  const [mant, kit, atf, rev, citasPorVeh] = await Promise.all([
    mantenimientoKm(),
    kitTiempoKm(),
    aceiteAtfKm(),
    revisionMensual(),
    citasProgramadasPorVehiculo(hoy),
  ]);
  const informe = armarInforme(
    fechasInforme(),
    mant.disponible ? mant.items : [],
    kit.disponible ? kit.items : [],
    atf.disponible ? atf.items : [],
    rev.disponible ? rev.items.filter((i) => i.estado !== "ok") : "sin_fecha",
  );

  const ids = new Set<string>();
  for (const i of mant.items) ids.add(i.vehiculoId);
  for (const i of kit.items) ids.add(i.vehiculoId);
  for (const i of atf.items) ids.add(i.vehiculoId);
  if (rev.disponible) for (const i of rev.items) ids.add(i.vehiculoId);
  const sedesMap = await sedesEntregaDe([...ids]);
  const sedesPorVeh: Record<string, SedeTaller> = {};
  for (const [k, v] of sedesMap.entries()) sedesPorVeh[k] = v;

  const vencidos = mant.items.filter((i) => i.estado === "vencido").length;
  const kitCrit = kit.items.filter((i) => i.estado === "vencido").length;

  return (
    <PageShell>
      <PageHeader
        eyebrow="Operaciones"
        title="Mantenimiento"
        subtitle={`Básico cada ${KM_MANTENIMIENTO.toLocaleString("es-PA")} km · kit a los ${KM_KIT_PRIMERA.toLocaleString("es-PA")} y luego cada ${KM_KIT_TIEMPO.toLocaleString("es-PA")}. Agendá por carro y el WhatsApp sale al cliente con esa fecha.`}
        action={
          <div className="hidden text-right sm:block">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
              Por citar
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-rojo">{vencidos}</p>
            <p className="mt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
              Kit de tiempo
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-ambar">{kitCrit}</p>
          </div>
        }
      />

      <InformeSemanaVista
        informe={informe}
        fechaHoy={hoy}
        sedesPorVeh={sedesPorVeh}
        citasPorVeh={citasPorVeh}
      />

      <section className="mt-12">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
          Mantenimiento básico · {KM_MANTENIMIENTO.toLocaleString("es-PA")} km
        </h2>
        {!mant.disponible ? (
          <div className="mt-4">
            <EmptyState
              title="Aún no hay mantenimientos cargados"
              hint="Carga la fecha y el odómetro del último mantenimiento. El avance sale del GPS."
            />
          </div>
        ) : mant.items.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="Sin datos de mantenimiento"
              hint="Cuando cargues la fecha del último mantenimiento, restamos el odómetro del servicio."
            />
          </div>
        ) : (
          <MantenimientoVista
            items={mant.items}
            fechaHoy={hoy}
            sedesPorVeh={sedesPorVeh}
            citasPorVeh={citasPorVeh}
          />
        )}
      </section>

      <section className="mt-12">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
          Kit de tiempo · {KM_KIT_PRIMERA.toLocaleString("es-PA")} km y luego cada {KM_KIT_TIEMPO.toLocaleString("es-PA")}
        </h2>
        <p className="mt-1 mb-4 text-sm text-muted">
          Se cita 5.000 km antes de la marca y hasta 5.000 km después.
        </p>
        {!kit.disponible ? (
          <EmptyState
            title="Sin km actual"
            hint="Cuando los carros tengan km_actual, aparece quién citar para kit de tiempo."
          />
        ) : (
          <KitTiempoVista
            items={kit.items}
            fechaHoy={hoy}
            sedesPorVeh={sedesPorVeh}
            citasPorVeh={citasPorVeh}
          />
        )}
      </section>

      <section className="mt-12">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
          Tarifario de mano de obra (mecánica)
        </h2>
        <p className="mt-1 text-sm text-muted">
          Precios de mano de obra para cobrar y para cuadrar cuentas el día del mantenimiento.
        </p>
        <TarifarioMecanicaVista />
      </section>
    </PageShell>
  );
}
