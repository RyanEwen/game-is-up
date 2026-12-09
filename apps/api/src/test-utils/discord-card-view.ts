/**
 * Test helpers for reading Game's Up! card payloads (Components V2): the cards'
 * colours, titles and text, and every control wherever it sits in the layout.
 * Assertions use these instead of reaching into the component tree by index,
 * so tests survive layout tweaks that do not change behaviour.
 */
import {
  ComponentType,
  type APIComponentInContainer,
  type APIContainerComponent,
} from 'discord.js'
import type { CardMessage } from '../lib/discord-card.js'
import { listInteractiveComponents } from '../lib/discord-component-tree.js'

/** Each card in display order with its colour, title (without `###`) and all text. */
export function cardsOf(view: CardMessage) {
  return view.components.flatMap((component) => {
    if (component.type !== ComponentType.Container) {
      return []
    }
    const texts = textsOf(component)
    const title = texts[0]?.startsWith('### ') ? texts[0].slice(4) : null

    return [
      { color: component.accent_color ?? null, title, text: texts.join('\n') },
    ]
  })
}

/** Every button and select in the view, in display order. */
export function controlsOf(view: CardMessage) {
  return listInteractiveComponents(view.components)
}

/** Custom ids of every control, for "does this action exist" assertions. */
export function controlIdsOf(view: CardMessage) {
  return controlsOf(view).map((control) =>
    'custom_id' in control ? control.custom_id : '',
  )
}

/** Action rows inside the view's cards, each as its list of controls. */
export function actionRowsOf(view: CardMessage) {
  return view.components.flatMap((component) =>
    component.type === ComponentType.Container
      ? component.components.flatMap((child) =>
          child.type === ComponentType.ActionRow ? [child.components] : [],
        )
      : [],
  )
}

function textsOf(container: APIContainerComponent): string[] {
  return container.components.flatMap((child: APIComponentInContainer) => {
    if (child.type === ComponentType.TextDisplay) {
      return [child.content]
    }
    if (child.type === ComponentType.Section) {
      return child.components.map((text) => text.content)
    }
    return []
  })
}
