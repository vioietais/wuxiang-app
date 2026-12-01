export const SEASONINGS = new Set(['盐', '糖', '食用油', '生抽', '老抽', '醋', '料酒', '姜', '蒜', '葱', '鸡精', '胡椒粉', '淀粉', '香油'])

export const ALIAS_MAP = {
  '西红柿': '番茄', '马铃薯': '土豆', '洋芋': '土豆', '尖椒': '青椒', '菜椒': '青椒',
  '包菜': '卷心菜', '圆白菜': '卷心菜', '绿花菜': '西兰花', '菜花': '花菜', '白菜': '大白菜',
  '土鸡蛋': '鸡蛋', '草鸡蛋': '鸡蛋', '柴鸡蛋': '鸡蛋', '鸡腿': '鸡腿肉', '鸡胸': '鸡胸肉',
  '干香菇': '香菇', '鲜香菇': '香菇', '水豆腐': '豆腐', '老豆腐': '豆腐', '嫩豆腐': '豆腐',
  '干豆腐': '豆腐皮', '豆腐干': '豆干', '粉条': '红薯粉', '红薯粉条': '红薯粉',
  '挂面': '面条', '手擀面': '面条', '红萝卜': '胡萝卜', '青瓜': '黄瓜',
  '紫茄': '茄子', '地瓜': '红薯', '香菜': '芫荽', '空心菜': '蕹菜',
  '豆腐脑': '豆花', '豆角': '豇豆', '长豆角': '豇豆', '花生米': '花生',
  '黑木耳': '木耳', '鸡翅中': '鸡翅',
}

export function canonicalIngredient(raw) {
  if (raw == null) return ''
  const cleaned = String(raw).replace(/\s+/g, '').trim()
  if (!cleaned) return ''
  if (Object.prototype.hasOwnProperty.call(ALIAS_MAP, cleaned)) return ALIAS_MAP[cleaned]
  return cleaned
}

export function isSeasoning(name) {
  return SEASONINGS.has(canonicalIngredient(name))
}

export function matchableIngredients(ingredients) {
  return (ingredients || []).map(canonicalIngredient).filter((name) => name && !isSeasoning(name))
}