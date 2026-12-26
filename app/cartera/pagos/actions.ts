"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { invalidarLecturaEstados } from "@/lib/cartera/estado-cuenta-cache";
import { createServerSupabase } from "@/lib/supabase/server";
import {
  resolverContratoPorCarro,
  obtenerConversacion,
  registrarMensaje,
  ventanaAbierta,
} from "@/lib/cartera/pipeline";
import { money } from "@/lib/cartera/estado-cuenta";
import { recalcularRecargo } from "@/lib/cartera/devengo";
import { aplicarPagoEnObligaciones, revertirPagoEnObligaciones, textoComoSeAplico } from "@/lib/cartera/aplicar-pago";
import { avisarPagoConciliado } from "@/lib/cartera/avisar-conciliacion";
import { hoyPanama, pagadoAtDesdeForm, horaPanama, fechaContable, sumarDias } from "@/lib/cartera/fecha";
import { atribuirHoraConciliacion } from "@/lib/cartera/hora-pago";
import { normalizarTelefono } from "@/lib/cartera/telefono";
import { sendText } from "@/lib/whatsapp/client";
import { destinoLibre, destinoPorId, type DestinoInterior } from "@/lib/cartera/salidas-interior";
import { darAvalSalida, etiquetarPagoSalida, idsVehiculoYCliente } from "@/lib/cartera/salidas-aplicar";
import { esRubroConcepto, etiquetaRubro, CARGO_DE_CONCEPTO } from "@/lib/cartera/rubros-pago";
import { pagoEsperaConceptoExcedente } from "@/lib/cartera/cobro-hoy";
import { envioPausadoContrato } from "@/lib/cartera/envio-pausa";

function destDesdeForm(formData: FormData, monto: number): DestinoInterior | null {
  const destinoId = String(formData.get("destino_interior") ?? "").trim();
  if (!destinoId) return null;
  if (destinoId === "otro") {
    const nombre = String(formData.get("destino_otro") ?? "").trim();
    if (!nombre) return null;
    return destinoLibre(nombre, monto);
  }
  return destinoPorId(destinoId);
}

function hastaDesdeForm(formData: FormData, fecha: string): string | null {
  const hasta = String(formData.get("fecha_hasta") ?? "").trim();
  if (hasta && hasta >= fecha) return hasta;
  const dias = Number(String(formData.get("dias_viaje") ?? "1"));
  if (Number.isFinite(dias) && dias > 1) return sumarDias(fecha, Math.min(Math.floor(dias), 14) - 1);
  return null;
}

/**
 * Resuelve un pago de la cola de conciliación.
 * - conciliar: lo marca aplicado (opcionalmente a un contrato).
 * - rechazar: lo descarta (ej. comprobante inválido o duplicado).
 */
function volverConAviso(msg: string): never {
  redirect(`/cartera/pagos?aviso=${encodeURIComponent(msg)}`);
}

export async function resolverPago(formData: FormData): Promise<void> {
  const pagoId = String(formData.get("pago_id") ?? "");
  const accion = String(formData.get("accion") ?? "");
  const destinoRaw = String(formData.get("contrato_id") ?? "").trim() || null;
  if (!pagoId) volverConAviso("Falta el pago.");

  const nuevoEstado =
    accion === "conciliar" ? "conciliado" : accion === "rechazar" ? "rechazado" : null;
  if (!nuevoEstado) volverConAviso("Acción inválida.");

  const sb = createServerSupabase();

  // Ex cliente del Excel sin contrato: valor `ex:<uuid>`.
  let contratoId: string | null = destinoRaw;
  let exClienteId: string | null = null;
  let notaEx = "";
  let carroEx: string | null = null;
  let montoPago = 0;
  if (nuevoEstado === "conciliado" && destinoRaw?.startsWith("ex:")) {
    // Siempre al saldo EX_CLIENTE (nunca al árbol del contrato → acuerdo).
    const { data: exRow, error: exErr } = await sb
      .from("ex_clientes")
      .select("id, nombre, carro, estado")
      .eq("id", destinoRaw.slice(3))
      .maybeSingle();
    if (exErr || !exRow) volverConAviso(exErr?.message ?? "No encontré ese ex cliente.");
    const ex = exRow as { id: string; nombre: string; carro: string | null; estado: string };
    if (ex.estado === "baja" || ex.estado === "cerrado") {
      volverConAviso("Ese ex cliente ya no está en cobro.");
    }
    contratoId = null;
    exClienteId = ex.id;
    carroEx = ex.carro;
    notaEx = `Abono a ex cliente ${ex.nombre}. EX_CLIENTE:${ex.id}`;
  }

  const rubroExcedente = String(formData.get("rubro_excedente") ?? "").trim();
  let notaAsignacion = "";
  let numeroAncla: string | null = null;
  let clienteAncla: string | null = null;
  if (nuevoEstado === "conciliado") {
    const { data: actual } = await sb
      .from("pagos")
      .select("notas, rubro, asignaciones, contrato_id, monto")
      .eq("id", pagoId)
      .maybeSingle();
    const row = actual as {
      notas: string | null;
      rubro: string | null;
      asignaciones: unknown;
      contrato_id: string | null;
      monto: number;
    } | null;
    montoPago = Number(row?.monto) || 0;
    // Una foto recuperada sin lectura nace en $0. Confirmarla manda
    // "pago recibido: $0" y saca el comprobante de la cola sin el monto real.
    if (!(montoPago > 0)) {
      volverConAviso("Este comprobante todavía no tiene monto. No se puede confirmar en $0.");
    }
    if (row && pagoEsperaConceptoExcedente(row.notas) && !row.rubro && !row.asignaciones) {
      if (exClienteId) {
        volverConAviso(
          "Este pago trae excedente sin concepto. Anclalo a un contrato activo, no a un ex cliente del Excel.",
        );
      }
      const rubroOk =
        rubroExcedente === "cuenta" ||
        rubroExcedente === "acuerdo" ||
        rubroExcedente in CARGO_DE_CONCEPTO ||
        rubroExcedente === "recargo";
      if (!rubroOk) {
        volverConAviso(
          "Este pago trae excedente. Elige a dónde va: letra siguiente, domingo, acuerdo, mantenimiento u otro concepto.",
        );
      }
      if (rubroExcedente === "acuerdo") {
        const cid = contratoId || row.contrato_id;
        const { data: planes } = cid
          ? await sb.from("acuerdos").select("id").eq("contrato_id", cid).eq("activo", true).limit(1)
          : { data: [] };
        if (!planes?.length) {
          volverConAviso("Este carro no tiene acuerdo. El excedente va a la letra siguiente o al domingo.");
        }
      }
      notaAsignacion = `Equipo asignó el excedente a ${etiquetaRubro(rubroExcedente)}.`;
    }
    if (!contratoId && !exClienteId) contratoId = row?.contrato_id ?? null;
    if (!contratoId && !exClienteId) {
      volverConAviso("Asigna el carro antes de aprobar el pago.");
    }
    if (contratoId) {
      const { data: dueño } = await sb
        .from("contratos")
        .select("cliente_id, vehiculo:vehiculos(numero)")
        .eq("id", contratoId)
        .maybeSingle();
      const veh = (dueño as { cliente_id?: string | null; vehiculo?: { numero?: string | null } | { numero?: string | null }[] | null } | null);
      const vehiculo = Array.isArray(veh?.vehiculo) ? veh?.vehiculo[0] : veh?.vehiculo;
      numeroAncla = String(vehiculo?.numero ?? "").trim() || null;
      clienteAncla = veh?.cliente_id ?? null;
      if (!numeroAncla) volverConAviso("Ese contrato no tiene carro. Elige el carro del pago.");
    } else if (!carroEx) {
      volverConAviso("Ese ex cliente no tiene carro. Elige el carro del pago.");
    }
  }

  const patch: Record<string, unknown> = { estado_conciliacion: nuevoEstado };
  if (contratoId) patch.contrato_id = contratoId;
  if (numeroAncla) patch.numero_carro = numeroAncla;
  if (clienteAncla) patch.cliente_id = clienteAncla;
  if (carroEx && !contratoId) patch.numero_carro = carroEx;
  if (
    rubroExcedente === "cuenta" ||
    rubroExcedente === "acuerdo" ||
    rubroExcedente === "recargo" ||
    rubroExcedente in CARGO_DE_CONCEPTO
  ) {
    patch.rubro = rubroExcedente;
  }

  if (nuevoEstado === "rechazado") {
    await revertirPagoEnObligaciones(pagoId);
  }

  const extras = [notaAsignacion, notaEx].filter(Boolean).join(" ");
  if (extras) {
    const { data: prev } = await sb.from("pagos").select("notas").eq("id", pagoId).maybeSingle();
    const notas = (prev as { notas: string | null } | null)?.notas ?? "";
    patch.notas = `${notas} ${extras}`.trim();
  }

  const { data: pago, error } = await sb
    .from("pagos")
    .update(patch)
    .eq("id", pagoId)
    .select("contrato_id, pagado_at")
    .maybeSingle();
  if (error) volverConAviso(error.message);

  if (nuevoEstado === "conciliado" && exClienteId) {
    const { aplicarAbonoExClienteSaldo } = await import("@/lib/cartera/ex-clientes-archivo");
    const abono = await aplicarAbonoExClienteSaldo(exClienteId, montoPago);
    if (!abono.ok) volverConAviso(abono.error);
  }

  // Mientras el comprobante estuvo pendiente, el recargo de ese día quedó
  // congelado. Ya hay desenlace: si el pago era bueno se confirma la gracia,
  // si era malo entra el recargo que se le perdonó esa noche.
  const p = pago as { contrato_id: string | null; pagado_at: string | null } | null;
  if (p?.contrato_id && p.pagado_at) {
    await recalcularRecargo(p.contrato_id, fechaContable(p.pagado_at));
  }
  if (nuevoEstado === "conciliado" && !exClienteId) {
    try {
      await atribuirHoraConciliacion(sb, pagoId);
      const aplicado = await aplicarPagoEnObligaciones(pagoId);
      try {
        await avisarPagoConciliado(pagoId, aplicado);
      } catch (e) {
        console.error("[pagos] aviso WA", e);
      }
    } catch (e) {
      console.error("[pagos] waterfall", e);
    }
  }

  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  revalidatePath("/cartera/extractos");
  if (exClienteId) revalidatePath("/cartera/ex-clientes");
  await invalidarLecturaEstados(p?.contrato_id);
}

export type ResultadoPagoManual = { ok: boolean; msg: string; pagoId?: string };

/**
 * Registra un pago hecho en oficina (efectivo, datáfono o transferencia a mano).
 * El pago se ancla al CARRO (que resuelve el contrato activo), queda como
 * `manual` (ya cuenta en el saldo), el agente se entera internamente y, si la
 * ventana de WhatsApp está abierta, se le avisa al cliente que ya se recibió.
 */
export async function registrarPagoManual(
  _prev: ResultadoPagoManual | null,
  formData: FormData,
): Promise<ResultadoPagoManual> {
  const carro = String(formData.get("carro") ?? "").trim();
  const montoRaw = String(formData.get("monto") ?? "").replace(",", ".").trim();
  const metodo = String(formData.get("metodo") ?? "").trim(); // efectivo | tarjeta | transferencia
  const rubroForm = String(formData.get("rubro") ?? "").trim();
  const referencia = String(formData.get("referencia") ?? "").trim() || null;
  const fecha = String(formData.get("fecha") ?? "").trim() || hoyPanama();
  const hora = String(formData.get("hora") ?? "").trim() || horaPanama();
  const pagadoAt = pagadoAtDesdeForm(fecha, hora);

  const monto = Number(montoRaw);
  const dest = destDesdeForm(formData, Number.isFinite(monto) ? monto : 0);
  const fechaHasta = dest ? hastaDesdeForm(formData, fecha) : null;
  const rubroConcepto =
    !dest && esRubroConcepto(rubroForm) && rubroForm !== "cuenta" ? rubroForm : null;
  if (String(formData.get("destino_interior") ?? "") === "otro" && !dest) {
    return { ok: false, msg: "Escribe el destino que no está en la tabla." };
  }
  if (!carro) return { ok: false, msg: "Escribe el número de carro." };
  if (!Number.isFinite(monto) || monto <= 0) return { ok: false, msg: "El monto no es válido." };
  if (metodo !== "efectivo" && metodo !== "tarjeta" && metodo !== "transferencia")
    return { ok: false, msg: "Elige el método (efectivo, tarjeta o transferencia)." };

  const sb = createServerSupabase();

  // 1) Carro → contrato activo.
  const r = await resolverContratoPorCarro(carro);
  if (r.estado === "sin_carro") return { ok: false, msg: `No encontré el carro ${carro}.` };
  if (r.estado === "sin_contrato") return { ok: false, msg: `El carro ${carro} no tiene un contrato activo.` };
  if (r.estado === "ambiguo") return { ok: false, msg: `El carro ${carro} tiene varios contratos activos; revísalo a mano.` };

  // 2) Datos del cliente (para avisarle y para el panel).
  const { data: contrato } = await sb
    .from("contratos")
    .select("cliente:clientes(nombre, whatsapp, telefono), vehiculo:vehiculos(numero)")
    .eq("id", r.contratoId as string)
    .maybeSingle();
  const cliente = (contrato as { cliente?: { nombre?: string; whatsapp?: string | null; telefono?: string | null } } | null)?.cliente;
  const numeroCanon =
    (contrato as { vehiculo?: { numero?: string } | null } | null)?.vehiculo?.numero ??
    r.etiqueta?.replace(/^carro\s+/i, "") ??
    carro;
  const nombre = cliente?.nombre?.split(" ")[0] ?? "";
  // Canónico 507XXXXXXXX: si no, se abriría una conversación paralela a la real.
  const waNumero = normalizarTelefono(cliente?.whatsapp ?? cliente?.telefono);

  // 3) Registrar el pago (manual → ya cuenta en el saldo, sin conciliar).
  const metodoLabel =
    metodo === "efectivo"
      ? "efectivo"
      : metodo === "tarjeta"
        ? "tarjeta (datáfono)"
        : "transferencia";
  const conceptoNota = dest
    ? `Salida al interior: ${dest.nombre}.`
    : rubroConcepto
      ? `Concepto: ${etiquetaRubro(rubroConcepto)}.`
      : "Cuota / cuenta.";
  const refNota = referencia ? ` Ref: ${referencia}.` : "";
  const notasOficina = `Pago en oficina — ${metodoLabel}. ${conceptoNota}${refNota} Registrado por el equipo.`;
  const rubroDb = dest ? "salida_interior" : rubroConcepto;
  const basePago = {
    contrato_id: r.contratoId,
    cliente_id: r.clienteId,
    fecha,
    pagado_at: pagadoAt,
    monto,
    metodo,
    numero_carro: numeroCanon,
    origen: "manual",
    estado_conciliacion: "manual",
    notas: notasOficina,
    ...(referencia ? { referencia } : {}),
  };
  let pagoInsert = (
    await sb
      .from("pagos")
      .insert({
        ...basePago,
        rubro: rubroDb,
        destino_interior: dest ? dest.id : null,
      })
      .select("id")
      .single()
  );
  if (pagoInsert.error && /rubro|destino_interior|referencia/i.test(pagoInsert.error.message)) {
    const { referencia: _r, ...sinRef } = basePago as typeof basePago & { referencia?: string };
    pagoInsert = await sb
      .from("pagos")
      .insert(sinRef)
      .select("id")
      .single();
  }
  const error = pagoInsert.error;
  if (error) return { ok: false, msg: error.message };
  const pagoId = (pagoInsert.data as { id: string } | null)?.id;
  if (!pagoId) return { ok: false, msg: "No se pudo crear el pago." };
  if (dest) {
    try {
      await etiquetarPagoSalida(pagoId, dest);
      const { registrarSalidaPendiente } = await import("@/lib/cartera/salidas-aplicar");
      const ids = await idsVehiculoYCliente(r.contratoId as string);
      await registrarSalidaPendiente({
        contratoId: r.contratoId as string,
        vehiculoId: ids.vehiculoId,
        clienteId: r.clienteId,
        pagoId,
        dest,
        monto,
        pagadoAt,
        fechaHasta,
      });
    } catch {
      /* columnas 0019 pueden faltar; ya va en notas */
    }
  }

  // Si pagó en oficina antes de las 7 p.m. pero el equipo lo registró después,
  // el cron ya le habría puesto el recargo. Se recalcula con la hora real.
  await recalcularRecargo(r.contratoId as string, fecha);
  let como = "";
  try {
    const aplicado = await aplicarPagoEnObligaciones(pagoId);
    if (aplicado) como = textoComoSeAplico(aplicado, money);
  } catch (e) {
    console.error("[pagos] waterfall manual", e);
  }

  // 4) Que el agente quede enterado + avisar al cliente si se puede.
  let avisado = false;
  if (waNumero) {
    try {
      const conv = await obtenerConversacion(waNumero);
      // Nota interna: el agente ve que este cliente ya pagó en oficina hoy.
      await registrarMensaje({
        conversacionId: conv.id,
        direccion: "out",
        tipo: "system",
        texto: dest
          ? `Pago en oficina de salida a ${dest.nombre}: ${money(monto)} (${metodoLabel}, carro ${numeroCanon}). Aval dado.`
          : rubroConcepto
            ? `Pago en oficina (${etiquetaRubro(rubroConcepto)}): ${money(monto)} en ${metodoLabel} (Carro ${numeroCanon}).${como ? ` ${como}` : ""}`
            : `Pago en oficina registrado: ${money(monto)} en ${metodoLabel} (Carro ${numeroCanon}).${como ? ` ${como}` : ""}`,
      });

      const cierre = dest
        ? `Quedó como salida a ${dest.nombre}, no a la cuota. Ya tiene el aval.`
        : como
          ? `${como} Quedó en el carro ${numeroCanon}.`
          : `Quedó en el carro ${numeroCanon}.`;
      const texto = nombre
        ? `Listo ${nombre}, recibimos ${money(monto)} en oficina (${metodoLabel}). ${cierre}`
        : `Recibimos ${money(monto)} en oficina (${metodoLabel}). ${cierre}`;

      const { data: vent } = await sb
        .from("conversaciones")
        .select("ultimo_entrante_at")
        .eq("id", conv.id)
        .maybeSingle();
      const ultimoEntrante = (vent as { ultimo_entrante_at?: string | null } | null)?.ultimo_entrante_at ?? null;

      if (ventanaAbierta(ultimoEntrante) && !(await envioPausadoContrato(r.contratoId as string))) {
        await sendText(waNumero, texto);
        await registrarMensaje({ conversacionId: conv.id, direccion: "out", tipo: "text", texto });
        avisado = true;
      }
    } catch {
      // El pago ya quedó registrado; el aviso es best-effort en el piloto.
    }
  }

  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  revalidatePath("/cartera/extractos");
  await invalidarLecturaEstados(r.contratoId);

  const base = dest
    ? `Pago de ${money(monto)} a salida ${dest.nombre} en el carro ${numeroCanon}. Aval dado.`
    : rubroConcepto
      ? `Pago de ${money(monto)} (${etiquetaRubro(rubroConcepto)}) registrado en el Carro ${numeroCanon} (${metodoLabel}).`
      : `Pago de ${money(monto)} registrado en el Carro ${numeroCanon} (${metodoLabel}).`;
  return {
    ok: true,
    pagoId,
    msg: avisado
      ? `${base} Le avisamos al cliente por WhatsApp. ✅`
      : `${base} No se pudo avisar por WhatsApp (fuera de la ventana de 24h); el equipo puede confirmarle al pasar. ✅`,
  };
}

export async function asignarPagoASalida(formData: FormData): Promise<void> {
  const pagoId = String(formData.get("pago_id") ?? "");
  const montoHint = Number(String(formData.get("monto") ?? "").replace(",", ".")) || 0;
  const dest = destDesdeForm(formData, montoHint);
  if (!pagoId || !dest) throw new Error("Falta el destino de la salida.");
  await etiquetarPagoSalida(pagoId, dest);
  const sb = createServerSupabase();
  const { data } = await sb
    .from("pagos")
    .select("id, contrato_id, cliente_id, monto, pagado_at, estado_conciliacion")
    .eq("id", pagoId)
    .maybeSingle();
  const p = data as {
    contrato_id: string | null;
    cliente_id: string | null;
    monto: number;
    pagado_at: string;
    estado_conciliacion: string;
  } | null;
  if (p?.contrato_id) {
    const ids = await idsVehiculoYCliente(p.contrato_id);
    const { registrarSalidaPendiente } = await import("@/lib/cartera/salidas-aplicar");
    await registrarSalidaPendiente({
      contratoId: p.contrato_id,
      vehiculoId: ids.vehiculoId,
      clienteId: p.cliente_id,
      pagoId,
      dest,
      monto: Number(p.monto) || dest.monto,
      pagadoAt: p.pagado_at,
      fechaHasta: hastaDesdeForm(formData, fechaContable(p.pagado_at)),
    });
    if (p.estado_conciliacion === "conciliado" || p.estado_conciliacion === "manual") {
      await aplicarPagoEnObligaciones(pagoId);
    }
  }
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  revalidatePath("/cartera/extractos");
  await invalidarLecturaEstados(p?.contrato_id);
}

export async function accionDarAval(formData: FormData): Promise<void> {
  const salidaId = String(formData.get("salida_id") ?? "").replace(/^salida:/, "");
  if (!salidaId) throw new Error("Falta la salida.");
  await darAvalSalida(salidaId, "equipo");
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  await invalidarLecturaEstados();
}

/** Fotos de hoy → cola + dedup. No va en el GET de la página: eso la hacía lenta. */
export async function recuperarColaComprobantes(): Promise<{ ok: boolean; msg: string }> {
  try {
    const { recuperarComprobantesDeHoy } = await import("@/lib/cartera/recuperar-comprobantes-hoy");
    const { rechazarComprobantesRepetidos } = await import("@/lib/cartera/comprobante-validacion");
    const r = await recuperarComprobantesDeHoy();
    const dups = await rechazarComprobantesRepetidos();
    revalidatePath("/cartera/pagos");
    const partes = [
      r.pagosCreados > 0 ? `${r.pagosCreados} foto${r.pagosCreados === 1 ? "" : "s"} a la cola` : null,
      r.restauradosMalRechazo > 0 ? `${r.restauradosMalRechazo} repuestos` : null,
      dups > 0 ? `${dups} duplicado${dups === 1 ? "" : "s"} cortado${dups === 1 ? "" : "s"}` : null,
    ].filter(Boolean);
    return {
      ok: true,
      msg: partes.length > 0 ? partes.join(" · ") : "Nada nuevo por recuperar.",
    };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : "No pude recuperar la cola." };
  }
}
