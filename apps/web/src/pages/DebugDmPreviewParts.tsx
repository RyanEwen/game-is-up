/**
 * Building blocks for the admin Discord previews: markdown, buttons, selects
 * and Components V2 cards. Kept apart from the simulator page so both legacy
 * embeds and cards render controls the same way.
 */
import {
  Box,
  Button,
  Card,
  FormControl,
  FormLabel,
  Link,
  Option,
  Select,
  Stack,
  Typography,
} from '@mui/joy'
import type {
  DebugDmPreview,
  DebugDmPreviewCard,
  DebugDmPreviewCardBlock,
} from '@game-is-up/shared'
import ReactMarkdown from 'react-markdown'
import { formatDiscordAccentColor } from '../lib/debugDmPreview'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'

type PreviewButton = DebugDmPreview['buttonRows'][number][number]
type PreviewSelectMenu = NonNullable<DebugDmPreview['selectMenus']>[number]

/** Shared handlers every interactive preview control accepts. */
type PreviewControlProps = {
  onButtonClick?: (customId: string) => void
  pendingButtonCustomId?: string | null
  isInteractive?: boolean
}

/** Renders Discord-flavoured markdown, including `-#` subtext lines. */
export function DmMarkdown({ content }: { content: string }) {
  const blocks = content
    .split(/\n\n+/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)

  return (
    <Box
      sx={{
        color: 'neutral.100',
        lineHeight: 1.65,
        '& > :first-of-type': { mt: 0 },
        '& > :last-child': { mb: 0 },
        '& p, & ul, & ol, & pre, & blockquote': {
          m: 0,
        },
        // Card titles are `###` headings, which Discord renders as bold large text.
        '& h1, & h2, & h3': {
          m: 0,
          color: '#fff',
          fontSize: '1.05rem',
          lineHeight: 1.3,
        },
        '& ul, & ol': {
          pl: 3,
        },
        '& li + li': {
          mt: 0.5,
        },
        '& a': {
          color: 'primary.300',
          textDecorationColor: '#6fd9ff',
        },
        '& strong': {
          color: '#fff',
          fontWeight: 700,
        },
        '& code': {
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, Courier New, monospace',
          fontSize: '0.95em',
          px: 0.5,
          py: 0.125,
          borderRadius: '6px',
          bgcolor: '#103244',
        },
        '& pre': {
          overflowX: 'auto',
          p: 1.25,
          borderRadius: '10px',
          bgcolor: '#081018',
          border: '1px solid #103244',
        },
        '& pre code': {
          p: 0,
          bgcolor: 'transparent',
        },
      }}
    >
      <Stack spacing={1.25}>
        {blocks.map((block, index) => {
          const lines = block
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
          const isSubtextBlock =
            lines.length > 0 && lines.every((line) => line.startsWith('-# '))
          const markdownContent = isSubtextBlock
            ? lines.map((line) => line.replace(/^-#\s+/, '')).join('\n')
            : block

          return (
            <Box
              key={`dm-markdown-block-${index}`}
              sx={
                isSubtextBlock
                  ? {
                      color: 'neutral.400',
                      fontSize: '0.82rem',
                      lineHeight: 1.45,
                      letterSpacing: '0.01em',
                    }
                  : undefined
              }
            >
              <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkBreaks]}
                components={{
                  a: ({ children, href, node, title }) => {
                    void node
                    return (
                      <Link
                        href={href}
                        title={title}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {children}
                      </Link>
                    )
                  },
                }}
              >
                {markdownContent}
              </ReactMarkdown>
            </Box>
          )
        })}
      </Stack>
    </Box>
  )
}

/** One preview button, styled like its Discord counterpart. */
function DmPreviewButton({
  button,
  onButtonClick,
  pendingButtonCustomId,
  isInteractive = true,
}: { button: PreviewButton } & PreviewControlProps) {
  const color =
    button.style === 'danger'
      ? 'danger'
      : button.style === 'primary'
        ? 'primary'
        : 'neutral'
  const variant =
    button.style === 'primary'
      ? 'solid'
      : button.style === 'danger'
        ? 'soft'
        : button.style === 'link'
          ? 'plain'
          : 'outlined'
  const isPending =
    button.customId != null && pendingButtonCustomId === button.customId
  const canTriggerAction = button.customId != null && Boolean(onButtonClick)
  const canOpenUrl = Boolean(button.url)

  return (
    <Button
      size="sm"
      color={color}
      variant={variant}
      disabled={
        !isInteractive ||
        button.disabled ||
        isPending ||
        (!canTriggerAction && !canOpenUrl)
      }
      loading={isPending}
      onClick={() => {
        if (!isInteractive) {
          return
        }

        if (button.customId && onButtonClick) {
          onButtonClick(button.customId)
          return
        }

        if (button.url && typeof window !== 'undefined') {
          window.open(button.url, '_blank', 'noopener,noreferrer')
        }
      }}
    >
      {button.label}
    </Button>
  )
}

/** A row of preview buttons, wrapping on narrow screens like Discord does. */
export function DmPreviewButtonRow({
  buttons,
  ...controlProps
}: { buttons: PreviewButton[] } & PreviewControlProps) {
  return (
    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
      {buttons.map((button, index) => (
        <DmPreviewButton
          key={`${button.customId ?? button.url ?? button.label}-${index}`}
          button={button}
          {...controlProps}
        />
      ))}
    </Stack>
  )
}

/** A read-only select menu showing its current choices and every option. */
export function DmPreviewSelectMenu({ menu }: { menu: PreviewSelectMenu }) {
  return (
    <FormControl>
      <FormLabel>{menu.placeholder}</FormLabel>
      <Select
        multiple
        value={menu.options
          .filter((option) => option.selected)
          .map((option) => option.value)}
        disabled
        placeholder={menu.placeholder}
      >
        {menu.options.map((option) => (
          <Option key={option.value} value={option.value}>
            {option.label}
          </Option>
        ))}
      </Select>
      <Typography level="body-xs">
        Options: {menu.options.map((option) => option.label).join(', ')}
      </Typography>
    </FormControl>
  )
}

/** Image sizing shared by section thumbnails and gallery tiles. */
const previewImageSx = {
  objectFit: 'cover',
  borderRadius: 'sm',
  border: '1px solid #272f3c',
} as const

/** One block inside a card, in Discord's display order. */
function DmPreviewCardBlock({
  block,
  ...controlProps
}: { block: DebugDmPreviewCardBlock } & PreviewControlProps) {
  switch (block.kind) {
    case 'text':
      return <DmMarkdown content={block.content} />
    case 'section':
      return (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <DmMarkdown content={block.content} />
          </Box>
          {block.thumbnailUrl ? (
            <Box
              component="img"
              src={block.thumbnailUrl}
              alt=""
              sx={{ ...previewImageSx, width: 72, height: 72, flexShrink: 0 }}
            />
          ) : null}
          {block.button ? (
            <DmPreviewButton button={block.button} {...controlProps} />
          ) : null}
        </Stack>
      )
    case 'gallery':
      return (
        <Box
          sx={{
            display: 'grid',
            gap: 0.5,
            gridTemplateColumns:
              block.imageUrls.length === 1
                ? 'minmax(0, 1fr)'
                : 'repeat(auto-fill, minmax(140px, 1fr))',
          }}
        >
          {block.imageUrls.map((url, index) => (
            <Box
              key={`${url}-${index}`}
              component="img"
              src={url}
              alt=""
              sx={{
                ...previewImageSx,
                width: '100%',
                // A lone image (a call card) keeps its own height; tiles share cover-art proportions.
                ...(block.imageUrls.length === 1
                  ? { height: 'auto' }
                  : { aspectRatio: '460 / 215' }),
              }}
            />
          ))}
        </Box>
      )
    case 'divider':
      return block.visible ? (
        <Box sx={{ borderTop: '1px solid #272f3c' }} />
      ) : (
        <Box sx={{ height: 4 }} />
      )
    case 'buttons':
      return <DmPreviewButtonRow buttons={block.buttons} {...controlProps} />
    case 'select':
      return <DmPreviewSelectMenu menu={block.menu} />
  }
}

/** Components V2 cards: accent bar, then text, images and controls in order. */
export function DmPreviewCards({
  cards,
  ...controlProps
}: { cards: DebugDmPreviewCard[] } & PreviewControlProps) {
  return (
    <Stack spacing={1}>
      {cards.map((card, cardIndex) => (
        <Card
          key={`dm-preview-card-${cardIndex}`}
          variant="outlined"
          sx={{
            p: 2,
            bgcolor: '#101319',
            borderColor: '#272f3c',
            boxShadow: `inset 4px 0 0 ${formatDiscordAccentColor(card.accentColor)}`,
          }}
        >
          <Stack spacing={1.25}>
            {card.blocks.map((block, blockIndex) => (
              <DmPreviewCardBlock
                key={`dm-preview-card-${cardIndex}-${blockIndex}`}
                block={block}
                {...controlProps}
              />
            ))}
          </Stack>
        </Card>
      ))}
    </Stack>
  )
}
