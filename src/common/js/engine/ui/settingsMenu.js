/**
 * SettingsMenu：設定視窗（主選單 → 設定）：畫質（低 / 高）、全螢幕、音量（總音量、環境音 = music、音效 = sfx）
 * 改了馬上呼叫 onChange 套用，並存進 localStorage（下次開遊戲沿用）
 *
 * root 裡要有：
 * - .js-settings-row（一列一個設定，data-setting = values 的 key；返回按鈕也是一列，data-setting="back"）
 * - .js-settings-option（畫質的選項按鈕，data-value = 'low' / 'high'）
 * - .js-settings-range（音量滑桿 0 ~ 100，data-setting = key）、.js-settings-value（顯示 XX%）
 * - .js-settings-action（動作按鈕，data-action，例如全螢幕：按了呼叫 onAction，不存起來）
 * - .js-settings-note（顯示卡資訊）、.js-settings-close（返回）
 *
 * 鍵盤（onKey）：W / S（↑ / ↓）選哪一列、A / D（← / →）調整、F 確定（返回 / 切換畫質 / 動作按鈕）
 */
export class SettingsMenu {
  constructor(options) {
    const def = {
      el: '#settingsMenu',
      storageKey: 'dodgeStepFighters.settings',
      values: { quality: 'high', master: 0.8, music: 1, sfx: 1 }, // 預設值（存過的會蓋掉）
      volumeStep: 0.05, // A / D 一次調多少音量
      onChange: null, // (values, key)：設定改了（key = 改了哪一個）
      onClose: null, // 按返回關掉
      onAction: null, // (action)：按了動作按鈕（例如 'fullscreen'）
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
    this.root = document.querySelector(this.el)
    this.rowEls = [...this.root.querySelectorAll('.js-settings-row')]
    this.optionEls = [...this.root.querySelectorAll('.js-settings-option')]
    this.rangeEls = [...this.root.querySelectorAll('.js-settings-range')]
    this.actionEls = [...this.root.querySelectorAll('.js-settings-action')]
    this.noteEl = this.root.querySelector('.js-settings-note')
    this.closeEl = this.root.querySelector('.js-settings-close')

    // 4. setup runtime state
    this.activeIndex = 0 // 鍵盤選到第幾列
    this.hasSaved = {} // key → 有沒有存過（沒存過的才能由程式自動決定，例如沒用到顯示卡時預設低畫質）

    // 5. init
    this.init()
  }

  init() {
    this._load()
    this.bindEvents()
    this._render()
  }

  bindEvents() {
    this.optionEls.forEach(btn => btn.addEventListener('click', () => this.set('quality', btn.dataset.value)))
    this.rangeEls.forEach(range => range.addEventListener('input', () => this.set(range.dataset.setting, Number(range.value) / 100)))
    this.rowEls.forEach((row, i) => row.addEventListener('pointerenter', () => this._focusRow(i)))
    this.actionEls.forEach(btn => btn.addEventListener('click', () => this.onAction?.(btn.dataset.action)))
    this.closeEl?.addEventListener('click', () => this.close())
  }

  // public

  get isOpen() {
    return !this.root.hidden
  }

  open() {
    this.root.hidden = false
    this._focusRow(0)
  }

  close() {
    if (!this.isOpen) return
    this.root.hidden = true
    if (this.root.contains(document.activeElement)) document.activeElement.blur()
    this.onClose?.()
  }

  /** 改一個設定：存起來、更新畫面、通知 onChange */
  set(key, value) {
    if (this.values[key] === value) return
    this.values[key] = value
    this.hasSaved[key] = true
    this._save()
    this._render()
    this.onChange?.(this.values, key)
  }

  /** 沒存過的設定才改（例如偵測到沒用到顯示卡時預設低畫質），不寫進 localStorage */
  setDefault(key, value) {
    if (this.hasSaved[key] || this.values[key] === value) return
    this.values[key] = value
    this._render()
    this.onChange?.(this.values, key)
  }

  /** 動作按鈕的文字與狀態（例如全螢幕：開著時顯示「離開」） */
  setActionState(action, { text, isOn }) {
    const btn = this.actionEls.find(el => el.dataset.action === action)
    if (!btn) return
    btn.textContent = text
    btn.setAttribute('aria-pressed', String(isOn))
  }

  /** 下方的說明文字（顯示卡資訊）；isWarn = 用警告色 */
  setNote(text, isWarn = false) {
    if (!this.noteEl) return
    this.noteEl.textContent = text
    this.noteEl.classList.toggle('is_warn', isWarn)
  }

  /** 開著時的按鍵 */
  onKey(e) {
    const move = { KeyW: -1, ArrowUp: -1, KeyS: 1, ArrowDown: 1 }[e.code]
    const adjust = { KeyA: -1, ArrowLeft: -1, KeyD: 1, ArrowRight: 1 }[e.code]
    const row = this.rowEls[this.activeIndex]
    const key = row?.dataset.setting
    const actionEl = row?.querySelector('.js-settings-action')
    if (move) {
      e.preventDefault()
      const count = this.rowEls.length
      this._focusRow((this.activeIndex + move + count) % count)
    } else if (adjust) {
      e.preventDefault() // 滑桿本身的方向鍵不要再動一次
      if (actionEl) {
        if (!e.repeat) actionEl.click()
      } else {
        this._adjust(key, adjust)
      }
    } else if (e.code === 'KeyF' && !e.repeat) {
      e.preventDefault()
      if (actionEl) actionEl.click()
      else if (key === 'back') this.close()
      else if (key === 'quality') this._adjust(key, 1)
    }
  }

  // internal

  /** A / D 調整：畫質在選項之間切換（頭尾循環），音量加減 volumeStep */
  _adjust(key, dir) {
    if (key === 'quality') {
      const values = this.optionEls.map(btn => btn.dataset.value)
      const index = values.indexOf(this.values.quality)
      this.set('quality', values[(index + dir + values.length) % values.length])
      this._focusRow(this.activeIndex) // 選中的選項換了，焦點跟過去
    } else if (key in this.values) {
      const value = Math.round(Math.min(1, Math.max(0, this.values[key] + dir * this.volumeStep)) * 100) / 100
      this.set(key, value)
    }
  }

  /** 選中第 i 列：亮起，焦點放在那一列能操作的東西上（選中的畫質、滑桿、返回按鈕） */
  _focusRow(i) {
    this.activeIndex = i
    this.rowEls.forEach((row, j) => row.classList.toggle('is_active', j === i))
    const row = this.rowEls[i]
    const target = row?.querySelector('.js-settings-option.is_active, .js-settings-range, .js-settings-action') ?? row
    target?.focus({ preventScroll: true })
  }

  _render() {
    this.optionEls.forEach(btn => {
      const isActive = btn.dataset.value === this.values.quality
      btn.classList.toggle('is_active', isActive)
      btn.setAttribute('aria-checked', String(isActive))
    })
    this.rangeEls.forEach(range => {
      const percent = Math.round((this.values[range.dataset.setting] ?? 0) * 100)
      range.value = String(percent)
      range.style.setProperty('--fill', `${percent}%`)
      const valueEl = range.closest('.js-settings-row')?.querySelector('.js-settings-value')
      if (valueEl) valueEl.textContent = `${percent}%`
    })
  }

  _load() {
    try {
      const saved = JSON.parse(localStorage.getItem(this.storageKey) ?? '{}')
      Object.keys(this.values).forEach(key => {
        if (saved[key] === undefined) return
        this.values[key] = saved[key]
        this.hasSaved[key] = true
      })
    } catch {
      // 存的格式壞了：用預設值
    }
  }

  _save() {
    const saved = Object.fromEntries(Object.keys(this.values).filter(key => this.hasSaved[key]).map(key => [key, this.values[key]]))
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(saved))
    } catch {
      // 無痕模式等不能存：這次有效就好
    }
  }
}
