// Tells tool components whether they are rendered inline or in full view, and
// lets any tool header open or close full view.
import { createContext, useContext } from 'react'

export const ToolViewContext = createContext({
  isFullView: false,
  openFullView: null,
  closeFullView: null,
})

export function useToolView() {
  return useContext(ToolViewContext)
}

/** Height classes for scrollable panes: taller when the tool fills the screen. */
export const FULL_VIEW_PANE_HEIGHT = 'h-[calc(100dvh-24rem)] min-h-[26rem]'
export const FULL_VIEW_TABLE_MAX_HEIGHT = 'max-h-[70dvh]'
