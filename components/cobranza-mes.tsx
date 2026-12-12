import Link from "next/link";
import {
  money2,
  pctTxt,
  type ResumenCobranza,
} from "@/lib/cartera/resumen-cobranza";

/** Bloque de avance vs meta. Se usa en Resumen (/admin) y en Panel de cartera. */
export function CobranzaMes({
  c,
  mostrarLinkMeta = false,
}: {
  c: ResumenCobranza;
  mostrarLinkMeta?: boolean;
}) {
  const bajo100 = c.gap100 < -0.009;
  const bajo95 = c.gap95 < -0.009;

  return (
    <div className="space-y-6">
      {!c.metaAsignada && mostrarLinkMeta && (
        <Link
          href="/admin/metas"
          className="flex items-center justify-between rounded-xl bg-ambar-wash px-5 py-3 text-sm ring-1 ring-ambar/25 transition hover:ring-ambar/40"
        >
          <span className="text-ink">
            Este mes aún no tiene meta asignada. El tablero usa una estimación por letras.
          </span>
          <span className="shrink-0 font-medium text-ambar">Cargar meta →</span>
        </Link>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl bg-surface p-5 ring-1 ring-line lg:col-span-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            Metas del mes
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs text-muted">Meta al 100%</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{money2(c.meta100)}</p>
              <p className="mt-1 text-xs text-muted">
                {c.metaAsignada
                  ? c.metaNota || "Asignada por admin"
                  : "Estimada (letra × días) · falta cargar meta"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Meta al 95%</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{money2(c.meta95)}</p>
              <p className="mt-1 text-xs text-muted">Umbral operativo</p>
            </div>
          </div>
          <p className="mt-4 border-t border-line pt-4 text-sm text-muted">
            Recaudo diario ({c.diasHabilesMes} días hábiles){" "}
            <span className="font-semibold tabular-nums text-ink">{money2(c.metaDiaria)}</span>
          </p>
        </div>

        <div className="rounded-xl bg-surface p-5 ring-1 ring-line">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            Flota actual
          </p>
          <p className="mt-3 text-3xl font-bold tabular-nums text-ink">{c.flotaTotal}</p>
          <p className="text-sm text-muted">carros con contrato activo</p>
          <ul className="mt-4 space-y-2 border-t border-line pt-4">
            {c.flota.map((f) => (
              <li key={f.sigla} className="flex items-center justify-between text-sm">
                <span className="font-medium">{f.sigla}</span>
                <span className="tabular-nums text-muted">{f.carros}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl bg-surface p-5 ring-1 ring-line">
          <p className="text-xs text-muted">Recaudado a hoy</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{money2(c.recaudadoMtd)}</p>
          <p className="mt-1 text-sm text-muted">
            {pctTxt(c.pctRecaudado)} de la meta 100% · todos los ingresos de cartera
          </p>
        </div>
        <div className="rounded-xl bg-surface p-5 ring-1 ring-line">
          <p className="text-xs text-muted">
            Recaudo ideal · {c.diasHabilesTranscurridos}/{c.diasHabilesMes} días hábiles
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{money2(c.idealMtd)}</p>
          <p className="mt-1 text-sm text-muted">{pctTxt(c.pctIdeal)} de la meta 100%</p>
        </div>
      </div>

      <div className="rounded-xl bg-surface p-5 ring-1 ring-line">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
          Diferencia vs ideal
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <GapRow label="Vs meta 100%" monto={c.gap100} pct={c.gap100Pct} malo={bajo100} />
          <GapRow label="Vs meta 95%" monto={c.gap95} pct={c.gap95Pct} malo={bajo95} />
        </div>
      </div>

      {c.cierres.length > 0 && (
        <div className="rounded-xl bg-surface p-5 ring-1 ring-line">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            Cierres de referencia
          </p>
          <ul className="mt-4 divide-y divide-line">
            {c.cierres.map((x) => (
              <li
                key={x.etiqueta}
                className="flex flex-wrap items-baseline justify-between gap-2 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <p className="font-medium capitalize">Cierre {x.etiqueta}</p>
                  <p className="text-xs text-muted">
                    {x.carros} carros
                    {x.metaAsignada ? "" : " · % vs estimación"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-semibold tabular-nums">{money2(x.recaudado)}</p>
                  <p className="text-xs text-muted">
                    {x.pctMeta != null ? `${pctTxt(x.pctMeta)} de meta` : "—"}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function GapRow({
  label,
  monto,
  pct,
  malo,
}: {
  label: string;
  monto: number;
  pct: number;
  malo: boolean;
}) {
  const signo = monto > 0.009 ? "+" : "";
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${malo ? "text-rojo" : "text-verde"}`}>
        {signo}
        {money2(monto)}{" "}
        <span className="text-sm font-medium">
          ({signo}
          {pctTxt(pct)})
        </span>
      </p>
      <p className="mt-0.5 text-xs text-muted">{malo ? "Por debajo" : "Por encima o al día"}</p>
    </div>
  );
}
