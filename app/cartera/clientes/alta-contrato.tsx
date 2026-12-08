"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Field, Select, Textarea } from "@/components/form";
import {
  DIAS_SEMANA,
  FRECUENCIAS_ACUERDO,
  anclaPorDefecto,
  diaSemanaDeAncla,
  fechaConDiaSemana,
  type FrecuenciaAcuerdo,
} from "@/lib/cartera/acuerdo";
import { MOTIVOS_EXTENSION, type MotivoExtension } from "@/lib/cartera/extension";
import { PROVINCIAS_PANAMA } from "@/lib/cartera/provincias-panama";
import { REFERENCIAS_MAX, REFERENCIAS_MIN } from "@/lib/cartera/referencias-alta";
import type { CarroLibre } from "./actions";

const PANAPASS = 20;
const CUOTA_DOMINGO = 30;
const DIAS_DOMINGO = 3;

type RefFila = { nombre: string; parentesco: string; telefono: string };

function filaVacia(): RefFila {
  return { nombre: "", parentesco: "", telefono: "" };
}

function refsDesdeIniciales(iniciales?: Record<string, string>): RefFila[] {
  const filas: RefFila[] = [];
  for (let i = 1; i <= REFERENCIAS_MAX; i++) {
    const nombre = (iniciales?.[`ref_nombre_${i}`] ?? "").trim();
    const parentesco = (iniciales?.[`ref_parentesco_${i}`] ?? "").trim();
    const telefono = (iniciales?.[`ref_telefono_${i}`] ?? "").trim();
    if (!nombre && !parentesco && !telefono) continue;
    filas.push({ nombre, parentesco, telefono });
  }
  while (filas.length < REFERENCIAS_MIN) filas.push(filaVacia());
  return filas;
}

function DatosDelContrato({ iniciales }: { iniciales?: Record<string, string> }) {
  const [refs, setRefs] = useState<RefFila[]>(() => refsDesdeIniciales(iniciales));

  function setCampo(i: number, campo: keyof RefFila, valor: string) {
    setRefs((prev) => prev.map((fila, idx) => (idx === i ? { ...fila, [campo]: valor } : fila)));
  }

  return (
    <>
      <div className="flex flex-col gap-4 sm:col-span-2 lg:col-span-3">
        <div className="max-w-sm">
          <Select
            label="Provincia *"
            name="provincia"
            required
            placeholder="Elegí la provincia…"
            defaultValue={(iniciales?.provincia ?? "").trim()}
            options={PROVINCIAS_PANAMA.map((p) => ({ value: p, label: p }))}
          />
        </div>
        <Textarea
          label="Dirección *"
          name="direccion"
          required
          rows={6}
          placeholder="Barrio, calle, número de casa, color de la fachada y cómo llegar"
          hint="Campo amplio: es la dirección que queda escrita en el contrato."
          defaultValue={(iniciales?.direccion ?? "").trim()}
        />
      </div>
      <div className="flex flex-col gap-3 sm:col-span-2 lg:col-span-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Referencias personales *
            </p>
            <p className="mt-1 text-xs text-muted">
              Mínimo 4 para poder guardar. Podés sumar hasta 10.
            </p>
          </div>
          <button
            type="button"
            disabled={refs.length >= REFERENCIAS_MAX}
            onClick={() => setRefs((prev) => (prev.length >= REFERENCIAS_MAX ? prev : [...prev, filaVacia()]))}
            className="shrink-0 rounded-lg bg-surface px-3 py-2 text-sm font-medium text-ink ring-1 ring-line transition hover:bg-surface-2 disabled:opacity-50"
          >
            + Referencia
          </button>
        </div>
        {refs.map((fila, i) => (
          <div key={i} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-muted">Referencia {i + 1}</p>
              {i >= REFERENCIAS_MIN && (
                <button
                  type="button"
                  onClick={() => setRefs((prev) => prev.filter((_, idx) => idx !== i))}
                  className="text-xs text-rojo hover:underline"
                >
                  Quitar
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field
                label="Nombre *"
                name={`ref_nombre_${i + 1}`}
                required
                placeholder="Nombre"
                value={fila.nombre}
                onChange={(e) => setCampo(i, "nombre", e.target.value)}
              />
              <Field
                label="Parentesco *"
                name={`ref_parentesco_${i + 1}`}
                required
                placeholder="Hermano, esposa…"
                value={fila.parentesco}
                onChange={(e) => setCampo(i, "parentesco", e.target.value)}
              />
              <Field
                label="Teléfono *"
                name={`ref_telefono_${i + 1}`}
                required
                placeholder="6000-0000"
                value={fila.telefono}
                onChange={(e) => setCampo(i, "telefono", e.target.value)}
              />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function money(n: number) {
  const v = Math.round(n * 100) / 100;
  return "$" + (Number.isInteger(v) ? String(v) : v.toFixed(2));
}

function valorInicial(iniciales: Record<string, string> | undefined, key: string, fallback = "") {
  const v = iniciales?.[key];
  return v != null && String(v).trim() !== "" ? String(v) : fallback;
}

export function AltaContratoForm({
  carros,
  fechaHoy,
  action,
  puedeCobrar = true,
  iniciales,
  submitLabel = "Crear cliente y contrato",
  submittingLabel = "Creando…",
  avisoSinCobro = "El contrato queda creado. El pago de hoy lo registran Claudia o Marcela.",
  extras,
}: {
  carros: CarroLibre[];
  fechaHoy: string;
  action: (fd: FormData) => Promise<{
    ok: boolean;
    error?: string;
    msg?: string;
    clienteId?: string;
    redirectTo?: string;
  }>;
  puedeCobrar?: boolean;
  /** Valores previos (solicitud a modificar/aprobar). */
  iniciales?: Record<string, string>;
  submitLabel?: string;
  submittingLabel?: string;
  /** Texto si no puede cobrar hoy (comercial sin permiso). */
  avisoSinCobro?: string;
  /** Campos hidden extra (ej. solicitud_id). */
  extras?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const onInv = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      const label = el.closest("label")?.querySelector("span")?.textContent?.replace(/\*/g, "").trim();
      setErr(label ? `Falta completar: ${label}.` : "Falta un dato obligatorio.");
    };
    form.addEventListener("invalid", onInv, true);
    return () => form.removeEventListener("invalid", onInv, true);
  }, []);

  const [cobraDomingo, setCobraDomingo] = useState(
    () => valorInicial(iniciales, "cobra_domingo", "on") === "on",
  );
  const [cuotaDomingo, setCuotaDomingo] = useState(() =>
    valorInicial(iniciales, "cuota_domingo", String(CUOTA_DOMINGO)),
  );
  const [diasDomingos, setDiasDomingos] = useState(() =>
    valorInicial(iniciales, "dias_domingos", String(DIAS_DOMINGO)),
  );
  const [fechaInicioDomingo, setFechaInicioDomingo] = useState(() =>
    valorInicial(iniciales, "fecha_inicio_domingo", fechaHoy),
  );
  const [abonoPactado, setAbonoPactado] = useState(() => valorInicial(iniciales, "abono_inicial"));
  /** Solo cobro real (cartera / Claudia / Marcela). No lo usa comercial sin permiso. */
  const [abonoPagado, setAbonoPagado] = useState(() =>
    valorInicial(iniciales, "abono_pagado", valorInicial(iniciales, "abono_en_entrega")),
  );
  /** Propuesta comercial: cuánto paga al firmar. No crea pago ni cargo. */
  const [abonoEnEntrega, setAbonoEnEntrega] = useState(() =>
    valorInicial(iniciales, "abono_en_entrega", valorInicial(iniciales, "abono_inicial")),
  );
  const [abonoCuota, setAbonoCuota] = useState(() => valorInicial(iniciales, "abono_cuota_diaria", "5"));
  const [abonoFrecuencia, setAbonoFrecuencia] = useState<FrecuenciaAcuerdo>(
    () => (valorInicial(iniciales, "abono_frecuencia", "dia") as FrecuenciaAcuerdo) || "dia",
  );
  const [abonoEmpieza, setAbonoEmpieza] = useState(() => valorInicial(iniciales, "abono_empieza"));
  const [panapassPagado, setPanapassPagado] = useState(() =>
    valorInicial(iniciales, "panapass_pagado", String(PANAPASS)),
  );
  const [domingosPagado, setDomingosPagado] = useState(() =>
    valorInicial(
      iniciales,
      "domingos_pagado",
      iniciales ? "0" : String(DIAS_DOMINGO * CUOTA_DOMINGO),
    ),
  );
  const [prepagoLetras, setPrepagoLetras] = useState(() => valorInicial(iniciales, "prepago_letras", "0"));
  const [prepagoDomingos, setPrepagoDomingos] = useState(() =>
    valorInicial(iniciales, "prepago_domingos", "0"),
  );
  const [extMotivo, setExtMotivo] = useState<"" | MotivoExtension>(
    () => (valorInicial(iniciales, "extension_motivo") as MotivoExtension | "") || "",
  );
  const [extPactado, setExtPactado] = useState(() => valorInicial(iniciales, "extension_pactado"));
  const [extPagado, setExtPagado] = useState(() =>
    valorInicial(iniciales, "extension_pagado", valorInicial(iniciales, "extension_en_entrega")),
  );
  const [extEnEntrega, setExtEnEntrega] = useState(() =>
    valorInicial(iniciales, "extension_en_entrega", valorInicial(iniciales, "extension_pactado")),
  );
  const [extFrecuencia, setExtFrecuencia] = useState<FrecuenciaAcuerdo>(
    () => (valorInicial(iniciales, "extension_frecuencia", "dia") as FrecuenciaAcuerdo) || "dia",
  );
  const [extCuota, setExtCuota] = useState(() => valorInicial(iniciales, "extension_cuota", "5"));
  const [extDomingo, setExtDomingo] = useState(() => valorInicial(iniciales, "extension_cuota_domingo", "0"));
  const [extEmpieza, setExtEmpieza] = useState(() => valorInicial(iniciales, "extension_empieza"));
  const [letra, setLetra] = useState(() => valorInicial(iniciales, "letra_diaria"));
  const [vehiculoId, setVehiculoId] = useState(() => valorInicial(iniciales, "vehiculo_id"));
  const [ficha, setFicha] = useState(() => ({
    placa: valorInicial(iniciales, "carro_placa"),
    marca: valorInicial(iniciales, "carro_marca"),
    chasis: valorInicial(iniciales, "carro_chasis"),
    motor: valorInicial(iniciales, "carro_motor"),
    tipo: valorInicial(iniciales, "carro_tipo"),
    modelo: valorInicial(iniciales, "carro_modelo"),
    anio: valorInicial(iniciales, "carro_anio"),
    color: valorInicial(iniciales, "carro_color"),
  }));

  function elegirCarro(id: string) {
    setVehiculoId(id);
    const carro = carros.find((c) => c.id === id);
    setFicha({
      placa: carro?.placa ?? "",
      marca: carro?.marca ?? "",
      chasis: carro?.chasis ?? "",
      motor: carro?.numeroMotor ?? "",
      tipo: carro?.tipo ?? "",
      modelo: carro?.modelo ?? "",
      anio: carro?.anio != null ? String(carro.anio) : "",
      color: carro?.color ?? "",
    });
  }

  function setFichaCampo(campo: keyof typeof ficha, valor: string) {
    setFicha((prev) => ({ ...prev, [campo]: valor }));
  }

  const abonoP = Math.max(Number(String(abonoPactado).replace(",", ".")) || 0, 0);
  const abonoPay = Math.max(Number(String(abonoPagado).replace(",", ".")) || 0, 0);
  const abonoEntregaN = Math.max(Number(String(abonoEnEntrega).replace(",", ".")) || 0, 0);
  /** Cobro real usa pagado hoy. Comercial usa en entrega solo para armar el plan. */
  const abonoCubiertoUi = puedeCobrar ? abonoPay : abonoEntregaN;
  const restante = Math.max(Math.round((abonoP - abonoCubiertoUi) * 100) / 100, 0);
  const abonoSoloDomingo = restante > 0.009 && abonoFrecuencia === "domingo";
  const extP = Math.max(Number(String(extPactado).replace(",", ".")) || 0, 0);
  const extPay = Math.max(Number(String(extPagado).replace(",", ".")) || 0, 0);
  const extEntregaN = Math.max(Number(String(extEnEntrega).replace(",", ".")) || 0, 0);
  const extCubiertoUi = puedeCobrar ? extPay : extEntregaN;
  const extRestante = Math.max(Math.round((extP - extCubiertoUi) * 100) / 100, 0);
  const panPay = Math.max(Number(String(panapassPagado).replace(",", ".")) || 0, 0);
  const domPay = abonoSoloDomingo
    ? 0
    : Math.max(Number(String(domingosPagado).replace(",", ".")) || 0, 0);
  const preL = Math.max(Number(String(prepagoLetras).replace(",", ".")) || 0, 0);
  const preD = abonoSoloDomingo
    ? 0
    : Math.max(Number(String(prepagoDomingos).replace(",", ".")) || 0, 0);
  const letraN = Math.max(Number(String(letra).replace(",", ".")) || 0, 0);
  const diasN = Math.max(Math.round(Number(diasDomingos) || 0), 0);
  const cuotaN = Math.max(Number(String(cuotaDomingo).replace(",", ".")) || 0, 0);
  const totalDom = cobraDomingo ? Math.round(diasN * cuotaN * 100) / 100 : 0;

  const totalPago = Math.round((panPay + domPay + abonoPay + extPay + preL + preD) * 100) / 100;

  const desglose = useMemo(() => {
    const rows: { label: string; monto: number }[] = [];
    if (panPay > 0) rows.push({ label: "Panapass", monto: panPay });
    if (domPay > 0) rows.push({ label: "Domingos (entrada)", monto: domPay });
    if (abonoPay > 0) rows.push({ label: "Abono inicial", monto: abonoPay });
    if (extPay > 0) rows.push({ label: "Extensión", monto: extPay });
    if (preL > 0) rows.push({ label: "Letras adelantadas", monto: preL });
    if (preD > 0) rows.push({ label: "Domingos adelantados", monto: preD });
    return rows;
  }, [panPay, domPay, abonoPay, extPay, preL, preD]);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setMsg(null);
    setErr(null);
    start(async () => {
      const r = await action(fd);
      if (!r.ok) {
        setErr(r.error ?? "No se pudo guardar.");
        return;
      }
      if (r.redirectTo) {
        window.location.assign(r.redirectTo);
        return;
      }
      const destino = r.clienteId
        ? `/cartera/clientes/${r.clienteId}`
        : `/cartera/clientes?aviso=${encodeURIComponent(r.msg ?? "Cliente y contrato creados.")}`;
      window.location.assign(destino);
    });
  }

  const ini = (key: string, fallback = "") => valorInicial(iniciales, key, fallback);

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-5">
      {extras}
      {/* Cliente */}
      <section className="grid grid-cols-1 gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2 lg:grid-cols-3">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted sm:col-span-2 lg:col-span-3">
          Cliente
        </h3>
        <Field
          label="Nombre *"
          name="nombre"
          required
          placeholder="María González"
          defaultValue={ini("nombre")}
        />
        <Select
          label="Género / tratamiento *"
          name="genero"
          required
          placeholder="Elegí…"
          defaultValue={ini("genero")}
          options={[
            { value: "m", label: "Masculino — Sr." },
            { value: "f", label: "Femenino — Sra." },
          ]}
        />
        <Field label="Código conductor" name="codigo" placeholder="1725" defaultValue={ini("codigo")} />
        <Field label="Cédula" name="cedula" placeholder="8-888-8888" defaultValue={ini("cedula")} />
        <Field label="Teléfono" name="telefono" placeholder="6000-0000" defaultValue={ini("telefono")} />
        <Field label="WhatsApp" name="whatsapp" placeholder="+50760000000" defaultValue={ini("whatsapp")} />
        <Field
          label="Fecha de nacimiento *"
          name="fecha_nacimiento"
          required
          placeholder="dd/mm/aaaa"
          defaultValue={ini("fecha_nacimiento")}
        />
        <Field
          label="Nº de licencia *"
          name="numero_licencia"
          required
          placeholder="8-888-8888"
          defaultValue={ini("numero_licencia")}
        />
        <Field
          label="Categoría de licencia *"
          name="categoria_licencia"
          required
          placeholder="B, E1, F, H…"
          defaultValue={ini("categoria_licencia")}
        />
        <Field
          label="Vencimiento de licencia *"
          name="fecha_vencimiento_licencia"
          required
          placeholder="dd/mm/aaaa"
          defaultValue={ini("fecha_vencimiento_licencia")}
        />
        <label className="flex items-center gap-2 text-sm text-muted sm:col-span-2 lg:col-span-3">
          <input
            type="checkbox"
            name="mayor_de_25"
            className="h-4 w-4"
            defaultChecked={ini("mayor_de_25", "on") === "on"}
          />
          Mayor de 25 años
        </label>
      </section>

      {/* Contrato */}
      <section className="grid grid-cols-1 gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2 lg:grid-cols-3">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted sm:col-span-2 lg:col-span-3">
          Contrato
        </h3>
        <DatosDelContrato iniciales={iniciales} />
        <Select
          label="Carro libre *"
          name="vehiculo_id"
          required
          value={vehiculoId}
          onChange={(e) => elegirCarro(e.target.value)}
          placeholder={carros.length ? "Elegí carro…" : "No hay carros libres"}
          options={carros.map((c) => ({ value: c.id, label: c.label }))}
        />
        {vehiculoId && (
          <div className="grid grid-cols-1 gap-3 rounded-lg bg-paper p-4 ring-1 ring-line sm:col-span-2 sm:grid-cols-2 lg:col-span-3 lg:grid-cols-4">
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted sm:col-span-2 lg:col-span-4">
              Datos del carro
            </p>
            <Field label="Placa *" name="carro_placa" required value={ficha.placa} onChange={(e) => setFichaCampo("placa", e.target.value)} />
            <Field label="Marca *" name="carro_marca" required value={ficha.marca} onChange={(e) => setFichaCampo("marca", e.target.value)} />
            <Field label="Nº de chasis *" name="carro_chasis" required value={ficha.chasis} onChange={(e) => setFichaCampo("chasis", e.target.value)} />
            <Field label="Nº de motor *" name="carro_motor" required value={ficha.motor} onChange={(e) => setFichaCampo("motor", e.target.value)} />
            <Field label="Tipo *" name="carro_tipo" required placeholder="SEDAN" value={ficha.tipo} onChange={(e) => setFichaCampo("tipo", e.target.value)} />
            <Field label="Modelo *" name="carro_modelo" required value={ficha.modelo} onChange={(e) => setFichaCampo("modelo", e.target.value)} />
            <Field label="Año *" name="carro_anio" required type="number" value={ficha.anio} onChange={(e) => setFichaCampo("anio", e.target.value)} />
            <Field label="Color *" name="carro_color" required value={ficha.color} onChange={(e) => setFichaCampo("color", e.target.value)} />
          </div>
        )}
        <Field
          label="Fecha inicio contrato *"
          name="fecha_inicio"
          type="date"
          required
          defaultValue={ini("fecha_inicio", fechaHoy)}
          hint="Entrega / inicio del deal"
        />
        <Select
          label="Sucursal de entrega *"
          name="sucursal"
          required
          defaultValue={ini("sucursal", "juan_diaz")}
          options={[
            { value: "juan_diaz", label: "Juan Díaz" },
            { value: "chorrera", label: "La Chorrera" },
          ]}
        />
        <Field
          label="Inicio cobro de letra *"
          name="fecha_inicio_letra"
          type="date"
          required
          defaultValue={ini("fecha_inicio_letra", fechaHoy)}
          hint="Desde cuándo corre la letra diaria"
        />
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Letra diaria (USD) *
          </span>
          <input
            name="letra_diaria"
            required
            type="number"
            step="0.01"
            min="1"
            placeholder="33"
            value={letra}
            onChange={(e) => setLetra(e.target.value)}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none transition placeholder:text-faint focus:ring-2 focus:ring-ink/20"
          />
        </label>
        <Field
          label="Nº cuotas totales"
          name="num_cuotas_total"
          type="number"
          min="1"
          placeholder="1275"
          defaultValue={ini("num_cuotas_total")}
        />
        <Field
          label="Desc. puntual"
          name="descuento_puntual"
          type="number"
          step="0.01"
          min="0"
          defaultValue={ini("descuento_puntual", "5")}
        />

        <label className="flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            name="cobra_domingo"
            className="h-4 w-4"
            checked={cobraDomingo}
            onChange={(e) => setCobraDomingo(e.target.checked)}
          />
          Cobra domingo
        </label>
        {cobraDomingo && (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Cuántos domingos
              </span>
              <input
                name="dias_domingos"
                type="number"
                step="1"
                min="1"
                value={diasDomingos}
                onChange={(e) => setDiasDomingos(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Cuota domingo
              </span>
              <input
                name="cuota_domingo"
                type="number"
                step="0.01"
                min="0"
                value={cuotaDomingo}
                onChange={(e) => setCuotaDomingo(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
              <span className="text-xs text-muted">
                {diasN} × {money(cuotaN)} = {money(totalDom)}
              </span>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Empieza a cobrarse el
              </span>
              <input
                name="fecha_inicio_domingo"
                type="date"
                required
                value={fechaInicioDomingo}
                onChange={(e) => setFechaInicioDomingo(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
              <span className="text-xs text-muted">
                {abonoSoloDomingo
                  ? "Con el abono solo domingos, este paquete no entra ahora. Entra el domingo después de cubrir el abono."
                  : "Desde esa fecha el paquete entra al saldo. El domingo siguiente cobra una tajada."}
              </span>
            </label>
          </>
        )}
      </section>

      {/* Abono */}
      <section className="grid grid-cols-1 gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2 lg:grid-cols-3">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted sm:col-span-2 lg:col-span-3">
          Abono inicial
        </h3>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Abono pactado
          </span>
          <input
            name="abono_inicial"
            type="number"
            step="0.01"
            min="0"
            placeholder="250"
            value={abonoPactado}
            onChange={(e) => {
              setAbonoPactado(e.target.value);
              if (puedeCobrar) {
                if (!abonoPagado) setAbonoPagado(e.target.value);
              } else if (!abonoEnEntrega) {
                setAbonoEnEntrega(e.target.value);
              }
            }}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
          />
        </label>
        {puedeCobrar ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Abono pagado hoy
            </span>
            <input
              name="abono_pagado"
              type="number"
              step="0.01"
              min="0"
              placeholder="150"
              value={abonoPagado}
              onChange={(e) => setAbonoPagado(e.target.value)}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
            />
            {abonoEntregaN > 0.009 && (
              <>
                <input type="hidden" name="abono_en_entrega" value={abonoEnEntrega} />
                <span className="text-xs text-muted">
                  Comercial indicó {money(abonoEntregaN)} en la entrega.
                </span>
              </>
            )}
          </label>
        ) : (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Abono en entrega
            </span>
            <input
              name="abono_en_entrega"
              type="number"
              step="0.01"
              min="0"
              placeholder="150"
              value={abonoEnEntrega}
              onChange={(e) => setAbonoEnEntrega(e.target.value)}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
            />
            <span className="text-xs text-muted">
              Lo que paga al firmar. Si cubre el pactado, no hace falta financiar. No registra cobro.
            </span>
          </label>
        )}
        {restante > 0.009 && (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Cada
              </span>
              <select
                name="abono_frecuencia"
                value={abonoFrecuencia}
                onChange={(e) => {
                  const frecuencia = e.target.value as FrecuenciaAcuerdo;
                  setAbonoFrecuencia(frecuencia);
                  if (frecuencia === "semana") setAbonoEmpieza(anclaPorDefecto("semana", fechaHoy) ?? fechaHoy);
                  else if (frecuencia !== "dia" && frecuencia !== "domingo" && !abonoEmpieza) setAbonoEmpieza(fechaHoy);
                }}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              >
                {FRECUENCIAS_ACUERDO.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                {abonoFrecuencia === "domingo"
                  ? "Cuota domingo *"
                  : abonoFrecuencia === "semana"
                    ? "Cuota / semana *"
                    : abonoFrecuencia === "quincena"
                      ? "Cuota / quincena *"
                      : abonoFrecuencia === "mes"
                        ? "Cuota / mes *"
                        : abonoFrecuencia === "fecha"
                          ? "Monto (fecha)"
                          : "Cuota / día *"}
              </span>
              <input
                name="abono_cuota_diaria"
                type="number"
                step="0.01"
                min={abonoFrecuencia === "fecha" ? "0" : "0.01"}
                required={abonoFrecuencia !== "fecha"}
                value={abonoCuota}
                onChange={(e) => setAbonoCuota(e.target.value)}
                className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
              />
              <span className="text-xs text-muted">
                {abonoSoloDomingo
                  ? `Resta ${money(restante)} → ${money(Number(abonoCuota) || 0)} cada domingo, después de la letra atrasada. El paquete de domingos queda quieto hasta liquidar este abono.`
                  : `Resta ${money(restante)} → se cobra ${money(Number(abonoCuota) || 0)} en esa frecuencia, después de la letra.`}
              </span>
            </label>
            {(abonoFrecuencia === "dia" || abonoFrecuencia === "domingo") && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Empieza
                </span>
                <input
                  name="abono_empieza"
                  type="date"
                  value={abonoEmpieza}
                  onChange={(e) => setAbonoEmpieza(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
            )}
            {abonoFrecuencia === "semana" && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  Día de la semana
                </span>
                <select
                  value={diaSemanaDeAncla(abonoEmpieza)}
                  onChange={(e) => setAbonoEmpieza(fechaConDiaSemana(fechaHoy, Number(e.target.value)))}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                >
                  {DIAS_SEMANA.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <input type="hidden" name="abono_empieza" value={abonoEmpieza} />
              </label>
            )}
            {(abonoFrecuencia === "quincena" || abonoFrecuencia === "mes" || abonoFrecuencia === "fecha") && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                  {abonoFrecuencia === "fecha" ? "Fecha de cobro" : "Fecha ancla"}
                </span>
                <input
                  name="abono_empieza"
                  type="date"
                  value={abonoEmpieza}
                  onChange={(e) => setAbonoEmpieza(e.target.value)}
                  className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
                />
              </label>
            )}
          </>
        )}
        {restante <= 0.009 && abonoP > 0 && (
          <p className="text-sm text-verde sm:col-span-2">
            {puedeCobrar
              ? "Abono cubierto completo hoy."
              : "Abono cubierto en la entrega. Sin financiamiento."}
          </p>
        )}
      </section>

      <section className="grid grid-cols-1 gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2 lg:grid-cols-3">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted sm:col-span-2 lg:col-span-3">
          Extensión
        </h3>
        <p className="text-sm text-muted sm:col-span-2 lg:col-span-3">
          Opcional. Lo que paguen hoy queda cubierto. El restante se cobra con la cuota, igual que el abono, y entra a la cola cuando los planes de adelante llegan a cero.
        </p>
        <Select
          label="Motivo"
          name="extension_motivo"
          value={extMotivo}
          onChange={(e) => setExtMotivo(e.target.value as "" | MotivoExtension)}
          options={[
            { value: "", label: "Sin extensión" },
            ...MOTIVOS_EXTENSION.map((m) => ({ value: m.id, label: m.label })),
          ]}
        />
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Pactado
          </span>
          <input
            name="extension_pactado"
            type="number"
            step="0.01"
            min="0"
            placeholder="300"
            value={extPactado}
            onChange={(e) => {
              setExtPactado(e.target.value);
              if (puedeCobrar) {
                if (!extPagado) setExtPagado(e.target.value);
              } else if (!extEnEntrega) {
                setExtEnEntrega(e.target.value);
              }
            }}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
          />
        </label>
        {puedeCobrar ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Pagado hoy
            </span>
            <input
              name="extension_pagado"
              type="number"
              step="0.01"
              min="0"
              placeholder="150"
              value={extPagado}
              onChange={(e) => setExtPagado(e.target.value)}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
            />
            {extEntregaN > 0.009 && (
              <input type="hidden" name="extension_en_entrega" value={extEnEntrega} />
            )}
          </label>
        ) : (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              En entrega
            </span>
            <input
              name="extension_en_entrega"
              type="number"
              step="0.01"
              min="0"
              placeholder="150"
              value={extEnEntrega}
              onChange={(e) => setExtEnEntrega(e.target.value)}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none placeholder:text-faint focus:ring-2 focus:ring-ink/20"
            />
          </label>
        )}
        {(puedeCobrar ? extPay : extEntregaN) - extP > 0.009 && (
          <p className="text-sm text-rojo sm:col-span-2 lg:col-span-3">
            {puedeCobrar ? "Lo pagado" : "Lo de la entrega"} no puede pasar de lo pactado.
          </p>
        )}
        {extRestante <= 0.009 && extP > 0 && (puedeCobrar ? extPay : extEntregaN) - extP <= 0.009 && (
          <p className="text-sm text-verde sm:col-span-2 lg:col-span-3">
            {puedeCobrar ? "Extensión cubierta completa hoy." : "Extensión cubierta en la entrega."}
          </p>
        )}
        {extRestante > 0.009 && (
        <>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Cada
          </span>
          <select
            name="extension_frecuencia"
            value={extFrecuencia}
            onChange={(e) => {
              const frecuencia = e.target.value as FrecuenciaAcuerdo;
              setExtFrecuencia(frecuencia);
              if (frecuencia === "semana") setExtEmpieza(anclaPorDefecto("semana", fechaHoy) ?? fechaHoy);
              else if (frecuencia !== "dia" && frecuencia !== "domingo" && !extEmpieza) setExtEmpieza(fechaHoy);
            }}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          >
            {FRECUENCIAS_ACUERDO.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            {extFrecuencia === "domingo"
              ? "Cuota domingo"
              : extFrecuencia === "semana"
                ? "Cuota / semana"
                : extFrecuencia === "quincena"
                  ? "Cuota / quincena"
                  : extFrecuencia === "mes"
                    ? "Cuota / mes"
                    : extFrecuencia === "fecha"
                      ? "Monto (fecha)"
                      : "Cuota / día"}
          </span>
          <input
            name="extension_cuota"
            type="number"
            step="0.01"
            min="0"
            value={extCuota}
            onChange={(e) => setExtCuota(e.target.value)}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          />
          <span className="text-xs text-muted">
            Resta {money(extRestante)} → se cobra {money(Number(extCuota) || 0)} hasta liquidar.
          </span>
        </label>
        {(extFrecuencia === "dia" || extFrecuencia === "domingo") && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Empieza
            </span>
            <input
              name="extension_empieza"
              type="date"
              value={extEmpieza}
              onChange={(e) => setExtEmpieza(e.target.value)}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            />
          </label>
        )}
        {extFrecuencia === "dia" && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Los domingos
            </span>
            <input
              name="extension_cuota_domingo"
              type="number"
              step="0.01"
              min="0"
              value={extDomingo}
              onChange={(e) => setExtDomingo(e.target.value)}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            />
          </label>
        )}
        {extFrecuencia === "semana" && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              Día de la semana
            </span>
            <select
              value={diaSemanaDeAncla(extEmpieza)}
              onChange={(e) => setExtEmpieza(fechaConDiaSemana(fechaHoy, Number(e.target.value)))}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            >
              {DIAS_SEMANA.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
            <input type="hidden" name="extension_empieza" value={extEmpieza} />
          </label>
        )}
        {(extFrecuencia === "quincena" || extFrecuencia === "mes" || extFrecuencia === "fecha") && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
              {extFrecuencia === "fecha" ? "Fecha de cobro" : "Fecha ancla"}
            </span>
            <input
              name="extension_empieza"
              type="date"
              value={extEmpieza}
              onChange={(e) => setExtEmpieza(e.target.value)}
              className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
            />
          </label>
        )}
        </>
        )}
      </section>

      {puedeCobrar ? (
      <>
      {/* Entrada + prepago */}
      <section className="grid grid-cols-1 gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2 lg:grid-cols-3">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted sm:col-span-2 lg:col-span-3">
          Entrada y prepago
        </h3>
        <p className="text-sm text-muted sm:col-span-2 lg:col-span-3">
          De entrada debe <strong className="text-ink">Panapass {money(PANAPASS)}</strong>
          {cobraDomingo && !abonoSoloDomingo && (
            <>
              {" "}+ <strong className="text-ink">Domingos {money(totalDom)}</strong> ({diasN} × {money(cuotaN)})
            </>
          )}
          . Indicá cuánto paga hoy de cada rubro; puede adelantar letras o domingos.
          {abonoSoloDomingo && cobraDomingo && (
            <> El paquete de {diasN} × {money(cuotaN)} queda quieto hasta cubrir el abono.</>
          )}
        </p>

        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Panapass pagado hoy
          </span>
          <input
            name="panapass_pagado"
            type="number"
            step="0.01"
            min="0"
            max={PANAPASS}
            value={panapassPagado}
            onChange={(e) => setPanapassPagado(e.target.value)}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          />
          <span className="text-xs text-muted">Obligatorio para entregar el carro ({money(PANAPASS)})</span>
        </label>
        {!abonoSoloDomingo && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Domingos pagados hoy
          </span>
          <input
            name="domingos_pagado"
            type="number"
            step="0.01"
            min="0"
            max={totalDom}
            value={domingosPagado}
            onChange={(e) => setDomingosPagado(e.target.value)}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          />
        </label>
        )}
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Prepago letras (USD)
          </span>
          <input
            name="prepago_letras"
            type="number"
            step="0.01"
            min="0"
            value={prepagoLetras}
            onChange={(e) => setPrepagoLetras(e.target.value)}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          />
          {letraN > 0 && preL > 0 && (
            <span className="text-xs text-muted">≈ {(preL / letraN).toFixed(1)} letras a {money(letraN)}</span>
          )}
        </label>
        {!abonoSoloDomingo && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            Prepago domingos extra (USD)
          </span>
          <input
            name="prepago_domingos"
            type="number"
            step="0.01"
            min="0"
            value={prepagoDomingos}
            onChange={(e) => setPrepagoDomingos(e.target.value)}
            className="rounded-lg bg-surface px-3 py-2.5 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ink/20"
          />
        </label>
        )}
      </section>

      {/* Pago único */}
      <section className="grid grid-cols-1 gap-4 rounded-xl bg-surface p-5 ring-1 ring-line sm:grid-cols-2 lg:grid-cols-3">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted sm:col-span-2 lg:col-span-3">
          Comprobante de entrada (un solo pago)
        </h3>

        <div className="rounded-lg bg-surface-2 p-4 text-sm sm:col-span-2 lg:col-span-3">
          {desglose.length === 0 ? (
            <p className="text-muted">Sin montos de pago — solo se crea el contrato y los cargos.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {desglose.map((r) => (
                <li key={r.label} className="flex justify-between gap-4">
                  <span className="text-muted">{r.label}</span>
                  <span className="font-medium text-ink">{money(r.monto)}</span>
                </li>
              ))}
              <li className="mt-2 flex justify-between gap-4 border-t border-line pt-2">
                <span className="font-medium text-ink">Total a registrar</span>
                <span className="font-medium text-ink">{money(totalPago)}</span>
              </li>
            </ul>
          )}
        </div>

        {totalPago > 0.009 && (
          <>
            <Select
              label="Método *"
              name="metodo"
              required
              placeholder="Elegí…"
              defaultValue={ini("metodo")}
              options={[
                { value: "efectivo", label: "Efectivo (confirmado)" },
                { value: "tarjeta", label: "Tarjeta (confirmado)" },
                { value: "transferencia", label: "Transferencia (pendiente de conciliar)" },
              ]}
            />
            <Field label="Referencia / voucher" name="referencia" placeholder="Opcional" />
            <Field label="Notas del pago" name="pago_notas" placeholder="Opcional" />
          </>
        )}
      </section>
      </>
      ) : (
        <p className="rounded-xl bg-surface px-5 py-4 text-sm text-muted ring-1 ring-line">
          {avisoSinCobro}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending || carros.length === 0}
          className="rounded-lg bg-ink px-5 py-2.5 text-sm font-medium text-white hover:bg-black disabled:opacity-50"
        >
          {pending ? submittingLabel : submitLabel}
        </button>
        {carros.length === 0 && (
          <p className="text-sm text-ambar">No hay carros libres (todos tienen contrato activo).</p>
        )}
        {msg && <p className="text-sm text-verde">{msg}</p>}
        {err && <p className="text-sm text-rojo">{err}</p>}
      </div>
    </form>
  );
}
