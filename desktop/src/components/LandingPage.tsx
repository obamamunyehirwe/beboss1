import {
  ArrowDownRight, ArrowRight, BarChart3, Boxes, Building2, ClipboardCheck,
  Cloud, Languages, LockKeyhole, Moon, ShieldCheck, Smartphone, Sun, UserPlus, Users, Warehouse, Zap
} from "lucide-react";
import type { DesktopLanguage } from "../lib/i18n";
import type { AuthEntryMode } from "./AuthScreen";
import type { DesktopPreferences } from "../lib/types";

type Copy = {
  eyebrow: string; headline: string; accent: string; subtitle: string;
  signIn: string; explore: string; trust: string; platform: string;
  sectionEyebrow: string; sectionTitle: string; sectionBody: string;
  features: { title: string; body: string }[];
  footer: string; ownerAccess: string; theme: string;
  navCapabilities: string; navWorkflow: string; navSecurity: string;
  workflowEyebrow: string; workflowTitle: string; workflowBody: string;
  workflowSteps: { title: string; body: string }[];
  backToTop: string;
};
const COPY: Record<DesktopLanguage, Copy> = {
  en: {
    eyebrow: "THE BUSINESS, IN ONE PLACE",
    headline: "Bring every part of your business",
    accent: "into clear view.",
    subtitle: "A connected operations workspace for sales, inventory, customers, teams, branches and stock movement — with live cloud sync, executive visibility and protected offline work.",
    signIn: "Sign in to your shop", explore: "Explore the workspace",
    trust: "Owner access protected by your registered username, phone and password",
    platform: "BE BOSS · RETAIL OPERATIONS",
    navCapabilities: "Capabilities", navWorkflow: "How it works", navSecurity: "Security", backToTop: "Back to top",
    workflowEyebrow: "A CLEAR OPERATING FLOW", workflowTitle: "From first sign-in to confident daily operations.",
    workflowBody: "One connected desktop workspace, backed by verified owner access and the same shop records used across BeBoss.",
    workflowSteps: [
      { title: "Verify your shop", body: "The registered owner signs in before shop information or actions become available." },
      { title: "Run daily operations", body: "Sell, receive stock, serve customers and coordinate staff from one workspace." },
      { title: "Coordinate every location", body: "Keep branches, devices, teams and stock movements visible in one operating view." },
      { title: "Stay synchronized", body: "Work with a protected local recovery queue and reconcile changes with BeBoss Cloud." }
    ],
    sectionEyebrow: "ONE CONNECTED WORKSPACE",
    sectionTitle: "The tools your operation actually uses.",
    sectionBody: "Work with your shop's synchronized records, not sample figures. Your access is verified before any business data is opened.",
    features: [
      { title: "Sales and purchasing", body: "Record sales, manage receipts, track purchases and follow customer balances." },
      { title: "Inventory control", body: "Maintain your catalogue, stock levels, reorder attention and product history." },
      { title: "People and locations", body: "Manage branches, enrolled POS devices, staff roles and available permissions." },
      { title: "Business intelligence", body: "Review sales, gross profit, receivables and shop performance from synchronized records." },
      { title: "Encrypted offline work", body: "Keep supported changes in the encrypted local database and durable sync outbox." },
      { title: "Sync and recovery", body: "Inspect synchronization, verify snapshots and use encrypted backup and restore workflows." },
      { title: "Branch and warehouse network", body: "Coordinate locations, branch leadership, stock positions, cash close-outs and inter-location movement." },
      { title: "Audit-ready governance", body: "Trace approvals, administrator actions, device activity and operational changes in the cloud journal." }
    ],
    footer: "Your shop data stays behind owner authentication.",
    ownerAccess: "Secure owner access", theme: "Appearance"
  },
  rw: {
    eyebrow: "UBUCURUZI BWAWE AHANTU HAMWE",
    headline: "Reba ibikorwa byose by'ubucuruzi",
    accent: "mu buryo busobanutse.",
    subtitle: "Ahantu hamwe ho gucungira kugurisha, ububiko, abakiriya, abakozi, amashami no kwimura ibicuruzwa — hahujwe na internet kandi hakomeza gukora mu buryo burinzwe igihe internet yabuze.",
    signIn: "Injira mu iduka ryawe", explore: "Reba ibikoresho bihari",
    trust: "Kwinjira k'umuyobozi birindwa n'izina ry'ukoresha, telefone n'ijambo ry'ibanga byanditse",
    platform: "BE BOSS · IMICUNGIRE Y'UBUCURUZI",
    navCapabilities: "Ibyo ushobora gucunga", navWorkflow: "Uko ikora", navSecurity: "Umutekano", backToTop: "Subira hejuru",
    workflowEyebrow: "UBURYO BWO GUKORA BUSOBANUTSE", workflowTitle: "Kuva winjiye kugeza ucunga ubucuruzi bwa buri munsi.",
    workflowBody: "Ahantu hamwe ho gukorera kuri mudasobwa, hakoreshejwe kwemeza umuyobozi no gukorana n'amakuru amwe akoreshwa kuri BeBoss.",
    workflowSteps: [
      { title: "Emeza iduka ryawe", body: "Umuyobozi wanditse arabanza kwinjira mbere y'uko amakuru cyangwa ibikorwa by'iduka bifunguka." },
      { title: "Cunga ibikorwa bya buri munsi", body: "Gurisha, yakira ibicuruzwa, korohereza abakiriya no gucunga abakozi ahantu hamwe." },
      { title: "Huza amashami yose", body: "Kurikirana amashami, ibikoresho, abakozi n'iyimurwa ry'ibicuruzwa mu buryo bumwe." },
      { title: "Komeza uhuze amakuru", body: "Koresha ububiko bw'agateganyo burinzwe kandi uhuze impinduka na BeBoss Cloud." }
    ],
    sectionEyebrow: "AHANTU HAMWE HO GUKORERA",
    sectionTitle: "Ibikoresho ubucuruzi bukenera.",
    sectionBody: "Koresha amakuru y'iduka ryawe yahujwe, si imibare y'icyitegererezo. Uburenganzira bwawe buragenzurwa mbere yo gufungura amakuru.",
    features: [
      { title: "Kugurisha no kugura", body: "Andika ibyagurishijwe, ucunge inyemezabwishyu, ugure kandi ukurikirane imyenda y'abakiriya." },
      { title: "Imicungire y'ububiko", body: "Cunga ibicuruzwa, ingano isigaye, ibikeneye kongerwa n'amateka yabyo." },
      { title: "Abakozi n'amashami", body: "Cunga amashami, ibikoresho bya POS byemewe, inshingano z'abakozi n'uburenganzira." },
      { title: "Isesengura ry'ubucuruzi", body: "Reba ibicuruzwa byagurishijwe, inyungu, imyenda n'imikorere ukoresheje amakuru yahujwe." },
      { title: "Gukora offline birinzwe", body: "Impinduka zemewe zibikwa muri database irinzwe n'umurongo utegereje guhuza." },
      { title: "Guhuza no kugarura amakuru", body: "Genza ihuzwa, wemeze snapshots kandi ukoreshe uburyo bwo kubika no kugarura amakuru." },
      { title: "Amashami n'ububiko", body: "Cunga amashami, abayobozi, ibicuruzwa biri muri buri hantu, ibarura ry'amafaranga no kwimura ibicuruzwa." },
      { title: "Igenzura n'umutekano", body: "Kurikirana ibyemezo, ibikorwa by'abayobozi, ibikoresho byemewe n'impinduka zakozwe." }
    ],
    footer: "Amakuru y'iduka arindwa no kwemeza umuyobozi.",
    ownerAccess: "Kwinjira k'umuyobozi kurinzwe", theme: "Imigaragarire"
  },
  fr: {
    eyebrow: "TOUTE L'ACTIVITÉ, AU MÊME ENDROIT",
    headline: "Gardez toute votre activité",
    accent: "clairement en vue.",
    subtitle: "Un espace de gestion connecté pour les ventes, les stocks, les clients, les équipes, les succursales et les transferts — avec synchronisation cloud, visibilité de direction et travail hors ligne protégé.",
    signIn: "Se connecter à votre boutique", explore: "Découvrir l'espace de travail",
    trust: "Accès propriétaire protégé par le nom d’utilisateur, le téléphone et le mot de passe enregistrés",
    platform: "BE BOSS · GESTION COMMERCIALE",
    navCapabilities: "Fonctionnalités", navWorkflow: "Comment ça marche", navSecurity: "Sécurité", backToTop: "Retour en haut",
    workflowEyebrow: "UN FLUX DE TRAVAIL CLAIR", workflowTitle: "De la première connexion à la gestion quotidienne.",
    workflowBody: "Un espace de travail sur ordinateur, avec un accès propriétaire vérifié et les mêmes données de boutique que les autres applications BeBoss.",
    workflowSteps: [
      { title: "Vérifier votre boutique", body: "Le propriétaire enregistré se connecte avant l'accès aux informations et aux opérations de la boutique." },
      { title: "Gérer les opérations", body: "Vendez, réceptionnez les stocks, servez les clients et coordonnez les équipes au même endroit." },
      { title: "Coordonner les sites", body: "Consultez les succursales, appareils, équipes et mouvements de stock dans une seule vue." },
      { title: "Rester synchronisé", body: "Utilisez une file locale protégée et réconciliez les modifications avec BeBoss Cloud." }
    ],
    sectionEyebrow: "UN ESPACE DE TRAVAIL CONNECTÉ",
    sectionTitle: "Les outils utiles à vos opérations.",
    sectionBody: "Travaillez sur les données synchronisées de votre boutique, pas sur des chiffres fictifs. Votre accès est vérifié avant toute ouverture des données.",
    features: [
      { title: "Ventes et achats", body: "Enregistrez les ventes, gérez les reçus, suivez les achats et les soldes clients." },
      { title: "Gestion des stocks", body: "Gérez le catalogue, les niveaux de stock, les réapprovisionnements et l'historique." },
      { title: "Équipes et succursales", body: "Gérez les succursales, les terminaux POS inscrits, les rôles et les autorisations." },
      { title: "Analyse commerciale", body: "Consultez les ventes, la marge brute, les créances et les performances à partir des données synchronisées." },
      { title: "Travail hors ligne chiffré", body: "Conservez les modifications prises en charge dans la base locale chiffrée et la file de synchronisation." },
      { title: "Synchronisation et récupération", body: "Inspectez la synchronisation, vérifiez les instantanés et utilisez les sauvegardes chiffrées." },
      { title: "Réseau de succursales et dépôts", body: "Coordonnez les sites, les responsables, les stocks, les clôtures de caisse et les transferts." },
      { title: "Gouvernance traçable", body: "Suivez les validations, les actions administratives et l'activité des appareils dans le journal cloud." }
    ],
    footer: "Les données de votre boutique restent protégées par l'authentification du propriétaire.",
    ownerAccess: "Accès propriétaire sécurisé", theme: "Apparence"
  },
  sw: {
    eyebrow: "BIASHARA YAKO, MAHALI PAMOJA",
    headline: "Ona kila sehemu ya biashara",
    accent: "kwa uwazi zaidi.",
    subtitle: "Sehemu iliyounganishwa ya mauzo, bidhaa, wateja, timu, matawi na uhamishaji wa bidhaa — yenye usawazishaji wa wingu, ripoti za uongozi na kazi salama bila intaneti.",
    signIn: "Ingia kwenye duka lako", explore: "Chunguza sehemu ya kazi",
    trust: "Ufikiaji wa mmiliki unalindwa kwa jina la mtumiaji, simu na nenosiri vilivyosajiliwa",
    platform: "BE BOSS · UENDESHAJI WA BIASHARA",
    navCapabilities: "Vipengele", navWorkflow: "Jinsi inavyofanya kazi", navSecurity: "Usalama", backToTop: "Rudi juu",
    workflowEyebrow: "MTIRIRIKO WAZI WA KAZI", workflowTitle: "Kutoka kuingia kwa mara ya kwanza hadi usimamizi wa kila siku.",
    workflowBody: "Eneo moja la kazi kwenye kompyuta, lenye uthibitishaji wa mmiliki na rekodi zilezile za duka zinazotumiwa na BeBoss.",
    workflowSteps: [
      { title: "Thibitisha duka lako", body: "Mmiliki aliyesajiliwa huingia kabla ya taarifa au shughuli za duka kufunguliwa." },
      { title: "Simamia shughuli za kila siku", body: "Uza, pokea bidhaa, hudumia wateja na ratibu wafanyakazi katika eneo moja." },
      { title: "Unganisha maeneo yote", body: "Fuatilia matawi, vifaa, timu na uhamishaji wa bidhaa katika mwonekano mmoja." },
      { title: "Endelea kusawazisha", body: "Tumia foleni salama ya ndani na linganisha mabadiliko na BeBoss Cloud." }
    ],
    sectionEyebrow: "SEHEMU MOJA ILIYOUNGANISHWA",
    sectionTitle: "Zana za shughuli zako za kila siku.",
    sectionBody: "Tumia rekodi halisi zilizosawazishwa za duka lako, si takwimu za mfano. Ufikiaji wako unathibitishwa kabla ya data kufunguliwa.",
    features: [
      { title: "Mauzo na manunuzi", body: "Rekodi mauzo, simamia risiti, fuatilia manunuzi na salio la wateja." },
      { title: "Udhibiti wa bidhaa", body: "Simamia orodha ya bidhaa, viwango vya akiba na bidhaa zinazohitaji kuongezwa." },
      { title: "Wafanyakazi na matawi", body: "Simamia matawi, vifaa vya POS vilivyosajiliwa, majukumu na ruhusa." },
      { title: "Uchambuzi wa biashara", body: "Chunguza mauzo, faida ghafi, madeni na utendaji kwa rekodi zilizosawazishwa." },
      { title: "Kazi fiche bila intaneti", body: "Hifadhi mabadiliko yanayotumika katika hifadhidata fiche na foleni ya kusawazisha." },
      { title: "Usawazishaji na urejeshaji", body: "Kagua usawazishaji, thibitisha snapshots na tumia nakala fiche za kurejesha." },
      { title: "Matawi na maghala", body: "Simamia maeneo, wasimamizi, akiba za bidhaa, hesabu za fedha na uhamishaji wa bidhaa." },
      { title: "Udhibiti unaofuatilika", body: "Fuatilia idhini, vitendo vya wasimamizi, vifaa na mabadiliko katika kumbukumbu ya wingu." }
    ],
    footer: "Data ya duka lako inalindwa nyuma ya uthibitishaji wa mmiliki.",
    ownerAccess: "Ufikiaji salama wa mmiliki", theme: "Mwonekano"
  }
};

const FEATURE_ICONS = [BarChart3, Boxes, Building2, Zap, LockKeyhole, Cloud, Warehouse, ClipboardCheck];

export function LandingPage({
  language, theme, onLanguageChange, onThemeChange, onSignIn, onOpenAdmin
}: {
  language: DesktopLanguage;
  theme: DesktopPreferences["theme"];
  onLanguageChange: (value: DesktopLanguage) => void;
  onThemeChange: (value: DesktopPreferences["theme"]) => void;
  onSignIn: (mode: AuthEntryMode) => void;
  onOpenAdmin: () => void;
}) {
  const t = COPY[language];
  const isDark = theme === "dark";
  return (
    <main className="landing-screen" data-mode={theme} aria-label="BeBoss Desktop introduction">
      <div className="landing-atmosphere" aria-hidden="true"><i /><b /><span /></div>
      <header className="landing-header">
        <a className="landing-brand" href="#top" aria-label="BeBoss home">
          <img src="/beboss-app-icon.png" alt="" />
          <span><strong>BeBoss</strong><small>DESKTOP</small></span>
        </a>
        <nav className="landing-nav" aria-label="Main navigation">
          <a href="#capabilities">{t.navCapabilities}</a>
          <a href="#workflow">{t.navWorkflow}</a>
          <a href="#security">{t.navSecurity}</a>
        </nav>
        <div className="landing-header-actions">
          <label className="landing-language" title="Language">
            <Languages size={15} />
            <select aria-label="Language" value={language} onChange={(event) => onLanguageChange(event.target.value as DesktopLanguage)}>
              <option value="en">EN</option><option value="rw">RW</option><option value="fr">FR</option><option value="sw">SW</option>
            </select>
          </label>
          <button type="button" className="landing-theme" onClick={() => onThemeChange(isDark ? "light" : "dark")} aria-label={isDark ? "Switch to light appearance" : "Switch to dark appearance"} title={t.theme} aria-pressed={isDark}>
            {isDark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button className="landing-login landing-login-small" onClick={() => onSignIn("OWNER")}>{t.signIn}<ArrowRight size={15} /></button>
          <button className="landing-admin-entry" type="button" onClick={onOpenAdmin} title="Open the separately authenticated Master Admin Console"><ShieldCheck size={14} />Master Admin</button>
        </div>
      </header>

      <section className="landing-hero" id="top" aria-labelledby="landing-title">
        <div className="landing-hero-copy">
          <span className="landing-eyebrow"><span />{t.eyebrow}</span>
          <h1 id="landing-title">{t.headline}<em>{t.accent}</em></h1>
          <p>{t.subtitle}</p>
          <div className="landing-entry-grid" role="group" aria-label="Choose how to access your BeBoss shop">
            <button type="button" className="landing-entry-card landing-entry-owner" onClick={() => onSignIn("OWNER")}>
              <span className="landing-entry-icon"><Building2 size={21} /></span>
              <span className="landing-entry-copy"><strong>Business owner</strong><small>Manage your shop, branches, finance and operations.</small></span>
              <ArrowRight className="landing-entry-arrow" size={17} />
            </button>
            <button type="button" className="landing-entry-card" onClick={() => onSignIn("STAFF")}>
              <span className="landing-entry-icon"><Users size={21} /></span>
              <span className="landing-entry-copy"><strong>Staff sign in</strong><small>Open your assigned role and branch workspace.</small></span>
              <ArrowRight className="landing-entry-arrow" size={17} />
            </button>
            <button type="button" className="landing-entry-card" onClick={() => onSignIn("JOIN")}>
              <span className="landing-entry-icon"><UserPlus size={21} /></span>
              <span className="landing-entry-copy"><strong>Join existing shop</strong><small>Redeem your shop invitation and register this desktop.</small></span>
              <ArrowRight className="landing-entry-arrow" size={17} />
            </button>
          </div>
          <div className="landing-hero-actions">
            <a className="landing-explore" href="#capabilities">{t.explore}<ArrowDownRight size={17} /></a>
          </div>
          <div className="landing-assurance"><ShieldCheck size={16} /><span>{t.trust}</span></div>
        </div>
        <div className="landing-hero-visual" aria-label="BeBoss retail workspace">
          <div className="landing-visual-orbit landing-orbit-one" />
          <div className="landing-visual-orbit landing-orbit-two" />
          <div className="landing-glass-panel">
            <div className="landing-visual-top"><span className="landing-live-dot" />{t.platform}<span className="landing-visual-version">DESKTOP</span></div>
            <div className="landing-photo-frame">
              <img src="/Friendly Modern Store Checkout.png" alt="Modern retail checkout" />
              <div className="landing-photo-shade" />
              <div className="landing-photo-brand"><img src="/beboss-app-logo.png" alt="BeBoss" /></div>
              <div className="landing-photo-wordmark"><img src="/beboss-wordmark-light.png" alt="BeBoss" /></div>
            </div>
            <div className="landing-visual-bottom">
              <span><LockKeyhole size={14} />SQLCipher local storage</span>
              <span><Cloud size={14} />Owner-authorized cloud sync</span>
            </div>
          </div>
          <div className="landing-float-card landing-float-card-a"><span><ShieldCheck size={15} /></span><div><strong>Protected workspace</strong><small>Registered owner credentials</small></div></div>
          <div className="landing-float-card landing-float-card-b"><span><Smartphone size={15} /></span><div><strong>Connected operations</strong><small>Mobile + desktop</small></div></div>
        </div>
      </section>

      <section className="landing-capabilities" id="capabilities" aria-labelledby="landing-capabilities-title">
        <div className="landing-section-heading">
          <div><span className="landing-eyebrow">{t.sectionEyebrow}</span><h2 id="landing-capabilities-title">{t.sectionTitle}</h2></div>
          <p>{t.sectionBody}</p>
        </div>
        <div className="landing-feature-grid">
          {t.features.map((feature, index) => {
            const Icon = FEATURE_ICONS[index];
            return <article className="landing-feature" key={feature.title}>
              <span className="landing-feature-icon"><Icon size={20} /></span>
              <span className="landing-feature-number">0{index + 1}</span>
              <h3>{feature.title}</h3>
              <p>{feature.body}</p>
            </article>;
          })}
        </div>
      </section>

      <section className="landing-workflow" id="workflow" aria-labelledby="landing-workflow-title">
        <div className="landing-workflow-heading">
          <div><span className="landing-eyebrow">{t.workflowEyebrow}</span><h2 id="landing-workflow-title">{t.workflowTitle}</h2></div>
          <p>{t.workflowBody}</p>
        </div>
        <div className="landing-workflow-grid">
          {t.workflowSteps.map((step, index) => (
            <article className="landing-workflow-step" key={step.title}>
              <span className="landing-workflow-number">0{index + 1}</span>
              <span className="landing-workflow-connector" aria-hidden="true"><ArrowRight size={15} /></span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="landing-security" id="security" aria-label={t.ownerAccess}>
        <div className="landing-security-symbol"><LockKeyhole size={23} /></div>
        <div><span className="landing-eyebrow">{t.ownerAccess}</span><strong>{t.footer}</strong></div>
        <button className="landing-security-action" onClick={() => onSignIn("OWNER")}>{t.signIn}<ArrowRight size={16} /></button>
      </section>
      <footer className="landing-footer"><span>© {new Date().getFullYear()} BeBoss Retail Operations</span><span>{t.platform}</span><a href="#top" className="landing-back-top">{t.backToTop} ↑</a></footer>
    </main>
  );
}
