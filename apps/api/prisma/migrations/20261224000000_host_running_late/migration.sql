-- The host of a call can say they'll be late, with an optional estimate, like the players they invite.
ALTER TABLE "PlayIntent" ADD COLUMN "hostRunningLateAt" TIMESTAMP(3);
ALTER TABLE "PlayIntent" ADD COLUMN "hostRunningLateMinutes" INTEGER;
