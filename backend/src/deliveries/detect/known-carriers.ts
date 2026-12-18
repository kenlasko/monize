import {
  brandLabel,
  domainsMatch,
  isSameOrSubdomain,
  normalizeHost,
} from "../match/domains-match";

/**
 * Carriers by sender domain, and the label a delivery shows for each
 * (docs/specs/delivery-tracking.md section 5, "Carrier"). A carrier's email
 * reaches a transaction only by a known tracking number or a Ref # (section
 * 6), and a carrier's domain never matches a payee.
 *
 * A domain here also covers its sub-domains (`email.ups.com`) and, through the
 * brand label, the same carrier's other country sites (`dhl.co.uk`), by the
 * rule `domainsMatch` applies to a payee.
 */
export const KNOWN_CARRIERS: Readonly<Record<string, string>> = {
  "ups.com": "UPS",
  "fedex.com": "FedEx",
  "dhl.com": "DHL",
  "dhl.de": "DHL",
  "deutschepost.de": "Deutsche Post",
  "usps.com": "USPS",
  "canadapost.ca": "Canada Post",
  "postescanada.ca": "Canada Post",
  "canadapost-postescanada.ca": "Canada Post",
  "purolator.com": "Purolator",
  "canpar.com": "Canpar",
  "intelcom.ca": "Intelcom",
  "ontrac.com": "OnTrac",
  "lasership.com": "LaserShip",
  "royalmail.com": "Royal Mail",
  "parcelforce.com": "Parcelforce",
  "evri.com": "Evri",
  "myhermes.de": "Hermes",
  "hermesworld.com": "Hermes",
  "dpd.com": "DPD",
  "dpd.co.uk": "DPD",
  "dpd.de": "DPD",
  "gls-group.eu": "GLS",
  "gls-group.com": "GLS",
  "gls-pakete.de": "GLS",
  "laposte.fr": "La Poste",
  "laposte.net": "La Poste",
  "colissimo.fr": "Colissimo",
  "chronopost.fr": "Chronopost",
  "postnl.nl": "PostNL",
  "bpost.be": "bpost",
  "post.ch": "Swiss Post",
  "post.at": "Austrian Post",
  "anpost.com": "An Post",
  "postnord.com": "PostNord",
  "posti.fi": "Posti",
  "correos.es": "Correos",
  "seur.com": "SEUR",
  "poste.it": "Poste Italiane",
  "brt.it": "BRT",
  "ctt.pt": "CTT",
  "correios.com.br": "Correios",
  "inpost.pl": "InPost",
  "poczta-polska.pl": "Poczta Polska",
  "pochta.ru": "Russian Post",
  "cdek.ru": "CDEK",
  "novaposhta.ua": "Nova Poshta",
  "ukrposhta.ua": "Ukrposhta",
  "yurticikargo.com": "Yurtici Kargo",
  "araskargo.com.tr": "Aras Kargo",
  "mngkargo.com.tr": "MNG Kargo",
  "ptt.gov.tr": "PTT",
  "japanpost.jp": "Japan Post",
  "kuronekoyamato.co.jp": "Yamato",
  "sagawa-exp.co.jp": "Sagawa",
  "epost.go.kr": "Korea Post",
  "cjlogistics.com": "CJ Logistics",
  "sf-express.com": "SF Express",
  "cainiao.com": "Cainiao",
  "chinapost.com.cn": "China Post",
  "ems.com.cn": "China Post EMS",
  "indiapost.gov.in": "India Post",
  "delhivery.com": "Delhivery",
  "bluedart.com": "Blue Dart",
  "jne.co.id": "JNE",
  "jet.co.id": "J&T Express",
  "posindonesia.co.id": "Pos Indonesia",
  "vnpost.vn": "VNPost",
  "ghn.vn": "GHN",
  "ghtk.vn": "GHTK",
  "auspost.com.au": "Australia Post",
  "startrack.com.au": "StarTrack",
  "nzpost.co.nz": "NZ Post",
  "aramex.com": "Aramex",
  "tnt.com": "TNT",
};

const CARRIER_ENTRIES = Object.entries(KNOWN_CARRIERS);

/**
 * The carrier label for a sender's domain, or null when it is not a known
 * carrier's. The domain itself or a parent of it decides first, so
 * `post.ch` is Swiss Post and not whichever `post.*` comes first by brand;
 * only then the brand label (`dhl.co.uk` is DHL's).
 */
export function carrierForDomain(domain: string): string | null {
  const host = normalizeHost(domain);
  if (brandLabel(host) === null) return null;
  const bySuffix = CARRIER_ENTRIES.find(([carrierDomain]) =>
    isSameOrSubdomain(host, carrierDomain),
  );
  if (bySuffix) return bySuffix[1];
  const byBrand = CARRIER_ENTRIES.find(([carrierDomain]) =>
    domainsMatch(host, carrierDomain),
  );
  return byBrand ? byBrand[1] : null;
}
