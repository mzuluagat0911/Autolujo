import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { videosParaMensaje, consultaDeClienteActual, VIDEOS_RICKY } from "../lib/comercial/videos-ricky.ts";

const vacio: { direccion: "in" | "out"; texto: string }[] = [];
const yaHablo = [{ direccion: "out" as const, texto: "¡Hola! Soy Lucía" }];

assert.deepEqual(videosParaMensaje("Hola, quisiera información sobre los carros", vacio), ["bienvenida"]);
assert.deepEqual(videosParaMensaje("Buenos días", vacio), ["bienvenida"]);
assert.deepEqual(videosParaMensaje("Quiero información", vacio), ["bienvenida"]);

assert.deepEqual(videosParaMensaje("¿Qué beneficios tengo con ustedes?", vacio), ["beneficios"]);
assert.deepEqual(videosParaMensaje("¿Qué documentos necesito para sacar un carro?", vacio), ["requisitos"]);
assert.deepEqual(videosParaMensaje("¿Qué modelos tienen y de cuánto es el abono inicial?", vacio), ["modelos"]);
assert.deepEqual(videosParaMensaje("¿Cómo puedo agendar una cita para la prevalidación?", vacio), ["cita"]);

assert.deepEqual(
  videosParaMensaje("Hola, ¿qué documentos necesito?", vacio),
  ["requisitos"],
);
assert.deepEqual(
  videosParaMensaje("¿Qué documentos necesito y de cuánto es el abono?", vacio),
  ["requisitos", "modelos"],
);

const conRequisitos = [
  ...yaHablo,
  { direccion: "out" as const, texto: VIDEOS_RICKY.requisitos.marca },
];
assert.deepEqual(videosParaMensaje("¿Y los requisitos?", conRequisitos), []);
assert.deepEqual(videosParaMensaje("Mándeme otra vez el video de requisitos", conRequisitos), ["requisitos"]);
assert.deepEqual(videosParaMensaje("REQUISITOS.MOV", yaHablo), ["requisitos"]);

assert.deepEqual(videosParaMensaje("ok", yaHablo), []);
assert.deepEqual(videosParaMensaje("¿Cuánto?", yaHablo), []);
assert.deepEqual(videosParaMensaje("Hola", yaHablo), ["bienvenida"]);
assert.deepEqual(videosParaMensaje("Buenas", yaHablo), ["bienvenida"]);
assert.deepEqual(
  videosParaMensaje("Hola", [...yaHablo, { direccion: "out", texto: VIDEOS_RICKY.bienvenida.marca }]),
  [],
);
assert.deepEqual(
  videosParaMensaje("Quiero saber información sobre qué tipo de carros tiene", yaHablo),
  ["modelos"],
);
assert.deepEqual(videosParaMensaje("Hola, quisiera información sobre los carros", vacio), ["bienvenida"]);

assert.equal(consultaDeClienteActual("¿Cuál es el Panapass del AL 61?"), true);
assert.deepEqual(videosParaMensaje("¿Cuál es el Panapass del AL 61?", yaHablo), []);
assert.deepEqual(videosParaMensaje("Ya pagué, le mando el comprobante", yaHablo), []);
assert.deepEqual(videosParaMensaje("¿Cuándo me toca el mantenimiento?", yaHablo), []);
assert.deepEqual(videosParaMensaje("¿Qué incluye el plan?", yaHablo), ["beneficios"]);

assert.deepEqual(videosParaMensaje("Sí, quiero agendar", yaHablo), ["cita"]);
assert.deepEqual(videosParaMensaje("Ver carros disponibles", yaHablo), ["modelos"]);
assert.deepEqual(videosParaMensaje("🎤 ¿Qué papeles piden?", yaHablo), ["requisitos"]);

for (const video of Object.values(VIDEOS_RICKY)) {
  const ruta = `public${video.archivo}`;
  assert.equal(existsSync(ruta), true, ruta);
  assert.ok(statSync(ruta).size > 100_000, ruta);
  assert.ok(statSync(ruta).size < 16_000_000, `${ruta} pasa de 16 MB`);
  assert.equal(video.archivo.startsWith("/comercial/"), false, video.archivo);
}

console.log("videos ricky ok");
