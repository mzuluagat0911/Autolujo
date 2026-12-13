import Link from "next/link";
import { StatusChip, EmptyState } from "@/components/kit";
import { etiquetaCarroUi } from "@/lib/cartera/empresa";

export type FilaHojaVida = {
  id: string;
  numero: string;
  placa: string | null;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  estado: string;
  empresa: { codigo: string } | null;
  eventos: number;
  ultimo: string | null;
  /** Texto de eventos para buscar (fecha + tipo/título/detalle/lugar). */
  historial: { fecha: string; texto: string }[];
};

function fmtFecha(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function HojaVidaLista({
  filas,
  error,
  q,
  hayFiltros,
}: {
  filas: FilaHojaVida[];
  error: string | null;
  q: string;
  hayFiltros: boolean;
}) {
  const needle = q.trim();

  return (
    <div className="mt-6 space-y-4">
      {error ? (
        <EmptyState title="No se pudo cargar la flota" hint={error} />
      ) : filas.length === 0 ? (
        <EmptyState
          title="Ningún carro coincide"
          hint={
            hayFiltros
              ? "Probá otra empresa, tipo, fecha o búsqueda."
              : "Todavía no hay carros en la flota."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.1em] text-muted">
                <th className="px-4 py-3 font-medium">Carro</th>
                <th className="px-4 py-3 font-medium">Placa</th>
                <th className="px-4 py-3 font-medium">Ficha</th>
                <th className="px-4 py-3 font-medium">Eventos</th>
                <th className="px-4 py-3 font-medium">Último</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => {
                const hits = f.historial;
                const href =
                  needle && hits.length > 0
                    ? `/operaciones/hoja-vida/${f.id}?q=${encodeURIComponent(needle)}`
                    : `/operaciones/hoja-vida/${f.id}`;
                return (
                  <tr key={f.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                    <td className="px-4 py-3 align-top">
                      <p className="font-semibold tabular-nums">
                        {etiquetaCarroUi(f.empresa?.codigo, f.numero)}
                      </p>
                      {hits.length > 0 && (
                        <ul className="mt-1.5 space-y-1">
                          {hits.map((h, i) => (
                            <li key={`${h.fecha}-${i}`} className="text-xs text-muted">
                              <span className="tabular-nums text-faint">{fmtFecha(h.fecha)}</span>
                              {" · "}
                              <span className="line-clamp-2">{h.texto}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top tabular-nums text-muted">
                      {f.placa ?? "—"}
                    </td>
                    <td className="px-4 py-3 align-top text-muted">
                      {[f.marca, f.modelo, f.anio].filter(Boolean).join(" ") || "—"}
                    </td>
                    <td className="px-4 py-3 align-top">
                      {f.eventos > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusChip tone="azul">{f.eventos}</StatusChip>
                          {hits.length > 0 && <StatusChip tone="warn">En historial</StatusChip>}
                        </div>
                      ) : (
                        <span className="text-faint">0</span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top tabular-nums text-muted">
                      {f.ultimo ?? "—"}
                    </td>
                    <td className="px-4 py-3 align-top text-right">
                      <Link
                        href={href}
                        className="text-sm font-medium underline-offset-2 hover:underline"
                      >
                        Abrir
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
