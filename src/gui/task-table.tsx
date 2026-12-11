import { For, Show, createMemo } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { projectTitle, tableTasks, taskLabels, taskLinks, type Column, type Task } from "./kanban-model"
import { checklistItems, markdownExcerpt } from "./task-markdown"

export function TaskTable(props: {
  tasks: readonly Task[]; columns: readonly Column[]; server: string; selected?: string
  running(task: Task): boolean; open(task: Task): void
}) {
  const rows = createMemo(() => tableTasks(props.tasks, props.columns))
  return <div class="sc-board-table-wrap">
    <table class="sc-board-table" aria-label="Board tasks">
      <thead><tr><th scope="col">Task</th><th scope="col">Status</th><th scope="col" class="sc-table-project">Project</th><th scope="col" class="sc-table-labels">Labels</th><th scope="col" class="sc-table-checklist">Checklist</th><th scope="col" class="sc-table-sessions">Sessions</th><th scope="col" class="sc-table-updated">Updated</th></tr></thead>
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
  </tr>
}
