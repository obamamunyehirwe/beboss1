export type BeBossLanguage = 'en' | 'rw' | 'fr' | 'sw';
export type BeBossTheme = 'LIGHT' | 'DARK' | 'SYSTEM';

export const LANGUAGE_OPTIONS: Array<{ label: string; value: BeBossLanguage }> = [
  { label: 'English', value: 'en' }, { label: 'Ikinyarwanda', value: 'rw' },
  { label: 'Français', value: 'fr' }, { label: 'Kiswahili', value: 'sw' }
];

const dictionaries: Record<Exclude<BeBossLanguage, 'en'>, Record<string, string>> = {
  rw: {
    'Dashboard':'Incamake','Point of sale':'Kugurisha','Inventory':'Ububiko','Customers & credit':'Abakiriya n’imyenda',
    'Sales history':'Amateka y’igurisha','Reports & analytics':'Raporo n’isesengura','Purchases':'Ibyaguzwe',
    'Branches':'Amashami','Staff':'Abakozi','Sync & device health':'Guhuza amakuru n’ibikoresho',
    'Subscription':'Ifatabuguzi','Settings':'Igenamiterere','Master administration':'Ubuyobozi bukuru',
    'Save':'Bika','Cancel':'Hagarika','Close':'Funga','Search':'Shakisha','Add product':'Ongeraho igicuruzwa',
    'Add customer':'Ongeraho umukiriya','Receive payment':'Akira ubwishyu','Statement PDF':'Incamake ya PDF',
    'Send reminder':'Ohereza ubutumwa bwo kwibutsa','Edit':'Hindura','Archive':'Bika mu bubiko',
    'Restore customer':'Subizaho umukiriya','Export':'Ohereza hanze','Import':'Injiza','Checkout':'Ishyura',
    'Clear':'Siba','Hold':'Bika by’agateganyo','Security':'Umutekano','Terminal protection':'Kurinda igikoresho',
    'Auto-lock after background':'Kwifunga nyuma yo guhagarara','Receipt layout':'Imiterere ya fagitire',
    'Thermal paper width':'Ubugari bw’urupapuro rwa printer','Encrypted database health':'Ubuzima bw’ububiko bwabitswe',
    'Verify database integrity':'Genzura ubusugire bw’amakuru','Optimize database safely':'Tunganya ububiko mu mutekano',
    'Enable Face ID / Touch ID':'Koresha Face ID / Touch ID','Test biometric unlock':'Gerageza gufungura ukoresheje biometrics',
    'Export encrypted backup':'Ohereza kopi y’amakuru yabitswe','Import encrypted backup':'Injiza kopi y’amakuru yabitswe',
    'Android / iPhone shop DataShare':'Kohereza amakuru hagati ya Android na iPhone',
    'Receipt printer (Bluetooth LE)':'Printer ya fagitire (Bluetooth LE)','Language':'Ururimi',
    'Appearance':'Imigaragarire','Light':'Urumuri','Dark':'Umwijima','System':'Imiterere ya telefoni',
    'Notifications':'Ubutumwa bw’imenyesha','Enable notifications':'Emera ubutumwa bw’imenyesha',
    'Test notification':'Gerageza ubutumwa bw’imenyesha','Background synchronization':'Guhuza amakuru inyuma',
    'Local network & Wi-Fi sync':'Guhuza amakuru kuri Wi-Fi','Find nearby BeBoss hubs':'Shakisha ibikoresho bya BeBoss biri hafi',
    'Start iPhone hub':'Tangira iPhone ibe hub','Stop iPhone hub':'Hagarika iPhone hub',
    'Sync with hub':'Huza na hub','Enter hub IP address':'Andika aderesi ya IP ya hub',
    'Pending changes':'Impinduka zitegereje','Internet connection':'Uburyo bwa interineti','Offline':'Nta murongo',
    'Connected':'Birahujwe','Payment':'Ubwishyu','Customer':'Umukiriya','Amount':'Amafaranga','Total':'Igiteranyo',
    'Paid':'Yishyuwe','Outstanding':'Asigaye kwishyurwa','Products':'Ibicuruzwa','Stock':'Ububiko',
    'Supplier':'Utanga ibicuruzwa','Branch':'Ishami','Date':'Itariki','Quantity':'Umubare','Price':'Igiciro',
    'Profit':'Inyungu','Revenue':'Amafaranga yinjiye'
  },
  fr: {
    'Dashboard':'Tableau de bord','Point of sale':'Point de vente','Inventory':'Stock',
    'Customers & credit':'Clients et crédits','Sales history':'Historique des ventes',
    'Reports & analytics':'Rapports et analyses','Purchases':'Achats','Branches':'Succursales','Staff':'Personnel',
    'Sync & device health':'Synchronisation et état des appareils','Subscription':'Abonnement','Settings':'Paramètres',
    'Master administration':'Administration centrale','Save':'Enregistrer','Cancel':'Annuler','Close':'Fermer',
    'Search':'Rechercher','Add product':'Ajouter un produit','Add customer':'Ajouter un client',
    'Receive payment':'Recevoir un paiement','Statement PDF':'Relevé PDF','Send reminder':'Envoyer un rappel',
    'Edit':'Modifier','Archive':'Archiver','Restore customer':'Restaurer le client','Export':'Exporter','Import':'Importer',
    'Checkout':'Encaisser','Clear':'Effacer','Hold':'Mettre en attente','Security':'Sécurité',
    'Terminal protection':'Protection du terminal','Auto-lock after background':'Verrouillage automatique en arrière-plan',
    'Receipt layout':'Format du reçu','Thermal paper width':'Largeur du papier thermique',
    'Encrypted database health':'État de la base chiffrée','Verify database integrity':'Vérifier l’intégrité de la base',
    'Optimize database safely':'Optimiser la base en sécurité','Enable Face ID / Touch ID':'Activer Face ID / Touch ID',
    'Test biometric unlock':'Tester le déverrouillage biométrique','Export encrypted backup':'Exporter une sauvegarde chiffrée',
    'Import encrypted backup':'Importer une sauvegarde chiffrée','Android / iPhone shop DataShare':'Partage de données Android / iPhone',
    'Receipt printer (Bluetooth LE)':'Imprimante de reçus (Bluetooth LE)','Language':'Langue','Appearance':'Apparence',
    'Light':'Clair','Dark':'Sombre','System':'Système','Notifications':'Notifications','Enable notifications':'Activer les notifications',
    'Test notification':'Tester une notification','Background synchronization':'Synchronisation en arrière-plan',
    'Local network & Wi-Fi sync':'Synchronisation réseau local et Wi-Fi','Find nearby BeBoss hubs':'Rechercher les hubs BeBoss à proximité',
    'Start iPhone hub':'Démarrer le hub iPhone','Stop iPhone hub':'Arrêter le hub iPhone','Sync with hub':'Synchroniser avec le hub',
    'Enter hub IP address':'Saisir l’adresse IP du hub','Pending changes':'Modifications en attente',
    'Internet connection':'Connexion Internet','Offline':'Hors ligne','Connected':'Connecté','Payment':'Paiement',
    'Customer':'Client','Amount':'Montant','Total':'Total','Paid':'Payé','Outstanding':'Solde restant',
    'Products':'Produits','Stock':'Stock','Supplier':'Fournisseur','Branch':'Succursale','Date':'Date',
    'Quantity':'Quantité','Price':'Prix','Profit':'Bénéfice','Revenue':'Chiffre d’affaires'
  },
  sw: {
    'Dashboard':'Muhtasari','Point of sale':'Sehemu ya mauzo','Inventory':'Hesabu ya bidhaa',
    'Customers & credit':'Wateja na madeni','Sales history':'Historia ya mauzo','Reports & analytics':'Ripoti na uchambuzi',
    'Purchases':'Manunuzi','Branches':'Matawi','Staff':'Wafanyakazi','Sync & device health':'Usawazishaji na hali ya vifaa',
    'Subscription':'Usajili','Settings':'Mipangilio','Master administration':'Usimamizi mkuu','Save':'Hifadhi',
    'Cancel':'Ghairi','Close':'Funga','Search':'Tafuta','Add product':'Ongeza bidhaa','Add customer':'Ongeza mteja',
    'Receive payment':'Pokea malipo','Statement PDF':'Taarifa ya PDF','Send reminder':'Tuma kikumbusho',
    'Edit':'Hariri','Archive':'Weka kwenye kumbukumbu','Restore customer':'Rejesha mteja','Export':'Hamisha nje',
    'Import':'Ingiza','Checkout':'Lipa','Clear':'Futa','Hold':'Subiri','Security':'Usalama',
    'Terminal protection':'Ulinzi wa kifaa','Auto-lock after background':'Funga kiotomatiki baada ya kusimama',
    'Receipt layout':'Mpangilio wa risiti','Thermal paper width':'Upana wa karatasi ya printa',
    'Encrypted database health':'Hali ya hifadhidata iliyosimbwa','Verify database integrity':'Thibitisha uadilifu wa hifadhidata',
    'Optimize database safely':'Boresha hifadhidata kwa usalama','Enable Face ID / Touch ID':'Washa Face ID / Touch ID',
    'Test biometric unlock':'Jaribu kufungua kwa biometriki','Export encrypted backup':'Hamisha nakala rudufu iliyosimbwa',
    'Import encrypted backup':'Ingiza nakala rudufu iliyosimbwa','Android / iPhone shop DataShare':'Kushiriki data ya Android / iPhone',
    'Receipt printer (Bluetooth LE)':'Printa ya risiti (Bluetooth LE)','Language':'Lugha','Appearance':'Mwonekano',
    'Light':'Mwanga','Dark':'Giza','System':'Mfumo','Notifications':'Arifa','Enable notifications':'Washa arifa',
    'Test notification':'Jaribu arifa','Background synchronization':'Usawazishaji wa chinichini',
    'Local network & Wi-Fi sync':'Usawazishaji wa mtandao wa karibu na Wi-Fi','Find nearby BeBoss hubs':'Tafuta vituo vya BeBoss vilivyo karibu',
    'Start iPhone hub':'Anzisha kitovu cha iPhone','Stop iPhone hub':'Simamisha kitovu cha iPhone',
    'Sync with hub':'Sawazisha na kitovu','Enter hub IP address':'Ingiza anwani ya IP ya kitovu',
    'Pending changes':'Mabadiliko yanayosubiri','Internet connection':'Muunganisho wa intaneti',
    'Offline':'Nje ya mtandao','Connected':'Imeunganishwa','Payment':'Malipo','Customer':'Mteja','Amount':'Kiasi',
    'Total':'Jumla','Paid':'Imelipwa','Outstanding':'Salio','Products':'Bidhaa','Stock':'Hifadhi',
    'Supplier':'Msambazaji','Branch':'Tawi','Date':'Tarehe','Quantity':'Kiasi','Price':'Bei','Profit':'Faida','Revenue':'Mapato'
  }
};

export function normalizeLanguage(value: unknown): BeBossLanguage {
  return value === 'rw' || value === 'fr' || value === 'sw' ? value : 'en';
}
export function translateBeBoss(value: string, language: BeBossLanguage): string {
  return language === 'en' ? value : dictionaries[language][value] || value;
}
