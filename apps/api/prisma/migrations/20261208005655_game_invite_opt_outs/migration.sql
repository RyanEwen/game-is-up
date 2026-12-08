-- AlterTable
ALTER TABLE "User" ADD COLUMN     "invitesWithoutGame" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "GameInviteOptOut" (
    "userId" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameInviteOptOut_pkey" PRIMARY KEY ("userId","gameId")
);

-- CreateIndex
CREATE INDEX "GameInviteOptOut_gameId_idx" ON "GameInviteOptOut"("gameId");

-- AddForeignKey
ALTER TABLE "GameInviteOptOut" ADD CONSTRAINT "GameInviteOptOut_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameInviteOptOut" ADD CONSTRAINT "GameInviteOptOut_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;
