/**
 * Gauge：一名玩家的血量（HP）、動力槽（DG）、絕招量條（SG）、虛血（WL），數值單位都是「點」
 * - DG / SG 每 barSize 點 = 1 格，上限 DG dgMaxBars 格、SG maxBars 格；每幀自然回復
 * - DG 扣到 0 之後要過 dgEmptyDelay 幀才開始回復；防禦住攻擊 blockDgDelay、衝刺取消 rushDgDelay、WL 增加（扣白血）wlDgDelay 幀停止回復（取較長的）
 * - 衝刺取消消耗 rushBars 格 DG；DG 不夠照樣能用：DG 歸 0、WL + emptyRushWL
 * - 防禦時 DG 被扣到 0 以下：DG 顯示 0，扣不下去的部分每 overflowPerWL 點 DG = 1 WL
 * - DG 透支（上面兩種換成 WL 的情況）：除了 WL，另外直接扣這次 WL 的 overdrawHpRate（真實血量）；被 SA 削 DG 削到透支改扣 superOverdrawHpRate
 * - WL：疊在血量上的白色部分，每幀慢慢減少（回復成血量）；扣白血（WL 增加）後 wlDecayDelay 幀內不減少；被擊中時先扣掉等於 WL 的血量，WL 歸 0
 * - WL 增加後超過血量：多出來的直接扣血，WL 變成跟扣完的血量一樣（例：500 WL / 500 HP，+100 WL → 400 WL / 400 HP）
 * - 虛格 DG（burnout）：DG 歸 0 的那一刻起，DG 停在 0 不再增加，回復、打中 / 被防禦加的 DG 都改加到虛格 DG（bdg）
 *   虛格 DG 回滿 dgMaxBars 格 → 整條變回 DG（滿格），結束虛格
 *   虛格中被攻擊（防禦、SA 削 DG 等對手造成的扣 DG）：DG 已經是 0，跟以前一樣整個換成 WL（扣白血），虛格 DG 不扣
 *   虛格中照樣能用 DG 的招式（衝刺取消、動力衝擊），改扣虛格 DG（usableDg / useDg / useRush）；不夠時衝刺取消一樣扣白血
 * - SA 消耗招式的 sgCost 格 SG，不足不能用
 * - 血量扣到 0 就不再扣，照樣可以連段；被打倒起身時血量回滿（見 Combat._checkGetUp）
 */
export class Gauge {
  constructor(options) {
    const def = {
      maxHp: 10000,
      barSize: 6000, // DG / SG 每格點數
      maxBars: 5, // SG 上限格數
      dgMaxBars: 6, // DG 上限格數
      rushBars: 3, // 衝刺取消消耗幾格 DG
      startDgBars: 6,
      startSgBars: 3,
      fps: 60,
      dgRegen: 3000, // 每秒（60 幀）回復
      sgRegen: 600,
      wlDecay: 200, // 每秒（60 幀）減少
      emptyRushWL: 1000, // DG 不足 rushBars 格時衝刺取消：WL 增加
      overflowPerWL: 10, // 防禦時 DG 扣到 0 以下：每溢出幾點 DG = 1 WL
      overdrawHpRate: 0.2, // DG 透支換成 WL 時，另外直接扣掉這次 WL 的幾成血量（真實傷害）
      superOverdrawHpRate: 0.8, // 同上，但是被 SA 削 DG 削到透支（Combat._superDgBreak）
      dgEmptyDelay: 300, // DG 扣到 0 後，過幾幀才開始回復
      blockDgDelay: 60, // 防禦住攻擊後，DG 停止回復幾幀
      rushDgDelay: 120, // 衝刺取消開始後，DG 停止回復幾幀
      costDgDelay: 60, // 出招消耗 DG（dgCost，動力衝擊）後，DG 停止回復幾幀
      wlDgDelay: 60, // 扣白血（WL 增加）的當下，DG 停止回復幾幀
      wlDecayDelay: 60, // 扣白血（WL 增加）的當下，WL 停止回復（減少）幾幀；再扣一次重新計時
      burnoutSuperDgDelay: 60, // 虛格中被 SA 打中 / 防禦 SA：虛格 DG 停止回復幾幀（虛格中一般防禦、被打、扣白血都不停）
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

    // 4. setup runtime state
    this.reset()
  }

  // public

  /** SG 上限點數 */
  get maxPoints() {
    return this.barSize * this.maxBars
  }

  /** DG 上限點數 */
  get dgMaxPoints() {
    return this.barSize * this.dgMaxBars
  }

  /** 現在可以用的 DG（招式的 dgCost、衝刺取消看這個）：虛格中 = 虛格 DG */
  get usableDg() {
    return this.isBurnout ? this.bdg : this.dg
  }

  /** SG 夠不夠 cost 格 */
  canSuper(cost = 1) {
    return this.sg >= this.barSize * cost
  }

  reset() {
    this.hp = this.maxHp
    this.dg = this.barSize * this.startDgBars
    this.sg = this.barSize * this.startSgBars
    this.wl = 0
    this.wlWait = 0 // 扣白血後，還要等幾幀 WL 才開始回復
    this.dgWait = 0 // DG 扣到 0 後，還要等幾幀才開始回復
    this.bdg = 0 // 虛格 DG（點）：isBurnout 時才有
    this.isBurnout = this.dg <= 0 // 虛格中（DG 歸 0 後，直到虛格回滿）
    this.dgLocked = false // 被絕招打中後到絕招最後一下前：DG 完全不回復（Combat 控制）
  }

  /** 推進 1 幀：DG / SG 回復、WL 減少 */
  tick() {
    if (this.dgWait > 0) this.dgWait--
    else if (!this.dgLocked) this._gainDg(this.dgRegen / this.fps)
    this.sg = Math.min(this.maxPoints, this.sg + this.sgRegen / this.fps)
    if (this.wlWait > 0) this.wlWait--
    else this.wl = Math.max(0, this.wl - this.wlDecay / this.fps)
  }

  /**
   * DG 增減（打中 / 被防禦的量條變化、對手的 SA 削 DG）；扣到 0 以下時，扣不下去的部分換算成 WL
   * 虛格中：增加 = 加到虛格 DG；扣 = DG 已經是 0，整個換成 WL（同以前 DG 0 時被防禦），虛格 DG 不扣
   * 自己出招消耗 DG 用 useDg
   * @param {number} hpRate 扣到 0 以下（透支）時另外扣 WL 的幾成血量（預設 overdrawHpRate；SA 削 DG 傳 superOverdrawHpRate）
   */
  addDg(amount, hpRate = this.overdrawHpRate) {
    if (amount >= 0) {
      this._gainDg(amount)
      return
    }
    if (this.isBurnout) {
      this._overdraw(-amount / this.overflowPerWL, hpRate)
      return
    }
    const next = this.dg + amount
    this._setDg(Math.min(this.dgMaxPoints, Math.max(0, next)))
    if (next < 0) this._overdraw(-next / this.overflowPerWL, hpRate)
  }

  /** 自己出招消耗 DG（dgCost，例如動力衝擊）：虛格中扣虛格 DG；DG 扣到 0 進入虛格 */
  useDg(cost) {
    if (this.isBurnout) this.bdg = Math.max(0, this.bdg - cost)
    else this._setDg(Math.max(0, this.dg - cost))
  }

  addSg(amount) {
    this.sg = Math.min(this.maxPoints, Math.max(0, this.sg + amount))
  }

  /** 被擊中：先扣掉等於 WL 的血量（WL 歸 0），再扣傷害；血量最少到 0 */
  takeHit(damage) {
    this.hp = Math.max(0, this.hp - this.wl - damage)
    this.wl = 0
  }

  /** 霸體擋下攻擊：傷害不扣血，變成 WL（虛血） */
  absorbHit(damage) {
    this._addWl(damage)
  }

  /**
   * 衝刺取消：消耗 rushBars 格 DG；不夠時 DG 歸 0、WL 增加
   * @returns {boolean} DG 不夠、改扣 WL（例如播提示音效）
   */
  useRush() {
    const cost = this.barSize * this.rushBars
    if (this.isBurnout) {
      // 虛格中：扣虛格 DG；不夠一樣扣白血
      const isShort = this.bdg < cost
      this.bdg = Math.max(0, this.bdg - cost)
      if (isShort) this._overdraw(this.emptyRushWL)
      return isShort
    }
    if (this.dg >= cost) {
      this._setDg(this.dg - cost)
      return false
    }
    this._setDg(0)
    this._overdraw(this.emptyRushWL)
    return true
  }

  /** SA：消耗 cost 格 SG（呼叫前先用 canSuper 判斷） */
  useSuper(cost = 1) {
    this.sg = Math.max(0, this.sg - this.barSize * cost)
  }

  /**
   * 閒置回復（自由模式）：seconds 秒內 HP 回 rates.hp、WL 減 rates.hp、DG 回 rates.dg、SG 回 rates.sg（點 / 秒），都到上限為止
   * 不受 DG / WL 的回復等待影響（dgWait、wlWait 清掉）
   */
  recover(seconds, rates) {
    this.hp = Math.min(this.maxHp, this.hp + rates.hp * seconds)
    this.wl = Math.max(0, this.wl - rates.hp * seconds)
    this._gainDg(rates.dg * seconds)
    this.sg = Math.min(this.maxPoints, this.sg + rates.sg * seconds)
    this.dgWait = 0
    this.wlWait = 0
  }

  /** 被打倒起身：血量 0 的人回滿血 */
  onGetUp() {
    if (this.hp <= 0) this.hp = this.maxHp
  }

  // internal

  /** DG 停止回復 frames 幀（已經在等更久時不縮短） */
  pauseDgRegen(frames) {
    this.dgWait = Math.max(this.dgWait, frames)
  }

  /** 設定 DG；從有剩變成 0 的那一刻進入虛格（虛格 DG 從 0 開始），等 dgEmptyDelay 幀才開始回復 */
  _setDg(value) {
    if (value <= 0 && this.dg > 0) {
      this.dgWait = this.dgEmptyDelay
      this.isBurnout = true
      this.bdg = 0
    }
    this.dg = value
  }

  /** DG 增加（回復、打中加的）：虛格中加到虛格 DG，回滿就整條變回 DG */
  _gainDg(amount) {
    if (!this.isBurnout) {
      this.dg = Math.min(this.dgMaxPoints, this.dg + amount)
      return
    }
    this.bdg = Math.min(this.dgMaxPoints, this.bdg + amount)
    if (this.bdg < this.dgMaxPoints) return
    this.isBurnout = false
    this.bdg = 0
    this.dg = this.dgMaxPoints
  }

  /** DG 透支：先直接扣這次 WL 的 hpRate 成血量（預設 overdrawHpRate），再加 WL */
  _overdraw(wl, hpRate = this.overdrawHpRate) {
    this.hp = Math.max(0, this.hp - Math.round(wl * hpRate))
    this._addWl(wl)
  }

  /** WL 增加（扣白血）；超過血量時多出來的直接扣血，WL 跟扣完的血量一樣；DG 停止回復 wlDgDelay 幀、WL 停止回復 wlDecayDelay 幀 */
  _addWl(amount) {
    if (!this.isBurnout) this.pauseDgRegen(this.wlDgDelay) // 虛格中扣白血不停虛格 DG 回復
    this.wlWait = this.wlDecayDelay
    this.wl += amount
    if (this.wl <= this.hp) return
    this.hp = Math.max(0, this.hp - (this.wl - this.hp))
    this.wl = this.hp
  }
}
