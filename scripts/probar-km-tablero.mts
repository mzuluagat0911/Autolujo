import assert from "node:assert/strict";
import { leerKmTablero } from "../lib/operaciones/km-tablero.ts";

assert.equal(leerKmTablero("84520"), 84520);
assert.equal(leerKmTablero(" 84 520 "), 84520);
assert.equal(leerKmTablero("84.520"), 84520);
assert.equal(leerKmTablero("84,520"), 84520);
assert.equal(leerKmTablero(0), 0);
assert.equal(leerKmTablero(""), null);
assert.equal(leerKmTablero("12.5"), null);
assert.equal(leerKmTablero("-3"), null);
assert.equal(leerKmTablero("abc"), null);
assert.equal(leerKmTablero(2_000_001), null);

console.log("km-tablero ok");
