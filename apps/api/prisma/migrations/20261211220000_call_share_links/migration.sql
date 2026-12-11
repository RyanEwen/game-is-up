-- AlterTable
ALTER TABLE "PlayIntent" ADD COLUMN     "shareToken" TEXT;

-- AlterTable
ALTER TABLE "PlayIntentParticipantInvite" ADD COLUMN     "viaShareLink" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "PlayIntent_shareToken_key" ON "PlayIntent"("shareToken");
