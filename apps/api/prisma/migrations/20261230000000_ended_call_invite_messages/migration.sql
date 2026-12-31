-- Closed invite DMs to people not on Game's Up!, waiting to be deleted 12 hours after their call ended.
CREATE TABLE "EndedCallInviteMessage" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "deleteAfter" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EndedCallInviteMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EndedCallInviteMessage_messageId_key" ON "EndedCallInviteMessage"("messageId");

CREATE INDEX "EndedCallInviteMessage_deleteAfter_idx" ON "EndedCallInviteMessage"("deleteAfter");
