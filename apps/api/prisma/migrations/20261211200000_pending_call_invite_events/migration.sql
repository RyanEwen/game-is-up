-- CreateTable
CREATE TABLE "PlayIntentPendingInviteEvent" (
    "id" TEXT NOT NULL,
    "pendingInviteId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayIntentPendingInviteEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayIntentPendingInviteEvent_pendingInviteId_createdAt_idx" ON "PlayIntentPendingInviteEvent"("pendingInviteId", "createdAt");

-- AddForeignKey
ALTER TABLE "PlayIntentPendingInviteEvent" ADD CONSTRAINT "PlayIntentPendingInviteEvent_pendingInviteId_fkey" FOREIGN KEY ("pendingInviteId") REFERENCES "PlayIntentPendingInvite"("id") ON DELETE CASCADE ON UPDATE CASCADE;
