// Una sola ficha por número, antes de hablar: carro, sede, aviso vigente y lo ya hecho.

import { createServerSupabase } from "@/lib/supabase/server";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";
import { fechaConDia } from "@/lib/cartera/fecha";
import { etiquetaTipoCita, type TipoCitaTaller } from "../agenda";
import { claseDeMantenimiento } from "../hechos-mantenimiento";
import { etiquetaSedeTaller, sedeEntregaDelCarro, type SedeTaller } from "../sede-entrega";
import { avisoDesdeTexto, type HechoFicha } from "./decidir";
import { horaHablada } from "./redactar";

export type PropuestaAbierta = {
  id: string;
  vehiculoId: string;
  clienteId: string | null;
  tipo: TipoCitaTaller;
  fecha: string;
  hora: string | null;
  sede: SedeTaller | null;
  trabajo: string | null;
  monto: number | null;
};

export type AvisoFicha = {
  vehiculoId: string;
  clienteId: string | null;
  tipo: TipoCitaTaller;
  fecha: string;
  hora: string | null;
  sede: SedeTaller | null;
  trabajo: string | null;
  monto: number | null;
  pasada: boolean;
};

export type FichaTaller = {
  nombre: string | null;
  carro: string | null;
  km: number | null;
  sede: SedeTaller | null;
  propuesta: PropuestaAbierta | null;
  aviso: AvisoFicha | null;
  hechos: HechoFicha[];
  texto: string;
};

const TIPOS = new Set<string>([
  "revision_mensual",
  "mantenimiento_6000",
  "kit_tiempos",
  "atf",
  "mecanica",
]);

function uno<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

function tipoDe(valor: string | null | undefined): TipoCitaTaller | null {
  return valor && TIPOS.has(valor) ? (valor as TipoCitaTaller) : null;
}

function sedeDe(valor: string | null | undefined): SedeTaller | null {
  if (valor === "juan_diaz" || valor === "chorrera") return valor;
  return null;
}

function vacia(): FichaTaller {
  return {
    nombre: null,
    carro: null,
    km: null,
    sede: null,
    propuesta: null,
    aviso: null,
    hechos: [],
    texto: "No hay carro vinculado a este chat.",
  };
}

function textoDe(ficha: Omit<FichaTaller, "texto">): string {
  const lineas = [
    ficha.carro ? `Carro: ${ficha.carro}` : "Carro: sin ficha",
    ficha.nombre ? `Cliente: ${ficha.nombre}` : null,
    ficha.km != null ? `Kilometraje: ${ficha.km}` : null,
    ficha.sede ? `Sede: ${etiquetaSedeTaller(ficha.sede)}` : "Sede: sin sede de entrega",
  ];
  if (ficha.aviso) {
    const cuando = fechaConDia(ficha.aviso.fecha);
    const hora = horaHablada(ficha.aviso.hora, ficha.aviso.tipo);
    const marca = ficha.aviso.pasada ? "ya pasó, no se ofrece" : "vigente";
    lineas.push(
      `Aviso: ${etiquetaTipoCita(ficha.aviso.tipo)}, ${cuando}${hora ? `, ${hora}` : ""}, ${marca}`,
    );
  } else {
    lineas.push("Aviso: ninguno vigente");
  }
  if (ficha.hechos.length) {
    const hechos = ficha.hechos
      .slice(0, 4)
      .map((h) => `${h.titulo} el ${fechaConDia(h.fecha)}`)
      .join("; ");
    lineas.push(`Hoja: ${hechos}`);
  } else {
    lineas.push("Hoja: sin mantenimiento ni revisión registrados");
  }
  return lineas.filter(Boolean).join("\n");
}

export async function cargarFicha(wa: string, hoy: string): Promise<FichaTaller> {
  try {
    const sb = createServerSupabase();
    const { data: conv } = await sb
      .from("conversaciones_mantenimiento")
      .select("id, nombre, vehiculo_id")
      .eq("wa_numero", wa)
      .maybeSingle();
    const conversacion = conv as { id: string; nombre: string | null; vehiculo_id: string | null } | null;

    const { data: propRow } = await sb
      .from("propuestas_cita_taller")
      .select("id, vehiculo_id, cliente_id, tipo, fecha, hora_texto, sucursal, trabajo, monto_cliente, estado")
      .eq("wa_numero", wa)
      .eq("estado", "enviada")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const cruda = propRow as {
      id: string;
      vehiculo_id: string;
      cliente_id: string | null;
      tipo: string;
      fecha: string;
      hora_texto: string | null;
      sucursal: string | null;
      trabajo: string | null;
      monto_cliente: number | null;
    } | null;
    const tipoProp = tipoDe(cruda?.tipo);
    const propuesta: PropuestaAbierta | null =
      cruda && tipoProp
        ? {
            id: cruda.id,
            vehiculoId: cruda.vehiculo_id,
            clienteId: cruda.cliente_id,
            tipo: tipoProp,
            fecha: String(cruda.fecha).slice(0, 10),
            hora: cruda.hora_texto,
            sede: sedeDe(cruda.sucursal),
            trabajo: cruda.trabajo,
            monto: cruda.monto_cliente,
          }
        : null;

    const vehiculoId = conversacion?.vehiculo_id || propuesta?.vehiculoId || null;
    let ultimoAviso = "";
    if (conversacion?.id) {
      const { data: msgs } = await sb
        .from("mensajes_mantenimiento")
        .select("texto, direccion")
        .eq("conversacion_id", conversacion.id)
        .order("created_at", { ascending: false })
        .limit(15);
      const salidas = (msgs ?? []) as { direccion?: string; texto?: string | null }[];
      const plantilla = salidas.find(
        (m) => m.direccion === "out" && m.texto && avisoDesdeTexto(m.texto, hoy),
      );
      ultimoAviso = plantilla?.texto ?? "";
    }

    const leido = ultimoAviso ? avisoDesdeTexto(ultimoAviso, hoy) : null;
    let carro: string | null = null;
    let km: number | null = null;
    let sede = propuesta?.sede ?? null;
    let clienteId = propuesta?.clienteId ?? null;
    const hechos: HechoFicha[] = [];

    if (vehiculoId) {
      const { data: veh } = await sb
        .from("vehiculos")
        .select("numero, km_actual, fecha_ultima_revision, empresa:empresas(codigo)")
        .eq("id", vehiculoId)
        .maybeSingle();
      const fila = veh as {
        numero?: string;
        km_actual?: number | null;
        fecha_ultima_revision?: string | null;
        empresa?: { codigo?: string } | { codigo?: string }[] | null;
      } | null;
      const emp = uno(fila?.empresa ?? null);
      carro = fila?.numero ? etiquetaCarroUi(emp?.codigo, fila.numero) : null;
      km = fila?.km_actual != null ? Number(fila.km_actual) : null;
      if (!sede) sede = await sedeEntregaDelCarro(vehiculoId);

      const { data: eventos } = await sb
        .from("vehiculo_eventos")
        .select("fecha, tipo, titulo, detalle, origen")
        .eq("vehiculo_id", vehiculoId)
        .in("tipo", ["mantenimiento", "revision"])
        .order("fecha", { ascending: false })
        .limit(30);
      for (const row of (eventos ?? []) as {
        fecha: string;
        tipo: string | null;
        titulo: string | null;
        detalle: string | null;
        origen: string | null;
      }[]) {
        const clase = claseDeMantenimiento(row.titulo, row.detalle, row.origen, row.tipo);
        if (clase !== "full" && clase !== "kit" && clase !== "atf" && clase !== "revision") continue;
        if (hechos.some((h) => h.clase === clase)) continue;
        hechos.push({
          clase,
          fecha: String(row.fecha).slice(0, 10),
          titulo: (row.titulo ?? "").trim() || etiquetaTipoCita(
            clase === "full" ? "mantenimiento_6000" : clase === "revision" ? "revision_mensual" : clase === "kit" ? "kit_tiempos" : "atf",
          ),
        });
      }
      const ultima = fila?.fecha_ultima_revision ? String(fila.fecha_ultima_revision).slice(0, 10) : null;
      if (ultima && !hechos.some((h) => h.clase === "revision")) {
        hechos.push({ clase: "revision", fecha: ultima, titulo: "Revisión mensual" });
      }

      if (!clienteId) {
        const { data: contrato } = await sb
          .from("contratos")
          .select("cliente_id")
          .eq("vehiculo_id", vehiculoId)
          .eq("estado", "activo")
          .limit(1)
          .maybeSingle();
        clienteId = (contrato as { cliente_id?: string | null } | null)?.cliente_id ?? null;
      }
    }

    let aviso: AvisoFicha | null = null;
    if (leido && vehiculoId && leido.fecha >= hoy) {
      const misma = propuesta?.tipo === leido.tipo;
      aviso = {
        vehiculoId,
        clienteId,
        tipo: leido.tipo,
        fecha: leido.fecha,
        hora: leido.hora,
        sede,
        trabajo: misma ? propuesta?.trabajo ?? null : null,
        monto: misma ? propuesta?.monto ?? null : null,
        pasada: false,
      };
    } else if (propuesta && propuesta.fecha >= hoy) {
      aviso = {
        vehiculoId: propuesta.vehiculoId,
        clienteId: propuesta.clienteId,
        tipo: propuesta.tipo,
        fecha: propuesta.fecha,
        hora: propuesta.hora,
        sede: propuesta.sede ?? sede,
        trabajo: propuesta.trabajo,
        monto: propuesta.monto,
        pasada: false,
      };
    } else if (vehiculoId) {
      const { data: cita } = await sb
        .from("citas_taller")
        .select("tipo, fecha, hora_texto, sucursal, trabajo, monto_cliente, cliente_id")
        .eq("vehiculo_id", vehiculoId)
        .eq("estado", "programada")
        .gte("fecha", hoy)
        .order("fecha", { ascending: true })
        .limit(1)
        .maybeSingle();
      const abierta = cita as {
        tipo: string;
        fecha: string;
        hora_texto: string | null;
        sucursal: string | null;
        trabajo: string | null;
        monto_cliente: number | null;
        cliente_id: string | null;
      } | null;
      const tipoCita = tipoDe(abierta?.tipo);
      if (abierta && tipoCita) {
        aviso = {
          vehiculoId,
          clienteId: abierta.cliente_id ?? clienteId,
          tipo: tipoCita,
          fecha: String(abierta.fecha).slice(0, 10),
          hora: abierta.hora_texto,
          sede: sedeDe(abierta.sucursal) ?? sede,
          trabajo: abierta.trabajo,
          monto: abierta.monto_cliente,
          pasada: false,
        };
      }
    }
    if (!aviso && propuesta) {
      aviso = {
        vehiculoId: propuesta.vehiculoId,
        clienteId: propuesta.clienteId,
        tipo: propuesta.tipo,
        fecha: propuesta.fecha,
        hora: propuesta.hora,
        sede: propuesta.sede ?? sede,
        trabajo: propuesta.trabajo,
        monto: propuesta.monto,
        pasada: propuesta.fecha < hoy,
      };
    }

    const base = {
      nombre: conversacion?.nombre ?? null,
      carro,
      km,
      sede: aviso?.sede ?? sede,
      propuesta,
      aviso,
      hechos,
    };
    return { ...base, texto: textoDe(base) };
  } catch (e) {
    console.error("[taller] ficha", e instanceof Error ? e.message : e);
    return vacia();
  }
}
