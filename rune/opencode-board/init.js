const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { boardStores, colors, checklist, labels, matchesCard, sortTableCards, tableCards, moveCard, nextTimestamp, projectKey, projectTitle } = require("./model");
const { boardSessions } = require("./sessions");
const { taskDialogs } = require("./tasks");
const { registerBoardTools } = require("./tools");
const { boardMotion, cardPositions } = require("./motion");
const { boardColumns, landingAt, gap, columnGap, columnInset, cardsTop } = require("./drag");

const button = (text, onPress, props) => ui.button({ text, onPress, size: "small", ...props });
const weak = (text) => ui.text(text, { size: 12, color: "text-weak" });
const iconButton = (icon, label, onPress, props) => ui.iconButton({ icon, label, help: label, size: "small", onPress, ...props });
const columnGroup = "opencode-board-columns";
const detailModes = ["overlay", "split", "full"];
const viewModes = ["kanban", "table"];
const version = "0.3.0";
const allFilterOptions = "all";

function mix(base, accent, amount) {
    return "#" + [1, 3, 5].map((index) => {
        const low = parseInt(base.slice(index, index + 2), 16);
        const high = parseInt(accent.slice(index, index + 2), 16);
        return Math.round(low + (high - low) * amount).toString(16).padStart(2, "0");
    }).join("");
}

module.exports = plugin.defineWindow((ctx) => {
    const { App, Dialog, I18n, Layout, Menu, Sessions, System, Tabs, Theme, Toast, Store } = ctx.services;
    const stores = boardStores(ctx);
    const { board, toolsEnabled } = stores;
    const collapsed = Store.Value("collapsed-columns", []);
    const detailLayout = Store.Value("detail-layout", { mode: "overlay", width: 380, overlayWidth: 380 });
    const sessions = boardSessions(ctx, stores);
    const changed = ctx.CreateSignal();
    const motion = boardMotion(ctx, changed);
    let previousBoard = board.Get();
    let previousCollapsed = new Set(collapsed.Get());
    const search = ctx.CreateEditor();
    let label = "";
    let project = "";
    let columnFilter = "";
    let tableSort;
    const tableWidths = { title: 240, status: 96, project: 110, labels: 130, checklist: 52, sessions: 46, updated: 58 };
    let columnResize;
    let lastResizePress;
    let tableFit;
    let tableScrollX = 0;
    let hScrollDrag;
    let gesture;
    let dropMotion;
    let borderClock;
    let borderPhase = 0;
    let windowVisible = true;
    const scroll = { x: 0, columns: new Map() };

    function projects() {
        const result = new Map();
        for (const tab of Tabs.List()) {
            if (!tab.directory) continue;
            const item = { server: tab.server, directory: tab.directory };
            result.set(projectKey(item), item);
        }
        for (const card of board.Get().cards) {
            if (card.project) result.set(projectKey(card.project), card.project);
        }
        return [...result.values()];
    }

    const tasks = taskDialogs(ctx, stores, sessions, projects);
    registerBoardTools(ctx, stores, sessions);
    search.Changed.Connect(() => { cancelDrag(); changed.Fire(); });
    Tabs.Changed.Connect(() => { refreshBorderClock(); changed.Fire(); });
    ctx.FocusChanged.Connect((focused) => { if (!focused) cancelDrag(); });
    App.VisibilityChanged.Connect((visible) => {
        windowVisible = visible;
        refreshBorderClock();
    });
    App.ReducedMotionChanged.Connect(refreshBorderClock);
    Sessions.RoutedChanged.Connect(refreshBorderClock);
    ctx.Disposing.Connect(stopBorderClock);

    function taskRunning(card) {
        return card.links.some((link) => {
            const session = Sessions.Get(link.id, link.server);
            return session?.busy || session?.status === "busy";
        });
    }

    function stopBorderClock() {
        if (borderClock) task.cancel(borderClock);
        borderClock = undefined;
    }

    function canAnimateBorder() {
        const panel = Layout.PanelState("main");
        return windowVisible && !App.ReducedMotion() && (panel === "visible" || panel === "selected") &&
            board.Get().cards.some(taskRunning);
    }

    function refreshBorderClock() {
        if (!canAnimateBorder()) {
            stopBorderClock();
            return;
        }
        if (borderClock) return;
        borderClock = task.spawn(async () => {
            while (canAnimateBorder()) {
                const visible = Layout.PanelState("main") === "visible";
                const dt = await task.wait(visible ? 1 / 30 : 0.2);
                if (!canAnimateBorder()) break;
                if (!visible || Layout.PanelState("main") !== "visible") continue;
                borderPhase = (borderPhase + dt / 4) % 1;
                changed.Fire();
            }
            borderClock = undefined;
        });
    }

    function cancelDrag() {
        if (!gesture) return;
        const active = gesture.active;
        gesture = undefined;
        if (active) changed.Fire();
    }

    function cardGesture(event, item, lane, geometry) {
        const id = item.card.id;
        if (event.phase === "down") {
            gesture = {
                id, item, lane, geometry, active: false,
                x: lane.x + columnInset - scroll.x,
                y: cardsTop + item.y - (scroll.columns.get(lane.column.id) ?? 0),
                pressX: event.x, pressY: event.y, dx: 0, dy: 0,
            };
            return;
        }
        if (gesture?.id !== id) return;
        const drag = gesture;
        if (event.cancelled) {
            cancelDrag();
            return;
        }
        const dx = event.dx;
        const dy = event.dy;
        const moved = dx * dx + dy * dy >= 25;
        if (event.phase === "up") {
            if (drag.active) {
                drag.dx = dx;
                drag.dy = dy;
                refreshLanding();
            }
            const target = drag.active && drag.target;
            cancelDrag();
            if (target) {
                dropMotion = { id, x: drag.x + dx - target.x, y: drag.y + dy - target.y };
                if (!moveTask(id, target.status, target.before, false)) dropMotion = undefined;
            }
            else if (!drag.active && !moved) tasks.open(id);
            return;
        }
        if (!drag.active && !moved) return;
        drag.active = true;
        drag.dx = dx;
        drag.dy = dy;
        refreshLanding();
        changed.Fire();
    }

    function refreshLanding() {
        if (!gesture?.active) return;
        const { id, geometry, x, y, pressX, pressY, dx, dy } = gesture;
        gesture.target = landingAt(geometry.columns, scroll,
            { x: x + pressX + dx, y: y + pressY + dy }, geometry, id, gesture.target);
    }

    function recordScroll(column, event) {
        if (column) scroll.columns.set(column, event.y ?? 0);
        else scroll.x = event.x ?? 0;
        if (gesture?.active) {
            refreshLanding();
            changed.Fire();
        }
    }

    function setDetailMode(mode) {
        if (!detailModes.includes(mode) || mode === detailLayout.Get().mode) return;
        detailLayout.Set({ ...detailLayout.Get(), mode });
    }

    function viewMode() {
        return detailLayout.Get().display === "table" ? "table" : "kanban";
    }

    function setViewMode(display) {
        if (!viewModes.includes(display) || display === viewMode()) return;
        detailLayout.Set({ ...detailLayout.Get(), display });
    }

    function toggleTableSort(key) {
        tableSort = tableSort?.key === key ? { key, desc: !tableSort.desc } : { key, desc: false };
        changed.Fire();
    }

    function autofitColumn(key) {
        if (!tableFit) return;
        const { visible, columns } = tableFit;
        const textWidth = (text, size) => Math.ceil(String(text).length * size * 0.58);
        const measure = (card) => {
            const column = columns.find((item) => item.id === card.status);
            const summary = cardSummary(card);
            switch (key) {
                case "title": return textWidth(card.title, 13) + 24;
                case "status": return 12 + textWidth(column?.title ?? card.status, 11) + 24;
                case "project": return 18 + textWidth(card.project ? projectTitle(card.project) : "—", 11) + 24;
                case "labels": {
                    const names = labels(card.labels);
                    return 24 + names.reduce((total, name) => total + textWidth(name, 11) + 14, 0) + Math.max(0, names.length - 1) * 5;
                }
                case "checklist": return 18 + textWidth(summary.items.length ? `${summary.items.length}/${summary.items.length}` : "—", 11) + 24;
                case "sessions": return 18 + textWidth("00", 11) + 24;
                case "updated": return textWidth(summary.date || "—", 11) + 24;
                default: return tableWidths[key] || 40;
            }
        };
        const maximum = key === "title" ? 640 : 360;
        tableWidths[key] = Math.round(Math.max(key === "title" ? 140 : 40, Math.min(maximum, Math.max(...visible.map(measure), 0))));
    }

    function resizeColumn(key, event) {
        if (event.cancelled) {
            columnResize = undefined;
            return;
        }
        if (event.phase === "down") {
            const now = Date.now();
            const double = lastResizePress?.key === key && now - lastResizePress.time < 400;
            lastResizePress = double ? undefined : { key, time: now };
            if (double) {
                columnResize = undefined;
                autofitColumn(key);
                changed.Fire();
                return;
            }
            columnResize = { key, start: event.dx || 0, width: tableWidths[key] };
            return;
        }
        if (!columnResize || columnResize.key !== key) return;
        tableWidths[key] = Math.max(key === "title" ? 140 : 40, columnResize.width + (event.dx || 0) - columnResize.start);
        if (event.phase === "up") columnResize = undefined;
        changed.Fire();
    }

    async function boardMenu() {
        const mode = detailLayout.Get().mode;
        const choice = await Menu.OpenAsync({
            anchorKey: "board-options", label: "Board options",
            items: [
                { id: "new-column", title: "New column", icon: "plus" },
                ...detailModes.map((id) => ({
                    id, title: id[0].toUpperCase() + id.slice(1) + " task details", checked: mode === id,
                })),
            ],
        });
        if (choice === "new-column") await createColumn();
        else if (choice) setDetailMode(choice);
    }

    async function cardMenu(card, event) {
        const choice = await Menu.OpenAsync({
            x: event.x, y: event.y, anchorKey: `card-${card.id}`, label: card.title,
            items: [
                { id: "edit", title: "Edit task" },
                { id: "remove", title: "Remove task", danger: true },
            ],
        });
        if (choice === "edit") tasks.edit({ card, inPanel: true });
        if (choice === "remove") await tasks.remove(card);
    }

    function moveTask(id, status, anchor, after) {
        if (!id || id === anchor) return;
        const current = board.Get();
        const peers = current.cards.filter((card) => card.status === status && card.id !== id);
        const index = peers.findIndex((card) => card.id === anchor);
        const destination = index < 0 ? peers.length : index + Number(after);
        const existing = current.cards.filter((card) => card.status === status).findIndex((card) => card.id === id);
        if (destination === existing) return false;
        board.Set(moveCard(current, id, status, destination));
        return true;
    }

    function moveColumn(id, index) {
        const current = board.Get();
        const column = current.columns.find((item) => item.id === id);
        if (!column) return;
        const columns = current.columns.filter((item) => item.id !== id);
        columns.splice(Math.max(0, Math.min(index, columns.length)), 0, column);
        board.Set({ ...current, columns });
    }

    async function createColumn() {
        const title = (await Dialog.PromptAsync({ title: "New column", placeholder: "Column name" }))?.trim();
        if (!title) return;
        const current = board.Get();
        board.Set({ ...current, columns: [...current.columns, { id: System.RandomId(), title, color: colors[0] }] });
    }

    async function deleteColumn(column) {
        const current = board.Get();
        const rest = current.columns.filter((item) => item.id !== column.id);
        if (!rest.length) return;
        const hasTasks = current.cards.some((card) => card.status === column.id);
        let destination;
        if (hasTasks) {
            destination = await Dialog.SelectAsync({
                title: `Remove ${column.title}`,
                body: "Choose where to move its tasks.",
                options: rest.map((item) => ({ value: item.id, label: item.title })),
            });
            if (!destination) return;
        } else if (!await Dialog.ConfirmAsync({ title: `Remove ${column.title}?`, destructive: true })) return;

        const latest = board.Get();
        const columns = latest.columns.filter((item) => item.id !== column.id);
        if (!columns.length || columns.length === latest.columns.length) return;
        const affected = latest.cards.filter((card) => card.status === column.id);
        if (affected.length && !columns.some((item) => item.id === destination)) {
            Toast.Error("Column changed", "Choose a destination for its tasks and try again.");
            return;
        }
        board.Set({
            columns,
            cards: [
                ...latest.cards.filter((card) => card.status !== column.id),
                ...affected.map((card) => ({ ...card, status: destination, updatedAt: nextTimestamp(card) })),
            ],
        });
        collapsed.Set(collapsed.Get().filter((id) => id !== column.id));
        if (columnFilter === column.id) columnFilter = "";
    }

    function toggleColumn(id) {
        const value = collapsed.Get();
        collapsed.Set(value.includes(id) ? value.filter((item) => item !== id) : [...value, id]);
    }

    async function columnMenu(column, index, count) {
        const choice = await Menu.OpenAsync({
            anchorKey: `column-menu-${column.id}`,
            label: `${column.title} options`,
            items: [
                { id: "rename", title: "Rename column" },
                { id: "color", title: "Change color" },
                { id: "left", title: "Move left", enabled: index > 0 },
                { id: "right", title: "Move right", enabled: index < count - 1 },
                { id: "collapse", title: "Collapse column" },
                { id: "delete", title: "Remove column", enabled: count > 1, danger: true },
            ],
        });
        if (choice === "left" || choice === "right") {
            const position = board.Get().columns.findIndex((item) => item.id === column.id);
            if (position >= 0) moveColumn(column.id, position + (choice === "left" ? -1 : 1));
        }
        if (choice === "collapse") toggleColumn(column.id);
        if (choice === "delete") await deleteColumn(column);
        if (choice === "rename" || choice === "color") {
            const value = choice === "rename"
                ? (await Dialog.PromptAsync({ title: "Rename column", initial: column.title }))?.trim()
                : await Dialog.SelectAsync({
                    title: "Column color",
                    value: column.color,
                    options: colors.map((color, i) => ({
                        value: color, label: ["Gray", "Blue", "Amber", "Accent", "Green", "Red"][i],
                    })),
                });
            if (!value) return;
            const latest = board.Get();
            const field = choice === "rename" ? "title" : "color";
            board.Set({ ...latest, columns: latest.columns.map((item) => item.id === column.id ? { ...item, [field]: value } : item) });
        }
    }

    function cardSummary(card) {
        const excerpt = card.description.split(/\r?\n/).filter((line) => !/^\s*(?:[-+*]|\d+[.)])\s+\[[ xX]\]/.test(line))
            .join(" ").trim().replace(/^[#>]+\s+/, "").replace(/\s+/g, " ");
        const items = checklist(card.description);
        const tags = labels(card.labels);
        const date = card.updatedAt ? I18n.Date(card.updatedAt, "monthDay") : "";
        const height = 22 + 16 + (card.project ? 20 : 0) + (excerpt ? 22 : 0) + (tags.length ? 22 : 0) + 18;
        return { excerpt, items, tags, date, height };
    }

    function runningBorder(width, height, palette) {
        const perimeter = 2 * (width + height);
        const tail = Math.min(70, perimeter / 6);
        const head = borderPhase * perimeter;
        const clear = ui.hex("#00000000");
        const edges = [
            { key: "top", start: 0, length: width, pin: { top: 0, left: 0 }, alongX: true, forward: true, angle: 90 },
            { key: "right", start: width, length: height, pin: { top: 0, right: 0 }, alongX: false, forward: true, angle: 180 },
            { key: "bottom", start: width + height, length: width, pin: { bottom: 0, left: 0 }, alongX: true, forward: false, angle: 270 },
            { key: "left", start: width * 2 + height, length: height, pin: { top: 0, left: 0 }, alongX: false, forward: false, angle: 0 },
        ];
        return edges.map(({ key, start, length, pin, alongX, forward, angle }) => {
            let local = head - start;
            if (local < 0) local += perimeter;
            if (local > length + tail) return null;
            const offset = forward ? local - tail : length - local;
            // Each highlight is clipped to a two-point edge before the card clips the corners.
            return ui.box({
                key: `running-${key}`, pin, w: alongX ? length : 2, h: alongX ? 2 : length, clip: true,
            }, [ui.box({
                key: "beam",
                pin: alongX ? { left: offset, top: 0 } : { left: 0, top: offset },
                w: alongX ? tail : 2, h: alongX ? 2 : tail,
                gradient: [clear, palette.edge, "accent", "text-strong", clear], angle,
            })]);
        }).filter(Boolean);
    }

    function renderCard(item, palette, active, reducedMotion, width, options = {}) {
        const { card, summary, height } = item;
        const selected = !options.preview && tasks.selected() === card.id;
        const animatedBorder = active && !reducedMotion && !options.preview;
        const rim = animatedBorder ? 2 : 1;
        const fill = selected ? palette.selected : palette.base;
        const [x, y] = reducedMotion || options.preview || gesture?.active ? [0, 0] : motion.value(`move-${card.id}`, [0, 0]);
        const footer = [];
        if (summary.items.length) footer.push(`${summary.items.filter((entry) => entry.checked).length}/${summary.items.length}`);
        if (card.links.length) footer.push(`${card.links.length} linked`);
        if (summary.date) footer.push(summary.date);
        return ui.col({
            key: `frame-${card.id}`, w: "full", h: height, pad: rim, shrink: false, radius: 8, clip: 8,
            fill: selected ? palette.edge : active ? palette.running : "border-base",
            offset: x || y ? { x, y } : undefined,
            enter: reducedMotion || options.preview || gesture?.active ? "none" : "fade slide-up spring:0.22",
        }, [
            ui.col({
                w: "full", h: "full", pad: 11 - rim, gap: 4, minW: 0, fill,
                hover: options.preview ? undefined : selected ? palette.selectedHover : palette.hover,
                hoverTransition: 0.12, radius: 7,
            }, [
                ui.text(card.title, { size: 13, weight: "medium", truncate: true, h: 16 }),
                ...(card.project ? [ui.row({ h: 16, gap: 4, align: "center" }, [
                    ui.icon("folder", { size: 11, color: "icon-weak" }),
                    ui.text(projectTitle(card.project), { size: 11, color: "text-weak", truncate: true, minW: 0 }),
                ])] : []),
                ...(summary.excerpt ? [ui.text(summary.excerpt, { size: 12, color: "text-weak", truncate: true, h: 18 })] : []),
                ...(summary.tags.length ? [ui.text(summary.tags.join(" · "), { size: 11, color: "text-weak", truncate: true, h: 18 })] : []),
                ui.row({ h: 14, gap: 5, align: "center" }, [
                    ...(summary.items.length ? [ui.icon("board", { size: 11, color: "icon-weak" })] : []),
                    ui.text(footer.join("  ·  "), { size: 11, color: "text-weak", truncate: true }),
                    ...(active ? [ui.box({ w: 5, h: 5, radius: 3, fill: "accent", help: "Linked session running" })] : []),
                ]),
            ]),
            ...(selected ? [ui.box({
                key: "selection-outline", pin: { left: 0, right: 0, top: 0, bottom: 0 },
                radius: 8, border: palette.edge, opacity: animatedBorder ? 0.65 : 1,
            })] : []),
            ...(animatedBorder ? runningBorder(width - columnInset * 2, height, palette) : []),
        ]);
    }

    function renderColumn(lane, index, count, geometry, filtered, running, reducedMotion, palette) {
        const { column, width, items } = lane;
        if (lane.collapsed) {
            return ui.col({ key: column.id, w: width, h: "full", py: 6, align: "center", gap: 8, fill: "bg-weak", border: "border-weak", radius: 8, clip: true }, [
                button("›", () => toggleColumn(column.id), { label: `Expand ${column.title}`, help: column.title, variant: "ghost" }),
                ui.row({
                    key: "rail-label", pin: { left: 30, top: 38 },
                    w: 152, h: 18, gap: 8, align: "center", rotate: 90, origin: { x: 0, y: 0 },
                    enter: reducedMotion ? "none" : "fade spring:0.20",
                }, [
                    ui.box({ w: 6, h: 6, radius: 3, fill: column.color }),
                    ui.text(column.title, { size: 12, weight: "medium", truncate: true, maxW: 112 }),
                    weak(String(items.length)),
                ]),
            ]);
        }
        const title = ui.row({ key: `title-${column.id}`, align: "center", gap: 6, w: "full", cursor: "grab" }, [
            ui.box({ w: 7, h: 7, radius: 4, fill: column.color }),
            ui.text(column.title, { grow: 1, minW: 0, size: 12, weight: "medium", truncate: true }),
            ui.text(String(items.length), { size: 11, color: "text-weaker", tabular: true }),
        ]);
        function headerTarget(key, after) {
            return ui.dropZone({ key, group: columnGroup, grow: 1, onDrop: (event) => {
                if (!event.data || event.data === column.id) return;
                const columns = board.Get().columns.filter((item) => item.id !== event.data);
                const position = columns.findIndex((item) => item.id === column.id);
                if (position >= 0) moveColumn(event.data, position + Number(after));
            } }, [ui.box({ h: 22, w: "full" })]);
        }
        const header = ui.col({ grow: 1, minW: 0 }, [
            ui.dragItem({ group: columnGroup, data: column.id, label: column.title, w: "full" }, [title]),
            ui.row({ pin: { left: 0, right: 0, top: 0 } }, [
                headerTarget(`header-before-${column.id}`, false), headerTarget(`header-after-${column.id}`, true),
            ]),
        ]);
        const drag = gesture?.active ? gesture : undefined;
        const destination = drag?.target?.status === column.id ? drag.target : undefined;
        const placeholder = destination ? ui.box({
            key: "drop-placeholder", w: "full", h: drag.item.height, shrink: false, radius: 8,
            fill: palette.drop, border: palette.edge,
        }) : null;
        const rows = items.flatMap((item) => {
            const { card } = item;
            const lifted = card.id === drag?.id;
            return [
                ...(destination?.before === card.id ? [placeholder] : []),
                ui.frame({
                    key: `card-${card.id}`, w: "full", h: item.height, shrink: false,
                    label: card.title, role: "button", focusable: true, help: card.title,
                    cursor: lifted ? "grabbing" : filtered ? "pointer" : "grab",
                    opacity: lifted ? 0 : 1,
                    pin: lifted ? { left: 0, right: 0, top: item.y } : undefined,
                    keys: ["Enter", "Space"],
                    onKey: () => tasks.open(card.id),
                    onPress: () => tasks.open(card.id),
                    onContextMenu: (event) => cardMenu(card, event),
                }, [ui.col({
                    key: `gesture-${card.id}`, w: "full", h: "full",
                    onDrag: filtered ? undefined : (event) => cardGesture(event, item, lane, geometry),
                }, [renderCard(item, palette, running.has(card.id), reducedMotion, width)])]),
            ];
        });
        if (destination && !destination.before) rows.push(placeholder);
        if (!items.length && !destination) rows.push(ui.col({ pad: 8, align: "center" }, [weak("No tasks yet")]));
        return ui.col({ key: column.id, layout: !reducedMotion, w: width, h: "full", gap: 8, pad: columnInset, fill: "bg-weak", border: "border-weak", radius: 8, clip: true }, [
            ui.row({ gap: 2, align: "center", px: 2, h: 24, shrink: false }, [
                header,
                iconButton("plus", `New task in ${column.title}`, () => tasks.edit({ status: column.id, project: selectedProject(), inPanel: true })),
                button("⋯", () => columnMenu(column, index, count), { key: `column-menu-${column.id}`, label: `${column.title} options`, variant: "ghost", menuTrigger: true }),
                button("‹", () => toggleColumn(column.id), { label: `Collapse ${column.title}`, variant: "ghost" }),
            ]),
            ui.col({ key: `scroll-${column.id}`, grow: 1, minH: 0, scrollY: true, gap,
                onScroll: (event) => recordScroll(column.id, event),
            }, rows),
        ]);
    }

    function selectedProject() {
        if (project) return projects().find((item) => projectKey(item) === project) ?? null;
        return undefined;
    }

    function renderTable(visible, running, palette, boardWidth, filtered) {
        const show = {
            project: boardWidth >= 680,
            labels: boardWidth >= 820,
            checklist: boardWidth >= 480,
            sessions: boardWidth >= 560,
            updated: boardWidth >= 500,
        };
        // Only the right edge gets a border; the table's own border closes the last column.
        const sides = (key) => ({ top: 0, right: key === "updated" ? 0 : 1, bottom: 0, left: 0 });
        const resizer = (key) => ui.box({
            key: `resize-${key}`, pin: { right: -4, top: 0, bottom: 0 }, w: 9,
            cursor: "col-resize", help: "Drag to resize; double-click to fit",
            onDrag: (event) => resizeColumn(key, event),
        });
        const cell = (key, width, border, content, extra) => ui.frame({
            key, w: width, shrink: false, minW: 0, h: "full", align: "start", justify: "center",
            px: 10, border: "border-weak", borderSides: border, ...extra,
        }, content);
        const headerCell = (key, title, sortable) => {
            const active = sortable && tableSort?.key === key;
            const extra = sortable ? {
                role: "button", focusable: true, label: `Sort by ${title}`, cursor: "pointer",
                hover: palette.hover, onPress: () => toggleTableSort(key),
            } : {};
            return cell(`sort-${key}`, tableWidths[key], sides(key), [
                ui.text(active ? `${title} ${tableSort.desc ? "▼" : "▲"}` : title, {
                    size: 11, color: active ? "text-base" : "text-weak", w: "full", minW: 0, truncate: true,
                }),
                resizer(key),
            ], extra);
        };
        const cells = [
            headerCell("title", "Task", true),
            headerCell("status", "Status", true),
            ...(show.project ? [headerCell("project", "Project", true)] : []),
            ...(show.labels ? [headerCell("labels", "Labels", true)] : []),
            ...(show.checklist ? [headerCell("checklist", "Checks", false)] : []),
            ...(show.sessions ? [headerCell("sessions", "Sessions", true)] : []),
            ...(show.updated ? [headerCell("updated", "Updated", true)] : []),
            ui.box({ key: "header-spacer", grow: 1, minW: 0 }),
        ];
        const columns = board.Get().columns;
        tableFit = { visible, columns };
        const sorted = tableSort ? sortTableCards(visible, columns, tableSort.key, tableSort.desc) : tableCards(visible, columns);
        // shortcut: rows render eagerly like the columns; switch to ui.virtualList if boards grow past a few hundred tasks.
        const rows = sorted.flatMap((card, index) => {
            const column = columns.find((item) => item.id === card.status);
            const summary = cardSummary(card);
            const selected = tasks.selected() === card.id;
            const row = ui.frame({
                key: `table-row-${card.id}`, direction: "row", h: 30, gap: 0, align: "stretch", px: 0,
                role: "button", focusable: true, label: card.title, help: card.title, cursor: "pointer",
                fill: selected ? palette.selected : undefined, hover: selected ? palette.selectedHover : palette.hover,
                keys: ["Enter", "Space"], onKey: () => tasks.open(card.id), onPress: () => tasks.open(card.id),
                onContextMenu: (event) => cardMenu(card, event),
            }, [
                cell(`cell-title-${card.id}`, tableWidths.title, sides("title"), [
                    ui.text(card.title, { size: 13, weight: "medium", w: "full", minW: 0, truncate: true }),
                ]),
                cell(`cell-status-${card.id}`, tableWidths.status, sides("status"), [
                    ui.row({ w: "full", gap: 5, align: "center", minW: 0 }, [
                        ui.box({ w: 7, h: 7, radius: 4, fill: column?.color ?? "text-weaker", shrink: false }),
                        ui.text(column?.title ?? card.status, { size: 11, color: "text-weak", minW: 0, truncate: true }),
                        ...(running.has(card.id) ? [ui.box({ w: 5, h: 5, radius: 3, fill: "accent", help: "Linked session running" })] : []),
                    ]),
                ]),
                ...(show.project ? [cell(`cell-project-${card.id}`, tableWidths.project, sides("project"), [
                    card.project ? ui.row({ w: "full", gap: 4, align: "center", minW: 0 }, [
                        ui.icon("folder", { size: 11, color: "icon-weak" }),
                        ui.text(projectTitle(card.project), { size: 11, color: "text-weak", minW: 0, truncate: true }),
                    ]) : ui.text("—", { size: 11, color: "text-weaker" }),
                ])] : []),
                ...(show.labels ? [cell(`cell-labels-${card.id}`, tableWidths.labels, sides("labels"), [
                    ui.text(summary.tags.join(" · ") || "—", { size: 11, color: "text-weak", w: "full", truncate: true }),
                ])] : []),
                ...(show.checklist ? [cell(`cell-checklist-${card.id}`, tableWidths.checklist, sides("checklist"), [
                    ui.text(summary.items.length ? `${summary.items.filter((item) => item.checked).length}/${summary.items.length}` : "—", { size: 11, color: "text-weak", w: "full", tabular: true }),
                ])] : []),
                ...(show.sessions ? [cell(`cell-sessions-${card.id}`, tableWidths.sessions, sides("sessions"), [
                    ui.text(card.links.length ? String(card.links.length) : "—", { size: 11, color: "text-weak", w: "full", tabular: true }),
                ])] : []),
                ...(show.updated ? [cell(`cell-updated-${card.id}`, tableWidths.updated, sides("updated"), [
                    ui.text(summary.date || "—", { size: 11, color: "text-weak", w: "full", tabular: true }),
                ])] : []),
                ui.box({ key: `spacer-${card.id}`, grow: 1, minW: 0 }),
            ]);
            return index < sorted.length - 1 ? [row, ui.divider({ key: `table-divider-${card.id}` })] : [row];
        });
        const totalWidth = [
            tableWidths.title, tableWidths.status,
            ...(show.project ? [tableWidths.project] : []),
            ...(show.labels ? [tableWidths.labels] : []),
            ...(show.checklist ? [tableWidths.checklist] : []),
            ...(show.sessions ? [tableWidths.sessions] : []),
            ...(show.updated ? [tableWidths.updated] : []),
        ].reduce((total, width) => total + width, 0);
        const viewportWidth = Math.max(240, boardWidth - 26);
        const contentWidth = Math.max(viewportWidth, totalWidth);
        const maxScroll = Math.max(0, contentWidth - viewportWidth);
        tableScrollX = Math.min(tableScrollX, maxScroll);
        const trackWidth = Math.max(40, viewportWidth - 8);
        const thumbWidth = Math.max(36, Math.round(trackWidth * viewportWidth / contentWidth));
        const travel = Math.max(1, trackWidth - thumbWidth);
        const thumbX = Math.round((tableScrollX / (maxScroll || 1)) * travel);
        const horizontalBar = maxScroll ? ui.row({
            key: "table-hscroll", h: 12, w: "full", px: 4, align: "center", shrink: false,
            fill: "bg-weak", radius: 6,
        }, [
            ui.box({
                key: "table-hscroll-thumb", w: thumbWidth, h: 6, radius: 3, fill: "text-weak", ml: thumbX,
                cursor: "grab", help: "Drag to scroll sideways",
                onDrag: (event) => {
                    if (event.phase === "down") { hScrollDrag = tableScrollX; return; }
                    if (event.phase === "cancelled") { hScrollDrag = undefined; return; }
                    if (hScrollDrag === undefined) return;
                    tableScrollX = Math.max(0, Math.min(maxScroll, Math.round(hScrollDrag + event.dx * (maxScroll / travel))));
                    if (event.phase === "up") hScrollDrag = undefined;
                    changed.Fire();
                },
            }),
        ]) : null;
        return ui.col({ key: "board-table", w: "full", h: "full", minH: 0, fill: "bg-base", border: "border-weak", radius: 8, clip: true }, [
            ui.col({ key: "table-viewport", grow: 1, minH: 0, w: "full", clip: true }, [
                ui.col({ key: "table-content", w: contentWidth, shrink: false, h: "full", minH: 0,
                    offset: tableScrollX ? { x: -tableScrollX, y: 0 } : undefined,
                }, [
                    ui.row({ key: "table-header", h: 28, gap: 0, align: "stretch", fill: "bg-weak", shrink: false, w: "full" }, cells),
                    ui.divider({ key: "table-header-rule" }),
                    ui.col({ key: "table-rows", grow: 1, minH: 0, w: "full", scrollY: true },
                        rows.length ? rows : [ui.col({ pad: 16, align: "center" }, [weak(filtered ? "No matching tasks" : "No tasks yet")])]),
                ]),
            ]),
            ...(horizontalBar ? [horizontalBar] : []),
        ]);
    }

    function render(view, props) {
        const value = board.Get();
        changed.Version();
        const layout = detailLayout.Get();
        const detail = tasks.renderDetail(view);
        const width = props.width || 720;
        const overlay = layout.mode === "overlay";
        if (detail && (layout.mode === "full" || width < (overlay ? 380 : 540))) {
            return ui.col({ w: "full", h: "full", fill: "bg-base" }, [detail]);
        }

        const running = new Set(value.cards.filter(taskRunning).map((card) => card.id));
        const query = search.Text().trim().toLowerCase();
        const filtered = !!(query || label || project || columnFilter);
        const visible = value.cards.filter((card) => matchesCard(card, query, label, project, columnFilter));
        const labelOptions = [...new Set(value.cards.flatMap((card) => labels(card.labels)))].sort();
        const dividerWidth = 6;
        const firstMin = overlay ? 56 : 240;
        const detailSpace = overlay ? width - 24 : width;
        const firstMax = detailSpace - 280 - dividerWidth;
        const preferredWidth = overlay ? layout.overlayWidth ?? 380 : layout.width;
        const firstWidth = Math.max(firstMin, Math.min(firstMax, detailSpace - preferredWidth - dividerWidth));
        const boardWidth = detail && !overlay ? firstWidth : width;
        const columnCount = value.columns.length;
        const collapsedById = new Set(collapsed.Get());
        const collapse = value.columns.map((column) => motion.value(`rail-${column.id}`, [Number(collapsedById.has(column.id))])[0]);
        const collapsedCount = collapse.reduce((total, fraction) => total + fraction, 0);
        const columnWidth = Math.max(218, Math.floor(
            (boardWidth - 24 - columnGap * (columnCount - 1) - 42 * collapsedCount) / Math.max(1, columnCount - collapsedCount)
        ));
        const wide = boardWidth >= 660;
        const base = Theme.Resolve("bg-base");
        const text = Theme.Resolve("text-base");
        const cardBase = mix(base, text, 0.075);
        const accent = mix(Theme.Resolve("accent"), text, 0.43);
        const palette = {
            base: ui.hex(cardBase),
            hover: ui.hex(mix(cardBase, text, 0.04)),
            selected: ui.hex(mix(cardBase, accent, 0.20)),
            selectedHover: ui.hex(mix(cardBase, accent, 0.23)),
            edge: ui.hex(mix(cardBase, accent, 0.65)),
            running: ui.hex(mix(cardBase, accent, 0.30)),
            drop: ui.hex(mix(cardBase, accent, 0.13)),
        };
        const lanes = boardColumns(value.columns, collapse.map((fraction) => columnWidth * (1 - fraction) + 42 * fraction),
            collapse.map((fraction) => fraction > 0.70), visible, cardSummary);
        const geometry = {
            columns: lanes, width: boardWidth - 24,
            // Toolbar, board padding, footer and their gaps are fixed while dragging.
            height: props.height - 24 - 20 - 24 - 13 - (wide ? 0 : 34) - (boardWidth < 328 ? 30 : 0),
        };
        const filters = [
            ui.field({
                key: "board-search", editor: search, label: "Search tasks", placeholder: "Search tasks…",
                size: "small", clearable: !!search.Text(), w: wide ? 220 : Math.max(100, Math.min(180, boardWidth - 220)),
            }),
            ui.select({
                key: "board-label", label: "Label filter", maxW: 132, value: label ? `label:${label}` : allFilterOptions,
                options: [{ value: allFilterOptions, label: "All labels" }, ...labelOptions.map((value) => ({ value: `label:${value}`, label: value }))],
                onChange: (event) => {
                    label = event.value?.startsWith("label:") ? event.value.slice("label:".length) : "";
                    changed.Fire();
                },
            }),
            ui.select({
                key: "board-project", label: "Project filter", maxW: 152, value: project || allFilterOptions,
                options: [{ value: allFilterOptions, label: "All projects" }, { value: "none", label: "No project" },
                    ...projects().map((item) => ({ value: projectKey(item), label: projectTitle(item) }))],
                onChange: (event) => {
                    project = event.value === allFilterOptions ? "" : event.value ?? "";
                    changed.Fire();
                },
            }),
            ui.select({
                key: "board-column", label: "Column filter", maxW: 132, value: columnFilter || allFilterOptions,
                options: [{ value: allFilterOptions, label: "All columns" },
                    ...value.columns.map((column) => ({ value: column.id, label: column.title }))],
                onChange: (event) => {
                    columnFilter = event.value === allFilterOptions ? "" : event.value ?? "";
                    changed.Fire();
                },
            }),
        ];

        // Keep the native editor and drop zones live: cached Rune nodes can retain stale
        // editor snapshots or stop registering their drop targets.
        const table = viewMode() === "table";
        const drag = table ? undefined : gesture?.active ? gesture : undefined;
        const columns = ui.row({
            key: "columns", h: "full", minH: 0, w: "full", scrollX: true, gap: columnGap,
            onScroll: (event) => recordScroll(undefined, event),
        }, lanes.map((lane, index) =>
            renderColumn(lane, index, columnCount, geometry, filtered, running, view.reducedMotion, palette)
        ));
        const workspace = ui.frame({
            key: "board-workspace", direction: "box", grow: 1, minH: 0, w: "full", clip: true,
            keys: drag ? ["Escape"] : undefined, onKey: cancelDrag,
        }, [
            table ? renderTable(visible, running, palette, boardWidth, filtered) : columns,
            ...(drag ? [ui.col({
                key: "drag-preview", pin: { left: drag.x + drag.dx, top: drag.y + drag.dy },
                w: drag.lane.width - columnInset * 2, opacity: 0.96, shadow: "floating", radius: 8, raise: true,
            }, [renderCard(drag.item, palette, false, view.reducedMotion, drag.lane.width, { preview: true })])] : []),
        ]);
        function renderBoard(body) {
            return ui.col({ key: "board-content", w: "full", h: "full", pad: 12, gap: 10, fill: "bg-base" }, [
                ui.row({ key: "board-toolbar", align: "center", gap: 6, wrap: true }, [
                    ui.row({ align: "center", gap: 2 }, [
                        ui.text("Board", { size: 14, weight: "semibold" }),
                        button("⚙", () => Layout.OpenSettings("board"), { label: "Board settings", help: "Board settings", variant: "ghost" }),
                    ]),
                    ...(wide ? filters : []),
                    ui.segmented({
                        key: "board-view", value: viewMode(),
                        items: [
                            { id: "kanban", icon: "layout-right-partial", label: "Kanban view" },
                            { id: "table", icon: "bullet-list", label: "Table view" },
                        ],
                        onChange: (event) => setViewMode(event.value),
                    }),
                    ui.spacer(),
                    button("New task", () => tasks.edit({ project: selectedProject(), inPanel: true }), { icon: "plus", variant: "neutral" }),
                    button("⋯", boardMenu, { key: "board-options", label: "Board options", help: "Columns and task layout", menuTrigger: true, variant: "ghost" }),
                ]),
                ...(!wide ? [ui.row({ key: "board-filters", align: "center", gap: 6, wrap: true }, filters)] : []),
                ...(filtered ? [ui.row({ align: "center", gap: 6 }, [
                    weak(`${visible.length} of ${value.cards.length} tasks`),
                    button("Clear filters", () => { search.SetText(""); label = ""; project = ""; columnFilter = ""; changed.Fire(); }, { variant: "ghost" }),
                ])] : []),
                body,
                ui.row({ justify: "end" }, [ui.text(`v${version}`, { size: 10, color: "text-weaker", tabular: true })]),
            ]);
        }
        if (!detail) return renderBoard(workspace);
        const backdrop = ui.box({
            w: "full", h: "full", fill: ui.hex(base.slice(0, 7) + "36"),
            role: "button", label: "Close task details", focusable: true, onPress: tasks.closeDetail,
        });
        const detailPane = ui.splitPane({
            key: overlay ? "board-overlay" : "board-split", w: "full", h: "full", size: firstWidth,
            minSize: firstMin, maxSize: firstMax,
            onResize: (event) => {
                if (typeof event.size !== "number") return;
                const key = overlay ? "overlayWidth" : "width";
                detailLayout.Set({ ...detailLayout.Get(), [key]: detailSpace - event.size - dividerWidth });
            },
        }, [overlay ? backdrop : renderBoard(workspace), ui.col({
            key: "detail-pane", w: "full", h: "full", fill: "bg-base", border: "border-base", radius: 8, clip: 8,
            enter: view.reducedMotion ? "none" : overlay ? "fade slide-left spring:0.25" : "fade spring:0.18",
            exit: view.reducedMotion ? "none" : "fade spring:0.15",
        }, [detail])]);
        return overlay ? renderBoard(ui.box({ grow: 1, minH: 0, w: "full", clip: true }, [
            workspace,
            ui.col({ pin: { left: 0, top: 0, right: 0, bottom: 0 } }, [detailPane]),
        ])) : detailPane;
    }

    ctx.AddPanel({
        id: "main", title: "Board", icon: "board", width: 720, render,
        onFocus: refreshBorderClock, onClose: stopBorderClock,
    });
    ctx.AddCommand({ id: "open", title: "Board: Open board", slash: { name: "board" }, requiresSession: true, run: () => Layout.OpenPanel("main") });
    ctx.AddCommand({ id: "new", title: "Board: New task", run: () => tasks.edit({}) });
    ctx.AddCommand({ id: "from-session", title: "Board: New task from this session", requiresSession: true, run: tasks.fromSession });
    ctx.AddSlot({
        id: "shortcut", at: "session.header", order: 30,
        render: (view) => view.Memo("shortcut", board.Version(), () => ui.row({}, [button(String(board.Get().cards.length), async () => {
            const choice = await Menu.OpenAsync({
                anchorKey: "board-shortcut", label: "Board",
                items: [
                    { id: "open", title: "Open Board" },
                    { id: "new", title: "New Task" },
                    { id: "from-session", title: "New Task from this Session" },
                ],
            });
            if (choice === "open") Layout.OpenPanel("main");
            if (choice === "new") tasks.edit({});
            if (choice === "from-session") await tasks.fromSession();
        }, { key: "board-shortcut", icon: "board", label: `Board · ${board.Get().cards.length}`, help: "Board", variant: "ghost-muted", menuTrigger: true })])),
    });
    const agentSetting = { id: "agent-tools", title: "Enable Board agent tools", description: "Let agents read and change this board." };
    const layoutSetting = { id: "task-layout", title: "Task detail layout", description: "Choose where a task opens in the Board panel." };
    ctx.AddSettingsPage({
        id: "board", title: "Board", icon: "board", entries: [layoutSetting, agentSetting],
        render: (view) => view.Memo("board-settings", `${toolsEnabled.Version()}:${detailLayout.Version()}`, () => ui.settingsList({}, [
            ui.settingsRow(layoutSetting, ui.select({
                label: "Task detail layout", value: detailLayout.Get().mode,
                options: [{ value: "overlay", label: "Overlay" }, { value: "split", label: "Split" }, { value: "full", label: "Full" }],
                onChange: (event) => setDetailMode(event.value),
            })),
            ui.settingsRow(agentSetting, ui.switch({
                checked: toolsEnabled.Get(), label: agentSetting.title, onChange: (event) => toolsEnabled.Set(!!event.checked),
            })),
        ])),
    });
    board.Changed.Connect(() => {
        cancelDrag();
        const next = board.Get();
        if (columnFilter && !next.columns.some((column) => column.id === columnFilter)) columnFilter = "";
        const before = cardPositions(previousBoard);
        for (const [id, target] of cardPositions(next)) {
            const source = before.get(id);
            if (!source) continue;
            const crossed = source.status !== target.status;
            if (!crossed && source.order === target.order) continue;
            const key = `move-${id}`;
            if (dropMotion?.id === id) {
                motion.start(key, [dropMotion.x, dropMotion.y], [0, 0], 0.22);
            } else {
                const [x, y] = motion.value(key, [0, 0]);
                const dx = crossed ? Math.sign(source.column - target.column) * 42 : 0;
                const dy = Math.sign(source.order - target.order) * 26;
                motion.start(key, [
                    Math.max(-48, Math.min(48, x + dx)),
                    Math.max(-32, Math.min(32, y + dy)),
                ], [0, 0], 0.29);
            }
        }
        dropMotion = undefined;
        previousBoard = next;
        refreshBorderClock();
        changed.Fire();
    });
    collapsed.Changed.Connect(() => {
        cancelDrag();
        const target = new Set(collapsed.Get());
        for (const { id } of board.Get().columns) {
            const before = Number(previousCollapsed.has(id));
            const after = Number(target.has(id));
            if (before === after) continue;
            const key = `rail-${id}`;
            motion.start(key, motion.value(key, [before]), [after], 0.25);
        }
        previousCollapsed = target;
        changed.Fire();
    });
    detailLayout.Changed.Connect(() => changed.Fire());
    stores.starting.Changed.Connect(() => changed.Fire());
    Sessions.Changed.Connect(() => { refreshBorderClock(); changed.Fire(); });
});
