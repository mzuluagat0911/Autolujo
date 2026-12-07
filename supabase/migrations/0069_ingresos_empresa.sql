-- Ingresos de la empresa que no son un pago de carro (intereses del banco y otros).

create table if not exists ingresos_empresa (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas(id) on delete restrict,
  fecha       date not null,
  monto       numeric(12, 2) not null check (monto > 0),
  concepto    text not null check (char_length(btrim(concepto)) between 2 and 80),
  created_at  timestamptz not null default now()
);

create index if not exists ingresos_empresa_fecha_idx
  on ingresos_empresa (fecha desc, empresa_id);

comment on table ingresos_empresa is
  'Ingreso de la empresa, fuera de la letra del carro. Sale en el informe Excel con fecha y concepto.';

alter table ingresos_empresa enable row level security;
