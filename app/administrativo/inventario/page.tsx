import { PageHeader, PageShell } from "@/components/kit";
import { hoyPanama } from "@/lib/cartera/fecha";
import {
  etiquetaSedeInventario,
  normalizarRubro,
  normalizarSedeInventario,
  type RubroInventario,
  type SedeInventario,
} from "@/lib/administrativo/inventario";
import {
  listarCarrosInventario,
  listarCobrosPendientes,
  listarInventario,
  listarMovimientos,
} from "../actions";
import { InventarioVista } from "./vista";

export const dynamic = "force-dynamic";

export default async function InventarioPage({
  searchParams,
}: {
  searchParams: Promise<{ sede?: string; rubro?: string; presupuesto?: string }>;
}) {
  const sp = await searchParams;
  const sede = (normalizarSedeInventario(sp.sede) ?? "juan_diaz") as SedeInventario;
  const rubroRaw = String(sp.rubro ?? "todos").trim();
  const rubro = (rubroRaw === "todos" ? "todos" : normalizarRubro(rubroRaw) ?? "todos") as
    | RubroInventario
    | "todos";
  const presupuestoRaw = Number(String(sp.presupuesto ?? "").trim());
  const presupuesto =
    Number.isFinite(presupuestoRaw) && presupuestoRaw > 0 ? presupuestoRaw : null;

  // Primer paint: stock + movimientos + cobros + carros.
  // Comprar / proveedores / precios se piden al abrir esa pestaña.
  const [inv, mov, cobros, carros] = await Promise.all([
    listarInventario({ sede, rubro: "todos" }),
    listarMovimientos({ sede }),
    listarCobrosPendientes({ sede }),
    listarCarrosInventario(),
  ]);

  const error = !inv.ok ? inv.error : !mov.ok ? mov.error : !cobros.ok ? cobros.error : null;
  const todas = inv.ok ? inv.filas : [];
  const filas = rubro === "todos" ? todas : todas.filter((f) => f.rubro === rubro);
  const movimientos = mov.ok ? mov.filas : [];
  const pendientesCobro = cobros.ok ? cobros.filas : [];

  return (
    <PageShell width="fluid">
      <PageHeader
        eyebrow="Administrativo"
        title="Inventario"
        subtitle={`Stock de ${etiquetaSedeInventario(sede)}. Salida a carro o a taller; el cobro de carro (cliente o empresa) se asigna después.`}
      />
      <InventarioVista
        sede={sede}
        rubro={rubro}
        filas={todas}
        filasFiltradas={filas}
        movimientos={movimientos}
        pendientesCobro={pendientesCobro}
        recomendaciones={[]}
        proveedores={[]}
        nombresProveedores={[]}
        comparativaPrecios={[]}
        carros={carros}
        presupuestoInicial={presupuesto != null ? String(presupuesto) : ""}
        fechaHoy={hoyPanama()}
        error={error}
        diferirExtras
      />
    </PageShell>
  );
}
