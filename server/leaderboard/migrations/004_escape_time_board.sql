-- CHIRUZ: Escape de la Mazmorra — board for the fastest full escape.
-- Score is the raw escape time in milliseconds, so LOWER IS BETTER (direction 'asc').
-- Bounds: a completed escape always takes at least 60 s and at most 45 min.
-- Board id and rules version are immutable once submissions exist; changing rules needs a new board id.
INSERT INTO game_lb_boards
(namespace,id,rules_version,direction,min_score,max_score,min_duration_ms,max_duration_ms,`open`)
VALUES
('production','escape-time-v1','v1','asc',60000,2700000,60000,2700000,TRUE)
ON DUPLICATE KEY UPDATE rules_version=VALUES(rules_version);
