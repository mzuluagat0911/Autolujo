import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama } from "@/lib/cartera/fecha";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { planDeCuotas } from "@/lib/cartera/plan-cuotas";
import { createCliente, createClienteConContrato, listarCarrosLibres } from "./actions";
import { ClientesDirectorio, type ClienteFila, type PlanCuotasFila } from "./directorio";

export const dynamic = "force-dynamic";

type ContratoPlan = {
  cliente_id: string | null;
  fecha_inicio: string | null;
  fecha_inicio_letra: string | null;
  num_cuotas_total: number | null;
  cobra_domingo: boolean | null;
  cuota_domingo: number | null;
  vehiculo: { numero: string; empresa: { codigo: string } | { codigo: string }[] | null } | { numero: string; empresa: { codigo: string } | { codigo: string }[] | null }[] | null;
};

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

async function planesPorCliente(hoy: string): Promise<Map<string, PlanCuotasFila>> {
  const sb = createServerSupabase();
  const out = new Map<string, PlanCuotasFila>();
  const { data, error } = await sb
    .from("contratos")
    .select(
      "cliente_id, fecha_inicio, fecha_inicio_letra, num_cuotas_total, cobra_domingo, cuota_domingo, vehiculo:vehiculos(numero, empresa:empresas(codigo))",
    )
    .eq("estado", "activo")
    .limit(2000);
  if (error) return out;
  for (const row of (data ?? []) as ContratoPlan[]) {
    const clienteId = row.cliente_id;
    if (!clienteId) continue;
    const inicio = row.fecha_inicio_letra || row.fecha_inicio;
    const plan = planDeCuotas({
      total: row.num_cuotas_total,
      inicio,
      hoy,
      terminos: {
        letra_diaria: 1,
        descuento_puntual: 0,
        cobra_domingo: row.cobra_domingo,
        cuota_domingo: row.cuota_domingo,
      },
    });
    if (!plan) continue;
    const veh = uno(row.vehiculo);
    const emp = uno(veh?.empresa ?? null);
    const fila: PlanCuotasFila = {
      carro: etiquetaCarroUi(emp?.codigo, veh?.numero),
      total: plan.total,
      corridas: plan.corridas,
      faltan: plan.faltan,
    };
    const previo = out.get(clienteId);
    if (!previo || fila.faltan < previo.faltan) out.set(clienteId, fila);
  }
  return out;
}

async function getClientes(hoy: string): Promise<{ data: ClienteFila[]; error: string | null }> {
  try {
    const sb = createServerSupabase();
    const [{ data, error }, planes] = await Promise.all([
      sb
        .from("clientes")
        .select("id, nombre, genero, cedula, telefono, whatsapp, score_financiero, activo")
        .order("nombre"),
      planesPorCliente(hoy),
    ]);
    if (error) throw error;
    const filas = ((data ?? []) as Omit<ClienteFila, "plan">[]).map((c) => ({
      ...c,
      plan: planes.get(c.id) ?? null,
    }));
    return { data: filas, error: null };
  } catch (e) {
    return { data: [], error: e instanceof Error ? e.message : "Error" };
  }
}

export default async function ClientesPage({
  searchParams,
}: {
  searchParams: Promise<{ aviso?: string }>;
}) {
  const { aviso } = await searchParams;
  const hoy = hoyPanama();
  const [{ data, error }, carros] = await Promise.all([getClientes(hoy), listarCarrosLibres()]);

  return (
    <ClientesDirectorio
      clientes={data}
      error={error}
      aviso={aviso}
      carros={carros}
      fechaHoy={hoy}
      createCliente={createCliente}
      createClienteConContrato={createClienteConContrato}
    />
  );
}
