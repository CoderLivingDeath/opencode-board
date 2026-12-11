# Board

A Kanban board for **OpenCode Desktop (Electron)** and **OpenCode Rune**. Keep your backlog beside your conversations, write tasks in Markdown, and start a session from a card when you're ready to work on it.

[npm](https://www.npmjs.com/package/opencode-board) · [Usage guide](https://github.com/dbpolito/opencode-board/blob/master/docs/usage.md) · [MIT license](LICENSE)

## Demo

[![Watch the Board demo: agents managing tasks and checklists beside the conversation](https://raw.githubusercontent.com/dbpolito/opencode-board/master/docs/assets/demo-preview.jpg)](https://github.com/dbpolito/opencode-board/blob/master/docs/assets/demo.mp4)

[Watch the video](https://github.com/dbpolito/opencode-board/blob/master/docs/assets/demo.mp4) · [Download MP4](https://github.com/dbpolito/opencode-board/raw/refs/heads/master/docs/assets/demo.mp4) · [Watch on X](https://x.com/dbpolito/status/2116156441082122638)

## Install

### OpenCode Desktop (Electron)

```sh
opencode plugin add opencode-board
```

This installs Board globally. The npm package uses the experimental GUI API and targets `@opencode/plugin` 2.2.0.

### OpenCode Rune

Rune needs a build with the JavaScript plugin API (contract 1.15). On the machine running Rune, [download the ZIP](https://github.com/dbpolito/opencode-board/releases/latest/download/opencode-board-rune.zip) and copy the extracted `opencode-board` folder into Rune’s plugins directory:

| Platform | Rune plugins directory |
| --- | --- |
| macOS | `~/Library/Application Support/rune-opencode/plugins/` |
| Windows | `%APPDATA%\rune-opencode\plugins\` |
| Linux | `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugins/` |

If you have this repo checked out on a Mac, you can copy the same folder from the repo root:

```sh
plugins="$HOME/Library/Application Support/rune-opencode/plugins"
mkdir -p "$plugins" && cp -R rune/opencode-board "$plugins/"
```

Reopen Rune and approve **Board**. Rune loads the folder directly; it doesn't need the npm plugin. See the [Rune guide](https://github.com/dbpolito/opencode-board/blob/master/docs/rune.md) for build-specific directories and local development.

### Update

- **Electron:** Run `opencode plugin update opencode-board`.
- **Rune:** Replace the plugin folder with the one from the new ZIP and approve the update in Rune. See [Rune’s plugin installation guide](https://github.com/anomalyco/opencode-rune/blob/dev/crates/opencode-plugin-spec/docs/writing-a-plugin.md#8-run-and-install-it).

## Use the board

Open a session and run `/board`, or click the checklist icon and card count in the session header and choose **Open Board**. Board is also available in the command palette and the side panel’s **+** menu.

- The header dropdown also offers **New Task** and **New Task from this Session**. Both open a modal with an optional session link. The session option prefills its title and generates an editable description from the conversation, showing **Generating…** while it loads. No new session is started or message added to the conversation.
- Create tasks with **New task** or the **+** in a column header.
- Drag cards to reorder them or move them between columns. Clear filters before dragging; Escape cancels a drag. Programmatic moves animate across the board, including moves between columns, unless reduced motion is enabled.
- Add, rename, recolor, collapse, or reorder columns to fit your workflow.
- Write descriptions in Markdown. Click checklist boxes to save their state. Rune shows simple task lists inline and offers separate controls for checkboxes inside more complex Markdown.
- Switch between **Kanban** columns and a **Table** list from the view menu in the board header. Click a table header to sort by it and click again to reverse; drag a header's right edge to resize that column, or double-click the edge to fit its widest content. When the table is wider than the panel it scrolls sideways: Desktop supports Shift+wheel, and Rune shows a draggable scrollbar. Filters and task details work in both.
- Filter by column, project, label, or search text. One board holds tasks from all your projects.
- Open task details in Overlay, Split, or Full layout. Overlay and Split panes are resizable.

Closing a project doesn't delete its tasks. In Electron, the project picker excludes worktree tabs, and you can drag the Board tab below the chat for more room.

## Start work from a task

Open a card and click **Start session** to create a linked session. Its prompt identifies the task, includes its description, and asks the agent to mark checklist items as it completes them.

> **Start session begins work immediately.** There is no draft or review step before sending.

You can also link the current session. Each task supports multiple sessions; click a linked title to return to that conversation. The card's border animates while any linked session is running.

Task status stays manual. Starting or finishing a session won't move the card, and deleting a task won't delete its sessions.

New sessions use the task's assigned project and server. Tasks without a project use the currently open session's directory and server.

## Manage tasks from a conversation

Ask your agent to create a task, update its description, move it to a numbered position in a column, or start work from it. The plugin provides `board_list`, `board_get`, `board_create`, `board_update`, `board_move`, `board_link_session`, `board_start_session`, `board_wait`, and `board_remove`. Unlinking a session or removing a task leaves the session itself intact.

`board_wait` waits for linked sessions and returns their outcomes and replies without moving the task. In Electron you can background the tool call; in Rune each attempt can wait up to 20 seconds.

Keep Electron or Rune open with Board enabled and connected to the conversation's server. Tools use the same local board as the UI; the board panel doesn't need to be open.

Click the cog beside the **Board** heading to open **Settings → Board**. **Enable agent tools** turns all board tools on or off. It is enabled by default. Disabling tools leaves the board UI and existing tasks intact. The bottom-right footer shows the installed plugin version.

See [agent tools](https://github.com/dbpolito/opencode-board/blob/master/docs/tools.md) for inputs and examples.

## Your data

Tasks and layout settings are saved locally and shared across projects, sessions, and windows in the same app installation. Electron and Rune have separate boards; tasks do not sync between the two apps or between machines.

See the [usage guide](https://github.com/dbpolito/opencode-board/blob/master/docs/usage.md) for project selection, layout controls, and storage details.

## Contributing

- [Development setup and testing](https://github.com/dbpolito/opencode-board/blob/master/docs/development.md)
- [Release and publishing steps](https://github.com/dbpolito/opencode-board/blob/master/docs/releasing.md)
- [Report a bug](https://github.com/dbpolito/opencode-board/issues)

## License

[MIT](LICENSE)
