"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createServerSupabase } from "@/lib/supabase/server";
import { telefonosDeAlta } from "@/lib/cartera/enlazar-alta";
import { aplicarPagoEnObligaciones } from "@/lib/cartera/aplicar-pago";
import { invalidarLecturaEstados } from "@/lib/cartera/estado-cuenta-cache";
import {
  aplicarAbonoExClienteSaldo,
  darDeBajaExCliente as bajaEx,
  resolverDestinoExCliente,
} from "@/lib/cartera/ex-clientes-archivo";
import { horaPanama, hoyPanama, pagadoAtDesdeForm } from "@/lib/cartera/fecha";

function str(v: FormDataEntryValue | null): string | null {
  const s = String(v ?? "").trim();
  return s === "" ? null : s;
}

function num(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function aviso(msg: string): never {
  redirect(`/cartera/ex-clientes?aviso=${encodeURIComponent(msg)}`);
}

function tablaAusente(message: string): boolean {
  return /ex_clientes|schema cache|could not find the table/i.test(message);
}

export async function registrarExCliente(formData: FormData): Promise<void> {
  const nombre = String(formData.get("nombre") ?? "").trim();
  if (!nombre) aviso("El nombre es obligatorio.");

  const empresaId = str(formData.get("empresa_id"));
  if (!empresaId) aviso("Elegí la empresa (AL, KW o GD). Ahí va el pago.");

  const saldo = num(formData.get("saldo"));
  if (saldo == null || saldo < 0) aviso("El saldo no puede quedar vacío ni negativo.");

  const celularRaw = str(formData.get("celular"));
  const tels = telefonosDeAlta(celularRaw, celularRaw);
  if (celularRaw && !tels) aviso("Celular inválido. Usá 8 dígitos o +507.");

  const cedula = str(formData.get("cedula"));
  const sb = createServerSupabase();

  if (cedula) {
    const { data: yaCedula, error: errCed } = await sb
      .from("ex_clientes")
      .select("id, nombre")
      .eq("cedula", cedula)
      .maybeSingle();
    if (errCed && tablaAusente(errCed.message)) aviso("Falta aplicar la migración 0048 para registrar ex clientes.");
    if (yaCedula) aviso(`Esa cédula ya está en ${yaCedula.nombre}.`);
  }
  if (tels) {
    const { data: yaWa, error: errWa } = await sb
      .from("ex_clientes")
      .select("id, nombre")
      .eq("whatsapp", tels.whatsapp)
      .maybeSingle();
    if (errWa && tablaAusente(errWa.message)) aviso("Falta aplicar la migración 0048 para registrar ex clientes.");
    if (yaWa) aviso(`Ese celular ya está en ${yaWa.nombre}.`);
  }

  const { error } = await sb.from("ex_clientes").insert({
    nombre,
    cedula,
    telefono: tels?.telefono ?? celularRaw,
    whatsapp: tels?.whatsapp ?? null,
    empresa_id: empresaId,
    carro: str(formData.get("carro")),
    saldo,
    motivo: str(formData.get("motivo")),
    notas: str(formData.get("notas")),
    origen: "manual",
    estado: "cobro",
  });
  if (error) {
    if (tablaAusente(error.message)) aviso("Falta aplicar la migración 0048 para registrar ex clientes.");
    if (/idx_ex_clientes_cedula|ex_clientes_cedula/i.test(error.message)) {
      aviso("Esa cédula ya está registrada.");
    }
    if (/idx_ex_clientes_whatsapp|ex_clientes_whatsapp/i.test(error.message)) {
      aviso("Ese celular ya está registrado.");
    }
    aviso(error.message);
  }

  revalidatePath("/cartera/ex-clientes");
  aviso(`Quedó ${nombre} con $${Math.round(saldo)} de deuda.`);
}

function pesos(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** Pago manual (efectivo o transferencia). Si tiene contrato archivado, entra al árbol de ese contrato. Si no, baja el saldo de la fila. */
export async function registrarEfectivoExCliente(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "").trim();
  const monto = num(formData.get("monto"));
  const fecha = String(formData.get("fecha") ?? "").trim() || hoyPanama();
  const metodoRaw = String(formData.get("metodo") ?? "efectivo").trim().toLowerCase();
  const metodo = metodoRaw === "transferencia" ? "transferencia" : "efectivo";
  const referencia = String(formData.get("referencia") ?? "").trim().slice(0, 80) || null;
  if (!id) aviso("Falta el ex cliente.");
  if (monto == null || monto <= 0) aviso("El monto tiene que ser mayor a cero.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) aviso("La fecha no es válida.");

  const dest = await resolverDestinoExCliente(id);
  if (!dest.ok) aviso(dest.error);

  const sb = createServerSupabase();
  const pagadoAt = pagadoAtDesdeForm(fecha, horaPanama());
  const etiquetaMetodo = metodo === "transferencia" ? "Pago manual — transferencia" : "Pago en oficina — efectivo";

  if (dest.modo === "saldo") {
    if (monto > dest.saldo + 0.009) {
      aviso(`El saldo de ${dest.nombre} es ${pesos(dest.saldo)}. El pago no puede pasar de eso.`);
    }
    const { data: pago, error } = await sb
      .from("pagos")
      .insert({
        fecha,
        pagado_at: pagadoAt,
        monto,
        metodo,
        referencia,
        numero_carro: dest.carro,
        origen: "manual",
        estado_conciliacion: "manual",
        notas: `${etiquetaMetodo}. Ex cliente ${dest.nombre}. EX_CLIENTE:${dest.id}`,
      })
      .select("id")
      .single();
    if (error || !pago) {
      aviso(error?.message ?? "No pude registrar el pago.");
    }
    const abono = await aplicarAbonoExClienteSaldo(dest.id, monto);
    if (!abono.ok) {
      await sb.from("pagos").delete().eq("id", (pago as { id: string }).id);
      aviso(abono.error);
    }
    revalidatePath("/cartera/ex-clientes");
    revalidatePath("/cartera/pagos");
    redirect(`/cartera/pagos/${(pago as { id: string }).id}/recibo?imprimir=1`);
  }

  const { data: contrato, error: cErr } = await sb
    .from("contratos")
    .select("cliente_id, vehiculo:vehiculos(numero)")
    .eq("id", dest.contratoId)
    .maybeSingle();
  if (cErr || !contrato) aviso(cErr?.message ?? "No encontré el contrato de ese ex cliente.");
  const fila = contrato as {
    cliente_id: string | null;
    vehiculo: { numero: string } | { numero: string }[] | null;
  };
  const veh = Array.isArray(fila.vehiculo) ? fila.vehiculo[0] : fila.vehiculo;
  const { data: pago, error } = await sb
    .from("pagos")
    .insert({
      contrato_id: dest.contratoId,
      cliente_id: fila.cliente_id,
      fecha,
      pagado_at: pagadoAt,
      monto,
      metodo,
      referencia,
      numero_carro: veh?.numero ?? dest.carro,
      origen: "manual",
      estado_conciliacion: "manual",
      notas: `${etiquetaMetodo}. Ex cliente. Registrado por el equipo.`,
    })
    .select("id")
    .single();
  if (error || !pago) aviso(error?.message ?? "No pude registrar el pago.");

  const pagoId = (pago as { id: string }).id;
  try {
    await aplicarPagoEnObligaciones(pagoId);
  } catch (e) {
    console.error("[ex-clientes] pago manual", e);
  }
  await invalidarLecturaEstados(dest.contratoId);

  revalidatePath("/cartera/ex-clientes");
  revalidatePath("/cartera/pagos");
  revalidatePath("/cartera");
  redirect(`/cartera/pagos/${pagoId}/recibo?imprimir=1`);
}

/** Sacamos del cobro: nos bloquearon o ya no responden / no pagan. */
export async function darDeBajaExCliente(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "").trim();
  const motivo = String(formData.get("motivo") ?? "").trim();
  const r = await bajaEx({ id, motivo });
  if (!r.ok) aviso(r.error);
  revalidatePath("/cartera/ex-clientes");
  aviso("Quedó de baja. Ya no recibe cobro por WhatsApp.");
}
