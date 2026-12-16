/**
 * The library editor in its dialog, fed by the dashboard's library state. Every dashboard page
 * that can open the editor (Library, Friends, Discover, a call's page) renders this one; a page
 * opens it through `onAddGameToLibrary` or the library view's own controls.
 */
import { useDashboardContext } from '../../contexts/useDashboardContext'
import { DashboardModal } from './DashboardModal'
import { LibraryEditorCard } from './LibraryEditorCard'

export function LibraryEditorDialog() {
  const { libraryViewProps } = useDashboardContext()
  const { editingLibraryEntry } = libraryViewProps
  const gameAlias = editingLibraryEntry
    ? (libraryViewProps.gameAliases.find(
        (alias) => alias.gameId === editingLibraryEntry.gameId,
      )?.aliasValue ?? null)
    : null

  return (
    <DashboardModal
      open={libraryViewProps.isLibraryEditorOpen}
      onClose={libraryViewProps.closeLibraryEditor}
      width="min(96vw, 760px)"
    >
      <LibraryEditorCard
        editingLibraryEntry={editingLibraryEntry}
        libraryTitle={libraryViewProps.libraryTitle}
        onLibraryTitleChange={libraryViewProps.onLibraryTitleChange}
        selectedCatalogResult={libraryViewProps.selectedCatalogResult}
        gameSuggestions={libraryViewProps.gameSuggestions}
        gameSuggestionsLoading={libraryViewProps.gameSuggestionsLoading}
        onSelectSuggestion={libraryViewProps.onSelectSuggestion}
        platformOptions={libraryViewProps.platformOptions}
        selectedPlatformLabels={libraryViewProps.selectedPlatformLabels}
        onTogglePlatformLabel={libraryViewProps.onTogglePlatformLabel}
        libraryIntent={libraryViewProps.libraryIntent}
        onLibraryIntentChange={libraryViewProps.onLibraryIntentChange}
        currentUsualAvailability={libraryViewProps.currentUsualAvailability}
        libraryAvailability={libraryViewProps.libraryAvailability}
        onLibraryAvailabilityChange={
          libraryViewProps.onLibraryAvailabilityChange
        }
        gameAlias={gameAlias}
        aliasSaving={Boolean(
          editingLibraryEntry &&
          libraryViewProps.aliasSavingKey ===
            `game:${editingLibraryEntry.gameId}`,
        )}
        onSaveGameAlias={libraryViewProps.onSaveGameAlias}
        onDeleteGameAlias={libraryViewProps.onDeleteGameAlias}
        librarySaving={libraryViewProps.librarySaving}
        onAddLibraryEntry={libraryViewProps.onAddLibraryEntry}
        onCancelLibraryEdit={libraryViewProps.onCancelLibraryEdit}
      />
    </DashboardModal>
  )
}
