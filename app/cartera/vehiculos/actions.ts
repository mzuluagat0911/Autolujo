"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createServerSupabase } from "@/lib/supabase/server";
import { invalidarLecturaEstados } from "@/lib/cartera/estado-cuenta-cache";
import { normalizarTelefono } from "@/lib/cartera/telefono";
import { chatPuedePasarA, decidirTelefono, panoramaTelefono, soltarTelefono } from "@/lib/cartera/cliente-telefono";
import { crearArrendatarioEnCarro, generoDeAlta } from "@/lib/cartera/enlazar-alta";
import { siglaEmpresa } from "@/lib/cartera/empresa";
import { aplicarEstadoProductivo, fueraDeFlota } from "@/lib/cartera/pausa-productiva";
import { hoyPanama } from "@/lib/cartera/fecha";
import { dejarUltimaLetra, detalleCasoArchivado } from "@/lib/cartera/archivo-caso";
import { nombreSucursal } from "@/lib/cartera/sucursal";

function str(v: FormDataEntryValue | null): string | null {
  const s = String(v ?? "").trim();
  return s === "" ? null : s;
}
function num(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** WhatsApp en E.164 (+507…) y teléfono local (8 dígitos) a partir del canónico. */
function armarTelefonos(celularRaw: string): { whatsapp: string; telefono: string; waNorm: string } | null {
  const waNorm = normalizarTelefono(celularRaw);
  if (!waNorm) return null;
  const telefono = waNorm.startsWith("507") && waNorm.length === 11 ? waNorm.slice(3) : waNorm;
  return { whatsapp: `+${waNorm}`, telefono, waNorm };
}

function volverVehiculos(msg: string): never {
  redirect(`/cartera/vehiculos?aviso=${encodeURIComponent(msg)}`);
}

export async function createVehiculo(formData: FormData): Promise<void> {
  const empresa_id = String(formData.get("empresa_id") ?? "");
  const numero = String(formData.get("numero") ?? "").trim();
  if (!empresa_id) volverVehiculos("Selecciona la empresa.");
  if (!numero) volverVehiculos("El número de carro es obligatorio.");

  const nombreArr = str(formData.get("arrendatario_nombre"));
  const generoArr = generoDeAlta(formData.get("arrendatario_genero"));
  const waArr = str(formData.get("arrendatario_whatsapp"));
  const letraArr = num(formData.get("arrendatario_letra"));
  // Cualquier dato de cliente = intención de enlazar. Antes, un campo a medias
  // abortaba TODO el alta y el carro no se insertaba.
  const quiereCliente = Boolean(nombreArr || generoArr || waArr || (letraArr != null && letraArr > 0));
  const faltantesCliente: string[] = [];
  if (quiereCliente) {
    if (!nombreArr || nombreArr.length < 2) faltantesCliente.push("nombre del arrendatario");
    if (!generoArr) faltantesCliente.push("género (Sr. / Sra.)");
    if (!waArr) faltantesCliente.push("WhatsApp");
    if (letraArr == null || letraArr <= 0) faltantesCliente.push("letra diaria");
  }
  const clienteCompleto =
    quiereCliente &&
    faltantesCliente.length === 0 &&
    Boolean(nombreArr && generoArr && waArr && letraArr != null && letraArr > 0);

  const sb = createServerSupabase();
  const filaVehiculo: Record<string, unknown> = {
    empresa_id,
    numero,
    placa: str(formData.get("placa")),
    marca: str(formData.get("marca")),
    modelo: str(formData.get("modelo")),
    anio: num(formData.get("anio")),
    chasis: str(formData.get("chasis")),
    numero_motor: str(formData.get("numero_motor")),
    tipo: str(formData.get("tipo")),
    color: str(formData.get("color")),
    km_actual: num(formData.get("km_actual")) ?? 0,
    gps_id: str(formData.get("gps_id")),
    panapass: str(formData.get("panapass")),
    estado: String(formData.get("estado") ?? "activo"),
  };
  let creadoIns = await sb.from("vehiculos").insert(filaVehiculo).select("id, empresa:empresas(codigo)").single();
  if (creadoIns.error && /chasis|numero_motor|\btipo\b|color/i.test(creadoIns.error.message)) {
    const { chasis: _c, numero_motor: _m, tipo: _t, color: _o, ...sinFicha } = filaVehiculo;
    creadoIns = await sb.from("vehiculos").insert(sinFicha).select("id, empresa:empresas(codigo)").single();
  }
  // Enum de estado viejo en prod: reintenta como activo.
  if (creadoIns.error && /estado_vehiculo|invalid input value for enum/i.test(creadoIns.error.message)) {
    const reintento: Record<string, unknown> = { ...filaVehiculo, estado: "activo" };
    creadoIns = await sb.from("vehiculos").insert(reintento).select("id, empresa:empresas(codigo)").single();
    if (creadoIns.error && /chasis|numero_motor|\btipo\b|color/i.test(creadoIns.error.message)) {
      const { chasis: _c, numero_motor: _m, tipo: _t, color: _o, ...sinFicha } = reintento;
      creadoIns = await sb.from("vehiculos").insert(sinFicha).select("id, empresa:empresas(codigo)").single();
    }
  }
  const creado = creadoIns.data;
  const error = creadoIns.error;
  if (error || !creado) {
    if (error && /unique|duplicate|23505/i.test(error.message)) {
      volverVehiculos(`El carro ${numero} ya existe en esa empresa. No hace falta crearlo otra vez.`);
    }
    volverVehiculos(error?.message ?? "No pude guardar el carro.");
  }

  let aviso = `Carro ${numero} guardado.`;
  if (quiereCliente && !clienteCompleto) {
    aviso = `Carro ${numero} guardado en la flota. Para el contrato faltó: ${faltantesCliente.join(", ")}. Completalo desde la ficha o Clientes.`;
  } else if (clienteCompleto && nombreArr && generoArr && waArr && letraArr != null) {
    const emp = (creado as { empresa?: { codigo?: string } | { codigo?: string }[] | null }).empresa;
    const codigo = Array.isArray(emp) ? emp[0]?.codigo ?? null : emp?.codigo ?? null;
    const enlace = await crearArrendatarioEnCarro({
      vehiculoId: (creado as { id: string }).id,
      numero,
      empresaCodigo: codigo,
      nombre: nombreArr,
      genero: generoArr,
      whatsappRaw: waArr,
      letra: letraArr,
    });
    if (!enlace.ok) {
      aviso = `El carro ${numero} quedó guardado, pero no enlacé al cliente: ${enlace.error}`;
    } else {
      const sigla = siglaEmpresa(codigo);
      aviso = enlace.aviso
        ? `Carro ${sigla ? `${sigla} · ` : ""}${numero} guardado con contrato. ${enlace.aviso}`
        : `Carro ${numero} guardado con ${nombreArr}: contrato, letra $${letraArr} y chat enlazados.`;
    }
  }

  revalidatePath("/cartera/vehiculos");
  revalidatePath("/cartera/clientes");
  revalidatePath("/cartera/conversaciones");
  revalidatePath("/cartera");
  volverVehiculos(aviso);
}

export type ResultadoFicha = { ok: boolean; msg: string };

function textoFicha(v: string | null | undefined, max: number): string | null | { error: string } {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (s.length > max) return { error: "largo" };
  return s;
}

function identificadorFicha(v: string | null | undefined, max: number): string | null | { error: string } {
  const s = textoFicha(v, max);
  if (s == null || typeof s !== "string") return s;
  return s.replace(/\s+/g, "").toUpperCase();
}

/** Placa, chasis, motor y el resto de la ficha que imprime el contrato. */
function patchFicha(input: {
  placa?: string | null;
  marca?: string | null;
  modelo?: string | null;
  anio?: string | null;
  color?: string | null;
  tipo?: string | null;
  chasis?: string | null;
  numero_motor?: string | null;
  panapass?: string | null;
}): { ok: true; patch: Record<string, string | number | null> } | { ok: false; msg: string } {
  const patch: Record<string, string | number | null> = {};
  const poner = (
    clave: string,
    raw: string | null | undefined,
    max: number,
    etiqueta: string,
    id: boolean,
  ): string | null => {
    if (raw === undefined) return null;
    const valor = id ? identificadorFicha(raw, max) : textoFicha(raw, max);
    if (valor && typeof valor !== "string") return `${etiqueta} es demasiado largo.`;
    patch[clave] = valor;
    return null;
  };
  const error =
    poner("placa", input.placa, 20, "La placa", true) ||
    poner("marca", input.marca, 40, "La marca", false) ||
    poner("modelo", input.modelo, 40, "El modelo", false) ||
    poner("color", input.color, 40, "El color", false) ||
    poner("tipo", input.tipo, 40, "El tipo", false) ||
    poner("chasis", input.chasis, 40, "El chasis", true) ||
    poner("numero_motor", input.numero_motor, 40, "El número de motor", true) ||
    poner("panapass", input.panapass, 20, "El PanaPass", false);
  if (error) return { ok: false, msg: error };
  if (input.anio !== undefined) {
    const anioRaw = String(input.anio ?? "").trim();
    if (!anioRaw) patch.anio = null;
    else if (!/^\d{4}$/.test(anioRaw)) return { ok: false, msg: "El año tiene que ser de 4 dígitos." };
    else {
      const anio = Number(anioRaw);
      if (anio < 1980 || anio > 2035) return { ok: false, msg: "El año del carro no calza." };
      patch.anio = anio;
    }
  }
  return { ok: true, patch };
}

/**
 * Cambia el número del carro y, si tiene contrato activo, el nombre y el
 * celular del arrendatario. El siguiente extracto / recordatorio sale al
 * número nuevo (y con el nombre nuevo).
 */
export async function guardarIdentidadCarro(input: {
  vehiculoId: string;
  numero: string;
  placa?: string | null;
  marca?: string | null;
  modelo?: string | null;
  anio?: string | null;
  color?: string | null;
  tipo?: string | null;
  chasis?: string | null;
  numero_motor?: string | null;
  panapass?: string | null;
  clienteId: string | null;
  nombre: string | null;
  celular: string | null;
  genero?: string | null;
  letra?: number | null;
  estado?: string | null;
  fechaIngreso?: string | null;
  fechaActivacion?: string | null;
  fechaDevolucion?: string | null;
  fechaInactivacion?: string | null;
  fechaCobroInactivacion?: string | null;
  sucursal?: string | null;
}): Promise<ResultadoFicha> {
  const id = String(input.vehiculoId ?? "").trim();
  const numero = String(input.numero ?? "").trim();
  const nombre = input.nombre == null ? null : String(input.nombre).trim();
  const celularRaw = input.celular == null ? null : String(input.celular).trim();
  if (!id) return { ok: false, msg: "Falta el carro." };
  if (!numero || numero.length > 20) return { ok: false, msg: "El número del carro es obligatorio." };
  const ficha = patchFicha(input);
  if (!ficha.ok) return ficha;

  try {
    const sb = createServerSupabase();
    const conEstado = async (base: ResultadoFicha): Promise<ResultadoFicha> => {
      if (!base.ok || !input.estado) return base;
      const p = await aplicarEstadoProductivo({
        vehiculoId: id,
        estado: input.estado,
        fechaIngreso: input.fechaIngreso ?? null,
        fechaActivacion: input.fechaActivacion ?? null,
        fechaDevolucion: input.fechaDevolucion ?? null,
        fechaInactivacion: input.fechaInactivacion ?? null,
        fechaCobroInactivacion: input.fechaCobroInactivacion ?? null,
        sucursal: input.sucursal ?? null,
      });
      if (!p.ok) return p;
      try {
        await invalidarLecturaEstados();
      } catch (e) {
        console.error("[guardarIdentidadCarro] cache pausa", e);
      }
      revalidatePath("/cartera/vehiculos");
      revalidatePath("/cartera/estados-cuenta");
      revalidatePath("/cartera");
      return { ok: true, msg: p.msg ? `${base.msg} ${p.msg}` : base.msg };
    };
    const { data: contrato, error: cErr } = await sb
      .from("contratos")
      .select("id, cliente_id")
      .eq("vehiculo_id", id)
      .eq("estado", "activo")
      .maybeSingle();
    if (cErr) return { ok: false, msg: cErr.message };

    const clienteContrato = (contrato as { cliente_id: string } | null)?.cliente_id ?? null;
    if (input.clienteId && clienteContrato !== input.clienteId) {
      return { ok: false, msg: "Ese nombre no corresponde al contrato activo de este carro." };
    }
    if (clienteContrato && (!nombre || nombre.length < 2)) {
      return { ok: false, msg: "El nombre del arrendatario es obligatorio." };
    }

    let telefonos: ReturnType<typeof armarTelefonos> = null;
    if (clienteContrato) {
      if (!celularRaw) return { ok: false, msg: "El celular / WhatsApp es obligatorio." };
      telefonos = armarTelefonos(celularRaw);
      if (!telefonos) {
        return { ok: false, msg: "Celular inválido. Usa 8 dígitos o +507XXXXXXXX." };
      }
      const panorama = await panoramaTelefono(telefonos.waNorm);
      const decision = decidirTelefono({ clienteActualId: clienteContrato, ...panorama });
      await soltarTelefono(decision.limpiarIds);
    }

    const quiereCliente =
      !clienteContrato &&
      Boolean(nombre || celularRaw || input.genero || (Number(input.letra) > 0));
    if (quiereCliente) {
      if (!nombre || nombre.length < 2 || !celularRaw) {
        return { ok: false, msg: "Para enlazar el cliente hacen falta nombre y WhatsApp." };
      }
      const genero = generoDeAlta(input.genero);
      const letra = Number(input.letra);
      if (!genero) return { ok: false, msg: "Indicá el género (Sr. / Sra.) para enlazar el cliente." };
      if (!(letra > 0)) return { ok: false, msg: "La letra diaria es obligatoria para que el cobro funcione." };
      const { error: vErrNuevo } = await sb
        .from("vehiculos")
        .update({ numero, ...ficha.patch })
        .eq("id", id);
      if (vErrNuevo && /unique|duplicate|23505/i.test(vErrNuevo.message)) {
        return { ok: false, msg: "Ese número ya existe en esta empresa." };
      }
      if (vErrNuevo) return { ok: false, msg: vErrNuevo.message };
      const { data: veh } = await sb
        .from("vehiculos")
        .select("empresa:empresas(codigo)")
        .eq("id", id)
        .maybeSingle();
      const emp = (veh as { empresa?: { codigo?: string } | { codigo?: string }[] | null } | null)?.empresa;
      const codigo = Array.isArray(emp) ? emp[0]?.codigo ?? null : emp?.codigo ?? null;
      const enlace = await crearArrendatarioEnCarro({
        vehiculoId: id,
        numero,
        empresaCodigo: codigo,
        nombre,
        genero,
        whatsappRaw: celularRaw,
        letra,
        estadoDestino: input.estado ?? null,
      });
      if (!enlace.ok) return { ok: false, msg: enlace.error };
      try {
        await invalidarLecturaEstados();
      } catch (e) {
        console.error("[guardarIdentidadCarro] cache", e);
      }
      revalidatePath("/cartera/vehiculos");
      revalidatePath("/cartera/clientes");
      revalidatePath("/cartera/conversaciones");
      revalidatePath("/cartera");
      return conEstado({
        ok: true,
        msg: enlace.aviso ?? `${nombre} quedó en el carro ${numero}: contrato, letra y chat enlazados.`,
      });
    }

    let convNuevaRow: { id: string; cliente_id: string | null } | null = null;
    if (clienteContrato && nombre && telefonos) {
      const { data: convNueva } = await sb
        .from("conversaciones")
        .select("id, cliente_id")
        .eq("wa_numero", telefonos.waNorm)
        .maybeSingle();
      convNuevaRow = convNueva as { id: string; cliente_id: string | null } | null;
      if (convNuevaRow?.cliente_id && convNuevaRow.cliente_id !== clienteContrato) {
        const bloqueo = await chatPuedePasarA(sb, convNuevaRow.cliente_id, clienteContrato, id);
        if (bloqueo) return { ok: false, msg: bloqueo };
      }
    }

    const { error: vErr } = await sb.from("vehiculos").update({ numero, ...ficha.patch }).eq("id", id);
    if (vErr) {
      if (/unique|duplicate|23505/i.test(vErr.message)) {
        return { ok: false, msg: "Ese número ya existe en esta empresa." };
      }
      return { ok: false, msg: vErr.message };
    }

    if (clienteContrato && nombre && telefonos) {
      // Reenganchar el chat al número nuevo para que inbox y espejo coincidan.
      const etiqueta = `Carro ${numero}`;

      const { error: nErr } = await sb
        .from("clientes")
        .update({
          nombre,
          whatsapp: telefonos.whatsapp,
          telefono: telefonos.telefono,
        })
        .eq("id", clienteContrato);
      if (nErr) return { ok: false, msg: nErr.message };

      if (convNuevaRow) {
        await sb
          .from("conversaciones")
          .update({
            cliente_id: clienteContrato,
            vehiculo_id: id,
            contrato_id: (contrato as { id: string }).id,
            etiqueta,
          })
          .eq("id", convNuevaRow.id);
        // Solo los chats que apuntaban a ESTE carro. No se le cambia el título
        // a otro chat de la misma persona: así el G30 quedó como "325 (número anterior)".
        await sb
          .from("conversaciones")
          .update({ vehiculo_id: null, etiqueta: `${etiqueta} (número anterior)` })
          .eq("vehiculo_id", id)
          .neq("id", convNuevaRow.id);
      } else {
        const { data: convVieja } = await sb
          .from("conversaciones")
          .select("id")
          .or(`vehiculo_id.eq.${id},cliente_id.eq.${clienteContrato}`)
          .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle();
        if (convVieja) {
          const { error: waErr } = await sb
            .from("conversaciones")
            .update({
              wa_numero: telefonos.waNorm,
              cliente_id: clienteContrato,
              vehiculo_id: id,
              contrato_id: (contrato as { id: string }).id,
              etiqueta,
            })
            .eq("id", (convVieja as { id: string }).id);
          if (waErr && /unique|duplicate|23505/i.test(waErr.message)) {
            return { ok: false, msg: "No pude mover el chat: ese número ya tiene conversación." };
          }
          if (waErr) return { ok: false, msg: waErr.message };
        } else {
          await sb.from("conversaciones").insert({
            wa_numero: telefonos.waNorm,
            cliente_id: clienteContrato,
            vehiculo_id: id,
            contrato_id: (contrato as { id: string }).id,
            etiqueta,
          });
        }
      }
    } else {
      await sb.from("conversaciones").update({ etiqueta: `Carro ${numero}` }).eq("vehiculo_id", id);
    }

    try {
      await invalidarLecturaEstados();
    } catch (e) {
      console.error("[guardarIdentidadCarro] cache", e);
    }
    revalidatePath("/cartera/vehiculos");
    revalidatePath("/cartera/clientes");
    revalidatePath("/cartera/conversaciones");
    revalidatePath("/cartera/estados-cuenta");
    revalidatePath("/cartera");
    revalidatePath("/operaciones/hoja-vida");
    revalidatePath(`/operaciones/hoja-vida/${id}`);
    return conEstado({ ok: true, msg: "Ficha actualizada. El contrato y los próximos envíos usan estos datos." });
  } catch (e) {
    console.error("[guardarIdentidadCarro]", e);
    return { ok: false, msg: e instanceof Error ? e.message : "No pude guardar la ficha." };
  }
}

/**
 * Suelta el carro para otro cliente. El contrato pasa a archivado: no abre
 * letra nueva, la deuda sigue, y el chat de ese cliente queda amarrado para
 * que el agente le cobre ese saldo.
 */
export async function archivarCasoCarro(
  vehiculoId: string,
  fechaUltimaLetra: string,
  motivoBaja: string,
  sucursalDevolucion?: string | null,
): Promise<ResultadoFicha> {
  const id = String(vehiculoId ?? "").trim();
  const ultima = String(fechaUltimaLetra ?? "").trim();
  const motivo = String(motivoBaja ?? "").replace(/\s+/g, " ").trim();
  const lugar = nombreSucursal(sucursalDevolucion);
  if (!id) return { ok: false, msg: "Falta el carro." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ultima)) {
    return { ok: false, msg: "Indicá la fecha de la última letra." };
  }
  if (motivo.length < 3) {
    return { ok: false, msg: "Escribí la observación o el motivo de la baja." };
  }
  if (!lugar) {
    return { ok: false, msg: "Indicá en qué sucursal se devolvió el carro (Juan Díaz o La Chorrera)." };
  }
  const sb = createServerSupabase();
  const { data: veh } = await sb.from("vehiculos").select("estado, numero").eq("id", id).maybeSingle();
  const { data: vigentes, error: vigErr } = await sb
    .from("contratos")
    .select("id")
    .eq("vehiculo_id", id)
    .eq("estado", "activo");
  if (vigErr) return { ok: false, msg: vigErr.message };
  const porCortar = ((vigentes ?? []) as { id: string }[]).map((c) => c.id);
  if (porCortar.length === 0) return { ok: false, msg: "Este carro no tiene un contrato activo para archivar." };
  for (const contratoId of porCortar) {
    const corte = await dejarUltimaLetra(contratoId, ultima);
    if (corte) return { ok: false, msg: corte };
  }
  const { data, error } = await sb
    .from("contratos")
    .update({ estado: "suspendido" })
    .in("id", porCortar)
    .eq("estado", "activo")
    .select("id");
  if (error) return { ok: false, msg: error.message };
  if (!data || data.length === 0) return { ok: false, msg: "Este carro no tiene un contrato activo para archivar." };
  const contratoIds = (data as { id: string }[]).map((c) => c.id);
  const numero = (veh as { numero?: string } | null)?.numero ?? "";
  await sb
    .from("conversaciones")
    .update({
      vehiculo_id: null,
      etiqueta: numero ? `Deuda ${numero}` : "Deuda",
    })
    .in("contrato_id", contratoIds);
  // Entregado no sale en el alta de cliente nuevo. Por entregar sí, y el alta lo deja activo.
  const estadoCarro = (veh as { estado?: string } | null)?.estado ?? "";
  let liberado = false;
  if (estadoCarro === "entregado") {
    const { error: estErr } = await sb.from("vehiculos").update({ estado: "por_entregar" }).eq("id", id);
    if (estErr) return { ok: false, msg: estErr.message };
    liberado = true;
  }
  // El archivo del caso es la devolución operativa: el informe general la cuenta
  // por detalle caso-archivado:… y la sede queda en lugar.
  await sb.from("vehiculo_eventos").insert({
    vehiculo_id: id,
    fecha: hoyPanama(),
    tipo: "otro",
    titulo: "Caso archivado",
    detalle: detalleCasoArchivado(ultima, contratoIds[0] ?? "", motivo),
    lugar,
    origen: "manual",
  });

  // Con deuda y sin otro carro: pasa a ex clientes y entra al cobro por rango.
  const { registrarExClienteDesdeArchivo } = await import("@/lib/cartera/ex-clientes-archivo");
  const deudas: number[] = [];
  const avisosEx: string[] = [];
  for (const contratoId of contratoIds) {
    const ex = await registrarExClienteDesdeArchivo({ contratoId, motivo });
    if (!ex.ok) {
      avisosEx.push(ex.error);
      continue;
    }
    if (ex.saldo > 0.009) deudas.push(ex.saldo);
  }

  try {
    await invalidarLecturaEstados();
  } catch (e) {
    console.error("[archivarCasoCarro] cache", e);
  }
  revalidatePath("/cartera/vehiculos");
  revalidatePath("/cartera/estados-cuenta");
  revalidatePath("/cartera/ex-clientes");
  revalidatePath("/cartera/conversaciones");
  revalidatePath("/cartera");

  const deudaTxt =
    deudas.length > 0
      ? ` Quedó en Ex clientes con $${Math.round(Math.max(...deudas))} a cobro (WhatsApp según rango).`
      : " Sin saldo pendiente: no entró a Ex clientes.";
  const falloEx = avisosEx.length ? ` Aviso ex clientes: ${avisosEx[0]}` : "";
  return {
    ok: true,
    msg: liberado
      ? `Caso archivado. Sin letra nueva.${deudaTxt} El carro pasó a Por entregar.${falloEx}`
      : `Caso archivado. Sin letra nueva.${deudaTxt} El carro ya se puede asignar a otro cliente.${falloEx}`,
  };
}

export type ResultadoMasivo = { ok: boolean; msg: string; actualizados: number };

export type CambioVehiculo = {
  id: string;
  placa?: string | null;
  gps_id?: string | null;
  marca?: string | null;
  modelo?: string | null;
  anio?: number | null;
};

/** Guarda ficha de varias filas a la vez (solo campos enviados). */
export async function guardarEdicionMasiva(cambios: CambioVehiculo[]): Promise<ResultadoMasivo> {
  if (!Array.isArray(cambios) || cambios.length === 0) {
    return { ok: false, msg: "No hay cambios.", actualizados: 0 };
  }
  if (cambios.length > 400) {
    return { ok: false, msg: "Máximo 400 filas por tanda.", actualizados: 0 };
  }

  const sb = createServerSupabase();
  let actualizados = 0;
  const errores: string[] = [];

  for (const c of cambios) {
    const id = String(c.id ?? "").trim();
    if (!id) continue;
    const patch: Record<string, string | number | null> = {};
    if ("placa" in c) {
      patch.placa = c.placa == null ? null : String(c.placa).trim().toUpperCase() || null;
    }
    if ("gps_id" in c) {
      patch.gps_id = c.gps_id == null ? null : String(c.gps_id).trim() || null;
    }
    if ("marca" in c) {
      patch.marca = c.marca == null ? null : String(c.marca).trim() || null;
    }
    if ("modelo" in c) {
      patch.modelo = c.modelo == null ? null : String(c.modelo).trim() || null;
    }
    if ("anio" in c) {
      const a = c.anio == null || c.anio === ("" as unknown) ? null : Number(c.anio);
      patch.anio = a != null && Number.isFinite(a) ? a : null;
    }
    if (Object.keys(patch).length === 0) continue;
    const { error } = await sb.from("vehiculos").update(patch).eq("id", id);
    if (error) errores.push(error.message);
    else actualizados++;
  }

  revalidatePath("/cartera/vehiculos");
  revalidatePath("/cartera/rastreo");
  if (errores.length && actualizados === 0) {
    return { ok: false, msg: errores[0]!, actualizados: 0 };
  }
  return {
    ok: true,
    msg: errores.length
      ? `Guardé ${actualizados}. Algunos fallaron: ${errores[0]}`
      : `Guardé ${actualizados} carro${actualizados === 1 ? "" : "s"}.`,
    actualizados,
  };
}

/** Rellena placa vacía con la que reporta Diacor para el gps_id amarrado. */
export async function completarPlacasDesdeDiacor(): Promise<ResultadoMasivo> {
  const { diacorConfigurado, posicionesGps } = await import("@/lib/gps/diacor");
  const { normalizarPlaca } = await import("@/lib/gps/vincular");
  if (!diacorConfigurado()) {
    return { ok: false, msg: "Diacor no está configurado en el servidor.", actualizados: 0 };
  }

  function placaOk(raw: string | null | undefined): string | null {
    const p = normalizarPlaca(raw);
    if (!/^[A-Z]{1,3}\d{3,4}$/.test(p)) return null;
    return p;
  }

  try {
    const sb = createServerSupabase();
    const [{ data: veh }, posiciones] = await Promise.all([
      sb.from("vehiculos").select("id, placa, gps_id, estado").neq("estado", "entregado"),
      posicionesGps(),
    ]);
    const porGps = new Map(posiciones.map((p) => [p.id_dispositivo, p]));
    let n = 0;
    for (const v of (veh ?? []) as { id: string; placa: string | null; gps_id: string | null; estado: string | null }[]) {
      if (fueraDeFlota(v.estado) || placaOk(v.placa) || !v.gps_id) continue;
      const placa = placaOk(porGps.get(v.gps_id)?.placa ?? null);
      if (!placa) continue;
      const { error } = await sb.from("vehiculos").update({ placa }).eq("id", v.id);
      if (!error) n++;
    }
    revalidatePath("/cartera/vehiculos");
    revalidatePath("/cartera/rastreo");
    return {
      ok: true,
      msg: n === 0 ? "Ninguna placa nueva en Diacor para carros sin placa." : `Completé ${n} placa${n === 1 ? "" : "s"} desde Diacor.`,
      actualizados: n,
    };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : "No pude leer Diacor.", actualizados: 0 };
  }
}

/** Guarda el km de hoy (odómetro / Diacor) y lo suma al mes en gps_dias. */
export async function actualizarKmHoy(): Promise<ResultadoMasivo> {
  const { diacorConfigurado } = await import("@/lib/gps/diacor");
  const { revisarGpsDelDia } = await import("@/lib/gps/revisar-dia");
  if (!diacorConfigurado()) {
    return { ok: false, msg: "Diacor no está configurado en el servidor.", actualizados: 0 };
  }
  try {
    const r = await revisarGpsDelDia(undefined, { alertarParado: false });
    revalidatePath("/cartera/vehiculos");
    revalidatePath("/cartera/rastreo");
    return {
      ok: true,
      msg: `Km de hoy: ${r.revisados} carros (${r.porOdometro} odómetro, ${r.porRecorrido} Diacor).`,
      actualizados: r.revisados,
    };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : "No pude actualizar km.", actualizados: 0 };
  }
}

/**
 * Una sola vez / huecos: pide a Diacor el recorrido 1 del mes → hoy.
 * El día a día lo lleva el cron; esto solo rellena lo que falte del mes.
 */
export async function rellenarKmDelMes(): Promise<ResultadoMasivo> {
  const { diacorConfigurado } = await import("@/lib/gps/diacor");
  const { cargarKmRango, rangoMesEnCurso } = await import("@/lib/gps/cargar-km-rango");
  if (!diacorConfigurado()) {
    return { ok: false, msg: "Diacor no está configurado en el servidor.", actualizados: 0 };
  }
  try {
    const { desde, hasta } = rangoMesEnCurso();
    const r = await cargarKmRango(desde, hasta);
    revalidatePath("/cartera/vehiculos");
    revalidatePath("/cartera/rastreo");
    if (!r.ok) return { ok: false, msg: r.error ?? "No pude rellenar el mes.", actualizados: 0 };
    return {
      ok: true,
      msg: `Mes ${desde}→${hasta}: ${r.guardados} lecturas, ${Math.round(r.kmTotal).toLocaleString("es-PA")} km.`,
      actualizados: r.guardados,
    };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : "No pude rellenar el mes.", actualizados: 0 };
  }
}

export async function descuentosLetraDelCarro(vehiculoId: string) {
  const { listarDescuentosLetra } = await import("@/lib/cartera/descuento-letra");
  return listarDescuentosLetra(vehiculoId);
}

/** Baja la letra de un solo día. El valor, la fecha y el motivo quedan en la ficha. */
export async function guardarDescuentoLetra(input: {
  vehiculoId: string;
  contratoId: string;
  fecha: string;
  monto: number;
  motivo: string;
}) {
  const { aplicarDescuentoLetra } = await import("@/lib/cartera/descuento-letra");
  const r = await aplicarDescuentoLetra(input);
  if (r.ok) {
    revalidatePath("/cartera/vehiculos");
    revalidatePath("/cartera/estados-cuenta");
    await invalidarLecturaEstados(input.contratoId);
  }
  return r;
}

/** Quita un descuento de letra diaria y deja la cuota de ese día en valor pleno. */
export async function quitarDescuentoLetraAction(input: {
  vehiculoId: string;
  contratoId: string;
  descuentoId: string;
}) {
  const { quitarDescuentoLetra } = await import("@/lib/cartera/descuento-letra");
  const r = await quitarDescuentoLetra(input);
  if (r.ok) {
    revalidatePath("/cartera/vehiculos");
    revalidatePath("/cartera/estados-cuenta");
    await invalidarLecturaEstados(input.contratoId);
  }
  return r;
}
