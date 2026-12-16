// RGPD : registre des activités de traitement (art. 30), droit d'accès (export) et effacement (anonymisation) d'un compte.
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { query as q } from "./db.mjs";

const SECURITE = "Accès par compte nominatif et rôles, mot de passe haché (bcrypt), double authentification possible ou obligatoire, cookie de session HttpOnly + Secure, HTTPS, journal d'activité inaltérable, sauvegardes de la base.";

export const REGISTRE_RGPD = {
  maj: "2026-12-15",
  a_valider: true,
  note: "Document de travail préparé à partir du fonctionnement réel de l'application. Les durées de conservation sont des propositions : elles doivent être validées par le responsable de traitement et le délégué à la protection des données (DPO) de Promeo avant toute diffusion.",
  responsable: "Promeo Formation — site de Beauvais (responsable de traitement)",
  dpo: "À renseigner (délégué à la protection des données de l'organisme)",
  hebergement: "Serveurs internes de Cap Numérique (Promeo), sur une machine virtuelle dédiée (Docker : base PostgreSQL et documents sur volumes). Aucun hébergement externe ni transfert hors de l'organisme, hors service d'envoi d'e-mails.",
  sous_traitants: "Service d'envoi d'e-mails (SMTP de l'organisme ou Brevo) : reçoit l'adresse e-mail du destinataire et le contenu du message. Aucune autre transmission hors de Promeo.",
  traitements: [
    { id: "T1", nom: "Gestion des comptes et authentification",
      finalite: "Permettre aux personnes autorisées de se connecter et de n'accéder qu'aux fonctions et au périmètre qui les concernent.",
      base_legale: "Intérêt légitime de l'organisme (sécurité et gestion de son système d'information).",
      personnes: "Personnel de Promeo, formateurs, apprentis, prestataires intervenant sur site.",
      donnees: "Nom, prénom, adresse e-mail professionnelle, rôle, périmètre, section (apprentis), date de dernière connexion, mot de passe haché, secret de double authentification chiffré.",
      destinataires: "Administrateurs de l'application.",
      conservation: "Durée de la relation avec l'organisme ; compte désactivé puis anonymisé au plus tard 12 mois après le départ (proposition).", securite: SECURITE },
    { id: "T2", nom: "Suivi de la maintenance (interventions, commentaires, plans)",
      finalite: "Déclarer, planifier, réaliser et tracer les interventions sur les équipements pédagogiques et les bâtiments, y compris les contrôles réglementaires.",
      base_legale: "Mission de l'organisme et obligations réglementaires de contrôle ; intérêt légitime.",
      personnes: "Demandeurs, techniciens, formateurs, prestataires.",
      donnees: "Identité du demandeur et de l'agent assigné, textes saisis (demande, compte rendu, commentaires), durées, pièces jointes.",
      destinataires: "Utilisateurs autorisés selon leur rôle et leur périmètre ; prestataires pour leurs propres interventions.",
      conservation: "5 ans après la clôture de l'intervention ; durée plus longue pour les contrôles réglementaires, selon la réglementation applicable (proposition).", securite: SECURITE },
    { id: "T3", nom: "Signature du demandeur et position GPS à la déclaration",
      finalite: "Prouver la prise en charge d'une intervention (signature) et localiser précisément la panne (position relevée une seule fois, au moment de la déclaration).",
      base_legale: "Intérêt légitime ; la position n'est relevée qu'après accord explicite du navigateur de la personne.",
      personnes: "Demandeurs d'intervention.",
      donnees: "Image de la signature manuscrite et nom du signataire ; latitude, longitude et précision de la position à la déclaration.",
      destinataires: "Responsables, pilotes et techniciens en charge de l'intervention.",
      conservation: "Même durée que l'intervention concernée ; la signature est effacée lors de l'anonymisation du compte (proposition).", securite: SECURITE },
    { id: "T4", nom: "Journal d'activité",
      finalite: "Assurer la sécurité du système et la traçabilité des actions (qui a fait quoi, quand), détecter les usages anormaux.",
      base_legale: "Intérêt légitime (sécurité) ; recommandations de la CNIL sur la journalisation.",
      personnes: "Tous les utilisateurs.",
      donnees: "Identifiant (adresse e-mail), action, objet concerné, date. Connexions, échecs de double authentification et actions sensibles comprises.",
      destinataires: "Administrateurs et lecteurs du journal.",
      conservation: "Proposition : 12 mois. Attention : le journal est inaltérable par conception (chaîne d'empreintes, verrou en base) ; l'identité y est figée et n'est pas effacée par l'anonymisation. Un mécanisme d'archivage puis de purge annuelle reste à définir et à valider avec le DPO.", securite: SECURITE },
    { id: "T5", nom: "Notifications par e-mail",
      finalite: "Envoyer le récapitulatif quotidien, le résumé hebdomadaire et le bilan mensuel des points à traiter.",
      base_legale: "Intérêt légitime ; chaque personne peut se désinscrire (menu Notifications).",
      personnes: "Administrateurs, responsables, pilotes, techniciens, formateurs, prestataires ayant activé les notifications.",
      donnees: "Adresse e-mail, nom, contenu des récapitulatifs ; journal d'envoi (destinataire, objet, date, statut).",
      destinataires: "Le destinataire ; le service d'envoi d'e-mails agit comme sous-traitant.",
      conservation: "Journal d'envoi : 12 mois, purge automatique. Notifications dans l'application : 90 jours une fois lues, 12 mois au plus, purge automatique.", securite: SECURITE },
    { id: "T6", nom: "Achats, fournisseurs et contrats de maintenance",
      finalite: "Gérer les demandes d'achat, les fournisseurs, les contrats et leurs délais d'intervention.",
      base_legale: "Exécution des contrats et mission de l'organisme.",
      personnes: "Contacts professionnels des fournisseurs et prestataires ; demandeurs et valideurs des achats.",
      donnees: "Nom, e-mail et téléphone professionnels des contacts ; historique des demandes et des évaluations.",
      destinataires: "Administrateurs, responsables, pilotes, techniciens et formateurs habilités aux achats.",
      conservation: "Durée du contrat ou de la relation, puis 5 ans (proposition ; pièces comptables selon les obligations de l'organisme).", securite: SECURITE },
    { id: "T7", nom: "Espaces d'entraînement des apprentis (bacs à sable)",
      finalite: "Permettre aux apprentis de s'exercer sur des données fictives sans toucher au parc réel, et à leur formateur de suivre leur travail.",
      base_legale: "Mission de formation de l'organisme.",
      personnes: "Apprentis et formateurs.",
      donnees: "Compte de l'apprenti, section, actions réalisées dans son bac à sable, propositions soumises à validation.",
      destinataires: "Formateur de la section, administrateurs.",
      conservation: "Durée de la formation ; le bac à sable est réinitialisé ou supprimé à la demande du formateur, le compte anonymisé après la formation (proposition).", securite: SECURITE },
  ],
  droits: [
    { droit: "Accès et portabilité (art. 15 et 20)", moyen: "Fiche utilisateur › « Exporter les données (RGPD) » : fichier JSON avec le profil, les interventions, commentaires, signatures, notifications et le journal de la personne." },
    { droit: "Rectification (art. 16)", moyen: "Fiche utilisateur (administrateur) ; la personne peut changer son mot de passe elle-même." },
    { droit: "Effacement (art. 17)", moyen: "Fiche utilisateur › « Anonymiser le compte » : identité, signature et adresse des notifications effacées de façon irréversible. Les interventions restent, rattachées à un compte « Anonymisé ». Le journal d'activité conserve l'identité figée (voir T4)." },
    { droit: "Opposition (art. 21)", moyen: "Menu Notifications : désactivation des e-mails par la personne elle-même." },
  ],
};

/** Droit d'accès : toutes les données personnelles rattachées à un compte (sans secrets ni images de signature). */
export async function exporterUtilisateur(id) {
  const u = (await q("SELECT id, email, nom, prenom, role, perimetre, section, actif, notif, mfa_actif, created_at, last_login, expire_le FROM users WHERE id=$1", [id]))[0];
  if (!u) return null;
  const [dem, ass, com, sig, notif, jr, alertes] = await Promise.all([
    q("SELECT id, titre, statut, date_demande, lat, lon FROM interventions WHERE demandeur_id=$1 ORDER BY id", [id]),
    q("SELECT id, titre, statut, date_demande FROM interventions WHERE assigne_id=$1 ORDER BY id", [id]),
    q("SELECT intervention_id, texte, created_at FROM intervention_commentaires WHERE user_id=$1 ORDER BY id", [id]),
    q("SELECT intervention_id, signataire, created_at FROM interventions_signatures WHERE user_id=$1 ORDER BY created_at", [id]),
    q("SELECT sujet, statut, created_at FROM notifications_log WHERE user_id=$1 ORDER BY id DESC LIMIT 1000", [id]),
    q("SELECT action, entite, entite_id, detail, created_at FROM journal WHERE user_id=$1 OR acteur=$2 ORDER BY id DESC LIMIT 5000", [id, u.email]),
    q("SELECT titre, lu, created_at FROM alertes WHERE user_id=$1 ORDER BY id DESC LIMIT 1000", [id]),
  ]);
  return { genere_le: new Date().toISOString(), profil: u, interventions_demandees: dem, interventions_assignees: ass, commentaires: com, signatures: sig, notifications: notif, journal: jr, alertes };
}

/** Droit à l'effacement : efface l'identité et les éléments directement identifiants, désactive le compte. Irréversible. */
export async function anonymiserUtilisateur(id) {
  const hash = await bcrypt.hash(randomBytes(24).toString("hex"), 10);
  const r = await q(`UPDATE users SET email='anonyme-'||id||'@anonyme.invalid', nom='Anonymisé', prenom='', actif=false, notif=false, section=NULL, expire_le=NULL,
      password_hash=$2, must_change_password=false, mfa_actif=false, mfa_secret=NULL, mfa_codes=NULL, mfa_pas=NULL, echecs=0, verrou_jusqua=NULL WHERE id=$1 RETURNING id`, [id, hash]);
  if (!r.length) return false;
  await q("UPDATE notifications_log SET destinataire='anonyme' WHERE user_id=$1", [id]);
  await q("DELETE FROM alertes WHERE user_id=$1", [id]);
  await q("UPDATE interventions_signatures SET signataire='Anonymisé', image='' WHERE user_id=$1", [id]);
  return true;
}

/** Purge du journal d'envoi des e-mails au-delà de 12 mois (T5). */
export async function purgerNotificationsAnciennes() {
  await q("DELETE FROM alertes WHERE (lu AND created_at < now() - interval '90 days') OR created_at < now() - interval '12 months'");
  return (await q("DELETE FROM notifications_log WHERE created_at < now() - interval '12 months' RETURNING id")).length;
}
