import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, Money, StatusChip, EmptyState } from "@/components/kit";
import { createServerSupabase } from "@/lib/supabase/server";
import { etiquetaGenero } from "@/lib/cartera/tratamiento";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { hoyPanama } from "@/lib/cartera/fecha";
import { planDeCuotas, textoFaltanPlan } from "@/lib/cartera/plan-cuotas";
import { esEstadoPausa } from "@/lib/cartera/pausa-productiva";
import { MOTIVOS_PRESTAMO, carrosParaPrestar, prestamosAbiertosDelCliente } from "@/lib/cartera/prestamo";
import { PrestamoPanel } from "../prestamo-panel";

export const dynamic = "force-dynamic";

type Cliente = {
  id: string; nombre: string; genero: string | null; cedula: string | null;
  telefono: string | null; whatsapp: string | null; score_financiero: number;
  direccion: string | null; notas: string | null;
  fecha_nacimiento: string | null; fecha_vencimiento_licencia: string | null;
};

function fechaCorta(iso: string | null): string | null {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("es-PA", {
    day: "2-digit", month: "short", year: "numeric",
  });
}

function notasDeAlta(notas: string | null): { referencias: string | null; licencia: string | null } {
  if (!notas) return { referencias: null, licencia: null };
  const lineas = notas.split("\n");
  const lic = lineas.find((l) => l.startsWith("Licencia: "));
  const resto = lineas.filter((l) => !l.startsWith("Licencia: ")).join("\n").trim();
  return {
    referencias: /^1\. /m.test(resto) ? resto : null,
    licencia: lic ? lic.slice("Licencia: ".length).trim() : null,
  };
}
type Contrato = {
  id: string; estado: string; letra_diaria: number; cobra_domingo: boolean | null;
  cuota_domingo: number | null;
  fecha_inicio: string | null;
  fecha_inicio_letra: string | null;
  num_cuotas_total: number | null;
  vehiculo: { id: string; numero: string; estado: string; empresa: { codigo: string; nombre: string } | null } | null;
};
type Pago = {
  id: string; fecha: string | null; pagado_at: string | null; monto: number;
  metodo: string | null; estado_conciliacion: string; numero_carro: string | null;
  referencia: string | null; origen: string | null;
};

function estadoTone(e: string): "good" | "warn" | "crit" | "neutral" {
  if (e === "conciliado") return "good";
  if (e === "pendiente" || e === "manual") return "warn";
  if (e === "rechazado") return "crit";
  return "neutral";
}
function estadoContratoTone(e: string): "good" | "warn" | "neutral" {
  if (e === "activo") return "good";
  if (e === "finalizado") return "neutral";
  return "warn"; // devuelto / abandonado / suspendido
}

export default async function ClienteDetallePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = createServerSupabase();

  const [{ data: cliente }, refsCol, extraCol] = await Promise.all([
    sb
      .from("clientes")
      .select("id, nombre, genero, cedula, telefono, whatsapp, score_financiero, direccion, notas, fecha_nacimiento, fecha_vencimiento_licencia")
      .eq("id", id)
      .maybeSingle(),
    sb.from("clientes").select("referencias").eq("id", id).maybeSingle(),
    sb.from("clientes").select("numero_licencia, provincia").eq("id", id).maybeSingle(),
  ]);
  if (!cliente) notFound();
  const cli = cliente as Cliente;
  const deNotas = notasDeAlta(cli.notas);
  const referenciasCol = refsCol.error
    ? null
    : ((refsCol.data as { referencias?: string | null } | null)?.referencias ?? null);
  const referencias = referenciasCol ?? deNotas.referencias;
  const extra = extraCol.error
    ? null
    : (extraCol.data as { numero_licencia?: string | null; provincia?: string | null } | null);
  const numeroLicencia = extra?.numero_licencia ?? deNotas.licencia;
  const provincia = extra?.provincia ?? null;

  const [{ data: contratosData }, prestamos, carrosLibres] = await Promise.all([
    sb
      .from("contratos")
      .select("id, estado, letra_diaria, cobra_domingo, cuota_domingo, fecha_inicio, fecha_inicio_letra, num_cuotas_total, vehiculo:vehiculos(id, numero, estado, empresa:empresas(codigo, nombre))")
      .eq("cliente_id", id),
    prestamosAbiertosDelCliente(id),
    carrosParaPrestar(),
  ]);
  const contratos = (contratosData ?? []) as unknown as Contrato[];
  const prestamoIds = new Set(prestamos.map((p) => p.prestamoId));
  const comprasActivas = contratos.filter((c) => c.estado === "activo" && !prestamoIds.has(c.id));
  const abierto = prestamos[0] ?? null;
  const contratoAbierto = abierto ? contratos.find((c) => c.id === abierto.prestamoId) : null;
  const propioAbierto = abierto ? contratos.find((c) => c.id === abierto.originalId) : null;
  const nombrePrestado = etiquetaCarroUi(contratoAbierto?.vehiculo?.empresa?.codigo, contratoAbierto?.vehiculo?.numero);
  const nombrePropio = etiquetaCarroUi(propioAbierto?.vehiculo?.empresa?.codigo, propioAbierto?.vehiculo?.numero);
  const contratoIds = contratos.map((c) => c.id);

  // Saldo por contrato
  const saldoMap = new Map<string, number>();
  if (contratoIds.length > 0) {
    const { data: saldos } = await sb
      .from("vw_saldo_contrato").select("contrato_id, saldo_actual").in("contrato_id", contratoIds);
    for (const s of (saldos ?? []) as { contrato_id: string; saldo_actual: number | null }[]) {
      saldoMap.set(s.contrato_id, Number(s.saldo_actual ?? 0));
    }
  }

  // Histórico de pagos: por contrato del cliente o atados directo al cliente
  const filtro = contratoIds.length > 0
    ? `cliente_id.eq.${id},contrato_id.in.(${contratoIds.join(",")})`
    : `cliente_id.eq.${id}`;
  const { data: pagosData } = await sb
    .from("pagos")
    .select("id, fecha, pagado_at, monto, metodo, estado_conciliacion, numero_carro, referencia, origen")
    .or(filtro)
    .order("pagado_at", { ascending: false, nullsFirst: false })
    .limit(200);
  const pagos = (pagosData ?? []) as Pago[];

  const totalValidado = pagos
    .filter((p) => p.estado_conciliacion === "conciliado" || p.estado_conciliacion === "manual")
    .reduce((s, p) => s + Number(p.monto || 0), 0);

  return (
    <div className="mx-auto max-w-5xl py-10">
      <Link href="/cartera/clientes" className="text-xs text-muted hover:text-ink">← Clientes</Link>
      <PageHeader
        eyebrow="Cliente"
        title={cli.nombre}
        subtitle={[
          cli.genero ? etiquetaGenero(cli.genero) : null,
          cli.cedula ? `Cédula ${cli.cedula}` : null,
          cli.whatsapp ?? cli.telefono ?? null,
        ].filter(Boolean).join(" · ")}
        action={
          <div className="hidden text-right sm:block">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Pagado (validado)</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-ink"><Money amount={totalValidado} /></p>
            <p className="mt-0.5 text-xs text-muted">{pagos.length} pago{pagos.length === 1 ? "" : "s"}</p>
          </div>
        }
      />

      {(cli.direccion || provincia || referencias || cli.fecha_nacimiento || numeroLicencia || cli.fecha_vencimiento_licencia) && (
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(cli.fecha_nacimiento || numeroLicencia || cli.fecha_vencimiento_licencia) && (
            <div className="rounded-xl bg-surface p-4 ring-1 ring-line">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Identidad</p>
              {cli.fecha_nacimiento && (
                <p className="mt-2 text-sm">Nacimiento {fechaCorta(cli.fecha_nacimiento)}</p>
              )}
              {(numeroLicencia || cli.fecha_vencimiento_licencia) && (
                <p className="mt-1 text-sm">
                  Licencia {numeroLicencia ?? "—"}
                  {cli.fecha_vencimiento_licencia ? ` · vence ${fechaCorta(cli.fecha_vencimiento_licencia)}` : ""}
                </p>
              )}
            </div>
          )}
          {(cli.direccion || provincia) && (
            <div className="rounded-xl bg-surface p-4 ring-1 ring-line sm:col-span-2">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Dirección</p>
              {provincia && <p className="mt-2 text-sm font-medium">{provincia}</p>}
              {cli.direccion && <p className="mt-1 whitespace-pre-wrap text-sm">{cli.direccion}</p>}
            </div>
          )}
          {referencias && (
            <div className="rounded-xl bg-surface p-4 ring-1 ring-line sm:col-span-2">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">Referencias personales</p>
              <p className="mt-2 whitespace-pre-wrap text-sm">{referencias}</p>
            </div>
          )}
        </div>
      )}

      {/* Contratos del cliente */}
      <h2 className="mt-8 text-[11px] font-medium uppercase tracking-[0.16em] text-muted">Contratos</h2>
      {(abierto || comprasActivas.length > 0) && (
        <PrestamoPanel
          clienteId={id}
          fechaHoy={hoyPanama()}
          contratos={comprasActivas.map((c) => ({
            value: c.id,
            label: etiquetaCarroUi(c.vehiculo?.empresa?.codigo, c.vehiculo?.numero),
          }))}
          propioUnico={
            comprasActivas.length === 1
              ? etiquetaCarroUi(comprasActivas[0].vehiculo?.empresa?.codigo, comprasActivas[0].vehiculo?.numero)
              : null
          }
          carros={carrosLibres.map((c) => ({ value: c.id, label: c.label }))}
          motivos={MOTIVOS_PRESTAMO.map((m) => ({ value: m.value, label: m.label }))}
          letraInicial={String(comprasActivas[0]?.letra_diaria ?? "")}
          cobraDomingo={comprasActivas[0]?.cobra_domingo !== false}
          enTaller={comprasActivas.length === 1 && esEstadoPausa(comprasActivas[0].vehiculo?.estado)}
          motivoActual={
            comprasActivas.length === 1 && esEstadoPausa(comprasActivas[0].vehiculo?.estado)
              ? comprasActivas[0].vehiculo!.estado
              : "mecanica"
          }
          abierto={
            abierto
              ? {
                  prestamoId: abierto.prestamoId,
                  carroPrestado: nombrePrestado,
                  carroPropio: nombrePropio,
                  letra: `$${Number(contratoAbierto?.letra_diaria ?? 0).toFixed(2)}`,
                  sigueEnTaller: !abierto.pausaDelPrestamo,
                }
              : null
          }
        />
      )}
      {contratos.length === 0 ? (
        <div className="mt-3">
          <EmptyState title="Sin contratos" hint="Cuando se asigne un carro, el contrato aparecerá aquí." />
        </div>
      ) : (
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {contratos.map((c) => (
          <div key={c.id} className="rounded-xl bg-surface p-4 ring-1 ring-line">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{etiquetaCarroUi(c.vehiculo?.empresa?.codigo ?? null, c.vehiculo?.numero ?? "—")}</span>
              <span className="flex items-center gap-2">
                {prestamoIds.has(c.id) && <StatusChip tone="warn">Préstamo</StatusChip>}
                <StatusChip tone={estadoContratoTone(c.estado)}>{c.estado}</StatusChip>
              </span>
            </div>
            <p className="mt-1 text-xs text-muted">{c.vehiculo?.empresa?.nombre ?? "—"} · letra <Money amount={Number(c.letra_diaria)} /></p>
            <p className="mt-2 text-sm">Saldo: <span className="font-semibold tabular-nums"><Money amount={saldoMap.get(c.id) ?? 0} /></span></p>
            {c.estado === "activo" && (() => {
              const plan = planDeCuotas({
                total: c.num_cuotas_total,
                inicio: c.fecha_inicio_letra || c.fecha_inicio,
                hoy: hoyPanama(),
                terminos: {
                  letra_diaria: Number(c.letra_diaria) || 0,
                  descuento_puntual: 0,
                  cobra_domingo: c.cobra_domingo,
                  cuota_domingo: c.cuota_domingo,
                },
              });
              if (!plan) return null;
              return (
                <p className="mt-1 text-sm">
                  <span className={plan.faltan <= 0 ? "font-medium text-verde" : "font-medium"}>
                    {textoFaltanPlan(plan.faltan)}
                  </span>
                  <span className="text-muted">
                    {" "}· {plan.corridas.toLocaleString("es-PA")} de {plan.total.toLocaleString("es-PA")} cuotas
                  </span>
                </p>
              );
            })()}
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href={`/cartera/clientes/${id}/contrato/${c.id}/ver`}
                className="inline-flex rounded-lg bg-white px-3 py-2 text-sm font-medium text-ink ring-1 ring-line transition hover:bg-surface-2"
              >
                Ver contrato
              </Link>
              {prestamoIds.has(c.id) ? (
                <span className="inline-flex items-center text-xs text-muted">
                  Para devolverlo, usá el recuadro de arriba.
                </span>
              ) : (
                <a
                  href={`/cartera/clientes/${id}/contrato/${c.id}`}
                  className="inline-flex rounded-lg bg-ink px-3 py-2 text-sm font-medium text-white hover:bg-black"
                >
                  Descargar Word
                </a>
              )}
              <a
                href={`/cartera/clientes/${id}/contrato/${c.id}/extracto`}
                className="inline-flex rounded-lg bg-white px-3 py-2 text-sm font-medium text-ink ring-1 ring-line transition hover:bg-surface-2"
              >
                Descargar extracto
              </a>
            </div>
          </div>
        ))}
      </div>
      )}

      {/* Histórico de pagos */}
      <h2 className="mt-10 text-[11px] font-medium uppercase tracking-[0.16em] text-muted">Histórico de pagos</h2>
      {pagos.length === 0 ? (
        <div className="mt-3"><EmptyState title="Sin pagos registrados" hint="Cuando el cliente pague, cada movimiento aparecerá aquí." /></div>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                <th className="px-4 py-3 font-medium">Fecha</th>
                <th className="px-4 py-3 font-medium">Monto</th>
                <th className="px-4 py-3 font-medium">Método</th>
                <th className="px-4 py-3 font-medium">Carro</th>
                <th className="px-4 py-3 font-medium">Estado</th>
                <th className="px-4 py-3 font-medium">Origen</th>
                <th className="px-4 py-3 font-medium">Recibo</th>
              </tr>
            </thead>
            <tbody>
              {pagos.map((p) => {
                const cuando = p.pagado_at ?? (p.fecha ? `${p.fecha}T00:00:00` : null);
                const fechaTxt = cuando
                  ? new Date(cuando).toLocaleString("es-PA", { day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" })
                  : (p.fecha ?? "—");
                return (
                  <tr key={p.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                    <td className="px-4 py-3 tabular-nums text-muted">{fechaTxt}</td>
                    <td className="px-4 py-3 font-semibold tabular-nums"><Money amount={Number(p.monto)} /></td>
                    <td className="px-4 py-3 text-muted">{p.metodo ?? "—"}</td>
                    <td className="px-4 py-3 tabular-nums">{p.numero_carro ?? "—"}</td>
                    <td className="px-4 py-3"><StatusChip tone={estadoTone(p.estado_conciliacion)}>{p.estado_conciliacion}</StatusChip></td>
                    <td className="px-4 py-3 text-xs text-muted">{p.origen ?? "—"}{p.referencia ? ` · ${p.referencia}` : ""}</td>
                    <td className="px-4 py-3">
                      <a href={`/cartera/pagos/${p.id}/recibo`} className="text-sm font-medium text-ink underline-offset-2 hover:underline">
                        Imprimir
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
