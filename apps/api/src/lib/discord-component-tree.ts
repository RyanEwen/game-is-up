/**
 * Walks Discord message components in either layout: legacy messages (top-level
 * action rows) and Components V2 messages (containers holding sections, text,
 * media and action rows). Every helper that inspects or rewrites interactive
 * controls (pending states, debug previews, custom-id stamping) goes through
 * here so nested buttons in a container or a section accessory are never missed.
 */
import {
  ComponentType,
  type APIComponentInMessageActionRow,
  type APIMessageTopLevelComponent,
} from 'discord.js'

/** Any message component in serialized API form, at any depth. */
type AnyMessageComponent = { type: number } & Record<string, unknown>

/** Interactive leaf controls: buttons and every select menu type. */
export type InteractiveComponent = APIComponentInMessageActionRow

/**
 * Return every interactive control in display order, descending into action
 * rows, containers and section accessories.
 */
export function listInteractiveComponents(
  components: readonly APIMessageTopLevelComponent[],
): InteractiveComponent[] {
  const found: InteractiveComponent[] = []

  mapInteractiveComponents(components, (component) => {
    found.push(component)
    return component
  })

  return found
}

/**
 * Rebuild a component tree with each interactive control replaced by
 * `transform`'s result. Layout components (containers, sections, text, media,
 * separators) are copied unchanged, so the result keeps the original structure.
 *
 * @param components Top-level components as sent to or read from Discord.
 * @param transform Called once per button or select, in display order.
 */
export function mapInteractiveComponents(
  components: readonly APIMessageTopLevelComponent[],
  transform: (component: InteractiveComponent) => InteractiveComponent,
): APIMessageTopLevelComponent[] {
  return components.map(
    (component) =>
      mapComponent(
        component as unknown as AnyMessageComponent,
        transform,
      ) as unknown as APIMessageTopLevelComponent,
  )
}

function mapComponent(
  component: AnyMessageComponent,
  transform: (component: InteractiveComponent) => InteractiveComponent,
): AnyMessageComponent {
  switch (component.type) {
    case ComponentType.ActionRow:
      return {
        ...component,
        components: (component.components as InteractiveComponent[]).map(
          (child) => transform(child),
        ),
      }
    case ComponentType.Container:
      return {
        ...component,
        components: (component.components as AnyMessageComponent[]).map(
          (child) => mapComponent(child, transform),
        ),
      }
    case ComponentType.Section: {
      const accessory = component.accessory as AnyMessageComponent | undefined
      return {
        ...component,
        accessory:
          accessory?.type === ComponentType.Button
            ? transform(accessory as unknown as InteractiveComponent)
            : accessory,
      }
    }
    default:
      return component
  }
}

/** Components V2 messages start with a layout component instead of an action row. */
export function isComponentsV2Layout(
  components: readonly APIMessageTopLevelComponent[],
) {
  return components.some(
    (component) => component.type !== ComponentType.ActionRow,
  )
}
