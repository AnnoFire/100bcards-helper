// ==UserScript==
// @name         1000亿分之一 · 自动领奖开包助手
// @namespace    urn:100bcards:auto-helper
// @version      1.3.0
// @description  自动领取升级宝箱与市场奖励（免费名人包/基础包/货架卡包），并持续开启所有种类的卡包（含名人包、国别包、时代包、主题包、前世/同名包）
// @match        https://100bcards.com/*
// @match        http://100bcards.com/*
// @match        https://www.100bcards.com/*
// @grant        none
// @run-at       document-idle
// @homepageURL  https://github.com/AnnoFire/-----
// @downloadURL  https://raw.githubusercontent.com/AnnoFire/-----/main/gacha-helper.user.js
// @updateURL    https://raw.githubusercontent.com/AnnoFire/-----/main/gacha-helper.user.js
// @noframes
// ==/UserScript==

/*
 * 工作原理
 * --------
 * 只做「玩家会做的点击」：点宝箱、点市场里的领取按钮、点托盘切包、点卡包撕开、点「下一包」。
 * 不直接改写游戏内部变量，游戏小更新时通常不会坏存档。
 *
 * 关键 DOM（2026-12 线上版核对过）：
 *   #pouch            主页卡包（点击 = 撕开）
 *   #tray [data-pack] 卡包托盘（点击 = 切换）
 *   #againButton      结果页「下一张 / 下一包」
 *   #levelChest.has   升级宝箱可领取
 *   #levelDialog      升级弹窗（#levelDialogOk 关闭）
 *   #marketButton     市场入口（.entry-badge 角标 = 可领数量）
 *   #marketFree [data-free] / #baseOffer [data-base] / #marketGrid [data-claim]
 *   #pastInput        前世回忆 / 同名之缘包的名字输入框（[data-past] 确认）
 *   #personCard       结果卡（#personName 名字，.serial 编号）
 *   #stage.swapping   切包动画中，此时点卡包会被游戏忽略
 */

(() => {
  'use strict';

  const HOST_OK = /(^|\.)100bcards\.com$/i.test(location.hostname);
  if (!HOST_OK) return;
  if (location.pathname !== '/' && location.pathname !== '') return;

  const SAVE_KEY = 'human-archive-pixel-2';
  const PREF_KEY = 'bch:prefs:v1';
  const RARITIES = ['N', 'R', 'SR', 'SSR', 'UR'];
  const NAME_PACKS = new Set(['past', 'namesake']);

  const DEFAULT_PREFS = {
    running: false,
    claimChest: true,
    claimMarket: true,
    openPacks: true,
    includeNamePacks: true,
    fastReveal: true,
    useBaseBatch: true,
    playerName: '旅行者',
    order: 'value',
    minDelay: 200,
  };

  const KIND_LABELS = {
    base: '基础包', rare: '稀有包', gold: '黄金包', superRare: '超稀有包', mega: '超大稀有包',
    africa: '非洲包', asia: '亚洲包', europe: '欧洲包', americas: '美洲包', oceania: '大洋洲包',
    ancient: '远古包', antiquity: '古代包', medieval: '中世纪包', earlymodern: '近代包', modern: '现代包',
    kid: '儿童包', youth: '青年包', elder: '老人包', women: '女性包', men: '男性包',
    genius: '天才包', beauty: '美人包', lucky: '幸运包', strong: '强壮包', happy: '幸福包', warrior: '战士包',
    past: '前世回忆包', namesake: '同名之缘包',
    famous: '名人包', goldFamous: '黄金名人包', europeFamous: '欧洲名人包',
    asiaFamous: '亚洲名人包', americasFamous: '美洲名人包',
  };

  // 数值越高越先开
  const KIND_SCORE = {
    goldFamous: 100, famous: 96,
    europeFamous: 95, asiaFamous: 95, americasFamous: 95,
    gold: 90, superRare: 85, mega: 80, rare: 72,
    past: 30, namesake: 28,
    base: 20,
  };

  // ---------------------------------------------------------------- 工具
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const currentScreen = () => document.body.dataset.screen || 'home';

  async function waitFor(fn, timeout = 5000, step = 100) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      let v;
      try { v = fn(); } catch (e) { v = false; }
      if (v) return v;
      await sleep(step);
    }
    return false;
  }

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? Object.assign({}, fallback, JSON.parse(raw)) : Object.assign({}, fallback);
    } catch (e) {
      return Object.assign({}, fallback);
    }
  }

  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }

  /** 优先读页面里的 save（实时），拿不到再退回 localStorage；200ms 内复用解析结果 */
  let saveCache = { at: 0, value: null };
  function gameSave() {
    if (saveCache.value && Date.now() - saveCache.at < 200) return saveCache.value;
    let value = null;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      value = raw ? JSON.parse(raw) : null;
    } catch (e) {
      value = null;
    }
    saveCache = { at: Date.now(), value };
    return value;
  }

  function packLabel(key) {
    const kind = String(key).split(':')[0];
    return KIND_LABELS[kind] || kind;
  }

  // ---------------------------------------------------------------- 主体
  class AutoHelper {
    constructor(prefs) {
      this.prefs = prefs;
      this.running = false;
      this.stats = { packs: 0, cards: 0, claims: 0, chests: 0, ssr: 0, ur: 0, highs: [] };
      this.lastCard = '';
      this.status = '空闲';
      this.logLines = [];
      this._nameReady = false;
      this._marketCooldownUntil = 0;
      this._chestCooldownUntil = 0;
      this._lastRecoverAt = 0;
    }

    log(text, kind = 'info') {
      const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      this.logLines.push({ stamp, text, kind });
      if (this.logLines.length > 40) this.logLines.shift();
      if (this.ui) this.ui.renderLog(this.logLines);
    }

    setStatus(text) {
      this.status = text;
      if (this.ui) this.ui.renderStatus();
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.prefs.running = true;
      saveJSON(PREF_KEY, this.prefs);
      this.log('已启动');
      if (this.ui) this.ui.renderRunning();
      this.loop();
    }

    stop(reason = '已暂停') {
      if (!this.running) return;
      this.running = false;
      this.prefs.running = false;
      saveJSON(PREF_KEY, this.prefs);
      this.log(reason);
      this.setStatus('暂停');
      if (this.ui) this.ui.renderRunning();
    }

    async loop() {
      while (this.running) {
        let acted = false;
        try {
          acted = await this.step();
        } catch (err) {
          this.log('出错：' + (err && err.message ? err.message : err), 'err');
          await sleep(1200);
        }
        if (!this.running) break;
        await sleep(acted ? this.prefs.minDelay : 900);
      }
    }

    async step() {
      if (document.hidden) {
        this.setStatus('标签页在后台，已暂停操作');
        await sleep(1500);
        return false;
      }

      if (this.closeLevelDialog()) return true;

      // 卡在名字输入框里（前世 / 同名包）
      if (this.nameDialogOpen()) return await this.fillNameDialog();

      // 其它弹窗（关于、图鉴详情、分享等）会挡住点击，顺手关掉
      const anyDialog = $('#dialog');
      if (anyDialog && anyDialog.open) {
        anyDialog.close();
        this.log('关闭弹窗');
        await sleep(120);
        return true;
      }

      const scr = currentScreen();

      if (scr === 'result') return await this.advanceResult();

      if (scr !== 'home') {
        const home = $('#homeButton');
        if (home) { home.click(); await sleep(300); return true; }
        return false;
      }

      const pouch = $('#pouch');
      if (pouch && pouch.getAttribute('aria-busy') === 'true') {
        await sleep(200);
        return false;
      }

      if (this.prefs.claimChest && this.chestReady()) return await this.claimChest();
      if (this.prefs.claimMarket && this.marketReady()) return await this.claimMarket();
      if (this.prefs.openPacks) return await this.openOnePack();

      return false;
    }

    // ------------------------------------------------------------ 升级宝箱
    chestReady() {
      if (Date.now() < this._chestCooldownUntil) return false;
      const chest = $('#levelChest');
      return !!(chest && chest.classList.contains('has'));
    }

    async claimChest() {
      const chest = $('#levelChest');
      if (!chest) return false;
      const before = Number((gameSave() || {}).chests) || 0;
      chest.click();
      await sleep(360);
      const after = Number((gameSave() || {}).chests) || 0;
      if (after < before) {
        this.stats.chests++;
        this.log('领取升级宝箱');
      } else {
        // 开箱动画没跟上（chestBusy），稍后再试，避免空转
        this._chestCooldownUntil = Date.now() + 1500;
      }
      await sleep(420);
      return true;
    }

    closeLevelDialog() {
      const dlg = $('#levelDialog');
      if (!dlg || dlg.hidden) return false;
      const ok = $('#levelDialogOk');
      if (!ok) return false;
      ok.click();
      this.log('关闭升级弹窗');
      return true;
    }

    // ------------------------------------------------------------ 市场
    marketReady() {
      if (Date.now() < this._marketCooldownUntil) return false;
      const badge = $('#marketButton .entry-badge');
      if (badge && !badge.hidden) {
        const n = Number(String(badge.textContent).trim());
        if (Number.isFinite(n) && n > 0) return true;
      }
      const s = gameSave();
      const m = s && s.market;
      if (m && Array.isArray(m.offers)) {
        const claimed = new Set(Array.isArray(m.claimed) ? m.claimed : []);
        if (m.offers.some((_, i) => !claimed.has(i))) return true;
      }
      return false;
    }

    async claimMarket() {
      const enter = $('#marketButton');
      if (!enter) return false;
      enter.click();
      const opened = await waitFor(() => currentScreen() === 'market', 3000, 100);
      if (!opened) return false;
      await sleep(320);

      let claimed = 0;
      const buttons = [
        ...$$('#marketFree [data-free]'),
        ...$$('#baseOffer [data-base]'),
        ...$$('#marketGrid [data-claim]'),
      ];
      for (const btn of buttons) {
        if (!this.running) break;
        if (btn.disabled) continue;
        btn.click();
        claimed++;
        await sleep(180);
      }
      await sleep(300);

      const home = $('#homeButton');
      if (home) home.click();
      await waitFor(() => currentScreen() === 'home', 4000, 100);

      if (claimed > 0) {
        this.stats.claims += claimed;
        this.log('市场领取 ' + claimed + ' 项');
      } else {
        this._marketCooldownUntil = Date.now() + 15000;
      }
      return claimed > 0;
    }

    // ------------------------------------------------------------ 开包
    allowed(key) {
      const kind = String(key).split(':')[0];
      if (NAME_PACKS.has(kind) && !this.prefs.includeNamePacks) return false;
      return true;
    }

    pickPack(s) {
      const packs = (s && s.packs) || {};
      const owned = Object.entries(packs).filter(([k, n]) => Number(n) > 0 && this.allowed(k));
      if (!owned.length) return null;
      const cur = s.currentPack;

      if (this.prefs.order === 'inventory') {
        if (cur && Number(packs[cur]) > 0 && this.allowed(cur)) return cur;
        return owned[0][0];
      }

      const score = (key) => {
        const kind = String(key).split(':')[0];
        if (this.prefs.order === 'base' && kind === 'base') return 200;
        // 基础包攒得多时，官方连抽一轮快得多，提前清掉（黄金/名人包仍然优先）
        if (kind === 'base' && this.prefs.useBaseBatch && Number(packs['base:1']) >= 10
          && Number(((s || {}).level || {}).lv || 1) >= 20) return 87;
        if (KIND_SCORE[kind] != null) return KIND_SCORE[kind];
        if (kind.endsWith('Rare')) return 60;
        if (KIND_LABELS[kind]) return 50;
        return 45;
      };
      owned.sort((a, b) => score(b[0]) - score(a[0]));
      const top = owned[0][0];
      if (cur && Number(packs[cur]) > 0 && this.allowed(cur) && score(cur) >= score(top)) return cur;
      return top;
    }

    async switchPack(key) {
      const findSlot = () => $$('#tray [data-pack]').find((el) => el.dataset.pack === key);
      let slot = findSlot();
      if (!slot) slot = await waitFor(findSlot, 2500, 80); // 刚领到的包，托盘还没重绘
      if (!slot) return false;

      slot.click();
      const ok = await waitFor(() => {
        const s = gameSave();
        return s && s.currentPack === key;
      }, 4000, 100);
      if (!ok) return false;

      // 切换有飞行动画，动画期间点卡包会被游戏忽略；多等一会儿再交给下一轮
      const stage = $('#stage');
      await waitFor(() => !stage || !stage.classList.contains('swapping'), 4000, 80);
      await sleep(150);
      const cur = gameSave();
      return !!cur && cur.currentPack === key;
    }

    async openOnePack() {
      const s = gameSave();
      if (!s) return false;
      const target = this.pickPack(s);
      if (!target) {
        this.setStatus('等待卡包（市场 / 宝箱）');
        return false;
      }

      const kind = String(target).split(':')[0];

      // 先切包，切完让出这一轮；下一轮再撕，避免和切换动画抢
      if (s.currentPack !== target) {
        const ok = await this.switchPack(target);
        if (!ok) {
          this.log('切换卡包失败：' + packLabel(target), 'err');
          return await this.recover('切换卡包失败');
        }
        return true;
      }

      const now = gameSave();
      if (!now || !(Number((now.packs || {})[now.currentPack]) > 0)) return false;

      this.setStatus('开包：' + packLabel(target));

      // 20 级后官方给基础包准备了「连抽」：一次点击会把基础包连续开到底，比逐包点快得多
      if (kind === 'base' && this.prefs.useBaseBatch) {
        const batched = await this.runBaseBatch();
        if (batched) return true;
        this.setStatus('开包：' + packLabel(target));
      }

      const pouch = $('#pouch');
      if (!pouch) return false;

      await waitFor(
        () => !($('#stage') && $('#stage').classList.contains('swapping')),
        1500,
        70
      );

      // 卡是在开始撕包时入库的，所以要在点之前量一次
      const before = ((gameSave() || {}).keys || []).length;

      // 点一下，没开始就再点；游戏在切换/开包中会静默忽略点击
      let started = false;
      for (let attempt = 0; attempt < 4 && !started; attempt++) {
        pouch.click();

        if (NAME_PACKS.has(kind) && !this._nameReady) {
          const dialogShown = await waitFor(() => this.nameDialogOpen(), 800, 60);
          if (dialogShown) {
            const filled = await this.fillNameDialog();
            if (!filled) return false;
            await sleep(120);
            pouch.click();
          }
        }

        started = await waitFor(
          () => currentScreen() === 'result'
            || pouch.getAttribute('aria-busy') === 'true'
            || !!($('#stage') && $('#stage').classList.contains('opening')),
          1200,
          60
        );
        if (!started) await sleep(320);
      }

      if (!started) {
        this.log('撕包未开始：' + packLabel(target), 'err');
        return false;
      }

      const reached = await waitFor(() => currentScreen() === 'result', 15000, 100);
      if (!reached) {
        this.log('开包超时：' + packLabel(target), 'err');
        return false;
      }

      this.stats.packs++;
      if (this.prefs.fastReveal) {
        // 卡在撕开时就已全部入库，翻牌只是演出；直接回主页可以省掉 1~7 秒的仪式
        this.trackCard();
        const home = $('#homeButton');
        if (home) home.click();
        await waitFor(() => currentScreen() === 'home', 3000, 80);
      } else {
        await this.advanceResult();
      }
      const after = ((gameSave() || {}).keys || []).length;
      if (after > before) this.stats.cards += after - before;
      return true;
    }

    // ------------------------------------------------------------ 基础包连抽
    /** 官方「基础包连抽」：点一次会把基础包一路开到底；我们用 MutationObserver 记录每张卡 */
    async runBaseBatch() {
      if (Date.now() < (this._batchCooldownUntil || 0)) return false;
      const btn = $('#baseBatchButton');
      if (!btn || btn.hidden || btn.disabled) return false;

      const s0 = gameSave();
      const stock = Number((((s0 || {}).packs) || {})['base:1']) || 0;
      const lv = Number(((s0 || {}).level || {}).lv || 1);
      if (stock < 2 || lv < 20) return false;

      const beforeDraws = Number((s0 && s0.draws) || 0);
      const beforeKeys = ((s0 && s0.keys) || []).length;

      // 连抽时每张卡都会重绘 #personCard，用观察器把稀有度记下来
      const observer = new MutationObserver(() => this.trackCard());
      const card = $('#personCard');
      if (card) {
        observer.observe(card, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
      }

      this.setStatus('基础包连抽中…');
      // 刚领完宝箱 / 切完包时游戏会短暂忽略点击，多点两次
      let started = false;
      for (let attempt = 0; attempt < 3 && !started; attempt++) {
        btn.click();
        started = await waitFor(() => currentScreen() === 'result', 2200, 80);
        if (!started) await sleep(420);
      }

      if (!started) {
        observer.disconnect();
        this._batchCooldownUntil = Date.now() + 30000;
        this.log('连抽没启动，先按普通方式开', 'err');
        return false;
      }

      // 最多跑 60 秒，免得市场刷新等太久
      const deadline = Date.now() + 60000;
      while (this.running && Date.now() < deadline) {
        await sleep(350);
        const cur = gameSave();
        if (!cur) break;
        if (currentScreen() !== 'result') break;
        if ((Number((cur.packs || {})['base:1']) || 0) <= 0) break;
      }

      // 超时还有库存：切到别的卡包，游戏下一张就会自动停
      const cur = gameSave();
      const left = Number((((cur || {}).packs) || {})['base:1']) || 0;
      let interrupted = false;
      if (left > 0 && currentScreen() === 'result') interrupted = await this.breakBatch();
      await this.finishBatchScreen();
      observer.disconnect();

      const s1 = gameSave();
      const afterDraws = Number((s1 && s1.draws) || 0);
      const afterKeys = ((s1 && s1.keys) || []).length;
      const opened = Math.max(0, afterDraws - beforeDraws);
      this.stats.packs += opened;
      if (afterKeys > beforeKeys) this.stats.cards += afterKeys - beforeKeys;
      if (opened > 0) this.log('基础包连抽 ' + opened + ' 包' + (interrupted ? '（到时先停）' : ''));
      this.setStatus('准备下一包…');
      return opened > 0;
    }

    /** 切到别的卡包来叫停连抽（游戏会在下一张前检查 currentPack） */
    async breakBatch() {
      const s = gameSave();
      const other = Object.entries((s && s.packs) || {}).find(([k, n]) => k !== 'base:1' && Number(n) > 0);
      if (!other) return false;
      const ok = await this.switchPack(other[0]);
      if (!ok) return false;
      await waitFor(() => {
        const cta = $('.cta-row');
        return cta && !cta.hidden;
      }, 4000, 100);
      return true;
    }

    /** 连抽结束后停在结果页，点「下一包」回主页 */
    async finishBatchScreen() {
      for (let i = 0; i < 20; i++) {
        if (!this.running) return;
        if (currentScreen() !== 'result') return;
        const btn = $('#againButton');
        const cta = btn && btn.closest('.cta-row');
        if (btn && !btn.disabled && (!cta || (!cta.hidden && !cta.classList.contains('waiting')))) {
          this.trackCard();
          btn.click();
          await sleep(240);
        } else {
          await sleep(180);
        }
      }
    }

    /** 名字输入框只在 <dialog> 打开时才算数（关闭后 #pastInput 仍留在 DOM 里） */
    nameDialogOpen() {      const dlg = $('#dialog');
      return !!(dlg && dlg.open && $('#pastInput'));
    }

    async fillNameDialog() {
      if (!this.nameDialogOpen()) return false;
      const input = $('#pastInput');
      if (!input) return false;
      input.value = (this.prefs.playerName || '旅行者').slice(0, 20);
      const ok = $('#dialog [data-past]') || $('[data-past]');
      if (!ok) return false;
      ok.click();
      const closed = await waitFor(() => !this.nameDialogOpen(), 3000, 80);
      if (closed) {
        this._nameReady = true;
        this.log('名字包使用名字：' + input.value);
      }
      return closed;
    }

    async advanceResult() {
      for (let i = 0; i < 40; i++) {
        if (!this.running) return true;
        if (currentScreen() !== 'result') return true;
        const btn = $('#againButton');
        if (!btn) return false;
        if (btn.disabled) { await sleep(160); continue; }
        const cta = btn.closest('.cta-row');
        if (cta && cta.classList.contains('waiting')) { await sleep(160); continue; }
        this.trackCard();
        btn.click();
        await sleep(220);
      }
      return true;
    }

    /** 温和自救：结果页就往下翻，不在主页就回主页；8 秒内只做一次 */
    async recover(reason) {
      const now = Date.now();
      if (now - this._lastRecoverAt < 8000) return false;
      this._lastRecoverAt = now;
      this.log('尝试恢复（' + reason + '）', 'err');

      if (currentScreen() === 'result') {
        const btn = $('#againButton');
        if (btn) { btn.click(); await sleep(260); return true; }
      }
      if (currentScreen() !== 'home') {
        const home = $('#homeButton');
        if (home) { home.click(); await sleep(320); return true; }
      }
      return false;
    }

    /** 记录当前结果卡（去重），用于 SSR/UR 统计 */
    trackCard() {
      const card = $('#personCard');
      if (!card) return;
      const classes = Array.from(card.classList);
      const rarity = RARITIES.find((r) => classes.includes(r)) || '';
      const nameEl = $('#personName');
      const serialEl = $('#personCard .serial');
      const name = ((nameEl && nameEl.textContent) || '').trim();
      const serial = ((serialEl && serialEl.textContent) || '').trim();
      const id = serial || name;
      if (!id || id === this.lastCard) return;
      this.lastCard = id;
      if (rarity === 'SSR') this.stats.ssr++;
      if (rarity === 'UR') this.stats.ur++;
      if ((rarity === 'SSR' || rarity === 'UR') && this.stats.highs.length < 30) {
        this.stats.highs.push({ rarity, name, serial, at: Date.now() });
        this.log(rarity + ' 出货：' + name, 'hit');
      }
      if (this.ui) this.ui.renderStats();
    }
  }

  // ---------------------------------------------------------------- 面板
  const CSS = `
    :host{all:initial}
    .wrap{position:fixed;right:16px;bottom:16px;z-index:2147483000;width:288px;color:#f2ecff;
      font:12px/1.5 "Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;user-select:none}
    .panel{background:linear-gradient(160deg,#241d31,#191422);border:1px solid #5b4a70;border-radius:14px;
      box-shadow:0 18px 40px -12px #000c,inset 0 1px 0 #ffffff14;overflow:hidden}
    header{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:move;
      background:linear-gradient(180deg,#332945,#251d33);border-bottom:1px solid #4b3c5e;
      touch-action:none;-webkit-user-select:none;user-select:none}
    header b{font-size:13px;letter-spacing:.06em;flex:1}
    header button{border:1px solid #6b5884;background:#2e2540;color:#e9e0ff;border-radius:7px;
      width:22px;height:22px;line-height:1;cursor:pointer;font-size:13px;padding:0}
    header button:hover{background:#3d3153}
    .body{padding:10px 12px 12px;display:grid;gap:8px}
    .row{display:flex;align-items:center;gap:8px}
    .btn{border:1px solid #7a63a0;border-radius:9px;padding:7px 12px;cursor:pointer;font-weight:600;
      background:linear-gradient(180deg,#6b4fa0,#4a3574);color:#fff;letter-spacing:.05em}
    .btn.on{background:linear-gradient(180deg,#b5543f,#8a3628);border-color:#c2705c}
    .btn:hover{filter:brightness(1.08)}
    .status{flex:1;text-align:right;color:#c7b8e4;font-size:11.5px;overflow:hidden;
      text-overflow:ellipsis;white-space:nowrap}
    label.check{display:flex;align-items:center;gap:7px;color:#d7cbea;cursor:pointer}
    label.check input{accent-color:#9a76d8;margin:0}
    .field{display:flex;align-items:center;gap:8px;color:#d7cbea}
    .field input,.field select{flex:1;min-width:0;background:#171221;border:1px solid #4e3f64;color:#f0e9ff;
      border-radius:7px;padding:5px 7px;font:inherit;outline:none;
      -webkit-user-select:text;user-select:text}
    .field input:focus,.field select:focus{border-color:#8a6fc0}
    .stats{display:flex;flex-wrap:wrap;gap:4px 10px;color:#b9a9d6;font-size:11.5px;
      border-top:1px dashed #463a58;padding-top:7px}
    .stats b{color:#ffe6a8;font-weight:700}
    .log{height:66px;overflow:auto;background:#120f19;border:1px solid #3a2f4b;border-radius:8px;
      padding:5px 7px;color:#a99bc4;font-size:11px;line-height:1.45}
    .log div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .log .err{color:#ff9b8a}
    .log .hit{color:#ffd479}
    .wrap.mini .body{display:none}
    @media (max-width:520px){
      .wrap{width:calc(100vw - 20px);right:10px;
        bottom:calc(10px + env(safe-area-inset-bottom,0px));
        -webkit-tap-highlight-color:transparent}
      .panel{border-radius:12px}
      .body{padding:8px 10px 10px;gap:6px}
      .log{height:52px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
      .stats{font-size:11px}
      /* iOS 上输入框字号小于 16px 会在聚焦时自动放大页面 */
      .field input,.field select{font-size:16px;padding:7px 8px}
      header button{width:30px;height:30px;font-size:15px}
      .btn{padding:9px 14px}
      label.check{padding:3px 0}
    }
  `;

  class Panel {
    constructor(helper) {
      this.helper = helper;
      helper.ui = this;
      this.host = document.createElement('div');
      this.host.id = 'bch-helper-root';
      this.root = this.host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = CSS;
      this.root.append(style);

      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      wrap.innerHTML = `
        <div class="panel">
          <header>
            <b>抽卡助手</b>
            <button type="button" data-act="mini" title="收起">—</button>
            <button type="button" data-act="hide" title="隐藏面板">×</button>
          </header>
          <div class="body">
            <div class="row">
              <button class="btn" type="button" data-act="toggle">开始</button>
              <span class="status">空闲</span>
            </div>
            <label class="check"><input type="checkbox" data-cfg="claimChest">自动领升级宝箱</label>
            <label class="check"><input type="checkbox" data-cfg="claimMarket">自动领市场奖励</label>
            <label class="check"><input type="checkbox" data-cfg="openPacks">自动开包（全部卡包）</label>
            <label class="check"><input type="checkbox" data-cfg="includeNamePacks">包含前世 / 同名包</label>
            <label class="check"><input type="checkbox" data-cfg="fastReveal">跳过翻牌动画（更快）</label>
            <label class="check"><input type="checkbox" data-cfg="useBaseBatch">基础包用官方「连抽」（20 级后）</label>
            <div class="field"><span>名字包用名</span><input type="text" maxlength="20" data-cfg="playerName"></div>
            <div class="field"><span>开包顺序</span>
              <select data-cfg="order">
                <option value="value">高价值优先</option>
                <option value="inventory">按库存</option>
                <option value="base">基础包优先</option>
              </select>
            </div>
            <div class="stats">
              <span>已开包 <b data-stat="packs">0</b></span>
              <span>新卡 <b data-stat="cards">0</b></span>
              <span>领奖 <b data-stat="claims">0</b></span>
              <span>SSR <b data-stat="ssr">0</b></span>
              <span>UR <b data-stat="ur">0</b></span>
            </div>
            <div class="log"></div>
          </div>
        </div>`;
      this.root.append(wrap);
      this.wrap = wrap;
      // 触屏设备先收起来，点一下再展开（桌面高 DPI 缩放时 innerWidth 会偏小，别误判）
      const coarse = (() => { try { return matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } })();
      if (coarse && innerWidth < 640) {
        wrap.classList.add('mini');
        const miniBtn = $('[data-act="mini"]', this.root);
        if (miniBtn) miniBtn.textContent = '□';
      }
      document.documentElement.append(this.host);

      // 收起后的重新打开按钮
      this.pill = document.createElement('button');
      this.pill.type = 'button';
      this.pill.textContent = '抽卡助手';
      this.pill.style.cssText = 'position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:2147483000;display:none;' +
        'padding:10px 16px;border-radius:999px;cursor:pointer;border:1px solid #7a63a0;' +
        'background:linear-gradient(180deg,#6b4fa0,#4a3574);color:#fff;font-size:13px;' +
        'font-family:"Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;box-shadow:0 10px 24px -10px #000c;' +
        '-webkit-tap-highlight-color:transparent';
      this.pill.addEventListener('click', () => {
        this.host.hidden = false;
        this.pill.style.display = 'none';
      });
      document.documentElement.append(this.pill);

      this.bind();
      this.syncInputs();
      this.renderRunning();
      this.renderStats();
      this.renderLog([]);
      this.startTicker();
    }

    bind() {
      const h = this.helper;

      this.root.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'toggle') {
          if (h.running) h.stop(); else h.start();
        } else if (act === 'mini') {
          this.wrap.classList.toggle('mini');
          btn.textContent = this.wrap.classList.contains('mini') ? '□' : '—';
        } else if (act === 'hide') {
          this.host.hidden = true;
          this.pill.style.display = 'block';
        }
      });

      this.root.addEventListener('change', (e) => {
        const el = e.target.closest('[data-cfg]');
        if (!el) return;
        const key = el.dataset.cfg;
        h.prefs[key] = el.type === 'checkbox' ? el.checked : el.value;
        saveJSON(PREF_KEY, h.prefs);
        h.log('设置：' + key + ' = ' + h.prefs[key]);
      });

      const header = $('header', this.root);
      let drag = null;
      header.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        const rect = this.wrap.getBoundingClientRect();
        drag = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
        this.wrap.style.right = 'auto';
        this.wrap.style.bottom = 'auto';
        this.wrap.style.left = rect.left + 'px';
        this.wrap.style.top = rect.top + 'px';
        header.setPointerCapture(e.pointerId);
      });
      header.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const left = Math.max(4, Math.min(innerWidth - drag.w - 4, drag.left + e.clientX - drag.x));
        const top = Math.max(4, Math.min(innerHeight - 60, drag.top + e.clientY - drag.y));
        this.wrap.style.left = left + 'px';
        this.wrap.style.top = top + 'px';
      });
      const endDrag = () => { drag = null; };
      header.addEventListener('pointerup', endDrag);
      header.addEventListener('pointercancel', endDrag);
    }

    syncInputs() {
      for (const el of $$('[data-cfg]', this.root)) {
        const v = this.helper.prefs[el.dataset.cfg];
        if (el.type === 'checkbox') el.checked = !!v;
        else el.value = v == null ? '' : v;
      }
    }

    renderRunning() {
      const btn = $('[data-act="toggle"]', this.root);
      if (!btn) return;
      btn.textContent = this.helper.running ? '暂停' : '开始';
      btn.classList.toggle('on', this.helper.running);
      if (!this.helper.running) this.renderStatus();
    }

    renderStatus() {
      const el = $('.status', this.root);
      if (el) el.textContent = this.helper.status || (this.helper.running ? '运行中' : '空闲');
    }

    renderStats() {
      const s = this.helper.stats;
      for (const k of ['packs', 'cards', 'claims', 'chests', 'ssr', 'ur']) {
        const el = $(`[data-stat="${k}"]`, this.root);
        if (el) el.textContent = String(s[k] || 0);
      }
    }

    renderLog(lines) {
      const box = $('.log', this.root);
      if (!box) return;
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
      box.textContent = '';
      for (const line of lines.slice(-12)) {
        const div = document.createElement('div');
        div.className = line.kind || '';
        div.textContent = line.stamp + ' ' + line.text;
        box.append(div);
      }
      if (nearBottom) box.scrollTop = box.scrollHeight;
    }

    startTicker() {
      setInterval(() => {
        this.renderStats();
        this.renderStatus();
        if (this.pill) this.pill.textContent = '抽卡助手 · ' + (this.helper.running ? '运行中' : '已暂停');
        if (!this.helper.running) return;
        const s = gameSave();
        if (s && s.currentPack) {
          const left = (s.packs || {})[s.currentPack] || 0;
          const el = $('.status', this.root);
          if (el) el.textContent = '开包：' + packLabel(s.currentPack) + ' 剩 ' + left;
        }
      }, 900);
    }
  }

  // ---------------------------------------------------------------- 启动
  const prefs = loadJSON(PREF_KEY, DEFAULT_PREFS);
  const helper = new AutoHelper(prefs);
  new Panel(helper);
  window.__bcHelper = helper;

  helper.log('助手已加载，点「开始」运行');

  if (prefs.running) {
    setTimeout(() => { if (!helper.running) helper.start(); }, 1800);
  }
})();
