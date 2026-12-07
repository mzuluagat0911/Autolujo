import { notFound } from "next/navigation";
import { sesionEquipo } from "@/lib/equipo/sesion";
import { DATOS_OFICINA, cargarReciboIngreso, fechaRecibo } from "@/lib/cartera/recibo-caja";
import { ImprimirRecibo } from "@/app/cartera/pagos/[id]/recibo/imprimir";

export const dynamic = "force-dynamic";

function dinero(n: number): string {
  return n.toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default async function ReciboIngresoPage({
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
  const recibo = await cargarReciboIngreso(id, equipo.nombre);
  if (!recibo) notFound();

  return (
    <div className="py-6">
      <style>{`
        @media print {
          @page { size: 80mm auto; margin: 2mm; }
          main { padding: 0 !important; }
          .recibo { width: 72mm; }
        }
      `}</style>
      <ImprimirRecibo auto={imprimir === "1"} />
      <article className="recibo mx-auto w-[72mm] bg-white px-1 py-2 font-sans text-[11px] leading-snug text-black">
        <header className="border-b border-black pb-2 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="AutoLujo" className="mx-auto h-10 w-auto" />
          <p className="text-[10px]">Cumple tu sueño</p>
        </header>
        <p className="mt-2">{DATOS_OFICINA.ciudad}</p>
        <p>{DATOS_OFICINA.direccion}</p>
        <p>{DATOS_OFICINA.telefono}</p>
        <p>Claudia {DATOS_OFICINA.telefonoClaudia}</p>
        {recibo.correo && <p className="break-all">E-Mail: {recibo.correo}</p>}

        <p className="mt-2 font-bold">RECIBO N°: {recibo.numero}</p>
        <p>Fecha: {recibo.fecha}</p>
        <p className="mt-2">Empresa: {recibo.empresa}</p>
        <p>Concepto: {recibo.concepto}</p>
        <p className="mt-1 border border-black px-1 py-1 text-center text-sm font-bold">
          Ingreso: {dinero(recibo.monto)}
        </p>

        <table className="mt-2 w-full border-collapse text-[10px]">
          <thead>
            <tr className="border-b border-black text-left">
              <th className="py-1 font-bold">CONCEPTO</th>
              <th className="py-1 text-right font-bold">VALOR</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-black/30">
              <td className="py-1 pr-2">{recibo.concepto}</td>
              <td className="py-1 text-right tabular-nums">{dinero(recibo.monto)}</td>
            </tr>
          </tbody>
        </table>

        <p className="mt-2 text-[10px]">Ingreso de la empresa. No es un pago de un carro.</p>
        <p className="mt-2 text-[10px]">Atendió: {recibo.atendio}</p>

        <p className="mt-6 text-center text-[10px] font-semibold">¡Gracias!</p>
        <p className="text-center text-[10px]">Impreso: {fechaRecibo(new Date().toISOString())}</p>
      </article>
    </div>
  );
}
