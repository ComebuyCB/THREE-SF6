/**
 * FighterAI：電腦操作的玩家，每幀看雙方狀態回傳按鍵（跟鍵盤輸入同格式，交給 main.js 同一套預約 / 衝刺取消流程）
 * - 走位：遠了走近 / 衝刺 / 偶爾跳入，近了保持距離、偶爾後退；不會長時間站著不動
 * - 攻擊：只在打得到的距離出拳（依距離選輕 / 中 / 重），對手收招破綻時反擊，偶爾直接放絕招
 * - 防禦：對手出招時，經過反應時間後有一定機率防禦
 * - 連段：拳打中（不是被防禦）後照 combos 的路線接下去：拳 → 拳（攻擊取消）→ 0（衝刺取消）→ … → 絕招
 * - 難度：預設 Lv0（什麼都不做）；setLevel('Lv1' ~ 'Lv5')，見 AI_LEVELS
 */

/**
 * 連段路線：第一招打中後，從第一步符合的路線裡隨機挑一條，一步一步照著接
 * 每一步可以寫：
 *   'light' / 'medium' / 'heavy' = 拳、'TC_…' = 衍生攻擊（按衍生鍵，moveSets.js tc 的 by）、'DI' = 動力衝擊、'rush' = 衝刺取消（耗 DG）
 *   絕招的 key（例如 'dog_bear'）= 固定出那一招；'super' = 從 COMBO_SUPERS 挑一招
 *   陣列 = 多選，走到這一步時從裡面隨機挑一個，例如 ['dodge_step', 'shake_head']、['light', 'medium']
 * 挑的時候會先排除現在不能出的（SG 不夠的絕招、前一招接不到的 TC）；都不能出就停在那裡
 */
const COMBO_SUPERS = ['dodge_step', 'dog_bear'] // 'super' 可以用的絕招（這兩招接在任何拳後面都打得到）
export const COMBOS = [
  // 重攻擊起手
  ['heavy', ['super', 'wind_step']],
  ['heavy', 'rush', 'heavy', 'TC_HH', 'rush', 'heavy', 'TC_HH', 'super'],
  ['heavy', 'TC_HH', 'rush', 'heavy', 'TC_HH', 'super'],
  ['heavy', 'TC_HH', 'rush', 'medium', 'medium', 'super'],
  ['heavy', 'TC_HH', 'TC_HHH', 'dog_bear'],
  // 中攻擊起手
  ['medium', ['super', 'wind_step']],
  ['medium', 'medium', ['super', 'wind_step']],
  ['medium', 'medium', 'rush', 'heavy', 'TC_HH', ['TC_HHH', 'super']],
  ['medium', 'rush', 'medium', 'medium', 'rush', 'heavy', ['super', 'shake_head']],
  ['medium', 'medium', 'rush', 'light', 'kick_ball'],
  // 輕攻擊起手
  ['light', 'light', ['super', 'wind_step', 'shake_head']],
  ['light', 'light', 'rush', 'medium', ['super', 'wind_step', 'shake_head']],
  ['light', 'light', 'rush', 'light', 'light', 'light', 'light', 'super'],
  ['light', 'rush', 'medium', 'medium', 'rush', 'heavy', 'TC_HH', ['TC_HHH', 'super']],
  ['light', 'rush', 'light', 'medium', 'medium', 'rush', 'heavy', 'shake_head'],
  // 動力衝擊打中出招中的對手（倒地中追打）
  ['DI', 'heavy', 'TC_HH', 'TC_HHH', 'dog_bear'],
  ['DI', 'heavy', 'TC_HH', 'rush', 'heavy', ['super', 'shake_head']],
]

const toList = item => (Array.isArray(item) ? item : [item])

/**
 * 難度（setLevel）：FighterAI 的預設 = Lv0（什麼都不做：不走、不跳、不出招、不防禦）；
 * Lv1 ~ Lv5 一層一層往上疊（每層 = 上一層 + 新的設定），越高行動越豐富
 *   canMove：會走位（走近 / 後退 / 停一下）、跳（jumpInRate）
 *   canDash：會衝刺（往前衝刺接近）
 *   airAttack：跳起來後，下降時接近對手出空中重攻擊
 *   attackRate / rawSuperRate：中立時在出拳距離內出拳 / 直接放絕招的機率
 *   guardRate / punishRate / comboRate：對手出招時防禦、對手收招有破綻時反擊、打中後接連段的機率
 *   comboDropRate：連段每往下一步，有多少機率直接中斷
 *   attackWindows：出拳距離區間 { 招式: [最近, 最遠] }（兩人中心距離，公尺）；有填就照區間選招、不在區間內會走位調整距離
 *   whiffPunish：對手揮空（沒碰到人）收招時一定反擊，用當下距離打得到的拳
 *   dodgeGrab：看到抓技（招式有 grab）要抓過來時跳起來躲
 *   punishSuper：防禦住對手的絕招後，走到重拳距離用重拳起手打連段
 *   reaction：看到對手出招到開始防禦的反應時間 [最快, 最慢]（幀）
 *   antiAir：對空，每次對手跳躍只出手一次：airToAirRate 機率自己也跳起來空中迎擊，其餘站著等，
 *     算好對手落地的時間讓輕 / 中拳剛好在落地時打到；太近就先退開
 *   blockSafety：自己的攻擊被防禦後不硬上，先防禦一小段時間（避免被反擊）
 *   gaugeAware：看量條做事：動力槽不夠就不衝刺取消（免得產生虛血）；對手血量低、絕招量條夠時連段改接絕招收尾；
 *     抓到對手收招破綻時有機會直接用絕招反擊
 *   meaty：對手起身時壓起身：走到輕拳距離，算好時間讓輕拳在對手剛能動的那一幀打到
 *   footsies：牽制：在對手出拳距離外一點點來回晃，騙對手揮空（搭配 whiffPunish 反擊）
 *   adaptive：短時間內被打中 2 次以上，就提高防禦機率（學乖了）
 *   cornerEscape：被逼到牆邊、對手貼近時，有機會往前跳過對手逃出牆角
 *   counterPoke：截擊。對手出慢的拳（例如重拳）時，算對手還有幾幀出判定；自己更快的拳（輕 / 中）來得及先打到、距離也夠，就直接出拳打斷
 *   whiffSuper / whiffSuperRate：對手揮空時，算收招還剩幾幀；whiffSuperMove（閃身步）從按下到打到來得及，就有 whiffSuperRate 機率用它反擊
 *   diCounterRate：看到對手出動力衝擊，反應時間後也出動力衝擊反擊的機率（DG 要夠）
 *   rawDiRate：中立時在中距離（rawDiRange）主動出動力衝擊的機率（每次做走位決定時骰一次，DG 要夠；gaugeAware 會多留 2 格 DG 給衝刺取消）
 *   closeGrabRate：進攻中貼身（closeGrabRange 內）、對手最近有在防禦 → 每次做決定有這個機率裸出 closeGrabMove（浪子踢球，防禦不了）；
 *     放過一次後 closeGrabCooldown 幀內不再放
 *   reversal：被壓制（短時間內連續防禦 pressureBlocks 次）時用無敵絕招 reversalMove（狗熊哆嗦毛）反打；
 *     很近（reversalCloseRange 內）時改從 reversalCloseMoves 照權重挑（狗熊 / 浪子踢球 / 猴子繞花線 / 動力衝擊）：
 *     - 看準時機（reversalRate）：對手下一招的攻擊判定會落在無敵（動力衝擊 = 霸體）時間內才放
 *     - 無條件（reversalRandomRate）：連防到第 pressureBlocks 次、一能動就直接放，不管時機（可能被擋 / 揮空）
 */
const WINDOWS = { light: [0, 1.4], medium: [1.4, 1.6], heavy: [1.6, 1.8] }
// Lv0 = FighterAI 預設（什麼都不做）；每一層 = 上一層 + 這層寫的設定
// Lv1：只會前後走、跳，不出招、不防禦、不衝刺
const Lv1 = {
  canMove: true,
  jumpInRate: 0.15,
}
// Lv2：會出拳、防禦、反擊、接連段（連段常斷）、衝刺、空中攻擊，偶爾放絕招 / 動力衝擊
const Lv2 = {
  ...Lv1,
  canDash: true,
  airAttack: true,
  jumpInRate: 0.08,
  attackRate: 0.35,
  rawSuperRate: 0.03,
  guardRate: 0.5,
  punishRate: 0.5,
  comboRate: 0.9,
  comboDropRate: 0.25,
  diCounterRate: 0.1,
  rawDiRate: 0.01,
  reaction: [10, 18],
}
// Lv3：連段不斷、防禦 / 反應變好、動力衝擊用得更多
const Lv3 = {
  ...Lv2,
  comboDropRate: 0,
  guardRate: 0.6,
  diCounterRate: 0.3,
  rawDiRate: 0.02,
  reaction: [8, 16],
}
// Lv4：照距離選招、對空、被防禦後不硬上、看量條做事
const Lv4 = {
  ...Lv3,
  guardRate: 0.8,
  diCounterRate: 0.5,
  rawDiRate: 0.025,
  reaction: [6, 12],
  attackWindows: WINDOWS,
  antiAir: true,
  blockSafety: true,
  gaugeAware: true,
}
// Lv5：全部進階技巧
const Lv5 = {
  ...Lv4,
  guardRate: 0.95,
  diCounterRate: 0.7,
  rawDiRate: 0.03,
  reaction: [4, 8],
  whiffPunish: true,
  dodgeGrab: true,
  punishSuper: true,
  meaty: true,
  footsies: true,
  adaptive: true,
  cornerEscape: true,
  counterPoke: true,
  whiffSuper: true,
  whiffSuperRate: 0.3,
  closeGrabRate: 0.04,
  reversal: true,
  reversalRate: 0.15,
  reversalRandomRate: 0.1,
}
// 電腦難度（Lv1 ~ Lv5，回合打贏一局 +1）
export const AI_LEVELS = {
  Lv1: { name: 'Lv1', ...Lv1 },
  Lv2: { name: 'Lv2', ...Lv2 },
  Lv3: { name: 'Lv3', ...Lv3 },
  Lv4: { name: 'Lv4', ...Lv4 },
  Lv5: { name: 'Lv5', ...Lv5 },
}

const rand = (min, max) => min + Math.random() * (max - min)
const randInt = (min, max) => Math.floor(rand(min, max + 1))
const pick = list => list[Math.floor(Math.random() * list.length)]

export class FighterAI {
  constructor(options) {
    const def = {
      // 出拳距離（兩人中心距離，公尺）：超過就不出這招；實際打不打得到看動畫，揮空太多可以調小
      ranges: { light: 0.95, medium: 1.05, heavy: 1.15 },
      supers: ['dog_bear', 'shake_head', 'kick_ball', 'dodge_step'], // 不在連段中（直接放、抓破綻）用的絕招；連段用的見 COMBOS、COMBO_SUPERS
      canSuper: () => true, // (key) → 現在 SG 夠不夠放這招絕招（沒給 key = 夠不夠 1 格；main.js 提供）
      getGauges: () => null, // () => { self, opp }：雙方的 Gauge（gaugeAware 用；main.js 提供）
      killHp: 2500, // gaugeAware：對手血量低於這個值，連段改接絕招收尾
      getSuperStartup: () => Infinity, // (fighter, key) → 絕招從按下到出判定、對手實際經過的幀數（含演出凍結；main.js 提供）
      whiffSuperMove: 'dodge_step', // whiffSuper 用的絕招
      whiffSuperRange: 3, // whiffSuper：距離多遠以內才用（閃身步會衝過去）
      reversalMove: 'dog_bear', // reversal 用的無敵絕招
      // reversal：距離 reversalCloseRange 以內時，改從這些照權重挑（SG / DG 不夠的不挑）；遠一點只用 reversalMove
      reversalCloseMoves: { dog_bear: 0.25, kick_ball: 0.25, monkey_yarn: 0.25, DI: 0.25 },
      reversalCloseRange: 1,
      pressureBlocks: 3, // reversal：最近 pressureFrames 幀內防禦幾次算被壓制
      pressureFrames: 150,
      closeGrabMove: 'kick_ball', // closeGrabRate：貼身裸出的抓技絕招
      closeGrabRange: 1, // closeGrabRate：距離多近才放（浪子踢球抓取範圍 1 公尺）
      closeGrabCooldown: 600, // closeGrabRate：放過一次後幾幀內不再放
      rawDiRange: [1, 2.2], // rawDiRate：主動出動力衝擊的距離（兩人中心距離，公尺；動力衝擊前搖會往前衝 1 公尺）
      airToAirRate: 0.35, // antiAir：對手跳過來時，自己也跳起來空中迎擊的機率（其餘在地面等落地出拳）
      // 以下是難度相關（見 AI_LEVELS）：預設 = Lv0，什麼都不做
      canMove: false, // 會走位、跳
      canDash: false, // 會衝刺
      airAttack: false, // 跳起來會出空中攻擊
      reaction: [10, 18], // 看到對手出招到開始防禦的反應時間（幀）
      guardRate: 0, // 對手出招時會防禦的機率
      punishRate: 0, // 對手收招有破綻時反擊的機率
      comboRate: 0, // 打中後接連段的機率
      comboDropRate: 0,
      attackRate: 0, // 在出拳距離內、每次做決定時出拳的機率
      rawSuperRate: 0, // 在出拳距離內直接放絕招的機率
      jumpInRate: 0, // 中距離跳入的機率（遠距離跳入也照這個比例）
      diCounterRate: 0,
      rawDiRate: 0,
      attackWindows: null,
      whiffPunish: false,
      dodgeGrab: false,
      punishSuper: false,
      antiAir: false,
      blockSafety: false,
      gaugeAware: false,
      meaty: false,
      footsies: false,
      adaptive: false,
      cornerEscape: false,
      counterPoke: false,
      whiffSuper: false,
      whiffSuperRate: 0, // whiffSuper：對手每次揮空，用閃身步反擊的機率（沒用到就照一般揮空反擊）
      closeGrabRate: 0,
      reversal: false,
      reversalRate: 0, // reversal：被壓制時，看準對手前搖用無敵絕招反打的機率（每次對手出招判斷一次）
      reversalRandomRate: 0, // reversal：連續防禦到第 pressureBlocks 次、一能動就不管時機直接放的機率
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
    this.baseConfig = { ...def } // 難度沒寫到的設定回到這裡
    this.level = 'Lv0'

    // 4. setup runtime state
    this.reset()
  }

  // public

  /** 切換難度（AI_LEVELS 的 key）：先回到預設值，再套上該難度的設定 */
  setLevel(level) {
    const preset = AI_LEVELS[level]
    if (!preset) return
    const { name, ...config } = preset
    // 所有難度寫到的設定先回到預設，換難度時才不會留著上一個難度的值
    new Set(Object.values(AI_LEVELS).flatMap(Object.keys)).forEach(k => { if (k !== 'name') this[k] = this.baseConfig[k] })
    Object.assign(this, config)
    this.level = level
  }

  /** 狀態全部清掉（Esc 重置、切換 AI 時用） */
  reset() {
    this.superPunish = null // 防禦住絕招後的反擊計畫：{ until }
    this.forceRoute = null // 下一次重拳打中時一定走這條連段路線（punishSuper）
    this.safeUntil = 0 // blockSafety：自己被防禦後，到這一幀前先防禦
    this.blockedFrom = null // 已經處理過「被防禦」的那次出招
    this.hitTimes = [] // adaptive：最近被打中的幀
    this.blockTimes = [] // reversal：最近開始防禦的幀
    this.pressureRolled = false // reversal：這一輪壓制已經骰過「無條件施放」
    this.oppJump = null // antiAir：對手這次跳躍的應對 { mode: 'air' | 'ground', done }
    this.counteredMove = null // counterPoke / reversal：已經處理過的那次對手出招（開始幀）
    this.oppBlockAt = -Infinity // closeGrabRate：對手最後一次在防禦的幀
    this.closeGrabAt = -Infinity // closeGrabRate：上次裸出抓技的幀
    this.stageHalfWidth = 6
    this.frame = 0
    this.plan = null // 走位計畫：{ move: -1 / 0 / 1（相對對手：1 = 靠近）, until }
    this.combo = null // 連段中：{ route, step, pressedStep, idle }
    this.guard = null // 對手這一招的防禦決定：{ at, will }
    this.punish = null // 對手這一招收招時是否反擊
    this.whiffSuperRoll = false // whiffSuper：對手這一招揮空時，是否用閃身步反擊
    this.diCounter = null // 用動力衝擊反擊對手的動力衝擊：{ at, until }
    this.prev = { self: null, opp: null } // 上一幀的狀態，判斷「剛開始出招」用
    this.comboFrom = null // 已經判斷過要不要連段的那次出招（同一下命中只判斷一次）
  }

  /**
   * 這一幀要按的鍵
   * @returns {{ move: number, attack: string | null, rush: boolean, dash: number, jump: boolean, guard: boolean }}
   *   move / dash 是世界座標方向
   */
  think(self, opp, stageHalfWidth = 6) {
    const out = this._decide(self, opp, stageHalfWidth)
    // 不會走位（Lv0）：走、跳、衝刺都拿掉；不會衝刺：衝刺拿掉
    if (!this.canMove) return { ...out, move: 0, jump: false, dash: 0 }
    return this.canDash ? out : { ...out, dash: 0 }
  }

  /** think 的本體：照難度設定決定這一幀的按鍵 */
  _decide(self, opp, stageHalfWidth) {
    this.frame++
    const out = { move: 0, attack: null, rush: false, dash: 0, jump: false, guard: false }
    const toward = Math.sign(opp.x - self.x) || self.facingSign
    const dist = Math.abs(opp.x - self.x)
    this.stageHalfWidth = stageHalfWidth

    const prevSelfState = this.prev.self?.state
    const selfStarted = this._isNewMove(self, 'self')
    const oppStarted = this._isNewMove(opp, 'opp')

    // adaptive：記下被打中的時間，最近 5 秒內被打 2 次以上就提高防禦率
    if (self.state === 'hit' && prevSelfState !== 'hit') this.hitTimes.push(this.frame)
    this.hitTimes = this.hitTimes.filter(f => this.frame - f < 300)
    // reversal：記下開始防禦的時間（連續防禦也算，每次對手出招都會重新進入防禦硬直）
    if (self.state === 'block' && (prevSelfState !== 'block' || self.stateFrame === 0)) this.blockTimes.push(this.frame)
    this.blockTimes = this.blockTimes.filter(f => this.frame - f < this.pressureFrames)
    if (opp.state === 'block') this.oppBlockAt = this.frame
    const guardRate = this.adaptive && this.hitTimes.length >= 2 ? Math.min(0.98, this.guardRate + 0.15) : this.guardRate

    // blockSafety：自己的攻擊被防禦（碰到但沒打中）→ 之後先防禦一小段時間
    const moveStart = this.frame - self.stateFrame // 這次出招的開始幀：同一招只處理一次
    if (this.blockSafety && self.state === 'attack' && self.connected && !self.hitConfirmed && this.blockedFrom !== moveStart) {
      this.blockedFrom = moveStart
      this.safeUntil = this.frame + randInt(15, 25)
    }

    // 對手剛出招：決定要不要防禦（反應時間後才開始擋）、收招時要不要反擊
    if (oppStarted) {
      const move = opp.getCurrentMove()
      const isThreat = dist < 2.4 || move?.isSuper
      this.guard = isThreat ? { at: this.frame + randInt(...this.reaction), will: Math.random() < guardRate } : null
      this.punish = Math.random() < this.punishRate
      this.whiffSuperRoll = Math.random() < this.whiffSuperRate
      // 對手出動力衝擊：反應時間後也出動力衝擊（要在對手的攻擊判定前出，才有霸體接住）
      const isCounter = opp.currentMove === 'DI' && dist < 2.4 && Math.random() < this.diCounterRate
      this.diCounter = isCounter ? { at: this.frame + randInt(...this.reaction), until: this.frame + 30 } : null
    }

    // 1. 連段
    if (this._updateCombo(self, opp, selfStarted, out)) return out

    // 1.5 抓技（dodgeGrab）：對手的抓取判定快到了、在抓取範圍附近 → 原地跳起來躲（抓技無視防禦）
    const oppMove = opp.getCurrentMove()
    if (this.dodgeGrab && oppMove?.grab && self.canAct) {
      const { from, to, range } = oppMove.grab
      if (opp.moveFrame >= from - 6 && opp.moveFrame <= to && dist < range + 0.6) {
        out.jump = true
        return out
      }
    }

    // 防禦住絕招（punishSuper）：之後走到重拳距離，用重拳起手打連段
    if (this.punishSuper && self.state === 'block' && oppMove?.isSuper) this.superPunish = { until: this.frame + 150 }

    // 1.55 reversal（無條件）：連續防禦到第 pressureBlocks 次、一能動就有 reversalRandomRate 機率直接放無敵絕招（不管時機，可能被擋 / 揮空）
    const isPressured = this.blockTimes.length >= this.pressureBlocks
    if (!isPressured) this.pressureRolled = false
    if (this.reversal && isPressured && !this.pressureRolled && self.canAct) {
      this.pressureRolled = true // 這一輪壓制只骰一次
      const key = Math.random() < this.reversalRandomRate ? this._pickReversal(self, dist) : null
      if (key) {
        this.blockTimes = []
        out.attack = key
        return out
      }
    }

    // 1.6 對手出拳的前搖中（每次出招只判斷一次）：無敵絕招反打 / 更快的拳截擊
    const oppMoveStart = this.frame - opp.stateFrame
    const toActive = opp.getFramesToActive?.()
    if (self.canAct && oppMove && !oppMove.isSuper && toActive && this.counteredMove !== oppMoveStart) {
      const reaction = this.reaction[0]
      // reversal（看準時機）：被壓制中、對手的判定會落在無敵時間內 → reversalRate 機率用無敵絕招反打
      // 絕招從出招到第一次攻擊判定都無敵（invincibleFrames 更長時照它）；演出凍結時對手也不動，無敵從遊戲恢復後算
      // 只挑無敵時間蓋得住對手判定的招
      const revKey = this.reversal && isPressured && toActive > 1
        ? this._pickReversal(self, dist, k => toActive <= this._getInvincible(self, k) - 2)
        : null
      if (revKey) {
        this.counteredMove = oppMoveStart // 不管有沒有放，這一招只判斷一次
        if (Math.random() < this.reversalRate) {
          this.blockTimes = []
          out.attack = revKey
          return out
        }
      }
      // counterPoke：自己的拳能比對手先出判定（按下的下一幀開始算前搖），距離也打得到 → 截擊；看到之後要反應時間
      if (this.counterPoke && opp.stateFrame >= reaction) {
        const key = ['light', 'medium']
          .filter(k => self.moves[k] && self.moves[k].startup + 2 < toActive)
          .find(k => {
            const [near, far] = this._getWindow(k)
            return dist >= near && dist <= far
          })
        if (key && Math.random() < 0.85) {
          this.counteredMove = oppMoveStart
          out.attack = key
          return out
        }
      }
    }

    // 1.7 diCounter：用動力衝擊反擊對手的動力衝擊
    if (this.diCounter && this.frame >= this.diCounter.at) {
      const isLate = this.frame > this.diCounter.until || opp.state !== 'attack' || opp.currentMove !== 'DI'
      if (isLate) this.diCounter = null
      else if (self.canAct && (this.getGauges()?.self.usableDg ?? Infinity) >= (self.moves.DI?.dgCost ?? Infinity)) {
        this.diCounter = null
        out.attack = 'DI'
        return out
      }
    }

    // 2. 防禦：對手出招中（還沒收招）、或已經在防禦硬直中就繼續擋
    const oppThreat = opp.state === 'attack' && opp.getFrameType() !== 'recovery'
    if (self.state === 'block' || (oppThreat && this.guard?.will && this.frame >= this.guard.at)) {
      out.guard = true
      return out
    }

    // 3. 空中：下降時接近對手就出空中重攻擊；對手也在空中（空中迎擊）就早一點出
    if (self.state === 'air') {
      const minFrame = self.jump.air * (opp.isAirborne ? 0.15 : 0.4)
      if (this.airAttack && !self.hasAirAttacked && dist < 1.4 && self.airFrame >= minFrame) out.attack = 'heavy'
      return out
    }

    if (!self.canAct) return out

    // 3.1 blockSafety：剛被防禦，對手還在附近就先擋著，不硬上
    if (this.frame < this.safeUntil && dist < 2.2) {
      out.guard = true
      return out
    }

    // 3.2 antiAir：對手跳過來（每次跳躍只出手一次，不會原地一直揮空）
    if (this._antiAir(self, opp, dist, toward, out)) return out

    // 3.3 cornerEscape：背貼牆、對手貼近 → 有機會往前跳過對手逃出牆角
    const isCornered = Math.abs(self.x) > this.stageHalfWidth - 0.8 && Math.sign(self.x) === -toward
    if (this.cornerEscape && isCornered && dist < 1.3 && opp.canAct && Math.random() < 0.03) {
      out.jump = true
      out.move = toward
      return out
    }

    // 3.5 防禦住絕招後的反擊：對手絕招結束後，調整到重拳距離再出重拳（之後照重拳起手的路線連段）
    if (this.superPunish) {
      if (this.frame > this.superPunish.until) {
        this.superPunish = null
      } else if (!(opp.state === 'attack' && opp.getFrameType() !== 'recovery')) {
        const [near, far] = this._getWindow('heavy')
        if (dist >= near && dist <= far) {
          this.superPunish = null
          this.forceRoute = COMBOS.find(c => toList(c[0]).includes('heavy'))
          out.attack = 'heavy'
        } else {
          out.move = dist < near ? -toward : toward
        }
        return out
      }
    }

    // 4. 對手收招有破綻、距離夠近：反擊（出手快的優先）；whiffPunish：對手揮空（沒碰到人）一定反擊
    const isWhiff = this.whiffPunish && !opp.connected
    if (opp.state === 'attack' && opp.getFrameType() === 'recovery' && (this.punish || isWhiff)) {
      const recoveryLeft = opp.stateLength - opp.stateFrame
      // whiffSuper：對手揮空、收招剩下的幀數夠閃身步從按下打到 → 用閃身步反擊
      if (this.whiffSuper && isWhiff && this.whiffSuperRoll && this.canSuper(this.whiffSuperMove) && dist <= this.whiffSuperRange && self.moves[this.whiffSuperMove]
        && this.getSuperStartup(self, this.whiffSuperMove) + 2 < recoveryLeft) {
        this.punish = false
        out.attack = this.whiffSuperMove
        return out
      }
      // gaugeAware：收招破綻夠長（還有 20 幀以上）、絕招量條夠 → 一半機率直接用絕招反擊
      if (this.gaugeAware && this.canSuper() && recoveryLeft > 20 && dist < 2 && Math.random() < 0.5) {
        // 揮空時沒骰到閃身步：這裡也不挑閃身步（不然還是很常出）
        const superKey = this._pickSuper(self, isWhiff && this.whiffSuper ? [this.whiffSuperMove] : [])
        if (superKey) {
          this.punish = false
          out.attack = superKey
          return out
        }
      }
      const key = this._pickAttack(dist, isWhiff ? ['light', 'medium', 'heavy'] : ['light', 'medium'])
      if (key) {
        this.punish = false
        out.attack = key
        return out
      }
    }

    // 5. 對手倒地起身中（無敵）：不出手，保持中距離等他起來
    //    meaty：走到輕拳距離，算好時間讓輕拳的攻擊判定在對手剛能動時出現（壓起身）
    const oppDown = opp.state === 'down' && !opp.isLaunched && !opp.isDying
    if (oppDown) {
      if (this.meaty) {
        const left = opp.stateLength - opp.stateFrame // 還有幾幀起身完
        const startup = self.moves.light?.startup ?? 10
        const [, lightFar] = this._getWindow('light')
        const target = Math.min(lightFar, 1.2) - 0.1
        if (left <= startup + 1 && left >= startup - 1 && dist <= lightFar) out.attack = 'light'
        else out.move = dist > target ? toward : dist < 0.8 ? -toward : 0
        return out
      }
      out.move = dist < 1.6 ? -toward : dist > 2.2 ? toward : 0
      return out
    }

    // 6. 中立：照計畫走位，在出拳距離內有機率出手
    if (!this.plan || this.frame >= this.plan.until) this._makePlan(self, opp, dist, out, toward)
    if (out.attack || out.jump || out.dash) return out
    out.move = this.plan.move * toward
    // 別一直退到牆邊（離邊界 1 公尺內就不再後退）
    if (this.plan.move < 0 && Math.abs(self.x) > stageHalfWidth - 1) out.move = 0
    return out
  }

  // internal

  /** 現在能不能主動出動力衝擊：有這招、距離在 rawDiRange 內、DG 夠（gaugeAware 多留 2 格給衝刺取消） */
  _canRawDI(self, dist) {
    const cost = self.moves.DI?.dgCost
    const [near, far] = this.rawDiRange
    if (!cost || dist < near || dist > far) return false
    const gauge = this.getGauges()?.self
    if (!gauge) return true
    return gauge.usableDg >= cost + (this.gaugeAware ? gauge.barSize * 2 : 0)
  }

  /** 剛開始一個新招式：上一幀不是出招，或換了招式，或同一招從頭開始（連打） */
  _isNewMove(fighter, who) {
    const prev = this.prev[who]
    const now = { state: fighter.state, move: fighter.currentMove, frame: fighter.stateFrame }
    this.prev[who] = now
    if (fighter.state !== 'attack') return false
    return !prev || prev.state !== 'attack' || prev.move !== now.move || now.frame < prev.frame
  }

  /** 中立狀態的下一個決定：出拳 / 衝刺 / 跳 / 走位，計畫維持一小段時間 */
  _makePlan(self, opp, dist, out, toward) {
    const hold = (move, min, max) => {
      this.plan = { move, until: this.frame + randInt(min, max) }
    }
    const r = Math.random()

    // 偶爾主動出動力衝擊（中距離、DG 夠）
    if (this._canRawDI(self, dist) && Math.random() < this.rawDiRate) {
      out.attack = 'DI'
      return hold(0, 30, 45)
    }

    // closeGrabRate：貼身、對手最近 1.5 秒內有在防禦 → 偶爾裸出浪子踢球（抓技，防禦不了）
    if (this._canCloseGrab(self, dist) && Math.random() < this.closeGrabRate) {
      this.closeGrabAt = this.frame
      out.attack = this.closeGrabMove
      return hold(0, 20, 30)
    }

    // 出拳距離內
    const attack = this._pickAttack(dist)
    if (attack) {
      // gaugeAware：中立時不亂放絕招（被擋會吃大破綻），留給連段收尾、抓破綻用
      if (!this.gaugeAware && r < this.rawSuperRate && this.canSuper()) {
        const key = this._pickSuper(self)
        if (key) {
          out.attack = key
          return hold(0, 20, 30)
        }
      }
      if (r < this.attackRate) {
        out.attack = attack
        return hold(0, 6, 14)
      }
      if (r < this.attackRate + 0.25) return hold(-1, 8, 18) // 往後拉開一點
      if (r < this.attackRate + 0.4) return hold(0, 5, 10) // 停一下觀察
      return hold(1, 4, 8) // 再貼近一點
    }

    // footsies：剛好在出拳距離外（打不到、也很難被打到）來回晃，騙對手出拳揮空，再由 whiffPunish 反擊
    const [, reach] = this._getWindow('heavy')
    if (this.footsies && dist > reach && dist < reach + 0.5 && r < 0.75) {
      if (r < 0.35) return hold(0, 8, 16) // 停在原地等
      if (r < 0.55) return hold(-1, 5, 9) // 退一點
      return hold(1, 4, 7) // 往前探一點（引誘出拳）
    }

    // 遠距離：走近 / 衝刺 / 偶爾跳
    if (dist > 2.6) {
      if (r < 0.2) {
        out.dash = toward
        return hold(1, 15, 25)
      }
      if (r >= 0.2 && r < 0.2 + this.jumpInRate * 0.6 && dist < 3.2) {
        out.jump = true
        out.move = toward
        return hold(1, 50, 55)
      }
      return hold(1, 15, 35)
    }

    // 中距離：走近為主，偶爾跳入 / 衝刺 / 後退 / 停一下
    if (r < this.jumpInRate && dist > 1.8) {
      out.jump = true
      out.move = toward
      return hold(1, 50, 55)
    }
    if (r < 0.2) {
      out.dash = toward
      return hold(1, 10, 20)
    }
    if (r < 0.32) return hold(-1, 10, 20)
    if (r < 0.42) return hold(0, 6, 12)
    return hold(1, 10, 25)
  }

  /**
   * 對空：對手起跳時決定這次怎麼應對（每次跳躍只決定一次、只出手一次）
   * - 'air'（airToAirRate 機率）：對手還沒開始往下掉、距離夠近 → 自己也跳起來，空中用拳腳迎擊（空中出招見 think 的 3.）
   * - 'ground'：站在原地等，算對手還有幾幀落地，等到輕拳的前搖剛好接上落地時才出拳（中拳距離就用中拳）
   * 太近（快被跳過頭）就先退開；其餘時間不亂揮
   * @returns {boolean} 這一幀由對空接手
   */
  _antiAir(self, opp, dist, toward, out) {
    const isJumping = opp.isAirborne && !opp.isLaunched && opp.state !== 'hit' && opp.state !== 'down'
    if (!isJumping) {
      this.oppJump = null
      return false
    }
    if (!this.antiAir) return false
    this.oppJump ??= { mode: Math.random() < this.airToAirRate ? 'air' : 'ground', done: false }
    const plan = this.oppJump
    if (dist > 2.2) return false
    if (plan.done) {
      out.move = 0 // 這次跳躍已經出過手：等他落地，不再對空中亂揮
      return true
    }

    // 還有幾幀落地：跳躍拋物線照跳躍總幀數算；自由落下（空中被打過、空中衝刺後）用高度估
    const apex = (opp.jump.apexRate ?? 0.5) * opp.jump.air
    const isFalling = opp.isJumpArc ? opp.airFrame > apex : (opp.vy ?? 0) <= 0
    const toLand = opp.isJumpArc ? opp.jump.air - opp.airFrame : Math.ceil(opp.y / 0.06)

    if (plan.mode === 'air') {
      // 對手還在往上或剛到頂點、距離夠近：跳起來迎擊；已經在往下掉就改成地面對空
      if (!isFalling && dist < 1.8) {
        plan.done = true
        out.jump = true
        out.move = dist > 1.2 ? toward : 0
        return true
      }
      if (isFalling) plan.mode = 'ground'
      return false
    }

    // 地面對空：等對手快落地，讓拳的攻擊判定剛好在落地時出來
    const key = ['light', 'medium'].find(k => {
      const [near, far] = this._getWindow(k)
      return self.moves[k] && dist >= near && dist <= far
    })
    if (key && isFalling && toLand <= self.moves[key].startup + 1) {
      plan.done = true
      out.attack = key
      return true
    }
    if (dist < 0.6) {
      out.move = -toward // 快被跳過頭：先退開
      return true
    }
    out.move = 0 // 站著等，不亂揮
    return true
  }

  /** 招式的出拳距離區間 [最近, 最遠]：有 attackWindows 照它，否則 0 ~ ranges */
  _getWindow(key) {
    return this.attackWindows?.[key] || [0, this.ranges[key]]
  }

  /** 這個距離打得到的拳腳（隨機選一個）；都打不到回傳 null */
  _pickAttack(dist, keys = ['light', 'medium', 'heavy']) {
    const weights = { light: 0.45, medium: 0.35, heavy: 0.2 }
    const inRange = keys.filter(k => {
      const [near, far] = this._getWindow(k)
      return dist >= near && dist <= far
    })
    if (!inRange.length) return null
    const total = inRange.reduce((sum, k) => sum + weights[k], 0)
    let r = Math.random() * total
    return inRange.find(k => (r -= weights[k]) <= 0) || inRange[inRange.length - 1]
  }

  /** 連段的一步（字串或多選陣列）→ 現在能出的招式裡隨機挑一個；'rush' 原樣回傳，都不能出 = null */
  _pickStep(self, item) {
    const keys = toList(item).flatMap(key => (key === 'super' ? COMBO_SUPERS : [key]))
    const list = keys.filter(key => {
      if (key === 'rush') return true
      const move = self.moves[key]
      if (!move || !self.actions[key]) return false
      if (move.category === 'tc') return !!self.derives[self.currentMove]?.some(d => d.to === key)
      return !move.isSuper || this.canSuper(key)
    })
    return list.length ? pick(list) : null
  }

  /** 隨機挑一個這個人物有動作、SG 夠的絕招；沒有 = null */
  _pickSuper(self, exclude = []) {
    const list = this.supers.filter(k => !exclude.includes(k) && self.actions[k] && self.moves[k] && this.canSuper(k))
    return list.length ? pick(list) : null
  }

  /**
   * 從按下起、對手實際經過的無敵幀數
   * 絕招：到第一次攻擊判定（抓技 = 抓取判定，例如浪子踢球）為止，invincibleFrames 更長時照它；一般招式（動力衝擊）：霸體 armor.to
   */
  _getInvincible(self, key) {
    const move = self.moves[key]
    if (!move.isSuper) return move.armor?.to ?? 0
    let frames = this.getSuperStartup(self, key)
    if (move.grab) frames -= Math.max(0, self.getFirstActiveFrame(move) - move.grab.from)
    return Math.max(move.invincibleFrames ?? 0, frames)
  }

  /** 這招現在能不能出：有這招；絕招看 SG，動力衝擊這類看 DG（dgCost） */
  _canUse(self, key) {
    const move = self.moves[key]
    if (!move) return false
    if (move.isSuper) return this.canSuper(key)
    return (this.getGauges()?.self.usableDg ?? Infinity) >= (move.dgCost ?? 0)
  }

  /** closeGrabRate：貼身、對手最近有在防禦、冷卻過了、SG 夠、自己有這招 */
  _canCloseGrab(self, dist) {
    const key = this.closeGrabMove
    return this.closeGrabRate > 0 && dist <= this.closeGrabRange && this.frame - this.oppBlockAt < 90
      && this.frame - this.closeGrabAt > this.closeGrabCooldown && !!self.actions[key] && this._canUse(self, key)
  }

  /**
   * reversal 用的反打招式：距離 reversalCloseRange 以內照 reversalCloseMoves 權重挑，遠一點只用 reversalMove
   * @param {(key: string) => boolean} [isOk] 額外條件（例如無敵 / 霸體時間蓋得住對手判定）
   */
  _pickReversal(self, dist, isOk = () => true) {
    const weights = dist <= this.reversalCloseRange ? this.reversalCloseMoves : { [this.reversalMove]: 1 }
    const list = Object.entries(weights).filter(([k, w]) => w > 0 && this._canUse(self, k) && isOk(k))
    let r = Math.random() * list.reduce((sum, [, w]) => sum + w, 0)
    return list.find(([, w]) => (r -= w) < 0)?.[0] ?? null
  }

  /**
   * 連段：拳打中後開始，照路線一步一步按；被打、被防禦、揮空、斷掉太久就放棄
   * @returns {boolean} 這一幀由連段接手（不做其他決定）
   */
  _updateCombo(self, opp, selfStarted, out) {
    // 開始：拳打中（不是被防禦）的第一幀
    if (!this.combo && self.state === 'attack' && self.hitConfirmed && this.comboFrom !== self) {
      // 防禦絕招後的重拳反擊（forceRoute）：一定接連段、走指定路線
      const isStart = c => toList(c[0]).includes(self.currentMove)
      const forced = this.forceRoute && isStart(this.forceRoute) ? this.forceRoute : null
      const isReachable = self.currentMove !== 'DI' || opp.isCrumpling // 動力衝擊只有對手倒地時追得到，打飛就不接
      const routes = forced ? [forced] : isReachable ? COMBOS.filter(isStart) : []
      if (routes.length && (forced || Math.random() < this.comboRate)) {
        this.combo = { route: pick(routes), step: 1, key: null, pressedStep: 0, idle: 0 } // key：這一步選定的招式
      }
      this.forceRoute = null
      this.comboFrom = self // 同一下命中只判斷一次（回到非出招狀態時清掉）
    }
    if (self.state !== 'attack') this.comboFrom = null
    const combo = this.combo
    if (!combo) return false

    // 前進到下一步：衝刺取消開始了、或下一招開始了
    const prevStep = combo.step
    if (combo.key === 'rush' ? self.isRushing : selfStarted && self.currentMove === combo.key) {
      combo.step++
      combo.key = null
    }
    // Lv2：每往下一步有 comboDropRate 機率直接放棄連段
    if (combo.step !== prevStep && Math.random() < this.comboDropRate) {
      this.combo = null
      return false
    }

    // 放棄：被打、被防禦、路線走完、或回到自由狀態一陣子
    const isBroken = ['hit', 'block', 'down'].includes(self.state)
      || (self.state === 'attack' && self.connected && !self.hitConfirmed)
      || combo.step >= combo.route.length
    combo.idle = self.canAct ? combo.idle + 1 : 0
    if (isBroken || combo.idle > 4) {
      this.combo = null
      return false
    }

    // 這一步已經按過了，等它開始；這一招不能預約下一招（例如動力衝擊）的話，快結束時再按一次
    if (combo.pressedStep === combo.step && (combo.key === 'rush' || self.framesUntilFree > 6)) return true

    // 這一步要出哪一招：走到這一步時挑一次
    if (!combo.key) {
      combo.key = this._pickStep(self, combo.route[combo.step])
      // gaugeAware：對手血量低、絕招量條夠 → 直接接絕招收尾（衝刺取消那一步不能直接接，跳過）
      const gauges = this.getGauges()
      const finisher = this.gaugeAware && gauges && gauges.opp.hp <= this.killHp && combo.key !== 'rush' ? this._pickStep(self, 'super') : null
      if (finisher) {
        combo.key = finisher
        combo.route = [...combo.route.slice(0, combo.step), finisher]
      }
      // gaugeAware：動力槽不夠衝刺取消（會產生虛血、扣血）→ 連段停在這裡
      const isDgShort = this.gaugeAware && gauges && combo.key === 'rush' && gauges.self.usableDg < gauges.self.barSize * gauges.self.rushBars
      if (!combo.key || isDgShort) {
        this.combo = null
        return false
      }
    }
    const next = combo.key

    if (next === 'rush') {
      // 衝刺取消：打中後、招式還沒結束
      if (self.canRush && self.hitConfirmed) {
        out.rush = true
        combo.pressedStep = combo.step
      }
    } else if (self.isRushing) {
      // 衝刺取消中：直接按（前幾幀不能出招時 Fighter 會先記住）
      out.attack = next
      combo.pressedStep = combo.step
    } else if (self.canAct || (self.state === 'attack' && self.hitConfirmed)) {
      // 攻擊取消：打中後馬上按下一招（命中當下還在預約時段內；過了的話由收招預約在招式結束時接上）；衍生攻擊按衍生鍵
      const derive = self.derives[self.currentMove]?.find(d => d.to === next)
      out.attack = derive?.by[0] ?? next
      combo.pressedStep = combo.step
    }
    return true
  }
}
