-- Turmas de EXEMPLO, só para testar em ambiente local ou de prévia (sandbox).
-- Não rode em produção: cadastre as turmas reais pelo /admin.
INSERT INTO turmas (curso_id, cidade, local, data_inicio, data_fim, agenda, preco_centavos, vagas, criado_em) VALUES
  (1, 'Fortaleza', 'Espaço a definir', date('now', '+20 days'), date('now', '+20 days'), 'Das 14h às 18h', 15000, 15, unixepoch()),
  (2, 'Fortaleza', 'Espaço a definir', date('now', '+30 days'), date('now', '+31 days'), 'Dois encontros, das 14h às 18h', 27900, 15, unixepoch()),
  (3, 'Teresina',  'Espaço a definir', date('now', '+40 days'), date('now', '+54 days'), 'Três encontros, das 14h às 18h', 39000, 15, unixepoch()),
  (4, 'Fortaleza', 'Espaço a definir', date('now', '+5 days'),  date('now', '+54 days'), 'Oito encontros, das 14h às 18h', 89000, 15, unixepoch());
