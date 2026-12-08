/**
 * The fonts call cards are drawn with. The template uses the names for its
 * font stacks and the renderer loads the files, so both read this one list.
 *
 * Satori keeps one font per name and weight and only falls back to families
 * named in a stack, so each fallback subset is registered under its own name
 * and every name appears in the stacks below.
 */

/** A fallback font: a fontsource file per weight, registered under `name`. */
export type CallCardFallbackFont = {
  name: string
  packageName: string
  /** File name inside the package's `files` folder, per weight. */
  files: Partial<Record<400 | 600, string>>
}

const notoSubset = (subset: string): CallCardFallbackFont => ({
  name: `Noto Sans ${subset}`,
  packageName: '@fontsource/noto-sans',
  files: {
    400: `noto-sans-${subset}-400-normal.woff`,
    600: `noto-sans-${subset}-600-normal.woff`,
  },
})

/**
 * Fallbacks after the brand fonts: accented Latin, Cyrillic, Greek, Vietnamese
 * and Devanagari letters, then symbols such as stars and arrows that people
 * put in display names. Emoji come from Twemoji instead, so no font here may
 * contain emoji glyphs: Satori prefers a font's glyph over the emoji image
 * (Noto Sans Symbols has monochrome emoji, so only Symbols 2 is used).
 */
export const callCardFallbackFonts: CallCardFallbackFont[] = [
  ...[
    'latin-ext',
    'cyrillic',
    'cyrillic-ext',
    'greek',
    'greek-ext',
    'vietnamese',
    'devanagari',
  ].map(notoSubset),
  {
    name: 'Noto Sans Symbols 2',
    packageName: '@fontsource/noto-sans-symbols-2',
    files: { 400: 'noto-sans-symbols-2-symbols-400-normal.woff' },
  },
]

const fallbackStack = callCardFallbackFonts
  .map((font) => `'${font.name}'`)
  .join(', ')

/** Headings: Space Grotesk, then the fallbacks. */
export const callCardHeadingFont = `'Space Grotesk', ${fallbackStack}`

/** Body text: IBM Plex Sans, then the fallbacks. */
export const callCardBodyFont = `'IBM Plex Sans', ${fallbackStack}`
