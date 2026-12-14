/**
 * 合成音效的預設（playSynth）：name → 層 [{ type 波形, from → to 頻率（Hz）, duration 秒, volume 0 ~ 1,
 *   lowpass 低通（Hz，可省略）, attack 淡入秒數（預設 0.008，越長越柔、沒有衝擊感）, delay 延遲幾秒才開始（預設 0）}]
 * enabled: false = 這層不播（保留設定）；label = 說明（GUI 顯示用）
 * release = 最後幾秒才淡出（可省略：沒填 = 從淡入完就一路往下淡，聲音聽起來很短）
 * type 'noise' = 白噪音經過帶通濾波：from → to 是濾波的中心頻率（掃頻 = 「刷—」的摩擦聲），q = 帶通的銳利度（越大越像金屬聲，預設 1）
 */
const SYNTHS = {
  // DG 不夠、衝刺取消改扣白血：「唰—」往下沉的噪音（約 0.8 秒），跟衝刺取消的往上掃相反，聽得出是「不夠力」（GUI 試調出來的）
  //   第 1 層：很寬的噪音（q 0.4）從高往低掃、拖比較長；第 2 層：窄的噪音（q 5）同樣往下掃，短一點、比較尖
  emptyRush: [
    { label: '往下掃（寬噪音）', type: 'noise', from: 5000, to: 1000, q: 0.4, duration: 0.8, volume: 0.4, attack: 0.001 },
    { label: '往下掃（窄噪音）', type: 'noise', from: 5000, to: 1000, q: 5, duration: 0.4, volume: 0.5, attack: 0.001, release: 0.1 },
  ],
  // 衝刺取消發動：拔刀的「唰—」（約 0.45 秒）：兩層噪音一起從中音往高音掃（GUI「衝刺取消音效（試調）」調出來的）
  //   第 1 層：寬一點的噪音（q 1）短促帶出起音；第 2 層：窄的噪音（q 5，比較像金屬摩擦）掃得更高、拖得比較長
  rush: [
    { label: '起音（寬噪音）', type: 'noise', from: 1000, to: 5000, q: 1, duration: 0.25, volume: 0.3, attack: 0.012, release: 0.15 },
    { label: '刀刃摩擦（窄噪音往上掃）', type: 'noise', from: 1000, to: 8000, q: 5, duration: 0.45, volume: 0.5, attack: 0.001, release: 0.25 },
  ],
}

/**
 * Sound：音效播放（Web Audio，延遲比 <audio> 低，同一個音效可以重疊播放）
 * 瀏覽器規定要使用者操作過才能出聲，第一次按鍵 / 點擊時自動解鎖
 * files 每個音效給網址，或 { url, volume, bus } 個別調整音量（再乘上分類音量、總音量）
 * 分類（bus）：'music' 環境音（背景音樂、雨聲）、'sfx' 音效（沒給 = sfx），各自的音量用 setBusVolume 調（例如設定選單）
 * 循環播放（環境聲、天氣聲，setLoop）：音量平滑變過去（淡入淡出），降到 0 後停止；stopAll / stopGroup 不會停掉它
 * 分頁切到背景（看不見，遊戲也停住）：音效直接停掉（不接著播），循環聲先靜音，回來後恢復音量
 */
export class Sound {
  constructor(options) {
    const def = {
      files: {}, // name → url 或 { url, volume }
      volume: 0.8, // 總音量
      busVolumes: { music: 1, sfx: 1 }, // 分類音量（0 ~ 1）：環境音、音效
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
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.gain = this.ctx.createGain()
    this.gain.connect(this.ctx.destination)
    this.busGains = {} // 分類 → GainNode（接到總音量）
    Object.keys(this.busVolumes).forEach(bus => {
      this.busGains[bus] = this.ctx.createGain()
      this.busGains[bus].connect(this.gain)
    })
    this.fileBuses = {} // name → 分類
    this.synths = SYNTHS // 合成音效的設定（GUI 直接改，下一次播放就生效）
    this.buffers = {} // name → AudioBuffer
    this.volumes = {} // name → 個別音量
    this.playing = new Set() // 播放中的 AudioBufferSourceNode，stopAll 用
    this.groups = new Map() // 分組 → 播放中的 AudioBufferSourceNode（例如某個人物的招式音效，stopGroup 用）
    this.loops = {} // name → { source, gain, stopTimer }：循環播放中
    this.loopTargets = {} // name → { level, fade }：最後要求的音量（還沒解鎖 / 還沒載入時先記著）
    this.isPaused = false // setPaused：整個音訊暫停（播放中的音效、循環聲停在原地，恢復後接著播）
    this.isHidden = document.hidden // 分頁在背景（看不見）：音效停掉、總音量 0
    this.resuming = null // unlock 正在恢復音訊（Promise）：這段期間要播的音效等恢復好再播

    // 5. init
    this.init()
  }

  init() {
    this.setVolume(this.volume)
    Object.entries(this.busVolumes).forEach(([bus, volume]) => this.setBusVolume(bus, volume))
    Object.entries(this.files).forEach(([name, file]) => {
      const { url, volume = 1, bus = 'sfx' } = typeof file === 'string' ? { url: file } : file
      this.volumes[name] = volume
      this.fileBuses[name] = bus
      this._load(name, url)
    })

    const unlock = () => this.unlock()
    window.addEventListener('keydown', unlock)
    window.addEventListener('pointerdown', unlock)
    // 切到背景：播放中的音效停掉；循環聲（環境、天氣）靜音，回來恢復音量（之後有 BGM 再改成暫停 / 接著播）
    document.addEventListener('visibilitychange', () => {
      this.isHidden = document.hidden
      if (this.isHidden) this.stopAll()
      this.setVolume(this.volume)
    })
  }

  // public

  /** 解鎖出聲（要在使用者按鍵 / 點擊時呼叫）；一般會自動解鎖，攔下按鍵的地方（例如開始畫面）要自己呼叫 */
  unlock() {
    if (this.ctx.state !== 'suspended' || this.isPaused) return // 暫停中（setPaused）不因為按鍵就恢復
    // 解鎖後補上還在等的循環播放（例如一開始就是雨天）
    this.resuming ??= this.ctx.resume().then(() => this._applyLoops()).catch(() => {}).finally(() => (this.resuming = null))
  }

  /**
   * @param {number} delay 延遲幾秒播放（現實時間）
   * @param {*} group 分組（任何值，例如 Fighter）：之後可用 stopGroup 只停這一組
   * @param {{ from?: number, duration?: number }} clip 只播一段：從第 from 秒開始（負數 = 從結尾往前算，例如 -4 = 最後 4 秒），播 duration 秒（沒給 = 播到結尾）
   */
  play(name, delay = 0, group = null, { from = 0, duration } = {}) {
    const buffer = this.buffers[name]
    if (!buffer) return
    if (this.ctx.state !== 'running') {
      // 剛按鍵解鎖、音訊還在恢復（例如按任意鍵開始的那一下就要出聲）：恢復好再播
      if (this.resuming) this.resuming.then(() => this.ctx.state === 'running' && this.play(name, delay, group, { from, duration }))
      return
    }
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    const volume = this.volumes[name] ?? 1
    if (volume === 1) {
      source.connect(this._getBus(name))
    } else {
      const gain = this.ctx.createGain()
      gain.gain.value = volume
      source.connect(gain).connect(this._getBus(name))
    }
    const offset = Math.max(0, from < 0 ? buffer.duration + from : from)
    source.start(this.ctx.currentTime + delay, offset, duration)
    this.playing.add(source)
    if (group != null) {
      if (!this.groups.has(group)) this.groups.set(group, new Set())
      this.groups.get(group).add(source)
    }
    source.onended = () => {
      this.playing.delete(source)
      this.groups.get(group)?.delete(source)
    }
  }

  /** 停止某一組播放中（含排程延遲播放）的音效 */
  stopGroup(group) {
    this.groups.get(group)?.forEach(source => {
      try {
        source.stop()
      } catch {
        // 還沒開始的排程音效在部分瀏覽器 stop 會丟錯，忽略
      }
      this.playing.delete(source)
    })
    this.groups.delete(group)
  }

  /** 停止所有播放中（含排程延遲播放）的音效 */
  stopAll() {
    this.playing.forEach(source => {
      try {
        source.stop()
      } catch {
        // 還沒開始的排程音效在部分瀏覽器 stop 會丟錯，忽略
      }
    })
    this.playing.clear()
    this.groups.clear()
  }

  /**
   * 循環播放（環境聲、天氣聲）：音量 level 0 ~ 1（再乘上個別音量），fade 秒平滑變過去；降到 0 後停止播放
   * 只在音量要改變時呼叫（每次呼叫都會從目前的音量重新開始淡入 / 淡出）
   */
  setLoop(name, level, fade = 2) {
    this.loopTargets[name] = { level, fade }
    if (this.ctx.state !== 'running' || !this.buffers[name]) return // 解鎖 / 載入好之後再套用（_applyLoops）
    let loop = this.loops[name]
    if (!loop) {
      if (level <= 0) return
      const source = this.ctx.createBufferSource()
      source.buffer = this.buffers[name]
      source.loop = true
      const gain = this.ctx.createGain()
      gain.gain.value = 0
      source.connect(gain).connect(this._getBus(name))
      source.start()
      loop = this.loops[name] = { source, gain, stopTimer: null }
    }
    const t = this.ctx.currentTime
    const g = loop.gain.gain
    g.cancelScheduledValues(t)
    g.setValueAtTime(g.value, t)
    g.linearRampToValueAtTime(level * (this.volumes[name] ?? 1), t + Math.max(0.01, fade))
    clearTimeout(loop.stopTimer)
    if (level > 0) return
    // 淡出完才停（中途又要求變大聲就不停）
    loop.stopTimer = setTimeout(() => {
      if ((this.loopTargets[name]?.level ?? 0) > 0) return
      loop.source.stop()
      delete this.loops[name]
    }, fade * 1000 + 50)
  }

  /**
   * 合成音效（不用音檔，SYNTHS 的預設）：每一層是一個振盪器，頻率從 from 滑到 to、音量快速起來再淡掉
   * 跟一般音效一樣受總音量、暫停影響，stopAll 也會停掉
   */
  playSynth(name) {
    const layers = SYNTHS[name]
    if (!layers || this.ctx.state !== 'running') return
    const ctx = this.ctx
    layers.forEach(({ enabled = true, type, from, to, duration, volume, lowpass, q = 1, attack = 0.008, release, delay = 0 }) => {
      if (!enabled || !volume || !duration) return
      const t = ctx.currentTime + delay
      let osc
      let node
      if (type === 'noise') {
        // 白噪音 → 帶通濾波（中心頻率 from → to 掃過去）
        osc = ctx.createBufferSource()
        osc.buffer = this._getNoiseBuffer()
        const band = ctx.createBiquadFilter()
        band.type = 'bandpass'
        band.Q.value = q
        band.frequency.setValueAtTime(from, t)
        band.frequency.exponentialRampToValueAtTime(to, t + duration)
        node = osc.connect(band)
      } else {
        osc = ctx.createOscillator()
        osc.type = type
        osc.frequency.setValueAtTime(from, t)
        osc.frequency.exponentialRampToValueAtTime(to, t + duration)
        node = osc
      }
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0.0001, t) // 延遲播放的層：振盪器 t 才開始，之前本來就沒聲音
      gain.gain.exponentialRampToValueAtTime(volume, t + attack) // 淡入（太短會有爆音、太長沒有起音）
      if (release) gain.gain.setValueAtTime(volume, t + Math.max(attack, duration - release)) // 維持音量到最後 release 秒
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
      if (lowpass) {
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = lowpass
        node = node.connect(filter)
      }
      node.connect(gain).connect(this.busGains.sfx)
      osc.start(t)
      osc.stop(t + duration + 0.02)
      this.playing.add(osc)
      osc.onended = () => this.playing.delete(osc)
    })
  }

  /**
   * 暫停 / 恢復所有聲音（例如打開主選單）：播放中的音效、循環聲停在原地，恢復後從停下的地方接著播
   * 暫停中 play 不出聲；setLoop 的音量先記著，恢復時補上
   */
  setPaused(isPaused) {
    if (this.isPaused === isPaused) return
    this.isPaused = isPaused
    if (isPaused) {
      if (this.ctx.state === 'running') this.ctx.suspend()
      return
    }
    // 還沒解鎖過（沒按過鍵）時 resume 會被瀏覽器擋，等下一次按鍵 / 點擊解鎖
    this.ctx.resume().then(() => this._applyLoops()).catch(() => {})
  }

  /** 總音量；分頁在背景時實際輸出 0（記著 volume，回來再套用） */
  setVolume(volume) {
    this.volume = volume
    this.gain.gain.value = this.isHidden ? 0 : volume
  }

  /** 分類音量（'music' / 'sfx'，0 ~ 1） */
  setBusVolume(bus, volume) {
    if (!this.busGains[bus]) return
    this.busVolumes[bus] = volume
    this.busGains[bus].gain.value = volume
  }

  // internal

  /** 這個音效接到哪個分類的音量 */
  _getBus(name) {
    return this.busGains[this.fileBuses[name]] ?? this.busGains.sfx
  }

  /** 合成音效用的白噪音（1 秒，建立一次共用） */
  _getNoiseBuffer() {
    if (!this.noiseBuffer) {
      const ctx = this.ctx
      this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const data = this.noiseBuffer.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    }
    return this.noiseBuffer
  }

  /** 補上還在等的循環播放；已經在播的也套用最後要求的音量（暫停期間天氣變了） */
  _applyLoops() {
    Object.entries(this.loopTargets).forEach(([name, { level, fade }]) => {
      if (this.loops[name] || level > 0) this.setLoop(name, level, fade)
    })
  }

  async _load(name, url) {
    try {
      const res = await fetch(url)
      this.buffers[name] = await this.ctx.decodeAudioData(await res.arrayBuffer())
      if (this.loopTargets[name]) this._applyLoops() // 載入前就要求循環播放的（例如一開始就是雨天）
    } catch (err) {
      console.warn(`[Sound] ${url} 載入失敗`, err)
    }
  }
}
