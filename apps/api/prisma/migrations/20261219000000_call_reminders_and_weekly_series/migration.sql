-- AlterTable
ALTER TABLE "DiscordCtpComposerDraft" ADD COLUMN     "reminderMinutesBefore" INTEGER,
ADD COLUMN     "repeatInviteDaysBefore" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "repeatPick" JSONB;

-- AlterTable
ALTER TABLE "PlayIntent" ADD COLUMN     "newcomerCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "remindAt" TIMESTAMP(3),
ADD COLUMN     "reminderMinutesBefore" INTEGER,
ADD COLUMN     "seriesId" TEXT,
ADD COLUMN     "seriesStartsAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PlayIntentSeries" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nextStartsAt" TIMESTAMP(3) NOT NULL,
    "schedule" JSONB NOT NULL,
    "anchorDate" TEXT NOT NULL,
    "startMinuteOfDay" INTEGER NOT NULL,
    "timezoneId" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "inviteDaysBefore" INTEGER NOT NULL,
    "reminderMinutesBefore" INTEGER,
    "invitedDiscordUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayIntentSeries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayIntentSeriesMember" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "interestedAt" TIMESTAMP(3),
    "optedOutAt" TIMESTAMP(3),

    CONSTRAINT "PlayIntentSeriesMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayIntentSeries_userId_stoppedAt_idx" ON "PlayIntentSeries"("userId", "stoppedAt");

-- CreateIndex
CREATE INDEX "PlayIntentSeries_stoppedAt_nextStartsAt_idx" ON "PlayIntentSeries"("stoppedAt", "nextStartsAt");

-- CreateIndex
CREATE INDEX "PlayIntentSeriesMember_userId_idx" ON "PlayIntentSeriesMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayIntentSeriesMember_seriesId_userId_key" ON "PlayIntentSeriesMember"("seriesId", "userId");

-- CreateIndex
CREATE INDEX "PlayIntent_remindAt_idx" ON "PlayIntent"("remindAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlayIntent_seriesId_seriesStartsAt_key" ON "PlayIntent"("seriesId", "seriesStartsAt");

-- AddForeignKey
ALTER TABLE "PlayIntent" ADD CONSTRAINT "PlayIntent_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "PlayIntentSeries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayIntentSeries" ADD CONSTRAINT "PlayIntentSeries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayIntentSeriesMember" ADD CONSTRAINT "PlayIntentSeriesMember_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "PlayIntentSeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayIntentSeriesMember" ADD CONSTRAINT "PlayIntentSeriesMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

