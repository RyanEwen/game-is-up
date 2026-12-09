/**
 * Orders the admin DM simulator's thread messages by when each was last sent
 * (the API works out sent and edited times when it draws them).
 */

export type SimulatedThreadMessageMeta = {
  sentAt: string
  editedAt: string | null
}

export type SimulatedThreadMessageMetaById = Record<
  string,
  SimulatedThreadMessageMeta
>

export function orderSimulatedThreadMessages<Message extends { id: string }>(
  messages: Message[],
  messageMetaById: SimulatedThreadMessageMetaById,
) {
  return messages
    .map((message, index) => ({
      message,
      index,
      sentAt: messageMetaById[message.id]?.sentAt ?? null,
    }))
    .sort((left, right) => {
      if (left.sentAt && right.sentAt) {
        const leftTime = new Date(left.sentAt).getTime()
        const rightTime = new Date(right.sentAt).getTime()

        if (leftTime !== rightTime) {
          return leftTime - rightTime
        }
      } else if (left.sentAt) {
        return -1
      } else if (right.sentAt) {
        return 1
      }

      return left.index - right.index
    })
    .map((entry) => entry.message)
}
