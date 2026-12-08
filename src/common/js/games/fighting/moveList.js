// rush = 衝刺取消（Drive Rush），按鈕寫 DR
const BUTTON_LABELS = { light: '輕', medium: '中', heavy: '重', rush: 'DR', DI: 'DI' }

// 按鍵示意（兩種模式的鍵不同）：[招式按鈕 key, 鍵帽 class, 格鬥模式的鍵, 自由模式的鍵]
// 格鬥模式照數字鍵盤排（7 8 9 / 6 / 0），自由模式排成一排
const PAD_KEYS = [
  ['light', 'is_light', '7', '左鍵'],
  ['medium', 'is_medium', '8', '左+右'],
  ['heavy', 'is_heavy', '9', '右鍵'],
  ['DI', 'is_drive', '6', 'R'],
  ['rush', 'is_rush is_wide', '0', 'Shift'],
]

const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const button = key => `<span class="_btn is_${key}">${BUTTON_LABELS[key]}</span>`
const dir = arrow => `<span class="_dir">${arrow}</span>`
const plus = '<span class="_sep">+</span>'
const next = '<span class="_sep">▸</span>'

// 分頁：標題（頁籤）；內容在 _render 產生
const PAGES = ['招式按鍵', '普通攻擊・動力系統', '連擊', '超必殺']

/**
 * MoveList：招式表（主選單 → 招式表）
 * 內容照人物的招式表（moveSets.js）產生：指令、名稱、特性、幀數、消耗（說明 desc 只有動力系統、超必殺顯示）；打開時重新產生
 * 不捲動，分成 PAGES 幾頁：頁籤點選或 A / D 換頁
 */
export class MoveList {
  constructor(options) {
    const def = {
      el: '#moveList',
      getFighter: () => null, // () => 要顯示招式的 Fighter（P1）
      getGauge: () => null, // () => 他的 Gauge（每格點數，換算消耗幾格用）
      isFree: () => false, // () => 是不是自由模式（按鍵對照不同）
      onClose: null, // () => 按「返回」
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (def[k]?.constructor === Object) {
        Object.assign(def[k], options?.[k])
      } else if (options?.[k] !== undefined) {
        def[k] = options[k]
      }
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.rootEl = document.querySelector(this.el)
    this.nameEl = this.rootEl?.querySelector('.js-moves-name')
    this.tabsEl = this.rootEl?.querySelector('.js-moves-tabs')
    this.bodyEl = this.rootEl?.querySelector('.js-moves-body')

    // 5. init
    this.init()
  }

  init() {
    this.page = 0 // 目前第幾頁（0 起算）
    this.rootEl?.querySelector('.js-moves-close')?.addEventListener('click', () => this.onClose?.())
    if (!this.tabsEl) return
    this.tabsEl.innerHTML = PAGES.map((title, i) => `<button class="_tab" type="button" role="tab" data-page="${i}"><b>${i + 1}</b>${title}</button>`).join('')
    this.tabEls = [...this.tabsEl.children]
    this.tabEls.forEach((tab, i) => tab.addEventListener('click', () => this.setPage(i)))
  }

  // public

  get isOpen() {
    return !!this.rootEl && !this.rootEl.hidden
  }

  open() {
    const fighter = this.getFighter()
    if (!this.rootEl || !fighter) return
    this._render(fighter)
    this.rootEl.hidden = false
    this.setPage(0)
  }

  close() {
    if (this.rootEl) this.rootEl.hidden = true
  }

  /** 總頁數 */
  get pageCount() {
    return PAGES.length
  }

  /** 換到第 index 頁（頭尾循環） */
  setPage(index) {
    const count = PAGES.length
    this.page = (index + count) % count
    this.tabEls?.forEach((tab, i) => {
      tab.classList.toggle('is_active', i === this.page)
      tab.setAttribute('aria-selected', i === this.page)
    })
    this.bodyEl?.querySelectorAll('.index_moves-page').forEach((el, i) => { el.hidden = i !== this.page })
    if (this.bodyEl) this.bodyEl.scrollTop = 0
  }

  /** 這一頁往上 / 往下捲（W / S），放不下時才有作用 */
  scroll(sign) {
    this.bodyEl?.scrollBy({ top: sign * 120, behavior: 'smooth' })
  }

  /** 上一頁 / 下一頁（A / D） */
  turn(sign) {
    this.setPage(this.page + sign)
  }

  // internal

  _render(fighter) {
    const isFree = this.isFree()
    this.nameEl.textContent = fighter.name

    const { moves } = fighter
    const keys = category => Object.keys(moves).filter(key => moves[key].category === category)
    const supers = keys('super').sort((a, b) => this._getCost(moves[a]) - this._getCost(moves[b]) || this._getDirOrder(moves[a]) - this._getDirOrder(moves[b]))
    const costs = [...new Set(supers.map(key => this._getCost(moves[key])))]

    const normal = this._section('普通攻擊', '', keys('normal').map(key => this._row(fighter, key, button(key))).join('')
      + keys('air').map(key => this._row(fighter, key, dir('空中') + plus + button(moves[key].replaces ?? key))).join(''))
    const drive = this._section('動力系統', 'DRIVE', keys('drive').map(key => this._row(fighter, key, button('DI'), { hasDesc: true })).join('') + this._rushRow(fighter))
    const tc = this._section('連擊', 'TARGET COMBO', keys('tc').map(key => this._row(fighter, key, this._getChain(moves, key))).join(''))
    const sa = this._section('超必殺', 'SUPER ART', costs.map(cost => `<li class="index_moves-cost"><b class="_num">${cost}</b><span class="_cell"></span><span>消耗 ${cost} 格 SG</span></li>`
      + supers.filter(key => this._getCost(moves[key]) === cost).map(key => this._row(fighter, key, this._getCommand(moves[key]), { isSuper: true, hasDesc: true })).join('')).join(''), 'is_super')
    // 每頁一個 .index_moves-page，順序同 PAGES；is_cols = 左右兩欄
    const pages = [
      ['is_keys', this._getKeys(isFree)],
      ['is_cols', `<div class="_col">${normal}</div><div class="_col">${drive}</div>`],
      ['', tc],
      ['', sa],
    ]
    this.bodyEl.innerHTML = pages.map(([className, html]) => `<div class="index_moves-page ${className}" role="tabpanel" hidden>${html}</div>`).join('')
  }

  _section(title, sub, rows, className = '') {
    if (!rows) return ''
    return `<section class="index_moves-section ${className}"><h3 class="_title">${title}<small>${sub}</small></h3><ul class="_list">${rows}</ul></section>`
  }

  /** 一招一列；hasDesc = 顯示說明（動力系統、超必殺）；isSuper = 不顯示幀數、擊飛 */
  _row(fighter, key, command, { isSuper = false, hasDesc = false } = {}) {
    const move = fighter.moves[key]
    const tags = this._getTags(move, isSuper)
    const frames = isSuper ? '' : this._getFrames(fighter, key)
    return `<li class="index_moves-row">
      <span class="_cmd">${command}</span>
      <span class="_info"><strong class="_name">${escapeHtml(move.name || key)}</strong>${tags.map(tag => `<em class="_tag is_${tag.type}">${tag.text}</em>`).join('')}
        ${hasDesc && move.desc ? `<span class="_desc">${escapeHtml(move.desc)}</span>` : ''}${frames ? `<span class="_frames">${frames}</span>` : ''}</span>
    </li>`
  }

  /** 衝刺取消（Drive Rush，招式表的按鈕寫成 DR）：不是招式表裡的招式，另外寫一列 */
  _rushRow(fighter) {
    const bars = this.getGauge()?.rushBars ?? 3
    const names = fighter.rush.moves.map(key => fighter.moves[key]).filter(move => move?.category === 'normal').map(move => move.name.replace('攻擊', ''))
    return `<li class="index_moves-row">
      <span class="_cmd">${button('rush')}</span>
      <span class="_info"><strong class="_name">衝刺取消</strong><em class="_tag is_cost">DG ${bars} 格</em>
        <span class="_desc">${names.join('、')}打中或被防禦後按，往前衝刺，可以再接招式；平常按前 + DR 也可以。DG 不足時改扣白血</span></span>
    </li>`
  }

  _getCost(move) {
    return move.sgCost ?? 1
  }

  _getDirOrder(move) {
    return move.command?.dir === 'back' ? 1 : 0
  }

  /** 絕招的指令：↓ ↘ → + 攻擊鍵（往後 = ↓ ↙ ←） */
  _getCommand({ command }) {
    if (!command) return ''
    const arrows = command.dir === 'back' ? ['↓', '↙', '←'] : ['↓', '↘', '→']
    return arrows.map(dir).join('') + plus + button(command.button)
  }

  /** TC 從第一招一路接到這招要按的鍵 */
  _getChain(moves, key) {
    const path = []
    for (let k = key; moves[k]; k = moves[k].from?.[0]) {
      path.unshift(moves[k].by?.[0] ?? k)
      if (moves[k].category !== 'tc') break
    }
    return path.map(button).join(next)
  }

  /** 招式的標籤：消耗、條件、霸體、無敵、抓技、擊飛（絕招不標）、招式自己的 tags（例如「位移」） */
  _getTags(move, isSuper = false) {
    const barSize = this.getGauge()?.barSize ?? 6000
    const isLaunch = !!move.launch || !!move.onTarget?.stand?.launch
    return [
      move.dgCost && { type: 'cost', text: `DG ${+(move.dgCost / barSize).toFixed(1)} 格` },
      move.on && { type: 'cond', text: move.on === 'hit' ? '打中後' : '打中 / 被防禦後' },
      move.armor && { type: 'armor', text: `霸體 ×${move.armor.hits}` },
      (move.invincible || move.invincibleFrames) && { type: 'inv', text: '無敵' },
      move.grab && { type: 'grab', text: '抓技' },
      isLaunch && !isSuper && { type: 'launch', text: '擊飛' },
      ...(move.tags ?? []).map(text => ({ type: 'extra', text: escapeHtml(text) })),
    ].filter(Boolean)
  }

  /** 發生 / 持續 / 收招 */
  _getFrames(fighter, key) {
    const move = fighter.moves[key]
    if (move.hits || move.startup == null) return ''
    const total = Math.min(fighter.getClipLength(key) || Infinity, move.length ?? Infinity)
    const active = move.activeFrames ?? total - move.startup - move.recovery
    const recovery = move.holdUntilLand ? '到落地' : `${move.recovery}F`
    return `發生 ${move.startup + 1}F<i></i>持續 ${Number.isFinite(active) ? active : '--'}F<i></i>收招 ${recovery}`
  }

  /**
   * 按鍵示意（同操作說明的鍵盤圖）：方向鍵帽上標招式表的方向箭頭，攻擊鍵帽上標招式表的按鈕
   * 格鬥模式的 → / ← 是面向 / 背後的方向（換邊時 A、D 對調）
   */
  _getKeys(isFree) {
    const key = (className, label, content) => `<kbd class="index_key ${className}"><b>${label}</b>${content}</kbd>`
    const move = key('is_w', 'W', `<small>${isFree ? '前' : '跳'}</small>`)
      + key('is_a', 'A', dir('←'))
      + key('is_s', 'S', dir('↓'))
      + key('is_d', 'D', dir('→'))
      + key('is_space', 'Space', '<small>跳</small>')
    const pad = PAD_KEYS.map(([btn, className, fight, free]) => key(className, isFree ? free : fight, button(btn))).join('')
    const note = isFree ? '' : `<p class="_note">${dir('→')} 面向的方向<br>${dir('←')} 背後的方向<br>（站在右邊時 A、D 對調）</p>`
    return `<div class="index_keys index_moves-keys"><div class="index_keys-board"><div class="index_keys-move">${move}</div><div class="index_keys-pad${isFree ? ' is_free' : ''}">${pad}</div>${note}</div></div>`
  }
}
