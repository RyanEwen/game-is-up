-- Answer updates (interested, running late, can't make it) no longer name the game: the call card
-- above the Updates list already shows it. This rewrites the stored update text from before that
-- change to the new wording, so live messages show it on their next rebuild. The host's own log
-- says "your call to play"; everyone else's says "this call to play". Data only, no schema change.

-- Interested: "<name> is interested in playing <game>."
UPDATE "Notification"
SET "body" = regexp_replace("body", ' is interested in playing .+\.$', ' is interested in your call to play.')
WHERE "type" = 'SYSTEM'
  AND "title" = '✅ Someone is interested'
  AND "body" ~ ' is interested in playing .+\.$';

UPDATE "Notification"
SET "body" = regexp_replace("body", ' is interested in playing .+\.$', ' is interested in this call to play.')
WHERE "type" = 'SYSTEM'
  AND "title" = '✅ Another player is interested'
  AND "body" ~ ' is interested in playing .+\.$';

-- Running late: "<name> is interested but <running late | about N minutes late> for <game>."
UPDATE "Notification"
SET "body" = regexp_replace("body", '( is interested but .*late) for .+\.$', '\1 for your call to play.')
WHERE "type" = 'SYSTEM'
  AND "title" = '⏰ Someone is running late'
  AND "body" ~ ' is interested but .*late for .+\.$'
  AND "body" NOT LIKE '% for your call to play.'
  AND "body" NOT LIKE '% for this call to play.';

UPDATE "Notification"
SET "body" = regexp_replace("body", '( is interested but .*late) for .+\.$', '\1 for this call to play.')
WHERE "type" = 'SYSTEM'
  AND "title" = '⏰ Another player is running late'
  AND "body" ~ ' is interested but .*late for .+\.$'
  AND "body" NOT LIKE '% for your call to play.'
  AND "body" NOT LIKE '% for this call to play.';

-- Can't make it: "<name> can't make it for <game>."
UPDATE "Notification"
SET "body" = regexp_replace("body", ' can''t make it for .+\.$', ' can''t make it for your call to play.')
WHERE "type" = 'SYSTEM'
  AND "title" = '❌ Someone can''t make it'
  AND "body" ~ ' can''t make it for .+\.$'
  AND "body" NOT LIKE '% for your call to play.'
  AND "body" NOT LIKE '% for this call to play.';

UPDATE "Notification"
SET "body" = regexp_replace("body", ' can''t make it for .+\.$', ' can''t make it for this call to play.')
WHERE "type" = 'SYSTEM'
  AND "title" = '❌ Another player can''t make it'
  AND "body" ~ ' can''t make it for .+\.$'
  AND "body" NOT LIKE '% for your call to play.'
  AND "body" NOT LIKE '% for this call to play.';
