-- Cursos iniciais (preços de lançamento que aparecem na home). Tudo editável no /admin.
INSERT INTO cursos (nome, carga_horaria, descricao, ordem, criado_em) VALUES
  ('Despertar Cênico', 4, 'Uma primeira experiência com autoconhecimento, confiança e expressão. Ideal para quem quer conhecer o método.', 1, unixepoch()),
  ('Comunicação e Presença', 8, 'Prática de voz, linguagem corporal, escuta, improvisação e apresentações.', 2, unixepoch()),
  ('Liderança e Relações Humanas', 12, 'Colaboração, feedback, criatividade e conversas difíceis.', 3, unixepoch()),
  ('Formação Somos Cênica', 32, 'Oito encontros para praticar, com profundidade, as competências humanas que mais pesam na vida e no trabalho.', 4, unixepoch());
