import type React from "react";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, LoaderCircle, ShieldCheck, Smartphone, Sparkles, Store, UserRound, UserPlus, Zap } from "lucide-react";
import {
  type OwnerCredentials,
  signInOwnerWithPassword,
  toOwnerPhoneE164
} from "../lib/cloud";
import type { DesktopPreferences } from "../lib/types";
import { errorText } from "../lib/format";
import {
  joinDesktopExistingShop, loginJoinedDesktopShop,
  type DesktopStaffSession
} from "../lib/staff-device-auth";

export type AuthEntryMode = "OWNER" | "STAFF" | "JOIN";
type AuthLang = "EN" | "RW" | "FR" | "SW";

type AuthCopy = {
  marketing: string;
  headline: string;
  headlineEm: string;
  headlineSub: string;
  showcaseTitle: string;
  showcaseFoot: string[];
  pillEncrypted: string;
  pillSync: string;
  pillPlatforms: string;
  foot: string;
  formEyebrow: string;
  formTitle: string;
  formSubtitle: string;
  usernameLabel: string;
  phoneLabel: string;
  passwordLabel: string;
  usernamePlaceholder: string;
  phonePlaceholder: string;
  passwordPlaceholder: string;
  signInBtn: string;
  busy: string;
  secureNote: string;
  language: string;
  backToHome: string;
};

const AUTH_COPY: Record<AuthLang, AuthCopy> = {
  EN: {
    marketing: "RETAIL OPERATIONS PLATFORM",
    headline: "Run your business.",
    headlineEm: "From one command centre.",
    headlineSub: "Sales, inventory, customers, branches and staff — in sync with your BeBoss shop.",
    showcaseTitle: "SHOP PERFORMANCE",
    showcaseFoot: ["Sales intelligence", "Inventory control", "Multi-branch sync"],
    pillEncrypted: "Encrypted",
    pillSync: "Real-time sync",
    pillPlatforms: "Mobile + Desktop",
    foot: "SECURE OWNER ACCESS · ENGLISH · IKINYARWANDA · FRANÇAIS · KISWAHILI",
    formEyebrow: "OWNER SIGN IN",
    formTitle: "Welcome to BeBoss",
    formSubtitle: "Sign in with the shop owner's username, registered phone and password. BeBoss verifies that all three belong to the same registered shop before opening your workspace.",
    usernameLabel: "Shop owner username",
    phoneLabel: "Registered mobile number",
    passwordLabel: "Shop owner password",
    usernamePlaceholder: "your-shop-username",
    phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Enter your shop owner password",
    signInBtn: "Sign in and open my dashboard",
    busy: "Please wait…",
    secureNote: "Your password is sent securely to Supabase Auth and is never saved in the desktop cache.",
    language: "Language",
    backToHome: "Back to welcome"
  },
  RW: {
    marketing: "URUBURO RW'IMICUNGIRE Y'UBUCURUZI",
    headline: "Cunga ubucuruzi bwawe.",
    headlineEm: "Uhereye ahantu hamwe.",
    headlineSub: "Kugurisha, ububiko, abakiriya, amashami n'abakozi — bihuzwa n'iduka ryawe rya BeBoss.",
    showcaseTitle: "IMIKORERE Y'IDUKA",
    showcaseFoot: ["Isesengura ry'igurisha", "Igenzura ry'ububiko", "Guhuza amashami"],
    pillEncrypted: "Byarinzwe",
    pillSync: "Guhuza ako kanya",
    pillPlatforms: "Telefone + Mudasobwa",
    foot: "KWINJIRA KW'UMUKURU KURINZWE · IKINYARWANDA · IGIFARANSA · IGISWAHILI · ICYONGEREZA",
    formEyebrow: "KWINJIRA KW'UMUKURU",
    formTitle: "Murakaza neza kuri BeBoss",
    formSubtitle: "Injira ukoresheje izina ry'ukoresha ry'umukuru w'iduka, telefone yanditse n'ijambo ry'ibanga. BeBoss ibanza kugenzura ko ayo makuru uko ari atatu ari ay'iduka rimwe ryiyandikishije.",
    usernameLabel: "Izina ry'umukuru w'iduka",
    phoneLabel: "Numero ya telefone yanditse",
    passwordLabel: "Ijambo ry'ibanga ry'umukuru",
    usernamePlaceholder: "izina-ry-iduka",
    phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Andika ijambo ry'ibanga ry'iduka",
    signInBtn: "Injira ufungure dashboard yanjye",
    busy: "Tegereza…",
    secureNote: "Ijambo ry'ibanga rijya muri Supabase Auth mu buryo burinzwe kandi ntiribikwa muri cache ya mudasobwa.",
    language: "Ururimi",
    backToHome: "Subira ku ntangiriro"
  },
  FR: {
    marketing: "PLATEFORME DE GESTION COMMERCIALE",
    headline: "Pilotez votre activité.",
    headlineEm: "Depuis un centre unique.",
    headlineSub: "Ventes, stocks, clients, succursales et équipes — synchronisés avec votre boutique BeBoss.",
    showcaseTitle: "PERFORMANCE DE LA BOUTIQUE",
    showcaseFoot: ["Analyse des ventes", "Contrôle des stocks", "Synchronisation multi-sites"],
    pillEncrypted: "Chiffré",
    pillSync: "Synchronisation en direct",
    pillPlatforms: "Mobile + Bureau",
    foot: "ACCÈS PROPRIÉTAIRE SÉCURISÉ · FRANÇAIS · IKINYARWANDA · KISWAHILI · ANGLAIS",
    formEyebrow: "CONNEXION PROPRIÉTAIRE",
    formTitle: "Bienvenue sur BeBoss",
    formSubtitle: "Connectez-vous avec le nom d'utilisateur du propriétaire, le téléphone enregistré de la boutique et son mot de passe. BeBoss vérifie que ces trois éléments correspondent à la même boutique avant d'ouvrir l'espace de travail.",
    usernameLabel: "Nom d'utilisateur du propriétaire",
    phoneLabel: "Numéro mobile enregistré",
    passwordLabel: "Mot de passe du propriétaire",
    usernamePlaceholder: "nom-de-votre-boutique",
    phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Saisissez le mot de passe du propriétaire",
    signInBtn: "Se connecter et ouvrir le tableau de bord",
    busy: "Veuillez patienter…",
    secureNote: "Le mot de passe est transmis à Supabase Auth de manière sécurisée et n'est jamais conservé dans le cache du bureau.",
    language: "Langue",
    backToHome: "Retour à l’accueil"
  },
  SW: {
    marketing: "JUKWAA LA UENDESHAJI WA BIASHARA",
    headline: "Simamia biashara yako.",
    headlineEm: "Kutoka kituo kimoja.",
    headlineSub: "Mauzo, bidhaa, wateja, matawi na wafanyakazi — vimesawazishwa na duka lako la BeBoss.",
    showcaseTitle: "UTENDAJI WA DUKA",
    showcaseFoot: ["Uchambuzi wa mauzo", "Udhibiti wa bidhaa", "Usawazishaji wa matawi"],
    pillEncrypted: "Imesimbwa",
    pillSync: "Usawazishaji wa moja kwa moja",
    pillPlatforms: "Simu + Kompyuta",
    foot: "UFIKIAJI SALAMA WA MMILIKI · KISWAHILI · IKINYARWANDA · KIFARANSA · KIINGEREZA",
    formEyebrow: "INGIA KAMA MMILIKI",
    formTitle: "Karibu BeBoss",
    formSubtitle: "Ingia kwa kutumia jina la mtumiaji wa mmiliki, namba ya simu ya duka iliyosajiliwa na nenosiri lake. BeBoss hukagua kuwa taarifa zote tatu zinahusu duka lilelile lililosajiliwa kabla ya kufungua mfumo.",
    usernameLabel: "Jina la mtumiaji wa mmiliki",
    phoneLabel: "Namba ya simu iliyosajiliwa",
    passwordLabel: "Nenosiri la mmiliki",
    usernamePlaceholder: "jina-la-duka",
    phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Weka nenosiri la mmiliki wa duka",
    signInBtn: "Ingia na ufungue dashibodi",
    busy: "Tafadhali subiri…",
    secureNote: "Nenosiri hutumwa kwa Supabase Auth kwa usalama na halihifadhiwi kwenye cache ya kompyuta.",
    language: "Lugha",
    backToHome: "Rudi mwanzo"
  }
};

export function AuthScreen({
  onAuthenticated, onStaffAuthenticated, onBack, theme, initialMode = "OWNER"
}: {
  onAuthenticated: (owner: OwnerCredentials) => Promise<void>;
  onStaffAuthenticated: (staff: DesktopStaffSession) => Promise<void>;
  onBack: () => void;
  theme: DesktopPreferences["theme"];
  initialMode?: AuthEntryMode;
}) {
  const [lang, setLang] = useState<AuthLang>("EN");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState<AuthEntryMode>(initialMode);
  const [staffUsername, setStaffUsername] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [joinOwnerUsername, setJoinOwnerUsername] = useState("");
  const [joinOwnerPhone, setJoinOwnerPhone] = useState("");
  const [invitationCode, setInvitationCode] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const t = AUTH_COPY[lang];

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const storedLang = await window.beBossDesktop.secureStore.get("ui-language");
        if (alive && storedLang && storedLang in AUTH_COPY) setLang(storedLang as AuthLang);
        const identity = await window.beBossDesktop.secureStore.get("owner-identity");
        if (alive && identity) {
          const parsed = JSON.parse(identity) as OwnerCredentials;
          if (parsed.username) setUsername(parsed.username);
          if (parsed.phone) setPhone(parsed.phone);
        }
        const staffId = await window.beBossDesktop.getDeviceId().catch(() => "");
        const savedStaff = staffId
          ? await window.beBossDesktop.secureStore.get("desktop-staff-device-session:DESKTOP:" + staffId.toLowerCase())
          : null;
        if (alive && savedStaff) {
          try {
            const parsed = JSON.parse(savedStaff) as DesktopStaffSession;
            if (parsed.assignedUsername) setStaffUsername(parsed.assignedUsername);
          } catch { /* corrupted credential metadata is rejected by the login service */ }
        }
      } catch { /* identity and language prefill are best-effort */ }
    })();
    return () => { alive = false; };
  }, []);

  function chooseLang(next: AuthLang) {
    setLang(next);
    void window.beBossDesktop.secureStore.set("ui-language", next).catch(() => undefined);
  }

  function credentials(): OwnerCredentials {
    const normalizedPhone = toOwnerPhoneE164(phone);
    const normalizedUsername = username.trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,80}$/.test(normalizedUsername)) {
      throw new Error("Enter the registered shop-owner username (2–80 letters, numbers, dots, underscores or hyphens).");
    }
    return { username: normalizedUsername, phone: normalizedPhone };
  }

  async function finishAuthentication(owner: OwnerCredentials) {
    // Only the non-secret identity is retained for convenient prefill.
    // The password is never persisted by the desktop renderer.
    await window.beBossDesktop.secureStore.set("owner-identity", JSON.stringify(owner));
    setPassword("");
    await onAuthenticated(owner);
  }

  async function handleSignIn(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const owner = credentials();
      await signInOwnerWithPassword(owner, password);
      await finishAuthentication(owner);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function handleStaffSignIn(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const staff = await loginJoinedDesktopShop(staffUsername, staffPassword);
      setStaffPassword("");
      await onStaffAuthenticated(staff);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function handleJoinExistingShop(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const staff = await joinDesktopExistingShop({
        ownerUsername: joinOwnerUsername,
        ownerPhone: joinOwnerPhone,
        invitationCode,
        localPassword: joinPassword
      });
      setJoinPassword("");
      setInvitationCode("");
      setStaffUsername(staff.assignedUsername);
      setMode("STAFF");
      await onStaffAuthenticated(staff);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  return <div className="auth-shell" data-theme={theme}>
    <div className="auth-art">
      <div className="auth-art-photo">
        <img src="/Friendly Modern Store Checkout.png" alt="BeBoss store" />
        <div className="auth-art-overlay" />
      </div>

      <div className="auth-brand">
        <span className="auth-logo-wrap">
          <img src="/beboss-app-icon.png" alt="BeBoss" className="auth-brand-icon" />
        </span>
        <span>BeBoss</span>
        <small>DESKTOP</small>
        <div className="auth-lang-switch" role="group" aria-label={t.language}>
          {(["EN", "RW", "FR", "SW"] as AuthLang[]).map((code) => (
            <button key={code} type="button" className={"auth-lang-btn " + (lang === code ? "active" : "")} onClick={() => chooseLang(code)} aria-pressed={lang === code}>{code}</button>
          ))}
        </div>
      </div>

      <div className="auth-headline">
        <span className="eyebrow"><Sparkles size={14} /> {t.marketing}</span>
        <h1>{t.headline}<br /><em>{t.headlineEm}</em></h1>
        <p>{t.headlineSub}</p>
      </div>

      <div className="auth-showcase">
        <div className="showcase-top"><span>{t.showcaseTitle}</span><span className="showcase-desktop-label"><span className="live-dot" />DESKTOP WORKSPACE</span></div>
        <div className="showcase-product">
          <img src="/beboss-app-logo.png" alt="BeBoss product logo" />
          <div className="showcase-product-copy"><strong>One command centre</strong><span>Sales · Inventory · Teams · Branches</span></div>
          <img className="showcase-wordmark" src="/beboss-wordmark-light.png" alt="BeBoss" />
        </div>
        <div className="showcase-bottom">{t.showcaseFoot.map((label) => <span key={label}>{label}</span>)}</div>
      </div>

      <div className="auth-feature-pills">
        <span><ShieldCheck size={12} /> {t.pillEncrypted}</span>
        <span><Zap size={12} /> {t.pillSync}</span>
        <span><Smartphone size={12} /> {t.pillPlatforms}</span>
      </div>

      <div className="auth-foot">{t.foot}</div>
    </div>

    <div className="auth-panel">
      <div className="auth-form-wrap">
        <div className="auth-form-brand">
          <img src="/beboss-wordmark-light.png" alt="BeBoss" className="auth-wordmark" />
        </div>
        <button type="button" className="auth-back-home" onClick={onBack}><ArrowLeft size={14} />{t.backToHome}</button>
        <div className="auth-form-icon"><ShieldCheck size={23} /></div>
        <div className="auth-mode-switch" role="group" aria-label="Choose how to access BeBoss">
          <button type="button" className={"auth-mode-card " + (mode === "OWNER" ? "active" : "")} aria-pressed={mode === "OWNER"} onClick={() => { setMode("OWNER"); setError(""); setNotice(""); }}>
            <span className="auth-mode-icon"><Store size={19}/></span>
            <span className="auth-mode-copy"><strong>Shop owner</strong><small>Full business and branch control</small></span>
            {mode === "OWNER" ? <CheckCircle2 className="auth-mode-selected" size={17}/> : <ArrowRight className="auth-mode-arrow" size={16}/>}
          </button>
          <button type="button" className={"auth-mode-card " + (mode === "STAFF" ? "active" : "")} aria-pressed={mode === "STAFF"} onClick={() => { setMode("STAFF"); setError(""); setNotice(""); }}>
            <span className="auth-mode-icon"><UserRound size={19}/></span>
            <span className="auth-mode-copy"><strong>Staff sign in</strong><small>Use your assigned staff account</small></span>
            {mode === "STAFF" ? <CheckCircle2 className="auth-mode-selected" size={17}/> : <ArrowRight className="auth-mode-arrow" size={16}/>}
          </button>
          <button type="button" className={"auth-mode-card " + (mode === "JOIN" ? "active" : "")} aria-pressed={mode === "JOIN"} onClick={() => { setMode("JOIN"); setError(""); setNotice(""); }}>
            <span className="auth-mode-icon"><UserPlus size={19}/></span>
            <span className="auth-mode-copy"><strong>Join a shop</strong><small>Redeem an invitation from your owner</small></span>
            {mode === "JOIN" ? <CheckCircle2 className="auth-mode-selected" size={17}/> : <ArrowRight className="auth-mode-arrow" size={16}/>}
          </button>
        </div>
        <span className="eyebrow muted">{mode === "OWNER" ? t.formEyebrow : mode === "STAFF" ? "BRANCH-ASSIGNED STAFF ACCESS" : "ONE-TIME SECURE INVITATION"}</span>
        <h2>{mode === "OWNER" ? t.formTitle : mode === "STAFF" ? "Welcome back, team member" : "Join your BeBoss shop"}</h2>
        <p className="muted">{mode === "OWNER" ? t.formSubtitle :
          mode === "STAFF" ? "Sign in using the staff username assigned to this desktop and the local password created when this device joined the shop. Device identity, staff role and branch are revalidated by BeBoss Cloud." :
          "Enter your shop owner's registered username and Rwanda phone, then redeem the single-use invitation created by the owner or your branch manager. The invitation binds this desktop to one staff identity and branch. Create a local desktop password; it is protected by the operating-system credential vault and PBKDF2."}</p>

        {mode === "OWNER" ? <form onSubmit={handleSignIn} className="auth-form">
          <label>{t.usernameLabel}
            <input value={username} onChange={(e) => setUsername(e.target.value)} minLength={2} maxLength={80} autoComplete="username" required placeholder={t.usernamePlaceholder} />
          </label>
          <label>{t.phoneLabel}
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" autoComplete="tel" required placeholder={t.phonePlaceholder} />
          </label>
          <label>{t.passwordLabel}
            <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete="current-password" minLength={6} maxLength={128} required placeholder={t.passwordPlaceholder} />
          </label>
          <button className="btn-primary full" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={18} /> : <ShieldCheck size={18} />}
            {busy ? t.busy : t.signInBtn}
          </button>
        </form> : mode === "STAFF" ? <form onSubmit={handleStaffSignIn} className="auth-form">
          <label>Assigned staff username
            <input value={staffUsername} onChange={(e) => setStaffUsername(e.target.value)} minLength={2} maxLength={80} autoComplete="username" required placeholder="your.staff.username" />
          </label>
          <label>Local desktop password
            <input value={staffPassword} onChange={(e) => setStaffPassword(e.target.value)} type="password" autoComplete="current-password" minLength={8} maxLength={128} required />
          </label>
          <button className="btn-primary full" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={18} /> : <ShieldCheck size={18} />}
            {busy ? "Verifying staff and device…" : "Sign in to assigned shop"}
          </button>
        </form> : <form onSubmit={handleJoinExistingShop} className="auth-form">
          <label>Registered shop-owner username
            <input value={joinOwnerUsername} onChange={(e) => setJoinOwnerUsername(e.target.value)} autoCapitalize="none" minLength={2} maxLength={80} required placeholder="shop.owner" />
          </label>
          <label>Registered shop phone
            <input value={joinOwnerPhone} onChange={(e) => setJoinOwnerPhone(e.target.value)} type="tel" autoComplete="tel" required placeholder="+250 7XX XXX XXX" />
          </label>
          <label>One-time invitation code
            <input value={invitationCode} onChange={(e) => setInvitationCode(e.target.value.toUpperCase())} autoCapitalize="characters" required maxLength={100} placeholder="BB-…" />
          </label>
          <label>Create local desktop password
            <input value={joinPassword} onChange={(e) => setJoinPassword(e.target.value)} type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
          </label>
          <button className="btn-primary full" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={18} /> : <ShieldCheck size={18} />}
            {busy ? "Validating invitation and registering device…" : "Join Existing Shop"}
          </button>
        </form>}

        {error && <div className="inline-alert error"><AlertTriangle size={16} />{error}</div>}
        {notice && <div className="inline-alert info"><ShieldCheck size={16} />{notice}</div>}
        <div className="auth-secure"><ShieldCheck size={15} /> {mode === "OWNER" ? t.secureNote :
          mode === "STAFF" ? "Staff PIN/password hashes are never uploaded. This desktop uses its own local password plus a revocable device token, and every cloud read/write is checked against the assigned role and branch." :
          "Invitation codes are single-use and expire. The server binds this device to the staff account, branch and role before storing a revocable device credential."}</div>
      </div>
    </div>
  </div>;
}
