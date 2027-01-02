begin;
set local search_path = caretaker, pg_catalog;

CREATE TABLE handoffs (
  shift INTEGER PRIMARY KEY REFERENCES shifts(id),
  body TEXT NOT NULL,
  important INTEGER NOT NULL CHECK (important IN (0,1))
);
CREATE TABLE shift_payments (
  shift INTEGER NOT NULL REFERENCES shifts(id),
  receipt TEXT NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  paid_on TEXT NOT NULL,
  method TEXT NOT NULL,
  recorded BIGINT NOT NULL,
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  voided BIGINT,
  PRIMARY KEY(shift,receipt)
);
CREATE UNIQUE INDEX current_payment ON shift_payments(shift) WHERE voided IS NULL;

alter table handoffs enable row level security;
alter table shift_payments enable row level security;
revoke all on handoffs, shift_payments from public, anon, authenticated;
commit;
