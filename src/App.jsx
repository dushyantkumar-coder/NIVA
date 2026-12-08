import React, { useEffect, useMemo, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { supabase, configured } from "./supabase";
import { dictionaries } from "./i18n";

const fmt = (d) => new Date(d).toLocaleString();
const randomCode = () => "NIVA-" + crypto.randomUUID().slice(0,8).toUpperCase();

export default function App(){
  const [lang,setLang]=useState(localStorage.getItem("niva_lang")||"en");
  const t=(k)=>dictionaries[lang][k]||dictionaries.en[k]||k;
  const [session,setSession]=useState(null), [profile,setProfile]=useState(null);
  const [mode,setMode]=useState("signin"), [busy,setBusy]=useState(false), [error,setError]=useState("");
  const [name,setName]=useState(""), [email,setEmail]=useState(""), [password,setPassword]=useState(""), [role,setRole]=useState("customer");
  const [identities,setIdentities]=useState([]), [selected,setSelected]=useState("");
  const [vendorEmail,setVendorEmail]=useState(""), [showName,setShowName]=useState(true), [showOrder,setShowOrder]=useState(true), [showLandmark,setShowLandmark]=useState(false);
  const [orderRef,setOrderRef]=useState(""), [landmark,setLandmark]=useState(""), [hours,setHours]=useState("24");
  const [messages,setMessages]=useState([]), [message,setMessage]=useState("");
  const [pin,setPin]=useState(""), [newPin,setNewPin]=useState(""), [notice,setNotice]=useState("");
  const user=session?.user, isVendor=profile?.role==="vendor";
  const current=identities.find(x=>x.id===selected);

  useEffect(()=>{localStorage.setItem("niva_lang",lang)},[lang]);
  useEffect(()=>{
    if(!configured)return;
    supabase.auth.getSession().then(({data})=>setSession(data.session));
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s));
    return ()=>subscription.unsubscribe();
  },[]);
  useEffect(()=>{if(user) loadWorkspace(); else {setProfile(null);setIdentities([]);}},[user?.id]);
  async function loadWorkspace(){
    setBusy(true);setError("");
    try{
      const {data:p,error:pe}=await supabase.from("profiles").select("*").eq("id",user.id).single();
      if(pe)throw pe;setProfile(p);
      const query=p.role==="vendor"
        ? supabase.rpc("get_vendor_shared_identities")
        : supabase.from("temporary_identities").select("*").eq("owner_id",user.id).order("created_at",{ascending:false});
      const {data,error:e}=await query;if(e)throw e;
      const list=data||[];
      setIdentities(list);if(list.length&&!selected)setSelected(list[0].id);
    }catch(e){setError(e.message||t("error"))}finally{setBusy(false)}
  }
  async function authSubmit(e){
    e.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      if(mode==="signup"){
        const {data,error}=await supabase.auth.signUp({email,password,options:{data:{full_name:name,role}}});
        if(error)throw error;
        if(data.session){await supabase.from("profiles").upsert({id:data.user.id,full_name:name,role});}
        setNotice(t("createAccountHint"));
      }else{
        const {error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;
      }
    }catch(e){setError(e.message||t("error"))}finally{setBusy(false)}
  }
  async function logout(){await supabase.auth.signOut();setSession(null);setProfile(null)}
  async function createIdentity(){
    setBusy(true);setError("");try{
      const code=randomCode(),expires=new Date(Date.now()+Number(hours)*3600000).toISOString();
      const {data,error}=await supabase.from("temporary_identities").insert({owner_id:user.id,code,expires_at:expires,display_name:name||profile.full_name,order_reference:orderRef||null,delivery_landmark:landmark||null}).select().single();
      if(error)throw error;setIdentities([data,...identities]);setSelected(data.id);setNotice(t("identityCreated"));setOrderRef("");setLandmark("");
    }catch(e){setError(e.message||t("error"))}finally{setBusy(false)}
  }
  async function shareIdentity(){
    if(!current||!vendorEmail.trim())return;
    setBusy(true);setError("");try{
      const {data:vendorId,error:ve}=await supabase.rpc("find_vendor_by_email",{p_email:vendorEmail.trim().toLowerCase()});
      if(ve||!vendorId)throw new Error(t("noVendor"));
      const permissions={display_name:showName,order_reference:showOrder,delivery_landmark:showLandmark};
      const {error}=await supabase.from("identity_shares").upsert({identity_id:current.id,vendor_id:vendorId,owner_id:user.id,permissions,revoked:false},{onConflict:"identity_id,vendor_id"});
      if(error)throw error;setNotice(t("shareSuccess"));
    }catch(e){setError(e.message||t("error"))}finally{setBusy(false)}
  }
  async function revokeIdentity(){
    if(!current||!confirm(t("revokeConfirm")))return;
    setBusy(true);try{
      const {error}=await supabase.from("temporary_identities").update({revoked_at:new Date().toISOString()}).eq("id",current.id).eq("owner_id",user.id);
      if(error)throw error;await supabase.from("identity_shares").update({revoked:true}).eq("identity_id",current.id);
      setNotice(t("revoked"));await loadWorkspace();
    }catch(e){setError(e.message||t("error"))}finally{setBusy(false)}
  }
  async function loadMessages(identityId){
    if(!identityId)return;
    const {data,error}=await supabase.from("messages").select("*").eq("identity_id",identityId).order("created_at");
    if(error){setError(error.message);return}setMessages(data||[]);
  }
  useEffect(()=>{
    if(!current||!user)return;loadMessages(current.id);
    const channel=supabase.channel("niva-chat-"+current.id).on("postgres_changes",{event:"*",schema:"public",table:"messages",filter:`identity_id=eq.${current.id}`},()=>loadMessages(current.id)).subscribe();
    return ()=>{supabase.removeChannel(channel)};
  },[current?.id,user?.id]);
  async function sendMessage(e){
    e.preventDefault();if(!message.trim()||!current)return;
    const {error}=await supabase.from("messages").insert({identity_id:current.id,sender_id:user.id,body:message.trim()});
    if(error)setError(error.message);else{setMessage("");loadMessages(current.id)}
  }
  async function createHandoverPin(){
    if(!current)return;const p=String(Math.floor(100000+Math.random()*900000));
    const {error}=await supabase.rpc("create_handover_pin",{p_identity_id:current.id,p_pin:p});
    if(error){setError(error.message);return}setNewPin(p);setNotice(t("pinCreated"));
  }
  async function verifyPin(){
    if(!current||!pin)return;
    const {data,error}=await supabase.rpc("verify_handover_pin",{p_identity_id:current.id,p_pin:pin});
    if(error){setError(error.message);return}
    if(data===true){setNotice(t("pinSuccess"));setPin("");}else setError(t("pinFail"));
  }
  if(!configured)return <Setup t={t} lang={lang} setLang={setLang}/>;
  if(!session)return <div className="auth-page"><div className="auth-brand"><span className="logo">N</span><span><b>NIVA</b><small>PRIVATE BY DESIGN</small></span></div><div className="auth-card"><div className="eyebrow">DIGITAL BOUNDARIES, REIMAGINED</div><h1>{t("welcome")}</h1><p className="muted">{t("tagline")}</p><div className="tabs"><button className={mode==="signin"?"active":""} onClick={()=>setMode("signin")}>{t("signIn")}</button><button className={mode==="signup"?"active":""} onClick={()=>setMode("signup")}>{t("signUp")}</button></div><form onSubmit={authSubmit}>{mode==="signup"&&<><label>{t("fullName")}<input required value={name} onChange={e=>setName(e.target.value)}/></label><label>{t("role")}<select value={role} onChange={e=>setRole(e.target.value)}><option value="customer">{t("customer")}</option><option value="vendor">{t("vendor")}</option></select></label></>}<label>{t("email")}<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>{t("password")}<input type="password" minLength="8" required value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary full" disabled={busy}>{busy?t("loading"):mode==="signin"?t("signIn"):t("signUp")}</button></form><p className="hint">{t("createAccountHint")}</p>{error&&<p className="error">{error}</p>}{notice&&<p className="success">{notice}</p>}</div><Language lang={lang} setLang={setLang} t={t}/></div>;
  return <div className="app"><header className="topbar"><div className="brand"><span className="logo">N</span><span><b>NIVA</b><small>PRIVATE BY DESIGN</small></span></div><div className="top-right"><Language lang={lang} setLang={setLang} t={t}/><span className="user-chip">{profile?.full_name||user.email} · {profile?.role}</span><button className="ghost" onClick={logout}>{t("logout")}</button></div></header>
    <main className="container"><section className="welcome-row"><div><div className="eyebrow">YOUR DIGITAL BOUNDARY LAYER</div><h1>{isVendor?t("vendorTools"):t("customerTools")}</h1><p>{isVendor?t("vendorHint"):t("customerHint")}</p></div><div className="secure-badge">● PRIVATE WORKSPACE</div></section>
    {error&&<div className="alert error">{error}</div>}{notice&&<div className="alert success">{notice}</div>}
    {!isVendor&&<div className="grid two"><section className="panel"><div className="panel-head"><div><div className="eyebrow">01 / IDENTITY WALLET</div><h2>{t("createIdentity")}</h2></div><span className="icon-box">◈</span></div><div className="form-grid"><label>{t("expiryLabel")}<select value={hours} onChange={e=>setHours(e.target.value)}><option value="1">1 hour</option><option value="6">6 hours</option><option value="24">24 hours</option><option value="72">72 hours</option></select></label><label>{t("orderId")}<input value={orderRef} onChange={e=>setOrderRef(e.target.value)} placeholder="ORD-2048"/></label><label className="span-two">{t("landmark")}<input value={landmark} onChange={e=>setLandmark(e.target.value)} placeholder="Near the main gate"/></label></div><button className="primary" disabled={busy} onClick={createIdentity}>{t("createIdentity")} ↗</button><p className="hint">{t("demo")}</p></section>
    <section className="panel"><div className="panel-head"><div><div className="eyebrow">02 / PERMISSION CONTROL</div><h2>{t("share")}</h2></div><span className="icon-box">⌁</span></div><p className="muted">{t("identityDetails")}</p><div className="check-list"><label><input type="checkbox" checked={showName} onChange={e=>setShowName(e.target.checked)}/>{t("namePermission")}</label><label><input type="checkbox" checked={showOrder} onChange={e=>setShowOrder(e.target.checked)}/>{t("orderPermission")}</label><label><input type="checkbox" checked={showLandmark} onChange={e=>setShowLandmark(e.target.checked)}/>{t("addressPermission")}</label></div><label>{t("shareWith")}<input type="email" value={vendorEmail} onChange={e=>setVendorEmail(e.target.value)} placeholder="vendor@example.com"/></label><button className="secondary" disabled={!current||busy} onClick={shareIdentity}>{t("grant")} ↗</button></section></div>}
    <div className="grid two lower"><section className="panel"><div className="panel-head"><div><div className="eyebrow">03 / {t("identity")}</div><h2>{isVendor?t("incoming"):t("activeIdentity")}</h2></div></div>{identities.length===0?<p className="muted">{isVendor?t("noAccess"):t("noIdentity")}</p>:<><label>{t("choose")}<select value={selected} onChange={e=>setSelected(e.target.value)}>{identities.map(i=><option key={i.id} value={i.id}>{i.code} · {new Date(i.expires_at).toLocaleDateString()}</option>)}</select></label>{current&&<div className="identity-box"><div><span className="eyebrow">{t("identityLabel")}</span><h3>{current.code}</h3><p className="hint">{t("expires")}: {fmt(current.expires_at)}</p><p className="hint">{t("status")}: {current.revoked_at||new Date(current.expires_at)<new Date()?"Expired":t("active")}</p></div><QRCodeCanvas value={`${location.origin}/?identity=${current.id}`} size={110} includeMargin/></div>}{!isVendor&&current&&<div className="action-row"><button className="secondary" onClick={()=>navigator.clipboard.writeText(`${location.origin}/?identity=${current.id}`)}>{t("copy")}</button><button className="danger" onClick={revokeIdentity}>{t("revoke")}</button></div>}</>}</section>
    <section className="panel"><div className="panel-head"><div><div className="eyebrow">04 / {t("handover")}</div><h2>{t("handover")}</h2></div><span className="icon-box">✓</span></div><p className="muted">{t("pinHint")}</p>{!isVendor?<><button className="secondary" disabled={!current} onClick={createHandoverPin}>{t("createPin")}</button>{newPin&&<div className="pin-display">{newPin}</div>}</>:<><label>{t("pin")}<input inputMode="numeric" maxLength="6" value={pin} onChange={e=>setPin(e.target.value)}/></label><button className="primary" disabled={!current||pin.length!==6} onClick={verifyPin}>{t("verify")}</button></>}</section></div>
    <section className="panel chat-panel"><div className="panel-head"><div><div className="eyebrow">05 / REALTIME</div><h2>{t("chat")}</h2></div><span className="live">● LIVE</span></div><p className="hint">{t("chatHint")}</p>{current?<><div className="messages">{messages.length?messages.map(m=><div className={`bubble ${m.sender_id===user.id?"mine":""}`} key={m.id}><p>{m.body}</p><small>{fmt(m.created_at)}</small></div>):<p className="muted">{t("noMessages")}</p>}</div><form className="send-row" onSubmit={sendMessage}><input value={message} onChange={e=>setMessage(e.target.value)} placeholder={t("message")} maxLength="1500"/><button className="primary">{t("send")}</button></form></>:<p className="muted">{t("noShare")}</p>}</section>
    </main><footer>NIVA · {t("tagline")} <span>Never share banking OTPs, UPI PINs or account passwords.</span></footer></div>
}
function Language({lang,setLang,t}){return <label className="language">{t("language")}<select value={lang} onChange={e=>setLang(e.target.value)}><option value="en">English</option><option value="hi">हिन्दी</option><option value="hing">Hinglish</option></select></label>}
function Setup({t,lang,setLang}){return <div className="setup"><div className="setup-card"><div className="logo">N</div><div className="eyebrow">NIVA / SETUP REQUIRED</div><h1>{t("setupTitle")}</h1><p>{t("setupBody")}</p><pre>VITE_SUPABASE_URL=...{"\\n"}VITE_SUPABASE_ANON_KEY=...</pre><a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer" className="primary inline">Open Supabase dashboard ↗</a><p className="hint">After adding .env and running SQL, restart Vite using Ctrl+C then npm run dev.</p><Language lang={lang} setLang={setLang} t={t}/></div></div>}
