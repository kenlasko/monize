/* Monize home page: vanilla JS, no dependencies, no build step.

   The page is complete without this file. Every word and picture is in
   index.html; the script only adds behaviour: the theme switch, the phone menu,
   the screen tour, the picture viewer, the sample answers, the copy buttons and
   the figures GitHub knows (stars, current downloads).

   Nothing here assigns a built-up string to innerHTML, and no URL is assembled
   from parts. New nodes come from el(), copy arrives as text nodes, and a
   picture in the viewer is a clone of the one already on the page (CWE-79;
   frontend/src/test/website-dom-safety.test.ts holds the file to it). */
(function(){
'use strict';

var $  = function(s,r){ return (r||document).querySelector(s); };
var $$ = function(s,r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };

/* Every tag this page builds, each from a literal: a parameterised
   createElement is a dynamic HTML sink to any scanner reading the file. */
var TAGS = {
  b:      function(){ return document.createElement('b'); },
  button: function(){ return document.createElement('button'); },
  div:    function(){ return document.createElement('div'); },
  p:      function(){ return document.createElement('p'); }
};
function el(tag,cls,text){
  var make = Object.prototype.hasOwnProperty.call(TAGS,tag) && TAGS[tag];
  if(!make) throw new Error('el: unknown tag "'+tag+'" -- add it to TAGS');
  var n = make();
  if(cls) n.className = cls;
  if(text!=null) n.appendChild(document.createTextNode(String(text)));
  if(tag==='button') n.type = 'button';
  return n;
}
function clear(n){ while(n.firstChild) n.removeChild(n.firstChild); return n; }

var calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : {matches:false};

/* ---------- theme ----------
   The boot script in <head> has set data-theme before the first paint. A guide
   picture is a <picture> whose light <source> follows the system setting on its
   own; once a reader has picked a theme here, the pick decides instead. */
var root = document.documentElement;
var THEME_COLOR = {dark:'#070b16', light:'#f4f7fd'};
function theme(){ return root.getAttribute('data-theme')==='light' ? 'light' : 'dark'; }
function paintTheme(){
  var now = theme(), media = now==='light' ? 'all' : 'not all';
  $$('picture > source').forEach(function(s){ if(s.media!==media) s.media = media; });
  $$('meta[name="theme-color"]').forEach(function(m){ m.content = THEME_COLOR[now]; });
  $('#theme').setAttribute('aria-label', now==='light' ? 'Light theme on. Switch to dark' : 'Dark theme on. Switch to light');
}
function savedTheme(){ try{ return localStorage.getItem('mz-theme'); }catch(e){ return null; } }
paintTheme();
$('#theme').addEventListener('click',function(){
  var next = theme()==='light' ? 'dark' : 'light';
  root.setAttribute('data-theme',next);
  paintTheme();
  try{ localStorage.setItem('mz-theme',next); }catch(e){}
});
if(window.matchMedia){
  var system = window.matchMedia('(prefers-color-scheme: light)');
  if(system.addEventListener) system.addEventListener('change',function(e){
    if(savedTheme()) return;
    root.setAttribute('data-theme', e.matches ? 'light' : 'dark');
    paintTheme();
  });
}

/* ---------- phone menu ---------- */
var nav = $('#nav'), burger = $('#burger');
function menu(open){
  nav.classList.toggle('open',open);
  burger.setAttribute('aria-expanded',String(open));
}
burger.addEventListener('click',function(){ menu(!nav.classList.contains('open')); });
nav.addEventListener('click',function(e){ if(e.target.closest('a')) menu(false); });
document.addEventListener('click',function(e){
  if(nav.classList.contains('open') && !nav.contains(e.target) && !burger.contains(e.target)) menu(false);
});
$('#hdr').addEventListener('keydown',function(e){
  if(e.key==='Escape' && nav.classList.contains('open')){ menu(false); burger.focus(); }
});

/* ---------- which section the reader is in ---------- */
var links = $$('#nav a').filter(function(a){ return a.getAttribute('href').charAt(0)==='#'; });
if('IntersectionObserver' in window){
  var seen = new IntersectionObserver(function(entries){
    entries.forEach(function(entry){
      links.forEach(function(a){
        if(a.getAttribute('href')!=='#'+entry.target.id) return;
        if(entry.isIntersecting) a.setAttribute('aria-current','true');
        else a.removeAttribute('aria-current');
      });
    });
  },{rootMargin:'-20% 0px -79% 0px'});
  $$('main section[id]').forEach(function(s){ seen.observe(s); });
}

/* Alt or Cmd with an arrow is the browser's Back and Forward. */
function shortcut(e){ return e.altKey || e.ctrlKey || e.metaKey || e.shiftKey; }

/* ---------- picture viewer ----------
   A link with data-zoom opens the picture it wraps, beside the others of its
   group. Without this script the link opens the file. */
var lb = $('#lb'), stage = $('#lbStage'), set = [], at = 0;
function paintLB(){
  var link = set[at], copy = $('picture, img',link).cloneNode(true);
  var img = copy.nodeName==='IMG' ? copy : $('img',copy);
  img.removeAttribute('loading');
  img.classList.toggle('wide', Number(img.getAttribute('width')) > Number(img.getAttribute('height')));
  clear(stage).appendChild(copy);
  stage.scrollLeft = 0; stage.scrollTop = 0;
  $('#lbCap').textContent = link.getAttribute('data-cap') + (set.length>1 ? ' (' + (at+1) + ' of ' + set.length + ')' : '');
  $('#lbP').hidden = $('#lbN').hidden = set.length<2;
}
function moveLB(d){ if(set.length>1){ at = (at+d+set.length)%set.length; paintLB(); } }
document.addEventListener('click',function(e){
  var link = e.target.closest('a[data-zoom]');
  if(!link || !lb.showModal || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  stopTour();
  var group = link.getAttribute('data-zoom');
  set = $$('a[data-zoom]').filter(function(a){ return a.getAttribute('data-zoom')===group; });
  at = Math.max(0,set.indexOf(link));
  lb.showModal();
  paintLB();
});
$('#lbX').addEventListener('click',function(){ lb.close(); });
$('#lbP').addEventListener('click',function(){ moveLB(-1); });
$('#lbN').addEventListener('click',function(){ moveLB(1); });
stage.addEventListener('click',function(e){ if(e.target===stage) lb.close(); });
lb.addEventListener('close',function(){ clear(stage); });
lb.addEventListener('keydown',function(e){
  if(shortcut(e)) return;
  /* A wide picture on a phone pans inside the stage, and the arrows pan it. */
  if(e.target===stage && stage.scrollWidth>stage.clientWidth+1) return;
  if(e.key==='ArrowLeft') moveLB(-1);
  else if(e.key==='ArrowRight') moveLB(1);
});

/* ---------- tour ----------
   The screens are in the page. This adds the list of them, a button for each
   picture and the Autoplay switch, and shows one picture at a time. The buttons
   are made once and only change state, so the one in use keeps its focus. */
var tourBox = $('#tourBox'), rail = $('#rail'), ti = 0, si = 0, timer = null;
var screens = $$('.screen',tourBox).map(function(node){
  return {node:node, name:node.getAttribute('data-name'), shots:$$('.shot',node), tab:null, pics:null, tabs:[]};
});
var play = el('button','play');
function pressed(b,on){ b.setAttribute('aria-pressed',String(on)); }
function showTour(t,s){
  ti = t; si = s;
  screens.forEach(function(scr,i){
    scr.node.classList.toggle('on',i===ti);
    pressed(scr.tab,i===ti);
    if(i!==ti) return;
    scr.shots.forEach(function(shot,j){ shot.classList.toggle('on',j===si); });
    scr.tabs.forEach(function(tab,j){ pressed(tab,j===si); });
    if(!calm.matches) scr.pics.appendChild(play);
  });
  /* On a phone the list is a row that scrolls: keep the chosen one in view,
     by moving the row and never the page. */
  var tab = screens[ti].tab;
  if(rail.scrollWidth>rail.clientWidth) rail.scrollLeft = tab.offsetLeft - rail.offsetLeft - (rail.clientWidth-tab.offsetWidth)/2;
}
function stepTour(d){
  var n = screens[ti].shots.length;
  if(si+d>=0 && si+d<n){ showTour(ti,si+d); return; }
  var t = (ti+d+screens.length)%screens.length;
  showTour(t, d>0 ? 0 : screens[t].shots.length-1);
}
function paintPlay(){ play.textContent = timer ? 'Stop' : 'Autoplay'; }
function stopTour(){ if(timer){ clearInterval(timer); timer = null; paintPlay(); } }
screens.forEach(function(scr,t){
  scr.tab = el('button',null,scr.name);
  /* Safari does not focus a button on click, and the arrow keys need the focus. */
  scr.tab.addEventListener('click',function(){ stopTour(); showTour(t,0); scr.tab.focus({preventScroll:true}); });
  rail.appendChild(scr.tab);
  scr.pics = el('div','pics');
  if(scr.shots.length>1) scr.shots.forEach(function(shot,s){
    var tab = el('button',null,shot.getAttribute('data-name'));
    tab.addEventListener('click',function(){ stopTour(); showTour(t,s); tab.focus({preventScroll:true}); });
    scr.tabs.push(tab);
    scr.pics.appendChild(tab);
  });
  scr.node.insertBefore(scr.pics,scr.shots[0]);
});
play.addEventListener('click',function(){
  if(timer){ stopTour(); return; }
  timer = setInterval(function(){
    /* The switch moves along with the screens, so keep it focused if it was. */
    var held = document.activeElement===play;
    stepTour(1);
    if(held) play.focus({preventScroll:true});
  },4500);
  paintPlay();
});
tourBox.addEventListener('keydown',function(e){
  if(shortcut(e)) return;
  if(e.key!=='ArrowLeft' && e.key!=='ArrowRight') return;
  e.preventDefault();
  stopTour();
  var from = document.activeElement, inRail = rail.contains(from);
  stepTour(e.key==='ArrowRight' ? 1 : -1);
  if(inRail) screens[ti].tab.focus({preventScroll:true});
  else (screens[ti].tabs[si] || $('a[data-zoom]',screens[ti].shots[si])).focus({preventScroll:true});
});
document.addEventListener('visibilitychange',function(){ if(document.hidden) stopTour(); });
paintPlay();
showTour(0,0);
/* The functions named at the top of the page link to the tour, each to its own
   screen. */
$$('a[data-tour]').forEach(function(a){
  a.addEventListener('click',function(){
    screens.forEach(function(scr,t){
      if(scr.name===a.getAttribute('data-tour')){ stopTour(); showTour(t,0); }
    });
  });
});

/* ---------- sample answers ----------
   The questions and answers are in the page. The first stays as an example and
   the others are asked with a button. */
var msgs = $('#msgs'), sugg = $('#sugg'), busy = false, qa = [];
$$('.msg.me',msgs).forEach(function(q){ qa.push([q,q.nextElementSibling]); });
qa.slice(1).forEach(function(pair){ msgs.removeChild(pair[0]); msgs.removeChild(pair[1]); });
qa.forEach(function(pair){
  var b = el('button',null,pair[0].textContent);
  b.addEventListener('click',function(){
    if(busy) return;
    busy = true;
    var buttons = $$('button',sugg);
    buttons.forEach(function(x){ x.setAttribute('aria-disabled','true'); });
    clear(msgs).appendChild(pair[0].cloneNode(true));
    setTimeout(function(){
      msgs.appendChild(pair[1].cloneNode(true));
      buttons.forEach(function(x){ x.removeAttribute('aria-disabled'); });
      busy = false;
    }, calm.matches ? 0 : 500);
  });
  sugg.appendChild(b);
});
sugg.hidden = false;

/* ---------- copy buttons ----------
   A hint such as "paste the first key" is shown but not copied: a hint left in
   .env would become the password. */
function commands(pre){
  var copy = pre.cloneNode(true);
  $$('[data-hint]',copy).forEach(function(hint){ hint.remove(); });
  return copy.textContent;
}
$$('.code').forEach(function(box){
  var pre = $('pre',box), b = el('button','cp','Copy'), what = pre.getAttribute('aria-label');
  b.setAttribute('aria-label','Copy: '+what);
  var say = function(text){
    b.textContent = text; b.setAttribute('aria-label',text);
    setTimeout(function(){ b.textContent = 'Copy'; b.setAttribute('aria-label','Copy: '+what); },2400);
  };
  b.setAttribute('aria-live','polite');
  b.addEventListener('click',function(){
    if(!navigator.clipboard){ say('Select and copy by hand'); return; }
    navigator.clipboard.writeText(commands(pre)).then(function(){ say('Copied'); },function(){ say('Select and copy by hand'); });
  });
  box.appendChild(b);
});

/* ---------- what GitHub knows ----------
   Stars are one small request. The releases are only asked for when the reader
   comes near the downloads. Without an answer the page keeps its links to the
   guides' download pages, and the star count stays hidden. */
function github(url){ return fetch(url).then(function(r){ return r.ok ? r.json() : null; }).catch(function(){ return null; }); }
if(window.fetch) github('https://api.github.com/repos/kenlasko/monize').then(function(repo){
  if(!repo || typeof repo.stargazers_count!=='number') return;
  var pill = $('#stars');
  pill.textContent = repo.stargazers_count.toLocaleString('en');
  pill.setAttribute('aria-label',repo.stargazers_count+' stars');
  pill.hidden = false;
});

var FILES = {
  win:{file:/^Monize-Setup-(.+)\.exe$/, needs:'Windows 10 or 11, 64-bit.'},
  mac:{file:/^Monize-(.+)-arm64\.dmg$/, needs:'M1 chip or later, macOS 13 or later.'}
};
var DOWNLOADS = 'https://github.com/kenlasko/monize/releases/download/';
/* A release can lack the Mac file (its build never holds one up), so each system
   gets the newest release that has a file for it. */
function newest(releases,sys){
  for(var i=0;i<releases.length;i++){
    var found = (releases[i].assets||[]).filter(function(a){ return sys.file.test(a.name) && a.browser_download_url.indexOf(DOWNLOADS)===0; })[0];
    if(found) return {url:found.browser_download_url, version:sys.file.exec(found.name)[1], mb:Math.round(found.size/1048576)};
  }
  return null;
}
function offer(id,label,found,kind){
  var link = $('[data-'+id+'-download]');
  link.href = found.url;
  link.textContent = label;
  $('[data-'+id+'-version]').textContent = kind+' '+found.version+', '+found.mb+' MB. '+FILES[id].needs;
}
function loadReleases(){
  github('https://api.github.com/repos/kenlasko/monize/releases?per_page=6').then(function(list){
    if(!Array.isArray(list)) return;
    var full  = list.filter(function(r){ return !r.prerelease && !r.draft; });
    /* desktop/src/ci-workflow.spec.ts reads this line, to hold it to the tags the build gives a beta. */
    var betas = list.filter(function(rel){ return rel.prerelease && /^v\d+\.\d+\.\d+-beta\.\d+(\.\d+)?$/.test(rel.tag_name); });
    var win = newest(full,FILES.win), mac = newest(full,FILES.mac);
    var winBeta = newest(betas,FILES.win), macBeta = newest(betas,FILES.mac);
    if(win) offer('win','Download for Windows',win,'Version');
    if(winBeta){ $('[data-win-beta]').href = winBeta.url; }
    /* A beta is offered as a beta, and never under the release's name. */
    if(mac) offer('mac','Download for Mac',mac,'Version');
    else if(macBeta) offer('mac','Download the Mac beta',macBeta,'Beta');
  });
}
if(window.fetch){
  if('IntersectionObserver' in window){
    var near = new IntersectionObserver(function(entries){
      if(entries.some(function(e){ return e.isIntersecting; })){ near.disconnect(); loadReleases(); }
    },{rootMargin:'900px 0px'});
    near.observe($('#selfhost'));
  } else loadReleases();
}

/* ---------- easter egg: three quick clicks on the logo ---------- */
function rnd(){
  var a = new Uint32Array(1);
  window.crypto.getRandomValues(a);
  return a[0]/4294967296;
}
var taps = 0, tapped = 0, COINS = ['$','€','£','¥','₹','zł'];
$('#brand').addEventListener('click',function(e){
  var now = Date.now();
  taps = now-tapped<600 ? taps+1 : 1;
  tapped = now;
  if(taps<3 || calm.matches) return;
  taps = 0;
  e.preventDefault();
  for(var i=0;i<26;i++) setTimeout(drop,i*70,i);
});
function drop(i){
  var c = el('div','coin',COINS[i%COINS.length]);
  c.setAttribute('aria-hidden','true');
  c.style.left = rnd()*96+'vw';
  c.style.animationDuration = (2.2+rnd()*1.8)+'s';
  document.body.appendChild(c);
  setTimeout(function(){ c.remove(); },4200);
}
})();
