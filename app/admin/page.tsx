import Link from "next/link";
import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama, inicioMes, mesLargo } from "@/lib/cartera/fecha";
import {
  resumenCobranzaHoy,
  type ResumenCobranza,
} from "@/lib/cartera/resumen-cobranza";
import { resumenComercial, type ResumenComercial } from "@/lib/comercial/resultados";
import { cerrado, ORIGEN_SEGUROS, parseCaso, TITULO_CASO } from "@/lib/seguros/modelo";
import { CobranzaMes } from "@/components/cobranza-mes";
import { PageHeader, Band, Kpi, Money, EmptyState } from "@/components/kit";

export const dynamic = "force-dynamic";

type ResumenSeguros = {
  abiertos: number;
  audiencia: number;
  pagadosMes: number;
  total: number;
};

type Resumen = {
  ok: boolean;
  clientes: number;
  contratos: number;
  vehiculos: number;
  pagosPend: number;
  cobradoHoy: number;
  saldoTotal: number;
  cobranza: ResumenCobranza | null;
  comercial: ResumenComercial | null;
  seguros: ResumenSeguros | null;
  error: string | null;
};

function sumaAgg(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v) || 0;
  if (v && typeof v === "object" && "sum" in v) return Number((v as { sum: unknown }).sum) || 0;
  return 0;
}

async function resumenSegurosHoy(): Promise<ResumenSeguros | null> {
  try {
    const sb = createServerSupabase();
    const mes = hoyPanama().slice(0, 7);
    const [{ count }, { data, error }] = await Promise.all([
      sb
        .from("vehiculo_eventos")
        .select("id", { count: "exact", head: true })
        .eq("origen", ORIGEN_SEGUROS)
        .eq("titulo", TITULO_CASO),
      sb
        .from("vehiculo_eventos")
        .select("detalle")
        .eq("origen", ORIGEN_SEGUROS)
        .eq("titulo", TITULO_CASO)
        .order("fecha", { ascending: false })
        .limit(2500),
    ]);
    if (error) throw error;
    let abiertos = 0;
    let audiencia = 0;
    let pagadosMes = 0;
    for (const r of (data ?? []) as { detalle: string | null }[]) {
      const caso = parseCaso(r.detalle);
      if (!caso) continue;
      if (!cerrado(caso.seccion)) abiertos += 1;
      if (caso.seccion === "audiencia") audiencia += 1;
      if (caso.seccion === "pagado" && caso.fechaPago.startsWith(mes)) pagadosMes += 1;
    }
    return { total: count ?? (data ?? []).length, abiertos, audiencia, pagadosMes };
  } catch {
    return null;
  }
}

async function getResumen(): Promise<Resumen> {
  try {
    const sb = createServerSupabase();
    const hoy = hoyPanama();
    const mesIni = inicioMes(hoy);
    const comercialMes = {
      periodo: "mes" as const,
      desde: mesIni,
      hasta: hoy,
      etiqueta: mesLargo(hoy),
    };
    const [clientes, contratos, vehiculos, pagosPend, cobrado, saldosAgg, cobranza, comercial, seguros] =
      await Promise.all([
        sb.from("clientes").select("*", { count: "exact", head: true }),
        sb.from("contratos").select("*", { count: "exact", head: true }),
        sb.from("vehiculos").select("*", { count: "exact", head: true }),
        sb
          .from("pagos")
          .select("*", { count: "exact", head: true })
          .in("estado_conciliacion", ["pendiente", "manual"]),
        sb.from("pagos").select("monto").in("estado_conciliacion", ["conciliado", "manual"]).eq("fecha", hoy),
        sb.from("vw_saldo_contrato").select("total:saldo_actual.sum()"),
        resumenCobranzaHoy(),
        resumenComercial(comercialMes, { cuadrar: false }),
        resumenSegurosHoy(),
      ]);
    let saldoTotal = 0;
    if (saldosAgg.error) {
      const saldos = await sb.from("vw_saldo_contrato").select("saldo_actual");
      if (saldos.error) throw saldos.error;
      saldoTotal = (saldos.data ?? []).reduce(
        (acc: number, r: { saldo_actual: number | null }) => acc + Number(r.saldo_actual ?? 0),
        0,
      );
    } else {
      const row = (saldosAgg.data ?? [])[0] as { total?: unknown } | undefined;
      saldoTotal = sumaAgg(row?.total);
    }
    const firstErr =
      clientes.error ?? contratos.error ?? vehiculos.error ?? pagosPend.error;
    if (firstErr) throw firstErr;
    const cobradoHoy = (cobrado.data ?? []).reduce(
      (acc: number, r: { monto: number | null }) => acc + Number(r.monto ?? 0),
      0,
    );
    return {
      ok: true,
      clientes: clientes.count ?? 0,
      contratos: contratos.count ?? 0,
      vehiculos: vehiculos.count ?? 0,
      pagosPend: pagosPend.count ?? 0,
      cobradoHoy,
      saldoTotal,
      cobranza,
      comercial: comercial.error ? null : comercial,
      seguros,
      error: null,
    };
  } catch (e) {
    return {
      ok: false,
      clientes: 0,
      contratos: 0,
      vehiculos: 0,
      pagosPend: 0,
      cobradoHoy: 0,
      saldoTotal: 0,
      cobranza: null,
      comercial: null,
      seguros: null,
      error: e instanceof Error ? e.message : "Error",
    };
  }
}

export default async function ResumenPage() {
  const r = await getResumen();

  if (!r.ok) {
    return (
      <div className="pb-16">
        <PageHeader eyebrow="Plataforma" title="Resumen" subtitle="El pulso de todo el negocio" />
        <div className="border border-line bg-surface p-8">
          <h2 className="text-xl font-bold">No se pudo leer la base de datos</h2>
          <p className="mt-2 text-sm text-muted">
            Revisa que el schema esté aplicado en Supabase y las variables de entorno.
          </p>
          <p className="mt-4 bg-surface-2 p-3 font-mono text-xs text-muted">{r.error}</p>
        </div>
      </div>
    );
  }

  const c = r.cobranza;

  return (
    <div className="pb-20">
      <PageHeader
        eyebrow="Inversiones Auto Lujo Panamá"
        title="Resumen"
        subtitle={c ? `Cifras al día ${c.fechaLarga}` : undefined}
        action={
          <div className="hidden text-right sm:block">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Hoy</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-ink">
              <Money amount={r.cobradoHoy} decimals={2} />
            </p>
            <p className="mt-0.5 text-xs text-muted">Cobrado y conciliado</p>
          </div>
        }
      />

      <div className="space-y-16">
        {c && (
          <Band title="Cobranza del mes" status="active">
            <CobranzaMes c={c} mostrarLinkMeta />
          </Band>
        )}

        <Band title="Cartera" status="active">
          <div className="grid grid-cols-1 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <Kpi
                size="hero"
                label="Saldo en cartera"
                value={<Money amount={r.saldoTotal} decimals={2} />}
                hint="Total por cobrar en toda la flota"
              />
            </div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-8 bg-surface px-6 py-8 lg:col-span-7">
              <Kpi
                label="Cobrado hoy"
                value={<Money amount={r.cobradoHoy} decimals={2} />}
                hint="Conciliado / oficina"
              />
              <Kpi
                label="Por conciliar"
                value={r.pagosPend}
                tone={r.pagosPend > 0 ? "warn" : "default"}
                hint="Comprobantes"
              />
              <Kpi label="Contratos" value={r.contratos} hint={`${r.vehiculos} vehículos`} />
              <Kpi label="Clientes" value={r.clientes} hint="En cartera" />
            </div>
          </div>

          <div className="mt-6">
            {r.pagosPend > 0 ? (
              <Link
                href="/cartera/pagos"
                className="flex items-center justify-between rounded-xl bg-ambar-wash px-5 py-4 text-sm ring-1 ring-ambar/25 transition hover:ring-ambar/40"
              >
                <span>
                  <span className="text-lg font-bold tabular-nums text-ambar">{r.pagosPend}</span>
                  <span className="ml-3 text-ink">pagos esperando conciliación</span>
                </span>
                <span className="font-medium text-ambar">Revisar →</span>
              </Link>
            ) : (
              <EmptyState
                title="Nada pendiente por conciliar"
                hint="Cuando un cliente envíe un comprobante por WhatsApp, aparece aquí."
              />
            )}
          </div>
        </Band>

        {r.comercial && (
          <Band title="Comercial" status="active">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi label="Leads" value={r.comercial.leads.toLocaleString("es-PA")} hint="Todos los chats" />
              <Kpi
                label="Con cita"
                value={r.comercial.conCita.toLocaleString("es-PA")}
                hint={pctPaso(r.comercial.conCita, r.comercial.leads)}
              />
              <Kpi
                label="Contratos"
                value={r.comercial.ganados.toLocaleString("es-PA")}
                tone="good"
                hint={pctPaso(r.comercial.ganados, r.comercial.visitas)}
              />
              <Kpi
                label="Seguimiento vencido"
                value={r.comercial.vencidos.toLocaleString("es-PA")}
                tone={r.comercial.vencidos > 0 ? "crit" : "default"}
                hint="Ya toca volver a escribir"
              />
            </div>
            <div className="mt-4">
              <Link
                href="/comercial/resultados"
                className="flex items-center justify-between rounded-xl bg-white px-5 py-4 text-sm ring-1 ring-line transition hover:bg-surface-2"
              >
                <span className="text-ink">Ver embudo, temperatura y WhatsApp</span>
                <span className="font-medium text-ink">Resultados →</span>
              </Link>
            </div>
          </Band>
        )}

        <Band title="Operaciones" status="active">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
            <Link href="/operaciones/hoja-vida" className="block transition hover:opacity-80">
              <Kpi label="Hoja de vida" value="→" hint="Historial editable del carro" />
            </Link>
            <Link href="/operaciones/mantenimiento" className="block transition hover:opacity-80">
              <Kpi label="Mantenimiento" value="→" hint="Básico 6.000 · kit 100.000" />
            </Link>
            <Link href="/operaciones/chapisteria" className="block transition hover:opacity-80">
              <Kpi label="Chapistería" value="→" hint="Tarifas, cajas y talleres" />
            </Link>
            <Link href="/operaciones/licencias" className="block transition hover:opacity-80">
              <Kpi label="Licencias" value="→" hint="Semáforo de vencimiento" />
            </Link>
            <Link href="/operaciones/placas" className="block transition hover:opacity-80">
              <Kpi label="Placas / revisado" value="→" hint="Vencimientos" />
            </Link>
          </div>
        </Band>

        {r.seguros && (
          <Band title="Seguros" status="active">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Link href="/seguros" className="block transition hover:opacity-80">
                <Kpi label="Casos abiertos" value={r.seguros.abiertos.toLocaleString("es-PA")} hint="Sin cerrar" />
              </Link>
              <Link href="/seguros" className="block transition hover:opacity-80">
                <Kpi
                  label="En audiencia"
                  value={r.seguros.audiencia.toLocaleString("es-PA")}
                  tone={r.seguros.audiencia > 0 ? "warn" : "default"}
                  hint="Esperando fecha o fallo"
                />
              </Link>
              <Link href="/seguros?seccion=pagado" className="block transition hover:opacity-80">
                <Kpi
                  label="Pagados este mes"
                  value={r.seguros.pagadosMes.toLocaleString("es-PA")}
                  tone="good"
                  hint="Clic para ver la lista"
                />
              </Link>
              <Link href="/seguros" className="block transition hover:opacity-80">
                <Kpi label="Casos totales" value={r.seguros.total.toLocaleString("es-PA")} hint="Histórico" />
              </Link>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <Link
                href="/seguros"
                className="flex items-center justify-between rounded-xl bg-white px-5 py-4 text-sm ring-1 ring-line transition hover:bg-surface-2"
              >
                <span className="text-ink">Tablero de choques</span>
                <span className="font-medium text-ink">Abrir →</span>
              </Link>
              <Link
                href="/seguros/registros"
                className="flex items-center justify-between rounded-xl bg-white px-5 py-4 text-sm ring-1 ring-line transition hover:bg-surface-2"
              >
                <span className="text-ink">Registros e imprimir</span>
                <span className="font-medium text-ink">Ver →</span>
              </Link>
            </div>
          </Band>
        )}
      </div>
    </div>
  );
}

function pctPaso(parte: number, total: number): string {
  if (!total) return "Sin base";
  return `${Math.round((parte / total) * 100)}% del paso anterior`;
}
