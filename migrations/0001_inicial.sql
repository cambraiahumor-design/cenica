-- Somos Cênica · Matrículas (Fase 1)
-- Datas de eventos em segundos Unix (INTEGER). Datas de calendário em 'AAAA-MM-DD' (TEXT).
-- Dinheiro sempre em centavos (INTEGER).

CREATE TABLE cursos (
  id             INTEGER PRIMARY KEY,
  nome           TEXT    NOT NULL,
  carga_horaria  INTEGER NOT NULL CHECK (carga_horaria > 0),   -- horas
  descricao      TEXT    NOT NULL DEFAULT '',
  ordem          INTEGER NOT NULL DEFAULT 0,
  ativo          INTEGER NOT NULL DEFAULT 1,
  criado_em      INTEGER NOT NULL
);

CREATE TABLE turmas (
  id              INTEGER PRIMARY KEY,
  curso_id        INTEGER NOT NULL REFERENCES cursos(id),
  cidade          TEXT    NOT NULL,
  local           TEXT    NOT NULL DEFAULT '',
  data_inicio     TEXT    NOT NULL,                 -- AAAA-MM-DD
  data_fim        TEXT,                             -- AAAA-MM-DD
  agenda          TEXT    NOT NULL DEFAULT '',      -- ex.: "8 sábados, das 14h às 18h"
  preco_centavos  INTEGER NOT NULL CHECK (preco_centavos >= 0),
  vagas           INTEGER NOT NULL DEFAULT 15 CHECK (vagas > 0),
  -- 'lotada' também é calculada sozinha quando ocupadas >= vagas; aqui o admin pode forçar.
  status          TEXT    NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','lotada','encerrada')),
  criado_em       INTEGER NOT NULL
);
CREATE INDEX idx_turmas_status ON turmas(status, data_inicio);

CREATE TABLE cupons (
  id          INTEGER PRIMARY KEY,
  codigo      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  tipo        TEXT    NOT NULL CHECK (tipo IN ('percentual','fixo')),
  valor       INTEGER NOT NULL CHECK (valor > 0),   -- percentual: 1..100 · fixo: centavos
  max_usos    INTEGER,                              -- NULL = sem limite
  valido_de   TEXT,                                 -- AAAA-MM-DD, inclusive
  valido_ate  TEXT,                                 -- AAAA-MM-DD, inclusive
  curso_id    INTEGER REFERENCES cursos(id),        -- NULL = qualquer curso
  turma_id    INTEGER REFERENCES turmas(id),        -- NULL = qualquer turma
  ativo       INTEGER NOT NULL DEFAULT 1,
  criado_em   INTEGER NOT NULL
);

CREATE TABLE matriculas (
  id                        TEXT    PRIMARY KEY,    -- aleatório (128 bits), vai na URL do aluno
  turma_id                  INTEGER NOT NULL REFERENCES turmas(id),
  nome                      TEXT    NOT NULL,
  cpf                       TEXT    NOT NULL,       -- só dígitos; nunca em logs
  email                     TEXT    NOT NULL,
  whatsapp                  TEXT    NOT NULL,       -- só dígitos, com DDD
  cidade                    TEXT    NOT NULL,
  intencao                  TEXT    NOT NULL DEFAULT '',  -- "O que você quer ensaiar na sua vida?"
  cupom_id                  INTEGER REFERENCES cupons(id),
  preco_centavos            INTEGER NOT NULL,       -- preço da turma no momento da reserva
  desconto_cupom_centavos   INTEGER NOT NULL DEFAULT 0,
  valor_centavos            INTEGER NOT NULL,       -- preço - cupom (antes do desconto do Pix)
  forma_pagamento           TEXT,                   -- PIX | CREDIT_CARD | BOLETO | GRATUITA
  parcelas                  INTEGER,
  valor_pago_centavos       INTEGER,                -- valor da cobrança que confirmou
  status                    TEXT    NOT NULL DEFAULT 'pendente'
                            CHECK (status IN ('pendente','confirmada','cancelada','expirada')),
  expira_em                 INTEGER NOT NULL,       -- fim da reserva (pendente)
  pago_em                   INTEGER,
  sem_vaga                  INTEGER NOT NULL DEFAULT 0,  -- pagou depois de perder a vaga: tratar no admin
  asaas_customer_id         TEXT,
  consentimento_em          INTEGER NOT NULL,
  consentimento_versao      TEXT    NOT NULL,
  marketing_optin           INTEGER NOT NULL DEFAULT 0,
  confirmada_em             INTEGER,
  email_enviado_em          INTEGER,
  email_erro                TEXT,
  criado_em                 INTEGER NOT NULL,
  atualizado_em             INTEGER NOT NULL
);
CREATE INDEX idx_mat_turma_status ON matriculas(turma_id, status, expira_em);
CREATE INDEX idx_mat_status_expira ON matriculas(status, expira_em);
CREATE INDEX idx_mat_cupom ON matriculas(cupom_id, status);
-- Uma inscrição ativa por CPF em cada turma.
CREATE UNIQUE INDEX idx_mat_cpf_ativa ON matriculas(turma_id, cpf) WHERE status IN ('pendente','confirmada');

CREATE TABLE pagamentos (
  id                      INTEGER PRIMARY KEY,
  matricula_id            TEXT    NOT NULL REFERENCES matriculas(id),
  asaas_id                TEXT    NOT NULL UNIQUE,
  asaas_parcelamento_id   TEXT,
  forma                   TEXT    NOT NULL CHECK (forma IN ('PIX','CREDIT_CARD','BOLETO')),
  parcelas                INTEGER NOT NULL DEFAULT 1,
  valor_centavos          INTEGER NOT NULL,
  status                  TEXT    NOT NULL DEFAULT 'PENDING',   -- status do Asaas
  vencimento              TEXT,
  invoice_url             TEXT,
  boleto_url              TEXT,
  pix_payload             TEXT,
  pix_imagem              TEXT,                                 -- PNG em base64
  ativo                   INTEGER NOT NULL DEFAULT 1,           -- 0 = substituído ou cancelado
  criado_em               INTEGER NOT NULL,
  atualizado_em           INTEGER NOT NULL
);
CREATE INDEX idx_pag_matricula ON pagamentos(matricula_id, ativo);
CREATE INDEX idx_pag_parcelamento ON pagamentos(asaas_parcelamento_id);

-- Idempotência do webhook: cada evento do Asaas é processado uma única vez.
CREATE TABLE webhook_eventos (
  id               TEXT    PRIMARY KEY,   -- id do evento enviado pelo Asaas
  evento           TEXT    NOT NULL,
  asaas_payment_id TEXT,
  recebido_em      INTEGER NOT NULL,
  processado_em    INTEGER,
  resultado        TEXT
);

CREATE TABLE lista_espera (
  id                INTEGER PRIMARY KEY,
  turma_id          INTEGER NOT NULL REFERENCES turmas(id),
  nome              TEXT    NOT NULL,
  email             TEXT    NOT NULL,
  whatsapp          TEXT    NOT NULL,
  consentimento_em  INTEGER NOT NULL,
  contatado_em      INTEGER,
  criado_em         INTEGER NOT NULL,
  UNIQUE (turma_id, email)
);

CREATE TABLE config (
  chave  TEXT PRIMARY KEY,
  valor  TEXT NOT NULL
);
INSERT INTO config (chave, valor) VALUES
  ('desconto_pix_pct', '5'),
  ('max_parcelas', '3'),
  ('reserva_minutos', '30'),
  ('boleto_antecedencia_dias', '7'),
  ('boleto_dias_compensacao', '3'),
  ('whatsapp_escola', '5585997041061');

-- Tentativas de login no admin (IP guardado só como hash).
CREATE TABLE admin_tentativas (
  ip_hash  TEXT    NOT NULL,
  em       INTEGER NOT NULL
);
CREATE INDEX idx_admin_tent ON admin_tentativas(ip_hash, em);
