import './style.css'
import { canonicalIngredient, isSeasoning, matchableIngredients, SEASONINGS } from './lib/aliases.js'
import { todayStr, pickDaily, pickReplacement, matchFridge, filterRandomPool } from './lib/logic.js'
import { getKV, setKV, getAll, putItem, deleteItem } from './lib/db.js'
import { exportBackup, readImportFile } from './lib/backup.js'
import { compressImageFile, dishImageHTML } from './lib/image.js'

// ---------- 状态 ----------
let seedDishes = []
let userDishes = []
let hiddenIds = new Set()
let favoriteIds = new Set()
let history = [] // [{ id, dishId, name, date, ts }]
let fridgeHave = [] // 已规范化（标准名）的食材数组
let dailyPick = null // { date, '荤菜': [dish], '素菜': [dish], '汤': [dish] }
let currentRandom = null
let maxMissing = 0
let panelMode = null // 'all' | 'add' | 'favorites' | 'history'
let pendingAddImage = null // 添加菜谱时待保存的压缩后图片 data URL，未选图为 null

const $ = (sel) => document.querySelector(sel)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

let toastTimer = null
function toast(msg) {
  const el = $('#toast')
  el.textContent = msg
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { el.hidden = true }, 2200)
}

// ---------- 菜谱加载与合并 ----------
// 种子 JSON 只读；用户菜存在 IndexedDB；显示时合并，同名以用户版为准。
async function loadSeed() {
  const base = import.meta.env.BASE_URL
  const indexRes = await fetch(`${base}recipes/index.json`)
  if (!indexRes.ok) throw new Error('读不到 recipes/index.json')
  const index = await indexRes.json()
  const seenIds = new Set()
  const dishes = []
  for (const file of index.files || []) {
    const res = await fetch(`${base}recipes/${file}`)
    if (!res.ok) throw new Error(`读不到 recipes/${file}`)
    const data = await res.json()
    for (const d of data.dishes || []) {
      if (!d || !d.id || !d.name) continue
      if (seenIds.has(d.id)) continue
      seenIds.add(d.id)
      dishes.push(d)
    }
  }
  seedDishes = dishes
}

async function loadUserData() {
  userDishes = await getAll('userDishes')
  favoriteIds = new Set((await getAll('favorites')).map((r) => r.id))
  history = await getAll('history')
  hiddenIds = new Set((await getAll('hidden')).map((r) => r.id))
  fridgeHave = (await getKV('fridgeHave', [])) || []
  dailyPick = await getKV('dailyPick', null)
}

function mergedDishes() {
  const byName = new Map()
  for (const d of seedDishes) {
    if (hiddenIds.has(d.id)) continue
    byName.set(d.name, d)
  }
  for (const d of userDishes) byName.set(d.name, d) // 同名以用户版为准
  return [...byName.values()]
}

function findDish(id) {
  return mergedDishes().find((d) => d.id === id) || null
}

// ---------- 今日推荐 ----------
function ensureDailyPick() {
  const today = todayStr()
  const all = mergedDishes()
  if (dailyPick && dailyPick.date === today) {
    // 当天已保存：按 id 还原；若有菜被删/隐藏了，只补缺的那类，不整套重置。
    const resolved = { date: today, '荤菜': [], '素菜': [], '汤': [] }
    let changed = false
    for (const cat of ['荤菜', '素菜', '汤']) {
      const ids = (dailyPick[cat] || []).map((d) => (typeof d === 'string' ? d : d.id))
      resolved[cat] = ids.map(findDish).filter(Boolean)
      if (resolved[cat].length < ids.length) changed = true
      while (resolved[cat].length < 3) {
        const repl = pickReplacement(all, cat, resolved[cat].map((d) => d.id), history, today)
        if (!repl) break
        resolved[cat].push(repl)
        changed = true
      }
    }
    dailyPick = resolved
    if (changed) setKV('dailyPick', { date: today, '荤菜': resolved['荤菜'].map((d) => d.id), '素菜': resolved['素菜'].map((d) => d.id), '汤': resolved['汤'].map((d) => d.id) })
    return
  }
  const picked = pickDaily(all, history, today)
  dailyPick = picked
  setKV('dailyPick', { date: today, '荤菜': picked['荤菜'].map((d) => d.id), '素菜': picked['素菜'].map((d) => d.id), '汤': picked['汤'].map((d) => d.id) })
}

function dishCardHTML(dish, opts = {}) {
  const fav = favoriteIds.has(dish.id) ? '★ 已收藏' : '☆ 收藏'
  return `<article class="dish-card">
    ${dishImageHTML(dish)}
    <h3>${esc(dish.name)}</h3>
    <p class="meta">${esc(dish.category)} · 适合：${esc((dish.meals || []).join('、'))}</p>
    <p class="meta">主要食材：${esc((dish.ingredients || []).join('、'))}</p>
    <div class="actions">
      <button class="btn" data-action="ate" data-id="${esc(dish.id)}">我吃过了</button>
      <button class="btn ghost" data-action="fav" data-id="${esc(dish.id)}">${fav}</button>
      <button class="btn ghost" data-action="detail" data-id="${esc(dish.id)}">看详情</button>
      ${opts.replace ? `<button class="btn ghost" data-action="replace" data-cat="${esc(dish.category)}" data-id="${esc(dish.id)}">换一道</button>` : ''}
      ${opts.delete ? `<button class="btn ghost" data-action="delete" data-id="${esc(dish.id)}">删除</button>` : ''}
    </div>
  </article>`
}

function renderToday() {
  ensureDailyPick()
  $('#todayDate').textContent = `${dailyPick.date} · 今日推荐`
  const el = $('#todayList')
  let html = ''
  for (const cat of ['荤菜', '素菜', '汤']) {
    const list = dailyPick[cat] || []
    html += `<h2 class="cat-title">${cat}（${list.length} 道）</h2>`
    html += list.length ? list.map((d) => dishCardHTML(d, { replace: true })).join('') : '<p class="empty">这类菜不够 3 道，先去添加菜谱吧。</p>'
  }
  el.innerHTML = html
}

// ---------- 冰箱反查 ----------
function allIngredients() {
  const set = new Set()
  for (const d of mergedDishes()) {
    for (const ing of matchableIngredients(d.ingredients)) set.add(ing)
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

function renderFridgeTags() {
  const tags = allIngredients()
  $('#fridgeTags').innerHTML = tags.map((ing) => {
    const active = fridgeHave.includes(ing) ? ' active' : ''
    return `<button class="chip${active}" data-action="fridge-toggle" data-ing="${esc(ing)}">${esc(ing)}</button>`
  }).join('')
  $('#fridgeSelected').innerHTML = fridgeHave.length
    ? fridgeHave.map((ing) => `<button class="chip" data-action="fridge-toggle" data-ing="${esc(ing)}">${esc(ing)} ✕</button>`).join('')
    : '<p class="hint">还没选食材，点上面的标签，或手动输入添加。</p>'
}

function renderFridgeResults() {
  const el = $('#fridgeResults')
  if (fridgeHave.length === 0) {
    el.innerHTML = '<p class="empty">先选几个冰箱里的食材，这里会按匹配度列出能做的菜。</p>'
    return
  }
  const results = matchFridge(mergedDishes(), fridgeHave, maxMissing)
  if (results.length === 0) {
    el.innerHTML = '<p class="empty">按当前筛选没有符合的菜，试试“允许缺 2 样”，或多勾几个食材。</p>'
    return
  }
  el.innerHTML = results.map(({ dish, ratio, missing }) => {
    const pct = Math.round(ratio * 100)
    const missingText = missing.length === 0
      ? '<span class="full">食材全齐，可以直接做</span>'
      : `<span class="missing">还缺：${esc(missing.join('、'))}</span>`
    return `<article class="dish-card">
      ${dishImageHTML(dish)}
      <h3>${esc(dish.name)}</h3>
      <p class="meta">${esc(dish.category)} · 匹配度 ${pct}%（${dish.ingredients.length - missing.length}/${dish.ingredients.length} 样已有）</p>
      <p class="meta">${missingText}</p>
      <p class="meta">主要食材：${esc((dish.ingredients || []).join('、'))}</p>
      <div class="actions">
        <button class="btn" data-action="ate" data-id="${esc(dish.id)}">我吃过了</button>
        <button class="btn ghost" data-action="detail" data-id="${esc(dish.id)}">看详情</button>
      </div>
    </article>`
  }).join('')
}

function toggleFridgeIngredient(raw) {
  const name = canonicalIngredient(raw)
  if (!name) return
  if (isSeasoning(name)) { toast('调料默认家里都有，不用勾'); return }
  fridgeHave = fridgeHave.includes(name) ? fridgeHave.filter((x) => x !== name) : [...fridgeHave, name]
  setKV('fridgeHave', fridgeHave)
  renderFridgeTags()
  renderFridgeResults()
}

// ---------- 随机抽菜 ----------
let drawTimer = null
function doDraw() {
  const meal = $('#randomMeal').value
  const category = $('#randomCategory').value
  const pool = filterRandomPool(mergedDishes(), meal, category)
  const resultEl = $('#drawResult')
  const btn = $('#drawBtn')
  if (pool.length === 0) {
    resultEl.textContent = '没有符合的菜，换个筛选试试'
    $('#drawImage').hidden = true
    $('#drawActions').hidden = true
    currentRandom = null
    return
  }
  btn.disabled = true
  resultEl.classList.add('shaking')
  clearInterval(drawTimer)
  drawTimer = setInterval(() => {
    resultEl.textContent = pool[Math.floor(Math.random() * pool.length)].name
  }, 80)
  setTimeout(() => {
    clearInterval(drawTimer)
    resultEl.classList.remove('shaking')
    currentRandom = pool[Math.floor(Math.random() * pool.length)]
    resultEl.textContent = currentRandom.name
    const imgEl = $('#drawImage')
    imgEl.innerHTML = dishImageHTML(currentRandom, 'dish-img large')
    imgEl.hidden = false
    $('#drawActions').hidden = false
    $('#drawFavBtn').textContent = favoriteIds.has(currentRandom.id) ? '★ 已收藏' : '⭐ 收藏'
    btn.disabled = false
  }, 900)
}

// ---------- 历史 / 收藏 ----------
async function addHistory(dish) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    dishId: dish.id,
    name: dish.name,
    date: todayStr(),
    ts: Date.now(),
  }
  history.push(entry)
  await putItem('history', entry)
  toast(`已记录：今天吃了${dish.name}`)
  if (panelMode === 'history') renderPanel()
}

async function toggleFavorite(dishId) {
  if (favoriteIds.has(dishId)) {
    favoriteIds.delete(dishId)
    await deleteItem('favorites', dishId)
    toast('已取消收藏')
  } else {
    favoriteIds.add(dishId)
    await putItem('favorites', { id: dishId })
    toast('已收藏')
  }
  renderToday()
  if (panelMode) renderPanel()
  if (currentRandom && currentRandom.id === dishId) {
    $('#drawFavBtn').textContent = favoriteIds.has(dishId) ? '★ 已收藏' : '⭐ 收藏'
  }
}

function historyLast7Days() {
  const today = new Date()
  const cutoff = new Date(today)
  cutoff.setDate(cutoff.getDate() - 6)
  const cutoffStr = todayStr(cutoff)
  return history
    .filter((h) => h.date >= cutoffStr)
    .sort((a, b) => b.ts - a.ts)
}

// ---------- 详情 ----------
// 已有菜品加/换照片：把带 imageData 的用户版记录写进 userDishes，
// 合并时同名用户版优先于种子菜，所以种子菜也能加图，不用改种子文件。
async function saveDishImage(dish, imageData) {
  const record = { ...dish }
  if (imageData) record.imageData = imageData
  else delete record.imageData
  await putItem('userDishes', record)
  const i = userDishes.findIndex((d) => d.id === record.id)
  if (i >= 0) userDishes[i] = record
  else userDishes.push(record)
  toast(imageData ? '照片已保存' : '已去掉照片')
  openDetail(record.id)
  renderToday()
  if (panelMode) renderPanel()
}

function openDetail(dishId) {
  const dish = findDish(dishId)
  if (!dish) return
  const fav = favoriteIds.has(dish.id) ? '★ 已收藏' : '☆ 收藏'
  const hasImage = !!(dish.imageData && String(dish.imageData).startsWith('data:image/'))
  $('#detailBody').innerHTML = `
    ${dishImageHTML(dish, 'dish-img large')}
    <h2>${esc(dish.name)}</h2>
    <p class="meta">分类：${esc(dish.category)}</p>
    <p class="meta">适合：${esc((dish.meals || []).join('、'))}</p>
    <p class="meta">主要食材：${esc((dish.ingredients || []).join('、'))}</p>
    <p class="hint">做法请自己请教别人或看教学视频，这里只推荐菜名。</p>
    <div class="form-field">
      <label>展示图片</label>
      <label class="btn ghost" for="detailPhotoInput" style="display:inline-block;cursor:pointer;">📷 ${hasImage ? '换一张照片' : '添加照片'}</label>
      <input type="file" id="detailPhotoInput" accept="image/*" hidden />
      <button class="btn ghost" type="button" id="detailPhotoRemoveBtn" ${hasImage ? '' : 'hidden'}>不用照片</button>
      <p class="hint small">照片只存在你手机本地，导出数据时会一起带走。</p>
    </div>
    <div class="actions" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;">
      <button class="btn" data-action="ate" data-id="${esc(dish.id)}">我吃过了</button>
      <button class="btn ghost" data-action="fav" data-id="${esc(dish.id)}">${fav}</button>
    </div>`
  $('#detailModal').hidden = false
  const photoInput = $('#detailPhotoInput')
  if (photoInput) {
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files && photoInput.files[0]
      if (!file) return
      try {
        const dataUrl = await compressImageFile(file)
        await saveDishImage(dish, dataUrl)
      } catch (err) {
        toast(err && err.message ? err.message : '图片保存失败，换一张试试')
      }
    })
  }
  const removeBtn = $('#detailPhotoRemoveBtn')
  if (removeBtn) {
    removeBtn.addEventListener('click', async () => { await saveDishImage(dish, null) })
  }
}

// ---------- 子页面 ----------
function showPanel(mode) {
  panelMode = mode
  document.querySelectorAll('#view-today, #view-fridge, #view-random').forEach((v) => { v.hidden = true })
  $('#view-panel').hidden = false
  $('#topMenu').hidden = true
  renderPanel()
}

function showMainTab(tab) {
  panelMode = null
  $('#view-panel').hidden = true
  document.querySelectorAll('#view-today, #view-fridge, #view-random').forEach((v) => { v.hidden = true })
  $(`#view-${tab}`).hidden = false
  document.querySelectorAll('.bottom-nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab))
  if (tab === 'today') renderToday()
  if (tab === 'fridge') { renderFridgeTags(); renderFridgeResults() }
}

function renderPanel() {
  const title = $('#panelTitle')
  const body = $('#panelBody')
  if (panelMode === 'all') {
    title.textContent = `全部菜谱（共 ${mergedDishes().length} 道）`
    body.innerHTML = mergedDishes().map((d) => dishCardHTML(d, { delete: true })).join('') || '<p class="empty">还没有菜谱。</p>'
  } else if (panelMode === 'favorites') {
    const list = mergedDishes().filter((d) => favoriteIds.has(d.id))
    title.textContent = `我的收藏（${list.length} 道）`
    body.innerHTML = list.map((d) => dishCardHTML(d)).join('') || '<p class="empty">还没收藏任何菜。</p>'
  } else if (panelMode === 'history') {
    const list = historyLast7Days()
    title.textContent = '最近 7 天历史'
    body.innerHTML = list.map((h) => `<article class="dish-card">
      <h3>${esc(h.name)}</h3>
      <p class="meta">${esc(h.date)}</p>
      <div class="actions"><button class="btn ghost" data-action="history-delete" data-id="${esc(h.id)}">删除这条</button></div>
    </article>`).join('') || '<p class="empty">最近 7 天还没记录。</p>'
  } else if (panelMode === 'add') {
    title.textContent = '添加菜谱'
    body.innerHTML = `
      <form id="addForm">
        <div class="form-field"><label>菜名</label><input name="name" required placeholder="如 番茄炒蛋" /></div>
        <div class="form-field"><label>分类</label>
          <select name="category"><option>荤菜</option><option>素菜</option><option>汤</option><option>主食</option></select>
        </div>
        <div class="form-field"><label>适合哪餐（可多选）</label>
          <label><input type="checkbox" name="meals" value="早餐" /> 早餐</label>
          <label><input type="checkbox" name="meals" value="午餐" checked /> 午餐</label>
          <label><input type="checkbox" name="meals" value="晚餐" checked /> 晚餐</label>
        </div>
        <div class="form-field"><label>主要食材（用中文逗号或顿号分隔，只写主料辅料，不写调料）</label>
          <textarea name="ingredients" rows="3" required placeholder="如 番茄、鸡蛋"></textarea>
        </div>
        <div class="form-field"><label>展示图片（可选）</label>
          <div id="addPhotoPreview" class="photo-preview"></div>
          <label class="btn ghost" for="addPhotoInput" style="display:inline-block;cursor:pointer;">📷 从相册选照片 / 拍照</label>
          <input type="file" id="addPhotoInput" accept="image/*" hidden />
          <button class="btn ghost" type="button" id="addPhotoRemoveBtn" hidden>不用照片</button>
          <p class="hint small">不选也可以，保存后显示首字占位卡片。选图后会自动压缩（最长边 1024px、转 JPEG），存在手机本地，不用联网。</p>
        </div>
        <button class="btn" type="submit">保存这道菜</button>
      </form>
      <p class="hint">调料（盐、糖、油、生抽等）不用填，默认家里都有。</p>`
    pendingAddImage = null
    const photoInput = $('#addPhotoInput')
    const photoPreview = $('#addPhotoPreview')
    const photoRemoveBtn = $('#addPhotoRemoveBtn')
    const renderPhotoPreview = () => {
      photoPreview.innerHTML = pendingAddImage
        ? `<img class="dish-img large" src="${pendingAddImage}" alt="展示图片预览" />`
        : ''
      photoRemoveBtn.hidden = !pendingAddImage
    }
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files && photoInput.files[0]
      if (!file) return
      try {
        toast('正在压缩图片…')
        pendingAddImage = await compressImageFile(file)
        renderPhotoPreview()
      } catch (err) {
        toast(err.message || '图片处理失败')
      }
      photoInput.value = ''
    })
    photoRemoveBtn.addEventListener('click', () => {
      pendingAddImage = null
      renderPhotoPreview()
    })
    $('#addForm').addEventListener('submit', async (e) => {
      e.preventDefault()
      const fd = new FormData(e.target)
      const name = String(fd.get('name') || '').trim()
      const category = String(fd.get('category'))
      const meals = fd.getAll('meals').map(String)
      const rawIngredients = String(fd.get('ingredients') || '').split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean)
      const ingredients = [...new Set(rawIngredients.map(canonicalIngredient).filter((x) => x && !isSeasoning(x)))]
      if (!name || meals.length === 0 || ingredients.length === 0) { toast('菜名、餐次、食材都要填'); return }
      if (mergedDishes().some((d) => d.name === name)) { toast('已经有同名菜了，换个名字或先删除旧的'); return }
      const dish = {
        id: `user-${Date.now().toString(36)}`,
        name, category, meals, ingredients,
        ...(pendingAddImage ? { imageData: pendingAddImage } : {}),
      }
      userDishes.push(dish)
      await putItem('userDishes', dish)
      toast(`已添加：${name}`)
      showPanel('all')
    })
  }
}

// ---------- 导出 / 导入 ----------
async function doExport() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    app: 'wuxiang',
    userDishes,
    favorites: [...favoriteIds],
    history,
    hidden: [...hiddenIds],
  }
  try {
    const res = await exportBackup(payload)
    toast(res.mode === 'native' ? '已导出，请在分享里选保存位置' : '已导出备份文件')
  } catch (e) {
    toast('导出失败：' + (e.message || e))
  }
}

async function doImport(file) {
  try {
    const data = await readImportFile(file)
    if (!data || typeof data !== 'object') throw new Error('备份文件格式不对')
    // 按 id 合并，同 id 以导入文件为准。
    for (const d of data.userDishes || []) {
      const i = userDishes.findIndex((x) => x.id === d.id)
      if (i >= 0) userDishes[i] = d; else userDishes.push(d)
      await putItem('userDishes', d)
    }
    for (const id of data.favorites || []) {
      if (!favoriteIds.has(id)) { favoriteIds.add(id); await putItem('favorites', { id }) }
    }
    for (const h of data.history || []) {
      if (!history.some((x) => x.id === h.id)) { history.push(h); await putItem('history', h) }
    }
    for (const id of data.hidden || []) {
      if (!hiddenIds.has(id)) { hiddenIds.add(id); await putItem('hidden', { id }) }
    }
    toast('导入完成')
    renderToday()
    if (panelMode) renderPanel()
  } catch (e) {
    toast('导入失败：' + (e.message || e))
  }
}

// ---------- 事件 ----------
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]')
  const menuBtn = e.target.closest('[data-menu]')
  if (menuBtn) {
    const mode = menuBtn.dataset.menu
    if (mode === 'export') { $('#topMenu').hidden = true; doExport(); return }
    if (mode === 'import') { $('#topMenu').hidden = true; $('#importFile').click(); return }
    showPanel(mode)
    return
  }
  if (!btn) return
  const action = btn.dataset.action
  const id = btn.dataset.id
  if (action === 'ate') {
    const dish = findDish(id)
    if (dish) await addHistory(dish)
  } else if (action === 'fav') {
    await toggleFavorite(id)
  } else if (action === 'detail') {
    openDetail(id)
  } else if (action === 'replace') {
    const cat = btn.dataset.cat
    const currentIds = (dailyPick[cat] || []).map((d) => d.id)
    const repl = pickReplacement(mergedDishes(), cat, currentIds, history, todayStr())
    if (!repl) { toast('这类菜没有可换的了'); return }
    dailyPick[cat] = dailyPick[cat].map((d) => (d.id === id ? repl : d))
    await setKV('dailyPick', { date: todayStr(), '荤菜': dailyPick['荤菜'].map((d) => d.id), '素菜': dailyPick['素菜'].map((d) => d.id), '汤': dailyPick['汤'].map((d) => d.id) })
    renderToday()
    toast(`已换成：${repl.name}`)
  } else if (action === 'delete') {
    const dish = findDish(id)
    if (!dish) return
    if (!confirm(`确定删除「${dish.name}」吗？自带菜只会记入隐藏名单，不会删种子文件。`)) return
    if (dish.id.startsWith('user-')) {
      userDishes = userDishes.filter((d) => d.id !== id)
      await deleteItem('userDishes', id)
    } else {
      hiddenIds.add(id)
      await putItem('hidden', { id })
    }
    favoriteIds.delete(id)
    await deleteItem('favorites', id)
    toast('已删除')
    renderToday()
    if (panelMode) renderPanel()
  } else if (action === 'fridge-toggle') {
    toggleFridgeIngredient(btn.dataset.ing)
  } else if (action === 'history-delete') {
    history = history.filter((h) => h.id !== id)
    await deleteItem('history', id)
    renderPanel()
    toast('已删除这条历史')
  }
})

$('#menuBtn').addEventListener('click', () => {
  $('#topMenu').hidden = !$('#topMenu').hidden
})
$('#importFile').addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0]
  if (file) doImport(file)
  e.target.value = ''
})
$('#panelBackBtn').addEventListener('click', () => showMainTab('today'))
$('#detailCloseBtn').addEventListener('click', () => { $('#detailModal').hidden = true })
$('#detailModal').addEventListener('click', (e) => {
  if (e.target.id === 'detailModal') $('#detailModal').hidden = true
})
document.querySelectorAll('.bottom-nav button').forEach((b) => {
  b.addEventListener('click', () => showMainTab(b.dataset.tab))
})
document.querySelectorAll('.filter-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'))
    chip.classList.add('active')
    maxMissing = Number(chip.dataset.maxMissing)
    renderFridgeResults()
  })
})
$('#fridgeAddBtn').addEventListener('click', () => {
  const input = $('#fridgeInput')
  if (input.value.trim()) { toggleFridgeIngredient(input.value); input.value = '' }
})
$('#fridgeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#fridgeAddBtn').click() }
})
$('#fridgeClearBtn').addEventListener('click', async () => {
  fridgeHave = []
  await setKV('fridgeHave', fridgeHave)
  renderFridgeTags()
  renderFridgeResults()
})
$('#drawBtn').addEventListener('click', doDraw)
$('#drawAteBtn').addEventListener('click', async () => {
  if (currentRandom) await addHistory(currentRandom)
})
$('#drawFavBtn').addEventListener('click', async () => {
  if (currentRandom) await toggleFavorite(currentRandom.id)
})
$('#drawDetailBtn').addEventListener('click', () => {
  if (currentRandom) openDetail(currentRandom.id)
})

// ---------- 启动 ----------
async function init() {
  try {
    await loadSeed()
    await loadUserData()
    renderToday()
    renderFridgeTags()
    renderFridgeResults()
  } catch (e) {
    document.querySelector('#todayList').innerHTML = `<p class="empty">加载失败：${esc(e.message || e)}<br />请刷新页面重试。</p>`
    console.error(e)
  }
}
init()
