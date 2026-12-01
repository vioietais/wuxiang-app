import { canonicalIngredient, matchableIngredients } from './aliases.js'
export function todayStr(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
export function hashString(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
export function mulberry32(seed) {
  let a = seed >>> 0
  return function random() {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export function seededShuffle(list, seed) {
  const arr = [...list]; const rand = mulberry32(seed)
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}
export function eatenDishIds(history, today, days) {
  const todayDate = new Date(`${today}T00:00:00`)
  const cutoff = new Date(todayDate); cutoff.setDate(cutoff.getDate() - (days - 1))
  const cutoffStr = todayStr(cutoff); const set = new Set()
  for (const h of history || []) { if (h.date >= cutoffStr && h.date <= today) set.add(h.dishId) }
  return set
}
function pickFromPool(pool, count, seed) { return seededShuffle(pool, seed).slice(0, count) }
function pickCategory(dishes, category, history, dateStr, count = 3) {
  const pool = dishes.filter((d) => d.category === category)
  if (pool.length === 0) return []
  const seedBase = hashString(`${dateStr}:${category}`)
  const avoid3 = eatenDishIds(history, dateStr, 3)
  let candidates = pool.filter((d) => !avoid3.has(d.id))
  if (candidates.length >= count) return pickFromPool(candidates, count, seedBase)
  const avoid1 = eatenDishIds(history, dateStr, 1)
  candidates = pool.filter((d) => !avoid1.has(d.id))
  if (candidates.length >= count) return pickFromPool(candidates, count, seedBase + 1)
  if (candidates.length > 0) return pickFromPool(candidates, count, seedBase + 2)
  return pickFromPool(pool, count, seedBase + 3)
}
export function pickDaily(dishes, history, dateStr) {
  return { date: dateStr, '荤菜': pickCategory(dishes, '荤菜', history, dateStr, 3),
    '素菜': pickCategory(dishes, '素菜', history, dateStr, 3),
    '汤': pickCategory(dishes, '汤', history, dateStr, 3) }
}
export function pickReplacement(dishes, category, currentIds, history, dateStr) {
  const pool = dishes.filter((d) => d.category === category)
  const current = new Set(currentIds)
  const avoid3 = eatenDishIds(history, dateStr, 3)
  let candidates = pool.filter((d) => !current.has(d.id) && !avoid3.has(d.id))
  if (candidates.length > 0) return candidates[Math.floor(Math.random() * candidates.length)]
  const avoid1 = eatenDishIds(history, dateStr, 1)
  candidates = pool.filter((d) => !current.has(d.id) && !avoid1.has(d.id))
  if (candidates.length > 0) return candidates[Math.floor(Math.random() * candidates.length)]
  candidates = pool.filter((d) => !current.has(d.id))
  if (candidates.length > 0) return candidates[Math.floor(Math.random() * candidates.length)]
  return null
}
export function matchFridge(dishes, haveRaw, maxMissing) {
  const have = new Set((haveRaw || []).map(canonicalIngredient).filter(Boolean))
  const results = []
  for (const dish of dishes) {
    const totalList = matchableIngredients(dish.ingredients); const total = totalList.length
    if (total === 0) continue
    const missing = totalList.filter((ing) => !have.has(ing))
    const haveCount = total - missing.length
    if (missing.length > maxMissing) continue
    results.push({ dish, haveCount, total, ratio: haveCount / total, missing })
  }
  results.sort((a, b) => {
    if (b.ratio !== a.ratio) return b.ratio - a.ratio
    if (a.missing.length !== b.missing.length) return a.missing.length - b.missing.length
    return a.dish.name.localeCompare(b.dish.name, 'zh-CN')
  })
  return results
}
export function filterRandomPool(dishes, meal, category) {
  return dishes.filter((d) => {
    if (meal && meal !== '全部' && !(d.meals || []).includes(meal)) return false
    if (category && category !== '全部' && d.category !== category) return false
    return true
  })
}