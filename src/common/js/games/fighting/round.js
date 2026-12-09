/**
 * Round：格鬥模式的回合流程與電腦難度（跟人物動作無關，人物怎麼動由 main.js 處理）
 *   wait：等開始（一開始載入完、按任意鍵開始之前），不能動、不倒數
 *   ready：畫面中間依序顯示 Ready → Fight（各 readyTime / fightTime 秒），結束才開打（phase 變 fight）
 *   fight：正常對打
 *   win：P2 被打倒，畫面中間顯示 You Win，winTime 秒後交給 onWinDone（main.js 讓兩人飛回開場位置，到了再 startReady）
 *   lose：P1 被打倒，出現選單：從頭開始（難度回 Lv 1）/ 再接再勵（難度不變），選完交給 onLoseChoice
 * 難度：level = 1 ~ levels.length（levels = ai.js AI_LEVELS 的 key），顯示在 P2 血條旁（Lv N）；打贏一局 levelUp
 */
export class Round {
  constructor(options) {
    const def = {
      announceEl: '#announce', // 畫面中間的字幕（Ready / Fight / You Win）
      loseEl: '#roundLose', // P1 被打倒的選單
      levelEl: '#statusP2 .js-status-level', // P2 血條旁的難度
      levels: ['Lv1', 'Lv2', 'Lv3', 'Lv4', 'Lv5'], // Lv 1 ~ N 對應的 AI 難度（ai.js AI_LEVELS 的 key）
      readyTime: 1, // Ready 顯示幾秒
      fightTime: 1, // Fight 顯示幾秒（顯示完才開打）
      winTime: 3, // You Win 停留幾秒
      onFight: null, // () → 字幕換成 Fight（開打前）
      onLevelChange: null, // (levelKey) → 難度換了
      onWinDone: null, // () → You Win 結束
      onLoseChoice: null, // (isRestart) → P1 被打倒後選了：true = 從頭開始、false = 再接再勵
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
    this.announce = document.querySelector(this.announceEl)
    this.loseRoot = document.querySelector(this.loseEl)
    this.loseBtns = [...(this.loseRoot?.querySelectorAll('[data-choice]') ?? [])]
    this.levelText = document.querySelector(this.levelEl)

    // 4. setup runtime state
    this.phase = 'fight'
    this.timer = 0
    this.level = 1
    this.text = '' // 字幕目前的文字（沒變就不重寫，避免動畫重播）
    this.menuIndex = 0 // 選單用鍵盤選到的按鈕
    this.menuHover = null // 滑鼠停在上面的按鈕（優先顯示成選中）

    // 5. init
    this.init()
  }

  init() {
    // 跟主選單一樣：滑鼠移上去時先選它，移開回到鍵盤選的那個
    this.loseBtns.forEach(btn => {
      btn.addEventListener('click', () => this._chooseLose(btn.dataset.choice === 'restart'))
      btn.addEventListener('mouseenter', () => {
        this.menuHover = btn
        this._showMenuFocus()
      })
      btn.addEventListener('mouseleave', () => {
        if (this.menuHover === btn) this.menuHover = null
        this._showMenuFocus()
      })
    })
    this._renderLevel()
  }

  // public

  /** 可以對打（輸入有效）；其他階段兩邊都不能動 */
  get isFighting() {
    return this.phase === 'fight'
  }

  /** P1 被打倒的選單開著：遊戲停住、遊戲按鍵不理 */
  get isMenuOpen() {
    return this.phase === 'lose'
  }

  /** 這個難度的 AI key */
  get levelKey() {
    return this.levels[this.level - 1]
  }

  /** 等開始：不能動、不倒數，之後由 startReady 開始 */
  hold() {
    this._closeLose()
    this.phase = 'wait'
    this.timer = 0
    this._setText('')
  }

  /** 開始倒數：Ready → Fight，結束後開打 */
  startReady() {
    this._closeLose()
    this.phase = 'ready'
    this.timer = 0
    this._setText('Ready')
  }

  /** P2 被打倒：You Win（對打中才算，例如 You Win 期間 P1 也倒下不理） */
  win() {
    if (this.phase !== 'fight') return
    this.phase = 'win'
    this.timer = 0
    this._setText('You Win')
  }

  /** P1 被打倒：出現選單（預設選「再接再勵」） */
  lose() {
    if (this.phase !== 'fight' || !this.loseRoot) return
    this.phase = 'lose'
    this._setText('')
    this.loseRoot.hidden = false
    this.menuHover = null
    this.menuIndex = Math.max(0, this.loseBtns.findIndex(btn => btn.dataset.choice === 'retry'))
    this._showMenuFocus()
  }

  /** 回到對打、字幕與選單收起（例如進自由模式） */
  reset() {
    this._closeLose()
    this.phase = 'fight'
    this.timer = 0
    this._setText('')
  }

  /** 設定難度（1 ~ levels.length）；有變才通知 onLevelChange */
  setLevel(level) {
    const next = Math.min(this.levels.length, Math.max(1, Math.round(level) || 1))
    if (next === this.level) return
    this.level = next
    this._renderLevel()
    this.onLevelChange?.(this.levelKey)
  }

  levelUp() {
    this.setLevel(this.level + 1)
  }

  /** 每個畫面（真實時間，暫停時不要呼叫）：Ready → Fight → 開打、You Win 倒數 */
  update(delta) {
    if (this.phase === 'ready') {
      this.timer += delta
      if (this.timer >= this.readyTime + this.fightTime) {
        this.phase = 'fight'
        this._setText('')
      } else if (this.timer >= this.readyTime && this.text !== 'Fight') {
        this._setText('Fight')
        this.onFight?.()
      }
    } else if (this.phase === 'win') {
      this.timer += delta
      if (this.timer >= this.winTime) {
        this.phase = 'return'
        this._setText('')
        this.onWinDone?.()
      }
    }
  }

  /** 選單的按鍵（同主選單）：W / S（↑ / ↓）上下選，F / Enter / 空白鍵確定 */
  onKey(e) {
    if (!this.isMenuOpen || e.repeat) return
    const count = this.loseBtns.length
    const move = { KeyW: -1, ArrowUp: -1, KeyS: 1, ArrowDown: 1 }[e.code]
    if (move && count) {
      e.preventDefault()
      // 從目前顯示選中的那個開始移（滑鼠停在某個按鈕上時從它開始）
      const from = this.menuHover ? this.loseBtns.indexOf(this.menuHover) : this.menuIndex
      this.menuIndex = (from + move + count) % count
      this.menuHover = null
      this._showMenuFocus()
    } else if (['KeyF', 'Enter', 'NumpadEnter', 'Space'].includes(e.code)) {
      e.preventDefault() // 按鈕有焦點時 Enter / 空白鍵也會觸發 click，避免重複
      ;(this.menuHover ?? this.loseBtns[this.menuIndex])?.click()
    }
  }

  // internal

  _chooseLose(isRestart) {
    if (!this.isMenuOpen) return
    this._closeLose()
    this.onLoseChoice?.(isRestart)
  }

  /** 選中的按鈕亮起（is_active，樣式同主選單）並取得焦點 */
  _showMenuFocus() {
    const target = this.menuHover ?? this.loseBtns[this.menuIndex]
    this.loseBtns.forEach(btn => btn.classList.toggle('is_active', btn === target))
    if (this.isMenuOpen) target?.focus({ preventScroll: true })
  }

  _closeLose() {
    if (this.loseRoot) this.loseRoot.hidden = true
  }

  /** 字幕換字：每次換字重播彈出動畫（is_pop） */
  _setText(text) {
    if (!this.announce || this.text === text) return
    this.text = text
    this.announce.textContent = text
    this.announce.hidden = !text
    this.announce.classList.remove('is_pop')
    if (text) {
      void this.announce.offsetWidth // 重新觸發動畫
      this.announce.classList.add('is_pop')
    }
  }

  _renderLevel() {
    if (this.levelText) this.levelText.textContent = `Lv ${this.level}`
  }
}
