/**
 * The admin debug page's read-only DM preview: a dialog showing one Discord DM as the bot built it
 * from real snapshot data, with its embeds, cards, buttons and select menus.
 */
import {
  Box,
  Card,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/joy'
import type { DebugDmPreview } from '@game-is-up/shared'
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded'
import { EmptyState } from '@dynamic-solutions-canada/web-app-kit'
import {
  DmMarkdown,
  DmPreviewButtonRow,
  DmPreviewCards,
  DmPreviewSelectMenu,
} from './DebugDmPreviewParts'
import {
  formatDiscordAccentColor,
  previewHasCardControls,
} from '../lib/debugDmPreview'
import { DashboardModal } from '../components/dashboard/DashboardModal'

export function DmPreviewCard({
  preview,
  onButtonClick,
  pendingButtonCustomId,
  isInteractive = true,
}: {
  preview: DebugDmPreview
  onButtonClick?: (customId: string) => void
  pendingButtonCustomId?: string | null
  isInteractive?: boolean
}) {
  return (
    <Card variant="soft" sx={{ p: 2.5 }}>
      <DmPreviewBody
        preview={preview}
        onButtonClick={onButtonClick}
        pendingButtonCustomId={pendingButtonCustomId}
        isInteractive={isInteractive}
      />
    </Card>
  )
}

function DmPreviewBody({
  preview,
  onButtonClick,
  pendingButtonCustomId,
  isInteractive = true,
  showButtonHeading = true,
  showNoButtonsNotice = true,
}: {
  preview: DebugDmPreview
  onButtonClick?: (customId: string) => void
  pendingButtonCustomId?: string | null
  isInteractive?: boolean
  showButtonHeading?: boolean
  showNoButtonsNotice?: boolean
}) {
  return (
    // One message's parts, stacked tightly like Discord draws them: the text
    // sits plainly under the sender, then pictures, cards, embeds and buttons.
    <Stack spacing={1.25} aria-busy={Boolean(preview.pending)}>
      {preview.content ? <DmMarkdown content={preview.content} /> : null}

      {(preview.imageUrls ?? []).map((url) => (
        // Images attached to the message (call cards) sit under its text, full width.
        <Box
          key={url}
          component="img"
          src={url}
          alt=""
          sx={{
            width: '100%',
            maxWidth: 520,
            height: 'auto',
            borderRadius: 'md',
            border: '1px solid #272f3c',
          }}
        />
      ))}

      {preview.cards ? (
        <DmPreviewCards
          cards={preview.cards}
          onButtonClick={onButtonClick}
          pendingButtonCustomId={pendingButtonCustomId}
          isInteractive={isInteractive}
        />
      ) : null}

      {preview.embeds.map((embed, embedIndex) => (
        <Card
          key={`dm-preview-embed-${embedIndex}`}
          variant="outlined"
          sx={{
            p: 0,
            overflow: 'hidden',
            bgcolor: '#101319',
            borderColor: '#272f3c',
            boxShadow: `inset 4px 0 0 ${formatDiscordAccentColor(embed.color)}`,
          }}
        >
          <Stack spacing={1.5} sx={{ p: 2 }}>
            <Stack
              direction="row"
              spacing={1.5}
              sx={{ alignItems: 'flex-start' }}
            >
              <Stack spacing={1.5} sx={{ flex: 1, minWidth: 0 }}>
                {embed.title ? (
                  <Typography
                    level="title-md"
                    sx={{ color: '#fff', lineHeight: 1.3 }}
                  >
                    {embed.title}
                  </Typography>
                ) : null}
                {embed.description ? (
                  <DmMarkdown content={embed.description} />
                ) : null}
                {embed.fields.length > 0 ? (
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: {
                        xs: 'minmax(0, 1fr)',
                        sm: 'repeat(2, minmax(0, 1fr))',
                      },
                      gap: 1.25,
                    }}
                  >
                    {embed.fields.map((field, fieldIndex) => (
                      <Box
                        key={`dm-preview-embed-field-${embedIndex}-${fieldIndex}`}
                        sx={{
                          minWidth: 0,
                          gridColumn: field.inline ? 'span 1' : '1 / -1',
                        }}
                      >
                        <Typography
                          level="body-xs"
                          sx={{
                            color: '#fff',
                            fontWeight: 700,
                            letterSpacing: '0.02em',
                            textTransform: 'uppercase',
                            mb: 0.5,
                          }}
                        >
                          {field.name}
                        </Typography>
                        <DmMarkdown content={field.value} />
                      </Box>
                    ))}
                  </Box>
                ) : null}
              </Stack>
              {embed.thumbnailUrl ? (
                <Box
                  component="img"
                  src={embed.thumbnailUrl}
                  alt={embed.title ?? 'DM embed thumbnail'}
                  sx={{
                    width: 80,
                    height: 80,
                    flexShrink: 0,
                    objectFit: 'cover',
                    borderRadius: 'sm',
                    border: '1px solid #272f3c',
                  }}
                />
              ) : null}
            </Stack>
            {embed.imageUrl ? (
              <Box
                component="img"
                src={embed.imageUrl}
                alt={embed.title ?? 'DM embed image'}
                sx={{
                  // Call card images are tall; show them whole, as Discord does.
                  width: '100%',
                  height: 'auto',
                  borderRadius: 'md',
                  border: '1px solid #272f3c',
                }}
              />
            ) : null}
            {embed.footerText ? (
              <Box sx={{ pt: 0.5, borderTop: '1px solid #272f3c' }}>
                <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
                  {embed.footerText}
                </Typography>
              </Box>
            ) : null}
          </Stack>
        </Card>
      ))}

      {(preview.selectMenus ?? []).map((menu) => (
        <DmPreviewSelectMenu key={menu.customId} menu={menu} />
      ))}

      {preview.buttonRows.length > 0 ? (
        <Stack spacing={1}>
          {showButtonHeading ? (
            <Typography level="title-sm">Buttons</Typography>
          ) : null}
          {preview.buttonRows.map((row, rowIndex) => (
            <DmPreviewButtonRow
              key={`dm-preview-row-${rowIndex}`}
              buttons={row}
              onButtonClick={onButtonClick}
              pendingButtonCustomId={pendingButtonCustomId}
              isInteractive={isInteractive}
            />
          ))}
        </Stack>
      ) : showNoButtonsNotice && !previewHasCardControls(preview) ? (
        <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
          This DM has no interactive buttons.
        </Typography>
      ) : null}
    </Stack>
  )
}

export function DmPreviewDialog({
  open,
  onClose,
  title,
  subtitle,
  preview,
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle: string
  preview: DebugDmPreview | null
}) {
  return (
    <DashboardModal open={open} onClose={onClose} width="min(92vw, 760px)">
      <DialogTitle sx={{ pr: 6 }}>{title}</DialogTitle>
      <DialogContent
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          minHeight: 0,
          overflow: 'auto',
        }}
      >
        <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
          {subtitle}
        </Typography>

        {preview ? (
          <DmPreviewCard preview={preview} />
        ) : (
          <EmptyState
            icon={<ChatBubbleOutlineRoundedIcon />}
            title="No DM preview available"
            description="This row did not produce a Discord DM message body that can be previewed from the current snapshot."
          />
        )}
      </DialogContent>
    </DashboardModal>
  )
}
