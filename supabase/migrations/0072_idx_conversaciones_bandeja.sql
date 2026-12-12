-- Bandeja de cartera: orden necesita_humano + ultimo_mensaje_at.
create index if not exists idx_conv_bandeja
  on conversaciones (necesita_humano desc, ultimo_mensaje_at desc nulls last);

-- Panel: pagos del día por estado de conciliación.
create index if not exists idx_pagos_fecha_estado
  on pagos (fecha, estado_conciliacion);
