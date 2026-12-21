-- People choose how long before a call they are reminded: a default in their settings, one choice
-- per call, and the last one they made on a repeating series.
ALTER TABLE "User" ADD COLUMN "callReminderMinutesBefore" INTEGER;

ALTER TABLE "PlayIntentSeriesMember" ADD COLUMN "reminderMinutesBefore" INTEGER;

CREATE TABLE "PlayIntentPersonalReminder" (
    "id" TEXT NOT NULL,
    "playIntentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "chosenMinutes" INTEGER,
    "wantedMinutes" INTEGER,
    "basisStartsAt" TIMESTAMP(3),
    "remindAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),

    CONSTRAINT "PlayIntentPersonalReminder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlayIntentPersonalReminder_playIntentId_userId_key" ON "PlayIntentPersonalReminder"("playIntentId", "userId");

CREATE INDEX "PlayIntentPersonalReminder_remindAt_idx" ON "PlayIntentPersonalReminder"("remindAt");

CREATE INDEX "PlayIntentPersonalReminder_userId_idx" ON "PlayIntentPersonalReminder"("userId");

ALTER TABLE "PlayIntentPersonalReminder" ADD CONSTRAINT "PlayIntentPersonalReminder_playIntentId_fkey" FOREIGN KEY ("playIntentId") REFERENCES "PlayIntent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PlayIntentPersonalReminder" ADD CONSTRAINT "PlayIntentPersonalReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
