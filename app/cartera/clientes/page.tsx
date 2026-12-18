import { createServerSupabase } from "@/lib/supabase/server";
import { hoyPanama } from "@/lib/cartera/fecha";
import { etiquetaCarroUi, siglaEmpresa } from "@/lib/cartera/empresa";
import { planDeCuotas } from "@/lib/cartera/plan-cuotas";
import { createCliente, createClienteConContrato, listarCarrosLibres } from "./actions";
import { ClientesDirectorio, type CarroCliente, type ClienteFila, type PlanCuotasFila } from "./directorio";

export const dynamic = "force-dynamic";

type ContratoPlan = {
  cliente_id: string | null;
  fecha_inicio: string | null;
  fecha_inicio_letra: string | null;
  num_cuotas_total: number | null;
  cobra_domingo: boolean | null;
  cuota_domingo: number | null;
  vehiculo:
    | { numero: string; estado: string | null; empresa: { codigo: string } | { codigo: string }[] | null }
    | { numero: string; estado: string | null; empresa: { codigo: string } | { codigo: string }[] | null }[]
    | null;
};

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

async function planesPorCliente(
  hoy: string,
): Promise<{ planes: Map<string, PlanCuotasFila>; carros: Map<string, CarroCliente[]> }> {
  const sb = createServerSupabase();
  const planes = new Map<string, PlanCuotasFila>();
  const carros = new Map<string, CarroCliente[]>();
  const { data, error } = await sb
    .from("contratos")
    .select(
      "cliente_id, fecha_inicio, fecha_inicio_letra, num_cuotas_total, cobra_domingo, cuota_domingo, vehiculo:vehiculos(numero, estado, empresa:empresas(codigo))",
    )
    .eq("estado", "activo")
    .limit(2000);
  if (error) return { planes, carros };
  for (const row of (data ?? []) as ContratoPlan[]) {
    const clienteId = row.cliente_id;
    if (!clienteId) continue;
    const veh = uno(row.vehiculo);
    const emp = uno(veh?.empresa ?? null);
    const etiqueta = etiquetaCarroUi(emp?.codigo, veh?.numero);
    if (etiqueta !== "—") {
      const lista = carros.get(clienteId) ?? [];
      if (!lista.some((car) => car.etiqueta === etiqueta)) {
        lista.push({
          etiqueta,
          empresa: siglaEmpresa(emp?.codigo),
          activo: (veh?.estado ?? "").toLowerCase() === "activo",
        });
      }
      carros.set(clienteId, lista);
    }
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
    const fila: PlanCuotasFila = {
      carro: etiqueta,
      total: plan.total,
      corridas: plan.corridas,
      faltan: plan.faltan,
    };
    const previo = planes.get(clienteId);
    if (!previo || fila.faltan < previo.faltan) planes.set(clienteId, fila);
  }
  for (const lista of carros.values()) {
    lista.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es", { numeric: true }));
  }
  return { planes, carros };
}

async function getClientes(hoy: string): Promise<{ data: ClienteFila[]; error: string | null }> {
  try {
    const sb = createServerSupabase();
    const [{ data, error }, { planes, carros }] = await Promise.all([
      sb
        .from("clientes")
        .select("id, nombre, genero, cedula, telefono, whatsapp, score_financiero, activo")
        .order("nombre"),
      planesPorCliente(hoy),
    ]);
    if (error) throw error;
    const filas = ((data ?? []) as Omit<ClienteFila, "plan" | "carros">[]).map((c) => ({
      ...c,
      carros: carros.get(c.id) ?? [],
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
