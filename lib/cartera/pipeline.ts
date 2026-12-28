// Pipeline de cartera: registra conversaciones/mensajes, sube comprobantes a
// Storage, resuelve el contrato por # de carro y crea el registro de pago.
// Todo el dinero se maneja aquí (código determinista), no en el LLM.

import { createServerSupabase } from "@/lib/supabase/server";
import { HORAS_FALLAS_AGENTE, MENSAJE_FALLA_AGENTE, MOTIVO_FALLA_AGENTE, NOTA_FALLA_AGENTE } from "@/lib/ai/identidad";
import type { Comprobante } from "@/lib/ai/comprobante";
import { pagoEnOficinaTexto } from "@/lib/cartera/medios-pago";
import { hoyPanama, horaPanama, pasoCorte, fueraHorarioOperativo, fechaConDia, sumarDias, fechaContable, pagadoAtDesdeForm, esDomingo, esSabado } from "@/lib/cartera/fecha";
import { estadoCuentaContrato, money, cuotasAtraso } from "@/lib/cartera/estado-cuenta";
import { invalidarLecturaEstados } from "@/lib/cartera/estado-cuenta-cache";
import { CUOTAS_PARA_TERMINACION } from "@/lib/cartera/clausulas";
import { pagosRecientesContrato } from "@/lib/cartera/pagos-dia";
import { normalizarTelefono, esTelefonoCanonico } from "@/lib/cartera/telefono";
import { textoComoSeAplico } from "./aplicar-pago";
import { cobroHoyContrato, MARCA_EXCEDENTE_SIN_CONCEPTO } from "./cobro-hoy";
import { etiquetaCarroUi } from "./empresa";
import { vinculoPrestamoDe } from "./prestamo";
import { validarComprobante, resumirAlertas, FRASE_PEDIR_CONFIRMACION, MARCA_REVISION_DOS_PAGOS, type Veredicto } from "@/lib/cartera/comprobante-validacion";
import { carroCompatibleConChat } from "@/lib/cartera/cruce";
import { observarImagenComprobante } from "./aprendizaje-datos";
import { textoTarifasInterior } from "./salidas-interior";
import { salidasDelContrato } from "./salidas-aplicar";

const BUCKET = "comprobantes";

export type Conversacion = {
  id: string;
  wa_numero: string;
  cliente_id: string | null;
  vehiculo_id: string | null;
  contrato_id: string | null;
  etiqueta: string | null;
  modo: "agente" | "humano";
};

const SEL_CONV = "id, wa_numero, cliente_id, vehiculo_id, contrato_id, etiqueta, modo";

type VinculoContrato =
  | { estado: "ok"; contratoId: string; vehiculoId: string | null; etiqueta: string | null }
  | { estado: "ninguno" }
  | { estado: "varios"; cuantos: number };

/**
 * Contrato ACTIVO de un cliente → para vincular la conversación.
 * Si tiene más de uno (dos carros), NO se elige uno al azar: se marca ambiguo
 * para que una persona lo resuelva. Elegir mal significa darle al cliente las
 * cifras del carro equivocado.
 */
async function resolverContratoDeCliente(clienteId: string): Promise<VinculoContrato> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("contratos")
    .select("id, estado, vehiculo:vehiculos(id, numero)")
    .eq("cliente_id", clienteId)
    .limit(20);

  type Fila = { id: string; estado: string; vehiculo: { id: string; numero: string } | null };
  const filas = (data ?? []) as unknown as Fila[];
  const ok = (f: Fila): VinculoContrato => ({
    estado: "ok",
    contratoId: f.id,
    vehiculoId: f.vehiculo?.id ?? null,
    etiqueta: f.vehiculo ? `Carro ${f.vehiculo.numero}` : null,
  });

  // 1) Contrato ACTIVO (el caso normal: cliente que renta hoy).
  const activos = filas.filter((f) => f.estado === "activo");
  if (activos.length === 1) return ok(activos[0]);
  if (activos.length > 1) return { estado: "varios", cuantos: activos.length };

  // 2) Sin activo: un contrato CERRADO que todavía debe (ej. entregó el carro
  //    debiendo). Se le sigue cobrando esa deuda, sin cuota diaria.
  const cerrados = filas.filter((f) => f.estado !== "activo");
  if (cerrados.length === 0) return { estado: "ninguno" };
  const { data: saldos } = await sb
    .from("vw_saldo_contrato")
    .select("contrato_id, saldo_actual")
    .in("contrato_id", cerrados.map((c) => c.id));
  const deudaDe = new Map(
    ((saldos ?? []) as { contrato_id: string; saldo_actual: number | null }[]).map((s) => [s.contrato_id, Number(s.saldo_actual ?? 0)]),
  );
  const conDeuda = cerrados.filter((c) => (deudaDe.get(c.id) ?? 0) > 0.009);
  if (conDeuda.length === 1) return ok(conDeuda[0]);
  if (conDeuda.length > 1) return { estado: "varios", cuantos: conDeuda.length };
  return { estado: "ninguno" };
}

type VinculoCliente =
  | { estado: "ok"; clienteId: string }
  | { estado: "ninguno" }
  | { estado: "varios"; cuantos: number };

/**
 * Número de WhatsApp → cliente, por igualdad exacta sobre el teléfono
 * normalizado (migración 0009). Antes era un match por sufijo con limit(1),
 * que podía amarrar la conversación al cliente equivocado y hacer que el
 * agente le entregara a alguien el saldo de otra persona.
 */
async function resolverClientePorTelefono(waNumero: string): Promise<VinculoCliente> {
  const norm = normalizarTelefono(waNumero);
  if (!norm || !esTelefonoCanonico(norm)) return { estado: "ninguno" };

  const sb = createServerSupabase();
  const { data } = await sb
    .from("clientes")
    .select("id")
    .or(`wa_norm.eq.${norm},tel_norm.eq.${norm}`)
    .limit(5);

  const filas = (data ?? []) as { id: string }[];
  if (filas.length === 0) return { estado: "ninguno" };
  if (filas.length > 1) return { estado: "varios", cuantos: filas.length };
  return { estado: "ok", clienteId: filas[0].id };
}

/** Busca (o crea) la conversación de un número, vinculándola al cliente y su contrato. */
export async function obtenerConversacion(waNumero: string): Promise<Conversacion> {
  const sb = createServerSupabase();
  const { data: existente } = await sb
    .from("conversaciones")
    .select(SEL_CONV)
    .eq("wa_numero", waNumero)
    .maybeSingle();
  if (existente) {
    const c = existente as Conversacion;
    // Backfill: si ya tiene cliente pero aún no contrato, vincúlalo ahora.
    if (c.cliente_id && !c.contrato_id) {
      const r = await resolverContratoDeCliente(c.cliente_id);
      if (r.estado === "ok") {
        const etiqueta = /^ex cliente\b/i.test(c.etiqueta ?? "") ? c.etiqueta : r.etiqueta;
        await sb.from("conversaciones")
          .update({ contrato_id: r.contratoId, vehiculo_id: r.vehiculoId, etiqueta })
          .eq("id", c.id);
        return { ...c, contrato_id: r.contratoId, vehiculo_id: r.vehiculoId, etiqueta };
      }
      if (r.estado === "varios") await marcarAmbiguo(c.id, motivoVariosContratos(r.cuantos));
    }
    return c;
  }

  // Nueva conversación: vincular cliente por teléfono normalizado + su contrato.
  const vCliente = await resolverClientePorTelefono(waNumero);
  const clienteId = vCliente.estado === "ok" ? vCliente.clienteId : null;

  let contratoId: string | null = null;
  let vehiculoId: string | null = null;
  let etiqueta: string | null = null;
  let motivo: string | null =
    vCliente.estado === "varios"
      ? `El número coincide con ${vCliente.cuantos} clientes: hay que verificar de quién es.`
      : null;

  if (clienteId) {
    const r = await resolverContratoDeCliente(clienteId);
    if (r.estado === "ok") {
      contratoId = r.contratoId;
      vehiculoId = r.vehiculoId;
      etiqueta = r.etiqueta;
    } else if (r.estado === "varios") {
      motivo = motivoVariosContratos(r.cuantos);
    }
  }

  const { data: creada, error } = await sb
    .from("conversaciones")
    .insert({
      wa_numero: waNumero,
      cliente_id: clienteId,
      contrato_id: contratoId,
      vehiculo_id: vehiculoId,
      etiqueta,
      // Sin vínculo cierto, el agente no tiene cifras y el caso necesita ojo humano.
      necesita_humano: motivo != null,
      motivo_escalada: motivo,
    })
    .select(SEL_CONV)
    .single();
  if (error) throw error;
  return creada as Conversacion;
}

function motivoVariosContratos(cuantos: number): string {
  return `El cliente tiene ${cuantos} contratos activos: hay que indicar a cuál carro corresponde este chat.`;
}

/** Vínculo dudoso (número o contrato ambiguo): que lo revise una persona. */
async function marcarAmbiguo(conversacionId: string, motivo: string): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("conversaciones")
    .update({ necesita_humano: true, motivo_escalada: motivo })
    .eq("id", conversacionId);
  await arrancarEspera(conversacionId);
}

function etiquetaPago(estado: string): string {
  if (estado === "conciliado" || estado === "manual") return "validado";
  if (estado === "pendiente") return "EN VALIDACIÓN (aún no baja el saldo)";
  if (estado === "rechazado") return "rechazado";
  return estado;
}

/**
 * Cargos del contrato que NO son la cuota diaria: reparaciones, multas,
 * afiliación, siniestros, etc. Es lo que el cliente discute ("¿qué es este
 * cobro?"). Van itemizados para que el agente pueda explicar cada uno.
 */
type CargoExtra = { concepto: string; monto: number; fecha: string };
async function cargosExtraDelContrato(contratoId: string): Promise<CargoExtra[]> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("cargos")
    .select("tipo, concepto, concepto_codigo, monto, fecha")
    .eq("contrato_id", contratoId)
    .not("tipo", "in", "(renta,cuenta_diaria)")
    .order("fecha", { ascending: false })
    .limit(20);
  const filas = (data ?? []) as {
    tipo: string; concepto: string | null; concepto_codigo: string | null; monto: number; fecha: string;
  }[];
  return filas
    .filter((f) => Number(f.monto) > 0.009)
    .filter((f) => f.tipo !== "acuerdo" || /abono\s*inicial/i.test(f.concepto ?? ""))
    .map((f) => ({
      concepto: f.concepto?.trim() || f.concepto_codigo || f.tipo,
      monto: Number(f.monto),
      fecha: f.fecha,
    }));
}

/** Resumen del contrato para el CONTEXTO del agente (cifras reales, no inventadas). */
export async function resumenContrato(contratoId: string): Promise<string | null> {
  const est = await estadoCuentaContrato(contratoId);
  if (!est) return null;

  const sb = createServerSupabase();
  const hoy = hoyPanama();
  const manana = sumarDias(hoy, 1);
  const yaCorte = pasoCorte();
  const m = money;

  let cuentaTexto = "Para transferir, pídele al equipo la cuenta de su empresa.";
  if (est.empresaId) {
    const { data: cta } = await sb
      .from("cuentas_bancarias")
      .select("banco, numero_cuenta, tipo, titular")
      .eq("empresa_id", est.empresaId)
      .ilike("tipo", "AHORROS")
      .limit(1)
      .maybeSingle();
    const ct = cta as { banco: string; numero_cuenta: string; tipo: string; titular: string } | null;
    if (ct?.numero_cuenta) {
      cuentaTexto = `${ct.banco} · ${ct.tipo === "AHORROS" ? "Ahorros" : ct.tipo} · cuenta ${ct.numero_cuenta} · a nombre de ${ct.titular}`;
    }
  }

  const pagos = await pagosRecientesContrato(contratoId, 5);
  const { data: fichaPanapass } = await sb
    .from("contratos")
    .select("vehiculo:vehiculos(panapass, placa)")
    .eq("id", contratoId)
    .maybeSingle();
  const vehPanapass = (fichaPanapass as { vehiculo?: { panapass?: string | null; placa?: string | null } | { panapass?: string | null; placa?: string | null }[] | null } | null)
    ?.vehiculo;
  const fichaCarro = Array.isArray(vehPanapass) ? vehPanapass[0] : vehPanapass;
  const numeroPanapass = String(fichaCarro?.panapass ?? "").trim();
  const placaPanapass = String(fichaCarro?.placa ?? "").trim();
  const lineaPanapass = numeroPanapass
    ? `- Panapass de ESTE carro${placaPanapass ? ` (placa ${placaPanapass})` : ""}: ${numeroPanapass}. Si pregunta el número, responde ese, tal cual y sin signo $. No es un cobro.`
    : `- Panapass de ESTE carro: NO ESTÁ CARGADO. Si lo pregunta, no inventes el número.`;
  const tarifaPlenaDia = est.letra + est.penalidad;
  const letraEnDomingo = Boolean(est.cobraDomingo) && !(Number(est.cuotaDomingo) > 0.009);
  const domingos = letraEnDomingo
    ? `SÍ corre la letra diaria el domingo (${m(est.letra)}). No tiene cuota de domingo.`
    : est.cobraDomingo
      ? `SÍ cobra los domingos (cuota domingo ${m(est.cuotaDomingo || est.letra)})`
      : "NO cobra los domingos (domingos libres)";

  // Misma cifra que el WhatsApp / extracto (NO usar est.totalHoy a pelo).
  const cobro = await cobroHoyContrato(est);
  const pausaAbono = cobro.domingoPausa === "abono";
  const vinculo = await vinculoPrestamoDe(contratoId);
  const acuerdosDelPrestamo = vinculo?.rol === "original";

  const lineas = [
    `FECHA Y HORA REALES (Panamá). Úsalas; NUNCA supongas otro día ni otra hora:`,
    `- Hoy es ${fechaConDia(hoy)}. Son las ${horaPanama()}.`,
    `- Mañana es ${fechaConDia(manana)}.`,
    yaCorte
      ? `- El corte de las 7:00 p.m. YA PASÓ hoy: si paga ahora, ese día lleva el recargo de ${m(est.penalidad)}. Llámalo recargo, nunca descuento.`
      : `- Todavía NO son las 7:00 p.m.: si paga hoy antes de esa hora, ese día no se le cobra el recargo de ${m(est.penalidad)}. Llámalo recargo, nunca descuento.`,
    `- EMERGENCIAS DEL CARRO: si reporta colisión/daño/seguro → Santiago +507 6929-1946; si es`,
    `  mecánica / no funciona → Néstor +507 6330-3437. Dale el número SIEMPRE (dentro o fuera de`,
    `  horario). Ahora son las ${horaPanama()}${fueraHorarioOperativo() ? " (fuera de 8:00–19:00)" : " (dentro de 8:00–19:00)"}.`,
    fueraHorarioOperativo()
      ? `- HORARIO CARTERA: AHORA está FUERA (antes de 8:00 a.m. o desde las 7:00 p.m.). Para temas de cobro/saldo/cuota/acuerdo NO entres a cobrar: dile que el horario de atención es de 8:00 a.m. a 7:00 p.m. Si ya mandó comprobante, el sistema lo registra; dile que Claudia lo valida cuando empiece su día. Emergencias del carro: sí da Santiago/Néstor.`
      : `- HORARIO CARTERA: AHORA está DENTRO (8:00 a.m. – 7:00 p.m.). Atiende cobranza con normalidad.`,
    ``,
    `DATOS EXACTOS del contrato de ESTE cliente (usa SOLO estos números; nunca inventes ni estimes otros):`,
    `- Cliente: ${est.clienteNombre}. Tratamiento: ${est.clienteTratamiento || est.clienteNombre.split(" ")[0] || "cliente"} (usa Sr./Sra. SOLO si viene en este tratamiento; si es solo el nombre, no inventes género).`,
    `- Carro: ${est.vehiculoNumero}`,
    lineaPanapass,
    `- Cuota diaria pagando PUNTUAL (antes de las 7:00 p.m.): ${m(est.letra)}.`,
    `- Si paga después de las 7:00 p.m. se le cobra un recargo de ${m(est.penalidad)} ESE día. Nunca lo llames descuento.`,
    `- Días atrasados sin pagar quedan en la letra más el recargo (${m(tarifaPlenaDia)} por día, no solo ${m(est.letra)}).`,
    `- Domingos: ${domingos}.`,
    esDomingo(hoyPanama())
      ? letraEnDomingo
        ? `- Hoy es domingo y ESTE contrato SÍ corre la letra diaria (${m(est.letra)}). No es cuota de domingo ni tajada.`
        : `- Hoy es domingo: NO corre letra nueva. La tarifa (${m(est.cuotaHoy)}) es el precio del día, no se suma.`
      : est.cuotaHoy > 0
        ? `- Hoy SÍ corre cuota (${m(est.cuotaHoy)}).`
        : `- Hoy NO corre cuota (día libre para este contrato).`,
    est.pagoHoy
      ? est.pagoPuntual
        ? `- Este cliente YA cubrió lo de hoy PUNTUAL (antes de las 7:00 p.m.), posiblemente en varios abonos. Eso YA está descontado del saldo.`
        : `- Este cliente abonó hoy ${m(est.pagadoHoy)} pero NO cubrió el TOTAL A PAGAR HOY. Se le cobra el recargo de ${m(est.penalidad)} de ESE día. El resto se arrastra. No armes otra cifra. Nunca lo llames descuento.`
      : est.pendiente
        ? `- Este cliente mandó comprobante hoy por ${m(est.pendienteMonto)} y está EN VALIDACIÓN. AÚN NO está descontado del saldo. NO le digas que ya pagó ni que queda al día.`
        : `- HOY (${fechaConDia(hoy)}) no tiene un pago validado con fecha de hoy. Eso no borra ayer ni antier. Si dice que pagó otro día, obedece CONSULTA DE PAGO: confirma ese día si la base lo tiene y separa lo de hoy.`,
  ];

  // Contrato CERRADO (entregó el carro debiendo): solo se le cobra la deuda.
  if (est.estadoContrato !== "activo") {
    lineas.push(
      ``,
      `⚠️ CONTRATO CERRADO (estado: ${est.estadoContrato}). Este cliente YA ENTREGÓ el carro ${est.vehiculoNumero}.`,
      `- NO corre cuota diaria y NO hay "cuota de hoy": no le hables de cuota del día, de "hoy", de corte`,
      `  de las 7 p.m. ni del recargo. Nada de eso aplica ya.`,
      `- Solo tiene una DEUDA PENDIENTE de ${m(est.cuenta)} de cuando tenía el carro. Cóbrale ÚNICAMENTE`,
      `  ese saldo; puede pagarlo de una vez o en abonos. Cada pago validado baja esa deuda.`,
      `- Si pregunta cuánto debe: dile que su saldo pendiente es ${m(est.cuenta)} (deuda del carro que entregó).`,
    );
  } else if (est.devengadoHasta != null) {
    // Datos COMPLETOS: misma fuente que el extracto de WhatsApp (cobroHoy).
    const extraTxt = cobro.extraElegido
      ? `${cobro.extraElegido.etiqueta} ${m(cobro.extraElegido.montoHoy)} (${cobro.extraElegido.motivo})`
      : "ninguno hoy";
    lineas.push(
      ``,
      `RESUMEN DE LA CUENTA (para "cuánto debo hoy" ${vinculo ? "dile las dos deudas del bloque PRÉSTAMO ABIERTO; no las sumes" : "cobra EXACTAMENTE el total de abajo; no lo recalcules"}):`,
      `- TOTAL A PAGAR HOY: ${m(cobro.totalCobrarHoy)}. ${vinculo ? "Este es el monto de ESTE carro (misma cifra de su extracto). Más abajo hay otra deuda: no la sumes aquí." : "Este es el único monto a cobrar (misma cifra del extracto WhatsApp)."}${!esDomingo(hoyPanama()) ? " NO incluye el domingo (lun–sáb)." : letraEnDomingo ? ` HOY ES DOMINGO Y ESTE CONTRATO SÍ CORRE LA LETRA DIARIA (${m(est.letra)}). No tiene cuota de domingo. El TOTAL incluye esa letra. No la llames tajada.` : pausaAbono ? " HOY ES DOMINGO Y EL PAQUETE DE DOMINGOS SIGUE APLAZADO HASTA CUBRIR EL ABONO INICIAL. No hay tajada. El TOTAL es la letra atrasada y, si el desglose lo trae, el abono inicial. Llámalo abono inicial." : cobro.domingoPausado ? " HOY ES DOMINGO Y EL DOMINGO ESTÁ PAUSADO: el acuerdo de adelante todavía cobra ese día. El TOTAL es ese acuerdo y la letra atrasada. La tajada del contrato es $0. No la sumes. Cuando ese acuerdo ya no cobre el domingo, la tajada vuelve." : " HOY ES DOMINGO: cobra la tajada del domingo, la letra atrasada, un acuerdo atrasado o un acuerdo de domingo. La cuota diaria del acuerdo no entra. Si no hay nada de eso, el total es $0."} NO le sumes la tarifa diaria ni el atraso otra vez.`,
      ...(est.devuelto
        ? [`- CARRO DEVUELTO desde ${est.devueltoDesde ?? "la fecha de devolución"}. NO cobres letra diaria ni hables de la cuota de hoy. El TOTAL de arriba es el saldo que ya debía.`]
        : est.inactivo
          ? [`- CARRO INACTIVO desde ${est.inactivoDesde ?? "la fecha"}.${est.inactivoHasta ? ` El ${est.inactivoHasta} vuelve la letra.` : " Sin fecha de cobro: sigue sin letra hasta que la pongan o lo pasen a Activo."} NO cobres letra diaria ni hables de la cuota de hoy. El TOTAL de arriba es la deuda que ya tenía. Se sigue cobrando hasta que pague o hasta que el equipo archive el caso.`]
        : est.enTaller
          ? acuerdosDelPrestamo
            ? [`- CARRO ANTERIOR EN TALLER POR PRÉSTAMO: ${est.tallerEtiqueta ?? "taller"} desde ${est.tallerDesde ?? "el ingreso"}.${est.tallerHasta ? ` Vuelve a productivo el ${est.tallerHasta}: ese día sí corre la letra.` : " Sin fecha de activación: la letra sigue pausada."} NO cobres letra diaria. SÍ cobra los acuerdos de pago pendientes: lo que entra hoy ya está dentro del TOTAL. No pidas el saldo entero del plan.`]
            : [`- CARRO EN TALLER: ${est.tallerEtiqueta ?? "taller"} desde ${est.tallerDesde ?? "el ingreso"}.${est.tallerHasta ? ` Vuelve a productivo el ${est.tallerHasta}: ese día sí corre letra y acuerdo.` : " Sin fecha de activación: sigue así hasta que la pongan o lo pasen a Activo."} NO cobres letra diaria ni acuerdo diario. El TOTAL de arriba es solo el saldo que ya debía. No hables de la cuota de hoy.`]
          : []),
      `- Desglose del extracto: ${cobro.desglose || "(sin líneas)"}.`,
      ...(cobro.lineas.some((l) => (l.reserva ?? 0) > 0.009)
        ? [`- Lo que dice "se cobra el …" está fechado para más adelante. No entra en el TOTAL de hoy y no es la letra de hoy.`]
        : []),
      `- Ítem adicional cobrado hoy: ${extraTxt}.`,
      `- Tarifa de la letra diaria (precio del día, no es el saldo): ${m(est.cuotaHoy)}.`,
      `- Atraso de letra (sin domingo): ${m(est.pendienteAnterior)}.`,
      cobro.acuerdoSaldo > 0.009 || cobro.acuerdoHoy > 0.009
        ? esDomingo(hoyPanama())
          ? `- ACUERDO DE PAGO: plan activo, saldo ${m(cobro.acuerdoSaldo)}. Lo que entra HOY (atraso o acuerdo de domingo): ${m(cobro.faltaAcuerdo)}.${cobro.faltaAcuerdo > 0.009 ? " Eso YA está dentro del TOTAL. No lo sumes otra vez y no pidas la cuota de lunes a sábado." : " Hoy no se cobra acuerdo: no está atrasado y no es acuerdo de domingo. El saldo del plan se menciona solo si pregunta. NO lo sumes al TOTAL."}`
          : `- ACUERDO DE PAGO: plan activo, saldo ${m(cobro.acuerdoSaldo)}. Lo que entra HOY (cuota del día más la de ayer si quedó sin pagar): ${m(cobro.faltaAcuerdo)}.${cobro.faltaAcuerdo > 0.009 ? " Eso YA está en el TOTAL si es el ítem del día. No lo partas ni lo sumes otra vez." : " La cuota de hoy del acuerdo YA está cubierta; el plan sigue (saldo). Mencionalo si pregunta; NO lo vuelvas a sumar al total."}`
        : `- ACUERDO DE PAGO: no tiene plan activo.`,
      `- ABONO INICIAL: no es un acuerdo de pago. Si el desglose trae "abono inicial", el monto de esa línea es lo de HOY y ya está dentro del TOTAL. Si dice "(saldo $X)", $X es lo que TODAVÍA falta de ese abono: díselo, y no lo sumes al TOTAL. Llámalo abono inicial. Un pago primero cubre la letra y después ese abono. Cada peso asignado al abono tiene un solo cargo: la afiliación de ese monto, si ya existe; si no, el cargo que lo separa de la letra. La marca de alta no decide. Sin ese cargo el pago se resta de la letra. Con los dos, el saldo queda alto por ese monto: no lo llames cuenta. La línea "cuenta" es solo la letra. Si es solo domingos, entre semana no se cobra, y el paquete de domingos no entra al saldo hasta que ese abono quede en cero.`,
      est.domingoSaldo > 0.009
        ? esDomingo(hoyPanama())
          ? pausaAbono
            ? `- DOMINGO APLAZADO: balde ${m(est.domingoSaldo)}. Hoy es $0 hasta cubrir el abono inicial. Mencionalo solo si pregunta. NO lo sumes. Entra el domingo después de que ese abono quede en cero.`
            : cobro.domingoPausado
            ? `- DOMINGO PAUSADO: balde ${m(est.domingoSaldo)}. Hoy es $0 porque el acuerdo todavía cobra el domingo. Mencionalo solo si pregunta. NO lo sumes. Se retoma cuando ese acuerdo ya no cobre el domingo.`
            : `- DOMINGO: balde ${m(est.domingoSaldo)}. La tajada YA está dentro del TOTAL si el desglose trae una línea "$X domingo". El resto es aviso. NUNCA sumes el balde entero encima del TOTAL.`
          : `- DOMINGO PENDIENTE: ${m(est.domingoSaldo)}. Si ya pagó la tajada del domingo, esto es el próximo domingo: menciónalo y NO lo sumes. Hoy, si está al día, solo va la letra. Lun–vie solo entra al total la tajada que el domingo pasado quedó sin pagar, y solo si el desglose la trae con $.`
        : pausaAbono
          ? `- DOMINGO: el paquete de domingos está aplazado hasta cubrir el abono inicial. Hoy es $0. No lo sumes.`
          : `- DOMINGO PENDIENTE: $0.`,
      `- Puede pagar en 2 o 3 abonos el mismo día: la SUMA es la que cuenta. Si a las 7 p.m.`,
      `  no cubrió lo del extracto de hoy (letra + el un ítem adicional del día), se le cobra el recargo de ese día y el resto se va a mañana. Nunca lo llames descuento.`,
      yaCorte || est.pagoPuntual || est.pendiente
        ? `- Ese monto ya considera la situación de hoy.`
        : `- Si a las 7 p.m. no ha cubierto lo de hoy (aprox. ledger): ${m(est.totalHoyTarde)}. El cobro oficial sigue siendo ${m(cobro.totalCobrarHoy)} hasta nuevo extracto.`,
      est.cuotaManana > 0
        ? `- Si NO paga hoy y paga mañana (aprox.): ${m(est.totalManana)}.`
        : `- Mañana no corre cuota nueva; si no paga hoy, mañana seguiría cerca de ${m(est.totalHoyTarde)}.`,
      `- Cada pago VALIDADO ya está descontado. Un comprobante en validación NO baja el saldo.`,
      `- Si te piden un plazo que no está aquí, NO lo calcules: dales estas cifras y pregunta`,
      `  si con eso les sirve. No pases a una persona en el primer intento.`,
    );

    // Pago adelantado por semana — ya calculado por el código (el agente no multiplica).
    const diasSemana = est.cobraDomingo ? 7 : 6;
    const valorSemana = est.letra * diasSemana;
    lineas.push(
      ``,
      `PAGO ADELANTADO POR SEMANA (si pide "pagar la semana adelantada"):`,
      `- Una semana son ${diasSemana} días (${est.cobraDomingo ? "incluye domingo" : "domingo libre"}) a ${m(est.letra)} = ${m(valorSemana)}. Eso es SOLO las cuotas de la semana; no incluye lo que ya deba.`,
      `- Si quiere ponerse al día HOY y además dejar la semana adelantada: ${m(cobro.totalCobrarHoy)} + ${m(valorSemana)} = ${m(cobro.totalCobrarHoy + valorSemana)}.`,
      `- Para OTROS plazos (2 semanas, un mes, X días), NO lo calcules: dales la semana y el día;`,
      `  no pases a una persona salvo que insistan en esa cuenta exacta.`,
    );
  } else {
    // Datos INCOMPLETOS: el saldo acumulado NO es confiable. No entregamos un total;
    // solo la cuota diaria, y se escala cualquier pregunta de saldo/total. En cobranza
    // es peor decir una cifra equivocada que pedir un momento para confirmarla.
    lineas.push(
      ``,
      `SALDO NO CONSOLIDADO (MUY IMPORTANTE — no des cifras de saldo):`,
      `- El sistema todavía NO tiene consolidado el saldo acumulado de este contrato, así que`,
      `  NO tienes un total confiable. Sí puedes decir su CUOTA DIARIA (${m(est.letra)} puntual,`,
      `  ${m(tarifaPlenaDia)} si va atrasado) y cómo funciona el pago (horario, corte de 7 p.m.).`,
      `- Si pregunta cuánto debe, su saldo, su total, o lo discute: NO le des NINGUNA cifra de`,
      `  saldo/total. Di "El saldo se lo confirmo en un momento" (sin decir "el sistema")`,
      `  y marca pasar_a_humano = true.`,
    );
  }

  if (vinculo) {
    const otro = await estadoCuentaContrato(vinculo.otroId);
    if (otro) {
      const cobroOtro = await cobroHoyContrato(otro);
      const este = etiquetaCarroUi(est.empresa, est.vehiculoNumero);
      const nombreOtro = etiquetaCarroUi(otro.empresa, otro.vehiculoNumero);
      if (vinculo.rol === "prestamo") {
        lineas.push(
          ``,
          `PRÉSTAMO ABIERTO. ${este} es el carro prestado. ${nombreOtro} es el carro anterior y está en taller.`,
          `- Hay DOS deudas. No las sumes y no armes un solo total.`,
          `- DEUDA DE ESTE CARRO PRESTADO: ${m(cobro.totalCobrarHoy)}. Es el TOTAL A PAGAR HOY de arriba. Es la letra de ${este}.`,
          cobroOtro.totalCobrarHoy > 0.009
            ? `- DEUDA DEL CARRO ANTERIOR ${nombreOtro}: ${m(cobroOtro.totalCobrarHoy)}. No corre letra diaria. Eso es lo que hoy toca de sus acuerdos de pago pendientes${cobroOtro.desglose ? ` (${cobroOtro.desglose})` : ""}. Cóbralo aparte.`
            : `- DEUDA DEL CARRO ANTERIOR ${nombreOtro}: hoy $0.00 de acuerdos. No cobres letra diaria de ese carro.${cobroOtro.acuerdoSaldo > 0.009 ? ` El plan sigue con saldo ${m(cobroOtro.acuerdoSaldo)}; menciónalo solo si pregunta y no lo sumes.` : ""}`,
          `- Si pregunta cuánto debe, dile las dos cifras, cada una con su carro.`,
          `- Un pago en este chat se parte con el mismo árbol de siempre. La letra del día es la de ${este}. El acuerdo, el domingo, el recargo y las letras atrasadas siguen en ${nombreOtro}. No cambies ese orden.`,
        );
      } else {
        lineas.push(
          ``,
          `PRÉSTAMO ABIERTO. ${este} es el carro anterior, en taller. ${nombreOtro} es el carro prestado.`,
          `- Hay DOS deudas. No las sumes y no armes un solo total.`,
          `- DEUDA DE ESTE CARRO: ${m(cobro.totalCobrarHoy)}. Es el TOTAL A PAGAR HOY de arriba. No incluye letra diaria. Sí incluye los acuerdos de pago que tocan hoy.`,
          `- DEUDA DEL CARRO PRESTADO ${nombreOtro}: ${m(cobroOtro.totalCobrarHoy)}. Es la letra de ese carro. Cóbrala aparte.`,
          `- Si pregunta cuánto debe, dile las dos cifras, cada una con su carro.`,
          `- Un pago en este chat se parte con el mismo árbol de siempre. La letra del día es la de ${nombreOtro}. El acuerdo, el domingo, el recargo y las letras atrasadas siguen en ${este}. No cambies ese orden.`,
        );
      }
    }
  }

  // Mora fuerte: si debe muchas cuotas, el agente cobra con firmeza y cita la cláusula.
  const atrasadas = cuotasAtraso(est);
  if (est.estadoContrato === "activo" && atrasadas >= CUOTAS_PARA_TERMINACION) {
    lineas.push(
      ``,
      `🔴 MORA FUERTE: este cliente debe ${atrasadas} cuotas. COBRA CON FIRMEZA (sin ablandarte):`,
      `- Dile el monto exacto que debe y pídele que CONSIGNE HOY, cuanto antes, a la cuenta de su empresa.`,
      `- Recuérdale la cláusula: ${CUOTAS_PARA_TERMINACION} cuotas sin pagar permiten dar por terminado el`,
      `  contrato y RETIRAR el vehículo, además de reporte a la APC (buró) y cobro jurídico. Cítalo con`,
      `  respeto pero directo; no amenaces ni inventes otras consecuencias.`,
    );
  }

  // La letra adelantada no apaga un mantenimiento, un recargo ni un cierre.
  if (est.diasAdelantados > 0 && est.estadoContrato === "activo") {
    const hasta = est.cubiertoHasta ? ` (cubierto hasta el ${fechaConDia(est.cubiertoHasta)})` : "";
    if (cobro.totalCobrarHoy <= 0.009) {
      lineas.push(
        ``,
        `✅ CLIENTE ADELANTADO: tiene ${est.diasAdelantados} día(s) de cuota PAGADOS POR ADELANTADO${hasta}.`,
        `HOY NO tiene que pagar; su cuota de hoy ya está cubierta. Si pregunta cuánto debe o si paga`,
        `hoy, felicítalo y dile que ya está al día y tiene cubiertos los próximos ${est.diasAdelantados} día(s)${hasta}. No le cobres de más.`,
      );
    } else {
      lineas.push(
        ``,
        `LETRA ADELANTADA: tiene ${est.diasAdelantados} día(s) de letra pagados por adelantado${hasta}.`,
        `Ese adelanto es de la letra. No paga el TOTAL A PAGAR HOY (${m(cobro.totalCobrarHoy)}). Ese total se cobra entero, en su concepto.`,
      );
    }
  }

  // Cumpleaños libre (cláusula del contrato). El motor ya lo aplicó en las cifras;
  // aquí solo se le dice al agente qué responder. No aplica en contratos cerrados.
  if (est.estadoContrato !== "activo") {
    // contrato cerrado: sin beneficio de cumpleaños (no hay cuota que perdonar).
  } else if (est.esCumpleanos && est.cumpleLibreAplica) {
    lineas.push(
      ``,
      `🎂 HOY ES EL CUMPLEAÑOS de este cliente y CUMPLE las condiciones (al día + 1 mes): hoy su`,
      `cuota es LIBRE ($0), ya está aplicado. Felicítalo y confírmale que hoy NO paga cuota. (Si`,
      `tiene saldo anterior, ese sigue; lo libre es solo la cuota de hoy.)`,
    );
  } else if (est.esCumpleanos && !est.cumpleLibreAplica) {
    lineas.push(
      ``,
      `🎂 Hoy es el cumpleaños de este cliente, PERO el beneficio de cumpleaños libre NO aplica`,
      `porque ${est.cumpleMotivo ?? "no cumple las condiciones"}. Felicítalo, pero explícale con tacto`,
      `que para el día libre debe estar al día y con al menos 1 mes; hoy sí corre la cuota normal.`,
    );
  } else if (est.fechaNacimiento) {
    lineas.push(
      ``,
      `Cumpleaños registrado de este cliente: ${est.fechaNacimiento}. Si dice que "hoy" es su`,
      `cumpleaños y NO coincide con esa fecha, dile con amabilidad que según el registro su`,
      `cumpleaños es otro día (no inventes la fecha, usa la registrada).`,
    );
  } else {
    lineas.push(
      ``,
      `No tenemos registrada la fecha de cumpleaños de este cliente. Si reclama el beneficio de`,
      `cumpleaños libre, reconoce que existe (al día + 1 mes de permanencia) y pásalo a una persona`,
      `para verificar la fecha (pasar_a_humano = true). No lo apliques tú.`,
    );
  }

  // Cargos aparte de la cuota diaria (reparaciones, multas, afiliación…): itemizados
  // para que el agente pueda EXPLICAR y DEFENDER cada cobro cuando el cliente lo discute.
  if (est.devengadoHasta != null) {
    const extras = await cargosExtraDelContrato(contratoId);
    if (extras.length > 0) {
      lineas.push(
        ``,
        `CARGOS EN LA CUENTA aparte de las cuotas diarias (para cuando pregunte "¿por qué debo tanto?" o discuta un cobro):`,
        ...extras.map((x) => `- ${m(x.monto)} · ${x.concepto} · ${fechaConDia(x.fecha)}`),
        `Esos cargos NO se suman al TOTAL de arriba. Sirven para explicar si preguntan.`,
        `Si el concepto es abono inicial, es la caja del abono, no la letra. El monto de hoy y el saldo ya vienen en el desglose. No lo sumes otra vez ni lo llames cuenta.`,
        `Si el cliente pregunta qué compone su saldo, explícaselo con este detalle. No lo enumeres si no lo pide.`,
      );
    }

    lineas.push(
      ``,
      `REGLA DE COBRO DIARIO (OBLIGATORIA — “cuánto debo HOY” / extracto):`,
      `- La cifra oficial es TOTAL A PAGAR HOY de arriba (${m(cobro.totalCobrarHoy)}) y su desglose. No inventes otra.`,
      esDomingo(hoyPanama())
        ? letraEnDomingo
          ? `- HOY ES DOMINGO Y ESTE CONTRATO SÍ CORRE LA LETRA DIARIA (${m(est.letra)}). No tiene cuota de domingo. El TOTAL incluye esa letra, la letra atrasada y el acuerdo que toque. No la llames tajada ni cuota de domingo.`
          : pausaAbono
            ? `- HOY ES DOMINGO Y EL PAQUETE DE DOMINGOS ESTÁ APLAZADO POR EL ABONO INICIAL. No se abre letra nueva ni tajada. El TOTAL es la letra atrasada y el abono inicial si el desglose lo trae. No lo llames acuerdo de pago.`
            : cobro.domingoPausado
            ? `- HOY ES DOMINGO Y EL DOMINGO ESTÁ PAUSADO. No se abre letra nueva. El TOTAL es el acuerdo que cobra el domingo y la letra atrasada. La tajada del contrato es $0. La cuota diaria del acuerdo (lunes a sábado) no entra.`
            : `- HOY ES DOMINGO. No se abre letra nueva. El TOTAL solo puede traer tajada del domingo, letra atrasada, acuerdo atrasado o acuerdo de domingo. La cuota diaria del acuerdo no entra. Tener saldo de acuerdo no basta.`
        : `- Lun–sáb se cobra: letra del día + saldo anterior de letra + recargo/cierre si aplica, más el abono inicial del día si el desglose lo trae, más un solo concepto. Si el acuerdo tiene saldo, ese es el concepto hasta que quede en cero. El saldo del abono entre paréntesis no se suma.`,
      esDomingo(hoyPanama())
        ? letraEnDomingo
          ? `- ÁRBOL DE UN PAGO hoy: igual que entre semana. La letra de hoy entra. No hay tajada de domingo.`
          : pausaAbono
            ? `- ÁRBOL DE UN PAGO hoy: 1) la letra atrasada. 2) el abono inicial. La tajada no se debita. El excedente baja el saldo del abono y luego la letra siguiente. No llena el balde de domingo.`
            : cobro.domingoPausado
            ? `- ÁRBOL DE UN PAGO hoy: 1) el acuerdo que cobra el domingo, antes que la letra atrasada. Si hay varios, el que todavía tiene saldo. 2) la letra atrasada. La tajada no se debita. El excedente baja el saldo del acuerdo y luego la letra siguiente. No llena el balde de domingo.`
            : `- ÁRBOL DE UN PAGO hoy: primero la tajada de domingo, antes que la letra atrasada y que otro concepto. Después recargo, acuerdo que toque hoy, Recargo Cierre semana si está cargado, y luego la letra atrasada. El excedente va a la letra siguiente, salvo acuerdo (baja el saldo del plan), salvo atraso (ya va en la letra atrasada) o salvo que el cliente pida adelantar el próximo domingo (baja el balde, solo hasta lo que queda). No armes un concepto nuevo.`
        : `- ÁRBOL DE UN PAGO (estricto, por carro): 1) tajada del domingo pasado, si sigue sin pagar. Una sola, no el balde. Si ya se pagó, el resto es el próximo domingo y no entra  2) recargo por no pago  3) compromiso de pago del día. Si el acuerdo tiene saldo, ESE es el concepto hasta que quede en cero: mantenimiento y lo demás se listan pendientes y no entran al total  4) Recargo Cierre semana, si está cargado: no es atraso ni letra ni domingo  5) letras atrasadas  6) letra de hoy  7) abono inicial del día, si el desglose lo trae: es el monto de esa línea, no el saldo entre paréntesis. No es acuerdo de pago  8) si sobra y NO es sábado: días siguientes, acuerdo de ese día, luego la letra, luego el abono. El próximo domingo no se llena solo.`,
      `- Si el cliente NOMBRA otro destino para el excedente, no lo confirmes como aplicado. El pago ya quedó partido por el árbol. Marca pasar_a_humano con motivo "Reasignar pago" para que el equipo lo mueva.`,
      esSabado(hoyPanama())
        ? `- HOY ES SÁBADO: si el pago es mayor que la letra diaria (${m(est.letra)}), PREGUNTA a dónde va el excedente antes de asignarlo. Lo habitual es el domingo por adelantado, o la letra del lunes. Si no contesta, queda sin concepto.`
        : `- Sábado: si ese día el pago supera la letra diaria, se pregunta el destino del excedente (domingo adelantado o letra siguiente). No se asume.`,
      `- Si tiene plan de acuerdo con saldo pero la cuota de hoy YA está pagada: dilo (saldo del plan), NO lo sumes otra vez.`,
      esDomingo(hoyPanama())
        ? pausaAbono
          ? `- El paquete de domingos está aplazado por el abono inicial. Es $0 y no entra al TOTAL.`
          : cobro.domingoPausado
          ? `- El desglose dice "domingo pausado". Eso es aviso, es $0 y no entra al TOTAL.`
          : `- La tajada YA está en el TOTAL si el desglose trae una línea con $ de domingo. El resto del balde es aviso. No lo sumes encima.`
        : `- Lun–sáb el domingo no entra al total, salvo que el desglose lo traiga con $ como el concepto del día.`,
      esDomingo(hoyPanama())
        ? `- Puedes listar lo demás si preguntan. El TOTAL del domingo no se rearma.`
        : `- Puedes LISTAR todo lo que debe (para claridad), pero el TOTAL solo incluye letra/recargo/cierre, el abono inicial del día si el desglose lo trae, y ese un ítem.`,
      `- NO sumes mantenimiento + acuerdos + domingo el mismo día en el total de hoy.`,
      `- Un saldo a favor de letra adelantada no paga el mantenimiento, el recargo ni el cierre. Esos cargos se cobran enteros, en su concepto. El adelanto sigue siendo letra.`,
      `- NUNCA inventes una línea “abono” con lo pagado hoy: eso ya está descontado.`,
      esDomingo(hoyPanama())
        ? cobro.domingoPausado
          ? `- PAGO MAYOR AL TOTAL: si paga más de ${m(cobro.totalCobrarHoy)}, no preguntes el destino. El excedente baja el acuerdo y después la letra siguiente. No lo pongas en el domingo pausado.`
          : `- PAGO MAYOR AL TOTAL: si paga más de ${m(cobro.totalCobrarHoy)}, no preguntes el destino. El excedente va a la letra siguiente, salvo acuerdo o letra atrasada. Si pide adelantar el próximo domingo, confírmalo y marca pasar_a_humano con motivo "Excedente a domingo".`
        : esSabado(hoyPanama())
          ? `- PAGO MAYOR AL TOTAL: si paga más de ${m(cobro.totalCobrarHoy)}, PREGUNTA a dónde va el excedente. No lo pongas en la letra del lunes ni en el domingo. Si contesta, marca pasar_a_humano con motivo "Reasignar pago". Si no contesta, queda sin concepto.`
          : `- PAGO MAYOR AL TOTAL: si paga más de ${m(cobro.totalCobrarHoy)}, no preguntes el destino. El excedente va a los días siguientes: acuerdo de ese día, luego la letra, luego el abono. Si pide otro destino, no lo confirmes: marca pasar_a_humano con motivo "Reasignar pago".`,
      cobro.acuerdoSaldo > 0.009 || (est.domingoSaldo ?? 0) > 0.009
        ? `- Si pide mover el excedente, el equipo puede pasarlo a:${cobro.acuerdoSaldo > 0.009 ? ` acuerdo (saldo ${m(cobro.acuerdoSaldo)})` : ""}${(est.domingoSaldo ?? 0) > 0.009 ? ` domingo (${m(est.domingoSaldo)})` : ""}. Tú no lo muevas: marca pasar_a_humano con motivo "Reasignar pago".`
        : `- NO tiene acuerdo ni domingo ni otro concepto: entre semana el excedente es la letra del día siguiente. No le ofrezcas otro destino.`,
      `- Si nombra un destino que no está en esa lista, no lo aceptes. El pago sigue el árbol hasta que el equipo lo revise.`,
      esDomingo(hoyPanama())
        ? `- Si no pide el próximo domingo, no dejes el excedente sin concepto: va a la letra siguiente, o al acuerdo si tiene saldo.`
        : esSabado(hoyPanama())
          ? `- Si no dice el destino, el excedente del sábado queda sin concepto y solo lo asigna el equipo.`
          : `- Entre semana el excedente no queda sin concepto: el árbol ya lo pasó al día siguiente.`,
      `- Clientes nuevos: pueden deber panapass/domingos de entrada y abono inicial; respeta las cifras del sistema.`,
    );
  }

  // Cuántas CUOTAS (número, no dinero) ha pagado — cuando pregunta "¿cuántas cuotas llevo?".
  if (est.devengadoHasta != null && est.letra > 0) {
    const [pg, ext, ct] = await Promise.all([
      sb.from("pagos").select("monto").eq("contrato_id", contratoId).in("estado_conciliacion", ["conciliado", "manual"]),
      sb.from("cargos").select("monto, tipo, concepto").eq("contrato_id", contratoId).not("tipo", "in", "(renta,cuenta_diaria)"),
      sb.from("contratos").select("num_cuotas_total").eq("id", contratoId).maybeSingle(),
    ]);
    const pagadoTotal = ((pg.data ?? []) as { monto: number }[]).reduce((s, p) => s + Number(p.monto || 0), 0);
    const extrasTotal = ((ext.data ?? []) as { monto: number; tipo: string; concepto: string | null }[])
      .filter((x) => x.tipo !== "acuerdo" || /abono\s*inicial/i.test(x.concepto ?? ""))
      .reduce((s, x) => s + Number(x.monto || 0), 0);
    const rentaAbonada = Math.max(pagadoTotal - extrasTotal, 0);
    const cuotasPagadas = Math.round(rentaAbonada / est.letra);
    const numTotal = (ct.data as { num_cuotas_total: number | null } | null)?.num_cuotas_total ?? null;
    lineas.push(
      ``,
      `CUOTAS PAGADAS (si pregunta "¿cuántas cuotas he pagado?" o "¿cuántas llevo?" — responde el NÚMERO de cuotas, no solo el dinero):`,
      `- Ha pagado el equivalente a aproximadamente ${cuotasPagadas} cuotas de ${m(est.letra)} (total abonado a renta: ${m(rentaAbonada)}).`,
      numTotal
        ? `- El contrato es de ${numTotal} cuotas en total; le faltarían alrededor de ${Math.max(numTotal - cuotasPagadas, 0)}.`
        : `- No tengo el total de cuotas del contrato; no lo inventes.`,
      `- Es un APROXIMADO (dilo como "aproximadamente"): el dinero de multas/reparaciones no cuenta como cuota.`,
    );
  }

  if (pagos.length > 0) {
    const ayer = sumarDias(hoy, -1);
    const antier = sumarDias(hoy, -2);
    lineas.push(``, `PAGOS RECIENTES DE ESTE CONTRATO (ayer y antier cuentan; no los niegues si el cliente los nombra):`);
    for (const p of pagos) {
      const dia = fechaContable(p.pagado_at);
      const hora = horaPanama(new Date(p.pagado_at));
      const marca = dia === hoy ? "HOY" : dia === ayer ? "AYER" : dia === antier ? "ANTIER" : "";
      const extra = p.asignaciones.length
        ? ` · ${textoComoSeAplico({ asignaciones: p.asignaciones, sobrante: 0, totalAplicado: p.asignaciones.reduce((s, a) => s + a.aplicado, 0) }, m)}`
        : "";
      lineas.push(
        `- ${marca ? `${marca} · ` : ""}${dia} ${hora}: ${m(p.monto)} · ${etiquetaPago(p.estado)}${p.origen ? ` (${p.origen})` : ""}${extra}`,
      );
    }
  }

  lineas.push(
    ``,
    `CÓMO PUEDE PAGAR ESTE CLIENTE (dale la opción que necesite):`,
    `- Su carro es de la empresa ${est.empresaNombre ?? est.empresa ?? "—"}. Para TRANSFERIR, la cuenta de SU empresa es:`,
    `  ${cuentaTexto}.`,
    `  Debe poner el número de carro (${est.vehiculoNumero}) en el comentario y enviar el comprobante por aquí.`,
    `  IMPORTANTE: dale SOLO la cuenta de su empresa; jamás la de otra empresa.`,
    pagoEnOficinaTexto(),
    ``,
    `CÓMO SE APLICA UN ABONO (árbol fijo; tú no lo reasignas):`,
    `- Tajada del domingo pasado si sigue abierta, recargo, acuerdo del plan de adelante, Recargo Cierre semana, letras atrasadas, letra de hoy que siga abierta. Si sobra: día siguiente, acuerdo de ese día y luego la letra.`,
    `- La recogida y los planes de atrás NO entran mientras el de adelante tenga saldo.`,
    `- Si el CONTEXTO dice cómo se partió un pago, repítelo tal cual. No armes otro reparto.`,
    `- Si el cliente pide otro destino, no lo cambies. Marca pasar_a_humano = true para que el equipo lo reasigne.`,
    `- Salida al interior: si pregunta la tarifa, dile el monto y marca pasar_a_humano. El pago lo asigna el equipo a mano. Preguntar no lo crea. No cubre la cuota del día.`,
    ``,
    textoTarifasInterior(),
  );

  const salidas = await salidasDelContrato(contratoId, 8);
  if (salidas.length > 0) {
    lineas.push(``, `SALIDAS AL INTERIOR DE ESTE CARRO (para decirle si ya pagó / si tiene aval):`);
    for (const s of salidas) {
      const st =
        s.estado === "autorizada"
          ? "AVAL DADO — puede salir"
          : s.estado === "rechazada"
            ? "rechazada"
            : "pago recibido, AVAL PENDIENTE del equipo";
      lineas.push(`- ${s.fecha} · ${s.destino} · ${m(Number(s.monto))} · ${st}`);
    }
  }

  return lineas.join("\n");
}

/** ¿La ventana de 24h está abierta? (el cliente escribió en las últimas 24h). */
export function ventanaAbierta(ultimoEntranteAt: string | null | undefined): boolean {
  if (!ultimoEntranteAt) return false;
  return Date.now() - new Date(ultimoEntranteAt).getTime() < 24 * 60 * 60 * 1000;
}

/**
 * ¿Llegó una imagen (comprobante) entrante en esta conversación en los últimos
 * `ventanaMs`? Sirve para coalescer "foto + caption": si el cliente manda una
 * foto y un textito casi al tiempo, no se responde dos veces.
 */
export async function hayImagenEntranteReciente(conversacionId: string, ventanaMs: number): Promise<boolean> {
  const sb = createServerSupabase();
  const desde = new Date(Date.now() - ventanaMs).toISOString();
  const { data } = await sb
    .from("mensajes")
    .select("id")
    .eq("conversacion_id", conversacionId)
    .eq("direccion", "in")
    .eq("tipo", "image")
    .gte("created_at", desde)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

/**
 * ¿Entró otro mensaje del cliente después de este? La ráfaga (hola + foto +
 * "ya pagué") se contesta una sola vez: los anteriores se callan.
 */
export async function llegoEntranteDespues(
  conversacionId: string,
  mensajeId: string,
): Promise<boolean> {
  const sb = createServerSupabase();
  const { data: yo } = await sb
    .from("mensajes")
    .select("created_at")
    .eq("id", mensajeId)
    .maybeSingle();
  const creado = (yo as { created_at?: string } | null)?.created_at;
  if (!creado) return false;
  const { data } = await sb
    .from("mensajes")
    .select("id")
    .eq("conversacion_id", conversacionId)
    .eq("direccion", "in")
    .gt("created_at", creado)
    .neq("id", mensajeId)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

/** ¿Llegó otra foto después de esta? Esa es la que contesta. */
export async function llegoImagenDespues(
  conversacionId: string,
  mensajeId: string,
): Promise<boolean> {
  const sb = createServerSupabase();
  const { data: yo } = await sb
    .from("mensajes")
    .select("created_at")
    .eq("id", mensajeId)
    .maybeSingle();
  const creado = (yo as { created_at?: string } | null)?.created_at;
  if (!creado) return false;
  const { data } = await sb
    .from("mensajes")
    .select("id")
    .eq("conversacion_id", conversacionId)
    .eq("direccion", "in")
    .eq("tipo", "image")
    .gt("created_at", creado)
    .neq("id", mensajeId)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

/**
 * Arranca el reloj de espera si no estaba corriendo. No lo reinicia: lo que
 * importa es desde CUÁNDO espera el cliente, no la última vez que se escaló.
 */
async function arrancarEspera(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("conversaciones")
    .update({ escalada_at: new Date().toISOString() })
    .eq("id", conversacionId)
    .is("escalada_at", null);
}

/** El equipo toma el chat: el agente deja de responder en esta conversación. */
export async function tomarChat(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("conversaciones")
    .update({ modo: "humano", necesita_humano: false, escalada_at: null, no_leidos: 0 })
    .eq("id", conversacionId);
}

/** El equipo devuelve el chat al agente. */
export async function devolverAlAgente(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("conversaciones")
    .update({ modo: "agente", necesita_humano: false, motivo_escalada: null, escalada_at: null })
    .eq("id", conversacionId);
}

/**
 * El agente pidió ayuda humana, PERO sigue respondiendo hasta que alguien
 * pulse “Tomar chat”. Solo marca la campana; no cambia `modo`.
 */
export async function marcarEscalada(conversacionId: string, motivo: string | null): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("conversaciones")
    .update({ necesita_humano: true, motivo_escalada: motivo })
    .eq("id", conversacionId);
  await arrancarEspera(conversacionId);
}

/** Marca que hay un mensaje nuevo del cliente esperando a la persona que lleva el chat. */
export async function marcarNecesitaHumano(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  await sb.from("conversaciones").update({ necesita_humano: true }).eq("id", conversacionId);
  await arrancarEspera(conversacionId);
}

/**
 * El agente le prometió al cliente que alguien le escribe (por una falla o
 * por un caso que no puede resolver). Sin esto la promesa no le llega a nadie.
 */
export async function marcarPendienteDeRespuesta(
  conversacionId: string,
  motivo: string,
): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("conversaciones")
    .update({ necesita_humano: true, motivo_escalada: motivo })
    .eq("id", conversacionId);
  await arrancarEspera(conversacionId);
}

/** Conversaciones esperando a una persona desde hace más de `minutos`. */
export async function conversacionesEnEspera(minutos: number): Promise<number> {
  const sb = createServerSupabase();
  const limite = new Date(Date.now() - minutos * 60 * 1000).toISOString();
  const { count } = await sb
    .from("conversaciones")
    .select("*", { count: "exact", head: true })
    .eq("necesita_humano", true)
    .lt("escalada_at", limite);
  return count ?? 0;
}

/**
 * Reclama un mensaje entrante como "en proceso" usando el UNIQUE de
 * wa_message_id como candado. Si Meta reintenta el webhook, el segundo intento
 * choca con el unique y devuelve null. Una foto que no terminó de guardarse
 * o de leerse se retoma con `idImagenPorRetomar` (no se duplica el pago).
 * Devuelve el id del mensaje si lo reclamó, o null si ya existía.
 */
export async function reclamarMensajeEntrante(opts: {
  conversacionId: string;
  waMessageId?: string | null;
  tipo: "text" | "image" | "audio";
  texto: string;
}): Promise<string | null> {
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("mensajes")
    .insert({
      conversacion_id: opts.conversacionId,
      direccion: "in",
      tipo: opts.tipo,
      texto: opts.texto,
      wa_message_id: opts.waMessageId ?? null,
    })
    .select("id")
    .single();
  if (error) return null; // violación de unique (wa_message_id) → duplicado

  const ahora = new Date().toISOString();
  // no_leidos: se incrementa en SQL para evitar condiciones de carrera.
  const { data: conv } = await sb
    .from("conversaciones")
    .select("no_leidos")
    .eq("id", opts.conversacionId)
    .maybeSingle();
  const noLeidos = Number((conv as { no_leidos?: number } | null)?.no_leidos ?? 0) + 1;
  await sb
    .from("conversaciones")
    .update({
      ultimo_mensaje_at: ahora,
      ultimo_entrante_at: ahora, // el cliente escribió → abre/renueva la ventana de 24h
      ultimo_texto: opts.texto.slice(0, 140),
      no_leidos: noLeidos,
    })
    .eq("id", opts.conversacionId);
  return data.id as string;
}

/** La lectura de una foto ya cerró (con pago o sin él). No se vuelve a leer. */
export const LECTURA_LISTA = "sistema:lista";
/** Otra ejecución sigue leyendo esta foto. El número es Date.now() de cuando tomó el turno. */
const LECTURA_PREFIJO = "sistema:lectura:";
/** Más que el tope del webhook, para no leer dos veces la misma foto. */
const LECTURA_VIVA_MS = 150_000;

/**
 * ¿Esta foto ya se leyó, la está leyendo otra ejecución, o hay que tomarla?
 * Puro: el candado de verdad está en `tomarLecturaImagen`.
 */
export function estadoLecturaImagen(
  row: { pagoId: string | null; enviadoPor: string | null },
  ahora: number,
): "lista" | "ocupada" | "tomar" {
  if (row.pagoId) return "lista";
  if (row.enviadoPor === LECTURA_LISTA) return "lista";
  const marca = row.enviadoPor ?? "";
  if (marca.startsWith(LECTURA_PREFIJO)) {
    const desde = Number(marca.slice(LECTURA_PREFIJO.length));
    if (Number.isFinite(desde) && ahora - desde < LECTURA_VIVA_MS) return "ocupada";
  }
  return "tomar";
}

/**
 * Foto ya reclamada que todavía no tiene pago ni lectura cerrada.
 * El reintento de Meta trae otra vez el id del archivo y puede seguir.
 */
export async function idImagenPorRetomar(waMessageId: string): Promise<string | null> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("mensajes")
    .select("id, tipo, pago_id, enviado_por")
    .eq("wa_message_id", waMessageId)
    .maybeSingle();
  const row = data as { id: string; tipo: string; pago_id: string | null; enviado_por: string | null } | null;
  if (!row || row.tipo !== "image") return null;
  if (estadoLecturaImagen({ pagoId: row.pago_id, enviadoPor: row.enviado_por }, Date.now()) === "lista") {
    return null;
  }
  return row.id;
}

/** Path ya subido de esta foto, si la ejecución anterior alcanzó a guardarla. */
export async function mediaDeMensaje(mensajeId: string): Promise<string | null> {
  const sb = createServerSupabase();
  const { data } = await sb.from("mensajes").select("media_url").eq("id", mensajeId).maybeSingle();
  return (data as { media_url: string | null } | null)?.media_url ?? null;
}

/** Baja del bucket la foto que ya quedó guardada. */
export async function bajarArchivoComprobante(path: string): Promise<Buffer | null> {
  const sb = createServerSupabase();
  const { data, error } = await sb.storage.from(BUCKET).download(path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}

/**
 * Un solo lector por foto. `ocupada` = otra ejecución sigue viva: el webhook
 * responde 503 para que Meta vuelva a intentar. `lista` = ya no hay nada que hacer.
 */
export async function tomarLecturaImagen(mensajeId: string): Promise<"tomar" | "lista" | "ocupada"> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("mensajes")
    .select("pago_id, enviado_por")
    .eq("id", mensajeId)
    .maybeSingle();
  const row = data as { pago_id: string | null; enviado_por: string | null } | null;
  if (!row) return "ocupada";
  const estado = estadoLecturaImagen({ pagoId: row.pago_id, enviadoPor: row.enviado_por }, Date.now());
  if (estado !== "tomar") return estado;
  const marca = `${LECTURA_PREFIJO}${Date.now()}`;
  let q = sb.from("mensajes").update({ enviado_por: marca }).eq("id", mensajeId).select("id");
  q = row.enviado_por == null ? q.is("enviado_por", null) : q.eq("enviado_por", row.enviado_por);
  const { data: upd } = await q;
  return upd && upd.length > 0 ? "tomar" : "ocupada";
}

/**
 * La lectura se cayó antes de crear el pago. Suelta el candado para que el
 * reintento de Meta vuelva a leer la misma foto. No toca una lectura ya cerrada.
 */
export async function soltarLecturaImagen(mensajeId: string): Promise<void> {
  const sb = createServerSupabase();
  await sb
    .from("mensajes")
    .update({ enviado_por: null })
    .eq("id", mensajeId)
    .is("pago_id", null)
    .like("enviado_por", `${LECTURA_PREFIJO}%`);
}

/** La foto ya se leyó. Con pago, queda enlazada; sin pago, no se vuelve a crear. */
export async function cerrarLecturaImagen(mensajeId: string, pagoId: string | null): Promise<void> {
  const sb = createServerSupabase();
  const upd: Record<string, unknown> = { enviado_por: LECTURA_LISTA };
  if (pagoId) upd.pago_id = pagoId;
  await sb.from("mensajes").update(upd).eq("id", mensajeId);
}

/** El equipo abrió el chat: limpia el contador de no leídos. */
export async function marcarLeida(conversacionId: string): Promise<void> {
  const sb = createServerSupabase();
  await sb.from("conversaciones").update({ no_leidos: 0 }).eq("id", conversacionId);
}

/** Completa un mensaje ya reclamado (imagen del comprobante, audio o transcripción). */
export async function completarMensaje(
  mensajeId: string,
  patch: {
    mediaUrl?: string | null;
    pagoId?: string | null;
    texto?: string;
    tipo?: "text" | "image" | "audio" | "system";
  },
): Promise<void> {
  const sb = createServerSupabase();
  const upd: Record<string, unknown> = {};
  if (patch.mediaUrl !== undefined) upd.media_url = patch.mediaUrl;
  if (patch.pagoId !== undefined) upd.pago_id = patch.pagoId;
  if (patch.texto !== undefined) upd.texto = patch.texto;
  if (patch.tipo !== undefined) upd.tipo = patch.tipo;
  if (Object.keys(upd).length === 0) return;
  await sb.from("mensajes").update(upd).eq("id", mensajeId);

  if (patch.texto) {
    const { data: row } = await sb.from("mensajes").select("conversacion_id").eq("id", mensajeId).maybeSingle();
    if (row?.conversacion_id) {
      await sb
        .from("conversaciones")
        .update({ ultimo_texto: patch.texto.slice(0, 140) })
        .eq("id", row.conversacion_id);
    }
  }
}

/** Registra un mensaje y actualiza el resumen de la conversación. */
export async function registrarMensaje(opts: {
  conversacionId: string;
  direccion: "in" | "out";
  tipo?: "text" | "image" | "system" | "audio";
  texto?: string | null;
  mediaUrl?: string | null;
  waMessageId?: string | null;
  pagoId?: string | null;
  enviadoPor?: string | null;
}): Promise<{ nuevo: boolean }> {
  const sb = createServerSupabase();

  // Idempotencia: si ya registramos este wa_message_id, no repetir.
  if (opts.waMessageId) {
    const { data: dup } = await sb
      .from("mensajes")
      .select("id")
      .eq("wa_message_id", opts.waMessageId)
      .maybeSingle();
    if (dup) return { nuevo: false };
  }

  await sb.from("mensajes").insert({
    conversacion_id: opts.conversacionId,
    direccion: opts.direccion,
    tipo: opts.tipo ?? "text",
    texto: opts.texto ?? null,
    media_url: opts.mediaUrl ?? null,
    wa_message_id: opts.waMessageId ?? null,
    pago_id: opts.pagoId ?? null,
    enviado_por: opts.enviadoPor ?? null,
  });

  const resumen =
    opts.texto ??
    (opts.tipo === "image" ? "📷 Comprobante" : opts.tipo === "audio" ? "🎤 Nota de voz" : "Mensaje");
  await sb
    .from("conversaciones")
    .update({
      ultimo_mensaje_at: new Date().toISOString(),
      ultimo_texto: resumen.slice(0, 140),
    })
    .eq("id", opts.conversacionId);

  return { nuevo: true };
}

/**
 * Copia al hilo de /cartera/conversaciones un WhatsApp que ya salió.
 * El fallo de esta copia no debe tumbar el envío: el mensaje ya está en Meta.
 */
export async function espejarEnChat(waNumero: string, texto: string, enviadoPor = "sistema"): Promise<void> {
  try {
    const conv = await obtenerConversacion(waNumero);
    await registrarMensaje({
      conversacionId: conv.id,
      direccion: "out",
      tipo: "text",
      texto,
      enviadoPor,
    });
  } catch (err) {
    console.error("[chat] no pude guardar el mensaje enviado:", err instanceof Error ? err.message : err);
  }
}

/** Últimos mensajes de la conversación (para darle memoria al agente). */
export async function historialReciente(
  conversacionId: string,
  limite = 10,
): Promise<{ direccion: "in" | "out"; texto: string }[]> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("mensajes")
    .select("direccion, texto, tipo")
    .eq("conversacion_id", conversacionId)
    .neq("tipo", "system")
    .order("created_at", { ascending: false })
    .limit(limite);
  const filas = ((data ?? []) as { direccion: "in" | "out"; texto: string | null; tipo: string }[])
    .filter((m) => m.tipo !== "system" && m.texto)
    .reverse();
  return filas.map((m) => ({ direccion: m.direccion, texto: m.texto as string }));
}

/**
 * Notas internas del sistema (ej. "Pago en oficina registrado: $30").
 * NO son turnos de la conversación —nadie las dijo— así que van al CONTEXTO,
 * no al historial. Antes se filtraban y se perdían: el agente no se enteraba
 * de que el cliente había pagado en la oficina.
 */
export async function notasRecientes(conversacionId: string, limite = 5): Promise<string[]> {
  const sb = createServerSupabase();
  const { data } = await sb
    .from("mensajes")
    .select("texto, created_at")
    .eq("conversacion_id", conversacionId)
    .eq("tipo", "system")
    .order("created_at", { ascending: false })
    .limit(limite + 20);
  return ((data ?? []) as { texto: string | null }[])
    .map((m) => m.texto)
    .filter((t): t is string => Boolean(t) && !DIAGNOSTICO.some((p) => t!.startsWith(p)))
    .slice(0, limite)
    .reverse();
}

/**
 * Notas que son diagnóstico para el equipo, NO contexto para el agente.
 * La del guard es crítica: lleva dentro el texto que se bloqueó, así que
 * reinyectarla convertiría la cifra inventada en una cifra "permitida" en el
 * turno siguiente — el guard se estaría autorizando a sí mismo.
 */
const DIAGNOSTICO = ["⚠️ ENVÍO FALLÓ", "🛡️ Respuesta bloqueada", NOTA_FALLA_AGENTE];

/** Chats recientes que siguen pendientes por una falla técnica del agente. */
export async function fallasRecientesAgente(): Promise<number> {
  const sb = createServerSupabase();
  const desde = new Date(Date.now() - HORAS_FALLAS_AGENTE * 60 * 60 * 1000).toISOString();
  const { data } = await sb
    .from("conversaciones")
    .select("id")
    .eq("necesita_humano", true)
    .eq("motivo_escalada", MOTIVO_FALLA_AGENTE)
    .gte("ultimo_mensaje_at", desde)
    .limit(100);
  const ids = ((data ?? []) as { id: string }[]).map((c) => c.id);
  if (!ids.length) return 0;
  const { data: fallas } = await sb
    .from("mensajes")
    .select("conversacion_id")
    .in("conversacion_id", ids)
    .gte("created_at", desde)
    .eq("direccion", "out")
    .eq("texto", MENSAJE_FALLA_AGENTE);
  return new Set(((fallas ?? []) as { conversacion_id: string }[]).map((m) => m.conversacion_id)).size;
}

/** Sube la imagen del comprobante al bucket privado. Devuelve el path. */
export async function subirComprobante(bytes: Buffer, mime: string): Promise<string> {
  const sb = createServerSupabase();
  const ext = mime.includes("png") ? "png" : "jpg";
  const path = `${new Date().getFullYear()}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, bytes, {
    contentType: mime,
    upsert: false,
  });
  if (error) throw error;
  return path;
}

/** Nota de voz del cliente (OGG/Opus de WhatsApp) para escucharla en el inbox. */
export async function subirAudioChat(
  conversacionId: string,
  bytes: Buffer,
  mime: string,
): Promise<string> {
  const sb = createServerSupabase();
  const raw = (mime ?? "audio/ogg").toLowerCase();
  const contentType =
    raw.includes("mpeg") || raw.includes("mp3") ? "audio/mpeg"
    : raw.includes("mp4") || raw.includes("m4a") || raw.includes("aac") ? "audio/mp4"
    : raw.includes("wav") ? "audio/wav"
    : raw.includes("webm") ? "audio/webm"
    : "audio/ogg";
  const ext =
    contentType.includes("mpeg") ? "mp3"
    : contentType.includes("mp4") ? "m4a"
    : contentType.includes("wav") ? "wav"
    : contentType.includes("webm") ? "webm"
    : "ogg";
  const path = `chat-audio/${conversacionId}/${Date.now()}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, bytes, {
    contentType,
    upsert: false,
  });
  if (error) throw error;
  return path;
}

type ResolucionCarro = {
  vehiculoId: string | null;
  contratoId: string | null;
  clienteId: string | null;
  etiqueta: string | null;
  estado: "ok" | "sin_contrato" | "ambiguo" | "sin_carro";
};

/**
 * Si el cliente responde solo el # de carro tras "¿de qué carro?", anota ese
 * carro en el último comprobante pendiente sin contrato (sigue en revisión).
 * Devuelve el número anotado, o null si no aplica.
 */
export async function anexarCarroAComprobantePendiente(
  conversacion: Conversacion,
  texto: string,
): Promise<string | null> {
  const t = (texto ?? "").trim();
  if (!t || t.length > 24) return null;
  // "G45", "carro 144", "144", "GD G32"…
  if (!/^(carro\s*)?[a-z]{0,3}\s*\d{1,4}$/i.test(t.replace(/\s+/g, " ").trim())) return null;

  const hist = await historialReciente(conversacion.id, 8);
  const ultimoOut = [...hist].reverse().find((m) => m.direccion === "out");
  if (!ultimoOut || !/de qu[eé] carro/i.test(ultimoOut.texto)) return null;

  const r = await resolverContratoPorCarro(t);
  if (r.estado === "sin_carro") return null;
  const numero =
    r.etiqueta?.replace(/^carro\s+/i, "") ??
    t.replace(/^carro\s+/i, "").trim().toUpperCase();

  const sb = createServerSupabase();
  // Pagos pendientes recientes de este chat (misma ventana ~2h) sin contrato.
  const desde = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const { data: pagos } = await sb
    .from("pagos")
    .select("id, notas, numero_carro")
    .eq("estado_conciliacion", "pendiente")
    .is("contrato_id", null)
    .eq("origen", "comprobante")
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(5);

  const propio = (pagos ?? []).find((p) =>
    String((p as { notas?: string }).notas ?? "").includes(conversacion.wa_numero),
  ) ?? (pagos ?? [])[0];
  if (!propio) return null;

  const notasPrev = String((propio as { notas?: string }).notas ?? "");
  const { error } = await sb
    .from("pagos")
    .update({
      numero_carro: numero,
      notas: `${notasPrev} · Cliente indicó carro ${numero}.`.trim(),
    })
    .eq("id", (propio as { id: string }).id);
  if (error) return null;

  await marcarAmbiguo(
    conversacion.id,
    `Comprobante pendiente: cliente indicó carro ${numero}. Revisar en Pagos.`,
  );
  return numero;
}

/** # de carro (del comentario, chat u oficina) → vehículo → contrato ACTIVO.
 *  `g26` y `G26` son el mismo carro Gold; no se confunden con el Autolujo `26`.
 */
export async function resolverContratoPorCarro(numeroCarro: string | null): Promise<ResolucionCarro> {
  const vacio: ResolucionCarro = {
    vehiculoId: null, contratoId: null, clienteId: null, etiqueta: null, estado: "sin_carro",
  };
  if (!numeroCarro) return vacio;
  const sb = createServerSupabase();

  const raw = String(numeroCarro).trim().replace(/^carro\s+/i, "");
  if (!raw) return vacio;
  const digits = raw.replace(/\D/g, "");
  const traeLetra = /[a-z]/i.test(raw);
  const rawUp = raw.toUpperCase();

  const candidatos = new Set<string>([raw, rawUp]);
  if (digits) {
    candidatos.add(digits);
    candidatos.add(`G${digits}`);
    candidatos.add(`g${digits}`);
  }

  const { data: vehs } = await sb
    .from("vehiculos")
    .select("id, numero, empresa:empresas(codigo)")
    .in("numero", [...candidatos]);
  if (!vehs?.length) return { ...vacio, estado: "sin_carro" };

  type Veh = (typeof vehs)[number];
  const porNumero = (pred: (n: string) => boolean) => vehs.filter((v) => pred(v.numero));

  // 1) Match exacto sin importar mayúsculas: g26 → G26.
  let elegidos: Veh[] = porNumero((n) => n.toUpperCase() === rawUp);

  // 2) Escribió con letra (g26 / G26 / gd26): solo carros con prefijo, nunca el "26" puro.
  if (!elegidos.length && traeLetra && digits) {
    elegidos = porNumero(
      (n) => /[a-z]/i.test(n) && n.replace(/\D/g, "") === digits,
    );
    // Preferir G{digits} si hay varios (G26 vs algo raro).
    const gExact = elegidos.filter((v) => v.numero.toUpperCase() === `G${digits}`);
    if (gExact.length) elegidos = gExact;
  }

  // 3) Solo dígitos (26): primero el numérico exacto; si no existe, el Gold G26.
  if (!elegidos.length && digits) {
    elegidos = porNumero((n) => n === digits);
    if (!elegidos.length) {
      elegidos = porNumero((n) => n.toUpperCase() === `G${digits}`);
    }
  }

  if (!elegidos.length) elegidos = vehs;

  const vehIds = elegidos.map((v) => v.id);
  const { data: contratos } = await sb
    .from("contratos")
    .select("id, cliente_id, vehiculo_id")
    .in("vehiculo_id", vehIds)
    .eq("estado", "activo");

  const numeroEtiqueta = elegidos[0].numero;
  const etiqueta = `Carro ${numeroEtiqueta}`;
  if (!contratos?.length) {
    return {
      vehiculoId: elegidos[0].id,
      contratoId: null,
      clienteId: null,
      etiqueta,
      estado: "sin_contrato",
    };
  }
  if (contratos.length > 1) {
    return { vehiculoId: null, contratoId: null, clienteId: null, etiqueta, estado: "ambiguo" };
  }
  const c = contratos[0];
  const veh = elegidos.find((v) => v.id === c.vehiculo_id) ?? elegidos[0];
  return {
    vehiculoId: c.vehiculo_id,
    contratoId: c.id,
    clienteId: c.cliente_id,
    etiqueta: `Carro ${veh.numero}`,
    estado: "ok",
  };
}

type ResultadoPago = {
  /** null cuando no se creó pago (comprobante duplicado). */
  pagoId: string | null;
  comprobantePath: string;
  resolucion: ResolucionCarro;
  estadoConciliacion: "pendiente" | "manual" | "duplicado";
  veredicto: Veredicto;
  salida?: { destino: string; monto: number } | null;
};

/** Empresa dueña del vehículo — para cruzar la cuenta destino del comprobante. */
async function empresaDelVehiculo(vehiculoId: string | null): Promise<string | null> {
  if (!vehiculoId) return null;
  const sb = createServerSupabase();
  const { data } = await sb
    .from("vehiculos")
    .select("empresa_id")
    .eq("id", vehiculoId)
    .maybeSingle();
  return (data as { empresa_id: string } | null)?.empresa_id ?? null;
}

/**
 * Flujo completo de un comprobante: sube imagen, resuelve carro/contrato,
 * valida contra fraude y crea el pago (pendiente de conciliación).
 *
 * La imagen se guarda SIEMPRE, incluso si el comprobante se rechaza: es la
 * evidencia de lo que el cliente mandó.
 */
export async function procesarPagoComprobante(opts: {
  conversacion: Conversacion;
  comprobante: Comprobante;
  bytes: Buffer;
  mime: string;
  /** Imagen ya subida a Storage (para varios comprobantes en una misma foto). */
  path?: string;
}): Promise<ResultadoPago> {
  const sb = createServerSupabase();
  const { conversacion, comprobante, bytes, mime } = opts;

  const path = opts.path ?? (await subirComprobante(bytes, mime));
  const porCarro = await resolverContratoPorCarro(comprobante.numero_carro);

  // Número del chat (ej. "Carro G15" → "G15"). El OCR a menudo se come la G.
  const carroChat = (conversacion.etiqueta ?? "")
    .replace(/^carro\s+/i, "")
    .trim() || null;
  const ocrCompatibleConChat = carroCompatibleConChat(comprobante.numero_carro, carroChat);
  /** Chat ya amarrado al arrendatario (su WhatsApp). Si no, es “otro número”. */
  const chatVinculado = Boolean(conversacion.contrato_id);

  // El # de carro sale de un OCR sobre el comentario de la transferencia: un
  // dígito mal leído o mal escrito apuntaría a OTRO contrato. Si la conversación
  // ya está vinculada (por el teléfono del cliente, que sí es verificable), ese
  // vínculo manda; el carro del comprobante solo puede confirmarlo, no cambiarlo.
  // Excepción: "15" vs "G15" (mismo dígito, OCR sin prefijo) → NO contradice.
  let contradice =
    chatVinculado &&
    porCarro.estado === "ok" &&
    conversacion.contrato_id != null &&
    porCarro.contratoId !== conversacion.contrato_id &&
    !ocrCompatibleConChat;
  if (contradice && conversacion.contrato_id && porCarro.contratoId) {
    const vinculoChat = await vinculoPrestamoDe(conversacion.contrato_id);
    if (vinculoChat?.otroId === porCarro.contratoId) contradice = false;
  }

  let resolucion: ResolucionCarro;
  let sugerenciaCarro: string | null = null;
  if (contradice) {
    // Ni se aplica al carro leído ni se asume el de la conversación: lo ve una persona.
    resolucion = {
      vehiculoId: conversacion.vehiculo_id,
      contratoId: null,
      clienteId: conversacion.cliente_id,
      etiqueta: conversacion.etiqueta,
      estado: "ambiguo",
    };
    sugerenciaCarro = comprobante.numero_carro;
  } else if (
    chatVinculado &&
    (ocrCompatibleConChat || porCarro.estado !== "ok" || porCarro.contratoId === conversacion.contrato_id)
  ) {
    // Chat vinculado manda: OCR sin prefijo (15→G15) o sin carro legible.
    resolucion = {
      vehiculoId: conversacion.vehiculo_id,
      contratoId: conversacion.contrato_id,
      clienteId: conversacion.cliente_id,
      etiqueta: conversacion.etiqueta,
      estado: "ok",
    };
  } else if (!chatVinculado) {
    // Otro número / chat sin vínculo: NUNCA aplicar solo ni amarrar el chat al carro.
    // El pago queda pendiente de revisión; el OCR solo sugiere el carro en notas.
    sugerenciaCarro =
      comprobante.numero_carro ??
      (porCarro.etiqueta ? porCarro.etiqueta.replace(/^carro\s+/i, "") : null);
    resolucion = {
      vehiculoId: null,
      contratoId: null,
      clienteId: null,
      etiqueta: null,
      estado: porCarro.estado === "ok" ? "ambiguo" : porCarro.estado,
    };
  } else {
    resolucion = porCarro;
  }

  const empresaId = await empresaDelVehiculo(
    resolucion.vehiculoId ?? (chatVinculado ? conversacion.vehiculo_id : null),
  );
  const { data: pedidoRef } = await sb
    .from("mensajes")
    .select("id")
    .eq("conversacion_id", conversacion.id)
    .eq("direccion", "out")
    .ilike("texto", `%${FRASE_PEDIR_CONFIRMACION}%`)
    .limit(1)
    .maybeSingle();
  const veredicto = await validarComprobante({
    comprobante,
    empresaId,
    contratoId: resolucion.contratoId ?? conversacion.contrato_id,
    yaPidieronReferencia: !!pedidoRef,
    comprobantePath: path,
  });

  // Solo se RELLENA lo que falte, y SOLO si el chat ya estaba vinculado.
  // Un comprobante desde otro número no puede secuestrar el vínculo del carro.
  if (chatVinculado) {
    const patch: Record<string, unknown> = {};
    if (!conversacion.vehiculo_id && resolucion.vehiculoId) patch.vehiculo_id = resolucion.vehiculoId;
    if (!conversacion.contrato_id && resolucion.contratoId) patch.contrato_id = resolucion.contratoId;
    if (!conversacion.etiqueta && resolucion.etiqueta) patch.etiqueta = resolucion.etiqueta;
    if (Object.keys(patch).length > 0) {
      await sb.from("conversaciones").update(patch).eq("id", conversacion.id);
    }
  }

  if (contradice) {
    await marcarAmbiguo(
      conversacion.id,
      `El comprobante dice carro ${comprobante.numero_carro}, pero el chat es del ${conversacion.etiqueta ?? "contrato vinculado por teléfono"}. Confirmar a cuál se aplica.`,
    );
  } else if (!chatVinculado) {
    await marcarAmbiguo(
      conversacion.id,
      sugerenciaCarro
        ? `Comprobante desde un número no vinculado. Sugiere carro ${sugerenciaCarro}. Revisar en Pagos.`
        : "Comprobante desde un número no vinculado al carro. Revisar en Pagos.",
    );
  }

  // Reenvío / duplicado: no escalar — el cliente ya tenía el día cubierto.
  const soloReenvioODup =
    !veredicto.crearPago &&
    veredicto.alertas.length > 0 &&
    veredicto.alertas.every(
      (a) => a.codigo === "duplicado" || a.codigo === "reenvio_dia" || a.codigo === "pedir_referencia",
    );

  // Otras alertas antifraude sí van al panel.
  if (veredicto.revisionHumana && !soloReenvioODup) {
    await marcarAmbiguo(conversacion.id, `Comprobante con alertas: ${resumirAlertas(veredicto.alertas)}`);
  }

  // Referencia ya registrada o reenvío del día → NO se crea otro pago.
  if (!veredicto.crearPago) {
    return { pagoId: null, comprobantePath: path, resolucion, estadoConciliacion: "duplicado", veredicto };
  }

  // Todo comprobante de WhatsApp queda pendiente de revisión / banco.
  // Nunca "manual" acá: eso es solo para pagos de oficina. Antes, sin carro
  // quedaba manual y desaparecía de la cola de Pagos.
  const estadoConciliacion = "pendiente" as const;
  let notaExcedente: string | null = null;
  const montoComp = Number(comprobante.monto) || 0;
  if (resolucion.contratoId && montoComp > 0.009) {
    try {
      const estPago = await estadoCuentaContrato(resolucion.contratoId);
      if (estPago) {
        const cobroPago = await cobroHoyContrato(estPago);
        const fechaPagoExcedente =
          comprobante.fecha && /^\d{4}-\d{2}-\d{2}$/.test(comprobante.fecha)
            ? comprobante.fecha
            : hoyPanama();
        const sabadoSobreLetra =
          esSabado(fechaPagoExcedente) && montoComp > (Number(estPago.letra) || 0) + 0.05;
        if (montoComp > cobroPago.totalCobrarHoy + 0.05 || sabadoSobreLetra) {
          if (sabadoSobreLetra) {
            notaExcedente = `${MARCA_EXCEDENTE_SIN_CONCEPTO} SABADO: preguntar destino del excedente (domingo adelantado o letra siguiente). El agente no lo asigna; lo reasigna el equipo.`;
          } else {
            notaExcedente =
              "EXCEDENTE: el árbol lo parte (lo de hoy y, si sobra, acuerdo del día siguiente y luego la letra). Otro destino solo si el equipo lo reasigna.";
          }
        }
      }
    } catch (e) {
      console.error("[pipeline] excedente", e);
    }
  }
  // Fecha/hora del comprobante (no del momento en que llegó el WhatsApp).
  const fechaLeida =
    comprobante.fecha && /^\d{4}-\d{2}-\d{2}$/.test(comprobante.fecha) ? comprobante.fecha : null;
  const horaLeida =
    comprobante.hora && /^([01]?\d|2[0-3]):[0-5]\d$/.test(comprobante.hora)
      ? comprobante.hora.slice(0, 5)
      : null;
  const fechaPago = fechaLeida ?? hoyPanama();
  // Hasta conciliar se guarda la hora del papel, si se pudo leer. Al conciliar
  // queda la hora de la conciliación.
  const pagadoAt = horaLeida ? pagadoAtDesdeForm(fechaPago, horaLeida) : new Date().toISOString();
  const notas = [
    `Lectura IA (confianza: ${comprobante.confianza}). Resolución carro: ${resolucion.estado}.`,
    !chatVinculado
      ? `Desde número no vinculado (${conversacion.wa_numero}).${sugerenciaCarro ? ` Sugiere ${sugerenciaCarro}.` : ""}`
      : null,
    veredicto.alertas.length ? `ALERTAS: ${resumirAlertas(veredicto.alertas)}` : null,
    veredicto.alertas.some((a) => a.codigo === "hora_distinta") ? MARCA_REVISION_DOS_PAGOS : null,
    notaExcedente,
  ]
    .filter(Boolean)
    .join(" ");

  // La persona y el número salen del contrato. El chat puede tener pegada
  // a otra persona (el G30 guardaba a Edgar y el título "325").
  let clientePago = resolucion.clienteId ?? conversacion.cliente_id;
  let numeroDelContrato: string | null = null;
  if (resolucion.contratoId) {
    const { data: dueño } = await sb
      .from("contratos")
      .select("cliente_id, vehiculo:vehiculos(numero)")
      .eq("id", resolucion.contratoId)
      .maybeSingle();
    const row = dueño as {
      cliente_id: string | null;
      vehiculo: { numero?: string | null } | null;
    } | null;
    if (row?.cliente_id) clientePago = row.cliente_id;
    numeroDelContrato = row?.vehiculo?.numero ?? null;
  }

  const etiquetaChat = resolucion.etiqueta
    ? resolucion.etiqueta.replace(/^carro\s+/i, "").replace(/\s*\(número anterior\)\s*/gi, "").trim()
    : "";
  const numeroCarroPago =
    numeroDelContrato ??
    comprobante.numero_carro ??
    sugerenciaCarro ??
    (etiquetaChat || null);

  const filaPago = {
    contrato_id: resolucion.contratoId,
    cliente_id: clientePago,
    fecha: fechaPago,
    pagado_at: pagadoAt,
    monto: comprobante.monto ?? 0,
    banco: comprobante.banco,
    referencia: comprobante.referencia,
    cuenta_destino: comprobante.cuenta_destino,
    comprobante_url: path,
    numero_carro: numeroCarroPago,
    origen: "comprobante",
    estado_conciliacion: estadoConciliacion,
    notas,
  };
  // La misma foto ya tiene una fila de $0 sin leer (recuperación): se completa
  // esa. Si no, quedan dos comprobantes de la misma imagen.
  const { data: recuperada } = await sb
    .from("pagos")
    .select("id")
    .eq("comprobante_url", path)
    .eq("estado_conciliacion", "pendiente")
    .eq("monto", 0)
    .ilike("notas", "%RECUPERADO_SIN_LECTURA%")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const idRecuperada = (recuperada as { id: string } | null)?.id ?? null;
  const { data: pago, error } = idRecuperada
    ? await sb
        .from("pagos")
        .update(filaPago)
        .eq("id", idRecuperada)
        .eq("estado_conciliacion", "pendiente")
        .select("id")
        .single()
    : await sb.from("pagos").insert(filaPago).select("id").single();

  if (error) {
    // El índice único de referencia (migración 0010) atrapó una carrera:
    // dos envíos del mismo comprobante casi al mismo tiempo.
    if (error.code === "23505") {
      return { pagoId: null, comprobantePath: path, resolucion, estadoConciliacion: "duplicado", veredicto };
    }
    throw error;
  }

  const pagoId = pago.id as string;
  try {
    const empresaImagen = resolucion.vehiculoId ? await empresaDelVehiculo(resolucion.vehiculoId) : null;
    await observarImagenComprobante({ sb, bytes, pagoId, empresaId: empresaImagen });
  } catch (e) {
    console.error("[pipeline] imagen", e);
  }
  // Preguntar la salida no asigna el pago. El equipo lo carga a mano.
  if (resolucion.contratoId) await invalidarLecturaEstados(resolucion.contratoId);

  return {
    pagoId,
    comprobantePath: path,
    resolucion,
    estadoConciliacion,
    veredicto,
    salida: null,
  };
}
