import { InboxConversaciones } from "../inbox";
import { accionMarcarLeida, cargarHilo } from "../actions";
import { demoBandeja, demoDetalle } from "../demo-data";
import type { ConversacionLista } from "../types";

export const dynamic = "force-dynamic";

function aLista(d: {
  id: string;
  wa_numero: string;
  etiqueta: string | null;
  ultimo_texto: string | null;
  ultimo_mensaje_at: string | null;
  no_leidos: number;
  estado: string;
  modo: "agente" | "humano";
  necesita_humano: boolean;
  motivo_escalada: string | null;
  ultimo_entrante_at: string | null;
  cliente: ConversacionLista["cliente"];
  vehiculo: ConversacionLista["vehiculo"];
}): ConversacionLista {
  return {
    id: d.id,
    wa_numero: d.wa_numero,
    etiqueta: d.etiqueta,
    ultimo_texto: d.ultimo_texto,
    ultimo_mensaje_at: d.ultimo_mensaje_at,
    no_leidos: 0,
    estado: d.estado,
    modo: d.modo,
    necesita_humano: d.necesita_humano,
    motivo_escalada: d.motivo_escalada,
    ultimo_entrante_at: d.ultimo_entrante_at,
    cliente: d.cliente,
    vehiculo: d.vehiculo,
  };
}

export default async function ConversacionDetallePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ demo?: string }>;
}) {
  const { id } = await params;
  const { demo } = await searchParams;
  const esDemo = demo === "1";

  if (esDemo) {
    const { convs } = demoBandeja();
    const detalle = demoDetalle(id);
    return (
      <InboxConversaciones
        demo
        inicial={convs.map((c) => (c.id === id ? { ...c, no_leidos: 0 } : c))}
        seleccionInicial={detalle}
      />
    );
  }

  // Solo el hilo: la bandeja se hidrata en el cliente (antes se pedían las 400 juntas).
  const { detalle } = await cargarHilo(id);

  if (detalle) {
    try {
      await accionMarcarLeida(id);
    } catch {
      /* ignore */
    }
  }

  return (
    <InboxConversaciones
      inicial={detalle ? [aLista(detalle)] : []}
      seleccionInicial={detalle}
      hidratarBandeja
    />
  );
}
