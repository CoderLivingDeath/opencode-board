import { For, Show, createMemo, createSignal } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { projectTitle, sortTableTasks, tableTasks, taskLabels, taskLinks, type Column, type TableSortKey, type Task } from "./kanban-model"
import { checklistItems, markdownExcerpt } from "./task-markdown"

type ColumnKey = "title" | "status" | "project" | "labels" | "checklist" | "sessions" | "updated"
const defaultWidths: Record<ColumnKey, number> = { title: 240, status: 96, project: 130, labels: 150, checklist: 80, sessions: 76, updated: 84 }
const minWidths: Record<ColumnKey, number> = { title: 140, status: 56, project: 56, labels: 56, checklist: 56, sessions: 56, updated: 56 }

export function TaskTable(props: {
  tasks: readonly Task[]; columns: readonly Column[]; server: string; selected?: string
  running(task: Task): boolean; open(task: Task): void
}) {
  const [sort, setSort] = createSignal<{ key: TableSortKey; desc: boolean }>()
  const [widths, setWidths] = createSignal(defaultWidths)
  let tableElement: HTMLTableElement | undefined
  const autofit = (key: ColumnKey, event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const th = (event.currentTarget as HTMLElement).closest("th") as HTMLTableCellElement | null
    if (!th || !tableElement?.parentElement) return
    const index = th.cellIndex
    const clone = tableElement.cloneNode(true) as HTMLTableElement
    clone.querySelectorAll<HTMLElement>("th, td").forEach((element) => { element.style.width = "" })
    clone.classList.add("sc-table-measuring")
    Object.assign(clone.style, { position: "absolute", visibility: "hidden", left: "-10000px", top: "0", width: "max-content", tableLayout: "auto" })
    tableElement.parentElement.appendChild(clone)
    let widest = 0
    for (const cell of clone.querySelectorAll<HTMLElement>(`tr > :nth-child(${index + 1})`)) widest = Math.max(widest, cell.getBoundingClientRect().width)
    clone.remove()
    setWidths((current) => ({ ...current, [key]: Math.max(minWidths[key], Math.ceil(widest) + 1) }))
  }
  const rows = createMemo(() => {
    const current = sort()
    return current ? sortTableTasks(props.tasks, props.columns, current.key, current.desc) : tableTasks(props.tasks, props.columns)
  })
  const toggle = (key: TableSortKey) => setSort((current) => current?.key === key ? { key, desc: !current.desc } : { key, desc: false })
  const resizer = (key: ColumnKey) => <span class="sc-table-resizer" role="separator" aria-orientation="vertical" aria-label={`Resize ${key} column`} title="Drag to resize; double-click to fit"
    onDblClick={(event) => autofit(key, event)}
    onPointerDown={(event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const handle = event.currentTarget as HTMLElement
      const startX = event.clientX
      const startWidth = widths()[key]
      handle.setPointerCapture(event.pointerId)
      const move = (moveEvent: PointerEvent) => setWidths((current) => ({ ...current, [key]: Math.max(minWidths[key], startWidth + moveEvent.clientX - startX) }))
      const finish = () => {
        handle.removeEventListener("pointermove", move)
        handle.removeEventListener("pointerup", finish)
        handle.removeEventListener("pointercancel", finish)
      }
      handle.addEventListener("pointermove", move)
      handle.addEventListener("pointerup", finish)
      handle.addEventListener("pointercancel", finish)
    }} />
  const cell = (title: string, column: ColumnKey | undefined, sortKey: TableSortKey | undefined, className?: string) => {
    const active = () => sortKey !== undefined && sort()?.key === sortKey
    return <th scope="col" class={className} style={column ? { width: `${widths()[column]}px` } : undefined}
      aria-sort={sortKey ? (active() ? (sort()!.desc ? "descending" : "ascending") : "none") : undefined}>
      {sortKey
        ? <button type="button" class="sc-table-sort" onClick={() => toggle(sortKey)}>{title}{active() ? (sort()!.desc ? " ↓" : " ↑") : ""}</button>
        : title}
      {column ? resizer(column) : null}
    </th>
  }
  return <div class="sc-board-table-wrap" onWheel={(event) => {
    if (!event.shiftKey) return
    const element = event.currentTarget as HTMLDivElement
    const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX
    if (!delta || element.scrollWidth <= element.clientWidth) return
    event.preventDefault()
    element.scrollLeft += delta
  }}>
    <table ref={(element) => { tableElement = element }} class="sc-board-table" aria-label="Board tasks">
      <thead><tr>{cell("Task", "title", "title")}{cell("Status", "status", "status")}{cell("Project", "project", "project", "sc-table-project")}{cell("Labels", "labels", "labels", "sc-table-labels")}{cell("Checklist", "checklist", undefined, "sc-table-checklist")}{cell("Sessions", "sessions", "sessions", "sc-table-sessions")}{cell("Updated", "updated", "updated", "sc-table-updated")}<th scope="col" class="sc-table-spacer" aria-hidden="true" /></tr></thead>
      <tbody><For each={rows()}>{(task) => <TaskRow task={task} columns={props.columns} server={props.server} selected={props.selected === task.id} running={props.running(task)} open={() => props.open(task)} />}</For></tbody>
    </table>
    <Show when={!rows().length}><div class="sc-table-empty">{props.tasks.length ? "No matching tasks" : "No tasks yet"}</div></Show>
  </div>
}

function TaskRow(props: { task: Task; columns: readonly Column[]; server: string; selected: boolean; running: boolean; open(): void }) {
  const ui = usePlugin().ui
  const column = () => props.columns.find((column) => column.id === props.task.status)
  const checklist = createMemo(() => checklistItems(props.task.description))
  const excerpt = createMemo(() => markdownExcerpt(props.task.description, 90))
  const labels = () => taskLabels(props.task.labels)
  const links = () => taskLinks(props.task, props.server)
  return <tr data-selected={props.selected} data-active={props.running} onClick={props.open}>
    <td class="sc-table-task-cell">
      <button type="button" class="sc-table-task" onClick={(event) => { event.stopPropagation(); props.open() }}>
        <span class="sc-table-title">{props.task.title}</span>
        <Show when={excerpt()}><span class="sc-table-excerpt">{excerpt()}</span></Show>
      </button>
    </td>
    <td><span class="sc-table-status"><span class="sc-column-dot" style={{ background: column()?.color ?? "var(--v2-icon-icon-muted)" }} /><span>{column()?.title ?? props.task.status}</span><Show when={props.running}><span class="sc-table-running" title="A linked session is running" /></Show></span></td>
    <td class="sc-table-project"><Show when={props.task.project} fallback={<span class="sc-table-muted">—</span>}>{(project) => <span class="sc-table-project-name" title={project().directory}><ui.Icon name="folder" size="small" /><span>{projectTitle(project())}</span></span>}</Show></td>
    <td class="sc-table-labels"><Show when={labels().length} fallback={<span class="sc-table-muted">—</span>}><span class="sc-task-labels"><For each={labels()}>{(label) => <span>{label}</span>}</For></span></Show></td>
    <td class="sc-table-checklist"><Show when={checklist().length} fallback={<span class="sc-table-muted">—</span>}><span class="sc-table-meta" title="Checklist progress"><ui.Icon name="checklist" size="small" />{checklist().filter((item) => item.checked).length}/{checklist().length}</span></Show></td>
    <td class="sc-table-sessions"><Show when={links().length} fallback={<span class="sc-table-muted">—</span>}>{(count) => <span class="sc-table-meta" title={`${count()} linked ${count() === 1 ? "session" : "sessions"}`}><ui.Icon name="link" size="small" />{count()}</span>}</Show></td>
    <td class="sc-table-updated"><Show when={props.task.updatedAt} fallback={<span class="sc-table-muted">—</span>}>{(updatedAt) => <time dateTime={new Date(updatedAt()).toISOString()} title={new Date(updatedAt()).toLocaleString()}>{new Date(updatedAt()).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>}</Show></td>
    <td class="sc-table-spacer" aria-hidden="true" />
  </tr>
}
