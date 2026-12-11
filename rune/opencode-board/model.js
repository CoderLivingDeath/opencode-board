const colors = ["text-weak", "status-info", "status-warning", "accent", "status-success", "status-danger"];

function initialBoard() {
    return {
        cards: [],
        columns: [
            { id: "backlog", title: "Backlog", color: colors[0] },
            { id: "ready", title: "Ready", color: colors[1] },
            { id: "progress", title: "In progress", color: colors[2] },
            { id: "review", title: "Review", color: colors[3] },
            { id: "done", title: "Done", color: colors[4] },
        ],
    };
}

function labels(text) {
    return [...new Set(text.split(",").map((label) => label.trim()).filter(Boolean))];
}

function projectKey(project) {
    return project ? JSON.stringify([project.server, project.directory]) : "none";
}

function projectTitle(project) {
    return project.name || project.directory.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || project.directory;
}

const tableSortValues = {
    title: (card) => card.title.toLowerCase(),
    status: (card, columns) => {
        const index = columns.findIndex((column) => column.id === card.status);
        return index < 0 ? columns.length : index;
    },
    project: (card) => card.project ? projectTitle(card.project).toLowerCase() : "",
    labels: (card) => labels(card.labels).join(", ").toLowerCase(),
    sessions: (card) => card.links.length,
    updated: (card) => card.updatedAt || 0,
};

function sortTableCards(cards, columns, key, descending) {
    const value = tableSortValues[key];
    if (!value) return tableCards(cards, columns);
    const direction = descending ? -1 : 1;
    return tableCards(cards, columns).sort((a, b) => {
        const left = value(a, columns);
        const right = value(b, columns);
        if (left === right) return 0;
        return typeof left === "number" && typeof right === "number"
            ? (left - right) * direction
            : String(left).localeCompare(String(right)) * direction;
    });
}

function moveCard(board, id, status, position) {
    const card = board.cards.find((item) => item.id === id);
    if (!card || !board.columns.some((column) => column.id === status)) return board;
    const cards = board.cards.filter((item) => item.id !== id);
    const anchor = cards.filter((item) => item.status === status)[position];
    cards.splice(anchor ? cards.indexOf(anchor) : cards.length, 0, {
        ...card, status, updatedAt: nextTimestamp(card),
    });
    return { ...board, cards };
}

function matchesCard(card, query, label, project, status) {
    return (!status || card.status === status) &&
        (!project || projectKey(card.project) === project) &&
        (!label || labels(card.labels).includes(label)) &&
        `${card.title} ${card.description} ${card.labels}`.toLowerCase().includes(String(query || "").trim().toLowerCase());
}

function tableCards(cards, columns) {
    const order = new Map(columns.map((column, index) => [column.id, index]));
    // Stable sort keeps the board's priority order inside each column.
    return [...cards].sort((a, b) => (order.get(a.status) ?? columns.length) - (order.get(b.status) ?? columns.length));
}

function nextTimestamp(card) {
    return Math.max(Date.now(), (card.updatedAt || 0) + 1);
}

// Keep offsets in the original Markdown and skip fenced code.
function checklist(source) {
    const items = [];
    let offset = 0;
    let fence;
    let htmlEnd;
    for (const line of source.split(/(\r\n|\n|\r)/)) {
        if (/^[\r\n]+$/.test(line)) {
            offset += line.length;
            continue;
        }
        const marker = /^[ \t]*(?:>[ \t]*)*(?:(?:[-+*]|\d+[.)])[ \t]+)?(([`~])\2{2,})(.*)/.exec(line);
        if (htmlEnd) {
            if (htmlEnd.test(line)) htmlEnd = undefined;
        } else if (marker) {
            const run = marker[1];
            if (!fence) fence = run;
            else if (run[0] === fence[0] && run.length >= fence.length && !marker[3].trim()) fence = undefined;
        } else if (!fence) {
            const html = /^ {0,3}(?:>[ \t]*)*<(!--|div\b|pre\b|table\b|details\b|script\b|style\b|textarea\b)/i.exec(line);
            if (html) {
                const end = html[1] === "!--" ? /-->/ : new RegExp(`</${html[1]}\\s*>`, "i");
                if (!end.test(line.slice(html[0].length))) htmlEnd = end;
            } else {
                const match = /^( {0,3}(?:> ? {0,3})*(?:[-+*]|\d+[.)])[ \t]+)\[([ xX])\](?:[ \t]+(.*)|$)/.exec(line);
                if (match) items.push({
                    start: offset,
                    end: offset + line.length,
                    offset: offset + match[1].length + 1,
                    checked: match[2] !== " ",
                    text: (match[3] || "").trim(),
                });
            }
        }
        offset += line.length;
    }
    return items;
}

// Keep rich Markdown intact. Replace only standalone checkbox blocks whose
// entire contents can be drawn as interactive rows without changing the format.
function descriptionBlocks(source) {
    const items = checklist(source);
    const byStart = new Map(items.map((item) => [item.start, item]));
    const blocks = [];
    const remaining = new Set(items);
    let offset = 0;
    let markdownStart = 0;
    for (const block of source.split(/((?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r(?!\n)|\n)(?:[ \t]*(?:\r\n|\r(?!\n)|\n))*)/)) {
        const start = offset;
        offset += block.length;
        const rows = [];
        let lineStart = start;
        for (const line of block.split(/\r\n|\n|\r/)) {
            const item = byStart.get(lineStart);
            if (!/^[-+*][ \t]+\[/.test(line) || !item || item.end !== lineStart + line.length) break;
            rows.push(item);
            lineStart = item.end + (source.slice(item.end, item.end + 2) === "\r\n" ? 2 : 1);
        }
        if (!rows.length || rows[rows.length - 1].end !== offset) continue;
        const text = source.slice(markdownStart, start).trim();
        if (text) blocks.push({ text });
        blocks.push({ rows });
        for (const item of rows) remaining.delete(item);
        markdownStart = offset;
    }
    const text = source.slice(markdownStart).trim();
    if (text) blocks.push({ text });
    return { blocks, remaining: [...remaining] };
}

function taskPrompt(card, toolsEnabled) {
    const intro = `Work on board task "${card.title}" (task_id: ${card.id}).`;
    const instruction = toolsEnabled
        ? `${intro} Use board_get and board_update to mark checkboxes as you complete them.`
        : intro;
    return [instruction, card.description].filter(Boolean).join("\n\n");
}

function boardStores(ctx) {
    const Store = ctx.GetService("Store");
    return {
        board: Store.Value("board", initialBoard()),
        toolsEnabled: Store.Value("agent-tools", true),
        starting: Store.Memory("starting", {}),
    };
}

module.exports = { colors, labels, matchesCard, projectKey, projectTitle, checklist, descriptionBlocks, tableCards, sortTableCards, moveCard, nextTimestamp, taskPrompt, boardStores };
