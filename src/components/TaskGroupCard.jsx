import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import {
  Bookmark,
  Check,
  CheckCircle2,
  Maximize2,
  Pencil,
  Tag,
  Trash2,
  X,
} from "lucide-react"
import {
  getTaskStatusOption,
  TASK_STATUS_OPTIONS,
} from "../constants/taskStatuses"
import { formatRelativeTime } from "../utils/formatters"
import {
  normalizeTaskItems,
  setTaskCompletion,
  setTaskStatus,
} from "../utils/taskUtils"

function ExpandedTaskGroupView({
  taskGroup,
  tasks,
  completedCount,
  totalCount,
  completionPercent,
  isUpdating,
  onClose,
  onEdit,
  onCompletionChange,
  onStatusChange,
}) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onClose()
      }
    }

    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [onClose])

  if (typeof document === "undefined") {
    return null
  }

  return createPortal(
    <div
      className="calendar-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-2 backdrop-blur-md sm:p-4"
      onClick={onClose}
    >
      <section
        className="calendar-modal-panel flex h-[calc(100dvh-1rem)] w-full max-w-[90rem] flex-col overflow-hidden rounded-3xl border border-white/50 bg-white/95 shadow-2xl dark:border-white/10 dark:bg-slate-950/95 sm:h-[calc(100dvh-2rem)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="expanded-task-group-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-4 border-b border-slate-200/80 p-4 dark:border-white/10 sm:p-6">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-blue-600 dark:text-blue-300">
              Tasks workspace
            </p>
            <h2
              id="expanded-task-group-title"
              className="mt-2 break-words text-2xl font-black tracking-tight text-slate-950 dark:text-white sm:text-3xl"
            >
              {taskGroup.title}
            </h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Updated {formatRelativeTime(taskGroup.lastUpdatedAt)} ·{" "}
              {completedCount} of {totalCount} complete
            </p>

            {taskGroup.tags?.length ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {taskGroup.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-200"
                  >
                    <Tag className="h-3 w-3" />
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:bg-blue-500/10 dark:hover:text-blue-200"
            >
              <Pencil className="h-4 w-4" />
              <span className="hidden sm:inline">Edit</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
              aria-label="Close expanded task group"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {taskGroup.note ? (
            <p className="mb-5 whitespace-pre-wrap rounded-2xl bg-slate-50 p-4 text-sm leading-7 text-slate-600 dark:bg-slate-900 dark:text-slate-300">
              {taskGroup.note}
            </p>
          ) : null}

          <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-900/60">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {completedCount} of {totalCount} complete
              </span>
              <span className="font-bold text-blue-600 dark:text-blue-300">
                {completionPercent}%
              </span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-[width] duration-300"
                style={{ width: `${completionPercent}%` }}
              />
            </div>
          </div>

          <div className="mt-5 grid gap-3">
            {tasks.map((task) => {
              const statusOption = getTaskStatusOption(task.status)

              return (
                <div
                  key={task.id}
                  className="grid gap-3 rounded-2xl border border-gray-100 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/60 sm:grid-cols-[auto_minmax(0,1fr)_11rem] sm:items-center"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onCompletionChange(task.id, !task.isCompleted)
                    }
                    disabled={isUpdating}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition disabled:cursor-wait disabled:opacity-70 ${
                      task.isCompleted
                        ? "border-emerald-500 bg-emerald-500 text-white"
                        : "border-slate-300 bg-white text-transparent hover:border-blue-400 dark:border-slate-600 dark:bg-slate-950"
                    }`}
                    aria-label={`${task.isCompleted ? "Mark incomplete" : "Mark complete"}: ${task.text}`}
                  >
                    <Check className="h-5 w-5" />
                  </button>

                  <span
                    className={`min-w-0 break-words text-base leading-6 ${
                      task.isCompleted
                        ? "text-slate-400 line-through dark:text-slate-500"
                        : "font-medium text-slate-800 dark:text-slate-100"
                    }`}
                  >
                    {task.text}
                  </span>

                  <select
                    value={task.status}
                    onChange={(event) =>
                      onStatusChange(task.id, event.target.value)
                    }
                    disabled={isUpdating}
                    className={`w-full rounded-xl border px-3 py-2.5 text-sm font-semibold outline-none transition focus:ring-4 focus:ring-blue-100 disabled:cursor-wait disabled:opacity-70 dark:focus:ring-blue-500/20 ${statusOption.badgeClass}`}
                    aria-label={`Status for ${task.text}`}
                  >
                    {TASK_STATUS_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              )
            })}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  )
}

export default function TaskGroupCard({
  taskGroup,
  onEdit,
  onDelete,
  onTogglePin,
  onUpdateTasks,
  onSelectTag,
}) {
  const [visibleTasks, setVisibleTasks] = useState(() =>
    normalizeTaskItems(taskGroup.tasks),
  )
  const [isUpdating, setIsUpdating] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)

  useEffect(() => {
    setVisibleTasks(normalizeTaskItems(taskGroup.tasks))
  }, [taskGroup.tasks])

  const completedCount = visibleTasks.filter(
    (task) => task.status === "done",
  ).length
  const totalCount = visibleTasks.length
  const completionPercent =
    totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0

  async function saveTasks(nextTasks) {
    const previousTasks = visibleTasks
    setVisibleTasks(nextTasks)
    setIsUpdating(true)

    try {
      await onUpdateTasks?.(taskGroup, nextTasks)
    } catch {
      setVisibleTasks(previousTasks)
    } finally {
      setIsUpdating(false)
    }
  }

  function handleCompletionChange(taskId, isCompleted) {
    void saveTasks(setTaskCompletion(visibleTasks, taskId, isCompleted))
  }

  function handleStatusChange(taskId, status) {
    void saveTasks(setTaskStatus(visibleTasks, taskId, status))
  }

  return (
    <>
      <article
        id={`task-group-card-${taskGroup.id}`}
        className="flex min-h-full min-w-0 scroll-mt-24 flex-col overflow-hidden rounded-3xl transition-all duration-300 glass-panel-light dark:glass-panel-dark shadow-md hover:shadow-xl hover:-translate-y-1 hover:scale-[1.015] border border-white/50 dark:border-white/10 hover:border-blue-500/30 dark:hover:border-blue-400/30"
      >
        <div className="flex flex-1 flex-col p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="break-words text-xl font-bold tracking-tight text-slate-950 dark:text-white">
                {taskGroup.title}
              </h3>
            </div>
  
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                onClick={() => void onTogglePin?.(taskGroup)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-slate-500 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-blue-950/50 dark:hover:text-blue-200"
                aria-label={
                  taskGroup.isPinned
                    ? `Unpin ${taskGroup.title}`
                    : `Pin ${taskGroup.title}`
                }
                title={taskGroup.isPinned ? "Unpin task group" : "Pin task group"}
              >
                <Bookmark
                  className="h-4 w-4"
                  fill={taskGroup.isPinned ? "currentColor" : "none"}
                />
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded(true)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-slate-500 transition hover:border-cyan-200 hover:bg-cyan-50 hover:text-cyan-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-cyan-500/40 dark:hover:bg-cyan-500/10 dark:hover:text-cyan-200"
                aria-label={`Expand ${taskGroup.title}`}
                title="Open task group in full view"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onEdit?.(taskGroup)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-slate-500 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-blue-950/50 dark:hover:text-blue-200"
                aria-label={`Edit ${taskGroup.title}`}
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onDelete?.(taskGroup)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                aria-label={`Remove ${taskGroup.title}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
  
          {taskGroup.note ? (
            <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-600 dark:text-slate-300">
              {taskGroup.note}
            </p>
          ) : null}
  
          {taskGroup.tags?.length ? (
            <div className="mt-4 flex min-w-0 flex-wrap gap-2">
              {taskGroup.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onSelectTag?.(tag)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-200 dark:hover:bg-blue-900/70"
                >
                  <Tag className="h-3 w-3" />
                  {tag}
                </button>
              ))}
            </div>
          ) : null}
  
          <div className="mt-5 rounded-2xl bg-slate-50 p-4 dark:bg-slate-950/60">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {completedCount} of {totalCount} complete
              </span>
              <span className="font-bold text-blue-600 dark:text-blue-300">
                {completionPercent}%
              </span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-[width] duration-300"
                style={{ width: `${completionPercent}%` }}
              />
            </div>
          </div>
  
          <div className="mt-4 grid max-h-96 gap-2 overflow-y-auto pr-1">
            {visibleTasks.map((task) => {
              const statusOption = getTaskStatusOption(task.status)
  
              return (
                <div
                  key={task.id}
                  className="grid gap-3 rounded-2xl border border-gray-100 p-3 dark:border-slate-800 sm:grid-cols-[auto_minmax(0,1fr)_9.5rem] sm:items-center"
                >
                  <button
                    type="button"
                    onClick={() =>
                      handleCompletionChange(task.id, !task.isCompleted)
                    }
                    disabled={isUpdating}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition disabled:cursor-wait disabled:opacity-70 ${
                      task.isCompleted
                        ? "border-emerald-500 bg-emerald-500 text-white"
                        : "border-slate-300 bg-white text-transparent hover:border-blue-400 dark:border-slate-600 dark:bg-slate-950"
                    }`}
                    aria-label={`${task.isCompleted ? "Mark incomplete" : "Mark complete"}: ${task.text}`}
                  >
                    <Check className="h-4 w-4" />
                  </button>
  
                  <span
                    className={`min-w-0 break-words text-sm leading-5 ${
                      task.isCompleted
                        ? "text-slate-400 line-through dark:text-slate-500"
                        : "font-medium text-slate-800 dark:text-slate-100"
                    }`}
                  >
                    {task.text}
                  </span>
  
                  <select
                    value={task.status}
                    onChange={(event) =>
                      handleStatusChange(task.id, event.target.value)
                    }
                    disabled={isUpdating}
                    className={`w-full rounded-xl border px-2.5 py-2 text-xs font-semibold outline-none transition focus:ring-4 focus:ring-blue-100 disabled:cursor-wait disabled:opacity-70 dark:focus:ring-blue-500/20 ${statusOption.badgeClass}`}
                    aria-label={`Status for ${task.text}`}
                  >
                    {TASK_STATUS_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              )
            })}
          </div>
  
          <div className="mt-auto flex items-center justify-between gap-3 pt-5 text-xs text-slate-500 dark:text-slate-400">
            <span>Updated {formatRelativeTime(taskGroup.lastUpdatedAt)}</span>
            {completedCount === totalCount && totalCount > 0 ? (
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                Complete
              </span>
            ) : null}
          </div>
        </div>
      </article>

      {isExpanded ? (
        <ExpandedTaskGroupView
          taskGroup={taskGroup}
          tasks={visibleTasks}
          completedCount={completedCount}
          totalCount={totalCount}
          completionPercent={completionPercent}
          isUpdating={isUpdating}
          onClose={() => setIsExpanded(false)}
          onEdit={() => {
            setIsExpanded(false)
            onEdit?.(taskGroup)
          }}
          onCompletionChange={handleCompletionChange}
          onStatusChange={handleStatusChange}
        />
      ) : null}
    </>
  )
}
