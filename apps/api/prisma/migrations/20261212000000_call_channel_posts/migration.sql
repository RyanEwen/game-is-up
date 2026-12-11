-- CreateTable
CREATE TABLE "PlayIntentChannelPost" (
    "id" TEXT NOT NULL,
    "playIntentId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayIntentChannelPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlayIntentChannelPost_playIntentId_channelId_key" ON "PlayIntentChannelPost"("playIntentId", "channelId");

-- AddForeignKey
ALTER TABLE "PlayIntentChannelPost" ADD CONSTRAINT "PlayIntentChannelPost_playIntentId_fkey" FOREIGN KEY ("playIntentId") REFERENCES "PlayIntent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
