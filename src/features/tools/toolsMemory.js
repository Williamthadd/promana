// Session-only state for the Tools workspace.
//
// Tool inputs live in this module-level Map so they survive switching between
// workspaces, but they are never written to Firestore, localStorage,
// sessionStorage or any server. They disappear on reload, on logout and when
// a different account signs in on the same tab.
import { useEffect, useState } from 'react'

const memory = new Map()
let memoryOwner = null

export function clearToolsMemory() {
  memory.clear()
  memoryOwner = null
}

/** Drops the previous account's tool inputs when a different user is active. */
export function claimToolsMemory(ownerId) {
  const nextOwner = ownerId ?? null

  if (memoryOwner !== nextOwner) {
    memory.clear()
    memoryOwner = nextOwner
  }
}

export function useToolMemory(key, initialValue) {
  const [value, setValue] = useState(() =>
    memory.has(key)
      ? memory.get(key)
      : typeof initialValue === 'function'
        ? initialValue()
        : initialValue,
  )

  useEffect(() => {
    memory.set(key, value)
  }, [key, value])

  return [value, setValue]
}
