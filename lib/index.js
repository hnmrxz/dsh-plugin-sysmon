/**
 * dsh-plugin-sysmon — Host half
 *
 * Samples the local machine's CPU / memory / disk / uptime with Node's `os`
 * and `fs` modules and serves them through the same-origin route `/dsh-sysmon`.
 * CPU usage is derived from the delta between two `os.cpus()` ticks (the
 * package holds its previous sample). The client bundle polls the route and
 * renders a compact status-bar chip.
 *
 * This is a packaged Cordis plugin, so the full Node runtime (including the
 * `node:os` / `node:fs` built-ins) is available — no subprocess needed.
 */

import os from 'node:os'
import { statfs } from 'node:fs/promises'

export const name = 'sysmon'

// 硬依赖 webServer：插件等到 webServer 服务挂载后才 apply，
// 保证路由注册不会被加载顺序（webServer 就绪前）跳过。
export const inject = ['webServer']

/** Route path answering system metrics JSON (same origin as the web app). */
const ROUTE_PATH = '/dsh-sysmon'
/** In-memory result cache TTL. */
const CACHE_MS = 5000

/** Previous CPU tick sample for load-delta computation. */
let previousCpu = null

/** Total and idle ms across all logical CPUs from a `os.cpus()` snapshot. */
function tickTotals(cpus) {
  let total = 0
  let idle = 0
  for (const cpu of cpus) {
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq
    idle += cpu.times.idle
  }
  return { total, idle }
}

/** CPU utilization percentage over the interval since the last call. */
function cpuPercent() {
  const cpus = os.cpus()
  const now = tickTotals(cpus)
  if (previousCpu === null || previousCpu.total >= now.total) {
    previousCpu = now
    return 0
  }
  const totalDelta = now.total - previousCpu.total
  const idleDelta = now.idle - previousCpu.idle
  previousCpu = now
  if (totalDelta <= 0) return 0
  return Math.min(100, Math.max(0, ((totalDelta - idleDelta) / totalDelta) * 100))
}

/** Percentage of used physical memory. */
function memPercent() {
  const total = os.totalmem()
  if (total <= 0) return 0
  return Math.min(100, Math.max(0, ((total - os.freemem()) / total) * 100))
}

/** Disk usage (bytes) for the root path, or null when unavailable. */
async function diskUsage() {
  try {
    const info = await statfs(process.cwd() || '.')
    const total = info.blocks * info.bsize
    const free = info.bfree * info.bsize
    return { total, free, used: total - free }
  } catch {
    return null
  }
}

export function apply(ctx) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) {
    ctx.logger?.warn?.('[sysmon] webServer service absent; route not registered')
    return
  }

  let cache = { at: 0, value: null }

  async function collect() {
    const cpu = cpuPercent()
    const mem = memPercent()
    const disk = await diskUsage()
    const loadavg = os.loadavg()
    return {
      ok: true,
      sampledAt: Date.now(),
      platform: process.platform,
      arch: os.arch(),
      hostname: os.hostname(),
      cpu: { percent: Math.round(cpu * 10) / 10, cores: os.cpus().length, model: os.cpus()[0]?.model ?? '', loadavg: loadavg.map((v) => Math.round(v * 100) / 100) },
      memory: { percent: Math.round(mem * 10) / 10, totalBytes: os.totalmem(), freeBytes: os.freemem() },
      disk: disk === null ? null : { totalBytes: disk.total, freeBytes: disk.free, usedBytes: disk.used },
      uptimeSeconds: os.uptime(),
    }
  }

  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: ROUTE_PATH,
    handler: async (req, res) => {
      try {
        const now = Date.now()
        if (cache.value === null || now - cache.at >= CACHE_MS) {
          cache = { at: now, value: await collect() }
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(cache.value))
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: String((error && error.message) || error) }))
      }
    },
  }))
}
