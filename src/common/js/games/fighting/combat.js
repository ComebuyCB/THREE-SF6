import * as THREE from 'three'
import { Gauge } from './gauge.js'
import { KNOCK_DECAY } from './fighter.js'

/**
 * Combat：格鬥模式與自由模式共用的戰鬥流程（每秒 60 幀推進一幀）
 *   輸入預約 → 衝刺取消停頓 → 絕招開始 → 人物推進 → 穿越 → 抓取 → 吸附 → 推擠 → 撞牆反彈 → 轉身 → 命中 → 幀數表 → 音效
 *
 * 兩種模式只差在「空間規則」（space），由 space 處理位置相關的事：
 *   - LineSpace（格鬥模式，本檔）：位置只有 x、前方 = 左右面向、有場地邊界與最遠距離，每幀自動面向對手
 *   - FreeMode 的 PlaneSpace（自由模式，freeMode.js）：位置是 x、z，每個人有自己的方向（dir），撞到場景物體就停 / 反彈
 * Fighter 的格鬥邏輯永遠只看 x：space.run 讓它在「自己的方向」上跑，再把 x 的變化換成世界座標的移動
 *
 * space 介面：
 *   run(fighter, fn, isCollide = true) → boolean（這次移動有沒有被擋住）
 *   forward(fighter) → THREE.Vector3（世界座標的正前方，水平單位向量）
 *   localX(fighter, other) → number（other 在 fighter 格鬥邏輯座標裡的 x）
 *   prepareTarget(target, attacker)：被打 / 被抓的人轉向攻擊方
 *   aimAt(fighter, other)：穿越開始時對準對手（LineSpace 不需要）
 *   moveBy(fighter, step)：直接移動（穿越用），會擋牆 / 不出場地
 *   clampPassEnd(fighter, end)：穿越的終點限制在場地內
 *   resolvePush(fighters, { frozenOwner, prevPos })、checkWallBounce(fighters)、cornerPush(attacker, target, move)
 *   wallRoom(attacker, target, distance) → number（target 往背後（攻擊方 → target 的方向）還能退多遠，最多 distance）
 *   faceOpponents(p1, p2) → boolean（有人轉身）
 *   faceForSuper(fighter, opponent, key, isFromNeutral)
 *   stopAtOpponent(fighter, opponent, prevPos)：絕招凍結期間不推對手
 *   noWall：沒有牆的距離（AI 用）
 */
export class Combat {
  constructor(options) {
    const def = {
      space: null,
      sound: null,
      hitEffect: null,
      frameMeter: null,
      hitstopFrames: 3,
      superKnockRate: 0, // SA 發動時，前一招還沒滑完的地面擊退剩下幾成（0 = 立刻停住；SA 演出會停住畫面，擊退接不接得上不重要）
      bufferFrames: 8, // 任何動作結束前幾幀內按攻擊 / 絕招鍵會記住
      dashBufferFrames: 5, // 前前 / 後後的最後幾幀內按會記住
      rushInputFrames: 8, // 衝刺取消鍵按下後記住幾幀
      knockdownSoundFrame: 30, // 被打飛後第幾幀播倒地音效
      // 命中 / 被防禦時的血量與量條變化（點）：普通拳擊中扣 damage[招式] 血（空中重攻擊用 heavy）；SA 的總傷害平均分到每一下（見 _getSuperHitDamage）
      gaugeRules: {
        damage: { light: 400, medium: 600, heavy: 800, DI: 800 },
        // 連段補正：這招打中後，同一連段接下來的傷害再乘上這個倍率（累乘）；SA 吃目前的補正（最低 = 招式的 minScaling），但不再往下乘
        scaling: { light: 0.8, medium: 0.85, heavy: 0.9, DI: 0.8 },
        rushScaling: 0.9, // 衝刺取消：之後的傷害再乘上這個倍率（同一連段才有效，連段斷了下一擊重算）
        minScaling: 0.1, // 補正最低到 10%
        // 擊中 / 被防禦的 DG、SG 增減改在 fighter.js 每招的 gauge 設定
        // SA 削 DG：消耗幾格 SG（sgCost）→ 整招總共削掉對手幾格 DG（打中或被防禦都算），平均分到每一下；招式寫 dgBreak 就照招式
        superDgBreak: { 1: 1, 2: 1.5, 3: 2 },
        superDgDelay: 180, // SA 每削一次 DG，對手 DG 停止回復幾幀
        // SA 傷害不跟 SG 綁：招式沒寫 superDamage（總傷害）/ minScaling（每一擊最低補正，只影響 SA 自己）時用這兩個
        superDamage: 2000,
        superMinScaling: 0.5,
        diCounterRate: 1.5, // 反 DI：用動力衝擊打中「正在出動力衝擊」的對手，這一下傷害 × 這個倍率
      },
      // 空中命中（被打的人在空中、不是打飛）：被打的人停在空中幾幀（垂直速度 0），之後正常下墜；攻擊方照常下墜
      airHitHangFrames: 10,
      // 相殺（_checkClash）：雙方的攻擊判定互相碰到 → 兩招這一段都作廢，雙方都被對方這一招彈開：
      // 硬直 = 對方招式的 blockStun × stunRate、擊退 = 對方招式的 knockback × knockRate（跟被防禦一樣，重拳彈得比輕拳久、遠）
      // 絕招、抓技、霸體中、無敵中不算相殺（照原本的規則）
      clashRules: { enabled: true, stunRate: 1, knockRate: 1, hitstopRate: 2 },
      // 跟模式有關的處理（main.js 提供）
      hooks: {
        onHit: null, // (attacker, target, { move, isLaunch, isBlock, isAbsorb（霸體擋下）, clash, hitstop }) → 鏡頭晃動、命中鏡頭、受擊搖晃
        onCombo: null, // (slot, count)
        onDeath: null, // (slot) → 血量 0、開始死亡動畫（倒地第 1 幀，見 _checkKO）
        onKO: null, // (slot) → 血量 0、死亡動畫播完倒地（見 _checkKO）
        onGrab: null, // (attacker, target) → 抓技抓到對手（命中鏡頭）
        onSuperStart: null, // (fighter, key) → 對手要凍結的幀數（自由模式）；格鬥模式開始演出、回傳 0
        isWaiting: null, // (fighter) → 絕招等鏡頭中，這幀不推進
      },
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
    this.fighters = {} // { p1, p2 }
    // 每個玩家的輸入預約：
    //   pendingAttack：按下的那一幀才算出招，下一幀遊戲邏輯取走
    //   rushLife：衝刺取消鍵按下後還記住幾幀；被用掉就清 0
    //   bufferedAttack / bufferedDash：收招前按的招式 / 前前後後最後幾幀連按的方向
    this.input = { p1: this.newInputState(), p2: this.newInputState() }
    this.hitstop = 0 // 剩餘頓幀數
    this.rushFreeze = null // 衝刺取消停頓中：{ fighter, frame }
    this.isRushFrozen = false
    this.freeze = null // 自由模式的絕招凍結：{ fighter（放招的人）, frames }，另一名角色不動
    this.lock = null // 吸附 / 抓取中：{ attacker, target, offset, isGrab, lift, juggleHits, seg }
    this.wallSplats = [] // 動力衝擊被防禦、擊退中：[{ attacker, target, base（招式數據）, kind }]，碰到牆就受擊倒地（_checkWallSplats）
    this.combos = { p1: 0, p2: 0 }
    this.koNotified = { p1: false, p2: false } // 這次倒地已經通知過 onKO
    this.dgLock = null // 絕招第 1 下打中後鎖住對手 DG 回復：{ attacker, target, move }（見 _startDgLock）
    // 連段傷害（攻擊方為準）：scale = 下一擊的補正倍率、damage = 這次連段總傷害、last = 上一擊實際傷害
    this.comboStats = { p1: this._newComboStat(), p2: this._newComboStat() }
    // 連段中被打的一方（受擊方為準）：這次連段開始前的血量，HUD 把之後扣掉的血畫成紅色；連段結束（受擊方恢復自由）變回 null
    this.comboHp = { p1: null, p2: null }
    this.gauges = { p1: new Gauge(), p2: new Gauge() } // 血量、動力槽、絕招量條、虛血
    this.wasDown = { p1: false, p2: false } // 上一幀倒地中（起身時回血用）
    this.prevPos = new Map() // 這幀推進前的位置（最遠距離判斷誰往外移動）
  }

  // public

  setFighters(fighters) {
    this.fighters = fighters
  }

  /** 按下出招鍵（下一幀遊戲邏輯取走）；已經按了還沒取走的絕招 / 動力衝擊不會被優先順序較低的招式蓋掉 */
  pressAttack(slot, key) {
    const st = this.input[slot]
    const fighter = this.fighters[slot]
    if (fighter && fighter.getPriority(key) < fighter.getPriority(st.pendingAttack)) return
    st.pendingAttack = key
  }

  newInputState() {
    return { pendingAttack: null, rushLife: 0, bufferedAttack: null, bufferedDash: null }
  }

  /** 重置：頓幀、停頓、吸附、凍結、輸入預約、連段（人物狀態由呼叫端重置） */
  reset() {
    this.hitstop = 0
    this.rushFreeze = null
    this.isRushFrozen = false
    this.freeze = null
    this.lock = null
    this.wallSplats = [] // 動力衝擊被防禦、擊退中：碰到牆就受擊倒地（_checkWallSplats）
    this._endDgLock()
    this.input = { p1: this.newInputState(), p2: this.newInputState() }
    this.wasDown = { p1: false, p2: false }
    Object.keys(this.combos).forEach(slot => {
      this.combos[slot] = 0
      this.comboStats[slot] = this._newComboStat()
      this.comboHp[slot] = null
      this.hooks.onCombo?.(slot, 0)
    })
  }

  _newComboStat() {
    return { scale: 1, damage: 0, last: 0, lastBase: 0 } // last = 上一擊實際傷害（補正後）、lastBase = 上一擊補正前的基礎傷害
  }

  /** 血量與量條回到初始值（重新開始、換人物時由 main.js 呼叫） */
  resetGauges() {
    Object.values(this.gauges).forEach(gauge => gauge.reset())
    Object.keys(this.comboHp).forEach(slot => { this.comboHp[slot] = null })
  }

  /** 對手放絕招（自由模式）的凍結期間 */
  isFrozenOther(fighter) {
    return !!this.freeze && this.freeze.fighter !== fighter
  }

  /**
   * 推進 1 幀
   * @param {{ p1?: object, p2?: object }} raws 這一幀的原始輸入（{ move, dash, jump, guard, standGuard, attack?, rush? }；attack / rush 是 AI 按的）
   * @param {string[]} active 由格鬥邏輯控制的人（自由模式自由跑動中的人不推進，但照常會被打、被推）
   * 推進完由呼叫端記錄畫面補間的這一幀（captureFrame）
   */
  step(raws, active = ['p1', 'p2']) {
    // AI 按的出招 / 衝刺取消鍵先記住：頓幀、絕招凍結時這一幀會提早結束，不記的話會被丟掉（AI 連段就是在命中頓幀中按下一招）
    active.forEach(slot => this._keepRaw(slot, raws[slot]))

    // 頓幀：雙方動畫、移動與幀數表都暫停
    if (this.hitstop > 0) {
      this.hitstop--
      this._updateRushFreeze()
      return
    }
    this.rushFreeze = null

    // 自由模式的絕招凍結：只有放招的人推進
    if (this.freeze) {
      this.stepFrozen(this.freeze.fighter)
      if (--this.freeze.frames <= 0) this.freeze = null
      return
    }

    const f = this.fighters
    const inputs = {}
    active.forEach(slot => { inputs[slot] = this._getInput(slot, raws[slot] || {}) })
    // SG 不足（招式的 sgCost）：SA 鍵無效
    active.forEach(slot => {
      const move = f[slot].moves[inputs[slot].attack]
      if (move?.isSuper && !this.gauges[slot].canSuper(move.sgCost)) inputs[slot].attack = null
      // 動力衝擊：DG 不夠（dgCost）、人在空中（groundOnly）不能出
      if (move?.dgCost > this.gauges[slot].usableDg || (move?.groundOnly && f[slot].isAirborne)) inputs[slot].attack = null
    })

    // 衝刺取消：按下的瞬間（或預約後碰到對手時）發光並頓幀，頓幀結束的下一幀才開始衝刺
    if (!this.isRushFrozen) {
      const slot = active.find(k => (inputs[k].rush || f[k].rushQueued) && f[k].canRush)
      if (slot) {
        const fighter = f[slot]
        fighter.startGlow()
        this.sound?.playSynth('rush') // 發動音效（engine/audio/sound.js SYNTHS.rush）：停頓的第 1 幀就播
        fighter.isRushSounded = true // 停頓結束、真的開始衝刺時不再播一次
        this.hitstop = fighter.rush.freezeFrames
        this.rushFreeze = { fighter, frame: 0 }
        this._keepInputs(inputs) // 同一幀按的招式留到停頓結束再交給 Fighter 記住
        this.input[slot].rushLife = 1 // 頓幀結束後的下一幀交給 Fighter 開始衝刺
        this.isRushFrozen = true
        return
      }
    }
    this.isRushFrozen = false

    // 絕招：格鬥模式進入演出（main.js），自由模式直接播、對手凍結
    for (const slot of active) {
      const fighter = f[slot]
      const start = this._getSuperStart(fighter, inputs[slot])
      if (!start) continue
      const otherSlot = slot === 'p1' ? 'p2' : 'p1'
      fighter.rushAttack = null
      this.input[slot].bufferedAttack = null
      fighter.startedMove = false
      this.space.faceForSuper(fighter, f[otherSlot], start.key, start.isFromNeutral)
      this._keepInputs({ [otherSlot]: inputs[otherSlot] })
      this._startSuper(fighter, start.key)
      return
    }

    Object.values(this.gauges).forEach(gauge => gauge.tick())

    this.prevPos = new Map(Object.values(f).map(fighter => [fighter, fighter.model.position.clone()]))
    active.forEach(slot => {
      const fighter = f[slot]
      if (this.hooks.isWaiting?.(fighter)) return // 絕招等鏡頭拉遠：停在第 1 幀
      const isBlocked = this.space.run(fighter, () => fighter.update(inputs[slot]))
      // 被擊飛撞到場景物體（自由模式）：反彈（招式有 launch.wallBounce 時）
      if (isBlocked && fighter.isLaunched) this.space.run(fighter, () => fighter.bounceFly(), false)
    })
    active.forEach(slot => {
      const fighter = f[slot]
      const st = this.input[slot]
      // 衝刺取消開始（打中後、前 + 0、空中）：扣 rushBars 格 DG（gauge.js）
      if (fighter.startedRush) {
        // 發動音效：沒有經過停頓的衝刺取消（自由狀態「前 + 0」、空中「前 + 0」）在這裡播
        if (!fighter.isRushSounded) this.sound?.playSynth('rush')
        fighter.isRushSounded = false
        if (this.gauges[slot].useRush()) this.sound?.playSynth('emptyRush') // DG 不夠、改扣白血：低沉的提示音
        this.gauges[slot].pauseDgRegen(this.gauges[slot].rushDgDelay) // 衝刺取消開始起 rushDgDelay 幀不回復 DG
        const stat = this.comboStats[slot]
        stat.scale = Math.max(this.gaugeRules.minScaling, stat.scale * this.gaugeRules.rushScaling) // 衝刺取消補正
        fighter.startedRush = false
      }
      if (fighter.usedRush) {
        st.rushLife = 0
        fighter.usedRush = false
      }
      // 出招消耗 DG（dgCost）
      const dgCost = fighter.startedMove && fighter.getCurrentMove()?.dgCost
      if (dgCost) {
        this.gauges[slot].useDg(dgCost) // 虛格中扣虛格 DG
        this.gauges[slot].pauseDgRegen(this.gauges[slot].costDgDelay)
      }
      // 收招預約：開始出招就用掉；已經能動卻沒出招（例如在空中）就丟掉
      if (fighter.startedMove || fighter.canAct) st.bufferedAttack = null
      fighter.startedMove = false
    })

    const list = Object.values(f)
    this._updateDashThrough()
    this._checkGrabs()
    this._updateLock()
    this.space.resolvePush(list, { prevPos: this.prevPos, isGrabbing: !!this.lock?.isGrab }) // 抓技吸附中不推擠（抓的距離可能比推擠距離近）
    this.space.checkWallBounce(list)
    this._checkWallSplats()

    // 轉身以雙方身體受擊框為準：先算判定框，有人轉身再重算一次
    this._updateBoxes()
    if (this.space.faceOpponents(f.p1, f.p2)) this._updateBoxes()
    this._checkClash()
    this._checkHits()
    this._updateDgLock()
    this._checkKO()
    this._checkGetUp()
    this.frameMeter?.record([f.p1.getFrameType(), f.p2.getFrameType()])

    this._playStepSounds(active.map(slot => f[slot]))
    // 倒地音效：被打飛後第 knockdownSoundFrame 幀（launch.slow 放慢時跟著往後）
    list.forEach(fighter => {
      if (fighter.isCrumpling && fighter.stateFrame === fighter.crumple.delay + (fighter.crumple.soundFrame ?? 70)) this.sound.play('knockdown') // 受擊倒地
      if (fighter.isLaunched && fighter.stateFrame === Math.round(this.knockdownSoundFrame * fighter.flySlow)) this.sound.play('knockdown')
    })
  }

  /**
   * 絕招凍結期間推進放招的人 1 幀：只跑招式本身（動畫、前進、音效），對手不動、不做命中 / 抓取判定
   * 格鬥模式由演出（main.js _updateCinematic）呼叫；幀數表記成 frozen
   */
  stepFrozen(fighter) {
    const other = this._getOpponent(fighter)
    const prev = fighter.model.position.clone()
    fighter.isFrozenStep = true // advance.afterFreeze 的招式凍結期間不移動
    this.space.run(fighter, () => fighter.update({ move: 0, attack: null, jump: false, guard: false, dash: 0 }))
    fighter.isFrozenStep = false
    this.space.stopAtOpponent(fighter, other, prev)
    this._updateBoxes()
    this.frameMeter?.record([this.fighters.p1, this.fighters.p2].map(f => (f === fighter ? 'frozen' : f.getFrameType())))
    this._playStepSounds([fighter])
    fighter.captureFrame()
  }

  /** 播放招式在第 frame 幀的音效；音效歸到出招的人那一組，招式被中斷時可以只停他的 */
  playMoveSounds(move, frame, fighter) {
    move.sounds?.forEach(s => {
      if ((s.frame ?? 1) === frame) this.sound.play(s.name, s.delay, fighter)
    })
  }

  /**
   * lock.juggle 的高度：跟著對手飛走動畫的幀數走
   * 每一下（第 1 下從動畫第 0 幀、之後從 animRestart 幀）從當下高度出發：到 maxFrame 升到 maxHeight → 到 minFrame 落到 minHeight → 停住
   * 起點已經過了 maxFrame 時只往下落
   */
  getJuggleHeight(lock) {
    const t = lock.target
    const { maxFrame, maxHeight, minFrame, minHeight } = lock.lift
    // 新的一下：記住這一下的起點（動畫幀、高度）
    if (lock.juggleHits !== t.juggleHits) {
      lock.juggleHits = t.juggleHits
      lock.seg = { from: t.juggleStartFrame, fromY: t.y }
    }
    const { from, fromY } = lock.seg
    const a = t.juggleAnimFrame
    const easeOut = r => 1 - (1 - r) ** 2 // 上升：越接近頂點越慢
    const easeIn = r => r ** 2 // 下降：越落越快
    const clamp01 = r => Math.min(1, Math.max(0, r))

    const isRising = from < maxFrame
    if (isRising && a <= maxFrame) return fromY + (maxHeight - fromY) * easeOut(clamp01((a - from) / (maxFrame - from)))
    const peakY = isRising ? maxHeight : fromY
    const fallFrom = Math.max(maxFrame, from)
    if (a >= minFrame || fallFrom >= minFrame) return minHeight
    return peakY + (minHeight - peakY) * easeIn(clamp01((a - fallFrom) / (minFrame - fallFrom)))
  }

  // internal

  _getOpponent(fighter) {
    return fighter === this.fighters.p1 ? this.fighters.p2 : this.fighters.p1
  }

  _getSlot(fighter) {
    return fighter === this.fighters.p1 ? 'p1' : 'p2'
  }

  _updateBoxes() {
    Object.values(this.fighters).forEach(f => {
      f.model.updateMatrixWorld(true)
      f.updateBoxes()
    })
  }

  /** 原始輸入裡按一下的鍵（AI 的出招、衝刺取消）存進輸入狀態，等真的推進時由 _getInput 取用 */
  _keepRaw(slot, raw) {
    const st = this.input[slot]
    if (raw?.attack) this.pressAttack(slot, raw.attack)
    if (raw?.rush) st.rushLife = this.rushInputFrames
  }

  /**
   * 一個玩家這一幀的輸入（格式見 Fighter.update）
   * AI 按的招式 / 衝刺取消鍵、鍵盤按的（main.js 寫進 this.input）都經過同一套預約 / 記憶流程
   */
  _getInput(slot, raw) {
    const fighter = this.fighters[slot]
    const st = this.input[slot]
    const attack = this._bufferAttack(fighter, st.pendingAttack, st)
    const rush = st.rushLife > 0
    if (st.rushLife > 0) st.rushLife--
    st.pendingAttack = null
    // 這一幀要出招就不送預約的衝刺（出招優先）
    const bufferedDash = this._bufferDash(fighter, raw.dash || 0, st)
    return { move: raw.move || 0, attack, dash: attack ? raw.dash || 0 : bufferedDash, rush, jump: !!raw.jump, guard: !!raw.guard, standGuard: !!raw.standGuard }
  }

  /**
   * 輸入預約：動作結束前 bufferFrames 幀內按的招式先記住，能動的第一幀才送出
   * 衝刺取消中、連打等本來就能接受輸入的時機照常送出，交給 Fighter 判斷
   */
  _bufferAttack(fighter, pressed, st) {
    // 連打預約的絕招（保險：正常會在 step 的最後一幀就接上）
    if (fighter.queuedAttack) {
      if (!fighter.canAct) return pressed
      const key = fighter.queuedAttack
      fighter.queuedAttack = null
      return pressed || key
    }
    // 預約的絕招 / 動力衝擊優先：之後按的優先順序較低的招式不會蓋掉它
    const isKept = !!pressed && fighter.getPriority(pressed) < fighter.getPriority(st.bufferedAttack?.key)
    if (pressed && !isKept) {
      const left = fighter.framesUntilFree
      if (left > 1 && left <= this._getBufferFrames(fighter)) st.bufferedAttack = { key: pressed, life: left + 2 } // 多留一點，出招第 1 幀定格時不會提早失效
    }
    // 動作的最後一幀就送出：Fighter 這一幀結束動作後馬上出招，幀數表不會多一格空白；真的開始出招才清
    if ((!pressed || isKept) && st.bufferedAttack && fighter.framesUntilFree <= 1) return st.bufferedAttack.key
    if (st.bufferedAttack && --st.bufferedAttack.life <= 0) st.bufferedAttack = null
    return pressed
  }

  /** 預約時段長度：前前 / 後後用 dashBufferFrames，其他動作用 bufferFrames */
  _getBufferFrames(fighter) {
    return fighter.state === 'dash' && !fighter.isRush ? this.dashBufferFrames : this.bufferFrames
  }

  /**
   * 衝刺（連按兩下）的預約：前前 / 後後的最後 dashBufferFrames 幀內連按，記住方向，衝刺最後一幀送出（接著再衝一次）
   * @returns {number} 這一幀要送給 Fighter 的衝刺方向
   */
  _bufferDash(fighter, dash, st) {
    const left = fighter.framesUntilFree
    if (dash && fighter.state === 'dash' && !fighter.isRush && left > 1 && left <= this.dashBufferFrames) {
      st.bufferedDash = { dir: dash, life: left + 2 }
      return 0
    }
    if (!dash && st.bufferedDash && left <= 1) {
      const dir = st.bufferedDash.dir
      st.bufferedDash = null
      return dir
    }
    if (st.bufferedDash && --st.bufferedDash.life <= 0) st.bufferedDash = null
    return dash
  }

  /** 提早結束這一幀（衝刺取消停頓、絕招開始）時，已經讀走的出招鍵放回去，下一次讀輸入時還在 */
  _keepInputs(inputs) {
    Object.entries(inputs).forEach(([slot, input]) => {
      const st = this.input[slot]
      if (input?.attack && !st.pendingAttack) st.pendingAttack = input.attack
    })
  }

  /**
   * 這一幀要開始的絕招：能動時、衝刺取消中、或動作的最後一幀（預約的絕招從上一個動作的結尾直接接上）
   * 普通拳碰到對手（打中或被防禦）後、取消時段內按絕招：直接中斷出絕招；揮空不能取消，要等這招收完
   * @returns {{ key: string, isFromNeutral: boolean } | null}
   */
  _getSuperStart(f, input) {
    const chainSuper = f.chainKey && f.moves[f.chainKey]?.isSuper && f.connected && f.state === 'attack' && f.framesUntilFree <= 1 ? f.chainKey : null
    const rushSuper = f.isRushReady && f.moves[f.rushAttack]?.isSuper ? f.rushAttack : null
    // 攻擊判定 ~ 碰到對手後收招開始的前 cancelLate 幀：立刻取消接出；揮空（還沒打中或被防禦）不能取消，前搖先按的會等到碰到對手才出
    const isSuperCancel = f.isInCancelWindow && f.connected
    const cancelSuper = isSuperCancel && f.moves[f.cancelKey]?.isSuper ? f.cancelKey : null // 前搖時先按的，攻擊判定到了
    const key = chainSuper || (f.moves[input.attack]?.isSuper ? input.attack : null) || rushSuper || cancelSuper
    if (!key || !(chainSuper || isSuperCancel || f.canAct || f.isRushReady || (f.framesUntilFree <= 1 && !f.isRush))) return null
    // 從自由狀態或動作結尾出的絕招先轉向對手；連打接上、普通拳中斷、衝刺取消不轉身
    const isFromNeutral = !chainSuper && !isSuperCancel && !f.isRushReady && (f.canAct || f.framesUntilFree <= 1)
    return { key, isFromNeutral }
  }

  /** 絕招開始：停在招式第 0 幀、第 1 幀音效；之後交給模式（演出 / 凍結對手） */
  _startSuper(fighter, key) {
    const move = fighter.moves[key]
    this.gauges[this._getSlot(fighter)].useSuper(move.sgCost)
    // SA 發動：前一招還沒滑完的地面擊退（對手往後滑、牆角時自己往後退）剩下的乘上 superKnockRate，SA 比較接得到（打飛中的飛走不影響）
    this._getOpponent(fighter).knockVelocity *= this.superKnockRate
    fighter.pushVelocity *= this.superKnockRate
    // SA 發動：前一招的地面擊退（對手往後滑、牆角時自己往後退）立刻停住，對手留在原地，SA 才接得到（打飛中的飛走不影響）
    this._getOpponent(fighter).knockVelocity = 0
    fighter.pushVelocity = 0
    this.space.run(fighter, () => fighter.startMove(key), false)
    this.playMoveSounds(move, 1, fighter) // 第 1 幀音效：按下絕招的瞬間
    // cutSounds：記住這招，被中斷時停掉它的音效（見 _checkSoundCut）
    fighter.soundMove = move.cutSounds ? { key, frame: 0, left: Infinity } : null
    this._updateBoxes()
    const frames = this.hooks.onSuperStart?.(fighter, key) ?? 0
    this.freeze = frames > 0 ? { fighter, frames } : null
  }

  /** 衝刺取消的停頓：第 animStartFrame 幀起，衝刺的人先播衝刺動畫（其他一切仍停住） */
  _updateRushFreeze() {
    const rf = this.rushFreeze
    if (!rf) return
    rf.frame++
    const { fighter } = rf
    fighter.tickGlow() // 氣場「全亮幾幀」從發動算起，停頓期間也要走
    if (rf.frame === fighter.rush.animStartFrame) fighter.startRushAnim()
    if (rf.frame >= fighter.rush.animStartFrame) fighter.mixer.update(1 / 60)
  }

  /**
   * 吸附：lock 招式命中後，對手固定在攻擊方正前方 offset 公尺，直到被打飛或招式結束
   * 防禦住的不吸附（在 _checkHits 判斷）
   */
  _updateLock() {
    const lock = this.lock
    if (!lock) return
    const { attacker, target } = lock
    if (attacker.state !== 'attack' || target.state !== 'hit') {
      this.space.run(target, () => {
        target.release() // 被抓住的對手：招式結束沒被打飛就放開
        // lock.juggle：飛走動畫恢復正常播放；沒打飛就結束時從空中直接落下
        if (lock.lift) target.setJuggle(null)
        if (lock.lift && target.y > 0 && !target.isAirborne) {
          target.isAirborne = true
          target.vy = 0
        }
      }, false)
      this.lock = null
      return
    }
    const fwd = this.space.forward(attacker)
    const pos = target.model.position
    const a = attacker.model.position
    pos.x = a.x + fwd.x * lock.offset
    pos.z = a.z + fwd.z * lock.offset
    if (lock.lift) target.y = this.getJuggleHeight(lock)
  }

  /**
   * 抓取：招式有 grab 時，第 from ~ to 幀對手在地面、在正前方 range 公尺內就吸過來（無視防禦）
   * 之後對手跟著攻擊方移動、維持受擊硬直；攻擊判定照判定球判斷，打中擊飛，沒打中就到招式結束才放開
   */
  _checkGrabs() {
    if (this.lock) return
    this._pairs().forEach(([attacker, target]) => {
      const grab = attacker.getCurrentMove()?.grab
      if (!grab || this.lock) return
      const frame = attacker.moveFrame
      if (frame < grab.from || frame > grab.to) return
      // 跳躍中（包含起跳前還在地上的那幾幀）抓不到
      if (attacker.isAirborne || target.isJumping || target.isLaunched || target.isInvincible) return
      const toTarget = target.model.position.clone().sub(attacker.model.position).setY(0)
      if (toTarget.length() > grab.range || toTarget.dot(this.space.forward(attacker)) <= 0) return

      this.space.prepareTarget(target, attacker)
      this.space.run(target, () => target.grab(grab.stunFrame), false)
      this.lock = { attacker, target, offset: grab.distance, isGrab: true }
      attacker.hasGrabbed = true // missCut（judge: 'grab'）：抓到了就不跳過
      this.hooks.onGrab?.(attacker, target)
      // 絕招的抓取也算命中：鎖住對手 DG 回復到最後 1 下（削 DG 照每一下打中時算）
      if (attacker.getCurrentMove()?.isSuper) this._startDgLock(attacker, target)
    })
  }

  /**
   * 穿越（dashThrough）：每次穿越的第 1 幀決定終點（對手身後 gap 公尺、不出場地），之後每幀平均移動過去
   * 最後一次：lastNoPass 停在對手面前、lastDistance 往前衝固定距離
   */
  _updateDashThrough() {
    this._pairs().forEach(([f, other]) => {
      const d = f.getCurrentMove()?.dashThrough
      if (!d || !f.isDashing) return
      const pos = f.model.position
      if (!f.passPlan) {
        this.space.aimAt(f, other)
        const fwd = this.space.forward(f)
        let end
        if (f.isLastPassStop) end = other.model.position.clone().addScaledVector(fwd, -this.space.getPushGap(f, other))
        else if (f.isLastPass && d.lastDistance) end = pos.clone().addScaledVector(fwd, d.lastDistance)
        else end = other.model.position.clone().addScaledVector(fwd, d.gap)
        end.y = pos.y
        this.space.clampPassEnd(f, end)
        f.passPlan = { start: pos.clone(), end }
      }
      const t = Math.min(1, (f.moveFrame - d.from + 1) / (d.to - d.from + 1))
      const next = f.passPlan.start.clone().lerp(f.passPlan.end, t)
      this.space.moveBy(f, next.sub(pos).setY(0))
    })
  }

  /**
   * 這一下用的招式數據（有改的話回傳副本，不改招式表）：
   * - onTarget：照對手現在的狀態（防禦 block / 出招中 attack / 其他 stand）覆蓋
   * - 衝刺取消後出的招式：受擊 / 防禦硬直加 rush.stunBonus 幀
   */
  _getHitMove(attacker, target) {
    let move = attacker.getCurrentMove()
    if (move?.onTarget) {
      const kind = target.canBlock ? 'block' : target.state === 'attack' ? 'attack' : 'stand'
      move = { ...move, ...move.onTarget[kind] }
    }
    const bonus = attacker.isRushAttack ? attacker.rush.stunBonus || 0 : 0
    if (!move || !bonus) return move
    return { ...move, hitStun: move.hitStun + bonus, blockStun: (move.blockStun ?? target.blockStun) + bonus }
  }

  /**
   * 相殺：雙方的攻擊判定（紅色判定）互相碰到 → 兩招這一段都作廢（registerHit，之後這一段不會再打中），
   * 雙方都吃對方這一招的防禦硬直與擊退（見 clashRules），不扣血、不動量條；頓幀 × hitstopRate、雙方一起震一下
   * 絕招、抓技、霸體、無敵、吸附 / 抓取中都不算（照原本的命中規則）
   */
  _checkClash() {
    const { p1, p2 } = this.fighters
    const rules = this.clashRules
    if (!rules.enabled || !p1 || !p2 || this.lock) return
    const pair = [p1, p2]
    const moves = pair.map(f => f.getCurrentMove())
    if (moves.some(m => !m || m.isSuper || m.grab)) return
    if (pair.some(f => f.hasArmor || f.isInvincible || f.isDying)) return
    const point = p1.getHitClashPoint(p2)
    if (!point) return

    // 先記下雙方這一下的數據（被彈開後狀態就變了）
    const hitMoves = [this._getHitMove(p1, p2), this._getHitMove(p2, p1)]
    pair.forEach(f => f.registerHit())
    pair.forEach((f, i) => {
      const other = pair[1 - i]
      const move = hitMoves[1 - i] // 被對方這一招彈開
      const recoil = {
        blockStun: Math.round((move.blockStun ?? f.blockStun) * rules.stunRate),
        knockback: (move.knockback || f.blockPush) * rules.knockRate,
      }
      this.space.prepareTarget(f, other)
      this.space.run(f, () => f.takeBlock(this.space.localX(f, other), recoil), false)
    })
    this.hitEffect.spawn(point, { type: 'heavy', dir: Math.sign(this.space.forward(p1).x) || 1 })
    this.sound.play('block')
    const hitstop = Math.max(...hitMoves.map(m => m.hitstop ?? this.hitstopFrames))
    this.hitstop = Math.round(hitstop * rules.hitstopRate)
    this.hooks.onHit?.(p1, p2, { move: hitMoves[0], isLaunch: false, isBlock: true, isClash: true, hitstop: this.hitstop })
  }

  /**
   * 攻擊方的攻擊判定碰到對手受擊框就算命中；每段只算一下，launch 招式最後一段把對手打飛
   * 吸附中（lock 招式命中後）：之後每一段進入判定幀就必定命中，不看判定框
   * 抓取中（grab）：仍照判定球判斷，打中才擊飛；沒打中就抓到招式結束才放開
   */
  _checkHits() {
    this._pairs().forEach(([attacker, target]) => {
      const isLocked = this.lock?.attacker === attacker && this.lock.target === target && !this.lock.isGrab
      if (target.isDying) return // 死亡動畫中無敵（吸附中也打不到）
      if (!(isLocked ? attacker.isHitActive() : attacker.checkHit(target))) return

      const move = this._getHitMove(attacker, target)
      const stopRate = target.getCurrentMove()?.hitstopTaken ?? 1 // 對手出動力衝擊中：頓幀變長（受擊後狀態就變了，先記下來）
      const isDiCounter = attacker.currentMove === 'DI' && target.getCurrentMove() && target.currentMove === 'DI' // 反 DI：傷害加倍（見 diCounterRate）
      // 打擊特效：命中點、往被打的方向噴
      const hitPoint = attacker.getHitPoint(target)
      const fwd = this.space.forward(attacker)
      const hitDir = Math.sign(fwd.x) || 1

      // 防禦：不扣血、不吸附、不打飛、不算連段，只有防禦硬直
      if (target.canBlock) {
        this.hitEffect.spawn(hitPoint, { type: 'block', dir: hitDir })
        attacker.registerHit()
        this.space.prepareTarget(target, attacker)
        this.space.run(target, () => target.takeBlock(this.space.localX(target, attacker), move), false)
        this.sound.play('block')
        this.space.cornerPush(attacker, target)
        this._applyGauges(attacker, target, true)
        // wallSplat（動力衝擊）：擊退途中碰到牆就改成受擊倒地（見 _checkWallSplats）
        if (move.wallSplat) this.wallSplats.push({ attacker, target, base: { ...attacker.getCurrentMove(), key: attacker.currentMove }, kind: move.wallSplat })
        this.hitstop = move.hitstop ?? this.hitstopFrames
        this.hooks.onHit?.(attacker, target, { move, isLaunch: false, isBlock: true, hitstop: this.hitstop })
        return
      }

      // 霸體（動力衝擊前搖）：擋下非絕招的攻擊，照常出招
      if (target.hasArmor && !move.isSuper) {
        this._absorbHit(attacker, target, move, hitPoint, hitDir, stopRate)
        return
      }

      const isCombo = target.state === 'hit' || target.isLaunched // 對手還在硬直中（含被打飛的飛走中）被打到 = 連段
      if (!isCombo) {
        this.comboStats[this._getSlot(attacker)] = this._newComboStat() // 新的連段：補正與總傷害重算
        this._startComboHp(target)
      }
      const isLaunch = attacker.registerHit(move)
      // 吸附招式（lock）的第 1 下：不管對手在空中、飛走中，一律強制站立受擊，才能吸住打完整招
      const isForceStand = !!move.lock && !isLaunch && !this.lock
      const isAirHit = !isForceStand && target.isAirborne && !isLaunch && !target.isLaunched // 空中被普通攻擊打中：播飛走動畫、距離 = 擊退距離，被打的人在空中停一下
      // 絕招命中不頓幀，改成晃鏡頭
      const hitstop = move.isSuper ? 0 : Math.round((move.hitstop ?? this.hitstopFrames) * stopRate)
      // 招式可以指定特效（hitEffect）；hitEffectDelay = 頓幀結束後再過幾幀才亮（例如等慢動作開始，打擊感更強）
      const effectDelay = move.hitEffectDelay != null ? (hitstop + move.hitEffectDelay) / 60 : 0
      this.hitEffect.spawn(hitPoint, { type: move.hitEffect ?? (move.isSuper || move.heavyHitEffect ? 'heavy' : 'hit'), dir: hitDir, delay: effectDelay })
      this.space.prepareTarget(target, attacker)
      this.space.run(target, () => target.takeHit(this.space.localX(target, attacker), move, isLaunch, isForceStand), false)
      attacker.onHitConfirm() // 衝刺取消、收招縮短、下一拳鏡像：防禦住的不算
      if (isAirHit) target.hangInAir(this.airHitHangFrames) // 停在空中 airHitHangFrames 幀（往上的速度也歸 0），之後正常下墜
      this._applyGauges(attacker, target, false, isDiCounter ? this.gaugeRules.diCounterRate : 1)
      if (!isLaunch) this.space.cornerPush(attacker, target, move) // 對手背貼牆退不了：攻擊方往後退（含飛走中被追打）
      this.sound.play(move.isSuper ? 'superHit' : 'hit') // 受擊確認：受擊硬直第一幀
      this.hitstop = hitstop
      this.hooks.onHit?.(attacker, target, { move, isLaunch, isBlock: false, hitstop: this.hitstop })

      if (move.lock && !isLaunch && !this.lock) {
        const gap = this.space.getPushGap(attacker, target)
        this.lock = { attacker, target, offset: Math.max(gap, move.lock.distance ?? gap), lift: null, juggleHits: -1 } // 吸附到攻擊方正前方
      }

      // lock.juggle：吸附中打到第 fromHit 段（1 起算）時開始浮空挨打
      const juggle = attacker.getCurrentMove()?.lock?.juggle
      const lock = this.lock
      if (juggle && !isLaunch && lock?.attacker === attacker && lock.target === target && !lock.lift && attacker.hitWindow + 1 >= (juggle.fromHit ?? 1)) {
        lock.lift = juggle
        this.space.run(target, () => target.setJuggle({ hold: juggle.animHold ?? 14, restart: juggle.animRestart ?? 8 }), false)
      }

      const slot = this._getSlot(attacker)
      this.combos[slot] = isCombo ? this.combos[slot] + 1 : 1
      this.hooks.onCombo?.(slot, this.combos[slot])
    })

    // 對手恢復自由、或倒地變成無敵（起身 / 死亡動畫，追打不到了）= 連段結束（連段中扣的血也不再畫紅色）
    Object.keys(this.combos).forEach(slot => {
      const opponent = this._getOpponent(this.fighters[slot])
      if (this.combos[slot] && (opponent.canAct || opponent.getFrameType() === 'down')) {
        this.combos[slot] = 0
        this.comboHp[this._getSlot(opponent)] = null
        this.hooks.onCombo?.(slot, 0)
      }
    })
  }

  /** 新的連段打到 target：記下開始前的血量（HUD 的連段傷害紅色從這裡算起） */
  _startComboHp(target) {
    const slot = this._getSlot(target)
    this.comboHp[slot] = this.gauges[slot].hp
  }

  /**
   * 撞牆受擊（招式的 wallSplat，例如動力衝擊）：被防禦後照常擊退，擊退途中對手碰到背後的牆（場地邊界 / 場景物體）→ 改成受擊
   * 受擊的樣子照 onTarget[wallSplat]（動力衝擊 = 'attack'：跟打中出招中的對手一樣，受擊動作播完倒地）；wallSplat = true 就照被防禦的數據
   * 這時才扣血：只變成虛血，量同霸體擋下這招（_absorbHit）；量條已經在被防禦時算過；算連段的第 1 下，之後追打照連段算
   * 防禦硬直結束、或擊退停了還沒碰到牆 = 沒事
   */
  _checkWallSplats() {
    this.wallSplats = this.wallSplats.filter(splat => {
      const { attacker, target } = splat
      if (target.state !== 'block') return false
      if (this.space.wallRoom(attacker, target, 0.05) < 0.02) {
        this._wallSplat(splat)
        return false
      }
      return !!target.knockVelocity
    })
  }

  _wallSplat({ attacker, target, base, kind }) {
    const move = { ...base, ...base.onTarget?.[typeof kind === 'string' ? kind : 'block'] }
    const slot = this._getSlot(attacker)
    this.comboStats[slot] = this._newComboStat()
    this._startComboHp(target)
    const hitstop = move.hitstop ?? this.hitstopFrames
    const effectDelay = move.hitEffectDelay != null ? (hitstop + move.hitEffectDelay) / 60 : 0
    const hitPoint = target.model.position.clone()
    hitPoint.y += target.characterHeight * 0.6
    const hitDir = Math.sign(this.space.forward(attacker).x) || 1
    this.hitEffect.spawn(hitPoint, { type: move.hitEffect ?? 'heavy', dir: hitDir, delay: effectDelay })
    this.space.prepareTarget(target, attacker)
    this.space.run(target, () => target.takeHit(this.space.localX(target, attacker), move, false, false), false)
    attacker.onHitConfirm()
    const damage = this.gaugeRules.damage[move.damageAs ?? base.key ?? attacker.currentMove] ?? 0
    this.gauges[this._getSlot(target)].absorbHit(Math.round(damage * (attacker.damageRate ?? 1)))
    this.space.cornerPush(attacker, target, move)
    this.sound.play('hit')
    this.hitstop = hitstop
    this.hooks.onHit?.(attacker, target, { move, isLaunch: false, isBlock: false, isWallSplat: true, hitstop: this.hitstop })
    this.combos[slot] = 1
    this.hooks.onCombo?.(slot, 1)
  }

  /**
   * 霸體擋下攻擊：被打的人照常出招，傷害變成虛血、次數 + 1；攻擊方算碰到對手（可以取消），不算打中
   * 雙方都是有 clash 的招式（動力衝擊對動力衝擊）：頓幀變長、劇烈搖晃（hooks.onHit 的 clash）
   */
  _absorbHit(attacker, target, move, hitPoint, hitDir, stopRate) {
    target.armorHits++
    attacker.registerHit()
    const damage = this.gaugeRules.damage[move.damageAs ?? attacker.currentMove] ?? 0
    this.gauges[this._getSlot(target)].absorbHit(Math.round(damage * (attacker.damageRate ?? 1)))
    const clash = target.getCurrentMove().clash ? move.clash ?? null : null
    this.hitEffect.spawn(hitPoint, { type: clash ? 'heavy' : 'block', dir: hitDir })
    this.sound.play(clash ? 'superHit' : 'block')
    this.hitstop = Math.round((move.hitstop ?? this.hitstopFrames) * (clash?.hitstopRate ?? stopRate))
    this.hooks.onHit?.(attacker, target, { move, isLaunch: false, isBlock: true, isAbsorb: true, clash, hitstop: this.hitstop })
  }

  /**
   * 命中 / 被防禦時的血量與量條變化（gaugeRules）
   * 普通拳擊中扣 damage[招式] 血（招式有 damageAs 就照那一招：空中重攻擊、TC 跟著重攻擊）；DG / SG 照 hit / block 增減
   * 不在 damage 表裡的招式不影響血量與量條；SA 只有擊中時扣血（見 _getSuperHitDamage）；被擊中一律先結算虛血
   * 擊中的傷害乘上連段補正（comboStats.scale），打完再乘上這招的 scaling
   * @param {number} damageRate 這一下的額外傷害倍率（反 DI = diCounterRate）
   */
  _applyGauges(attacker, target, isBlock, damageRate = 1) {
    const self = this.gauges[this._getSlot(attacker)]
    const opp = this.gauges[this._getSlot(target)]
    const stat = this.comboStats[this._getSlot(attacker)]
    const key = attacker.currentMove
    const rules = this.gaugeRules
    const hitFor = (damage, scaling = 1, minScale = 0) => {
      // damageRate：攻擊方的傷害倍率（Fighter 沒設定 = 1）
      const base = damage * damageRate * (attacker.damageRate ?? 1) // 補正前（反 DI、角色傷害倍率算在基礎裡）
      const dealt = Math.round(base * Math.max(minScale, stat.scale))
      opp.takeHit(dealt)
      stat.last = dealt
      stat.lastBase = Math.round(base)
      stat.damage += dealt
      stat.scale = Math.max(rules.minScaling, stat.scale * scaling)
    }
    // SA 跟普通招式分開算：每一擊最少吃招式的 minScaling 補正，打完補正維持原樣（不往下乘、也不被拉高）
    const move = attacker.moves[key]
    if (!isBlock) {
      if (move?.isSuper) {
        hitFor(this._getSuperHitDamage(move, attacker), 1, move.minScaling ?? rules.superMinScaling)
      } else {
        const baseKey = move?.damageAs ?? key
        const damage = rules.damage[baseKey]
        if (damage !== undefined) hitFor(damage, rules.scaling[baseKey] ?? 1)
      }
    }
    // 量條增減：招式自己的 gauge.hit / gauge.block（fighter.js moves），沒填 = 不變
    const g = move?.gauge?.[isBlock ? 'block' : 'hit']
    if (g) {
      self.addDg(g.dg ?? 0)
      opp.addDg(g.oppDg ?? 0)
      self.addSg(g.sg ?? 0)
      opp.addSg(g.oppSg ?? 0)
    }
    // 防禦成功：防禦方的 DG 停止回復 blockDgDelay 幀
    // 虛格中防禦：虛格 DG 照常回復（只有 SA 會讓虛格 DG 停，見 _superDgBreak）
    if (isBlock && !opp.isBurnout) opp.pauseDgRegen(opp.blockDgDelay)
    // SA 削 DG：不管打中或被防禦，每一下削掉總量的平均份（扣到 0 以下的部分照防禦溢出換成虛血）
    if (!move?.isSuper) return
    const isFirst = attacker.isFirstHit()
    const isLast = attacker.isLastHit()
    this._superDgBreak(attacker, target, move)
    // 第 1 下打中（不是被防禦）：到最後 1 下之前對手 DG 完全不回復（見 _updateDgLock）
    if (isFirst && !isBlock && !isLast) this._startDgLock(attacker, target)
    if (isLast) this._endDgLock(attacker)
  }

  /** SA 削 DG：招式的 dgBreak（沒寫照 superDgBreak[sgCost]）格平均分到每一下，削完 superDgDelay 幀不回復 */
  _superDgBreak(attacker, target, move) {
    const opp = this.gauges[this._getSlot(target)]
    const rules = this.gaugeRules
    const bars = move.dgBreak ?? rules.superDgBreak[move.sgCost ?? 1] ?? 0
    const count = attacker.getTotalHits()
    const amount = this._splitEven(bars * opp.barSize, Math.min(count - 1, attacker.getHitIndex()), count)
    if (!amount) return
    opp.addDg(-amount, opp.superOverdrawHpRate) // 削到透支：另扣 WL 的 superOverdrawHpRate 成血量（一般是 overdrawHpRate）
    // 虛格中（含這一下削進虛格；那時 dgEmptyDelay 較長會保留）：虛格 DG 停 burnoutSuperDgDelay 幀
    opp.pauseDgRegen(opp.isBurnout ? opp.burnoutSuperDgDelay : rules.superDgDelay)
  }

  /**
   * 總量 total 平均分成 count 份，第 index 份（0 起算）= 累計到這份 − 累計到上一份（都四捨五入）
   * 所以每份的零頭不會累積，分到最後一份剛好是 total
   */
  _splitEven(total, index, count) {
    return Math.round(total * (index + 1) / count) - Math.round(total * index / count)
  }

  /** 絕招第 1 下打中 / 抓到：對手 DG 鎖住不回復，直到這招最後 1 下（或這招結束） */
  _startDgLock(attacker, target) {
    this.dgLock = { attacker, target, move: attacker.currentMove }
    this.gauges[this._getSlot(target)].dgLocked = true
  }

  _endDgLock(attacker) {
    if (!this.dgLock || (attacker && this.dgLock.attacker !== attacker)) return
    this.gauges[this._getSlot(this.dgLock.target)].dgLocked = false
    this.dgLock = null
  }

  /** 放招的人已經不在出這招（被打斷、招式結束、沒打到最後 1 下）：解除 DG 鎖 */
  _updateDgLock() {
    const lock = this.dgLock
    if (!lock) return
    if (lock.attacker.state !== 'attack' || lock.attacker.currentMove !== lock.move) this._endDgLock()
  }

  /**
   * 絕招這一下的傷害（整招的第幾下照 attacker.getHitIndex，repeatOnHit 接著往後算）：
   * - hitDamages 有定義這一下 → 照定義
   * - 沒定義的 → 總傷害（superDamage，沒寫用 gaugeRules.superDamage）扣掉有定義的那幾下，剩下的平均分給沒定義的
   */
  _getSuperHitDamage(move, attacker) {
    const count = attacker.getTotalHits()
    const index = Math.min(count - 1, attacker.getHitIndex())
    const fixed = this._getFixedHitDamages(move, count)
    if (fixed[index] != null) return fixed[index]
    const total = move.superDamage ?? this.gaugeRules.superDamage
    const rest = Math.max(0, total - fixed.reduce((sum, d) => sum + (d ?? 0), 0))
    const free = fixed.filter(d => d == null).length
    const order = fixed.slice(0, index).filter(d => d == null).length // 這一下是沒定義的第幾下
    return this._splitEven(rest, order, free)
  }

  /**
   * 招式 hitDamages 換成每一下的固定傷害（沒定義 = null）
   * 可以寫陣列 [800, -1, 1200]（-1 = 沒定義）或物件 { 0: 800, last: 2000 }（last = 最後一下）
   */
  _getFixedHitDamages(move, count) {
    const list = Array(count).fill(null)
    Object.entries(move.hitDamages ?? {}).forEach(([key, damage]) => {
      const index = key === 'last' ? count - 1 : Number(key)
      if (damage >= 0 && index >= 0 && index < count) list[index] = damage
    })
    return list
  }

  /**
   * 血量 0、連段結束 → 死亡（startDeath）：
   * - 被打飛：飛走動畫照常播（飛走中還能被追打、繼續連段），播完倒地、原本要起身時接 flyDeath
   * - 受擊 / 防禦硬直結束、回到可行動：播站著死
   * - 還在受擊硬直中（連段中）就繼續挨打，等連段結束
   * 死亡動畫期間無敵；播完倒地後通知一次 hooks.onKO(slot)（main.js 的回合流程：You Win / 輸了的選單）
   */
  _checkKO() {
    Object.entries(this.fighters).forEach(([slot, fighter]) => {
      if (!fighter.isDying) this.koNotified[slot] = false
      if (this.gauges[slot].hp <= 0 && !fighter.isDying && (fighter.isFlyDone || fighter.canAct)) {
        fighter.startDeath()
        if (this.lock?.target === fighter) this.lock = null // 死了就放開吸附 / 抓取
        this.hooks.onDeath?.(slot)
      }
      if (fighter.isDeathDone && !this.koNotified[slot]) {
        this.koNotified[slot] = true
        this.hooks.onKO?.(slot)
      }
    })
  }

  /**
   * 被打倒後起身（倒地狀態結束）：血量 0 的人回滿血
   * 轉成死亡（down → dead）不算起身，血量維持 0（下一局開始時由 main.js 回滿）
   */
  _checkGetUp() {
    Object.entries(this.fighters).forEach(([slot, fighter]) => {
      const isDown = fighter.state === 'down'
      if (this.wasDown[slot] && !isDown && !fighter.isDying) this.gauges[slot].onGetUp()
      this.wasDown[slot] = isDown
    })
  }

  _pairs() {
    const { p1, p2 } = this.fighters
    return [[p1, p2], [p2, p1]]
  }

  /**
   * cutSounds 招式的音效中斷：招式還沒播完（上一幀還剩不只 1 幀）就變成別的狀態 / 別的招式 / 從頭開始 → 停掉這個人的招式音效
   * 正常播完（最後一幀接回站立）不停，讓音效自然收尾
   */
  _checkSoundCut(f) {
    const s = f.soundMove
    if (!s) return
    const isStill = f.state === 'attack' && f.currentMove === s.key && f.stateFrame >= s.frame
    if (isStill) {
      s.frame = f.stateFrame
      s.left = f.framesUntilFree
      return
    }
    if (s.left > 1) this.sound.stopGroup(f)
    f.soundMove = null
  }

  /** 招式音效：第 2 幀以後在這裡播（第 1 幀在出招時播，避免定格那幀重複） */
  _playStepSounds(fighters) {
    fighters.forEach(f => {
      // missCut：揮空後第 soundAfter + 1 幀，停掉這招還在播的音效（之後排定的音效照幀數播）
      if (f.missSoundCutNow) {
        f.missSoundCutNow = false
        this.sound.stopGroup(f)
        f.soundMove = null
      }
      this._checkSoundCut(f)
      const move = f.getCurrentMove()
      const frame = f.moveFrame
      if (move?.sounds && frame > 1 && f.soundFrame !== frame) {
        f.soundFrame = frame
        this.playMoveSounds(move, frame, f)
      }
      if (!move) f.soundFrame = 0
    })
  }
}

/**
 * LineSpace：格鬥模式的空間規則（位置只有 x）
 * - 場地邊界 ±halfWidth、兩人最遠距離 maxDistance；邊界牆 / 最遠距離反彈；角落推擠
 * - 每幀自動面向對手
 */
export class LineSpace {
  constructor(options) {
    const def = {
      getHalfWidth: () => 7.5, // 場地半寬（會隨 GUI、場景改變，用函式取）
      maxDistance: 5,
      overheadHeight: 1.4, // 高度差超過這個（公尺）就不推擠（越過頭頂）
      pushGap: null, // 兩人都在地上時，中心最近幾公尺；null = 兩人的 pushHalfWidth 加起來（空中照 airPushHalfWidth 算）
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
    this.noWall = undefined
  }

  // public

  run(fighter, fn) {
    fn()
    return false
  }

  forward(fighter) {
    return new THREE.Vector3(fighter.facingSign, 0, 0)
  }

  localX(fighter, other) {
    return other.x
  }

  /**
   * 被打 / 被抓 / 防禦：轉向攻擊方（例如對手揮空時跳過去從背後打，收招中的人原本不會轉身）
   * 穿越招式（dashThrough，例如閃身步）不轉：每一下的面向、反向打飛（launch.reverse）是照不轉身調的
   */
  prepareTarget(target, attacker) {
    if (attacker.getCurrentMove()?.dashThrough) return
    if (!target.faceTo(attacker, true)) return
    target.model.updateMatrixWorld(true)
    target.updateBoxes()
  }

  aimAt() {}

  moveBy(fighter, step) {
    fighter.x += step.x
  }

  clampPassEnd(fighter, end) {
    const limit = this.getHalfWidth() - fighter.pushHalfWidth
    end.x = THREE.MathUtils.clamp(end.x, -limit, limit)
  }

  faceForSuper(fighter, opponent, key, isFromNeutral) {
    if (isFromNeutral) fighter.faceTo(opponent, true)
  }

  faceOpponents(p1, p2) {
    const turned1 = p1.faceTo(p2)
    const turned2 = p2.faceTo(p1)
    return turned1 || turned2
  }

  /**
   * 凍結期間對手不能被推：放招的人往前移動（advance 等）碰到對手就停在對手面前，不推對手、也不穿過去
   * 越過頭頂（高度差大）或穿越中（dashThrough）照常通過；也不超出場地邊界
   */
  stopAtOpponent(fighter, opp, prevPos) {
    const isOverhead = Math.abs(fighter.y - opp.y) > this.overheadHeight
    if (!isOverhead && !fighter.isPassing) {
      const minGap = this._getPushHalfWidth(fighter) + this._getPushHalfWidth(opp)
      fighter.x = prevPos.x <= opp.x ? Math.min(fighter.x, opp.x - minGap) : Math.max(fighter.x, opp.x + minGap)
    }
    const limit = this.getHalfWidth() - fighter.pushHalfWidth
    fighter.x = Math.max(-limit, Math.min(limit, fighter.x))
  }

  /** 兩人在地上時中心最近的距離（推擠、吸附、穿越後停下的位置都用它） */
  getPushGap(a, b) {
    return this.pushGap ?? a.pushHalfWidth + b.pushHalfWidth
  }

  /** 兩人之間推擠用的半寬：空中用 airPushHalfWidth（比較窄），地上用 pushHalfWidth */
  _getPushHalfWidth(fighter) {
    return fighter.isAirborne ? fighter.airPushHalfWidth ?? fighter.pushHalfWidth : fighter.pushHalfWidth
  }

  /** 推擠：兩人推擠框重疊時各退一半；有一方卡在邊界時由另一方全退；超過最遠距離時拉回；isGrabbing = 抓技吸附中，不推擠 */
  resolvePush([p1, p2], { prevPos, isGrabbing = false }) {
    const limit = this.getHalfWidth()

    // 兩人座標完全相同時，以 P1 在左為準
    const left = p1.x <= p2.x ? p1 : p2
    const right = left === p1 ? p2 : p1
    // 都在地上 = pushGap；有人在空中照半寬算（空中比較窄）
    const minGap = left.isAirborne || right.isAirborne ? this._getPushHalfWidth(left) + this._getPushHalfWidth(right) : this.getPushGap(left, right)
    const overlap = minGap - (right.x - left.x)
    // 高度差超過大半個身高（跳過對手頭頂）時不推擠，可以越過去換邊
    const isOverhead = Math.abs(p1.y - p2.y) > this.overheadHeight
    // 穿越中（dashThrough）不推擠，才能穿過對手
    const isPassing = p1.isPassing || p2.isPassing || isGrabbing

    if (overlap > 0 && !isOverhead && !isPassing) {
      left.x -= overlap / 2
      right.x += overlap / 2
    }

    const leftMin = -limit + left.pushHalfWidth
    const rightMax = limit - right.pushHalfWidth
    left.x = Math.max(left.x, leftMin)
    right.x = Math.min(right.x, rightMax)

    // 被夾在邊界時，另一方全部退開
    if (right.x - left.x < minGap && !isOverhead && !isPassing) {
      if (left.x <= leftMin) right.x = left.x + minGap
      else left.x = right.x - minGap
    }

    // 最遠距離：超過 maxDistance 時，依這幀兩人各往外移動多少分攤拉回（只有一方往外就只擋那一方）
    const excess = right.x - left.x - this.maxDistance
    if (excess > 0) {
      const leftOut = Math.max(0, (prevPos.get(left)?.x ?? left.x) - left.x)
      const rightOut = Math.max(0, right.x - (prevPos.get(right)?.x ?? right.x))
      const total = leftOut + rightOut
      const leftShare = total > 0 ? leftOut / total : 0.5
      left.x += excess * leftShare
      right.x -= excess * (1 - leftShare)
    }
  }

  /**
   * 打飛撞牆反彈：飛走中碰到邊界牆、或離對手達到最遠距離（maxDistance）就反彈
   * 反彈後剩下的飛行距離 × 招式的 launch.wallBounce 往回飛
   */
  checkWallBounce([p1, p2]) {
    ;[[p1, p2], [p2, p1]].forEach(([f, other]) => {
      if (!f.flyBounce || f.isFlyBounced || !f.isLaunched) return
      const eps = 1e-4
      const atWall = f.x * f.flyDir >= this.getHalfWidth() - f.pushHalfWidth - eps
      const atMaxDistance = (f.x - other.x) * f.flyDir >= this.maxDistance - eps
      if (atWall || atMaxDistance) f.bounceFly()
    })
  }

  /**
   * 邊界推擠：對手的擊退距離超過到邊界的空間時，超出的部分改成攻擊方往後退（不然在牆角可以無限打）
   * - 站著受擊 / 防禦：擊退速度每秒衰減 e^-KNOCK_DECAY，總距離約 = 初速 / KNOCK_DECAY（= 招式的 knockback）
   * - 飛走中受擊（空中被打、追打飛走中的人）：往 flyDir 飛 knockback 公尺
   */
  cornerPush(attacker, target, move) {
    let dir = 0
    let distance = 0
    if (target.knockVelocity) {
      dir = Math.sign(target.knockVelocity)
      distance = Math.abs(target.knockVelocity) / KNOCK_DECAY
    } else if (target.state === 'down' && move?.knockback) {
      dir = target.flyDir
      distance = Math.abs(move.knockback)
    }
    if (!dir || !distance) return
    const wall = dir * (this.getHalfWidth() - target.pushHalfWidth)
    const room = Math.max(0, (wall - target.x) * dir)
    if (distance <= room) return
    attacker.pushVelocity = -dir * (distance - room) * KNOCK_DECAY
  }

  /** target 往背後（離開攻擊方的方向）到場地邊界還有多遠，最多 distance */
  wallRoom(attacker, target, distance) {
    const dir = Math.sign(target.x - attacker.x) || attacker.facingSign
    const wall = dir * (this.getHalfWidth() - target.pushHalfWidth)
    return Math.min(distance, Math.max(0, (wall - target.x) * dir))
  }
}
