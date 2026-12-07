import { notFound, redirect } from "next/navigation";
import { sesionEquipo } from "@/lib/equipo/sesion";
import { ultimoPagoDeExCliente } from "@/lib/cartera/recibo-caja";

export const dynamic = "force-dynamic";

export default async function ReciboExClientePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ imprimir?: string }>;
}) {
  const { id } = await params;
  const { imprimir } = await searchParams;
  const equipo = await sesionEquipo();
  if (!equipo?.modulos.includes("cartera")) notFound();
  const pagoId = await ultimoPagoDeExCliente(id);
  if (!pagoId) {
    return (
      <p className="px-5 py-8 text-sm text-muted">Este ex cliente no tiene un pago para imprimir.</p>
    );
  }
  redirect(`/cartera/pagos/${pagoId}/recibo${imprimir === "1" ? "?imprimir=1" : ""}`);
}
