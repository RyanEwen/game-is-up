-- CreateTable
CREATE TABLE "DiscordInviteSenderOptOut" (
    "discordUserId" TEXT NOT NULL,
    "senderDiscordUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscordInviteSenderOptOut_pkey" PRIMARY KEY ("discordUserId","senderDiscordUserId")
);

-- CreateTable
CREATE TABLE "DiscordCallInviteSend" (
    "id" TEXT NOT NULL,
    "senderUserId" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscordCallInviteSend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayIntentPendingInvite" (
    "id" TEXT NOT NULL,
    "playIntentId" TEXT NOT NULL,
    "inviterUserId" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "discordDmChannelId" TEXT,
    "discordDmMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayIntentPendingInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DiscordCallInviteSend_senderUserId_sentAt_idx" ON "DiscordCallInviteSend"("senderUserId", "sentAt");

-- CreateIndex
CREATE INDEX "DiscordCallInviteSend_sentAt_idx" ON "DiscordCallInviteSend"("sentAt");

-- CreateIndex
CREATE INDEX "PlayIntentPendingInvite_discordUserId_idx" ON "PlayIntentPendingInvite"("discordUserId");

-- CreateIndex
CREATE INDEX "PlayIntentPendingInvite_inviterUserId_idx" ON "PlayIntentPendingInvite"("inviterUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayIntentPendingInvite_playIntentId_discordUserId_key" ON "PlayIntentPendingInvite"("playIntentId", "discordUserId");

-- AddForeignKey
ALTER TABLE "DiscordCallInviteSend" ADD CONSTRAINT "DiscordCallInviteSend_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayIntentPendingInvite" ADD CONSTRAINT "PlayIntentPendingInvite_playIntentId_fkey" FOREIGN KEY ("playIntentId") REFERENCES "PlayIntent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayIntentPendingInvite" ADD CONSTRAINT "PlayIntentPendingInvite_inviterUserId_fkey" FOREIGN KEY ("inviterUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "DiscordCtpComposerDraft" ADD COLUMN     "targetDiscordUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
