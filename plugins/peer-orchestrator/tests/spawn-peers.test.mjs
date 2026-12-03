import assert from "node:assert/strict"
import { test } from "node:test"
import { resolve } from "node:path"
import plugin from "../src/index.ts"

async function harness(options = {}) {
  const calls = { create: [], get: [], agents: [], prompts: [], events: [], stored: [] }
  const sessions = new Map()
  let tool
  const ctx = {
    location: { directory: "C:/orchestrator" },
    rpc: { register: async () => ({ events: { emit: async (...args) => calls.events.push(args) } }) },
    storage: {
      get: async () => options.previous ?? [],
      set: async (_key, workers) => { calls.stored = workers },
    },
    tool: { transform: async (callback) => callback({ add: (value) => { tool = value } }) },
    agent: { get: async (input) => {
      calls.agents.push(input)
      if (input.agentID === "missing") throw new Error("AgentNotFound")
      return { data: { id: options.resolvedID ?? input.agentID, mode: options.mode ?? "all" } }
    } },
    session: {
      create: async (input) => {
        calls.create.push(input)
        const session = {
          id: `ses_${calls.create.length}`, title: input.title,
          agent: options.fallback ?? input.agent ?? "plan",
          ...(options.parentID ? { parentID: options.parentID } : {}),
        }
        sessions.set(session.id, session)
        return session
      },
      get: async ({ sessionID }) => {
        calls.get.push(sessionID)
        return { ...sessions.get(sessionID), ...(options.readAgent ? { agent: options.readAgent } : {}) }
      },
      prompt: async (input) => { calls.prompts.push(input) },
    },
  }
  await plugin.setup(ctx)
  return {
    calls, tool,
    run: (tasks) => tool.execute({ tasks }, { progress: async () => {} }),
  }
}

const task = { title: "Developer", prompt: "Controlled mock task", agent: "4-developer" }

test("schema exposes an optional exact agent ID", async () => {
  const { tool } = await harness()
  assert.equal(tool.input.properties.tasks.items.properties.agent.type, "string")
  assert.deepEqual(tool.input.properties.tasks.items.required, ["title", "prompt"])
})

test("selects and verifies the real agent before admitting a prompt", async () => {
  const h = await harness()
  const result = await h.run([{ ...task, directory: "C:/peer" }])
  assert.deepEqual(h.calls.agents, [{ agentID: "4-developer", location: { directory: "C:/peer" } }])
  assert.deepEqual(h.calls.create, [{ title: "Developer", agent: "4-developer", location: { directory: "C:/peer" } }])
  assert.deepEqual(h.calls.get, ["ses_1"])
  assert.deepEqual(h.calls.prompts, [{ sessionID: "ses_1", text: task.prompt }])
  assert.equal(result.metadata.workers[0].agent, "4-developer")
  assert.equal(h.calls.stored[0].agent, "4-developer")
  assert.equal(h.calls.events[0][1].workers[0].agent, "4-developer")
  assert.match(result.content, /agent=4-developer/)
})

test("omitting agent preserves default selection and old inventory", async () => {
  const old = { sessionID: "old", title: "Old", directory: "C:/old", prompt: "old", createdAt: 1 }
  const h = await harness({ previous: [old] })
  const result = await h.run([{ title: "Default", prompt: "Hello" }])
  assert.deepEqual(h.calls.create, [{ title: "Default" }])
  assert.equal(h.calls.agents.length, 0)
  assert.equal(result.metadata.workers[0].agent, "plan")
  assert.deepEqual(h.calls.stored[0], old)
})

test("accepts a primary agent and resolves relative destination before validation", async () => {
  const h = await harness({ mode: "primary" })
  await h.run([{ ...task, directory: "../peer" }])
  const directory = resolve("C:/orchestrator", "../peer")
  assert.equal(h.calls.agents[0].location.directory, directory)
  assert.equal(h.calls.create[0].location.directory, directory)
  assert.equal(h.calls.prompts.length, 1)
})

test("validates explicit agent in the default directory without changing location behavior", async () => {
  const h = await harness()
  await h.run([task])
  assert.deepEqual(h.calls.agents[0], { agentID: "4-developer", location: { directory: "C:/orchestrator" } })
  assert.equal(Object.hasOwn(h.calls.create[0], "location"), false)
  assert.equal(Object.hasOwn(h.calls.create[0], "parentID"), false)
})

for (const [label, agent, options] of [
  ["missing agent", "missing", {}],
  ["subagent-only agent", "general", { mode: "subagent" }],
  ["mismatched lookup ID", "4-developer", { resolvedID: "plan" }],
]) {
  test(`rejects ${label} before creating a session`, async () => {
    const h = await harness(options)
    const result = await h.run([{ ...task, agent }])
    assert.equal(h.calls.create.length, 0)
    assert.equal(h.calls.prompts.length, 0)
    assert.match(result.content, /Failed to create/)
  })
}

for (const options of [{ fallback: "plan" }, { readAgent: "plan" }, { parentID: "parent" }]) {
  test(`does not prompt an incorrect session: ${JSON.stringify(options)}`, async () => {
    const h = await harness(options)
    const result = await h.run([task])
    assert.equal(h.calls.prompts.length, 0)
    assert.equal(h.calls.stored.length, 0)
    assert.match(result.content, /ses_1/)
  })
}

test("one invalid agent does not prevent a valid peer", async () => {
  const h = await harness()
  const result = await h.run([{ ...task, agent: "missing" }, task])
  assert.equal(h.calls.prompts.length, 1)
  assert.equal(result.metadata.workers.length, 1)
  assert.match(result.content, /Failures:/)
})

test("rejects blank explicit IDs and retains task count limits", async () => {
  for (const tasks of [[{ ...task, agent: " " }], [], Array(9).fill(task)]) {
    const h = await harness()
    await h.run(tasks)
    assert.equal(h.calls.create.length, 0)
  }
})
