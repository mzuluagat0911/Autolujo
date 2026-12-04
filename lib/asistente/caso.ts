// Un carro, con el rastro que el equipo pide: cobro de hoy, por qué no sale
// para contrato nuevo, préstamo, y cada cargo aparte de la letra con el pago
// que lo cubre. Las cifras salen de las mismas funciones del sistema.

import { createServerSupabase } from "@/lib/supabase/server";
import { cobroHoyContrato } from "@/lib/cartera/cobro-hoy";
import { estadoCuentaContrato } from "@/lib/cartera/estado-cuenta";
import { etiquetaCarroUi, siglaEmpresa } from "@/lib/cartera/empresa";
import { fueraDeFlota } from "@/lib/cartera/pausa-productiva";
import { vinculoPrestamoDe } from "@/lib/cartera/prestamo";
import { conceptoSinMarca, leerPlanCargo } from "@/lib/cartera/recargo-montos";
import { pistaDeCarro } from "./cobro";

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function horaPanama(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("es-PA", {
    timeZone: "America/Panama",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
}

function porqueNoSale(estado: string, tieneActivo: boolean): string {
  if (estado === "entregado") {
    return "Está Entregado. Esa etiqueta lo saca de la lista de carro libre y no suspende el contrato.";
  }
  if (fueraDeFlota(estado)) {
    return `Está en ${estado}. Salió de la flota y no aparece para un contrato nuevo.`;
  }
  if (tieneActivo) {
    return "Tiene un contrato activo. Pasarlo a Por entregar solo cambia la etiqueta del carro: sigue fuera de la lista. Para liberarlo se archiva el contrato (última letra, motivo y sucursal). Si el saldo de libro queda por encima de cero, el cliente pasa a Ex clientes.";
  }
  return "No tiene contrato activo y sigue en flota: sí puede salir en Carro libre.";
}

type CargoFila = {
  fecha: string;
  tipo: string;
  concepto: string | null;
  monto: number;
  pago_id: string | null;
  created_at: string;
};

type Asignacion = { tipo?: string; etiqueta?: string; aplicado?: number };
type PagoFila = { id: string; fecha: string; monto: number; asignaciones?: Asignacion[] | null };

function lineasDePago(pago: PagoFila): Asignacion[] {
  const raw = pago.asignaciones as unknown;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray((raw as { asignaciones?: unknown }).asignaciones)) {
    return (raw as { asignaciones: Asignacion[] }).asignaciones;
  }
  return [];
}

function aplicadoAlConcepto(pago: PagoFila, concepto: string, tipo: string): number | null {
  const lista = lineasDePago(pago);
  const conceptoL = concepto.toLowerCase();
  let suma = 0;
  let n = 0;
  for (const a of lista) {
    const et = String(a.etiqueta ?? "").toLowerCase();
    const t = String(a.tipo ?? "").toLowerCase();
    const es =
      (conceptoL.startsWith("manten") && (t === "mantenimiento" || et.startsWith("manten"))) ||
      ((conceptoL.includes("domingo") || tipo === "domingo") && (t.includes("domingo") || et.includes("domingo"))) ||
      (tipo === "panapass" && (t === "panapass" || et.includes("panapass"))) ||
      (tipo === "afiliacion" && (t.includes("abono") || et.includes("abono")));
    if (!es) continue;
    suma += Number(a.aplicado) || 0;
    n += 1;
  }
  return n ? r2(suma) : null;
}

export async function casoDeCarro(carro: string) {
  const pista = pistaDeCarro(carro);
  const sb = createServerSupabase();
  const { data: empresas, error: ee } = await sb.from("empresas").select("id, codigo");
  if (ee) return { error: "No pude leer las empresas." };
  const empId = pista.empresa
    ? (empresas ?? []).find((e) => String(e.codigo).toUpperCase() === pista.empresa)?.id
    : null;
  if (pista.empresa && !empId) return { error: "No encontré esa empresa." };

  let consulta = sb
    .from("vehiculos")
    .select("id, numero, placa, estado, empresa_id")
    .in("numero", pista.numeros);
  if (empId) consulta = consulta.eq("empresa_id", empId);
  const { data: vehs, error: ev } = await consulta;
  if (ev) return { error: "No pude buscar el carro." };
  if (!vehs?.length) return { error: `No hay un carro ${carro.trim()}.` };

  const porEmp = new Map((empresas ?? []).map((e) => [e.id, String(e.codigo)]));
  const salida = [];
  for (const veh of vehs.slice(0, 3)) {
    const { data: cons, error: ec } = await sb
      .from("contratos")
      .select("id, estado, fecha_inicio, letra_diaria, cobra_domingo, descuento_puntual, cliente:clientes(nombre)")
      .eq("vehiculo_id", veh.id)
      .order("fecha_inicio", { ascending: false })
      .limit(4);
    if (ec) return { error: "No pude leer el contrato." };
    const lista = cons ?? [];
    const activo = lista.find((c) => c.estado === "activo") ?? null;
    const contrato = activo ?? lista[0] ?? null;
    const etiqueta = etiquetaCarroUi(porEmp.get(veh.empresa_id), veh.numero);

    let cobro: {
      aPagarHoy: number;
      desglose: string;
      lineas: { etiqueta: string; monto: number }[];
      saldoLibro: number | null;
    } | null = null;
    if (activo) {
      const estado = await estadoCuentaContrato(activo.id);
      if (estado) {
        const hoy = await cobroHoyContrato(estado);
        cobro = {
          aPagarHoy: hoy.totalCobrarHoy,
          desglose: hoy.desglose,
          lineas: hoy.lineas.map((l) => ({ etiqueta: l.etiqueta, monto: l.monto })),
          saldoLibro: estado.saldoVista,
        };
      }
    }

    let prestamo: { rol: string; otroCarro: string; regla: string } | null = null;
    if (contrato) {
      const vinculo = await vinculoPrestamoDe(contrato.id);
      if (vinculo) {
        const { data: otro } = await sb
          .from("contratos")
          .select("vehiculo:vehiculos(numero, empresa:empresas(codigo))")
          .eq("id", vinculo.otroId)
          .maybeSingle();
        const v = otro?.vehiculo as
          | { numero?: string; empresa?: { codigo?: string } | null }
          | { numero?: string; empresa?: { codigo?: string } | null }[]
          | null;
        const fila = Array.isArray(v) ? v[0] : v;
        const otroCarro = etiquetaCarroUi(fila?.empresa?.codigo, fila?.numero);
        prestamo = {
          rol: vinculo.rol === "prestamo" ? "carro prestado" : "carro propio, en pausa de letra",
          otroCarro,
          regla:
            "La letra de hoy y las de los días siguientes son del carro prestado. Acuerdo, domingo, recargo, letras atrasadas y abono se quedan en el carro anterior. El comprobante se parte en dos pagos solo cuando una parte es esa letra.",
        };
      }
    }

    let cargos: {
      fecha: string;
      tipo: string;
      concepto: string;
      monto: number;
      cobro: string;
      cargado: string | null;
      pago: { fecha: string; monto: number } | null;
      diferencia: number | null;
      lectura: string;
    }[] = [];
    if (contrato) {
      const { data: filas } = await sb
        .from("cargos")
        .select("fecha, tipo, concepto, monto, pago_id, created_at")
        .eq("contrato_id", contrato.id)
        .neq("tipo", "renta")
        .order("fecha", { ascending: false })
        .limit(12);
      const listaCargos = (filas ?? []) as CargoFila[];
      const pagoIds = [...new Set(listaCargos.map((c) => c.pago_id).filter((id): id is string => Boolean(id)))];
      const pagos = new Map<string, PagoFila>();
      if (pagoIds.length) {
        const { data: ps } = await sb.from("pagos").select("id, fecha, monto, asignaciones").in("id", pagoIds);
        for (const p of (ps ?? []) as PagoFila[]) pagos.set(p.id, p);
      }
      cargos = listaCargos.map((c) => {
        const plan = leerPlanCargo(c.concepto);
        const cobroCargo =
          plan.modo === "fecha"
            ? `entra completo el ${plan.fecha} (lo escribieron en el estado de cuenta, en una fecha)`
            : plan.modo === "diario"
              ? `cuota diaria ${plan.diario ?? 0}, domingo ${plan.domingo ?? 0}`
              : "entra el saldo completo";
        const pago = c.pago_id ? pagos.get(c.pago_id) : undefined;
        const monto = r2(Number(c.monto) || 0);
        const aplicado = pago ? aplicadoAlConcepto(pago, conceptoSinMarca(c.concepto) || "", c.tipo) : null;
        const diferencia = aplicado == null ? null : r2(monto - aplicado);
        let lectura = "Este cargo no tiene un pago enganchado. Si no está en aPagarHoy, hoy no se está cobrando.";
        if (pago && aplicado != null && diferencia != null && diferencia > 0.009) {
          lectura = `De ese pago se aplicaron $${aplicado.toFixed(2)} a este concepto y el cargo es de $${monto.toFixed(2)}. Lo que todavía se cobra hoy está solo en aPagarHoy.`;
        } else if (pago && aplicado != null && diferencia != null && diferencia <= 0.009) {
          lectura = `De ese pago se aplicaron $${aplicado.toFixed(2)} y cubren este cargo.`;
        } else if (pago) {
          lectura = `Hay un pago del ${pago.fecha} enganchado. El total de hoy está en aPagarHoy, no se resta el pago del cargo a mano.`;
        }
        return {
          fecha: c.fecha,
          tipo: c.tipo,
          concepto: conceptoSinMarca(c.concepto) || c.tipo,
          monto,
          cobro: cobroCargo,
          cargado: horaPanama(c.created_at),
          pago: pago ? { fecha: pago.fecha, monto: r2(Number(pago.monto) || 0) } : null,
          diferencia,
          lectura,
        };
      });
    }

    const cliente = contrato?.cliente as { nombre?: string } | { nombre?: string }[] | null;
    const nombre = Array.isArray(cliente) ? cliente[0]?.nombre : cliente?.nombre;

    salida.push({
      carro: etiqueta,
      placa: veh.placa,
      estadoCarro: veh.estado,
      cliente: nombre ?? null,
      enListaDeContratoNuevo: porqueNoSale(String(veh.estado ?? ""), Boolean(activo)),
      contrato: contrato
        ? {
            estado: contrato.estado,
            desde: contrato.fecha_inicio,
            letra: contrato.letra_diaria,
            domingo: contrato.cobra_domingo,
            descuentoPuntual: contrato.descuento_puntual,
          }
        : null,
      cobroHoy: cobro,
      prestamo,
      cargosAparteDeLaLetra: cargos,
      quienCargo: "Los cargos y los pagos no guardan el nombre de quien los escribió.",
    });
  }

  return {
    nota: "aPagarHoy es el total del mensaje. saldoLibro no se cobra aparte. Si hay más de un carro, pide la sigla (AL, KW o GD).",
    empresa: pista.empresa ? siglaEmpresa(pista.empresa) : null,
    carros: salida,
  };
}
