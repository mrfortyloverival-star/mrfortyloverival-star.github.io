// ==UserScript==
// @name         Chess.com Hints
// @namespace    local
// @version      7.5
// @description  Suggests your move on chess.com with an arrow (best, 2nd, 3rd...). Never moves for you.
// @match        https://www.chess.com/*
// @match        https://chess.com/*
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// ==/UserScript==

(async function chessHintsMain() {
  // never run inside an ad or other embedded frame: only on the real page
  if (window.top !== window) return;
  // Short launcher saved in the browser:  eval(localStorage.ch)
  // It loads the newest online version, and falls back to the saved copy when offline.
  try {
    localStorage.setItem('chFull', '(' + chessHintsMain.toString() + ')()');
    localStorage.setItem('ch', "import('https://mrfortyloverival-star.github.io/c.js?'+Date.now()).catch(()=>(0,eval)(localStorage.chFull))");
  } catch (e) {}
  if (window.__chessHints) window.__chessHints.destroy();

  // under Tampermonkey the script starts while the page is still loading: wait for it to settle first
  if (document.readyState !== 'complete') await new Promise(r => window.addEventListener('load', r, { once: true }));
  await new Promise(r => setTimeout(r, 2000));
  if (window.__chessHints) return;

  const PREM = true;                       // every feature is on; there is no key or free version any more

  // ---- settings ----
  const SF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const LINES = 8;                         // how many top moves the engine finds
  const ELO_MIN = 1400, ELO_MAX = 4000;
  const BOLD_MAX = 60;                     // a bold move may be at most 0.6 pawns worse than the best move
  const SLIP_MAX = 70;                     // a small mistake loses at most 0.7 pawns compared with the best move
  const OBV_DEPTH = 8, OBV_GAP = 150;      // obvious move = top move leads by 1.5 pawns at depth 8
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const S = {
    color: 'w', colorTouched: false, auto: true, elo: 2000,
    pick: '1',                             // '1'..'5' = which ranked move, 'random' = random of top 3
    busy: false, boardEl: null, orient: 'w', timer: null, appliedElo: null,
    analyzedKey: '', sug: null, lastR: null, dead: false,
    dbgN: 0, dbgLast: '', safe: false, theme: 'forest', arrowOn: true, miss: 0,
    opp: { pend: null, n: 0, top1: 0, top3: 0, skipLeft: 4, plain: false },
    mineChk: { n: 0, top1: 0, top3: 0, skipLeft: 4, plain: false },            // the same bot check, for my own moves
    acc: { me: { n: 0, sum: 0 }, opp: { n: 0, sum: 0 }, pend: null, grades: {}, oppGrades: {}, last: null, oppLast: null, prevDrop: { me: 0, opp: 0 } },   // accuracy of both players   // opponent engine-match tracker
    arr: { shape: 'blade', color: '', width: 100, alpha: 85, squares: true, img: '', count: 1 },   // color '' = same as panel colour
    fake: { on: false, name: '', elo: '', pic: '', oname: '', oelo: '', opic: '' },
    real: { me: { name: '', pic: '' }, opp: { name: '', pic: '' } }
  };
  let worker = null, lineCb = null, failCb = null;

  // ---- panel UI ----
  const style = document.createElement('style');
  style.textContent = `
    #chint{--a:#3ddc97;--a2:#17694a;--rgb:61,220,151;
      position:fixed;right:16px;bottom:16px;width:420px;max-width:calc(100vw - 32px);z-index:2147483647;color:#e3e5eb;background:#15161b;
      border:1px solid #23252d;border-radius:12px;overflow:hidden;font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;
      box-shadow:0 10px 28px rgba(0,0,0,.45);user-select:none}
    #chint[data-theme=water]{--a:#4db8ff;--a2:#17568a;--rgb:77,184,255}
    #chint[data-theme=flame]{--a:#ff7a3d;--a2:#a33a12;--rgb:255,122,61}
    #chint[data-theme=thunder]{--a:#ffd23f;--a2:#8a6a00;--rgb:255,210,63}
    #chint[data-theme=mist]{--a:#4fe0d0;--a2:#12706a;--rgb:79,224,208}
    #chint[data-theme=purple]{--a:#a78bfa;--a2:#4c3a99;--rgb:167,139,250}
    #chint .hd{display:flex;justify-content:space-between;align-items:center;padding:7px 12px 5px;cursor:move}
    #chint .hd b{color:#fff;font-size:14px;font-weight:600}
    #chint .hd b u{text-decoration:none;color:var(--a)}
    #chint .hd em{font-style:normal;color:#666a76;font-size:11px;margin-left:8px}
    #chint .hd em.tier{background:#2a2d37;color:#c9ccd6;border-radius:999px;padding:2px 8px;font-weight:600;letter-spacing:.5px}
    #chint select:disabled,#chint input:disabled,#chint button:disabled{opacity:.4;cursor:not-allowed}
    #chint .lockn{grid-column:1/-1;color:#8a8e9b;font-size:12px;margin-bottom:8px}
    /* premium skin */
    #chint.prem{background:linear-gradient(165deg,#191a22 0%,#101116 60%);border-color:rgba(var(--rgb),.55);
      box-shadow:0 0 0 1px rgba(var(--rgb),.18),0 0 26px rgba(var(--rgb),.22),0 12px 34px rgba(0,0,0,.6)}
    #chint.prem::before{content:"";display:block;height:3px;background:linear-gradient(90deg,transparent,var(--a),#fff,var(--a),transparent);
      background-size:200% 100%;animation:ch-shine 4s linear infinite}
    @keyframes ch-shine{to{background-position:-200% 0}}
    #chint.prem .hd em.tier{background:linear-gradient(90deg,#f6d365,#fda085);color:#1a1205}
    #chint.prem .box{background:linear-gradient(160deg,rgba(var(--rgb),.14),#1b1d23 55%);border:1px solid rgba(var(--rgb),.3)}
    #chint.prem .big{background:linear-gradient(90deg,var(--a),#fff);-webkit-background-clip:text;background-clip:text;color:transparent}
    #chint.prem .side button.act{background:linear-gradient(90deg,rgba(var(--rgb),.28),rgba(var(--rgb),.08))}
    #chint.prem .list div.pick{background:linear-gradient(90deg,rgba(var(--rgb),.26),transparent)}
    #chint.prem .bar i{background:linear-gradient(90deg,#fff,var(--a))}
    #chint .wrap{display:block}
    #chint .side{display:flex;gap:4px;padding:0 10px 8px;border-bottom:1px solid #1f2128}
    #chint .side button{flex:1;text-align:center;padding:5px 4px;background:none;border:0;border-radius:7px;
      color:#8a8e9b;font:inherit;cursor:pointer}
    #chint .side button:hover{color:#d5d7de}
    #chint .side button.act{color:var(--a);background:rgba(var(--rgb),.12);font-weight:600}
    #chint .pg{padding:9px 12px 11px;display:none}
    #chint .pg.show{display:block}
    #chint .pg.show.two{column-count:2;column-gap:20px}
    #chint .pg.show.cols{display:grid;grid-template-columns:1fr 1fr;gap:0 20px;align-items:center;column-count:auto}
    #chint .pg .row,#chint .pg .note,#chint .pg .list div{break-inside:avoid}
    #chint .pg .row:first-child,#chint .col .row:first-child{margin-top:0}
    #chint .pg>.sec{column-span:all}
    #chint .gb{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;color:#fff;font-size:10px;font-weight:800;margin-right:6px;vertical-align:-3px}
    #chint .ahd{grid-column:1/-1;margin:4px 0 8px;font-weight:800;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--a);display:flex;align-items:baseline;gap:8px}
    #chint .ahd:not(:first-child){margin-top:14px}
    #chint .ahd span{font-weight:500;font-size:11px;letter-spacing:0;text-transform:none;color:#8a8e9b}
    #chint .acard{text-align:center;padding:7px 6px 7px;border-radius:14px;border:1px solid rgba(var(--rgb),.28);background:radial-gradient(120% 90% at 50% 0%,rgba(var(--rgb),.16),rgba(20,21,27,.2) 70%);box-shadow:inset 0 1px 0 rgba(255,255,255,.05)}
    #chint .acard .who{font-size:12px;color:#c9ccd6;font-weight:600}
    #chint .ring{--p:0;--c:var(--a);width:74px;height:74px;border-radius:50%;margin:5px auto 4px;display:grid;place-items:center;background:conic-gradient(var(--c) calc(var(--p)*1%),rgba(255,255,255,.07) 0);filter:drop-shadow(0 0 10px rgba(var(--rgb),.35))}
    #chint .ring>div{width:60px;height:60px;border-radius:50%;background:#14151b;display:grid;place-items:center;font-weight:800;font-size:15px;color:#fff;font-variant-numeric:tabular-nums}
    #chint .abtn{grid-column:1/-1;margin-top:9px;padding:8px;border:0;border-radius:10px;font:inherit;font-weight:800;color:#0b0e14;cursor:pointer;background:linear-gradient(90deg,var(--a),#fff 160%);box-shadow:0 4px 18px rgba(var(--rgb),.35)}
    #chint .abtn:hover{filter:brightness(1.1)}
    #chint .sec{color:#8a8e9b;font-size:12px;font-weight:600;margin:0 0 6px}
    #chint .row{display:flex;gap:8px;margin:8px 0;align-items:center;min-height:26px}
    #chint .lbl{flex:1;color:#e3e5eb;white-space:nowrap}
    #chint .lbl span{color:#8a8e9b;margin-left:4px;font-variant-numeric:tabular-nums}
    #chint .btn{flex:1;background:#22242c;color:#d5d7de;border:0;border-radius:7px;padding:6px 9px;white-space:nowrap;cursor:pointer;font:inherit}
    #chint .btn:hover{background:#2a2d37}
    #chint .btn.on{background:rgba(var(--rgb),.18);color:var(--a);font-weight:600}
    #chint button.x{padding:0 6px;background:none;border:0;color:#666a76;cursor:pointer;font:inherit;font-size:16px;line-height:1}
    #chint button.x:hover{color:#fff}
    #chint .tg{flex:none;width:34px;height:20px;border-radius:10px;background:#2a2d37;border:0;position:relative;cursor:pointer;padding:0;transition:background .12s}
    #chint .tg::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#8a8e9b;transition:left .12s,background .12s}
    #chint .tg.on{background:var(--a)}
    #chint .tg.on::after{left:17px;background:#fff}
    #chint select,#chint .txt{flex:none;width:126px;box-sizing:border-box;background:#22242c;color:#d5d7de;border:1px solid transparent;border-radius:7px;padding:5px 8px;font:inherit}
    #chint .txt{user-select:text}
    #chint select:focus,#chint .txt:focus{outline:0;border-color:var(--a)}
    #chint input[type=color]{flex:none;width:34px;height:26px;padding:0;border:0;border-radius:7px;background:none;cursor:pointer}
    #chint input[type=range]{flex:none;width:112px;accent-color:var(--a)}
    #chint .val{width:40px;text-align:right;color:#d5d7de;font-variant-numeric:tabular-nums}
    #chint .fprev{width:26px;height:26px;border-radius:50%;object-fit:cover;background:#22242c;flex:none}
    #chint .fprev:not([src]){visibility:hidden}
    #chint .row .btn{flex:none}
    #chint .row .btn[data-c],#chint #ch-now,#chint #ch-clear{flex:1}
    #chint .opp{color:#a0a4b0;font-size:12px;white-space:pre-line;line-height:1.35;margin-top:4px}
    #chint .opp b{color:#fff}
    #chint .box{background:#1b1d23;border-radius:10px;padding:9px 11px;margin-bottom:6px;cursor:pointer}
    #chint .big{font-size:23px;font-weight:700;text-align:center;color:var(--a);line-height:1.2}
    #chint .sub{text-align:center;color:#a0a4b0;font-size:13px}
    #chint .sub:empty{display:none}
    #chint .note{color:#8a8e9b;font-size:12px;margin-top:8px}
    #chint .bar{height:8px;border-radius:4px;background:#3a3d48;overflow:hidden;margin:10px 0 8px}
    #chint .bar i{display:block;height:100%;width:50%;background:#f0f0f3;transition:width .3s}
    #chint .win{text-align:center;color:#fff;font-weight:600;font-size:14px;white-space:pre-line;line-height:1.3;margin-bottom:2px}
    #chint .list{font-variant-numeric:tabular-nums}
    #chint .list div{display:flex;gap:7px;padding:3px 8px;border-radius:7px;cursor:pointer}
    #chint .list div:hover{background:#ffffff0a}
    #chint .list div.pick{background:rgba(var(--rgb),.14);color:var(--a);font-weight:600}
    #chint .list .n{width:22px;color:#666a76;font-weight:400}
    #chint .list .m{flex:1}
    #chint-arrow{position:fixed;pointer-events:none;z-index:2147483646}`;

  const panel = document.createElement('div');
  panel.id = 'chint';
  panel.innerHTML = `
    <div class="hd"><span><b>Chess <u>Hints</u></b><em>Right Shift hides</em></span><span><button class="x" id="ch-min">\u2013</button><button class="x" id="ch-x">\u00d7</button></span></div>
    <div class="wrap" id="ch-body">
      <div class="side">
        <button data-tab="main" class="act">Main</button>
        <button data-tab="config">Settings</button>
        <button data-tab="acc">Accuracy</button>
        <button data-tab="profile">Profile</button>
      </div>
      <div class="pg show cols" data-pg="main" style="align-items:start">
        <div class="col">
          <div class="box" id="ch-hero" title="Click to think again">
            <div class="big" id="ch-best">\u2013</div>
            <div class="sub" id="ch-eval"></div>
            <div class="bar"><i id="ch-barw"></i></div>
            <div class="win" id="ch-win">Score shows on your turn</div>
            <div class="sub" id="ch-mat"></div>
          </div>
          <div class="sub" id="ch-status">Starting engine\u2026</div>
          <div class="sub" id="ch-dbg" style="font-size:10px;word-break:break-all"></div>
        </div>
        <div class="col">
          <div class="list" id="ch-list"></div>
          <div class="row"><span class="lbl">Auto-suggest</span><button class="tg on" id="ch-auto"></button></div>
        </div>
        <div style="grid-column:1/-1;margin-top:8px;border-top:1px solid #23252d;padding-top:7px">
          <div class="sub" id="ch-plan" style="text-align:left;line-height:1.5"></div>
          <div id="ch-last" style="margin-top:4px;font-weight:700;font-size:12px;line-height:1.6"></div>
        </div>
      </div>
      <div class="pg two" data-pg="config">
        <div class="row"><span class="lbl">Arrow</span><button class="tg on" id="ch-arr"></button></div>
        <div class="row"><span class="lbl">Shape</span><select id="ch-ashape">
          <option value="blade">Blade</option>
          <option value="arrow">Classic</option>
          <option value="line">Line</option>
          <option value="dot">Dot</option>
          <option value="none">Squares</option>
          <option value="img">Your image</option>
          <option value="stamp">Image on target</option>
        </select></div>
        <div class="row" id="ch-aimgrow"><span class="lbl">Image</span><img class="fprev" id="ch-aimgp" alt=""><button class="btn" id="ch-aimgu">Upload</button></div>
        <div class="row"><span class="lbl">Arrows</span><select id="ch-acount">
          <option value="1">1 (best only)</option>
          <option value="2">Top 2</option>
          <option value="3">Top 3</option>
          <option value="5">Top 5</option>
        </select></div>
        <div class="row"><span class="lbl">Colour</span><input id="ch-acol" type="color" value="#3ddc97"></div>
        <div class="row"><span class="lbl">Size</span><input id="ch-aw" type="range" min="40" max="220" step="10" value="100"></div>
        <div class="row"><span class="lbl">Theme</span><select id="ch-theme">
          <option value="forest">Green</option>
          <option value="water">Blue</option>
          <option value="flame">Orange</option>
          <option value="thunder">Gold</option>
          <option value="mist">Teal</option>
          <option value="purple">Purple</option>
        </select></div>
        <div class="row"><span class="lbl">Side</span><select id="ch-side">
          <option value="auto">Auto</option>
          <option value="w">White</option>
          <option value="b">Black</option>
        </select></div>
        <div class="row"><span class="lbl">Opening as White</span><select id="ch-opw"></select></div>
        <div class="row"><span class="lbl">Opening as Black</span><select id="ch-opb"></select></div>
        <div class="row"><span class="lbl">My own line</span><input id="ch-opc" type="text" placeholder="e2e4 e7e5 g1f3 ..." style="width:150px;background:#22242c;color:#e3e5eb;border:1px solid #2a2d38;border-radius:6px;padding:3px 6px;font:inherit"></div>
        <div class="row"><span class="lbl">Show</span><select id="ch-pick">
          <option value="1">Best move</option>
          <option value="2">2nd best</option>
          <option value="3">3rd best</option>
          <option value="4">4th best</option>
          <option value="5">5th best</option>
          <option value="bold">Bold move</option>
          <option value="random">Random top 3</option>
        </select></div>
        <div class="row"><span class="lbl">Skill <span id="ch-elov">2000</span></span><input id="ch-elo" type="range" min="1400" max="4000" step="10" value="2000"></div>
        <div class="row"><span class="lbl">Mistakes <span id="ch-missv">0%</span></span><input id="ch-miss" type="range" min="0" max="50" step="5" value="0"></div>
        <input id="ch-aimgf" type="file" accept="image/*" style="display:none">
      </div>
      <div class="pg cols" data-pg="acc" style="align-items:start">
        <div class="ahd">Accuracy <span>100% = the best move every time</span></div>
        <div class="acard"><div class="who">You</div><div class="ring" id="cha-mer"><div id="cha-me">\u2013</div></div><div class="sub" id="cha-men">no moves yet</div></div>
        <div class="acard"><div class="who">Opponent</div><div class="ring" id="cha-opr"><div id="cha-op">\u2013</div></div><div class="sub" id="cha-opn">no moves yet</div></div>
        <div class="sub" id="ch-tally" style="grid-column:1/-1;margin-top:8px;line-height:1.7">Move grades show here.</div>
        <div class="ahd">Bot check <span>how often the engine's top move was played</span></div>
        <div class="acard"><div class="who">You</div><div class="ring" id="chb-mer"><div id="chb-me">\u2013</div></div><div class="sub" id="chb-men">no moves yet</div></div>
        <div class="acard"><div class="who">Opponent</div><div class="ring" id="chb-opr"><div id="chb-op">\u2013</div></div><div class="sub" id="chb-opn">no moves yet</div></div>
        <div class="sub" style="grid-column:1/-1;margin-top:8px">A real person is usually 30\u201350%. High match and high accuracy together point to an engine.</div>
        <button class="abtn" id="ch-lumi" title="Copies this game's moves and opens Lumichess for a deep review">Check game on Lumichess</button>
        <div class="sub" id="ch-lumin" style="grid-column:1/-1"></div>
      </div>
      <div class="pg cols" data-pg="profile" style="align-items:start">
        <div class="col">
        <div class="sec">You</div>
        <div class="row"><input class="txt" data-f="name" type="text" maxlength="25" placeholder="Name" style="flex:1"></div>
        <div class="row"><input class="txt" data-f="elo" type="number" min="0" max="9999" placeholder="Elo" style="flex:1"></div>
        <div class="row"><span class="lbl">Picture</span><img class="fprev" data-p="pic" alt=""><button class="btn" data-up="pic">Upload</button></div>
        </div>
        <div class="col">
        <div class="sec">Opponent</div>
        <div class="row"><input class="txt" data-f="oname" type="text" maxlength="25" placeholder="Name" style="flex:1"></div>
        <div class="row"><input class="txt" data-f="oelo" type="number" min="0" max="9999" placeholder="Elo" style="flex:1"></div>
        <div class="row"><span class="lbl">Picture</span><img class="fprev" data-p="opic" alt=""><button class="btn" data-up="opic">Upload</button></div>
        </div>
        <div class="row" style="grid-column:1/-1"><span class="lbl">Fake profile (only you see it)</span><button class="tg" id="ch-fk"></button></div>
        <input id="ch-ffile" type="file" accept="image/*" style="display:none">
      </div>
    </div>`;
  document.documentElement.append(style, panel);

  // arrow overlay drawn on top of the board (clicks pass straight through it)
  const arrow = document.createElementNS(SVG_NS, 'svg');
  arrow.id = 'chint-arrow';
  arrow.style.display = 'none';
  document.documentElement.append(arrow);

  const $ = id => panel.querySelector('#' + id) || document.createElement('i');   // missing control = harmless dummy
  const setStatus = t => { $('ch-status').textContent = t; };
  const paintColor = () => panel.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', b.dataset.c === S.color));
  const paintAuto = () => {
    $('ch-auto').classList.toggle('on', S.auto);
  };

  // drag by header
  let drag = null;
  const mm = e => { if (!drag) return; panel.style.left = (e.clientX - drag.dx) + 'px'; panel.style.top = (e.clientY - drag.dy) + 'px'; panel.style.right = panel.style.bottom = 'auto'; };
  const mu = () => { drag = null; };
  panel.querySelector('.hd').addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    const r = panel.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
  });
  window.addEventListener('mousemove', mm);
  window.addEventListener('mouseup', mu);

  // Right Shift hides / shows the whole menu
  const onKey = e => { if (e.code === 'ShiftRight') panel.style.display = panel.style.display === 'none' ? '' : 'none'; };
  window.addEventListener('keydown', onKey);
  const onResize = () => { if (S.sug) drawArrow(S.sug.move); };
  window.addEventListener('resize', onResize);

  window.__chessHints = {
    S,
    destroy() {
      S.dead = true;
      clearInterval(S.timer);
      window.removeEventListener('mousemove', mm);
      window.removeEventListener('mouseup', mu);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey);
      if (worker) worker.terminate();
      restoreFake();
      panel.remove(); arrow.remove(); badge.remove(); badge2.remove(); better.remove(); style.remove(); window.__chessHints = null;
    }
  };

  // ---- board reading (chess.com) ----
  const squareOf = el => {
    const sq = [...el.classList].find(x => /^square-\d{2}$/.test(x));
    return sq ? String.fromCharCode(96 + +sq[7]) + sq[8] : null;
  };

  function readBoard() {
    const cb = document.querySelector('wc-chess-board, chess-board');
    if (!cb) return null;
    S.boardEl = cb;
    S.orient = cb.classList.contains('flipped') ? 'b' : 'w';
    const pieces = {};
    for (const p of cb.querySelectorAll('.piece')) {
      const code = [...p.classList].find(x => /^[wb][pnbrqk]$/.test(x));
      const sq = squareOf(p);
      if (!code || !sq) continue;
      pieces[sq] = code[0] === 'w' ? code[1].toUpperCase() : code[1];
    }
    return pieces;
  }

  // Who made the last move? Uses chess.com's last-move highlight. Returns 'w', 'b', or null if unknown.
  function lastMover(b) {
    const cb = document.querySelector('wc-chess-board, chess-board');
    if (!cb) return null;
    for (const h of cb.querySelectorAll('.highlight')) {
      const sq = squareOf(h);
      const p = sq && b[sq];
      if (p) return p === p.toUpperCase() ? 'w' : 'b';
    }
    return null;
  }

  // true = my turn, false = opponent's turn, null = can't tell
  function isMyTurn(b) {
    const lm = lastMover(b);
    if (lm) return lm !== S.color;
    if (placementOf(b) === START) return S.color === 'w';
    return null;
  }

  function placementOf(b) {
    if (!b) return '';
    const rows = [];
    for (let r = 8; r >= 1; r--) {
      let row = '', e = 0;
      for (let f = 0; f < 8; f++) {
        const p = b[String.fromCharCode(97 + f) + r];
        if (!p) e++; else { if (e) { row += e; e = 0; } row += p; }
      }
      if (e) row += e;
      rows.push(row);
    }
    return rows.join('/');
  }

  function fenFor(b, side) {
    // castling rights approximated from king/rook home squares
    let c = '';
    if (b.e1 === 'K') { if (b.h1 === 'R') c += 'K'; if (b.a1 === 'R') c += 'Q'; }
    if (b.e8 === 'k') { if (b.h8 === 'r') c += 'k'; if (b.a8 === 'r') c += 'q'; }
    return `${placementOf(b)} ${side} ${c || '-'} - 0 1`;
  }

  // ---- Stockfish engine (runs in a worker) ----
  function engineInit() {
    return new Promise((resolve, reject) => {
      if (worker) { try { worker.terminate(); } catch (e) {} }
      worker = null; lineCb = null; failCb = null; S.appliedElo = null;
      let w;
      try {
        const url = URL.createObjectURL(new Blob([`importScripts("${SF_URL}")`], { type: 'text/javascript' }));
        w = new Worker(url);
      } catch (e) { return reject(e); }
      const t = setTimeout(() => reject(new Error('engine did not start')), 20000);
      w.onmessage = e => { S.dbgN++; S.dbgLast = String(e.data).slice(0, 70); if (lineCb) lineCb(String(e.data)); };
      w.onerror = e => {
        const err = new Error(e.message || 'engine crashed');
        clearTimeout(t); reject(err);
        if (failCb) failCb(err);
      };
      lineCb = l => {
        if (!l.startsWith('uciok')) return;
        lineCb = l2 => {
          if (!l2.startsWith('readyok')) return;
          lineCb = null;
          clearTimeout(t);
          w.postMessage('setoption name MultiPV value ' + LINES);
          worker = w;
          resolve();
        };
        w.postMessage('isready');
      };
      w.postMessage('uci');
    });
  }

  // Skill slider -> Stockfish "Skill Level" 0..20 (1400 = level 0, 4000 = level 20, full strength)
  function applyStrength() {
    if (S.appliedElo === S.elo) return;
    S.appliedElo = S.elo;
    const skill = Math.round((S.elo - ELO_MIN) / (ELO_MAX - ELO_MIN) * 20);
    worker.postMessage('setoption name Skill Level value ' + skill);
  }

  // Think time grows with skill: ~0.8s at 1400, ~3s at 4000
  const thinkMs = () => Math.min(3000, Math.round(800 + (S.elo - ELO_MIN) * 0.85));

  // Returns { best, depth, cands } \u2014 cands = top moves in order, each with cp/mate score.
  // Rejects if the engine crashes or gives no answer in time, so the panel can never stay on "Thinking".
  // safe = plain search: one line, no skill option, fixed depth (used after a failed normal search)
  function analyze(fen, safe, msOverride) {
    return new Promise((resolve, reject) => {
      if (safe) {
        worker.postMessage('setoption name MultiPV value 1');
        S.appliedElo = S.elo;               // skip the Skill Level option
      } else applyStrength();
      const ms = msOverride || thinkMs();
      S.dbgN = 0; S.dbgLast = '';
      const pvs = {};
      let obvious = false;
      const val = p => p.cp != null ? p.cp : (p.mate > 0 ? 10000 : -10000);
      const done = () => { clearTimeout(t); lineCb = null; failCb = null; };
      const t = setTimeout(() => { done(); reject(new Error('engine gave no answer')); }, ms + 5000);
      failCb = err => { done(); reject(err); };
      lineCb = line => {
        if (line.startsWith('info') && line.includes(' pv ')) {
          const mp = /multipv (\d+)/.exec(line);
          const k = mp ? +mp[1] : 1;
          const d = /depth (\d+)/.exec(line), cp = /score cp (-?\d+)/.exec(line), mt = /score mate (-?\d+)/.exec(line);
          const p = pvs[k] || (pvs[k] = {});
          if (d) p.depth = +d[1];
          if (cp) { p.cp = +cp[1]; p.mate = null; }
          if (mt) { p.mate = +mt[1]; p.cp = null; }
          p.pv = line.split(' pv ')[1].trim().split(' ');
          p.move = p.pv[0];
          // obvious move: only one legal move, or the top move is 1.5+ pawns better than the next one.
          // Stop thinking and answer right away.
          const p1 = pvs[1], p2 = pvs[2];
          if (PREM && !obvious && !safe && p1 && p1.depth >= OBV_DEPTH &&
              (p2 ? p2.depth === p1.depth && val(p1) - val(p2) >= OBV_GAP : p1.depth > OBV_DEPTH)) {
            obvious = true;
            worker.postMessage('stop');
          }
        } else if (line.startsWith('bestmove')) {
          done();
          const cands = [];
          for (let k = 1; k <= LINES; k++) {
            const p = pvs[k];
            if (p && p.move && !cands.some(c => c.move === p.move)) cands.push({ move: p.move, cp: p.cp, mate: p.mate, pv: p.pv });
          }
          cands.sort((x, y) => val(y) - val(x));          // best score first
          resolve({ best: line.split(' ')[1], depth: (pvs[1] || {}).depth || 0, cands, obvious });
        }
      };
      worker.postMessage('position fen ' + fen);
      worker.postMessage(safe ? 'go depth 10' : 'go depth 18 movetime ' + ms);
    });
  }

  // How attacking a move is: captures, charging forward and closing in on the enemy king score high.
  const PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  function boldness(b, move) {
    const from = move.slice(0, 2), to = move.slice(2, 4), p = b[from];
    if (!p) return 0;
    const white = p === p.toUpperCase(), t = p.toLowerCase();
    let sc = 0;
    if (b[to]) sc += 3 + PVAL[b[to].toLowerCase()];                       // capture
    const adv = (+to[1] - +from[1]) * (white ? 1 : -1);
    sc += adv * 0.5;                                                       // moving up the board
    const ek = Object.keys(b).find(q => b[q] === (white ? 'k' : 'K'));
    if (ek && t !== 'k') {
      const d = q => Math.max(Math.abs(q.charCodeAt(0) - ek.charCodeAt(0)), Math.abs(+q[1] - +ek[1]));
      sc += (d(from) - d(to)) * 0.6 + (d(to) <= 2 ? 1.5 : 0);              // closing in on the king
    }
    if (t === 'k') sc -= 2;                                                // king moves and castling are quiet
    if (move.length > 4) sc += 3;                                          // promotion
    return sc;
  }

  // Which move to show, based on the Move setting.
  function pickIndex(r) {
    const n = r.cands.length;
    if (!n) return -1;
    r.slip = -1; r.bold = -1;
    // small mistake: sometimes show a slightly worse move instead of the best one.
    // Never when the move is obvious, when there is a forced mate, or when the worse move would lose more than SLIP_MAX.
    if (S.pick === '1' && S.miss > 0 && !r.obvious && r.cands[0].cp != null && Math.random() * 100 < S.miss) {
      const top = r.cands[0].cp, ok = [];
      r.cands.forEach((c, i) => { if (i && c.cp != null && top - c.cp > 0 && top - c.cp <= SLIP_MAX) ok.push(i); });
      if (ok.length) return (r.slip = ok[Math.floor(Math.random() * ok.length)]);
    }
    // bold: among the moves that are nearly as good as the best one, take the most attacking
    if (S.pick === 'bold') {
      const top = r.cands[0];
      if (top.cp == null || !r.board) return 0;                 // forced mate (or no board): just play the best
      let best = 0, bestScore = -1e9;
      r.cands.forEach((c, i) => {
        if (c.cp == null || top.cp - c.cp > BOLD_MAX) return;
        const sc = boldness(r.board, c.move) - (top.cp - c.cp) / 100;
        if (sc > bestScore) { bestScore = sc; best = i; }
      });
      if (boldness(r.board, r.cands[best].move) >= 2) r.bold = best;
      return best;
    }
    if (S.pick === 'random') return Math.floor(Math.random() * Math.min(3, n));
    return Math.min(+S.pick, n) - 1;          // if there are fewer moves than asked, use the last one
  }

  // ---- display ----
  const moveText = m => m.slice(0, 2) + ' \u2192 ' + m.slice(2, 4) + (m.length > 4 ? ' =' + m[4].toUpperCase() : '');
  const scoreText = c => c.mate != null ? (c.mate > 0 ? 'M' : '-M') + Math.abs(c.mate)
    : c.cp != null ? (c.cp > 0 ? '+' : '') + (c.cp / 100).toFixed(2) : '';
  const rankText = i => ['Best', '2nd', '3rd', '4th', '5th'][i] || (i + 1) + 'th';

  // The plan: what the engine expects after the shown move, in order.
  function showPlan(c) {
    const pv = c && c.pv ? c.pv.slice(0, 4) : [];
    $('ch-plan').innerHTML = pv.length < 2 ? '' : '<b>Plan</b> ' + pv.map((m, i) =>
      `<span style="white-space:nowrap">${i ? 'then ' : 'first '}${i % 2 ? 'they' : 'you'} <b>${m.slice(0, 2)}\u2192${m.slice(2, 4)}</b></span>`).join(', ');
  }
  function render(r, idx) {
    const c = r.cands[idx];
    showPlan(c);
    const big = $('ch-best');
    big.textContent = c ? moveText(c.move) : '\u2013';
    big.classList.remove('cut'); void big.offsetWidth; if (c) big.classList.add('cut');
    $('ch-hero').classList.toggle('cut', !!c);
    $('ch-eval').textContent = c ? `${r.obvious && idx === 0 ? 'Obvious move \u00b7 ' : ''}${idx === r.slip ? 'Small mistake \u00b7 ' : ''}${idx === r.bold ? 'Bold \u00b7 ' : ''}${rankText(idx)} move \u00b7 ${scoreText(c)}` : '';
    $('ch-list').innerHTML = r.cands.slice(0, PREM ? Math.max(5, idx + 1) : 1).map((m, i) =>
      `<div data-i="${i}" class="${i === idx ? 'pick' : ''}"><span class="n"${(S.arr.count || 1) > 1 && i < S.arr.count ? ` style="color:rgb(${rankRgb(i)});font-weight:700"` : ''}>${i + 1}.</span><span class="m">${moveText(m.move)}</span><span>${scoreText(m)}</span></div>`
    ).join('');
  }

  // clicking a move in the list shows that one on the board
  $('ch-list').addEventListener('click', e => {
    const row = e.target.closest('[data-i]');
    if (!row || !S.lastR || !S.sug) return;
    const i = +row.dataset.i;
    S.sug.move = S.lastR.cands[i].move;
    render(S.lastR, i);
    drawArrow(S.sug.move);
  });

  function clearSuggestion() {
    S.sug = null;
    arrow.style.display = 'none';
  }

  // centre of a square, relative to the board's top-left corner
  function local(sq, size) {
    let f = sq.charCodeAt(0) - 97, rk = 8 - Number(sq[1]);
    if (S.orient === 'b') { f = 7 - f; rk = 7 - rk; }
    return { x: (f + 0.5) * size, y: (rk + 0.5) * size };
  }

  const RANK_COL = ['', '77,184,255', '255,176,32', '255,93,143', '176,140,255'];   // colours of the 2nd..5th arrows
  function accentRgb() {
    let col = getComputedStyle(panel).getPropertyValue('--rgb').trim() || '53,201,160';
    const c = S.arr.color;
    if (/^#[0-9a-f]{6}$/i.test(c)) col = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(',');
    return col;
  }
  const rankRgb = i => i > 0 && RANK_COL[i] ? RANK_COL[i] : accentRgb();

  // Draws the chosen move, plus the other top moves when "Arrows" is more than 1 (each with its number).
  function drawArrow(move) {
    if (!move || !S.boardEl || !S.arrowOn) { arrow.style.display = 'none'; return; }
    const r = S.boardEl.getBoundingClientRect(), size = r.width / 8;
    arrow.style.display = '';
    arrow.style.left = r.left + 'px';
    arrow.style.top = r.top + 'px';
    arrow.style.width = r.width + 'px';
    arrow.style.height = r.height + 'px';
    arrow.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
    const cands = S.lastR ? S.lastR.cands : [];
    const n = Math.min(S.arr.count || 1, cands.length);
    const mainIdx = cands.findIndex(c => c.move === move);
    let svg = '';
    if (n > 1) {
      for (let i = n - 1; i >= 0; i--) if (cands[i].move !== move) svg += arrowSvg(cands[i].move, size, rankRgb(i), 0.6, 0.8, i + 1);
      svg += arrowSvg(move, size, mainIdx < n ? rankRgb(mainIdx) : '255,255,255', 1, 1, mainIdx + 1);   // white = a move outside the shown ones
    } else svg = arrowSvg(move, size, accentRgb(), 1, 1, 0);
    arrow.innerHTML = svg;
  }

  // one arrow as SVG. dim = how see-through (1 = normal), thin = thickness factor, label = number badge (0 = none)
  function arrowSvg(move, size, col, dim, thin, label) {
    const a = local(move.slice(0, 2), size), b = local(move.slice(2, 4), size);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const A = S.arr;
    const op = A.alpha / 100 * dim, k = A.width / 100 * thin;
    const kind = ((A.shape === 'img' || A.shape === 'stamp') && !A.img) ? 'blade' : A.shape;   // image shape without a picture: use the blade
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, nx = -uy, ny = ux;
    const fill = `rgba(${col},${op})`;
    let shape = '';
    if (kind === 'blade') {
      const w = size * 0.13 * k, tx = b.x - ux * size * 0.12, ty = b.y - uy * size * 0.12;
      shape = `<polygon points="${a.x + nx * w},${a.y + ny * w} ${tx},${ty} ${a.x - nx * w},${a.y - ny * w}" fill="${fill}"/>
        <circle cx="${a.x}" cy="${a.y}" r="${w}" fill="${fill}"/>`;
    } else if (kind === 'arrow') {
      // shaft from the start square, then a triangle head that ends in the middle of the target square
      const w = size * 0.075 * k, hw = w * 2.6, hl = Math.min(len * 0.6, hw * 1.7);
      const sx = a.x + ux * size * 0.3, sy = a.y + uy * size * 0.3, mx = b.x - ux * hl, my = b.y - uy * hl;
      shape = `<polygon fill="${fill}" points="${sx + nx * w},${sy + ny * w} ${mx + nx * w},${my + ny * w} ${mx + nx * hw},${my + ny * hw} ${b.x},${b.y} ${mx - nx * hw},${my - ny * hw} ${mx - nx * w},${my - ny * w} ${sx - nx * w},${sy - ny * w}"/>`;
    } else if (kind === 'line') {
      shape = `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${fill}" stroke-width="${size * 0.1 * k}" stroke-linecap="round"/>
        <circle cx="${b.x}" cy="${b.y}" r="${size * 0.13 * k}" fill="${fill}"/>`;
    } else if (kind === 'dot') {
      shape = `<circle cx="${b.x}" cy="${b.y}" r="${size * 0.18 * k}" fill="${fill}"/>
        <circle cx="${a.x}" cy="${a.y}" r="${size * 0.4}" fill="none" stroke="${fill}" stroke-width="${size * 0.06 * k}"/>`;
    }
    else if (kind === 'img' && A.img) {
      // your picture stretched from the start square to the target; the top of the picture points at the target
      const w = size * 0.7 * k, h = len + size * 0.35, deg = Math.atan2(ux, -uy) * 180 / Math.PI;
      shape = `<image href="${A.img}" x="${-w / 2}" y="${-len - size * 0.1}" width="${w}" height="${h}" preserveAspectRatio="none"
        opacity="${op}" transform="translate(${a.x},${a.y}) rotate(${deg})"/>`;
    } else if (kind === 'stamp' && A.img) {
      const w = size * 0.9 * k;
      shape = `<image href="${A.img}" x="${b.x - w / 2}" y="${b.y - w / 2}" width="${w}" height="${w}" opacity="${op}"/>`;
    }
    const sq = (A.squares || kind === 'none') ? `
      <rect x="${a.x - size / 2}" y="${a.y - size / 2}" width="${size}" height="${size}" fill="rgba(${col},${op * 0.25})"/>
      <rect x="${b.x - size / 2}" y="${b.y - size / 2}" width="${size}" height="${size}" fill="rgba(${col},${op * 0.4})"/>` : '';
    let badge = '';
    if (label) {
      const bx = b.x - ux * size * 0.42, by = b.y - uy * size * 0.42, br = size * 0.17;
      badge = `<circle cx="${bx}" cy="${by}" r="${br}" fill="rgb(${col})" stroke="#15161b" stroke-width="${size * 0.03}"/>
        <text x="${bx}" y="${by}" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif" font-weight="700"
          font-size="${br * 1.25}" fill="#15161b">${label}</text>`;
    }
    return sq + shape + badge;
  }

  // ---- suggest ----
  const keyOf = b => placementOf(b) + ' ' + S.color + ' ' + S.elo;

  // ---- openings ----
  // Pick an opening and the panel shows its moves while the game stays inside it; after that the engine takes over.
  // Each opening is a few lines of moves from the start position. They are matched by position, not by move order.
  const OPENINGS = {
    w: {
      'Italian Game': ['e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1', 'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8c5 c2c3', 'e2e4 e7e5 g1f3 b8c6 f1c4 f8e7 d2d4'],
      'Ruy Lopez': ['e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3', 'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1', 'e2e4 e7e5 g1f3 b8c6 f1b5 f8c5 c2c3'],
      'Scotch Game': ['e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5', 'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 f8c5 c1e3'],
      'Vienna Game': ['e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4 g1f3', 'e2e4 e7e5 b1c3 b8c6 f1c4 g8f6 d2d3', 'e2e4 e7e5 b1c3 f8c5 g1f3'],
      "King's Gambit": ['e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 h2h4 g5g4 f3e5', 'e2e4 e7e5 f2f4 f8c5 g1f3 d7d6 c2c3', 'e2e4 e7e5 f2f4 d7d5 e4d5'],
      'London System': ['d2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3 c7c5 c2c3 b8c6 b1d2 f8d6 f4g3', 'd2d4 g8f6 c1f4 d7d5 e2e3 c7c5 c2c3', 'd2d4 g8f6 c1f4 g7g6 e2e3 f8g7 g1f3 e8g8 f1e2', 'd2d4 d7d5 c1f4 c7c5 e2e3 b8c6 c2c3'],
      "Queen's Gambit": ['d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3', 'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4', 'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3', 'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3', 'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3'],
      'English Opening': ['c2c4 e7e5 b1c3 g8f6 g2g3 d7d5 c4d5 f6d5 f1g2', 'c2c4 g8f6 b1c3 e7e6 e2e4', 'c2c4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2']
    },
    b: {
      'Sicilian Defense': ['e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6', 'e2e4 c7c5 b1c3 b8c6 g2g3 g7g6', 'e2e4 c7c5 c2c3 g8f6 e4e5 f6d5', 'e2e4 c7c5 g1f3 d7d6 f1b5 c8d7', 'e2e4 c7c5 d2d4 c5d4'],
      'French Defense': ['e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 f8e7', 'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3 d8b6', 'e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3 g8f6', 'e2e4 e7e6 d2d4 d7d5 b1d2 g8f6'],
      'Caro-Kann': ['e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6', 'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6', 'e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4 g8f6'],
      'Scandinavian': ['e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c7c6', 'e2e4 d7d5 e4e5 c8f5'],
      'e4 e5 Classical': ['e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6', 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7', 'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6', 'e2e4 e7e5 f2f4 e5f4', 'e2e4 e7e5 b1c3 g8f6'],
      "King's Indian": ['d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5', 'd2d4 g8f6 g1f3 g7g6 c1f4 f8g7 e2e3 e8g8', 'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6', 'c2c4 g8f6 b1c3 g7g6'],
      'Slav Defense': ['d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5', 'd2d4 d7d5 c1f4 g8f6 e2e3 c7c5', 'd2d4 d7d5 g1f3 g8f6 c2c4 c7c6'],
      "Queen's Gambit Declined": ['d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8', 'd2d4 d7d5 c2c4 e7e6 g1f3 g8f6', 'd2d4 d7d5 c1f4 g8f6 e2e3 e7e6'],
      'Dutch Defense': ['d2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 f8e7', 'd2d4 f7f5 c2c4 g8f6 b1c3 e7e6']
    }
  };
  function bookStart() {
    const b = {};
    START.split('/').forEach((row, ri) => {
      let f = 0;
      for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { b[String.fromCharCode(97 + f) + (8 - ri)] = ch; f++; } }
    });
    return b;
  }
  function bookApply(b, m) {
    const from = m.slice(0, 2), to = m.slice(2, 4), p = b[from];
    if (!p) return false;
    delete b[from];
    if (p.toLowerCase() === 'k' && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {      // castling: bring the rook over
      const r = from[1], rf = to[0] === 'g' ? 'h' : 'a', rt = to[0] === 'g' ? 'f' : 'd';
      b[rt + r] = b[rf + r]; delete b[rf + r];
    }
    if (p.toLowerCase() === 'p' && from[0] !== to[0] && !b[to]) delete b[to[0] + from[1]];        // en passant
    b[to] = m[4] ? (p === p.toUpperCase() ? m[4].toUpperCase() : m[4]) : p;
    return true;
  }
  // position -> the opening's move there, for the side given
  function buildBook(lines, col) {
    const map = {};
    for (const line of lines) {
      const b = bookStart(), moves = line.trim().split(/\s+/).filter(m => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m));
      for (let i = 0; i < moves.length; i++) {
        if ((i % 2 === 0 ? 'w' : 'b') === col) { const k = placementOf(b); if (!map[k]) map[k] = moves[i]; }
        if (!bookApply(b, moves[i])) break;
      }
    }
    return map;
  }
  const BOOK = { w: '', b: '', custom: '', map: {}, name: '', forCol: '' };
  function bookMove(b) {
    const col = S.color;
    if (BOOK.forCol !== col + BOOK[col] + BOOK.custom) {
      BOOK.forCol = col + BOOK[col] + BOOK.custom;
      const own = BOOK.custom.trim();
      BOOK.name = own ? 'your own line' : BOOK[col];
      BOOK.map = own ? buildBook([own], col) : BOOK[col] && OPENINGS[col][BOOK[col]] ? buildBook(OPENINGS[col][BOOK[col]], col) : {};
    }
    const m = BOOK.map[placementOf(b)];
    return m && b[m.slice(0, 2)] && isCol(b[m.slice(0, 2)], col) ? m : '';
  }

  async function suggest(force) {
    if (S.busy || !worker) return;
    const b = readBoard();
    if (!b) { setStatus('No board found on this page'); return; }
    const key = keyOf(b);
    if (!force && key === S.analyzedKey) return;
    S.busy = true;
    S.analyzedKey = key;
    setStatus('Thinking\u2026');
    try {
      let r;
      try {
        r = await analyze(fenFor(b, S.color), S.safe);
        $('ch-dbg').textContent = '';
      } catch (e) {
        // engine stuck or crashed: start a fresh one and retry with the plain search
        const first = `try1: ${S.dbgN} lines, last "${S.dbgLast}"`;
        $('ch-dbg').textContent = first;
        setStatus('Engine stuck \u2013 restarting\u2026');
        await engineInit();
        try {
          r = await analyze(fenFor(b, S.color), true);
          S.safe = true;                    // plain search works here: keep using it
          $('ch-dbg').textContent = first + ' \u00b7 plain search OK';
        } catch (e2) {
          $('ch-dbg').textContent = first + ` \u00b7 try2: ${S.dbgN} lines, last "${S.dbgLast}" \u00b7 ${navigator.hardwareConcurrency}cpu coi=${self.crossOriginIsolated}`;
          throw e2;
        }
      }
      if (S.dead) return;
      const now = readBoard();
      if (!now || keyOf(now) !== key) { setStatus('Position changed \u2013 rethinking'); S.analyzedKey = ''; return; }
      if (!r.cands.length) { clearSuggestion(); S.lastR = null; render({ cands: [], depth: 0 }, -1); setStatus('No legal moves'); return; }
      r.board = b;
      settleAcc(S.acc.opp, 'waitOpp', placementOf(b), r.cands);
      S.acc.pend = { place: placementOf(b), board: { ...b }, cands: r.cands.slice(), plain: S.safe, obvious: !!r.obvious };   // to rate the move I really play
      let idx = pickIndex(r);
      // still inside the chosen opening: show its move instead (added to the list if the engine did not list it)
      const bk = bookMove(b);
      if (bk) {
        idx = r.cands.findIndex(c => c.move === bk);
        if (idx < 0) { r.cands.unshift({ move: bk, cp: r.cands[0].cp, mate: r.cands[0].mate, pv: [bk] }); idx = 0; }
      }
      S.lastR = r;
      showWinning(r.cands[0]);
      S.sug = { key, move: r.cands[idx].move };
      render(r, idx);
      drawArrow(S.sug.move);
      setStatus(bk ? 'Opening move \u00b7 ' + BOOK.name : r.obvious ? 'Obvious move' : 'Ready \u2013 click a move to show it');
    } catch (e) {
      setStatus('Engine error: ' + e.message + ' \u2013 press Suggest now');
      console.error('[chess hints]', e, fenFor(b, S.color));
    } finally { S.busy = false; }
  }

  // ---- who is winning ----
  const PTS = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  // piece points on the board (pawn 1, knight 3, bishop 3, rook 5, queen 9)
  function showMaterial(b) {
    let w = 0, k = 0;
    for (const sq in b) { const p = b[sq]; if (p === p.toUpperCase()) w += PTS[p.toLowerCase()]; else k += PTS[p]; }
    const d = w - k;
    $('ch-mat').textContent = `Pieces: ${w} \u2013 ${k}` + (d ? ` (${d > 0 ? 'White' : 'Black'} +${Math.abs(d)})` : ' (equal)');
  }
  // engine score of the best move, c = { cp, mate } from the side I play
  function showWinning(c) {
    const sign = S.color === 'w' ? 1 : -1;
    let txt, pct;
    if (c.mate != null) {
      const whiteMates = (c.mate > 0) === (sign > 0);
      txt = `${whiteMates ? 'White' : 'Black'} is winning\nmate in ${Math.abs(c.mate)}`;
      pct = whiteMates ? 100 : 0;
    } else {
      const pawns = sign * c.cp / 100;                      // + = good for White
      txt = Math.abs(pawns) < 0.3 ? 'Even game' : `${pawns > 0 ? 'White' : 'Black'} is winning\nby ${Math.abs(pawns).toFixed(1)} points`;
      pct = 50 + 50 * Math.tanh(pawns / 4);
    }
    $('ch-win').textContent = txt;
    $('ch-barw').style.width = pct.toFixed(1) + '%';
  }

  // ---- fake profile: swaps your name / rating / picture on this page only (nothing is sent to chess.com) ----
  function restoreFake() {
    document.querySelectorAll('[data-ch-name]').forEach(e => { e.textContent = e.dataset.chName; delete e.dataset.chName; });
    document.querySelectorAll('[data-ch-elo]').forEach(e => { e.textContent = e.dataset.chElo; delete e.dataset.chElo; });
    document.querySelectorAll('[data-ch-made]').forEach(e => e.remove());
    document.querySelectorAll('img[data-ch-src]').forEach(e => {
      e.src = e.dataset.chSrc; if (e.dataset.chSet) e.srcset = e.dataset.chSet;
      delete e.dataset.chSrc; delete e.dataset.chSet;
    });
  }
  // root = that player's bar next to the board; real = remembered real name / picture of that player
  function applySide(root, name, elo, pic, real) {
    const nameEl = document.querySelector(root + ' [data-user-block-part="username"]');
    if (nameEl && !nameEl.dataset.chName && nameEl.textContent.trim() !== name) real.name = nameEl.textContent.trim();
    const av = document.querySelector(root + ' img.cc-avatar-img');
    if (av && !av.dataset.chSrc && av.src !== pic) real.pic = av.src;

    if (name && real.name) {
      const sel = '[data-user-block-part="username"], [data-test-element="user-tagline-username"], .user-username-component, .sidebar-link-text, .home-username-link';
      for (const e of document.querySelectorAll(sel)) {
        if (e.children.length || e.textContent.trim() !== real.name) continue;
        e.dataset.chName = real.name; e.textContent = name;
      }
    }
    if (elo !== '' && nameEl) {
      const txt = ' (' + elo + ') ';
      let r = nameEl.parentElement.querySelector('[data-user-block-part="rating"]');
      if (!r) {
        r = document.createElement('div');
        r.className = 'cc-text-medium cc-user-rating-white'; r.dataset.userBlockPart = 'rating'; r.dataset.chMade = '1';
        nameEl.after(r);
      }
      if (r.textContent !== txt) { if (!r.dataset.chMade && !r.dataset.chElo) r.dataset.chElo = r.textContent; r.textContent = txt; }
    }
    if (pic && real.pic) {
      for (const e of document.querySelectorAll('img')) {
        if (e.src !== real.pic || e.closest('#chint')) continue;
        e.dataset.chSrc = e.src; if (e.srcset) { e.dataset.chSet = e.srcset; e.removeAttribute('srcset'); }
        e.src = pic;
      }
    }
  }
  function applyFake() {
    const F = S.fake;
    if (!F.on) return;
    applySide('#board-layout-player-bottom', F.name, F.elo, F.pic, S.real.me);
    applySide('#board-layout-player-top', F.oname, F.oelo, F.opic, S.real.opp);
  }
  const saveFake = () => { try { localStorage.setItem('chessHintsFake', JSON.stringify(S.fake)); } catch (e) {} };
  const refreshFake = () => { restoreFake(); saveFake(); applyFake(); };

  // ---- opponent check: how often does the opponent play the engine's top move? ----
  // While the opponent is thinking we ask the engine for its best moves in that position;
  // when the opponent moves we see whether the move was the engine's 1st choice (or in its top 3).
  // It is only a hint: strong players match the engine often, and a short game proves nothing.
  const OPP_MIN = 8;                       // moves needed before the percentage gets a verdict
  const OPP_SKIP = 4;                      // opening moves that are not counted
  const oppColor = () => S.color === 'w' ? 'b' : 'w';
  const isCol = (p, col) => !!p && (p === p.toUpperCase() ? 'w' : 'b') === col;

  // which move turned board `prev` into board `now` for colour col? Returns "e7e5" or null if unclear.
  function moveBetween(prev, now, col) {
    const from = [], to = [];
    for (const sq in prev) if (isCol(prev[sq], col) && now[sq] !== prev[sq]) from.push(sq);
    for (const sq in now) if (isCol(now[sq], col) && prev[sq] !== now[sq]) to.push(sq);
    const kingFrom = from.find(sq => prev[sq].toLowerCase() === 'k');
    if (kingFrom) { const kingTo = to.find(sq => now[sq].toLowerCase() === 'k'); return kingTo ? kingFrom + kingTo : null; }
    return from.length === 1 && to.length === 1 ? from[0] + to[0] : null;
  }

  // Bot check for both players: how often the move was the engine's first choice.
  function showOpp() {
    const one = (o, id) => {
      const big = id, small = id + 'n', ring = $(id + 'r');
      if (!o.n) {
        $(big).textContent = '\u2013'; ring.style.setProperty('--p', 0);
        $(small).textContent = o.skipLeft > 0 ? `skipping the opening (${OPP_SKIP - o.skipLeft}/${OPP_SKIP})` : 'no countable move yet';
        return;
      }
      const p1 = Math.round(o.top1 / o.n * 100), p3 = Math.round(o.top3 / o.n * 100);
      // shown from the first counted move, but it means little until OPP_MIN moves are in
      const hot = p1 >= 75 && o.n >= 15;
      const word = o.n < OPP_MIN ? `too early to say (${o.n}/${OPP_MIN})` : hot ? 'very engine-like' : p1 >= 60 ? 'strong play' : 'looks normal';
      $(big).textContent = p1 + '%';
      ring.style.setProperty('--p', p1);
      ring.style.setProperty('--c', hot ? '#ff5d5d' : p1 >= 60 && o.n >= OPP_MIN ? '#ffd23f' : 'var(--a)');
      $(small).textContent = (o.plain ? '' : `${p3}% in top 3 \u00b7 `) + `${o.n} moves \u00b7 ${word}`;
    };
    one(S.mineChk, 'chb-me'); one(S.opp, 'chb-op');
  }

  // opponent to move: get the engine's view of this position (once per position)
  function watchOpp(b) {
    const place = placementOf(b), o = S.opp;
    if (o.pend && o.pend.place === place) return;
    const pend = o.pend = { place, board: { ...b }, cands: null, obvious: false, done: false, plain: S.safe };
    S.busy = true;
    analyze(fenFor(b, oppColor()), S.safe, 700)
      .then(r => { pend.cands = r.cands; pend.obvious = r.obvious; settleAcc(S.acc.me, 'waitMe', place, r.cands); })
      .catch(() => {})
      .finally(() => { S.busy = false; });
  }

  // my turn again: score the move the opponent just played
  function scoreOpp(b) {
    const o = S.opp, pd = o.pend;
    if (!pd || pd.done || !pd.cands || placementOf(b) === pd.place) return;
    pd.done = true;
    const mv = moveBetween(pd.board, b, oppColor());
    if (mv) addAcc(S.acc.opp, pd.cands, mv, 'waitOpp', placementOf(b), pd.board);           // accuracy counts every move, opening and obvious ones too
    // Plain search gives one line only (it is what the panel falls back to when the full search fails here).
    // The check used to need two lines, so in plain search it never counted a single move.
    if (!mv || pd.obvious || (!pd.plain && pd.cands.length < 2)) return;   // unclear, forced or obvious moves tell us nothing
    if (o.skipLeft > 0) { o.skipLeft--; showOpp(); return; }     // opening moves are theory, not evidence
    if (pd.plain) o.plain = true;
    const i = pd.cands.findIndex(c => c.move.slice(0, 4) === mv);
    o.n++;
    if (i === 0) o.top1++;
    if (i >= 0 && i < 3) o.top3++;
    showOpp();
  }

  // ---- accuracy (its own tab in the panel) ----
  // Each move is compared with the engine's best move in that position. The loss in winning chances is turned
  // into a 0-100 score with the usual accuracy curve, and the window shows the average for each player.
  const accCp = c => c.cp != null ? Math.max(-1500, Math.min(1500, c.cp)) : (c.mate > 0 ? 1500 : -1500);
  const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  // ---- move grades (for my own moves) ----
  // The grade comes from how much winning chance the move gave away. "Brilliant" is a best move that also gives
  // up material in the engine's own line (a sacrifice that works).
  // Names, colours and marks follow chess.com's game review.
  const GRADES = {
    Brilliant: ['#26c2a3', '!!'], Great: ['#749bbf', '!'], Best: ['#81b64c', '\u2605'], Excellent: ['#81b64c', '\u2714'],
    Good: ['#95b776', '\u2713'], Book: ['#d5a47d', 'B'], Inaccuracy: ['#f7c631', '?!'], Mistake: ['#ffa459', '?'],
    Miss: ['#ff7769', '\u2715'], Blunder: ['#fa412d', '??']
  };
  const MAT = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const matDiff = (b, col) => {
    let d = 0;
    for (const sq in b) { const p = b[sq]; if (p) d += MAT[p.toLowerCase()] * (isCol(p, col) ? 1 : -1); }
    return d;
  };
  // A real sacrifice, judged on the engine's line 5 to 7 half-moves deep (ending on my own move):
  // a piece of mine (not a pawn) is taken, and at the end of the line I am still 2+ points of material down.
  // Before v7.4 only 3 half-moves were looked at, so a piece that was simply won back one move later
  // (a delayed trade, an in-between check) was wrongly called a sacrifice.
  function isSacrifice(board, pv, col) {
    if (!board || !pv || pv.length < 5) return false;
    const b = { ...board }, before = matDiff(b, col), n = pv.length >= 7 ? 7 : 5;
    let pieceLost = false;
    for (let i = 0; i < n; i++) {
      const m = pv[i], t = b[m.slice(2, 4)];
      if (i % 2 && t && isCol(t, col) && MAT[t.toLowerCase()] >= 3) pieceLost = true;
      if (!bookApply(b, m)) return false;
    }
    return pieceLost && matDiff(b, col) - before <= -2;
  }
  // Grades follow chess.com's published rules ("How are moves classified?", Classification V2).
  // drop = expected points lost, here in points out of 100:
  //   Best 0 | Excellent up to 2 | Good up to 5 | Inaccuracy up to 10 | Mistake up to 20 | Blunder above 20
  // Brilliant, Great, Miss and Book have rules of their own, below. Both players' moves are graded; side is 'me' or 'opp'.
  const BAD = { Inaccuracy: 1, Mistake: 1, Miss: 1, Blunder: 1 };
  const WIN_AT = 75, LOSE_AT = 25;                       // winning chances that count as a winning / losing position
  const zone = wp => wp >= WIN_AT ? 2 : wp <= LOSE_AT ? 0 : 1;
  // every position of the built-in openings -> the opening moves known there (a small opening book for "Book")
  let BOOKSET = null;
  function inBook(from, mv) {
    if (!BOOKSET) {
      BOOKSET = {};
      for (const col of ['w', 'b']) for (const name in OPENINGS[col]) for (const line of OPENINGS[col][name]) {
        const b = bookStart();
        for (const m of line.split(' ')) { const k = placementOf(b); (BOOKSET[k] = BOOKSET[k] || {})[m] = 1; if (!bookApply(b, m)) break; }
      }
    }
    return !!(from && BOOKSET[from] && BOOKSET[from][mv]);
  }
  function gradeMove(side, drop, info) {
    const a = S.acc, c = info.cand, cs = info.cands, col = side === 'me' ? S.color : oppColor(), other = side === 'me' ? 'opp' : 'me';
    const bestWp = info.bestWp, afterWp = info.afterWp;
    const secondWp = cs && cs.length > 1 ? winPct(accCp(cs[1])) : null;
    let g = info.i === 0 || drop <= 0.01 ? 'Best' : drop <= 2 ? 'Excellent' : drop <= 5 ? 'Good' : drop <= 10 ? 'Inaccuracy' : drop <= 20 ? 'Mistake' : 'Blunder';
    // Great: critical to the game. The best move, and without it the position drops a class
    // (winning -> equal, equal -> losing), or every other move is a mistake. A plain recapture does not count.
    const theirLast = a[other === 'me' ? 'last' : 'oppLast'];
    const recapture = theirLast && theirLast.mv.slice(2, 4) === info.mv.slice(2, 4);
    if (g === 'Best' && secondWp != null && !recapture && (zone(bestWp) > zone(secondWp) || bestWp - secondWp >= 20)) g = 'Great';
    // Brilliant: a good piece sacrifice, the best or nearly best move; not a bad position afterwards,
    // and not completely winning even without it. Never from the quick fallback search (too shallow to trust).
    if ((g === 'Best' || g === 'Great' || g === 'Excellent') && c && !S.safe && afterWp >= 45 &&
        (secondWp != null ? secondWp < 90 : bestWp < 90) && isSacrifice(info.board, c.pv, col)) g = 'Brilliant';
    // Miss: the other side had just gone wrong, a winning position was there, and this move did not take it
    if (BAD[g] && a.prevDrop[other] >= 10 && zone(bestWp) === 2 && zone(afterWp) < 2 && (g !== 'Blunder' || zone(afterWp) === 1)) g = 'Miss';
    // Book: a move from the opening book
    if (inBook(info.from, info.mv)) g = 'Book';
    a.prevDrop[side] = drop;
    const tally = side === 'me' ? a.grades : a.oppGrades;
    tally[g] = (tally[g] || 0) + 1;
    // for a bad move, remember what the engine wanted instead
    a[side === 'me' ? 'last' : 'oppLast'] = { g, mv: info.mv, better: BAD[g] && info.best && info.best.slice(0, 4) !== info.mv ? info.best : '' };
    showGrades();
  }
  const gradeLine = (who, l) => {
    if (!l) return '';
    const [col, mark] = GRADES[l.g], plain = l.g === 'Best' || l.g === 'Book' || l.g === 'Great' || l.g === 'Good' || l.g === 'Excellent';
    return `<div style="color:${col}"><span class="gb" style="background:${col}">${mark}</span>${who} ${l.mv.slice(0, 2)}\u2192${l.mv.slice(2, 4)}: ` +
      `${/^[AEI]/.test(l.g) ? 'an' : 'a'} ${l.g.toLowerCase()}${plain ? ' move' : ''}` +
      (l.better ? `<span style="color:#c9ccd6;font-weight:500"> \u00b7 better was <b style="color:#fff">${l.better.slice(0, 2)}\u2192${l.better.slice(2, 4)}</b></span>` : '') + '</div>';
  };
  const tallyLine = (who, t) => {
    const parts = Object.keys(GRADES).filter(g => t[g])
      .map(g => `<span style="white-space:nowrap;color:${GRADES[g][0]}"><span class="gb" style="background:${GRADES[g][0]}">${GRADES[g][1]}</span>${t[g]} ${g}</span>`);
    return parts.length ? `<div><b style="color:#fff">${who}</b> &nbsp;${parts.join(' &nbsp; ')}</div>` : '';
  };
  function showGrades() {
    const a = S.acc;
    $('ch-last').innerHTML = gradeLine('You', a.last) + gradeLine('They', a.oppLast);
    $('ch-tally').innerHTML = (tallyLine('You', a.grades) + tallyLine('Opponent', a.oppGrades)) || 'Move grades show here.';
    drawBadge();
  }
  // the round marks on the squares the last moves landed on, like in chess.com's review, plus a thin
  // dashed arrow for the move that would have been better than my last bad one
  const mkBadge = () => {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;z-index:2147483645;display:none;place-items:center;border-radius:50%;color:#fff;font:800 12px/1 system-ui,sans-serif;text-align:center;pointer-events:none;box-shadow:0 2px 6px rgba(0,0,0,.45);border:1.5px solid rgba(255,255,255,.85)';
    document.documentElement.append(d);
    return d;
  };
  const badge = mkBadge(), badge2 = mkBadge();
  const better = document.createElementNS(SVG_NS, 'svg');
  better.style.cssText = 'position:fixed;z-index:2147483644;display:none;pointer-events:none';
  document.documentElement.append(better);
  function putBadge(el, l, r, size) {
    if (!l) { el.style.display = 'none'; return; }
    const c = local(l.mv.slice(2, 4), size), d = Math.max(16, size * 0.36);
    el.style.display = 'grid';
    el.style.width = el.style.height = d + 'px';
    el.style.fontSize = d * 0.52 + 'px';
    el.style.left = r.left + c.x + size * 0.5 - d * 0.75 + 'px';
    el.style.top = r.top + c.y - size * 0.5 - d * 0.25 + 'px';
    el.style.background = GRADES[l.g][0];
    el.textContent = GRADES[l.g][1];
  }
  function drawBadge() {
    const a = S.acc;
    if (!S.boardEl) { badge.style.display = badge2.style.display = better.style.display = 'none'; return; }
    const r = S.boardEl.getBoundingClientRect(), size = r.width / 8;
    putBadge(badge, a.last, r, size); putBadge(badge2, a.oppLast, r, size);
    const bm = a.last && a.last.better;
    if (!bm) { better.style.display = 'none'; return; }
    const p = local(bm.slice(0, 2), size), q = local(bm.slice(2, 4), size);
    better.style.display = '';
    better.style.left = r.left + 'px'; better.style.top = r.top + 'px';
    better.setAttribute('width', r.width); better.setAttribute('height', r.height);
    better.innerHTML = `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="#81b64c" stroke-width="${size * 0.09}" stroke-dasharray="${size * 0.16} ${size * 0.12}" stroke-linecap="round" opacity=".85"/>` +
      `<circle cx="${q.x}" cy="${q.y}" r="${size * 0.16}" fill="#81b64c" opacity=".9"/>`;
  }

  function countAcc(who, bestCp, cp, info) {
    const drop = Math.max(0, winPct(bestCp) - winPct(cp));
    who.n++;
    who.sum += Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));
    if (info) { info.bestWp = winPct(bestCp); info.afterWp = winPct(cp); gradeMove(who === S.acc.me ? 'me' : 'opp', drop, info); }
    showAcc();
  }
  // A move that is one of the engine's lines is scored from that line. Any other move (usually a mistake) has
  // no score yet, so it waits until the position after it has been looked at: `slot` holds it until then.
  // Before v6.4 such moves were guessed as "a bit worse than the worst line", which hid real blunders.
  function addAcc(who, cands, mv, slot, place, board) {
    if (!cands || !cands.length) return;
    const i = cands.findIndex(c => c.move.slice(0, 4) === mv);
    if (i >= 0) countAcc(who, accCp(cands[0]), accCp(cands[i]), { mv, i, cand: cands[i], cands, board, best: cands[0].move, from: board ? placementOf(board) : '' });
    else S.acc[slot] = { best: accCp(cands[0]), place, mv, bestMove: cands[0].move, from: board ? placementOf(board) : '' };
  }
  // the position after the waiting move was analysed for the side now to move: its score, turned around
  function settleAcc(who, slot, place, cands) {
    const w = S.acc[slot];
    if (!w || !cands || !cands.length) return;
    S.acc[slot] = null;
    if (w.place === place) countAcc(who, w.best, -accCp(cands[0]), { mv: w.mv, i: -1, best: w.bestMove, from: w.from });
  }
  // my move: compare the board now with the one I was given a suggestion for
  function scoreMine(b) {
    const pd = S.acc.pend;
    if (!pd || placementOf(b) === pd.place) return;
    S.acc.pend = null;
    const mv = moveBetween(pd.board, b, S.color);
    if (mv) addAcc(S.acc.me, pd.cands, mv, 'waitMe', placementOf(b), pd.board);
    const o = S.mineChk;
    if (!mv || pd.obvious || (!pd.plain && pd.cands.length < 2)) return;   // same rules as for the opponent
    if (o.skipLeft > 0) { o.skipLeft--; showOpp(); return; }
    if (pd.plain) o.plain = true;
    const i = pd.cands.findIndex(c => c.move.slice(0, 4) === mv);
    o.n++;
    if (i === 0) o.top1++;
    if (i >= 0 && i < 3) o.top3++;
    showOpp();
  }
  function showAcc() {
    const a = S.acc, q = $;
    const line = (w, id) => {
      const v = w.n ? w.sum / w.n : 0;
      q(id).textContent = w.n ? (v >= 99.95 ? '100%' : v.toFixed(1) + '%') : '\u2013';
      q(id + 'r').style.setProperty('--p', v.toFixed(1));
      q(id + 'n').textContent = w.n ? `${w.n} move${w.n === 1 ? '' : 's'}` : 'no moves yet';
    };
    line(a.me, 'cha-me'); line(a.opp, 'cha-op');
  }

  // ---- Check game on Lumichess ----
  // Reads the moves from chess.com's own move list, copies them as PGN and opens Lumichess, where the user
  // pastes them under "PGN" for a deep review. Nothing about the user is sent anywhere by this script.
  function gamePgn() {
    const moves = [...document.querySelectorAll('wc-simple-move-list .main-line-ply, .move-list .main-line-ply')].map(n => {
      const el = n.querySelector('.node-highlight-content') || n;
      const fig = el.querySelector('[data-figurine]');
      return ((fig ? fig.getAttribute('data-figurine') : '') + el.textContent).replace(/\s+/g, '');
    }).filter(Boolean);
    if (!moves.length) return '';
    let out = '';
    moves.forEach((m, i) => { out += (i % 2 === 0 ? (i / 2 + 1) + '. ' : '') + m + ' '; });
    return out.trim() + ' *';
  }
  $('ch-lumi').onclick = async () => {
    const pgn = gamePgn(), note = $('ch-lumin');
    if (!pgn) { note.textContent = 'No moves found yet. Play some moves first.'; return; }
    let copied = false;
    try { await navigator.clipboard.writeText(pgn); copied = true; } catch (e) {}
    if (!copied) {
      const ta = document.createElement('textarea'); ta.value = pgn; ta.style.cssText = 'position:fixed;opacity:0';
      document.body.append(ta); ta.select();
      try { copied = document.execCommand('copy'); } catch (e) {}
      ta.remove();
    }
    window.open('https://lumichess.com/home', '_blank', 'noopener');
    note.textContent = copied ? 'Game copied. On Lumichess press PGN, paste, then Review game.' : 'Could not copy the game. Lumichess is open: use your Chess.com username there.';
  };

  // ---- loop: keep the arrow on the board, suggest when it's my turn ----
  function tick() {
    applyFake();
    const b = readBoard();
    if (!b) { arrow.style.display = 'none'; return; }
    showMaterial(b);
    drawBadge();
    if (!S.colorTouched && S.color !== S.orient) { S.color = S.orient; paintColor(); }
    const key = keyOf(b);

    // arrow only while the position it was made for is still on the board
    if (S.sug && S.sug.key === key) drawArrow(S.sug.move);
    else if (S.sug) clearSuggestion();

    if (S.busy && !$('ch-dbg').textContent.startsWith('try1')) $('ch-dbg').textContent = `engine lines: ${S.dbgN} "${S.dbgLast}"`;
    if (S.busy) return;
    // new game on the board: start the opponent check again
    if (placementOf(b) === START && (S.acc.me.n || S.acc.opp.n)) { S.acc.me = { n: 0, sum: 0 }; S.acc.opp = { n: 0, sum: 0 }; S.acc.pend = null; S.acc.waitMe = null; S.acc.waitOpp = null; S.acc.grades = {}; S.acc.oppGrades = {}; S.acc.last = null; S.acc.oppLast = null; S.acc.prevDrop = { me: 0, opp: 0 }; showGrades(); showAcc(); }
    if (placementOf(b) === START && (S.opp.n || S.opp.skipLeft < OPP_SKIP || S.mineChk.n || S.mineChk.skipLeft < OPP_SKIP)) { S.opp = { pend: null, n: 0, top1: 0, top3: 0, skipLeft: OPP_SKIP, plain: false }; S.mineChk = { n: 0, top1: 0, top3: 0, skipLeft: OPP_SKIP, plain: false }; showOpp(); }
    const mine = isMyTurn(b);
    if (mine !== null) scoreMine(b);
    if (mine === false) { if (PREM) watchOpp(b); if (S.auto && !S.sug) setStatus('Opponent to move\u2026'); return; }
    if (mine === true) scoreOpp(b);
    if (!S.auto) return;
    suggest(false);
  }

  // ---- wire up controls ----
  panel.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
    S.color = b.dataset.c; S.colorTouched = true; paintColor(); clearSuggestion();
  });
  $('ch-min').onclick = () => { const b = $('ch-body'); b.style.display = b.style.display === 'none' ? '' : 'none'; };
  $('ch-x').onclick = () => window.__chessHints.destroy();
  // opening choosers
  try { Object.assign(BOOK, JSON.parse(localStorage.getItem('chessHintsOpening') || '{}')); BOOK.map = {}; BOOK.forCol = ''; } catch (e) {}
  for (const col of ['w', 'b']) {
    const sel = $(col === 'w' ? 'ch-opw' : 'ch-opb');
    sel.innerHTML = '<option value="">Engine decides</option>' + Object.keys(OPENINGS[col]).map(n => `<option>${n}</option>`).join('');
    sel.value = OPENINGS[col][BOOK[col]] ? BOOK[col] : '';
    BOOK[col] = sel.value;
    sel.onchange = () => { BOOK[col] = sel.value; saveBook(); };
  }
  $('ch-opc').value = BOOK.custom || '';
  $('ch-opc').onchange = () => { BOOK.custom = $('ch-opc').value; saveBook(); };
  $('ch-opc').addEventListener('keydown', e => e.stopPropagation());
  function saveBook() {
    try { localStorage.setItem('chessHintsOpening', JSON.stringify({ w: BOOK.w, b: BOOK.b, custom: BOOK.custom })); } catch (e) {}
    S.analyzedKey = '';                    // think again so the new opening shows right away
  }
  $('ch-pick').onchange = e => {
    S.pick = e.target.value;
    // re-pick from the moves already found, no need to think again
    if (S.lastR && S.sug) {
      const idx = pickIndex(S.lastR);
      S.sug.move = S.lastR.cands[idx].move;
      render(S.lastR, idx);
      drawArrow(S.sug.move);
    }
  };
  panel.querySelectorAll('[data-tab]').forEach(t => t.onclick = () => {
    panel.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('act', x === t));
    panel.querySelectorAll('[data-pg]').forEach(x => x.classList.toggle('show', x.dataset.pg === t.dataset.tab));
  });
  $('ch-arr').onclick = e => { S.arrowOn = !S.arrowOn; e.target.classList.toggle('on', S.arrowOn); drawArrow(S.sug && S.sug.move); };
  try { Object.assign(S.fake, JSON.parse(localStorage.getItem('chessHintsFake') || '{}')); } catch (e) {}
  $('ch-fk').classList.toggle('on', S.fake.on);
  panel.querySelectorAll('[data-f]').forEach(i => {
    i.value = S.fake[i.dataset.f];
    i.oninput = () => { S.fake[i.dataset.f] = i.value.trim(); refreshFake(); };
  });
  const paintPics = () => panel.querySelectorAll('[data-p]').forEach(im => {
    const v = S.fake[im.dataset.p];
    if (v) im.src = v; else im.removeAttribute('src');
    panel.querySelector(`[data-up="${im.dataset.p}"]`).textContent = v ? 'Remove' : 'Upload';
  });
  paintPics();
  $('ch-fk').onclick = e => { S.fake.on = !S.fake.on; e.target.classList.toggle('on', S.fake.on); refreshFake(); };
  let upKey = 'pic';
  panel.querySelectorAll('[data-up]').forEach(b => b.onclick = () => {
    if (S.fake[b.dataset.up]) { S.fake[b.dataset.up] = ''; paintPics(); refreshFake(); return; }
    upKey = b.dataset.up; $('ch-ffile').click();
  });
  panel.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { S.fake[b.dataset.del] = ''; paintPics(); refreshFake(); });
  $('ch-ffile').onchange = e => {
    const f = e.target.files[0];
    if (!f) return;
    const im = new Image();
    im.onload = () => {
      // shrink to a 160px square so it fits in storage
      const c = document.createElement('canvas'); c.width = c.height = 160;
      const m = Math.min(im.width, im.height);
      c.getContext('2d').drawImage(im, (im.width - m) / 2, (im.height - m) / 2, m, m, 0, 0, 160, 160);
      S.fake[upKey] = c.toDataURL('image/jpeg', 0.85);
      URL.revokeObjectURL(im.src);
      paintPics(); refreshFake();
    };
    im.src = URL.createObjectURL(f);
    e.target.value = '';
  };
  // typing in the menu must not trigger chess.com keyboard shortcuts
  panel.addEventListener('keydown', e => e.stopPropagation());
  // arrow options (saved in this browser)
  try { Object.assign(S.arr, JSON.parse(localStorage.getItem('chessHintsArrow') || '{}')); } catch (e) {}
  const arrChanged = () => {
    try { localStorage.setItem('chessHintsArrow', JSON.stringify(S.arr)); } catch (e) {}
    $('ch-awv').textContent = S.arr.width + '%'; $('ch-aav').textContent = S.arr.alpha + '%';
    if (!S.arr.color) $('ch-acol').value = getComputedStyle(panel).getPropertyValue('--a').trim() || '#3ddc97';
    if (S.sug) drawArrow(S.sug.move);
  };
  $('ch-ashape').value = S.arr.shape; $('ch-aw').value = S.arr.width; $('ch-aa').value = S.arr.alpha;
  if (S.arr.color) $('ch-acol').value = S.arr.color;
  $('ch-asq').classList.toggle('on', S.arr.squares);
  $('ch-ashape').onchange = e => {
    S.arr.shape = e.target.value; arrChanged(); paintArrImg();
    if ((S.arr.shape === 'img' || S.arr.shape === 'stamp') && !S.arr.img) $('ch-aimgf').click();   // no picture yet: ask for one
  };
  const paintArrImg = () => {
    if (S.arr.img) $('ch-aimgp').src = S.arr.img; else $('ch-aimgp').removeAttribute('src');
    $('ch-aimgu').textContent = S.arr.img ? 'Remove' : 'Upload';
    $('ch-aimgrow').style.display = (S.arr.shape === 'img' || S.arr.shape === 'stamp') ? '' : 'none';
  };
  paintArrImg();
  $('ch-aimgu').onclick = () => { if (S.arr.img) { S.arr.img = ''; paintArrImg(); arrChanged(); } else $('ch-aimgf').click(); };
  $('ch-aimgd').onclick = () => { S.arr.img = ''; paintArrImg(); arrChanged(); };
  $('ch-aimgf').onchange = e => {
    const f = e.target.files[0];
    if (!f) return;
    const im = new Image();
    im.onload = () => {
      // shrink so it fits in storage; PNG keeps see-through backgrounds
      const sc = Math.min(1, 256 / Math.max(im.width, im.height));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * sc)); c.height = Math.max(1, Math.round(im.height * sc));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      S.arr.img = c.toDataURL('image/png');
      URL.revokeObjectURL(im.src);
      if (S.arr.shape !== 'img' && S.arr.shape !== 'stamp') { S.arr.shape = 'img'; $('ch-ashape').value = 'img'; }
      paintArrImg(); arrChanged();
    };
    im.src = URL.createObjectURL(f);
    e.target.value = '';
  };
  $('ch-acol').oninput = e => { S.arr.color = e.target.value; arrChanged(); };
  $('ch-acolr').onclick = () => { S.arr.color = ''; arrChanged(); };
  $('ch-aw').oninput = e => { S.arr.width = +e.target.value; arrChanged(); };
  $('ch-acount').value = String(S.arr.count || 1);
  $('ch-acount').onchange = e => { S.arr.count = +e.target.value; arrChanged(); if (S.lastR && S.sug) render(S.lastR, S.lastR.cands.findIndex(c => c.move === S.sug.move)); };
  $('ch-aa').oninput = e => { S.arr.alpha = +e.target.value; arrChanged(); };
  $('ch-asq').onclick = e => { S.arr.squares = !S.arr.squares; e.target.classList.toggle('on', S.arr.squares); arrChanged(); };
  arrChanged();
  const setTheme = t => {
    S.theme = t; panel.dataset.theme = t; $('ch-theme').value = t;
    try { localStorage.setItem('chessHintsTheme', t); } catch (e) {}
    if (S.sug) drawArrow(S.sug.move);
  };
  $('ch-theme').onchange = e => { setTheme(e.target.value); S.arr.color = ''; arrChanged(); };
  try { const t = localStorage.getItem('chessHintsTheme'); if (t && $('ch-theme').querySelector(`[value="${t}"]`)) setTheme(t); } catch (e) {}
  $('ch-miss').oninput = e => { S.miss = +e.target.value; $('ch-missv').textContent = S.miss + '%'; };
  $('ch-elo').oninput = e => { S.elo = +e.target.value; $('ch-elov').textContent = S.elo; };
  $('ch-elo').onchange = () => clearSuggestion();
  $('ch-hero').onclick = () => suggest(true);
  $('ch-side').onchange = e => {
    const v = e.target.value;
    if (v === 'auto') S.colorTouched = false; else { S.color = v; S.colorTouched = true; }
    clearSuggestion();
  };
  $('ch-clear').onclick = () => clearSuggestion();
  showAcc();
  $('ch-auto').onclick = () => { S.auto = !S.auto; paintAuto(); if (!S.auto) setStatus('Auto-suggest off \u2013 press Suggest now'); };

  panel.classList.add('prem');
  showOpp();

  // ---- start ----
  readBoard();
  S.color = S.orient;
  paintColor();
  paintAuto();
  try {
    await engineInit();
    setStatus('Ready');
  } catch (e) {
    setStatus('Engine failed: ' + e.message);
    console.error('[chess hints]', e);
  }
  S.timer = setInterval(tick, 500);
})();
