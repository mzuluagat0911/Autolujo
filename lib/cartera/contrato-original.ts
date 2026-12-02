import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { enteroALetras, fechaContrato, plantillaDeContrato, type DatosContratoDoc, type PlantillaContrato } from "./contrato-documento";

/**
 * El Word que se descarga es el archivo del 22 oct 2026, con los datos del cliente
 * en los mismos huecos. En Descargas el nombre no coincide con la empresa:
 * contrato-autolujo.doc es Gold y contrato-gold.doc es Auto Lujo.
 */
const ARCHIVO: Record<PlantillaContrato, string> = {
  gold: "gold.docx",
  autolujo: "autolujo.docx",
  kowua: "kowua.docx",
  remate: "remate.docx",
};

const MUESTRA: Record<
  PlantillaContrato,
  {
    numero: string;
    nombre: string;
    cedula: string;
    placa: string;
    chasis: string;
    motor: string;
    carro: string;
    fecha: string;
    cuotas: string;
    cuotasNum: string;
    letraNota: string;
    letraNotaPalabras: string;
    letraDia: string;
    letraDiaPalabras: string;
    abonoFrase: string;
    panapass: string;
    /** Marca y modelo como están escritos en la carta de la hoja 13. */
    ficha: string;
    anio: string;
  }
> = {
  gold: {
    numero: "003014",
    nombre: "LUIS CARLOS ALVEO",
    cedula: "8-755-1707",
    placa: "ET8602",
    chasis: "MALB241CAVM434208",
    motor: "G4LASM630685",
    carro: "G18",
    fecha: "19 de septiembre de 2026",
    cuotas: "MIL DOSCIENTOS SETENTA Y CINCO",
    cuotasNum: "1275",
    letraNota: "38.00",
    letraNotaPalabras: "TREINTA Y OCHO",
    letraDia: "33.00",
    letraDiaPalabras: "TREINTA Y TRES",
    abonoFrase: "DOSCIENTOS CINCUENTA BALBOAS ($250)",
    panapass: "1300853",
    ficha: "Hyundai GRAND I10 SEDAN MANUAL",
    anio: "2027",
  },
  autolujo: {
    numero: "003038",
    nombre: "ELIO GEOVANI MORAN SANCHEZ",
    cedula: "8-504-616",
    placa: "EL1512",
    chasis: "LJD0AA29AR0242454",
    motor: "G4LACP1034775",
    carro: "86",
    fecha: "30 de septiembre de 2026",
    cuotas: "MIL DOSCIENTOS SETENTA Y CINCO",
    cuotasNum: "1275",
    letraNota: "35.00",
    letraNotaPalabras: "TREINTA Y CINCO",
    letraDia: "30.00",
    letraDiaPalabras: "TREINTA",
    abonoFrase: "CIEN BALBOAS ($100)",
    panapass: "1147351",
    ficha: "Kia SOLUTO MANUAL",
    anio: "2024",
  },
  kowua: {
    numero: "003044",
    nombre: "FRANCISCO OMAR GUARDIA MORALES",
    cedula: "8-738-1955",
    placa: "EK9356",
    chasis: "MALB241CARM211292",
    motor: "G4LAPM618592",
    carro: "175",
    fecha: "1 de octubre de 2026",
    cuotas: "MIL DOSCIENTOS SETENTA Y CINCO",
    cuotasNum: "1275",
    letraNota: "35.00",
    letraNotaPalabras: "TREINTA Y CINCO",
    letraDia: "30.00",
    letraDiaPalabras: "TREINTA",
    abonoFrase: "CIENTO CINCUENTA BALBOAS ($150)",
    panapass: "1145654",
    ficha: "Hyundai GRAND I 10 MANUAL",
    anio: "2024",
  },
  remate: {
    numero: "003029",
    nombre: "RICHARD ANTONIO MEZA PEREZ",
    cedula: "BD294054",
    placa: "CN9033",
    chasis: "MALA741CAKM327714",
    motor: "G4LAJM941921",
    carro: "35",
    fecha: "25 de septiembre de 2026",
    cuotas: "TRESCIENTOS SESENTA Y CINCO",
    cuotasNum: "365",
    letraNota: "30.00",
    letraNotaPalabras: "TREINTA",
    letraDia: "25.00",
    letraDiaPalabras: "VEINTICINCO",
    abonoFrase: "DOSCIENTOS BALBOAS ($200)",
    panapass: "954032",
    ficha: "Hyundai GRAND I 10 MANUAL",
    anio: "2020",
  },
};

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

type Parrafo = {
  xml: string;
  start: number;
  end: number;
  deleted?: boolean;
  insertAfter?: string[];
};

function dec(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function textoDe(xml: string): string {
  return [...xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => dec(m[1])).join("");
}

function mapTextos(xml: string, fn: (texto: string) => string): string {
  return xml.replace(/<w:t(\b[^>]*)>([\s\S]*?)<\/w:t>/g, (full, attrs: string, body: string) => {
    const actual = dec(body);
    const nuevo = fn(actual);
    if (nuevo === actual) return full;
    let a = attrs;
    if ((nuevo.startsWith(" ") || nuevo.endsWith(" ")) && !a.includes("xml:space")) {
      a += ' xml:space="preserve"';
    }
    return `<w:t${a}>${esc(nuevo)}</w:t>`;
  });
}

/** Cambia un texto dentro de cada recuadro, sin tocar la letra ni la negrita de alrededor. */
function reemplazarToken(xml: string, viejo: string, nuevo: string): string {
  if (!viejo || viejo === nuevo) return xml;
  return mapTextos(xml, (t) => {
    if (!t.includes(viejo)) return t;
    let out = "";
    let i = 0;
    while (i < t.length) {
      const at = t.indexOf(viejo, i);
      if (at < 0) {
        out += t.slice(i);
        break;
      }
      if (t[at - 1] === "$") {
        out += t.slice(i, at + viejo.length);
        i = at + viejo.length;
        continue;
      }
      out += t.slice(i, at) + nuevo;
      i = at + viejo.length;
    }
    return out;
  });
}

function ponerTrasEtiqueta(xml: string, etiqueta: RegExp, valor: string): string {
  const parts = [...xml.matchAll(/<w:t(\b[^>]*)>([\s\S]*?)<\/w:t>/g)];
  for (let i = 0; i < parts.length; i++) {
    const t = dec(parts[i][2]);
    if (!etiqueta.test(t.trim())) continue;
    const resto = t.trim().replace(etiqueta, "").trim();
    if (!resto) {
      for (let j = i + 1; j < parts.length; j++) {
        if (!dec(parts[j][2]).trim()) continue;
        const previo = parts[j][0];
        const at = xml.indexOf(previo);
        if (at < 0) return xml;
        const reemplazo = `<w:t${parts[j][1]}>${esc(valor)}</w:t>`;
        return xml.slice(0, at) + reemplazo + xml.slice(at + previo.length);
      }
      return xml;
    }
    const marca = parts[i][0];
    const at = xml.indexOf(marca);
    if (at < 0) return xml;
    const corte = t.search(etiqueta);
    const hallado = t.match(etiqueta);
    if (corte < 0 || !hallado) return xml;
    const nuevo = t.slice(0, corte + hallado[0].length) + valor;
    return xml.slice(0, at) + `<w:t${parts[i][1]}>${esc(nuevo)}</w:t>` + xml.slice(at + marca.length);
  }
  return xml;
}

function ponerReferencia(xml: string, n: number, valor: string): string {
  let vioNumero = false;
  let vioValor = false;
  return mapTextos(xml, (t) => {
    if (!t.trim()) return t;
    if (!vioNumero && /^\d+\s*$/.test(t.trim())) {
      vioNumero = true;
      return t.replace(/\d+/, String(n));
    }
    if (vioNumero && !vioValor) {
      vioValor = true;
      return valor;
    }
    if (!vioNumero && /^\d+\s+\S/.test(t.trim())) {
      vioNumero = true;
      vioValor = true;
      return `${n} ${valor}`;
    }
    return t;
  });
}

function fechaEnDias(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} días del mes de ${MESES[m - 1]} del ${y}`;
}

function diasDeMuestra(fecha: string): string | null {
  const m = fecha.match(/^(\d+)\s+de\s+(\S+)\s+de\s+(\d{4})$/i);
  if (!m) return null;
  return `${m[1]} días del mes de ${m[2]} del ${m[3]}`;
}

function monto(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function referenciasDe(texto: string | null): string[] {
  if (!texto) return [];
  return texto
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^\d+\.\s*/, "").replace(/\s*—\s*/g, "-"));
}

function editarParrafos(xml: string, fn: (lista: Parrafo[]) => void): string {
  const re = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  const lista: Parrafo[] = [...xml.matchAll(re)].map((m) => ({
    xml: m[0],
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
  }));
  fn(lista);
  let out = "";
  let cursor = 0;
  for (const p of lista) {
    out += xml.slice(cursor, p.start);
    if (!p.deleted) out += p.xml;
    for (const extra of p.insertAfter ?? []) out += extra;
    cursor = p.end;
  }
  return out + xml.slice(cursor);
}

function resaltarPasos(xml: string): string {
  return xml.replace(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g, (run) => {
    const m = run.match(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/);
    if (!m) return run;
    const t = dec(m[1]).trim();
    if (t !== "Paso 1:" && t !== "Paso 2:") return run;
    if (run.includes("w:highlight")) return run;
    if (run.includes("</w:rPr>")) return run.replace("</w:rPr>", '<w:highlight w:val="yellow"/></w:rPr>');
    return run.replace(/(<w:r\b[^>]*>)/, '$1<w:rPr><w:highlight w:val="yellow"/></w:rPr>');
  });
}

function rellenar(xml: string, d: DatosContratoDoc, cual: PlantillaContrato): string {
  const m = MUESTRA[cual];
  const nombre = d.nombre.trim().toUpperCase();
  const cedula = (d.cedula || "—").trim();
  const dir = [d.provincia, d.direccion].filter(Boolean).join(". ") || "—";
  const dias = d.diasDomingos > 0 ? d.diasDomingos : 3;
  const cuotaDom = d.cuotaDomingo > 0 ? d.cuotaDomingo : 30;
  const jornada = d.cobraDomingo && !(d.cuotaDomingo > 0.009) ? "L-D" : "L-S";
  const letraLista = Math.round((d.letraDiaria + (d.descuentoPuntual || 0)) * 100) / 100;
  const refs = referenciasDe(d.referencias);
  const numero = d.numeroContrato?.trim()
    ? /^\d+$/.test(d.numeroContrato.trim())
      ? d.numeroContrato.trim().padStart(6, "0")
      : d.numeroContrato.trim()
    : null;
  const fechaNueva = fechaContrato(d.fechaInicio);
  const diasNuevos = fechaEnDias(d.fechaInicio);
  const diasViejos = diasDeMuestra(m.fecha);

  let out = editarParrafos(xml, (lista) => {
    const iRef = lista.findIndex((p) => /Referencias Familiares/i.test(textoDe(p.xml)));
    const iDir = lista.findIndex((p, i) => i > iRef && /Direcci[oó]n:/i.test(textoDe(p.xml)));
    const huecos: number[] = [];
    if (iRef >= 0 && iDir > iRef) {
      for (let i = iRef + 1; i < iDir; i++) {
        if (/^\d+\s+\S/.test(textoDe(lista[i].xml).trim())) huecos.push(i);
      }
    }
    const usar = refs.length ? refs : ["—"];
    for (let i = 0; i < usar.length && i < huecos.length; i++) {
      lista[huecos[i]].xml = ponerReferencia(lista[huecos[i]].xml, i + 1, usar[i]);
    }
    if (usar.length > huecos.length && huecos.length) {
      const base = lista[huecos[huecos.length - 1]].xml;
      lista[huecos[huecos.length - 1]].insertAfter = usar
        .slice(huecos.length)
        .map((valor, k) => ponerReferencia(base, huecos.length + k + 1, valor));
    }
    for (let i = usar.length; i < huecos.length; i++) lista[huecos[i]].deleted = true;

    for (const p of lista) {
      if (p.deleted) continue;
      const texto = textoDe(p.xml);
      if (/^Primeros \d+/.test(texto.trim())) {
        p.xml = mapTextos(p.xml, (t) =>
          /^Primeros \d+/.test(t.trim()) ? `Primeros ${dias} domingos: $${monto(cuotaDom)}` : t,
        );
      }
      if (texto.includes("Letra por dia")) {
        p.xml = ponerTrasEtiqueta(p.xml, /^Letra por dia:\s*$/i, d.letraDiaria.toFixed(2));
        p.xml = mapTextos(p.xml, (t) => (/^\s*L-[SD]\s*$/.test(t) ? ` ${jornada}` : t));
        p.xml = ponerTrasEtiqueta(p.xml, /^Carro:\s*$/i, d.carro);
      }
      p.xml = ponerTrasEtiqueta(p.xml, /^Celular:\s*$/i, d.celular || "—");
      p.xml = ponerTrasEtiqueta(p.xml, /^Direcci[oó]n:\s*$/i, dir);
      p.xml = ponerTrasEtiqueta(p.xml, /^Afiliaci[oó]n Inicial:\s*$/i, `B/${monto(d.abono)}`);
      p.xml = ponerTrasEtiqueta(p.xml, /^Marca:\s*$/i, d.marca);
      p.xml = ponerTrasEtiqueta(p.xml, /^Tipo:\s*$/i, d.tipo);
      p.xml = ponerTrasEtiqueta(p.xml, /^Modelo:\s*$/i, d.modelo);
      p.xml = ponerTrasEtiqueta(p.xml, /^A[nñ]o:\s*$/i, d.anio);
      p.xml = ponerTrasEtiqueta(p.xml, /^Color:\s*$/i, d.color);
      // La carta de tránsito repite marca, modelo y año en su propia frase.
      // La ficha de arriba sí se actualizaba; esta frase se quedaba con el carro de muestra.
      if (/por el vehículo/i.test(texto) && /\ba[nñ]o\b/i.test(texto)) {
        const marcaModelo = [d.marca, d.modelo]
          .map((s) => String(s ?? "").trim())
          .filter((s) => s && s !== "—")
          .join(" ");
        if (marcaModelo) p.xml = reemplazarToken(p.xml, m.ficha, marcaModelo);
        if (d.anio && d.anio !== "—") p.xml = reemplazarToken(p.xml, m.anio, d.anio);
      }
      if (numero && texto.includes("CONTRATO DE ARRENDAMIENTO")) {
        p.xml = reemplazarToken(p.xml, m.numero, numero);
      }
      if (texto.includes("PANAPASS")) {
        p.xml = reemplazarToken(p.xml, m.panapass, (d.panapass || "").trim());
      }
    }
  });

  out = reemplazarToken(out, m.abonoFrase, `${enteroALetras(Math.round(d.abono))} BALBOAS ($${monto(d.abono)})`);
  out = reemplazarToken(out, `# ${m.carro}`, `# ${d.carro}`);
  out = reemplazarToken(out, `${m.letraNotaPalabras} BALBOAS`, "%%LETRA_NOTA%%");
  out = reemplazarToken(out, `(${m.letraNota})`, "%%LETRA_NOTA_N%%");
  out = reemplazarToken(out, `${m.letraDiaPalabras} BALBOAS`, "%%LETRA_DIA%%");
  out = reemplazarToken(out, `(${m.letraDia})`, "%%LETRA_DIA_N%%");
  out = reemplazarToken(out, "%%LETRA_NOTA%%", `${enteroALetras(Math.round(letraLista))} BALBOAS`);
  out = reemplazarToken(out, "%%LETRA_NOTA_N%%", `(${letraLista.toFixed(2)})`);
  out = reemplazarToken(out, "%%LETRA_DIA%%", `${enteroALetras(Math.round(d.letraDiaria))} BALBOAS`);
  out = reemplazarToken(out, "%%LETRA_DIA_N%%", `(${d.letraDiaria.toFixed(2)})`);
  const descuento = Math.round((d.descuentoPuntual || 0) * 100) / 100;
  out = reemplazarToken(out, "CINCO DOLARES ($5.00)", `${enteroALetras(Math.round(descuento))} DOLARES ($${descuento.toFixed(2)})`);
  if (d.numCuotas != null && d.numCuotas > 0) {
    out = reemplazarToken(out, m.cuotas, enteroALetras(d.numCuotas));
    out = reemplazarToken(out, `(${m.cuotasNum})`, `(${d.numCuotas})`);
  }
  out = reemplazarToken(out, m.nombre, nombre);
  out = reemplazarToken(out, m.cedula, cedula);
  out = reemplazarToken(out, m.placa, d.placa);
  out = reemplazarToken(out, m.chasis, d.chasis);
  out = reemplazarToken(out, m.motor, d.motor);
  out = reemplazarToken(out, m.fecha, fechaNueva);
  if (diasViejos) out = reemplazarToken(out, diasViejos, diasNuevos);
  const emision = d.fechaEmision || d.fechaInicio;
  if (fechaEnDias(emision) !== diasNuevos) {
    out = editarParrafos(out, (lista) => {
      for (const p of lista) {
        if (textoDe(p.xml).includes("Para constancia de aceptación")) {
          p.xml = reemplazarToken(p.xml, diasNuevos, fechaEnDias(emision));
        }
      }
    });
  }
  if (d.genero === "f") {
    out = reemplazarToken(out, "varón", "mujer");
    out = reemplazarToken(out, "panameño", "panameña");
  }
  return acomodarForma(compactarHuecos(resaltarPasos(out)));
}

function vacio(xml: string): boolean {
  return !textoDe(xml).trim() && !xml.includes("<w:drawing") && !/w:type="page"/.test(xml);
}

function esRaya(texto: string): boolean {
  const limpia = texto.replace(/\s/g, "");
  return limpia.length >= 8 && /^_+$/.test(limpia);
}

const LINEA = ' w:line="276" w:lineRule="auto"';

function planoTitulo(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
}

/** ¿Seguimos en PRIMERA…DÉCIMA? (antes de DÉCIMA PRIMERA). */
function marcarPrimerasDiez(plano: string, actual: boolean): boolean {
  if (/^DECIMA\s+(PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|SEPTIMA|OCTAVA|NOVENA)\b/.test(plano)) {
    return false;
  }
  if (/^(UNDECIMA|VIGESIMA|TRIGESIMA|CUATRIGESIMA|CUATROGESIMA|QUINCUAGESIMA|QUICUAGESIMA)\b/.test(plano)) {
    return false;
  }
  if (/^(PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|SEPTIMA|OCTAVA|NOVENA)\b/.test(plano)) {
    return true;
  }
  // Solo "DÉCIMA" / "DECIMA", no "DÉCIMA PRIMERA…"
  if (/^DECIMA\b/.test(plano) && !/^DECIMA\s+\w/.test(plano)) return true;
  return actual;
}

/** El aire de contrato-KW·182. En las primeras 10 cláusulas se aprieta para que las firmas quepan en una hoja. */
function spacingDeReferencia(texto: string, enCuerpo: boolean, primerasDiez: boolean): string {
  const t = texto.trim();
  const p = planoTitulo(t);
  if (!enCuerpo) {
    if (/^CONTRATO DE ARRENDAMIENTO/.test(p)) return `<w:spacing w:after="280"${LINEA}/>`;
    if (/^\d+\s+\S/.test(t)) return `<w:spacing w:after="40"${LINEA}/>`;
    return `<w:spacing w:after="60"${LINEA}/>`;
  }
  // PRIMERA → DÉCIMA: sin aire entre párrafos (firmas al pie de la misma hoja).
  if (primerasDiez) {
    if (/^NOTA\b/.test(p)) return `<w:spacing w:before="40" w:after="0"${LINEA}/>`;
    if (/^(PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|SEPTIMA|OCTAVA|NOVENA|DECIMA)\b/.test(p)) {
      return `<w:spacing w:before="60" w:after="0"${LINEA}/>`;
    }
    return `<w:spacing w:before="0" w:after="0"${LINEA}/>`;
  }
  if (/^NOTA\b/.test(p)) return `<w:spacing w:before="200" w:after="140"${LINEA}/>`;
  if (/^(PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|SEPTIMA|OCTAVA|NOVENA|DECIMA|VIGESIMA|TRIGESIMA|CUATRIGESIMA|QUINCUAGESIMA|QUICUAGESIMA)\b/.test(p)) {
    return `<w:spacing w:before="240" w:after="80"${LINEA}/>`;
  }
  return `<w:spacing w:after="140"${LINEA}/>`;
}

/** Quita los párrafos vacíos del archivo convertido y copia el aire del contrato de referencia. */
function compactarHuecos(xml: string): string {
  return editarParrafos(xml, (lista) => {
    let enCuerpo = false;
    let primerasDiez = false;
    for (const p of lista) {
      if (vacio(p.xml)) {
        p.deleted = true;
        continue;
      }
      const texto = textoDe(p.xml).trim();
      if (/^Entre los suscritos/i.test(texto)) enCuerpo = true;
      if (/w:type="page"/.test(p.xml) && !texto) continue;
      const plano = planoTitulo(texto);
      if (enCuerpo) primerasDiez = marcarPrimerasDiez(plano, primerasDiez);
      p.xml = ponerSpacing(p.xml, spacingDeReferencia(texto, enCuerpo, primerasDiez));
    }
  });
}

function ponerSpacing(xml: string, spacing: string): string {
  if (/<w:spacing\b/.test(xml)) return xml.replace(/<w:spacing\b[^>]*\/>/, spacing);
  if (/<w:pPr\b/.test(xml)) return xml.replace(/<w:pPr\b([^>]*)>/, `<w:pPr$1>${spacing}`);
  return xml.replace(/<w:p\b([^>]*)>/, `<w:p$1><w:pPr>${spacing}</w:pPr>`);
}

const SIN_AIRE = '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>';
const AIRE_CARTA = '<w:spacing w:before="160" w:after="240" w:line="312" w:lineRule="auto"/>';
const AIRE_PODER = '<w:spacing w:before="200" w:after="280" w:line="312" w:lineRule="auto"/>';
const AIRE_CONTACTO = '<w:spacing w:before="280" w:after="200" w:line="276" w:lineRule="auto"/>';

function ponerAlineacion(xml: string, val: "left" | "center"): string {
  const jc = `<w:jc w:val="${val}"/>`;
  const sinSangria = xml.replace(/<w:ind\b[^>]*\/>/g, "").replace(/<w:ind\b[^>]*>[\s\S]*?<\/w:ind>/g, "");
  if (/<w:jc\b/.test(sinSangria)) return sinSangria.replace(/<w:jc\b[^>]*\/>/, jc);
  if (/<w:pPr\b/.test(sinSangria)) return sinSangria.replace(/<w:pPr\b([^>]*)>/, `<w:pPr$1>${jc}`);
  return sinSangria.replace(/<w:p\b([^>]*)>/, `<w:p$1><w:pPr>${jc}</w:pPr>`);
}

function prefijarTexto(xml: string, prefijo: string): string {
  let puesto = false;
  return mapTextos(xml, (t) => {
    if (puesto || !t.trim()) return t;
    puesto = true;
    return `${prefijo}${t.replace(/^\s+/, "")}`;
  });
}

function quitarHyperlink(xml: string): string {
  return mapTextos(xml, (t) =>
    t.replace(/HYPERLINK\s+"[^"]*"\s*\\h\s*/gi, "").replace(/[ \t]{2,}/g, " "),
  );
}

/** El trámite que venía pegado al anterior sale en su propio párrafo. */
function partirPoder(xml: string): [string, string] | null {
  const marcas = ["Reclamar documentación", "Realizar todos los trámites"];
  const runs = [...xml.matchAll(/<w:r\b[^>]*\/>|<w:r\b[^>]*>[\s\S]*?<\/w:r>/g)];
  const corte = runs.find((r) => {
    const t = [...r[0].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => dec(m[1])).join("").trim();
    return marcas.some((marca) => t.startsWith(marca));
  });
  if (!corte || corte.index == null || corte.index < 1) return null;
  const abierto = xml.match(/^<w:p\b[^>]*>/)?.[0] ?? "<w:p>";
  const pPr = xml.match(/<w:pPr[\s\S]*?<\/w:pPr>/)?.[0] ?? "";
  const fin = xml.lastIndexOf("</w:p>");
  return [
    `${xml.slice(0, corte.index)}</w:p>`,
    `${abierto}${pPr}${xml.slice(corte.index, fin)}</w:p>`,
  ];
}

function esFichaCarro(t: string): boolean {
  return /^(Placa\b|Certificado de Operaci[oó]n\s*:|Marca\s*:|No\.?\s*Chasis\s*:|No\.?\s*Motor\s*:|Tipo\s*:|Modelo\s*:|A[nñ]o\s*:|Color\s*:)/i.test(t);
}

function esClausula(t: string): boolean {
  return /^(NOTA\b|PAR[AÁ]GRAFO\b|PRIMERA\b|SEGUNDA\b|TERCERA\b|CUARTA\b|QUINTA\b|SEXTA\b|S[EÉ]PTIMA\b|OCTAVA\b|NOVENA\b|D[EÉ]CIMA\b|DECIMA\b|VIG[EÉ]SIMA\b|TRIG[EÉ]SIMA\b|CUATRIG[EÉ]SIMA\b|CUATROG[EÉ]SIMA\b|QUICUAG[EÉ]SIMA\b)/i.test(t);
}

/** Viñetas, números, aire de las cartas y la ficha del carro pegada a la izquierda. */
function acomodarForma(xml: string): string {
  return editarParrafos(xml, (lista) => {
    let zona: "" | "decima-espera" | "decima" | "causas-intro" | "causas" | "cartas" | "contacto" = "";
    let nMulta = 0;
    let vioFirma = false;
    let enPoder = false;
    for (const p of lista) {
      if (p.deleted) continue;
      let t = textoDe(p.xml).replace(/\s+/g, " ").trim();
      if (!t) continue;
      if (/HYPERLINK/i.test(t)) {
        p.xml = quitarHyperlink(p.xml);
        t = textoDe(p.xml).replace(/\s+/g, " ").trim();
      }
      if (/^ARRENDATARIO$/i.test(t)) vioFirma = true;
      if (vioFirma && /^Panam[aá],/i.test(t)) zona = "cartas";
      if (/^(CONTACTO OFICINA|CUENTAS BANCARIAS PARA PAGOS)\b/i.test(t)) zona = "contacto";

      if (/^D[EÉ]CIMA PRIMERA\b/i.test(t)) {
        zona = "decima-espera";
        nMulta = 0;
        continue;
      }
      if (zona === "decima-espera") {
        if (/siguientes multas/i.test(t)) zona = "decima";
        continue;
      }
      if (zona === "decima" && (/^NOTA\b/i.test(t) || /^D[EÉ]CIMA SEGUNDA\b/i.test(t))) zona = "";
      if (/^CUATRIG[EÉ]SIMA QUINTA\b/i.test(t)) {
        zona = "causas-intro";
        continue;
      }
      if (zona === "causas-intro" && /^Las partes acuerdan/i.test(t)) {
        zona = "causas";
        continue;
      }
      if (zona === "causas" && /^CUATRIG[EÉ]SIMA SEXTA\b/i.test(t)) zona = "";

      const eraPoder = enPoder;
      if (/siguientes trámites\s*:?\s*$/i.test(t) || /no se limita a\s*:?\s*$/i.test(t)) enPoder = true;
      if (/^El poder\b/i.test(t) || /^Autorizo expresamente/i.test(t)) enPoder = false;
      if (eraPoder && enPoder) {
        const partes = partirPoder(p.xml);
        const aire = (xml: string) => ponerAlineacion(ponerSpacing(xml, AIRE_PODER), "left");
        if (partes) {
          p.xml = aire(partes[0]);
          p.insertAfter = [aire(partes[1])];
        } else {
          p.xml = aire(p.xml);
        }
        continue;
      }

      if (esFichaCarro(t)) {
        p.xml = ponerAlineacion(ponerSpacing(p.xml, SIN_AIRE), "left");
        continue;
      }
      if (/^(NORTE|SUR|ESTE|OESTE)\s*:/i.test(t)) {
        p.xml = ponerAlineacion(ponerSpacing(prefijarTexto(p.xml, "• "), SIN_AIRE), "left");
        continue;
      }
      if (
        /^Acepta el arrendatario que está totalmente prohibido bloquear/i.test(t) ||
        /^En caso de que la compañía incurra en gastos de desplazamiento/i.test(t)
      ) {
        p.xml = ponerAlineacion(ponerSpacing(prefijarTexto(p.xml, "• "), SIN_AIRE), "left");
        continue;
      }
      if (zona === "decima" && !esClausula(t)) {
        const base = mapTextos(p.xml, (x) => x.replace(/^:\s*/, ""));
        if (nMulta >= 14) {
          p.xml = base;
          continue;
        }
        nMulta += 1;
        p.xml = ponerAlineacion(prefijarTexto(base, `${nMulta}. `), "left");
        continue;
      }
      if (zona === "causas" && !esClausula(t)) {
        p.xml = ponerAlineacion(ponerSpacing(prefijarTexto(p.xml, "• "), SIN_AIRE), "left");
        continue;
      }
      if (/^(Paz y salvo|No tener|No ser parte)\b/i.test(t)) {
        p.xml = ponerAlineacion(ponerSpacing(prefijarTexto(p.xml, "• "), SIN_AIRE), "left");
        continue;
      }
      if (zona === "cartas") {
        p.xml = ponerSpacing(p.xml, AIRE_CARTA);
        continue;
      }
      if (zona === "contacto" && !/^NO TIENE/i.test(t)) {
        p.xml = ponerSpacing(p.xml, AIRE_CONTACTO);
      }
    }
  });
}

type RolFirma = "cliente" | "luis" | "carolina";

function rolDeRaya(lista: Parrafo[], i: number): RolFirma | null {
  if (!esRaya(textoDe(lista[i].xml))) return null;
  let vistos = 0;
  for (let j = i + 1; j < lista.length && vistos < 4; j++) {
    const t = textoDe(lista[j].xml).trim();
    if (!t) continue;
    vistos += 1;
    if (esRaya(t) || t.length > 80) break;
    if (/^ARRENDATARIO$/i.test(t)) return "cliente";
    if (/^ARRENDADOR$/i.test(t)) return "luis";
    if (/^TESTIGO$/i.test(t)) return "carolina";
  }
  return null;
}

type PngFirma = { data: Uint8Array; cx: number; cy: number };

/** Misma altura que en el contrato de referencia. El ancho no se aplasta. */
function pngDeFirma(nombre: string, pulgadas: number): PngFirma | null {
  const ruta = join(process.cwd(), "lib/cartera/contratos/firmas", nombre);
  if (!existsSync(ruta)) return null;
  const crudo = readFileSync(ruta);
  const w = crudo.readUInt32BE(16);
  const h = crudo.readUInt32BE(20);
  if (!w || !h) return null;
  const data = new Uint8Array(crudo.byteLength);
  data.set(crudo);
  const alto = pulgadas * 914400;
  return { data, cx: Math.round(alto * (w / h)), cy: Math.round(alto) };
}

const FORMA_FIRMA_CLIENTE =
  '<w:spacing w:before="1200" w:after="40" w:line="276" w:lineRule="auto"/>';
const FORMA_IMAGEN = '<w:jc w:val="left"/><w:spacing w:before="120" w:after="40" w:line="2800" w:lineRule="atLeast"/>';

function formaDeImagen(cy: number): string {
  const linea = Math.round((cy / 914400) * 1440) + 80;
  return `<w:jc w:val="left"/><w:spacing w:before="120" w:after="40" w:line="${linea}" w:lineRule="atLeast"/>`;
}
const FORMA_NOMBRE =
  '<w:keepNext/><w:spacing w:after="40" w:line="276" w:lineRule="auto"/>';
const FORMA_ROL =
  '<w:spacing w:after="40" w:line="276" w:lineRule="auto"/>';

function conForma(xml: string, forma: string): string {
  const pPr = `<w:pPr>${forma}</w:pPr>`;
  if (/<w:pPr[\s>]/.test(xml)) return xml.replace(/<w:pPr\b[^>]*\/>|<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/, pPr);
  return xml.replace(/<w:p\b([^>]*)>/, `<w:p$1>${pPr}`);
}

function formarBloque(xml: string, cual: "cliente" | "nombre" | "rol"): string {
  const forma = cual === "cliente" ? FORMA_FIRMA_CLIENTE : cual === "rol" ? FORMA_ROL : FORMA_NOMBRE;
  const formado = conForma(xml, forma);
  return mapTextos(formado, (t) => t.replace(/^\s+/, ""));
}

function parrafoConImagen(
  rId: string,
  nombre: string,
  docId: number,
  cx: number,
  cy: number,
  forma = FORMA_IMAGEN,
): string {
  const a = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const pic = "http://schemas.openxmlformats.org/drawingml/2006/picture";
  return `<w:p><w:pPr>${forma}</w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docId}" name="${esc(nombre)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${a}" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="${a}"><a:graphicData uri="${pic}"><pic:pic xmlns:pic="${pic}"><pic:nvPicPr><pic:cNvPr id="${docId}" name="${esc(nombre)}"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

type MediosContrato = { id: string; archivo: string; data: Uint8Array };

function pegarFirmas(xml: string): { xml: string; medios: MediosContrato[] } {
  const luis = pngDeFirma("firma-luis.png", 1.85);
  const carolina = pngDeFirma("firma-carolina.png", 0.85);
  const yappy = pngDeFirma("logo-yappy.png", 0.48);
  const medios: MediosContrato[] = [];
  if (luis) medios.push({ id: "rIdFirmaLuis", archivo: "word/media/firma-luis.png", data: luis.data });
  if (carolina) medios.push({ id: "rIdFirmaCarolina", archivo: "word/media/firma-carolina.png", data: carolina.data });
  if (yappy) medios.push({ id: "rIdLogoYappy", archivo: "word/media/logo-yappy.png", data: yappy.data });
  let docId = 1;
  const out = editarParrafos(xml, (lista) => {
    lista.forEach((p, i) => {
      if (/^NO TIENE( YAPPY)?$/i.test(textoDe(p.xml).trim())) {
        let puesto = false;
        const frase = ponerAlineacion(
          ponerSpacing(
            mapTextos(p.xml, (t) => {
              if (!t.trim()) return t;
              if (puesto) return "";
              puesto = true;
              return "NO TENEMOS";
            }),
            '<w:spacing w:before="200" w:after="40" w:line="276" w:lineRule="auto"/>',
          ),
          "center",
        );
        if (yappy) {
          const linea = Math.round((yappy.cy / 914400) * 1440) + 40;
          const forma = `<w:jc w:val="center"/><w:spacing w:before="40" w:after="420" w:line="${linea}" w:lineRule="atLeast"/>`;
          p.xml = frase;
          p.insertAfter = [parrafoConImagen("rIdLogoYappy", "Yappy", docId, yappy.cx, yappy.cy, forma)];
          docId += 1;
        } else {
          const forma = '<w:jc w:val="center"/><w:spacing w:before="40" w:after="420"/>';
          p.xml = frase;
          p.insertAfter = [`<w:p><w:pPr>${forma}</w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Yappy</w:t></w:r></w:p>`];
        }
        return;
      }
      const rol = rolDeRaya(lista, i);
      if (!rol) return;
      for (let k = i - 1; k >= 0 && vacio(lista[k].xml); k--) lista[k].deleted = true;
      let vistos = 0;
      for (let j = i + 1; j < lista.length && vistos < 4; j++) {
        if (vacio(lista[j].xml)) {
          lista[j].deleted = true;
          continue;
        }
        const t = textoDe(lista[j].xml).trim();
        if (!t || esRaya(t)) break;
        vistos += 1;
        const esRol = /^(ARRENDATARIO|ARRENDADOR|TESTIGO)$/i.test(t);
        lista[j].xml = formarBloque(lista[j].xml, esRol ? "rol" : "nombre");
        if (esRol) break;
      }
      if (rol === "cliente") {
        p.xml = formarBloque(p.xml, "cliente");
        return;
      }
      const firma = rol === "luis" ? luis : carolina;
      const id = rol === "luis" ? "rIdFirmaLuis" : "rIdFirmaCarolina";
      const nombre = rol === "luis" ? "Firma de Luis Hernando Cogua" : "Firma de Diana Carolina Castañeda";
      if (!firma) {
        p.xml = formarBloque(p.xml, "cliente");
        return;
      }
      p.xml = parrafoConImagen(id, nombre, docId, firma.cx, firma.cy, formaDeImagen(firma.cy));
      docId += 1;
    });
  });
  return { xml: out, medios: docId > 1 ? medios : [] };
}

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function htmlDeParrafo(p: string, imagenes: Map<string, string>): string {
  const jc = p.match(/<w:jc\b[^>]*w:val="([^"]+)"/)?.[1] ?? "";
  const align = jc === "center" ? "center" : jc === "right" ? "right" : jc === "both" ? "justify" : "left";
  const ind = p.match(/<w:ind\b[^>]*\/?>/)?.[0] ?? "";
  const left = Number(ind.match(/w:left="(\d+)"/)?.[1] ?? 0);
  const sangria = Number(ind.match(/w:first-line="(-?\d+)"/)?.[1] ?? 0);
  const antes = Number(p.match(/<w:spacing\b[^>]*w:before="(\d+)"/)?.[1] ?? 0);
  const despues = Number(p.match(/<w:spacing\b[^>]*w:after="(\d+)"/)?.[1] ?? 0);
  const runs = [...p.matchAll(/<w:r\b[^>]*\/>|<w:r\b[^>]*>[\s\S]*?<\/w:r>/g)];
  let inner = "";
  let corte = false;
  const altoImg = Math.round(Number(p.match(/\bcy="(\d+)"/)?.[1] ?? 0) / 914400 * 96) || 74;
  for (const embed of p.matchAll(/r:embed="([^"]+)"/g)) {
    const src = imagenes.get(embed[1]);
    if (src) inner += `<img src="${src}" alt="" style="height:${altoImg}px;width:auto;display:block"/>`;
  }
  for (const run of runs) {
    const xml = run[0];
    const rpr = xml.match(/<w:rPr[\s\S]*?<\/w:rPr>/)?.[0] ?? "";
    const bold = /<w:b\b/.test(rpr) && !/<w:b\b[^>]*w:val="(?:false|0|off)"/.test(rpr);
    const sz = Number(rpr.match(/<w:sz\b[^>]*w:val="(\d+)"/)?.[1] ?? 0);
    const amarillo = /<w:highlight\b[^>]*w:val="yellow"/.test(rpr);
    const estilo = [
      bold ? "font-weight:700" : "",
      sz ? `font-size:${sz / 2}pt` : "",
      amarillo ? "background:#ffff00" : "",
    ].filter(Boolean).join(";");
    let chunk = "";
    for (const b of xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:br\b([^>]*?)\/>|<w:tab\b[^>]*?\/>/g)) {
      if (b[0].startsWith("<w:br")) {
        if (/type="page"/.test(b[2] ?? "")) corte = true;
        else chunk += "<br>";
      } else if (b[0].startsWith("<w:tab")) {
        chunk += "&emsp;";
      } else {
        chunk += escHtml(dec(b[1] ?? ""));
      }
    }
    if (!chunk) continue;
    inner += estilo ? `<span style="${estilo}">${chunk}</span>` : chunk;
  }
  const estiloP = [
    `text-align:${align}`,
    `margin:${Math.round(antes / 15)}px 0 ${Math.round(despues / 15)}px`,
    left > 0 ? `padding-left:${Math.round(left / 15)}px` : "",
    sangria ? `text-indent:${Math.round(sangria / 15)}px` : "",
  ].filter(Boolean).join(";");
  const bloque = `<p style="${estiloP}">${inner || "&nbsp;"}</p>`;
  return corte ? `<hr class="corte">${bloque}` : bloque;
}

/** Carta (8,5 × 11) → legal (8,5 × 14). 12240 × 20160 twips. El código 5 es el papel Legal de Word. */
function paginaLegal(xml: string): string {
  return xml.replace(/<w:pgSz\b[^>]*\/>/g, '<w:pgSz w:w="12240" w:h="20160" w:code="5"/>');
}

/** El mismo Word, en HTML, para verlo dentro de la plataforma. */
export function htmlDeDocxContrato(docx: Buffer): string {
  const piezas = unzipSync(new Uint8Array(docx));
  const xml = strFromU8(piezas["word/document.xml"]);
  const rels = strFromU8(piezas["word/_rels/document.xml.rels"] ?? new Uint8Array());
  const imagenes = new Map<string, string>();
  for (const rel of rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
    const archivo = rel[2].replace(/^\.\.\//, "").replace(/^\//, "");
    const bytes = piezas[`word/${archivo}`] ?? piezas[archivo];
    if (!bytes) continue;
    imagenes.set(rel[1], `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`);
  }
  return [...xml.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)].map((m) => htmlDeParrafo(m[0], imagenes)).join("");
}

export async function armarDocxDesdeOriginal(d: DatosContratoDoc): Promise<Buffer> {
  const cual = plantillaDeContrato(d.empresaCodigo, d.numCuotas);
  const ruta = join(process.cwd(), "lib/cartera/contratos/originales", ARCHIVO[cual]);
  const crudo = new Uint8Array(readFileSync(ruta));
  const piezas = unzipSync(crudo);
  const armado = pegarFirmas(rellenar(strFromU8(piezas["word/document.xml"]), d, cual));
  piezas["word/document.xml"] = strToU8(paginaLegal(armado.xml));
  for (const medio of armado.medios) piezas[medio.archivo] = medio.data as Uint8Array<ArrayBuffer>;
  if (armado.medios.length) {
    const tipos = strFromU8(piezas["[Content_Types].xml"]);
    if (!tipos.includes('Extension="png"')) {
      piezas["[Content_Types].xml"] = strToU8(
        tipos.replace("</Types>", '<Default Extension="png" ContentType="image/png"/></Types>'),
      );
    }
    const rels = strFromU8(piezas["word/_rels/document.xml.rels"]);
    const extras = armado.medios
      .map(
        (m) =>
          `<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.archivo.split("/").pop()}"/>`,
      )
      .join("");
    piezas["word/_rels/document.xml.rels"] = strToU8(rels.replace("</Relationships>", `${extras}</Relationships>`));
  }
  return Buffer.from(zipSync(piezas));
}
