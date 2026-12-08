-- CreateTable
CREATE TABLE "DiscordInviteOptOut" (
    "discordUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscordInviteOptOut_pkey" PRIMARY KEY ("discordUserId")
);
