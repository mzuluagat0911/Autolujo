import { createServerSupabase } from "@/lib/supabase/server";
import { PageHeader, Kpi } from "@/components/kit";
import { Field, Select, SubmitButton, FormCard } from "@/components/form";
import { createVehiculo } from "./actions";
import { hoyPanama } from "@/lib/cartera/fecha";
import { siglaEmpresa } from "@/lib/cartera/empresa";
import { etiquetaZona } from "@/lib/cartera/salidas-geo";
import { lineaSalidaHoy, salidasDelDia } from "@/lib/cartera/salidas-aplicar";
import { ListaVehiculos, type FilaVehiculo } from "./lista";
import { devolucionesAbiertas } from "@/lib/cartera/devolucion";
import { inactivacionesAbiertas } from "@/lib/cartera/inactivo";
import { pausasAbiertas } from "@/lib/cartera/pausa-productiva";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TOPE_KM_MES = 8000;

function kmDeAgg(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v) || 0;
  if (v && typeof v === "object" && "sum" in v) return Number((v as { sum: unknown }).sum) || 0;
  return 0;
}

/** Suma el km del mes en la base. Si el agregado no está, pagina las filas. */
async function kmMesPorVehiculo(
  sb: ReturnType<typeof createServerSupabase>,
  mesIni: string,
  hoy: string,
): Promise<{ error: { message: string } | null; data: { vehiculo_id: string; km: number | null }[] | null }> {
  const agg = await sb
    .from("gps_dias")
    .select("vehiculo_id, total:km.sum()")
    .gte("fecha", mesIni)
    .lte("fecha", hoy)
    .not("vehiculo_id", "is", null)
    .limit(5000);
  if (!agg.error) {
    return {
      error: null,
      data: ((agg.data ?? []) as { vehiculo_id: string; total: unknown }[]).map((r) => ({
        vehiculo_id: r.vehiculo_id,
        km: kmDeAgg(r.total),
      })),
    };
  }
  const pedir = (from: number) =>
    sb
      .from("gps_dias")
      .select("vehiculo_id, km")
      .gte("fecha", mesIni)
      .lte("fecha", hoy)
      .not("vehiculo_id", "is", null)
      .range(from, from + 999);
  const primera = await pedir(0);
  if (primera.error) return { error: primera.error, data: null };
  const rows = [...((primera.data ?? []) as { vehiculo_id: string; km: number | null }[])];
  if (rows.length < 1000) return { error: null, data: rows };
  const siguientes = await Promise.all([1000, 2000, 3000, 4000, 5000, 6000, 7000].map((from) => pedir(from)));
  for (const pagina of siguientes) {
    if (pagina.error) return { error: pagina.error, data: null };
    const chunk = (pagina.data ?? []) as { vehiculo_id: string; km: number | null }[];
    rows.push(...chunk);
    if (chunk.length < 1000) break;
  }
  return { error: null, data: rows };
}

type Empresa = { id: string; codigo: string; nombre: string };

const ESTADOS = [
  { value: "activo", label: "Activo" },
  { value: "mantenimiento", label: "Mantenimiento" },
  { value: "mecanica", label: "Mecánica" },
  { value: "chapisteria", label: "Chapistería" },
  { value: "colision", label: "Colisión" },
  { value: "grua", label: "Grúa" },
  { value: "alistamiento", label: "Alistamiento" },
  { value: "almacenamiento", label: "Almacenamiento" },
  { value: "por_entregar", label: "Por entregar" },
  { value: "improductivo", label: "Improductivo" },
  { value: "entregado", label: "Entregado" },
  { value: "perdida_total", label: "Pérdida total" },
  { value: "terminacion", label: "Terminación de contrato" },
  { value: "pagado", label: "Carro pagado" },
];

type UltimoVisto = {
  at: string | null;
  lat: number | null;
  lng: number | null;
  direccion: string | null;
};

async function getData() {
  try {
    const sb = createServerSupabase();
    const hoy = hoyPanama();
    const mesIni = `${hoy.slice(0, 7)}-01`;

    type VehiculoRow = {
      id: string;
      numero: string;
      placa: string | null;
      marca: string | null;
      modelo: string | null;
      anio: number | null;
      chasis: string | null;
      numero_motor: string | null;
      tipo: string | null;
      color: string | null;
      km_actual: number | null;
      gps_id: string | null;
      panapass: string | null;
      estado: string;
      empresa: { codigo: string } | null;
    };

    // PostgREST corta a 1000; sin paginar, carros nuevos dejan de verse.
    async function todosLosVehiculos(
      conPanapass: boolean,
      conFicha: boolean,
    ): Promise<{
      data: VehiculoRow[];
      error: { message: string } | null;
    }> {
      const extra = [
        conPanapass ? "panapass" : null,
        conFicha ? "chasis, numero_motor, tipo, color" : null,
      ].filter(Boolean);
      const cols = [
        "id, numero, placa, marca, modelo, anio, km_actual, gps_id, estado, empresa:empresas(codigo)",
        ...extra,
      ].join(", ");
      const out: VehiculoRow[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        const pagina = await sb.from("vehiculos").select(cols).order("numero").range(from, from + 999);
        if (pagina.error) return { data: [], error: pagina.error };
        const chunk = ((pagina.data ?? []) as unknown as Partial<VehiculoRow>[]).map((r) => ({
          id: String(r.id),
          numero: String(r.numero ?? ""),
          placa: r.placa ?? null,
          marca: r.marca ?? null,
          modelo: r.modelo ?? null,
          anio: r.anio ?? null,
          chasis: conFicha ? r.chasis ?? null : null,
          numero_motor: conFicha ? r.numero_motor ?? null : null,
          tipo: conFicha ? r.tipo ?? null : null,
          color: conFicha ? r.color ?? null : null,
          km_actual: r.km_actual ?? null,
          gps_id: r.gps_id ?? null,
          panapass: conPanapass ? r.panapass ?? null : null,
          estado: String(r.estado ?? ""),
          empresa: r.empresa ?? null,
        }));
        out.push(...chunk);
        if (chunk.length < 1000) break;
      }
      return { data: out, error: null };
    }

    // gps_dias de hoy basta para km + último visto. gps_posiciones (1000 filas) sobraba.
    const [emp, vehRes, contratos, kmMesRes, kmHoyRes, salidas, diasHoy, pausas, devoluciones, inactivaciones] =
      await Promise.all([
      sb.from("empresas").select("id, codigo, nombre").order("codigo"),
      todosLosVehiculos(true, true),
      (async () => {
        const out: {
          id: string;
          vehiculo_id: string;
          letra_diaria: number | null;
          cliente_id: string | null;
          cliente: { nombre: string; whatsapp: string | null; telefono: string | null } | null;
        }[] = [];
        for (let from = 0; from < 20000; from += 1000) {
          const pagina = await sb
            .from("contratos")
            .select("id, vehiculo_id, letra_diaria, cliente_id, cliente:clientes(nombre, whatsapp, telefono)")
            .eq("estado", "activo")
            .range(from, from + 999);
          if (pagina.error) return { data: null, error: pagina.error };
          const chunk = (pagina.data ?? []) as unknown as typeof out;
          out.push(...chunk);
          if (chunk.length < 1000) break;
        }
        return { data: out, error: null };
      })(),
      kmMesPorVehiculo(sb, mesIni, hoy),
      sb
        .from("gps_dias")
        .select("vehiculo_id, km, alerta")
        .eq("fecha", hoy)
        .not("vehiculo_id", "is", null),
      salidasDelDia(hoy),
      sb
        .from("gps_dias")
        .select("vehiculo_id, latitud, longitud, direccion, actualizado_at")
        .eq("fecha", hoy)
        .not("vehiculo_id", "is", null),
      pausasAbiertas(),
      devolucionesAbiertas(),
      inactivacionesAbiertas(),
    ]);

    if (emp.error) throw emp.error;

    let vehiculos: VehiculoRow[];
    if (vehRes.error) {
      const msg = vehRes.error.message;
      const sinFicha = /chasis|numero_motor|\btipo\b|color/i.test(msg);
      const sinPana = /panapass/i.test(msg);
      if (!sinFicha && !sinPana) throw vehRes.error;
      const retry = await todosLosVehiculos(!sinPana, !sinFicha);
      if (retry.error && sinFicha && sinPana && /panapass|chasis|numero_motor|\btipo\b|color/i.test(retry.error.message)) {
        const plano = await todosLosVehiculos(false, false);
        if (plano.error) throw plano.error;
        vehiculos = plano.data;
      } else if (retry.error) {
        throw retry.error;
      } else {
        vehiculos = retry.data;
      }
    } else {
      vehiculos = vehRes.data;
    }

    const porContrato = new Map<
      string,
      {
        contratoId: string;
        clienteId: string | null;
        cliente: string | null;
        celular: string | null;
        letra: number | null;
      }
    >();
    if (!contratos.error) {
      for (const c of (contratos.data ?? []) as unknown as {
        id: string;
        vehiculo_id: string;
        cliente_id: string | null;
        letra_diaria: number | null;
        cliente: { nombre: string; whatsapp: string | null; telefono: string | null } | null;
      }[]) {
        if (porContrato.has(c.vehiculo_id)) continue;
        porContrato.set(c.vehiculo_id, {
          contratoId: c.id,
          clienteId: c.cliente_id,
          cliente: c.cliente?.nombre ?? null,
          celular: c.cliente?.whatsapp ?? c.cliente?.telefono ?? null,
          letra: c.letra_diaria == null ? null : Number(c.letra_diaria),
        });
      }
    }

    const kmMes = new Map<string, number>();
    if (!kmMesRes.error) {
      for (const r of (kmMesRes.data ?? []) as { vehiculo_id: string; km: number | null }[]) {
        kmMes.set(r.vehiculo_id, (kmMes.get(r.vehiculo_id) ?? 0) + Number(r.km ?? 0));
      }
    }

    const kmHoy = new Map<string, { km: number | null; alerta: string | null }>();
    if (!kmHoyRes.error) {
      for (const r of (kmHoyRes.data ?? []) as {
        vehiculo_id: string;
        km: number | null;
        alerta: string | null;
      }[]) {
        kmHoy.set(r.vehiculo_id, {
          km: r.km == null ? null : Number(r.km),
          alerta: r.alerta,
        });
      }
    }

    const ultimo = new Map<string, UltimoVisto>();
    if (!diasHoy.error) {
      for (const r of (diasHoy.data ?? []) as {
        vehiculo_id: string;
        latitud: number | null;
        longitud: number | null;
        direccion: string | null;
        actualizado_at: string | null;
      }[]) {
        if (ultimo.has(r.vehiculo_id)) continue;
        ultimo.set(r.vehiculo_id, {
          at: r.actualizado_at,
          lat: r.latitud,
          lng: r.longitud,
          direccion: r.direccion,
        });
      }
    }

    const porSalida = new Map<string, (typeof salidas)[number]>();
    for (const s of salidas) {
      if (s.vehiculoId && !porSalida.has(s.vehiculoId)) porSalida.set(s.vehiculoId, s);
    }

    const filas: FilaVehiculo[] = vehiculos.map((v) => {
      const c = porContrato.get(v.id);
      const g = kmHoy.get(v.id);
      const s = porSalida.get(v.id);
      const u = ultimo.get(v.id);
      return {
        id: v.id,
        numero: v.numero,
        placa: v.placa,
        marca: v.marca,
        modelo: v.modelo,
        anio: v.anio,
        chasis: v.chasis,
        numero_motor: v.numero_motor,
        tipo: v.tipo,
        color: v.color,
        km_actual: v.km_actual,
        gps_id: v.gps_id,
        panapass: v.panapass,
        estado: v.estado,
        pausaEstado: pausas.get(v.id)?.estado ?? null,
        pausaDesde: pausas.get(v.id)?.desde ?? null,
        pausaHasta: pausas.get(v.id)?.hasta ?? null,
        devueltoDesde: devoluciones.get(v.id)?.desde ?? null,
        inactivoDesde:
          v.estado === "improductivo" ? (inactivaciones.get(v.id)?.desde ?? null) : null,
        inactivoHasta:
          v.estado === "improductivo" ? (inactivaciones.get(v.id)?.hasta ?? null) : null,
        empresa: v.empresa?.codigo ?? null,
        cliente: c?.cliente ?? null,
        clienteId: c?.clienteId ?? null,
        celular: c?.celular ?? null,
        letra: c?.letra ?? null,
        contratoId: c?.contratoId ?? null,
        kmMes: kmMes.has(v.id) ? Math.round((kmMes.get(v.id) ?? 0) * 10) / 10 : null,
        kmHoy: g?.km ?? null,
        alertaGps: g?.alerta ?? null,
        ultimoVistoAt: u?.at ?? null,
        ultimoVistoZona: etiquetaZona(u?.lat ?? null, u?.lng ?? null),
        ultimoVistoDir: u?.direccion ?? null,
        salida: s
          ? {
              destino: s.destino,
              fecha: s.fecha ?? null,
              fechaHasta: s.fechaHasta ?? null,
              fueraTabla: Boolean(s.fueraTabla),
              estadoAval: s.estadoAval,
              estadoPago: s.estadoPago,
              gpsEstado: s.gpsEstado ?? null,
            }
          : null,
      };
    });

    return {
      empresas: (emp.data as Empresa[]) ?? [],
      filas,
      salidas,
      error: null as string | null,
    };
  } catch (e) {
    return {
      empresas: [] as Empresa[],
      filas: [] as FilaVehiculo[],
      salidas: [] as Awaited<ReturnType<typeof salidasDelDia>>,
      error: e instanceof Error ? e.message : "Error",
    };
  }
}

export default async function VehiculosPage({
  searchParams,
}: {
  searchParams: Promise<{ aviso?: string }>;
}) {
  const { aviso } = await searchParams;
  const { empresas, filas, salidas, error } = await getData();
  const empOptions = empresas.map((e) => ({ value: e.id, label: `${siglaEmpresa(e.codigo)} — ${e.nombre}` }));

  const conContrato = filas.filter((v) => v.contratoId).length;
  const sinGps = filas.filter((v) => !v.gps_id).length;
  const excesoMes = filas.filter((v) => v.kmMes != null && v.kmMes > TOPE_KM_MES).length;
  const salidasHoy = filas.filter((v) => v.salida).length;

  return (
    <div className="pb-16">
      <PageHeader
        eyebrow="Cartera"
        title="Vehículos"
        subtitle="Flota, km y ficha del carro. El número abre chasis, motor, color y tipo. El mapa en vivo está en Rastreo."
      />

      <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="En flota" value={filas.length} />
        <Kpi label="Con contrato" value={conContrato} hint={`${filas.length - conContrato} libres`} />
        <Kpi
          label="Salidas hoy"
          value={salidasHoy}
          tone={salidasHoy > 0 ? "warn" : "default"}
        />
        <Kpi
          label={`Sobre ${TOPE_KM_MES.toLocaleString("es-PA")} km`}
          value={excesoMes}
          tone={excesoMes > 0 ? "crit" : "default"}
          hint={`${sinGps} sin amarre GPS`}
        />
      </div>

      {aviso && (
        <p className="mt-6 rounded-lg bg-ambar-wash px-4 py-3 text-sm text-ink ring-1 ring-ambar/40">
          {aviso}
        </p>
      )}

      {salidas.length > 0 && (
        <div className="mt-6 rounded-xl bg-ambar-wash px-5 py-4 ring-1 ring-ambar/25">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-ambar">
            Salidas de hoy · {salidas.length}
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {salidas.map((s) => (
              <li key={s.id}>{lineaSalidaHoy(s)}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-8">
        <FormCard action={createVehiculo}>
          <Select label="Empresa *" name="empresa_id" required placeholder="Selecciona…" options={empOptions} />
          <Field label="Número de carro *" name="numero" required placeholder="210" />
          <Field label="Placa" name="placa" placeholder="AB1234" />
          <Field label="Marca" name="marca" placeholder="Hyundai" />
          <Field label="Modelo" name="modelo" placeholder="Grand i10" />
          <Field label="Año" name="anio" type="number" placeholder="2020" />
          <Field label="Nº de chasis" name="chasis" placeholder="MALB241..." />
          <Field label="Nº de motor" name="numero_motor" placeholder="G4LA..." />
          <Field label="Tipo" name="tipo" placeholder="SEDAN" />
          <Field label="Color" name="color" placeholder="PLATEADO" />
          <Field label="Km actual" name="km_actual" type="number" placeholder="0" />
          <Field label="ID GPS Diacor" name="gps_id" placeholder="34287" />
          <Field label="PanaPass" name="panapass" placeholder="Opcional" />
          <Select label="Estado" name="estado" options={ESTADOS} defaultValue="activo" />
          <Field label="Arrendatario" name="arrendatario_nombre" placeholder="Si es cliente nuevo" />
          <Select
            label="Género"
            name="arrendatario_genero"
            placeholder="Sr. / Sra."
            options={[
              { value: "m", label: "Masculino — Sr." },
              { value: "f", label: "Femenino — Sra." },
            ]}
          />
          <Field label="WhatsApp" name="arrendatario_whatsapp" placeholder="+50760000000" />
          <Field label="Letra diaria" name="arrendatario_letra" type="number" placeholder="35" />
          <div className="flex items-end sm:col-span-2 lg:col-span-3">
            <SubmitButton>Guardar vehículo</SubmitButton>
          </div>
          <p className="text-xs text-muted sm:col-span-2 lg:col-span-3">
            El carro se guarda siempre. Si llenás arrendatario, género, WhatsApp y letra, también crea contrato y chat; si falta alguno, queda en flota sin contrato.
          </p>
        </FormCard>
      </div>

      {error ? (
        <p className="mt-6 rounded-xl bg-surface p-4 font-mono text-xs text-muted ring-1 ring-line">
          {error}
        </p>
      ) : (
        <ListaVehiculos filas={filas} topeKmMes={TOPE_KM_MES} />
      )}
    </div>
  );
}
