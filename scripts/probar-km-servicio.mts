import assert from "node:assert/strict";
import { avanceGpsDesde, evaluarMarcaInforme, kmDesdeServicio } from "../lib/operaciones/km-servicio.ts";

const tablero = kmDesdeServicio({
  fechaServicio: "2026-08-01",
  kmTablero: 228905,
  kmEnServicio: 222141,
  fechaTablero: "2026-11-20",
  lecturas: [
    { fecha: "2026-11-20", odometro: 211335 },
    { fecha: "2026-12-01", odometro: 211583 },
  ],
});
assert.equal(tablero?.km, 6764 + 248);
assert.equal(tablero?.fuente, "gps");

const quieto = kmDesdeServicio({
  fechaServicio: "2026-10-02",
  kmTablero: 336102,
  kmEnServicio: 329840,
  fechaTablero: "2026-11-20",
  lecturas: [{ fecha: "2026-11-20", odometro: 297931 }],
});
assert.equal(quieto?.km, 6262);
assert.equal(quieto?.fuente, "tablero");

const reinicio = avanceGpsDesde(
  [
    { fecha: "2026-11-13", odometro: 3249 },
    { fecha: "2026-11-20", odometro: 39132 },
  ],
  "2026-11-13",
);
assert.equal(reinicio, 0);

const soloGps = kmDesdeServicio({
  fechaServicio: "2026-10-02",
  kmTablero: null,
  kmEnServicio: null,
  fechaTablero: null,
  lecturas: [
    { fecha: "2026-10-02", odometro: 291873 },
    { fecha: "2026-11-20", odometro: 297931 },
  ],
});
assert.equal(soloGps?.km, 6058);
assert.equal(soloGps?.fuente, "gps");

function estadoDe(r: ReturnType<typeof evaluarMarcaInforme>): string {
  return r === "usar_escala" ? r : r.estado;
}
assert.equal(estadoDe(evaluarMarcaInforme(268984, 271000)), "pronto");
assert.equal(estadoDe(evaluarMarcaInforme(148598, 153000)), "pronto");
assert.equal(estadoDe(evaluarMarcaInforme(161570, 160000)), "vencido");
assert.equal(evaluarMarcaInforme(200000, 160000), "usar_escala");

console.log("km-servicio ok");
