-- Lecturas de pausa, inactivo y devolución filtraban vehiculo_eventos por
-- detalle, sin carro, y ordenaban por created_at. Eso recorría la tabla,
-- se cancelaba por timeout y agotaba el pool de conexiones.
-- El índice parcial deja esa lectura en las filas de marca.

create index if not exists vehiculo_eventos_pausa_created_idx
  on vehiculo_eventos (created_at desc)
  where detalle = 'retorno-productivo'
     or detalle like 'pausa-productiva:%';

create index if not exists vehiculo_eventos_inactivo_created_idx
  on vehiculo_eventos (created_at desc)
  where detalle like 'inactivo:%'
     or detalle = 'inactivo-anulado';

create index if not exists vehiculo_eventos_devolucion_created_idx
  on vehiculo_eventos (created_at desc)
  where detalle like 'devolucion:%'
     or detalle = 'devolucion-anulada';

create index if not exists vehiculo_eventos_ventana_created_idx
  on vehiculo_eventos (created_at desc)
  where detalle = 'retorno-productivo'
     or detalle = 'inactivo-anulado'
     or detalle like 'pausa-productiva:%'
     or detalle like 'inactivo:%';
