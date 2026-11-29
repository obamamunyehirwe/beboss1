import type React from "react";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, KeyRound, LoaderCircle, ShieldCheck, Smartphone, Sparkles, Zap } from "lucide-react";
import {
  type OwnerCredentials,
  requestOwnerOtp,
  setOwnerPassword,
  signInOwnerWithPassword,
  toOwnerPhoneE164,
  verifyOwnerOtp
} from "../lib/cloud";
import type { DesktopPreferences } from "../lib/types";
import { errorText } from "../lib/format";

type AuthLang = "EN" | "RW" | "FR" | "SW";
type AuthMode = "login" | "setup" | "verify" | "set-password";

const AUTH_COPY: Record<AuthLang, {
  marketing: string; headline: string; headlineEm: string; headlineSub: string;
  showcaseTitle: string; showcaseFoot: string[];
  pillEncrypted: string; pillSync: string; pillPlatforms: string; foot: string;
  formEyebrow: string; formTitle: string; formSubtitle: string;
  usernameLabel: string; phoneLabel: string; passwordLabel: string; newPasswordLabel: string;
  confirmPasswordLabel: string; codeLabel: string;
  usernamePlaceholder: string; phonePlaceholder: string; passwordPlaceholder: string;
  confirmPasswordPlaceholder: string; codePlaceholder: string;
  signInBtn: string; startSetupBtn: string; sendCodeBtn: string; verifyCodeBtn: string; savePasswordBtn: string;
  setupTitle: string; setupSubtitle: string; phoneVerifiedNotice: string; busy: string; changeOwner: string;
  sentNotice: string; smsTip: string; secureNote: string;
  language: string; backToHome: string; backToSignIn: string;
}> = {
  EN: {
    marketing: "RETAIL OPERATIONS PLATFORM", headline: "Run your business.",
    headlineEm: "From one command centre.",
    headlineSub: "Sales, inventory, customers, branches and staff — in sync with your BeBoss shop.",
    showcaseTitle: "SHOP PERFORMANCE",
    showcaseFoot: ["Sales intelligence", "Inventory control", "Multi-branch sync"],
    pillEncrypted: "Encrypted", pillSync: "Real-time sync", pillPlatforms: "Mobile + Desktop",
    foot: "SECURE OWNER ACCESS · ENGLISH · IKINYARWANDA · FRANÇAIS · KISWAHILI",
    formEyebrow: "OWNER SIGN IN", formTitle: "Welcome to BeBoss",
    formSubtitle: "Sign in with the username, registered shop phone and owner password. Your cloud records are loaded after the server confirms your shop access.",
    usernameLabel: "Shop owner username", phoneLabel: "Registered mobile number",
    passwordLabel: "Shop owner password", newPasswordLabel: "New desktop password", confirmPasswordLabel: "Confirm new password",
    codeLabel: "One-time SMS code",
    usernamePlaceholder: "your-shop-username", phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Enter your shop owner password",
    confirmPasswordPlaceholder: "Enter the password again",
    codePlaceholder: "Enter the code received by SMS",
    signInBtn: "Sign in and open my dashboard",
    startSetupBtn: "First time? Set up or reset desktop password",
    sendCodeBtn: "Send one-time setup code",
    verifyCodeBtn: "Verify phone and continue",
    savePasswordBtn: "Save desktop password",
    setupTitle: "Set up your desktop password",
    phoneVerifiedNotice: "Phone verified. Choose and save your desktop password.",
    setupSubtitle: "This one-time step verifies your registered phone and creates a Supabase owner password for desktop sign-in. The Android password remains local: it is not copied from or checked against the phone. Type the same password here if you want the same password on both devices.",
    busy: "Please wait…",
    changeOwner: "Change owner details",
    sentNotice: "A one-time setup code was requested for your registered shop-owner phone.",
    smsTip: "Use this SMS only to set up or reset the desktop password. Regular desktop sign-ins use your password and do not send an SMS.",
    secureNote: "Your password is sent securely to Supabase Auth and is never saved in the desktop cache.",
    language: "Language", backToHome: "Back to welcome", backToSignIn: "Back to sign in"
  },
  RW: {
    marketing: "URUBURO RW'IMICUNGIRE Y'UBUCURUZI", headline: "Cunga ubucuruzi bwawe.",
    headlineEm: "Uhereye ahantu hamwe.",
    headlineSub: "Kugurisha, ububiko, abakiriya, amashami n'abakozi — bihuzwa n'iduka ryawe rya BeBoss.",
    showcaseTitle: "IMIKORERE Y'IDUKA",
    showcaseFoot: ["Isesengura ry'igurisha", "Igenzura ry'ububiko", "Guhuza amashami"],
    pillEncrypted: "Byarinzwe", pillSync: "Guhuza ako kanya", pillPlatforms: "Telefone + Mudasobwa",
    foot: "KWINJIRA KW'UMUKURU KURINZWE · IKINYARWANDA · IGIFARANSA · IGISWAHILI · ICYONGEREZA",
    formEyebrow: "KWINJIRA KW'UMUKURU", formTitle: "Murakaza neza kuri BeBoss",
    formSubtitle: "Injira ukoresheje izina ry'ukoresha, telefone yanditse ku iduka n'ijambo ry'ibanga ry'umukuru. Amakuru yo kuri cloud afungurwa nyuma yo kwemezwa n'uburyo bw'umutekano.",
    usernameLabel: "Izina ry'umukuru w'iduka", phoneLabel: "Numero ya telefone yanditse",
    passwordLabel: "Ijambo ry'ibanga ry'umukuru", newPasswordLabel: "Ijambo rishya ry'ibanga rya mudasobwa", confirmPasswordLabel: "Ongera ijambo ry'ibanga",
    codeLabel: "Kode imwe yo kuri SMS",
    usernamePlaceholder: "izina-ry-iduka", phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Andika ijambo ry'ibanga ry'iduka",
    confirmPasswordPlaceholder: "Ongera uryandike",
    codePlaceholder: "Andika kode wakiriye kuri SMS",
    signInBtn: "Injira ufungure dashboard yanjye",
    startSetupBtn: "Ni ubwa mbere? Tegura cyangwa uhindure ijambo ry'ibanga",
    sendCodeBtn: "Ohereza kode yo gutegura",
    verifyCodeBtn: "Emeza telefone ukomeze",
    savePasswordBtn: "Bika ijambo ry'ibanga rya mudasobwa",
    setupTitle: "Tegura ijambo ry'ibanga rya mudasobwa",
    phoneVerifiedNotice: "Telefone yemejwe. Hitamo ijambo ry'ibanga rya mudasobwa uribike.",
    setupSubtitle: "Iyi ntambwe ikorwa rimwe kugira ngo hemezwe telefone yawe hanyuma hashyirweho ijambo ry'ibanga rya Supabase ryo kwinjira kuri mudasobwa. Ijambo ry'ibanga rya Android riguma kuri telefone; ntirikopororwa cyangwa ngo rigenzurwe na cloud. Andika iryo ryo kuri telefone hano niba ushaka ko bihura.",
    busy: "Tegereza…", changeOwner: "Hindura amakuru y'umukuru",
    sentNotice: "Kode yo gutegura ijambo ry'ibanga yasabwe kuri telefone y'umukuru yanditse.",
    smsTip: "Iyi SMS ikoreshwa gusa mu gutegura cyangwa guhindura ijambo ry'ibanga rya mudasobwa. Kwinjira bisanzwe ntibisaba SMS.",
    secureNote: "Ijambo ry'ibanga rijya muri Supabase Auth mu buryo burinzwe kandi ntiribikwa muri cache ya mudasobwa.",
    language: "Ururimi", backToHome: "Subira ku ntangiriro", backToSignIn: "Subira ku kwinjira"
  },
  FR: {
    marketing: "PLATEFORME DE GESTION COMMERCIALE", headline: "Pilotez votre activité.",
    headlineEm: "Depuis un centre unique.",
    headlineSub: "Ventes, stocks, clients, succursales et équipes — synchronisés avec votre boutique BeBoss.",
    showcaseTitle: "PERFORMANCE DE LA BOUTIQUE",
    showcaseFoot: ["Analyse des ventes", "Contrôle des stocks", "Synchronisation multi-sites"],
    pillEncrypted: "Chiffré", pillSync: "Synchronisation en direct", pillPlatforms: "Mobile + Bureau",
    foot: "ACCÈS PROPRIÉTAIRE SÉCURISÉ · FRANÇAIS · IKINYARWANDA · KISWAHILI · ANGLAIS",
    formEyebrow: "CONNEXION PROPRIÉTAIRE", formTitle: "Bienvenue sur BeBoss",
    formSubtitle: "Connectez-vous avec le nom d'utilisateur, le téléphone enregistré de la boutique et le mot de passe du propriétaire. Les données cloud sont chargées après validation de vos droits.",
    usernameLabel: "Nom d'utilisateur du propriétaire", phoneLabel: "Numéro mobile enregistré",
    passwordLabel: "Mot de passe du propriétaire", newPasswordLabel: "Nouveau mot de passe du bureau", confirmPasswordLabel: "Confirmer le nouveau mot de passe",
    codeLabel: "Code SMS à usage unique",
    usernamePlaceholder: "nom-de-votre-boutique", phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Saisissez le mot de passe du propriétaire",
    confirmPasswordPlaceholder: "Saisissez-le à nouveau",
    codePlaceholder: "Saisissez le code reçu par SMS",
    signInBtn: "Se connecter et ouvrir le tableau de bord",
    startSetupBtn: "Première connexion ? Créer ou réinitialiser le mot de passe",
    sendCodeBtn: "Envoyer le code de configuration",
    verifyCodeBtn: "Vérifier le téléphone et continuer",
    savePasswordBtn: "Enregistrer le mot de passe du bureau",
    setupTitle: "Configurer le mot de passe du bureau",
    phoneVerifiedNotice: "Téléphone vérifié. Choisissez et enregistrez le mot de passe du bureau.",
    setupSubtitle: "Cette étape unique vérifie le téléphone enregistré et crée un mot de passe Supabase pour la connexion au bureau. Le mot de passe Android reste local : il n'est ni copié ni comparé par le cloud. Saisissez la même valeur ici pour utiliser le même mot de passe sur les deux appareils.",
    busy: "Veuillez patienter…", changeOwner: "Modifier les coordonnées",
    sentNotice: "Un code de configuration a été demandé pour votre téléphone de propriétaire enregistré.",
    smsTip: "Ce SMS sert uniquement à créer ou réinitialiser le mot de passe du bureau. Les connexions normales n'envoient aucun SMS.",
    secureNote: "Le mot de passe est transmis à Supabase Auth de manière sécurisée et n'est jamais conservé dans le cache du bureau.",
    language: "Langue", backToHome: "Retour à l’accueil", backToSignIn: "Retour à la connexion"
  },
  SW: {
    marketing: "JUKWAA LA UENDESHAJI WA BIASHARA", headline: "Simamia biashara yako.",
    headlineEm: "Kutoka kituo kimoja.",
    headlineSub: "Mauzo, bidhaa, wateja, matawi na wafanyakazi — vimesawazishwa na duka lako la BeBoss.",
    showcaseTitle: "UTENDAJI WA DUKA",
    showcaseFoot: ["Uchambuzi wa mauzo", "Udhibiti wa bidhaa", "Usawazishaji wa matawi"],
    pillEncrypted: "Imesimbwa", pillSync: "Usawazishaji wa moja kwa moja", pillPlatforms: "Simu + Kompyuta",
    foot: "UFIKIAJI SALAMA WA MMILIKI · KISWAHILI · IKINYARWANDA · KIFARANSA · KIINGEREZA",
    formEyebrow: "INGIA KAMA MMILIKI", formTitle: "Karibu BeBoss",
    formSubtitle: "Ingia kwa kutumia jina la mtumiaji, namba ya simu ya duka iliyosajiliwa na nenosiri la mmiliki. Data ya wingu itapakiwa baada ya seva kuthibitisha ruhusa zako.",
    usernameLabel: "Jina la mtumiaji wa mmiliki", phoneLabel: "Namba ya simu iliyosajiliwa",
    passwordLabel: "Nenosiri la mmiliki", newPasswordLabel: "Nenosiri jipya la kompyuta", confirmPasswordLabel: "Thibitisha nenosiri jipya",
    codeLabel: "Namba ya SMS ya mara moja",
    usernamePlaceholder: "jina-la-duka", phonePlaceholder: "+250 7XX XXX XXX",
    passwordPlaceholder: "Weka nenosiri la mmiliki wa duka",
    confirmPasswordPlaceholder: "Weka nenosiri tena",
    codePlaceholder: "Weka namba uliyopokea kwa SMS",
    signInBtn: "Ingia na ufungue dashibodi",
    startSetupBtn: "Mara ya kwanza? Tengeneza au weka upya nenosiri",
    sendCodeBtn: "Tuma namba ya usanidi",
    verifyCodeBtn: "Thibitisha simu na uendelee",
    savePasswordBtn: "Hifadhi nenosiri la kompyuta",
    setupTitle: "Sanidi nenosiri la kompyuta",
    phoneVerifiedNotice: "Simu imethibitishwa. Chagua na uhifadhi nenosiri la kompyuta.",
    setupSubtitle: "Hatua hii ya mara moja inathibitisha simu iliyosajiliwa na kuunda nenosiri la Supabase kwa kuingia kwenye kompyuta. Nenosiri la Android hubaki kwenye simu; halinakiliwi wala kulinganishwa na wingu. Andika nenosiri hilo hilo hapa ikiwa unataka kutumia nenosiri moja kwenye vifaa vyote viwili.",
    busy: "Tafadhali subiri…", changeOwner: "Badilisha maelezo ya mmiliki",
    sentNotice: "Ombi la namba ya usanidi limetumwa kwa simu ya mmiliki iliyosajiliwa.",
    smsTip: "SMS hii ni kwa ajili ya kuweka au kubadilisha nenosiri la kompyuta pekee. Kuingia kwa kawaida hakutumi SMS.",
    secureNote: "Nenosiri hutumwa kwa Supabase Auth kwa usalama na halihifadhiwi kwenye cache ya kompyuta.",
    language: "Lugha", backToHome: "Rudi mwanzo", backToSignIn: "Rudi kuingia"
  }
};

export function AuthScreen({
  onAuthenticated, onBack, theme
}: {
  onAuthenticated: (owner: OwnerCredentials) => Promise<void>;
  onBack: () => void;
  theme: DesktopPreferences["theme"];
}) {
  const [lang, setLang] = useState<AuthLang>("EN");
  const [mode, setMode] = useState<AuthMode>("login");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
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
    // The password and SMS code are never persisted by the desktop renderer.
    await window.beBossDesktop.secureStore.set("owner-identity", JSON.stringify(owner));
    setPassword("");
    setConfirmPassword("");
    setCode("");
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

  async function sendSetupCode(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const owner = credentials();
      await requestOwnerOtp(owner);
      setPhone(owner.phone);
      setMode("verify");
      setNotice(t.sentNotice);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function verifySetupCode(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const owner = credentials();
      await verifyOwnerOtp(owner.phone, code);
      setCode("");
      setMode("set-password");
      setNotice(t.phoneVerifiedNotice);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function saveNewPassword(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const owner = credentials();
      if (password.trim().length < 6 || password.trim().length > 128) {
        throw new Error("Use a password with 6–128 characters.");
      }
      if (password.trim() !== confirmPassword.trim()) {
        throw new Error("The password confirmation does not match.");
      }
      await setOwnerPassword(password, owner.phone);
      await finishAuthentication(owner);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  function startPasswordSetup() {
    setMode("setup");
    setPassword("");
    setConfirmPassword("");
    setCode("");
    setError("");
    setNotice("");
  }

  function returnToSignIn() {
    setMode("login");
    setPassword("");
    setConfirmPassword("");
    setCode("");
    setError("");
    setNotice("");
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
        <div className="auth-form-icon">{mode === "login" ? <ShieldCheck size={23} /> : <KeyRound size={23} />}</div>
        <span className="eyebrow muted">{mode === "login" ? t.formEyebrow : t.setupTitle}</span>
        <h2>{mode === "login" ? t.formTitle : mode === "setup" ? t.setupTitle : t.setupTitle}</h2>
        <p className="muted">{mode === "login" ? t.formSubtitle : t.setupSubtitle}</p>

        <form
          onSubmit={mode === "login" ? handleSignIn : mode === "setup" ? sendSetupCode : mode === "verify" ? verifySetupCode : saveNewPassword}
          className="auth-form"
        >
          <label>{t.usernameLabel}
            <input value={username} onChange={(e) => setUsername(e.target.value)} minLength={2} maxLength={80} autoComplete="username" required disabled={mode === "verify" || mode === "set-password"} placeholder={t.usernamePlaceholder} />
          </label>
          <label>{t.phoneLabel}
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" autoComplete="tel" required disabled={mode === "verify" || mode === "set-password"} placeholder={t.phonePlaceholder} />
          </label>

          {(mode === "login" || mode === "set-password") && <label>{mode === "set-password" ? t.newPasswordLabel : t.passwordLabel}
            <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={6} maxLength={128} required placeholder={t.passwordPlaceholder} />
          </label>}

          {mode === "verify" && <label>{t.codeLabel}
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))} inputMode="numeric" autoComplete="one-time-code" minLength={4} maxLength={8} required placeholder={t.codePlaceholder} />
          </label>}
          {mode === "set-password" && <label>{t.confirmPasswordLabel}
            <input value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} type="password" autoComplete="new-password" minLength={6} maxLength={128} required placeholder={t.confirmPasswordPlaceholder} />
          </label>}

          {error && <div className="inline-alert error"><AlertTriangle size={16} />{error}</div>}
          {notice && <div className="inline-alert info"><ShieldCheck size={16} />{notice}</div>}
          {mode === "verify" && <div style={{ fontSize: "0.8rem", color: "var(--muted-foreground, #666)", background: "rgba(0,0,0,0.03)", padding: "8px 12px", borderRadius: "6px", display: "flex", gap: "8px", alignItems: "flex-start", marginTop: "4px" }}>
            <Smartphone size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
            <span>{t.smsTip}</span>
          </div>}

          <button className="btn-primary full" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={18} /> : mode === "login" ? <ShieldCheck size={18} /> : mode === "setup" ? <Smartphone size={18} /> : <KeyRound size={18} />}
            {busy ? t.busy : mode === "login" ? t.signInBtn : mode === "setup" ? t.sendCodeBtn : mode === "verify" ? t.verifyCodeBtn : t.savePasswordBtn}
          </button>

          {mode === "login" && <button
            type="button"
            className="btn-quiet full"
            onClick={startPasswordSetup}
            disabled={busy}
            style={{ marginTop: "10px" }}
          >{t.startSetupBtn}</button>}

          {mode !== "login" && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginTop: "10px" }}>
            {mode === "verify" && <button
              type="button"
              className="btn-secondary full"
              onClick={() => { setMode("setup"); setCode(""); setError(""); setNotice(""); }}
              disabled={busy}
            >{t.changeOwner}</button>}
            {mode === "setup" && <button
              type="button"
              className="btn-secondary full"
              onClick={returnToSignIn}
              disabled={busy}
            >{t.backToSignIn}</button>}
            {(mode === "verify" || mode === "set-password") && <button
              type="button"
              className="btn-quiet full"
              onClick={returnToSignIn}
              disabled={busy}
            >{t.backToSignIn}</button>}
          </div>}
        </form>
        <div className="auth-secure"><ShieldCheck size={15} /> {t.secureNote}</div>
      </div>
    </div>
  </div>;
}
