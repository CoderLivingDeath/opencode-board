import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { test } from "node:test"

function load(name) {
  const module = { exports: {} }
  const source = readFileSync(new URL(`../rune/opencode-board/${name}.js`, import.meta.url), "utf8")
  runInNewContext(source, { module })
  return module.exports
}

test("Rune drop slots account for both scroll axes and the lifted card's removed space", () => {
  const { boardColumns, landingAt } = load("drag")
  const columns = boardColumns(
    [{ id: "a" }, { id: "b" }, { id: "c" }], [200, 42, 200], [false, true, false],
    [{ id: "source", status: "a" }, { id: "second", status: "a" }, { id: "other", status: "c" }],
    () => ({ height: 80 }),
  )
  const scroll = { x: 50, columns: new Map([["a", 15]]) }
  const viewport = { width: 450, height: 200 }
  const slot = landingAt(columns, scroll, { x: 25, y: 45 }, viewport, "source")
  assert.equal(slot.before, "second")
  assert.equal(slot.y, 25)
  assert.equal(landingAt(columns, scroll, { x: 175, y: 70 }, viewport, "source"), undefined)
  const end = landingAt(columns, scroll, { x: 225, y: 175 }, viewport, "source")
  assert.equal(end.status, "c")
  assert.equal(end.before, undefined)
  assert.equal(end.x, 220)
  assert.equal(end.y, 126)
  assert.equal(landingAt(columns, scroll, { x: 225, y: 201 }, viewport, "source"), undefined)
})

test("Rune filters combine search, labels, project, and column", () => {
  const { matchesCard } = load("model")
  const card = { title: "Build board", description: "Keep notes", labels: "ui, desktop", status: "backlog", project: { server: "s", directory: "/p" } }
  assert.equal(matchesCard(card, "build", "", "", ""), true)
  assert.equal(matchesCard(card, "BUILD", "desktop", JSON.stringify(["s", "/p"]), "backlog"), true)
  assert.equal(matchesCard(card, "", "", "", "done"), false)
  assert.equal(matchesCard(card, "missing", "", "", ""), false)
  assert.equal(matchesCard({ ...card, project: undefined }, "", "", "none", ""), true)
})

test("Rune table headers sort by content and reverse on the same key", () => {
  const { sortTableCards } = load("model")
  const columns = [{ id: "backlog" }, { id: "ready" }, { id: "done" }]
  const cards = [
    { id: "b", title: "Beta", status: "done", labels: "ui", links: [{ id: "s1", server: "x" }], updatedAt: 2 },
    { id: "a", title: "Alpha", status: "backlog", labels: "api", links: [], updatedAt: 1 },
  ]
  assert.equal(sortTableCards(cards, columns, "title", false).map((c) => c.id).join(","), "a,b")
  assert.equal(sortTableCards(cards, columns, "title", true).map((c) => c.id).join(","), "b,a")
  assert.equal(sortTableCards(cards, columns, "status", false).map((c) => c.id).join(","), "a,b")
  assert.equal(sortTableCards(cards, columns, "sessions", true).map((c) => c.id).join(","), "b,a")
})

test("Rune table view keeps column order and priority inside each column", () => {
  const { tableCards } = load("model")
  const columns = [{ id: "a" }, { id: "b" }, { id: "c" }]
  const cards = [
    { id: "done", status: "c" },
    { id: "first", status: "a" },
    { id: "second", status: "a" },
    { id: "middle", status: "b" },
    { id: "orphan", status: "removed" },
  ]
  assert.equal(tableCards(cards, columns).map((card) => card.id).join(","), "first,second,middle,done,orphan")
  assert.deepEqual(cards.map((card) => card.id), ["done", "first", "second", "middle", "orphan"])
  assert.equal(tableCards([], columns).length, 0)
})

test("Rune renders standalone checkboxes inline and keeps complex Markdown intact", () => {
  const { descriptionBlocks } = load("model")
  const source = "Intro\r\n\r\n- [ ] First\r\n- [x] Second\r\n\r\n> - [ ] Quoted\r\n\r\n~~~\r\n- [ ] Code\r\n~~~"
  const { blocks, remaining } = descriptionBlocks(source)
  assert.equal(blocks[0].text, "Intro")
  assert.equal(blocks[1].rows.map((row) => row.text).join("|"), "First|Second")
  assert.equal(source[blocks[1].rows[0].offset], " ")
  assert.equal(source[blocks[1].rows[1].offset], "x")
  assert.match(blocks[2].text, /> - \[ \] Quoted/)
  assert.match(blocks[2].text, /~~~\r\n- \[ \] Code/)
  assert.equal(remaining.map((row) => row.text).join("|"), "Quoted")
})
