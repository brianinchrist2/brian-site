/* SiteEv第一方统计(P1):GPC/DNT/optout=1/webdriver(无ev_force=1)//admin/下静默不发;一切异常内部吞掉. */
(function(){'use strict';var E='/api/ev',W={outbound:1,download:1,search:1,auth_open:1,signin:1,signup:1,cw_open:1,cw_save:1,anno_create:1},A={},M={};
function g(k){try{var v=localStorage.getItem(k);if(v!=null)return v}catch(e){}return M[k]===undefined?null:M[k]}
function s(k,v){try{localStorage.setItem(k,v)}catch(e){M[k]=v}}
function u(){try{if(crypto.randomUUID)return crypto.randomUUID()}catch(e){}return'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){var r=Math.random()*16|0;return(c=='x'?r:(r&3|8)).toString(16)})}
function T(x,n){x=String(x==null?'':x);return x.length>n?x.slice(0,n):x}
function Q(q,k){try{var m=String(q||'').match(new RegExp('[?&]'+k+'=([^&]*)'));return m?decodeURIComponent(m[1].replace(/\+/g,' ')):''}catch(e){return''}}
function P(p,q){try{p=String(p||'');if(p=='/'||p=='/index.html')return'home';var f=p.replace(/\.html$/,'').replace(/\/+$/,''),n=f.replace(/^\/organicchurch/,'')||'/';
if(n=='/'||n=='/index')return'blog';if(n=='/bookshelf'||n=='/bookshelf/index')return'bookshelf';
if(n=='/library'||n=='/library/index')return'library';
if(n=='/posts/post'){var i=Q(q,'id');return/^\d{1,8}$/.test(i)?'post:'+i:'page:'+f}
if(n=='/library/reader'){var b=Q(q,'book'),c=Q(q,'ch');if(/^[A-Za-z0-9_]{1,40}$/.test(b))return/^[A-Za-z0-9_-]{1,60}$/.test(c)?'ch:'+b+'/'+c:'book:'+b;return'page:'+f}
if(f=='/reset'||f=='/reset/index')return'page:/reset';return'page:'+(f.charAt(0)=='/'?f:'/'+f)}catch(e){return'page:/unknown'}}
function o(){try{if(navigator.globalPrivacyControl===true||navigator.doNotTrack==='1'||g('ev_optout')==='1')return 1;
if(navigator.webdriver===true&&g('ev_force')!=='1')return 1;var p=location.pathname||'';if(p=='/admin'||p.indexOf('/admin/')===0)return 1}catch(e){}return 0}
if(o()){A.track=function(){};A.contentReady=function(){};try{window.SiteEv=A}catch(e){}return}
var V=g('ev_vid');if(!V){V=u();s('ev_vid',V)}
var D='',NS=0,N=Date.now(),sl=(g('ev_ses')||'').split(',');
if(sl[0]&&N-sl[1]<18e5)D=sl[0];else{D=u();NS=1}
try{s('ev_ses',D+','+N)}catch(e){}
var lastSesW=N;function sesW(n){try{if(n-lastSesW>=3e4){lastSesW=n;s('ev_ses',D+','+n)}}catch(e){}}
var Y=u(),PID=P(location.pathname,location.search),PP='',RH='';
try{var r=document.referrer;if(r){var l=new URL(r);if(l.origin===location.origin)PP=P(l.pathname,l.search);else RH=l.host}}catch(e){}
function H(){var h={'Content-Type':'application/json'};try{var t=g('auth_token');if(t)h.Authorization='Bearer '+t}catch(e){}return h}
function F(x){try{if(typeof fetch!='function')return;var r=fetch(E,{method:'POST',keepalive:true,headers:H(),body:JSON.stringify(x)});if(r&&r.catch)r.catch(function(){})}catch(e){}}
function B(x){var j='';try{j=JSON.stringify(x)}catch(e){return}try{if(navigator.sendBeacon&&navigator.sendBeacon(E,new Blob([j],{type:'application/json'})))return}catch(e){}F(x)}
var S={ms:0,sc:0,end:0,seen:0,vis:0,act:Date.now()};
function dep(){try{var h=0;try{h=window.innerHeight||0}catch(e){}var d=0,el=null;
try{el=document.querySelector('[data-ev-content]')}catch(e){}
if(el&&el.getBoundingClientRect){var t=el.getBoundingClientRect();
if(t.bottom<=0)d=100;else if(t.top>=h)d=0;else if(t.height>0)d=(h-t.top)/t.height*100}else{var y=0,z=0;
try{y=window.scrollY||window.pageYOffset||0;z=Math.max(document.documentElement?document.documentElement.scrollHeight:0,document.body?document.body.scrollHeight:0)}catch(e){}
if(z<=h)d=100;else d=(y+h)/z*100}
if(d<0)d=0;if(d>100)d=100;d=Math.round(d);if(d>S.sc)S.sc=d}catch(e){}}
function tick(){try{if(window.SiteEv!==A)return;var n=Date.now(),v=false;
try{v=document.visibilityState==='visible'}catch(e){v=true}
if(v&&n-S.act<3e4&&S.ms<72e5){S.ms+=1000;dep();sesW(n)}}catch(e){}}
function poke(){try{if(window.SiteEv!==A)return;S.act=Date.now();sesW(S.act)}catch(e){}}
try{var vs=['scroll','keydown','touchstart','pointermove'];for(var i=0;i<vs.length;i++)if(document.addEventListener)document.addEventListener(vs[i],poke,true)}catch(e){}
function ready(){try{if(window.SiteEv!==A||S.seen)return;S.seen=1;var h=null;
try{h=document.querySelector('[data-ev-content]')||document.body}catch(e){}if(!h)return;
var t=document.createElement('div');
try{t.setAttribute('data-ev-sentinel','1');t.setAttribute('aria-hidden','true');t.style.cssText='width:1px;height:1px;overflow:hidden'}catch(e){}
try{h.appendChild(t)}catch(e){return}var IO=null;try{IO=window.IntersectionObserver}catch(e){}
if(IO){try{var b=new IO(function(es){try{if(window.SiteEv!==A)return;if(es&&es[0]&&es[0].isIntersecting)S.vis=1}catch(e){}});b.observe(t)}catch(e){S.vis=1}}else S.vis=1}catch(e){}}
A.contentReady=ready;
function en(){try{if(window.SiteEv!==A)return;if(S.seen&&S.vis&&S.ms>=15e3)S.end=1;
B({t:'en',id:Y,vid:V,ms:S.ms,sc:S.sc,end:S.end?1:0})}catch(e){}}
try{if(document.addEventListener)document.addEventListener('visibilitychange',function(){try{if(document.visibilityState==='hidden')en()}catch(e){}});
if(window.addEventListener)window.addEventListener('pagehide',function(){try{lastSesW=Date.now();s('ev_ses',D+','+lastSesW)}catch(e){}en()})}catch(e){}
A.track=function(n,k){try{if(window.SiteEv!==A||!W[n])return;
F({t:'ev',id:u(),pv:Y,vid:V,sid:D,p:PID,n:n,k:T(k,80)})}catch(e){}};
A._id=P;A._s=S;
try{window.SiteEv=A}catch(e){}
function ck(e){try{if(window.SiteEv!==A)return;var a=e&&e.target;while(a&&a.tagName!=='A')a=a.parentNode;
if(!a||!a.getAttribute)return;var f=a.getAttribute('href');if(!f||f.charAt(0)==='#')return;var x=null;
try{x=new URL(f,location.href)}catch(z){return}if(x.protocol!='http:'&&x.protocol!='https:')return;var p=x.pathname||'';
if(/\.(pdf|docx|pptx|epub)$/i.test(p)){if(x.origin===location.origin)A.track('download',p);return}
if(x.host!==location.host)A.track('outbound',x.host)}catch(z){}}
try{if(document.addEventListener)document.addEventListener('click',ck)}catch(e){}
var v={t:'pv',id:Y,vid:V,sid:D,ns:NS,p:PID};
if(PP)v.pp=PP;if(RH)v.rh=T(RH,80);
var a=Q(location.search,'utm_source'),b=Q(location.search,'utm_medium'),c=Q(location.search,'utm_campaign');
if(a)v.us=T(a,40);if(b)v.um=T(b,40);if(c)v.uc=T(c,40);
try{if(navigator.language)v.lg=T(navigator.language,20)}catch(e){}
try{if(window.screen&&window.screen.width)v.sw=window.screen.width|0}catch(e){}
F(v);dep();
function au(){try{if(window.SiteEv!==A)return;var el=null;try{el=document.querySelector('[data-ev-content]')}catch(e){}if(!el)ready()}catch(e){}}
try{if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',au);else au()}catch(e){try{au()}catch(x){}}
try{setInterval(tick,1000)}catch(e){}
})();
