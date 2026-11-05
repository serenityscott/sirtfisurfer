// Readable names for federations.
//
// Each entity's metadata records which federation registered it as a URL
// (mdrpi:RegistrationInfo/@registrationAuthority), e.g. "http://www.swamid.se/".
// This table turns those into names people recognise.
//
// Generated from api/_federations.py (the Python version) so both agree.
// Keys are the registration authority with "http://"/"https://" and any
// trailing slash removed. Unknown authorities fall back to their hostname.

(function (SS) {
  const FEDERATIONS = {
    "incommon.org": ["InCommon", "United States"],
    "ukfederation.org.uk": ["UK Access Management Federation", "United Kingdom"],
    "www.carsi.edu.cn": ["CARSI", "China"],
    "www.aai.dfn.de": ["DFN-AAI", "Germany"],
    "www.renu.ac.ug": ["RENU Identity Federation", "Uganda"],
    "federation.renater.fr": ["Fédération Éducation-Recherche (RENATER)", "France"],
    "inflibnet.ac.in": ["INFED", "India"],
    "cafe.rnp.br": ["CAFe", "Brazil"],
    "www.eduid.cz": ["eduID.cz", "Czech Republic"],
    "www.surfconext.nl": ["SURFconext", "Netherlands"],
    "www.idem.garr.it": ["IDEM", "Italy"],
    "www.rediris.es": ["SIR (RedIRIS)", "Spain"],
    "yetkim.org.tr": ["YETKİM", "Türkiye"],
    "www.gakunin.jp": ["GakuNin", "Japan"],
    "www.swamid.se": ["SWAMID (SUNET)", "Sweden"],
    "sifulan.my": ["SIFULAN", "Malaysia"],
    "eduid.hu": ["eduID.hu", "Hungary"],
    "www.canarie.ca": ["Canadian Access Federation (CAF)", "Canada"],
    "www.fccn.pt": ["RCTSaai (FCCN)", "Portugal"],
    "aai.pionier.net.pl": ["PIONIER.Id", "Poland"],
    "www.wayf.dk": ["WAYF", "Denmark"],
    "eduid.at": ["eduID.at (ACOnet)", "Austria"],
    "rr.aai.switch.ch": ["SWITCHaai", "Switzerland"],
    "aai.grnet.gr": ["GRNET AAI", "Greece"],
    "minga.cedia.org.ec": ["MINGA (CEDIA)", "Ecuador"],
    "www.csc.fi/haka": ["Haka", "Finland"],
    "ngren.edu.ng": ["NgREN Identity Federation", "Nigeria"],
    "federation.belnet.be": ["Belnet R&E Federation", "Belgium"],
    "rr.aaiedu.mk": ["AAIEduMk", "North Macedonia"],
    "www.heanet.ie": ["Edugate (HEAnet)", "Ireland"],
    "aaf.edu.au": ["Australian Access Federation (AAF)", "Australia"],
    "safire.ac.za": ["SAFIRE", "South Africa"],
    "www.maeen.sa": ["Maeen", "Saudi Arabia"],
    "safeid.sk": ["SAFEID", "Slovakia"],
    "liaf.ac.lk": ["LIAF", "Sri Lanka"],
    "kafe.kreonet.net": ["KAFE", "South Korea"],
    "www.omren.om": ["OMREN Identity Federation", "Oman"],
    "eduid.roedu.net": ["eduID.ro (RoEduNet)", "Romania"],
    "idp.laife.lv": ["LAIFE", "Latvia"],
    "feide.no": ["Feide", "Norway"],
    "fedi.litnet.lt": ["LITNET FEDI", "Lithuania"],
    "tigerfed.net.bd": ["TigerFed", "Bangladesh"],
    "aai.arnes.si": ["ArnesAAI", "Slovenia"],
    "cofre.reuna.cl": ["COFRe (REUNA)", "Chile"],
    "hkaf.edu.hk": ["HKAF", "Hong Kong"],
    "tif.ternet.or.tz": ["TERNET Identity Federation", "Tanzania"],
    "garnet.edu.gh": ["GARNET Identity Federation", "Ghana"],
    "taat.edu.ee": ["TAAT", "Estonia"],
    "bif.bren.bg": ["BIF (BREN)", "Bulgaria"],
    "federacija.iamres.ac.rs": ["iAMRES", "Serbia"],
    "eduid.lu": ["eduID Luxembourg", "Luxembourg"],
    "tuakiri.ac.nz": ["Tuakiri", "New Zealand"],
    "www.cstcloud.net": ["CSTCloud Federation", "China"],
    "www.eduid.africa": ["eduID.africa (WACREN)", "Africa"],
    "ethernet.edu.et": ["EthERNet Identity Federation", "Ethiopia"],
    "www.eduid.bf": ["eduID.bf", "Burkina Faso"],
    "peano.uran.ua": ["PEANO (URAN)", "Ukraine"],
    "www.singaren.net.sg": ["SGAF (SingAREN)", "Singapore"],
    "maren.ac.mw": ["MAREN Identity Federation", "Malawi"],
    "www.eduid.tg": ["eduID.tg", "Togo"],
    "cif.cynet.ac.cy": ["CyNet Identity Federation", "Cyprus"],
    "rafiki.ke": ["RAFIKI (KENET)", "Kenya"],
    "eduidm.ma": ["eduIDM (MARWAN)", "Morocco"],
    "pkifed.pk": ["PKIFED", "Pakistan"],
    "federations.renam.md": ["LEAF (RENAM)", "Moldova"],
    "www.fenix.org.mx": ["FENIX", "Mexico"],
    "www.srce.hr": ["AAI@EduHr (SRCE)", "Croatia"],
    "somaliren.org": ["SomaliREN Identity Federation", "Somalia"],
    "edugain.azsciencenet.az": ["AzScienceNet Identity Federation", "Azerbaijan"],
    "eduid.rash.al": ["RASH eduID", "Albania"],
    "mds.redclara.net": ["RedCLARA", "Latin America"],
    "aai.asnet.am": ["AFIRE (ASNET-AM)", "Armenia"],
    "febas.basnet.by": ["FEBAS (BASNET)", "Belarus"],
    "fidern.ac.zm": ["ZAMREN Identity Federation", "Zambia"],
    "colfire.co": ["COLFIRE (RENATA)", "Colombia"],
    "iif.iucc.ac.il": ["IUCC Identity Federation", "Israel"],
    "irfed.ir": ["IRfed", "Iran"],
    "mtd.gif.grena.ge": ["GIF (GRENA)", "Georgia"],
    "www.aai.arn.dz": ["ARN Identity Federation", "Algeria"],
    "www.eduid.ng": ["eduID Nigeria", "Nigeria"],
    "www.kif.kg": ["KIF", "Kyrgyzstan"],
    "id.ricerka.net.mt": ["RicerkaNet Identity Federation", "Malta"]
  };

  function key(registrar) {
    let r = registrar.trim();
    for (const prefix of ["https://", "http://"]) {
      if (r.startsWith(prefix)) r = r.slice(prefix.length);
    }
    return r.replace(/\/+$/, "").toLowerCase();
  }

  // {name, country, registrar, known} for a registrationAuthority URL.
  SS.describeFederation = function (registrar) {
    if (!registrar) return { name: "Unknown", country: "", registrar: "", known: false };
    const found = FEDERATIONS[key(registrar)];
    if (found) return { name: found[0], country: found[1], registrar, known: true };
    let host = registrar;
    try { host = new URL(registrar).hostname || registrar; } catch (e) { /* not a URL */ }
    return { name: host, country: "", registrar, known: false };
  };
})(window.SS = window.SS || {});
